import {document, window} from './central-context.js';
// Speech to text from a board's microphone: the pure part. The board streams its mic (ADPCM,
// board.startAudioStream()); AudioTrack lines the decoded chunks up, filling lost ones with
// silence; whisperInput() makes the take what Whisper reads (mono float at 16 kHz); tidySpeech()
// cleans up what it writes. speech-view.js is the button, speech-worker.js runs Whisper. Pure, so
// tests/dashboard/speech.test.mjs runs it in Node.

export const WHISPER_RATE_HZ = 16000;
export const MAX_TAKE_S = 30; // one Whisper window
export const MIN_TAKE_S = 0.3; // shorter is a slip of the finger

/** Lines a stream's chunks up: a gap (a lost chunk) becomes silence, a repeat is dropped. */
export class AudioTrack {
  constructor() {
    this.next = 0; // the sample the track has reached
    this.samples = 0;
    this.lostSamples = 0;
  }

  add({ firstSample, samples }) {
    if (firstSample < this.next) return new Int16Array(0);
    const gap = firstSample - this.next;
    const out = new Int16Array(gap + samples.length);
    out.set(samples, gap);
    this.lostSamples += gap;
    this.next = firstSample + samples.length;
    this.samples += out.length;
    return out;
  }
}

/** The pieces of a take (Int16Arrays at `rateHz`) as one Float32Array in [-1, 1) at 16 kHz. */
export function whisperInput(pieces, rateHz) {
  const length = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const pcm = new Float32Array(length);
  let at = 0;
  for (const piece of pieces) {
    for (let i = 0; i < piece.length; i++) pcm[at + i] = piece[i] / 32768;
    at += piece.length;
  }
  if (rateHz === WHISPER_RATE_HZ || !length) return pcm;
  // Linear interpolation: the mic's band ends well below either rate's Nyquist.
  const out = new Float32Array(Math.max(1, Math.round((length * WHISPER_RATE_HZ) / rateHz)));
  const step = rateHz / WHISPER_RATE_HZ;
  for (let i = 0; i < out.length; i++) {
    const x = i * step;
    const j = Math.min(length - 1, Math.floor(x));
    const f = x - j;
    out[i] = j + 1 < length ? pcm[j] * (1 - f) + pcm[j + 1] * f : pcm[j];
  }
  return out;
}

/**
 * Whisper's text, tidied: no [BLANK_AUDIO], (music) or *coughs*, single spaces, a capital first
 * and a full stop last. Empty if nothing but noise was heard.
 */
export function tidySpeech(raw) {
  let text = String(raw ?? "").replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ").replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return "";
  text = text[0].toUpperCase() + text.slice(1);
  if (!/[.!?…]["')\]]?$/.test(text)) text += ".";
  return text;
}

/** m:ss of a take's length, for the button while it records. */
export function takeClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Copy the workspace's intent at capture time, never a later tab selection. */
export function transcriptIntent(value) {
  return value && ["notes", "commands"].includes(value.mode) && typeof value.enabled === "boolean" && (value.generation === undefined || Number.isSafeInteger(value.generation) && value.generation >= 0)
    ? {mode: value.mode, enabled: value.enabled, ...(value.generation === undefined ? {} : {generation: value.generation})} : null;
}

/** A final transcript's public text/source envelope, never its audio or Board object. */
export function transcriptDetail({id, text, board, at, lostSamples = 0, incomplete = false, intent = null}) {
  text = tidySpeech(text);
  const key = typeof board?.key === "string" ? board.key : "";
  const boardId = typeof board?.boardId === "string" ? board.boardId : "";
  if (!text || text.length > 10000 || typeof id !== "string" || !id || id.length > 128 ||
      !key && !boardId || key.length > 128 || boardId.length > 128 ||
      !Number.isSafeInteger(lostSamples) || lostSamples < 0 || !(at instanceof Date) || !Number.isFinite(at.getTime())) return null;
  const computer = board.sourceKind === "computer";
  const camera = board.sourceKind === "camera";
  if (computer && key !== "computer:default") return null;
  if (camera) { const found = /^camera:([0-9a-f]{12}):native$/.exec(key); if (!found || found[1] !== boardId) return null; }
  const source = computer ? {kind: "computer", key, name: "Computer microphone"} : {kind: camera ? "camera" : "controller", boardId, key, name: typeof board.displayName === "string" ? board.displayName.slice(0, 128) : camera ? "Camera microphone" : "Controller"};
  const detail = {id, text, source,
    at: at.toISOString(), lostSamples, engine: "whisper"};
  if (intent !== null) {
    const captured = transcriptIntent(intent);
    if (!captured) return null;
    detail.intent = captured;
  }
  if (incomplete) detail.incomplete = true;
  if (["camera-serial", "camera-wifi", "camera-native-serial", "camera-native-wifi"].includes(board.speechRoute)) detail.source.transport = board.speechRoute;
  return detail;
}

/** Eligible, already connected controller microphones; choosing one does not start it. */
export function speechDevices(boards, {recording = false, busy = false, busyReason = null, updating = new Set()} = {}) {
  return [...boards].filter((board) => board.connected && board.canStreamAudio).map((board) => {
    const reason = recording ? "Stop the recording first" : updating.has(board.key) ? "Wait for this controller's firmware update" :
      board.download ? "Wait for this controller's upload" : busy ? busyReason || "Finish the current speech take first" : null;
    return {key: board.key, name: board.displayName || "Controller", available: !reason, reason};
  });
}
