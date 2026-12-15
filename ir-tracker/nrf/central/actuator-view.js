import {document, window} from './central-context.js';
// The Actuators dialog (Settings › Actuators › Test…): plays the TacHammer's waveforms on the
// selected board by hand, springs or frees the XL330 trigger servo and keeps its settings, sends a
// simulated object's contact frames, and shows what the board reports back: the trigger's angle,
// current, supply and temperature, the contact, the joystick and the wired keys. actuators.js has
// the library and the arithmetic; the board runs everything (src/actuators/).
import {
  KEYS, TACHAMMER_WAVEFORMS, TRIGGER_CURRENT_MA, TRIGGER_RETURN, TRIGGER_SETTINGS, TRIGGER_STATES, heldKeys, parseRemembered, positionKnown,
  squeezePercent, stickPoint, travelEnd, travelSummary, travelValid, triggerAloneText, triggerServoNote, triggerSummary, triggerUsable,
} from "./actuators.js";
import { CONTACT_HANDS, CONTACT_OBJECTS, HAPTIC_STATES, contactFrame, hapticSummary } from "./haptic-contact.js";
import { TravelFinder } from "./trigger-travel.js";
import { CONTROL_STATES } from "./control.js";
import { ACTUATOR_COMMANDS } from "./wire.js";
import {
  latestOnly, springAngle, springDeadbandDdeg, springForceMa, springLevel, springReadout, springShape, springStartText, wallApproach,
  wallSummary,
} from "./actuators.js";
import { fitCanvas, hairline } from "./canvas.js";

const $ = (id) => document.getElementById(id);

const TACHAMMER_LIVE = 0xfe; // tachammer.h: live contact rather than a waveform
// The spring's force slider starts here: below ~10 mA the gears hold it still.
const TRIGGER_SLIDER_MIN_MA = 10;
// The gain sliders stop here, though the board takes up to TRIGGER_SETTINGS.gainMax: past the
// factory 400 a few times over, a position loop only buzzes.
const TRIGGER_GAIN_SLIDER_MAX = 2000;

let getBoard = () => null;
let shown = null; // the board the dialog is showing
let triggerSeen = null; // the trigger's state in the last status, to read its settings again on a change

// The Contact card's stream: 50 frames a second while it runs.
const CONTACT_PERIOD_MS = 20;
const KNOCK_STRENGTH = 0.8;
let contactTimer = null;
// The wall test, as started here: its angle, so the readout can say how far the wall is.
let wallAngle = null;
// The spring, as started here: { mode ("spring" or "return"), its shape (springShape()), zero (the
// first position read), samples, sent (the last zero and law commands, as JSON) }.
let spring = null;
const SPRING_SAMPLES = 400; // 20 s of the 20 Hz status
const SPRING_SLIDERS = ["act-spring-zero", "act-spring-peak", "act-spring-full", "act-spring-damping", "act-spring-dead"];
let contactSeq = 0;
let knocks = 0;
// Find travel, while it runs: { travel (trigger-travel.js), startedMs }.
let finding = null;
const FIND_START_MS = 4000; // the board may have to look for the servo before it is limp
// Kept in this browser from one visit to the next. Not the TacHammer's level: it hits its end stops
// hard, so it starts low every time.
const REMEMBERED_KEY = "actuator-controls";
const REMEMBERED = [...SPRING_SLIDERS, "act-wall-angle", "act-wall-dir", "act-wall-force", "act-con-object", "act-con-at"];

export const actuatorDialogOpen = () => $("act-dialog").open;

function say(text, bad = false) {
  $("act-status").textContent = text;
  $("act-status").classList.toggle("bad-text", bad);
}

/** Whether the board took it; the status line says so either way. */
async function sendNow(command, done) {
  const board = shown;
  if (!board?.connected) {
    say("The board isn't connected.", true);
    return false;
  }
  try {
    await board.actuatorCommand(command);
    if (done) say(done);
    return true;
  } catch (error) {
    say(`${board.displayName}: ${error.message}.`, true);
    return false;
  }
}

// The dialog's commands go one at a time: the board takes one at a time per host, and the control
// client refuses a second while the first awaits its result, which a slider being dragged hit.
// Stop all goes at once: the client lets it past anything.
let sending = Promise.resolve();
function send(command, done) {
  if (command.command === ACTUATOR_COMMANDS.stopAll) return sendNow(command, done);
  sending = sending.then(() => sendNow(command, done));
  return sending;
}

/**
 * Ends what runs and leaves the trigger to itself: it springs back to Open again. A Stop all alone
 * holds that off; writing its pull starts it. In turn with the other commands: its Stop all must
 * neither cut off the one before it nor end a test started right after.
 */
function leaveTrigger(done) {
  sending = sending.then(async () => {
    const board = shown;
    if (!(await sendNow({ command: ACTUATOR_COMMANDS.stopAll }))) return;
    try {
      if (board.triggerReturn) await board.setTriggerReturn(board.triggerReturn);
      say(done);
    } catch (error) {
      say(`${board.displayName}: ${error.message}.`, true);
    }
  });
  return sending;
}

/** Nothing here drives the trigger any more; what ends it on the board is up to the caller. */
function testsEnded() {
  stopContact();
  wallEnded();
  springEnded();
  findEnded();
}

const levelOf = (id) => Number($(id).value);

function fillSelect(select, entries) {
  select.replaceChildren(...entries.map(({ id, label }) => Object.assign(document.createElement("option"), { value: id, textContent: label })));
}

// ---- the board the dialog follows ---------------------------------------------------------------
function onControlResult(event) {
  const report = event.detail;
  const state = Object.entries(CONTROL_STATES).find(([, value]) => value === report.state)?.[0] ?? "unknown";
  // Stopped is what Stop, Limp or the next command asked for (each slider move replaces the
  // spring's command); only a failure or a lapsed lease is bad news.
  say(`Command ${report.requestId}: ${state}${report.error ? ` (${report.error})` : ""}.`,
    report.state === CONTROL_STATES.failed || report.state === CONTROL_STATES.expired);
}

function onStatus() {
  if (!shown?.actuators) return;
  const state = shown.actuators.trigger?.state ?? null;
  if (state !== triggerSeen) {
    // Found, set up or let go: what the board knows of the servo has changed with it.
    triggerSeen = state;
    shown.readTriggerServo().then(renderTriggerSettings).catch(() => {});
  }
  renderActuators();
}

function follow(board) {
  if (shown === board) return;
  if (shown) {
    shown.removeEventListener("actuators", onStatus);
    shown.removeEventListener("control-result", onControlResult);
    shown.watchActuators(false).catch(() => {});
  }
  findEnded();
  shown = board;
  triggerSeen = null;
  if (shown) {
    shown.addEventListener("actuators", onStatus);
    shown.addEventListener("control-result", onControlResult);
  }
}

/* A read the dialog is waiting on is tried again, at most every RETRY_MS, so one that didn't
 * decode doesn't disable it for the session. */
const RETRY_MS = 2000;
const lastRetry = new Map();
function retryRead(board, what) {
  const key = `${board.key}:${what}`;
  if (performance.now() - (lastRetry.get(key) ?? -Infinity) < RETRY_MS) return;
  lastRetry.set(key, performance.now());
  const read = what === "trigger" ? board.refreshTriggerServo() : board.refreshActuators();
  read.then(() => { renderActuators(); renderTriggerSettings(); }).catch(() => {});
}

function retryLookup(board) {
  const key = `${board.key}:lookup`;
  if (performance.now() - (lastRetry.get(key) ?? -Infinity) < RETRY_MS) return;
  lastRetry.set(key, performance.now());
  board.retryActuators().then(renderActuatorSummary).catch(() => {});
}

function open() {
  const board = getBoard();
  if (!board?.connected || !board.hasActuators) return;
  follow(board);
  say("");
  $("act-dialog").showModal();
  renderActuators();
  renderTriggerSettings();
}

/** Closing stops everything: nothing keeps buzzing or pushing once you stop watching it. */
function closed() {
  testsEnded();
  const board = shown;
  if (board?.connected && board.hasActuators) {
    board.actuatorCommand({ command: ACTUATOR_COMMANDS.stopAll }).catch(() => {});
  }
  board?.control?.stopHeartbeats();
  follow(null);
}

function renderInputs(status) {
  const point = stickPoint(status.joystickXMv, status.joystickYMv);
  const dot = $("act-stick").firstElementChild;
  dot.style.left = `${50 + point.x * 46}%`;
  dot.style.top = `${50 - point.y * 46}%`;
  $("act-stick-mv").textContent = status.analogReady ? `X ${status.joystickXMv} mV · Y ${status.joystickYMv} mV` : "No ADC on this board";
  const held = new Set(heldKeys(status.keys));
  for (const item of $("act-keys").children) item.classList.toggle("on", held.has(item.dataset.key));
}

/** Redraws the dialog from the board's latest status. */
export function renderActuators() {
  if (!actuatorDialogOpen()) return;
  const board = getBoard();
  if (board !== shown) follow(board);
  const status = shown?.connected ? shown.actuators : null;
  $("act-board").textContent = shown ? shown.displayName : "";
  const usable = Boolean(status) && shown.hasActuators;
  // Subscribe whenever the firmware has the status, not only once a read has decoded: a read that
  // didn't (a stale handle) left the dialog dead with nothing coming to revive it.
  if (shown?.connected && shown.hasActuators && !shown.actuatorsWatched) shown.watchActuators(true).catch(() => {});
  if (shown?.connected && shown.hasActuators && !status) retryRead(shown, "actuators");

  const set = (ids, enabled) => ids.forEach((id) => ($(id).disabled = !enabled));
  set(["act-tac-play"], usable && status.tachammerReady);
  set(["act-trig-limp"], usable && triggerUsable(status.trigger) && !finding);
  $("act-trig-limp").textContent = limpNow(status) ? "Stop" : "Limp";
  $("act-trig-limp").setAttribute("aria-pressed", String(limpNow(status)));
  set(["act-trig-find"], usable && triggerUsable(status.trigger) && Boolean(shown.triggerServo));
  const ends = shown?.triggerServo?.settings;
  set(["act-trig-swap"], usable && Boolean(ends) && travelValid(ends.open, ends.closed) && !finding);
  set(["act-wall-run"], usable && triggerUsable(status.trigger) && Boolean(status.wall));
  set(["act-wall-angle", "act-wall-dir", "act-wall-force"], usable && wallAngle === null);
  set(["act-spring-run"], usable && triggerUsable(status.trigger));
  // Return pulls with the force at zero: none is nothing to start (but a running one can stop).
  set(["act-return-run"], usable && triggerUsable(status.trigger) && (Number($("act-spring-zero").value) > 0 || spring?.mode === "return"));
  set(SPRING_SLIDERS, usable); // live while it runs
  set(["act-stop"], usable);

  if (!usable) {
    if (finding) findEnded();
    renderAlone(null);
    $("act-rail").textContent = !shown?.connected ? "Not connected."
      : !shown.hasActuators ? "This board's firmware has no actuators: update it."
      : "Waiting for the board's status… (if this stays, reload the page)";
    return;
  }
  const playing = TACHAMMER_WAVEFORMS.find((entry) => entry.id === status.tachammerWaveform);
  const live = status.tachammerWaveform === TACHAMMER_LIVE;
  $("act-tac-note").textContent = !status.tachammerReady ? "No I2S on this board." : live ? "Live: contact" : playing ? `Playing: ${playing.label}` : "";
  const alone = status.haptics?.state === HAPTIC_STATES.return;
  $("act-trig-readout").textContent = triggerSummary(status.trigger, spring ? "sprung" : alone ? "on its own" : null);
  followFinder(status.trigger);
  renderAlone(status);
  $("act-wall-readout").textContent = !status.wall ? "This board's firmware has no wall test: update it."
    : wallAngle === null ? "" : wallApproach(status.haptics, wallAngle);
  $("act-wall-result").textContent = wallSummary(status.wall);
  if (!alone) followSpring(status.trigger); // the board hasn't taken the spring yet: not its zero
  const read = [TRIGGER_STATES.limp, TRIGGER_STATES.spring, TRIGGER_STATES.contact].includes(status.trigger?.state);
  set(["act-trig-open", "act-trig-closed"], read && Boolean(shown.triggerServo) && !finding);
  set(["act-con-run"], shown.hasContact);
  set(["act-con-knock"], shown.hasContact && contactTimer !== null);
  $("act-con-readout").textContent = shown.hasContact ? hapticSummary(status.haptics) : "This board's firmware can't take contact frames: update it.";
  const limit = shown.triggerServo?.settings.currentLimitMa ?? TRIGGER_CURRENT_MA.max;
  if (Number($("act-spring-peak").max) !== limit) {
    $("act-spring-peak").max = limit;
    $("act-spring-peak").dispatchEvent(new Event("input"));
  }
  $("act-rail").textContent = status.railOn ? "Actuator supply on" : "Actuator supply off";
  $("act-rail").classList.toggle("good-text", status.railOn);
  renderInputs(status);
}

// ---- the trigger on its own ---------------------------------------------------------------------
// The board springs it back to Open whenever nothing in this dialog uses it (src/trigger_return.h).
const limpNow = (status) => status?.trigger?.state === TRIGGER_STATES.limp && !finding;

function renderAlone(status) {
  const testing = wallAngle !== null || spring !== null || finding !== null;
  const squeezed = status && !testing ? squeezePercent(status.haptics) : null;
  $("act-squeeze").firstElementChild.style.width = `${squeezed ?? 0}%`;
  $("act-squeeze").setAttribute("aria-valuenow", String(squeezed ?? 0));
  $("act-home-readout").textContent = !status || finding ? ""
    : triggerAloneText({ status, saved: shown.triggerReturn, settings: shown.triggerServo?.settings, testing });
}

/** Saves what pulls it back, at once while it runs. */
async function saveReturn() {
  const board = shown;
  if (!board?.connected) return say("The board isn't connected.", true);
  const pullMa = $("act-home-on").checked ? Number($("act-home-pull").value) : 0;
  try {
    await board.setTriggerReturn({ pullMa });
    say(pullMa ? `The trigger springs back to Open with ${pullMa} mA.` : "The trigger no longer springs back by itself.");
  } catch (error) {
    say(`${board.displayName}: ${error.message}.`, true);
  }
  renderTriggerSettings();
  renderActuators();
}

function findEnded() {
  finding = null;
  $("act-trig-find").textContent = "Find travel";
  $("act-trig-find").setAttribute("aria-pressed", "false");
  renderTravel();
}

/** Limp, then two squeezes by hand: the ends are where they turned round. */
async function toggleFind() {
  if (finding) {
    findEnded();
    return leaveTrigger("Stopped looking: the travel is as it was.");
  }
  testsEnded();
  finding = { travel: new TravelFinder(), startedMs: performance.now() };
  const mine = finding;
  $("act-trig-find").textContent = "Cancel";
  $("act-trig-find").setAttribute("aria-pressed", "true");
  renderTravel();
  renderActuators();
  if (!(await send({ command: ACTUATOR_COMMANDS.triggerLimp }, "Finding the travel: do what the line under Find travel says.")) && finding === mine) findEnded();
}

/** Each status while it looks: the position to the finder, and what came of it. */
function followFinder(trigger) {
  if (!finding) return;
  const { travel, startedMs } = finding;
  const stop = (why) => {
    findEnded();
    // Its own line last: leaving the trigger to itself would otherwise write over the reason.
    leaveTrigger("").then(() => say(why, true));
  };
  if (trigger?.state !== TRIGGER_STATES.limp) {
    if (performance.now() - startedMs > FIND_START_MS) stop("The board let go of the trigger before its travel was found: the board log says why.");
    return;
  }
  if (!positionKnown(trigger.position)) return stop(stuckAngle(trigger.position));
  travel.add(trigger.position, performance.now());
  if (travel.error) return stop(`${travel.error} The travel is as it was.`);
  renderTravel();
  if (travel.done) travelFound(travel);
}

async function travelFound({ done, text }) {
  findEnded();
  if (!(await saveTriggerSettings({ ...shownTriggerSettings(), ...done }))) return;
  await leaveTrigger(shown?.triggerReturn?.pullMa
    ? `${text} Let go: the trigger springs back to Open. If it closes instead, press Swap ends.` : `${text} Saved on the board.`);
}

function renderTravel() {
  $("act-trig-travel").textContent = finding ? finding.travel.text : travelSummary(shown?.connected ? shown.triggerServo?.settings : null);
}

// ---- the trigger servo's settings ---------------------------------------------------------------
const TRIGGER_INPUTS = { "act-trig-limit": "currentLimitMa", "act-trig-stiffness": "stiffness", "act-trig-damping": "damping" };

/** Shows the board's saved trigger settings, unless a slider is being dragged. */
function renderTriggerSettings() {
  if (!actuatorDialogOpen()) return;
  const saved = shown?.connected ? shown.triggerServo : null;
  for (const id of [...Object.keys(TRIGGER_INPUTS), "act-trig-reverse", "act-trig-defaults", "act-trig-hand"]) $(id).disabled = !saved;
  const readable = shown?.chars?.trigger; // the firmware keeps settings, but none have been read yet
  if (shown?.connected && readable && !saved) retryRead(shown, "trigger");
  $("act-trig-note").textContent = !shown?.connected ? ""
    : readable && !saved ? (shown.triggerServoUnreadable
      ? `The board's answer didn't read as settings (${shown.triggerServoUnreadable} bytes): reload the page.`
      : "Reading the trigger servo's settings…")
    : triggerServoNote(saved?.servo);
  renderTravel();
  const home = shown?.connected ? shown.triggerReturn : null;
  $("act-home-on").disabled = !home;
  $("act-home-pull").disabled = !home?.pullMa;
  $("act-home-on").checked = Boolean(home?.pullMa);
  if (home?.pullMa && !$("act-home-pull").matches(":active")) {
    $("act-home-pull").value = home.pullMa;
    $("act-home-pull").dispatchEvent(new Event("input"));
  }
  if (!saved) return;
  $("act-trig-hand").value = String(saved.settings.hand);
  for (const [id, key] of Object.entries(TRIGGER_INPUTS)) {
    if (document.activeElement === $(id) && $(id).matches(":active")) continue;
    $(id).value = saved.settings[key];
    $(id).dispatchEvent(new Event("input"));
  }
  $("act-trig-reverse").checked = saved.settings.reverse;
}

/** Saves what the controls show; a servo in use takes it at once. Returns whether the board did. */
async function saveTriggerSettings(settings) {
  const board = shown;
  if (!board?.connected) {
    say("The board isn't connected.", true);
    return false;
  }
  let saved = true;
  try {
    await board.setTriggerSettings(settings);
    say("Trigger servo settings saved.");
  } catch (error) {
    say(`${board.displayName}: ${error.message}.`, true);
    saved = false;
  }
  renderTriggerSettings();
  renderActuators();
  return saved;
}

const shownTriggerSettings = () => {
  const saved = shown?.triggerServo?.settings ?? TRIGGER_SETTINGS.defaults;
  const reverse = $("act-trig-reverse").checked;
  // The travel's ends are counts in the servo's own direction: reversing it makes them wrong.
  const travel = reverse === saved.reverse ? { open: saved.open, closed: saved.closed } : { open: 0, closed: 0 };
  return {
    ...Object.fromEntries(Object.entries(TRIGGER_INPUTS).map(([id, key]) => [key, Number($(id).value)])),
    reverse,
    hand: Number($("act-trig-hand").value),
    ...travel,
  };
};

const stuckAngle = (position) => `The trigger's angle is stuck at ${position}: its servo has counted more turns than this firmware can report. Update the firmware, or unplug the board and plug it in again, then set the travel.`;

/** Sets one end of the travel where the trigger is now. */
function setTravelEnd(end) {
  const position = shown?.actuators?.trigger?.position;
  if (position === undefined) return;
  if (!positionKnown(position)) return say(stuckAngle(position), true);
  saveTriggerSettings({ ...shownTriggerSettings(), [end]: travelEnd(position) });
}

// ---- the wall test -------------------------------------------------------------------------------
function wallEnded() {
  wallAngle = null;
  $("act-wall-run").textContent = "Start";
  $("act-wall-run").setAttribute("aria-pressed", "false");
}

function toggleWall() {
  if (wallAngle !== null) {
    wallEnded();
    leaveTrigger("Wall test stopped.");
    renderActuators();
    return;
  }
  testsEnded();
  const angle = Number($("act-wall-angle").value);
  const command = {
    command: ACTUATOR_COMMANDS.triggerWall,
    id: Number($("act-wall-dir").value),
    level: Number($("act-wall-force").value),
    value: angle * 10,
  };
  wallAngle = angle;
  $("act-wall-run").textContent = "Stop";
  $("act-wall-run").setAttribute("aria-pressed", "true");
  send(command, `Wall ${angle}° away: turn the horn into it.`).then(() => {
    if (!shown?.connected) wallEnded();
  });
  renderActuators();
}

// ---- the spring ----------------------------------------------------------------------------------
// The board renders Hooke's law itself (src/haptic_spring.h): from the force at zero, just off
// where the trigger was when it started, rising in proportion to the angle either way to the force
// at the full angle, then holding there; none once the trigger is back within the deadband. Return
// is the same law with the force at zero at every angle. A command while either runs retunes it
// with the same zero, so switching between them keeps it too.
const SPRING_BUTTONS = [["act-spring-run", "spring", "Spring"], ["act-return-run", "return", "Return"]];

function showSpringButtons() {
  for (const [id, mode, label] of SPRING_BUTTONS) {
    $(id).textContent = spring?.mode === mode ? "Stop" : label;
    $(id).setAttribute("aria-pressed", String(spring?.mode === mode));
  }
}

function springEnded() {
  spring = null;
  showSpringButtons();
  $("act-spring-readout").textContent = "";
  drawSpring();
}

const springSliders = () => ({
  zeroMa: Number($("act-spring-zero").value),
  peakMa: Number($("act-spring-peak").value),
  fullDeg: Number($("act-spring-full").value),
  damping: Number($("act-spring-damping").value),
  deadDeg: Number($("act-spring-dead").value),
});

/** The zero's command (13), then the law's (12), for a shape. */
function springCommands(shape) {
  return {
    zero: { command: ACTUATOR_COMMANDS.triggerHookeZero, id: springDeadbandDdeg(shape.deadDeg), value: shape.zeroMa },
    law: { command: ACTUATOR_COMMANDS.triggerHooke, id: shape.damping, level: springLevel(shape.fullDeg), value: shape.peakMa },
  };
}

const sentKeys = (commands) => ({ zero: JSON.stringify(commands.zero), law: JSON.stringify(commands.law) });

/**
 * The zero first, so the law starts with it, then the law; either may be null (unchanged). Firmware
 * from before the zero command refuses it: the law still runs, without a force at zero or a
 * deadband, and the dialog says so.
 */
function sendSpring({ zero, law }, done) {
  sending = sending.then(async () => {
    const board = shown;
    if (!board?.connected) return say("The board isn't connected.", true);
    let refused = null;
    if (zero) {
      try {
        await board.actuatorCommand(zero);
      } catch (error) {
        refused = error;
      }
    }
    try {
      if (law) await board.actuatorCommand(law);
    } catch (error) {
      return say(`${board.displayName}: ${error.message}.`, true);
    }
    if (refused) {
      say(`${board.displayName} didn't take the force at zero or the deadband (${refused.message}): its firmware may be older than this page. The spring runs without them.`, true);
    } else if (done) say(done);
  });
  return sending;
}

/** Spring or Return: starts it, stops it if it is the one running, or switches to it from the other. */
function toggleSpring(mode) {
  if (spring?.mode === mode) {
    springEnded();
    leaveTrigger(`${mode === "return" ? "Return" : "Spring"} stopped.`);
    renderActuators();
    return;
  }
  if (spring) {
    spring.mode = mode;
    showSpringButtons();
    retuneSpring();
    renderActuators();
    return;
  }
  testsEnded();
  const shape = springShape(mode, springSliders());
  const commands = springCommands(shape);
  spring = { mode, ...shape, zero: null, samples: [], sent: sentKeys(commands) };
  showSpringButtons();
  sendSpring(commands, springStartText(mode, shape));
  renderActuators();
}

/** A slider moved (or the mode changed) while it runs: what changed goes to the board, which keeps the zero. */
const retuneSpring = latestOnly(async () => {
  await sending; // read the sliders when the board can take a command, not before
  if (!spring) return;
  const shape = springShape(spring.mode, springSliders());
  const commands = springCommands(shape);
  const keys = sentKeys(commands);
  const changed = { zero: keys.zero !== spring.sent.zero ? commands.zero : null, law: keys.law !== spring.sent.law ? commands.law : null };
  if (!changed.zero && !changed.law) return;
  Object.assign(spring, shape, { sent: keys });
  drawSpring();
  await sendSpring(changed);
});

/** Each status while it runs: zero from the first reading, then a sample to plot. */
function followSpring(trigger) {
  // The board renders it as contact, every 2 ms (src/haptic_spring.h).
  if (!spring || trigger?.state !== TRIGGER_STATES.contact) return;
  if (spring.zero === null) spring.zero = trigger.position;
  const angle = springAngle(trigger.position, spring.zero);
  spring.samples.push({ angle, ma: Math.abs(trigger.currentMa) });
  if (spring.samples.length > SPRING_SAMPLES) spring.samples.shift();
  const { peakMa, fullDeg, zeroMa, deadDeg } = spring;
  $("act-spring-readout").textContent = springReadout(angle, trigger.currentMa, peakMa, fullDeg, zeroMa, deadDeg);
  drawSpring();
}

/** Current drawn against the angle from zero (dots, the last 20 s), and Hooke's law (the line). */
function drawSpring() {
  const { ctx, width, height } = fitCanvas($("act-spring-plot"));
  const style = getComputedStyle(document.documentElement);
  const color = (name) => style.getPropertyValue(name).trim();
  const pad = { left: 8, right: 8, top: 18, bottom: 18 };
  // Running, its own law; otherwise the Spring the sliders would start.
  const { peakMa, fullDeg, zeroMa, deadDeg } = spring ?? springShape("spring", springSliders());
  const most = Math.max(peakMa * 1.25, ...(spring?.samples ?? []).map((sample) => sample.ma));
  const x = (deg) => pad.left + ((Math.max(-200, Math.min(200, deg)) + 200) / 400) * (width - pad.left - pad.right);
  const y = (ma) => height - pad.bottom - (Math.min(ma, most) / most) * (height - pad.top - pad.bottom);
  for (const deg of [-180, -90, 0, 90, 180]) hairline(ctx, x(deg), pad.top, x(deg), height - pad.bottom, color("--screen-grid"));
  for (let i = 0; i <= 4; i++) hairline(ctx, x(-200), y((most * i) / 4), x(200), y((most * i) / 4), color("--screen-grid"));
  ctx.font = `11px ${color("--mono")}`;
  ctx.fillStyle = color("--screen-muted");
  ctx.textBaseline = "top";
  ctx.fillText(`${Math.round(most)} mA`, x(-200) + 4, 3);
  ctx.textBaseline = "bottom";
  ctx.fillText("−180°", x(-180) - 12, height - 2);
  ctx.fillText("0°", x(0) - 6, height - 2);
  ctx.fillText("+180°", x(180) - 18, height - 2);
  ctx.strokeStyle = color("--signal");
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let deg = -200; deg <= 200; deg += 5) {
    const point = [x(deg), y(springForceMa(deg, peakMa, fullDeg, zeroMa, deadDeg))];
    deg === -200 ? ctx.moveTo(...point) : ctx.lineTo(...point);
  }
  ctx.stroke();
  ctx.fillStyle = color("--screen-text");
  for (const { angle, ma } of spring?.samples ?? []) {
    ctx.beginPath();
    ctx.arc(x(angle), y(ma), 2, 0, 2 * Math.PI);
    ctx.fill();
  }
}

// ---- the Contact card ---------------------------------------------------------------------------
function contactObject() {
  return CONTACT_OBJECTS.find((object) => object.key === $("act-con-object").value) ?? CONTACT_OBJECTS[0];
}

function sendContact() {
  const board = shown;
  if (!board?.connected || !board.hasContact) return stopContact();
  const hand = board.triggerServo?.settings.hand || CONTACT_HANDS.left;
  const frame = contactFrame({
    hand,
    seq: contactSeq++,
    object: contactObject(),
    at: Number($("act-con-at").value) / 100,
    slip: Number($("act-con-slip").value) / 100,
    knock: knocks,
    knockStrength: knocks ? KNOCK_STRENGTH : 0,
  });
  board.sendContact(frame).catch((error) => {
    say(`${board.displayName}: ${error.message}.`, true);
    stopContact();
  });
}

function startContact() {
  if (contactTimer !== null || !shown?.hasContact) return;
  testsEnded(); /* the stop-all below ends them on the board */
  // The tests above would hold the actuators for their lease: let them go first.
  shown.actuatorCommand({ command: ACTUATOR_COMMANDS.stopAll }).catch(() => {});
  contactTimer = setInterval(sendContact, CONTACT_PERIOD_MS);
  sendContact();
  $("act-con-run").textContent = "Stop";
  $("act-con-run").setAttribute("aria-pressed", "true");
  say("Contact running: squeeze the trigger.");
  renderActuators();
}

/** Stops sending: the board lets go once the last frame's hold has passed. */
function stopContact() {
  if (contactTimer === null) return;
  clearInterval(contactTimer);
  contactTimer = null;
  $("act-con-run").textContent = "Start";
  $("act-con-run").setAttribute("aria-pressed", "false");
  if (actuatorDialogOpen()) renderActuators();
}

// ---- controls ---------------------------------------------------------------------------------
function showLevel(input, output, unit = "%") {
  const update = () => ($(output).textContent = `${$(input).value}${unit}`);
  $(input).addEventListener("input", update);
  update();
}

/** Puts the controls back where they were left in this browser, and keeps them from now on. */
function rememberControls() {
  let text = null;
  try {
    text = localStorage.getItem(REMEMBERED_KEY);
  } catch {
    // storage is blocked: the controls start at their defaults, as on a first visit
  }
  for (const [id, value] of Object.entries(parseRemembered(text, REMEMBERED))) {
    const before = $(id).value;
    $(id).value = value;
    if ($(id).value === "") $(id).value = before; // a choice this page no longer has
  }
  const save = () => {
    try {
      localStorage.setItem(REMEMBERED_KEY, JSON.stringify(Object.fromEntries(REMEMBERED.map((id) => [id, $(id).value]))));
    } catch {
      // storage is blocked or full: they still work, for this visit
    }
  };
  for (const id of REMEMBERED) $(id).addEventListener("change", save);
}

export function initActuators(options) {
  ({ getBoard } = options);
  fillSelect($("act-tac-wave"), TACHAMMER_WAVEFORMS);
  $("act-keys").replaceChildren(...Object.values(KEYS).map((key) => {
    const item = Object.assign(document.createElement("li"), { textContent: key });
    item.dataset.key = key;
    return item;
  }));
  showLevel("act-tac-level", "act-tac-level-out");
  Object.assign($("act-trig-limit"), { min: TRIGGER_SETTINGS.currentLimitMinMa, max: TRIGGER_SETTINGS.currentLimitMaxMa });
  Object.assign($("act-trig-stiffness"), { min: 0, max: TRIGGER_GAIN_SLIDER_MAX });
  Object.assign($("act-trig-damping"), { min: 0, max: TRIGGER_GAIN_SLIDER_MAX });
  for (const [id, key] of Object.entries(TRIGGER_INPUTS)) $(id).value = TRIGGER_SETTINGS.defaults[key];
  showLevel("act-trig-limit", "act-trig-limit-out", " mA");
  showLevel("act-trig-stiffness", "act-trig-stiffness-out", "");
  showLevel("act-trig-damping", "act-trig-damping-out", "");

  $("act-open").addEventListener("click", open);
  $("act-close").addEventListener("click", () => $("act-dialog").close());
  $("act-dialog").addEventListener("close", closed);

  $("act-tac-play").addEventListener("click", () =>
    send({ command: ACTUATOR_COMMANDS.tachammerPlay, id: Number($("act-tac-wave").value), level: levelOf("act-tac-level") }));
  $("act-trig-limp").addEventListener("click", () => {
    const limp = limpNow(shown?.actuators);
    testsEnded();
    if (limp) leaveTrigger("No longer limp.");
    else send({ command: ACTUATOR_COMMANDS.triggerLimp }, "Trigger limp: torque off.");
  });
  Object.assign($("act-spring-peak"), { min: TRIGGER_SLIDER_MIN_MA, max: TRIGGER_CURRENT_MA.max, value: 300 });
  fillSelect($("act-con-object"), CONTACT_OBJECTS.map(({ key, label }) => ({ id: key, label })));
  $("act-con-object").value = "wood";
  rememberControls(); // before the readouts beside them are filled in
  Object.assign($("act-home-pull"), { min: TRIGGER_RETURN.minMa, max: TRIGGER_RETURN.maxMa, value: TRIGGER_RETURN.defaultMa });
  showLevel("act-home-pull", "act-home-pull-out", " mA");
  $("act-home-on").addEventListener("change", saveReturn);
  $("act-home-pull").addEventListener("change", saveReturn);
  $("act-trig-find").addEventListener("click", toggleFind);
  $("act-trig-swap").addEventListener("click", () => {
    const { open, closed: shut, ...rest } = shownTriggerSettings();
    saveTriggerSettings({ ...rest, open: shut, closed: open });
  });
  showLevel("act-spring-zero", "act-spring-zero-out", " mA");
  showLevel("act-spring-peak", "act-spring-peak-out", " mA");
  showLevel("act-spring-full", "act-spring-full-out", "°");
  showLevel("act-spring-damping", "act-spring-damping-out", "%");
  showLevel("act-spring-dead", "act-spring-dead-out", "°");
  for (const id of SPRING_SLIDERS) {
    $(id).addEventListener("input", () => (spring ? retuneSpring() : drawSpring()));
  }
  $("act-spring-zero").addEventListener("input", renderActuators); // Return needs a force at zero
  $("act-spring-run").addEventListener("click", () => toggleSpring("spring"));
  $("act-return-run").addEventListener("click", () => toggleSpring("return"));
  showLevel("act-wall-angle", "act-wall-angle-out", "°");
  showLevel("act-wall-force", "act-wall-force-out", "% of the force limit");
  $("act-wall-run").addEventListener("click", toggleWall);
  // Saved when a slider is let go, so the servo isn't written at every step of a drag.
  for (const id of [...Object.keys(TRIGGER_INPUTS), "act-trig-reverse"]) {
    $(id).addEventListener("change", () => saveTriggerSettings(shownTriggerSettings()));
  }
  $("act-trig-defaults").addEventListener("click", () => {
    // Defaults for the feel; which hand it is and where its travel lies stay.
    const { hand, open, closed: shut, reverse } = shownTriggerSettings();
    saveTriggerSettings({ ...TRIGGER_SETTINGS.defaults, hand, reverse, open, closed: shut });
  });
  $("act-trig-hand").addEventListener("change", () => saveTriggerSettings(shownTriggerSettings()));
  $("act-trig-open").addEventListener("click", () => setTravelEnd("open"));
  $("act-trig-closed").addEventListener("click", () => setTravelEnd("closed"));

  showLevel("act-con-at", "act-con-at-out");
  showLevel("act-con-slip", "act-con-slip-out");
  $("act-con-run").addEventListener("click", () => (contactTimer === null ? startContact() : stopContact()));
  $("act-con-knock").addEventListener("click", () => knocks++);
  $("act-stop").addEventListener("click", () => {
    testsEnded();
    send({ command: ACTUATOR_COMMANDS.stopAll },
      shown?.triggerReturn?.pullMa ? "Stopped. The trigger stays limp until you close this or change how it springs back." : "Stopped.");
  });
}

/** The summary under Settings › Actuators, for the selected board. */
export function renderActuatorSummary() {
  const board = getBoard();
  const status = board?.connected ? board.actuators : null;
  $("act-open").disabled = !(board?.connected && board.hasActuators);
  if (!board?.connected) $("act-summary").textContent = "Connect a board to test its actuators.";
  else if (!board.hasActuators && board.actuatorsError) {
    // Chrome couldn't look the characteristic up (it said why): try again rather than give up.
    $("act-summary").textContent = `Couldn't reach this board's actuators (${board.actuatorsError}); trying again…`;
    retryLookup(board);
  } else if (!board.hasActuators) $("act-summary").textContent = "This board's firmware has no actuators: update it.";
  else if (!status) {
    $("act-summary").textContent = board.actuatorsError
      ? `Reading the board's status (${board.actuatorsError})…` : "Reading the board's status…";
    retryRead(board, "actuators");
  }
  else {
    const trigger = status.trigger?.state >= TRIGGER_STATES.ready;
    const parts = [["TacHammer", status.tachammerReady], ["trigger servo", trigger], ["joystick", status.analogReady]];
    const found = parts.filter(([, ready]) => ready).map(([name]) => name);
    $("act-summary").textContent = found.length ? `Ready: ${found.join(", ")}.` : "Nothing found on this board.";
  }
}
