import {document, window} from './central-context.js';
// Talk, under Microphone: press it, speak to the selected board, press Stop (or wait 30 s), and
// what the board heard is written below. Holding a board's joystick in does the same, with that
// board, for as long as it is held (pushToTalk()). The board streams its mic to the page (its live streams
// pause meanwhile, as for any audio stream), and Whisper turns the take into text on this computer
// (speech-worker.js). speech.js has the pure parts.
import { decodeAdpcm } from "./adpcm.js";
import { AudioTrack, MAX_TAKE_S, MIN_TAKE_S, takeClock, tidySpeech, transcriptDetail, transcriptIntent, whisperInput } from "./speech.js";

const $ = (id) => document.getElementById(id);

let getBoard = () => null;
let isRecording = () => false;
let take = null; // { board, track, pieces, rateHz, timer } while the board streams
let starting = false;
let working = 0; // takes being turned into text
let processingBoard = null;
let onTranscript = () => {};
let getTranscriptIntent = null;
const speechSession = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let transcriptSequence = 0;
const lines = []; // { text, board, at }, newest first

// ---- the speech model ---------------------------------------------------------------------
const model = { worker: null, ready: false, failed: "", progress: 0, sawTotal: false, job: 0, pending: new Map() };

function speechWorker() {
  if (model.worker) return;
  model.worker = new Worker(new URL("./speech-worker.js", import.meta.url), { type: "module" });
  const fail = (message) => {
    model.failed = message;
    for (const settle of model.pending.values()) settle({ error: message });
    model.pending.clear();
  };
  model.worker.onmessage = ({ data }) => {
    if (data.type === "progress") {
      // Overall progress has no file; once it comes, the per-file figures would only make it jump.
      if (data.file === undefined) model.sawTotal = true;
      else if (model.sawTotal) return;
      model.progress = data.value;
      if (working) render();
    } else if (data.type === "ready") model.ready = true;
    else if (data.type === "error") fail(`the speech model couldn't load (${data.message})`);
    else if (data.type === "result") {
      const settle = model.pending.get(data.id);
      model.pending.delete(data.id);
      settle?.(data);
    }
  };
  model.worker.onerror = (event) => fail(event.message || "the speech model stopped");
  model.worker.postMessage({ type: "load" });
}

function transcribe(audio) {
  if (model.failed) return Promise.reject(new Error(model.failed));
  const id = ++model.job;
  return new Promise((resolve, reject) => {
    model.pending.set(id, (data) => (data.error ? reject(new Error(data.error)) : resolve(data.text)));
    model.worker.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
  });
}

// ---- a take -------------------------------------------------------------------------------
async function startTake(board = getBoard(), { held = false } = {}) {
  if (!board?.connected) return say("Connect a board first.", true);
  if (!board.canStreamAudio) return say(`${board.displayName}'s firmware can't stream its microphone: update it.`, true);
  if (isRecording()) return say("Stop the recording first: while the board sends audio, its live data pause.", true);
  if (model.failed) Object.assign(model, { worker: (model.worker?.terminate(), null), failed: "", ready: false }); // try again
  speechWorker(); // loads while you speak
  let intent = null;
  if (getTranscriptIntent) {
    try { intent = transcriptIntent(getTranscriptIntent()); } catch (_) {}
    intent ||= {mode: "notes", enabled: false};
  }
  const fresh = { board, intent, track: new AudioTrack(), pieces: [], rateHz: board.info?.micRateHz ?? 16000, timer: null, stopRequested: false };
  fresh.started = new Promise((resolve) => { fresh.finishedStarting = resolve; });
  starting = true;
  take = fresh; // before the stream starts: its first chunks can come before the write's reply
  render();
  try {
    await board.startAudioStream((chunk) => {
      if (take !== fresh) return;
      if (!chunk) return void stopTake(); // the board disconnected: keep what came
      // Browser microphone graphs discover their actual rate when opened. The
      // source publishes it before any PCM, including chunks received at start.
      if (!fresh.track.samples) fresh.rateHz = board.info?.micRateHz ?? 16000;
      const samples = fresh.track.add(chunk);
      if (samples.length) fresh.pieces.push(samples);
      if (fresh.track.samples >= MAX_TAKE_S * fresh.rateHz) stopTake();
    }, (adpcm, state) => decodeAdpcm(adpcm, state));
    if (!fresh.track.samples) fresh.rateHz = board.info?.micRateHz ?? 16000;
    if (take !== fresh) { await board.stopAudioStream().catch(() => {}); return; }
    if (fresh.stopRequested) return;
    fresh.timer = setInterval(render, 250);
    say(board.sourceKind === "computer" ? "Speak, then press Stop." : held ? `Speak to ${board.displayName}, then let go of its stick.` : `Speak to ${board.displayName}, then press Stop.`);
  } catch (error) {
    if (take === fresh) take = null;
    const message = String(error.message || error).replace(/\.+$/, "");
    if (board.sourceKind === "computer" && fresh.stopRequested) say("Computer microphone request cancelled.");
    else say(board.sourceKind === "computer" ? `Could not use the computer microphone: ${message}.` : `${board.displayName} wouldn't send its microphone: ${message}.`, true, board.key);
  } finally {
    starting = false;
    fresh.finishedStarting();
    render();
  }
}

async function stopTake() {
  const done = take;
  if (!done) return;
  if (starting) { cancelStart(done); await done.started; if (take !== done) return; }
  if (done.stopping) return done.stopping;
  done.stopping = Promise.resolve().then(() => finishTake(done));
  return done.stopping;
}

function cancelStart(done) {
  done.stopRequested = true;
  if (!done.cancelRequested && typeof done.board.cancelAudioStart === "function") {
    done.cancelRequested = true;
    try { Promise.resolve(done.board.cancelAudioStart()).catch(() => { done.cancelFailed = true; }); }
    catch (_) { done.cancelFailed = true; }
  }
  render();
}

function publicSource(board) {
  return {key: board.key, name: board.displayName, sourceKind: ["computer", "camera"].includes(board.sourceKind) ? board.sourceKind : "controller",
    transport: board.speechRoute || "bluetooth"};
}

async function finishTake(done) {
  clearInterval(done.timer);
  // A relayed source may drain its bounded final batch while stopping. Keep
  // this take attached until that completes, so its last words are retained.
  let incomplete = done.cancelFailed === true;
  await done.board.stopAudioStream().catch(() => { incomplete = true; });
  incomplete ||= done.board.audioIncomplete === true;
  if (take === done) take = null;
  const seconds = done.track.samples / done.rateHz;
  if (seconds < MIN_TAKE_S) {
    render();
    return say("That was too short to hear anything. Press Talk and speak, then Stop.", true, done.board.key);
  }
  working++;
  processingBoard = publicSource(done.board);
  render();
  try {
    const text = tidySpeech(await transcribe(whisperInput(done.pieces, done.rateHz)));
    if (!text) say(`Heard nothing to write down in ${seconds.toFixed(1)} s.`);
    else {
      const at = new Date();
      lines.unshift({ text, board: done.board.displayName, at });
      const detail = transcriptDetail({id: `whisper:${speechSession}:${++transcriptSequence}`, text, board: done.board, at, lostSamples: done.track.lostSamples, incomplete, intent: done.intent});
      if (detail) {
        try { onTranscript(detail); } catch (_) { /* Optional workspace integrations cannot invalidate a completed transcript. */ }
      }
      const lost = done.track.lostSamples / done.rateHz;
      say(lost > 0.2 ? `${lost.toFixed(1)} s of the take was lost on the way, so some words may be missing.` : "");
    }
  } catch (error) {
    say(`Couldn't turn it into text: ${error.message}.`, true, done.board.key);
  } finally {
    working--;
    if (!working) processingBoard = null;
    render();
  }
}

// ---- the panel ----------------------------------------------------------------------------
let note = { text: "", bad: false, sourceKey: null };
function say(text, bad = false, sourceKey = null) {
  note = { text, bad, sourceKey };
  render();
}

function status() {
  if (take?.stopRequested || take?.stopping) return {text: "Finishing the audio take…", bad: false};
  if (starting) return { text: take?.board.sourceKind === "computer" ? "Waiting for computer microphone access…" : "Asking the board for its microphone…", bad: false };
  if (take) return { text: `Listening through ${take.board.displayName}: ${takeClock(take.track.samples / take.rateHz)} of ${takeClock(MAX_TAKE_S)}.`, bad: false };
  if (working && !model.ready) {
    return { text: model.progress ? `Downloading the speech model, ${Math.round(model.progress)}% (only the first time)…` : "Loading the speech model (only slow the first time)…", bad: false };
  }
  if (working) return { text: "Turning it into text…", bad: false };
  if (note.text) return note;
  const board = getBoard();
  if (board?.connected && !board.canStreamAudio) return { text: `${board.displayName}'s firmware can't stream its microphone: update it.`, bad: true };
  return { text: "Press Talk, speak, then Stop.", bad: false };
}

const timeOf = (date) => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** Called whenever the boards change, and while a take runs. */
export function renderSpeech() {
  const board = getBoard();
  const talk = $("talk");
  talk.textContent = take && !starting ? `Stop ${takeClock(take.track.samples / take.rateHz)}` : "Talk";
  talk.classList.toggle("recording", Boolean(take) && !starting);
  talk.setAttribute("aria-pressed", String(Boolean(take)));
  talk.disabled = starting || (!take && !(board?.connected && board.canStreamAudio));
  const { text, bad } = status();
  $("talk-status").textContent = text;
  $("talk-status").className = `status-line ${bad ? "bad-text" : "muted"}`;
  const list = $("transcript");
  if (list.childElementCount !== lines.length) {
    list.replaceChildren(...lines.map((line) => {
      const item = document.createElement("li");
      const when = Object.assign(document.createElement("span"), { className: "when", textContent: timeOf(line.at) });
      when.title = line.board;
      item.append(when, Object.assign(document.createElement("span"), { textContent: line.text }));
      return item;
    }));
  }
  $("transcript-copy").hidden = $("transcript-clear").hidden = lines.length === 0;
}
const render = renderSpeech;

/** Explicit capture controls for the central voice panel; mounting never calls these. */
export async function startSpeech(board = getBoard()) {
  if (take || starting || working) return false;
  await startTake(board);
  return Boolean(take && take.board === board);
}

export async function stopSpeech() {
  const current = take;
  if (!current) return;
  if (starting) { cancelStart(current); await current.started; }
  if (take === current) await stopTake();
}

export function speechState() {
  const current = take?.board ? publicSource(take.board) : processingBoard;
  const stopping = Boolean(take?.stopRequested || take?.stopping);
  const phase = stopping ? "stopping" : starting ? "starting" : take ? "listening" : working ? model.ready ? "transcribing" : "loading" : model.failed || note.bad ? "error" : "idle";
  return {phase, starting, stopping, listening: Boolean(take) && !starting, captureActive: Boolean(take) && !starting, transcribing: working > 0,
    boardKey: current?.key || null, boardName: current?.name || null,
    sourceKind: current?.sourceKind || null, transport: current?.transport || null,
    message: status().text, error: model.failed || (note.bad ? note.text : null),
    errorBoardKey: model.failed ? null : note.bad ? note.sourceKey : null,
    seconds: take ? take.track.samples / take.rateHz : 0,
    model: {loaded: model.ready, loading: Boolean(model.worker) && !model.ready && !model.failed,
      progress: Number.isFinite(model.progress) ? model.progress : 0}};
}

/**
 * A board's joystick pressed in (pressed) or let go: push to talk. The take starts on that board
 * and ends on its release; a take already running on another board is left alone.
 */
export function pushToTalk(board, pressed) {
  if (pressed && !take && !starting) return void startTake(board, { held: true });
  if (!pressed && take?.board === board) {
    if (starting) {
      // Released before the stream answered: stop as soon as it has.
      const waiting = take;
      const check = setInterval(() => {
        if (starting) return;
        clearInterval(check);
        if (take === waiting) stopTake();
      }, 50);
      return;
    }
    stopTake();
  }
}

export function initSpeech(options) {
  ({ getBoard, isRecording } = options);
  onTranscript = typeof options.onTranscript === "function" ? options.onTranscript : () => {};
  getTranscriptIntent = typeof options.getTranscriptIntent === "function" ? options.getTranscriptIntent : null;
  $("talk").addEventListener("click", () => (take ? stopTake() : startTake()));
  $("transcript-copy").addEventListener("click", async () => {
    const text = [...lines].reverse().map((line) => `${timeOf(line.at)} ${line.text}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      say("Copied, oldest first.");
    } catch {
      say("This browser wouldn't copy: select the text instead.", true);
    }
  });
  $("transcript-clear").addEventListener("click", () => {
    lines.length = 0;
    say("");
  });
  render();
}
