import {document, window} from './central-context.js';
// The controller's actuators and inputs as the Actuators dialog shows them (actuator-view.js):
// the waveform library, in step with the firmware's src/actuator_library.h (ids go over the air;
// tests/dashboard/firmware-consistency checks the two), and the arithmetic for the readouts. Pure,
// so tests/dashboard/actuators.test.mjs can run it in Node.

import { HAPTIC_STATES } from "./haptic-contact.js";

// The TacHammer through the I2S amp (src/haptic_waveform.c has the shapes).
export const TACHAMMER_WAVEFORMS = [
  { id: 1, key: "CLICK", label: "Click" },
  { id: 2, key: "DOUBLE_CLICK", label: "Double click" },
  { id: 3, key: "KNOCK", label: "Knock (pulse, then brake)" },
  { id: 4, key: "HEARTBEAT", label: "Heartbeat ×3" },
  { id: 5, key: "TICKS", label: "Ticks, 10 Hz for 1 s" },
  { id: 6, key: "BUZZ_50HZ", label: "Buzz 50 Hz" },
  { id: 7, key: "BUZZ_150HZ", label: "Buzz 150 Hz" },
  { id: 8, key: "RAMP_UP", label: "Ramp up, 80 Hz" },
  { id: 9, key: "SWEEP", label: "Sweep 20 → 250 Hz" },
  { id: 10, key: "ENGINE", label: "Engine rumble, 30 Hz" },
  // The Drake LF cues tuned on the recording board (recording/haptics/effects.py), at most 70%.
  { id: 11, key: "FRICTION", label: "Sliding friction", drake: true },
  { id: 12, key: "IMPACT", label: "Sharp impact", drake: true },
  { id: 13, key: "DEEP_RUMBLE", label: "Deep rumble", drake: true },
];
export const TACHAMMER_DRAKE_MAX_LEVEL = 70; // TACHAMMER_DRAKE_MAX_LEVEL, actuator_library.h

/** The highest level (%) a TacHammer waveform plays at (tachammer_waveform_max_level()). */
export const tachammerMaxLevel = (id) => {
  const entry = TACHAMMER_WAVEFORMS.find((waveform) => waveform.id === id);
  return !entry ? 0 : entry.drake ? TACHAMMER_DRAKE_MAX_LEVEL : 100;
};

// The XL330 trigger servo (src/actuators/trigger_servo.c). Its state is enum dashboard_trigger_state
// (dashboard_wire.h); its models and settings are src/xl330_table.h's and src/xl330_setup.h's.
export const TRIGGER_STATES = { none: 0, missing: 1, ready: 2, limp: 3, spring: 4, contact: 5 };
export const TRIGGER_MODELS = { 1190: "XL330-M077", 1200: "XL330-M288" };
// A spring command's force (the hold's Goal Current, the spring's force at its full angle): the
// firmware takes 1 mA up to TRIGGER_CURRENT_LIMIT_MAX_MA and holds it to the saved Current Limit.
export const TRIGGER_CURRENT_MA = { min: 1, max: 900 };
export const TRIGGER_COUNTS_PER_TURN = 4096; // XL330_COUNTS_PER_TURN
// The settings saved on the board (struct trigger_settings, src/xl330_setup.h): its limits and the
// M077's factory gains as defaults.
export const TRIGGER_SETTINGS = Object.freeze({
  currentLimitMinMa: 10, // TRIGGER_CURRENT_LIMIT_MIN_MA
  currentLimitMaxMa: 900, // TRIGGER_CURRENT_LIMIT_MAX_MA
  gainMax: 16383, // TRIGGER_GAIN_MAX
  handMax: 2, // TRIGGER_HAND_MAX
  countsPerTurn: 4096, // XL330_COUNTS_PER_TURN: the travel's ends are positions within a turn
  travelMinCounts: 100, // HAPTIC_TRAVEL_MIN_COUNTS
  defaults: Object.freeze({ currentLimitMa: 900, stiffness: 400, damping: 400, reverse: false, hand: 0, open: 0, closed: 0 }),
});

// What the trigger is pulled back to Open with whenever nothing else uses it (src/xl330_setup.h).
export const TRIGGER_RETURN = Object.freeze({
  minMa: 15, // TRIGGER_RETURN_MIN_MA: the gears take ~9 mA of it
  maxMa: 300, // TRIGGER_RETURN_MAX_MA
  defaultMa: 40, // TRIGGER_RETURN_DEFAULT_MA
});

/**
 * What the dialog's controls were last set to, from the text it saved: { id: value } for the ids it
 * still has. The page sets only what each control takes, so a value out of range can't get through.
 */
export function parseRemembered(text, ids) {
  let saved = null;
  try {
    saved = JSON.parse(text);
  } catch {
    // nothing saved, or not by this page: the controls keep their defaults
  }
  if (saved === null || typeof saved !== "object") return {};
  return Object.fromEntries(ids.filter((id) => typeof saved[id] === "string").map((id) => [id, saved[id]]));
}

/** A Present Position (counts, multi-turn) as a travel end: its place within the turn. */
export const travelEnd = (position) => ((position % TRIGGER_COUNTS_PER_TURN) + TRIGGER_COUNTS_PER_TURN) % TRIGGER_COUNTS_PER_TURN;

/**
 * Whether a status position is where the trigger is. Firmware before 2026-12-13 held it to an int16's
 * ends once the servo had counted eight turns: it reads the same wherever the trigger is then, so both
 * ends of the travel were saved as one angle.
 */
export const positionKnown = (position) => position > -32768 && position < 32767;

/** Counts from open to closed, signed, the short way round (haptic_travel_counts()). */
export function travelCounts(open, closed) {
  const half = TRIGGER_COUNTS_PER_TURN / 2;
  return ((((closed - open + half) % TRIGGER_COUNTS_PER_TURN) + TRIGGER_COUNTS_PER_TURN) % TRIGGER_COUNTS_PER_TURN) - half;
}

/** Whether a travel is one the board renders on (haptic_travel_valid()): unset (equal ends) isn't. */
export function travelValid(open, closed) {
  const size = Math.abs(travelCounts(open, closed));
  return size >= TRIGGER_SETTINGS.travelMinCounts && size < TRIGGER_COUNTS_PER_TURN / 2;
}

/** One line on the travel, for the dialog. */
export function travelSummary(settings) {
  if (!settings) return "";
  if (settings.open === settings.closed) return "Travel not set: press Find travel, or Limp and set each end.";
  const size = Math.abs(travelCounts(settings.open, settings.closed));
  if (!travelValid(settings.open, settings.closed)) return `Travel ${size} counts: too short or over half a turn, set it again.`;
  return `Travel ${((size * 360) / TRIGGER_COUNTS_PER_TURN).toFixed(0)}° (${settings.open} open → ${settings.closed} closed)`;
}
// Hardware Error Status's bits (XL330_HARDWARE_ERROR_*, src/xl330_table.h).
export const TRIGGER_FAULTS = { 0x01: "input voltage", 0x04: "overheating", 0x10: "electrical shock or too little power", 0x20: "overload" };

/** The faults a Hardware Error Status names, in words. */
export const triggerFaults = (status) =>
  Object.entries(TRIGGER_FAULTS).filter(([bit]) => status & Number(bit)).map(([, name]) => name);

/** The trigger's position in degrees, 0 at the encoder's zero. */
export const triggerDegrees = (position) => (position * 360) / TRIGGER_COUNTS_PER_TURN;

/** Whether the trigger servo can be driven: on the controller wiring, and not known to be another model. */
export function triggerUsable(trigger) {
  if (!trigger || trigger.state === TRIGGER_STATES.none) return false;
  return trigger.state !== TRIGGER_STATES.missing || !trigger.model || Boolean(TRIGGER_MODELS[trigger.model]);
}

/**
 * One line on the trigger servo from the status's `trigger` part (wire.js), for the dialog. The board
 * renders everything that pushes as contact, so `what` says what runs when it isn't contact frames.
 */
export function triggerSummary(trigger, what = null) {
  if (!trigger) return "This board's firmware predates the trigger servo: update it.";
  const s = TRIGGER_STATES;
  const model = TRIGGER_MODELS[trigger.model] ?? `model ${trigger.model}`;
  switch (trigger.state) {
    case s.none:
      return "Not on this board's wiring.";
    case s.missing:
      return trigger.model ? `${model} answered, but only an XL330 can be set up.` : "No servo answered when the board last looked. Spring or Limp looks again.";
    case s.ready:
      return `${model}, set up. Spring or Limp to read it.`;
    case s.limp:
    case s.spring:
    case s.contact: {
      const how = trigger.state === s.spring ? "sprung" : trigger.state === s.contact ? what ?? "rendering contact" : "limp";
      const supply = trigger.voltage ? `${trigger.voltage.toFixed(1)} V · ${trigger.temperatureC} °C` : null;
      return [model, how, `${triggerDegrees(trigger.position).toFixed(1)}°`, `${trigger.currentMa} mA`, supply].filter(Boolean).join(" · ");
    }
    default:
      return `Unknown state ${trigger.state}.`;
  }
}

/** How far the trigger is squeezed, in whole percent, or null while the board doesn't say. */
export function squeezePercent(haptics) {
  const known = [HAPTIC_STATES.return, HAPTIC_STATES.free, HAPTIC_STATES.wall].includes(haptics?.state);
  return known ? Math.round((haptics.travel / 65535) * 100) : null;
}

/**
 * One line on the trigger by itself: `saved` is the board's { pullMa } (null for firmware without
 * it), `settings` its travel, `testing` whether something in the dialog has the trigger.
 */
export function triggerAloneText({ status, saved, settings, testing }) {
  if (!saved) return "This board's firmware can't do this: update it.";
  if (!settings || !travelValid(settings.open, settings.closed)) return "Find the travel first: the board needs to know where Open is.";
  const squeezed = squeezePercent(status.haptics);
  if (!testing && squeezed !== null) return `Squeezed ${squeezed}%`;
  if (saved.pullMa === 0) return "Off: the trigger stays where you leave it.";
  const s = TRIGGER_STATES;
  if (testing || [s.limp, s.spring, s.contact].includes(status.trigger?.state)) return "Waiting for the test below to end.";
  if (status.trigger?.state === s.missing) return "No servo answered: the board looks again every few seconds.";
  return "Stopped. It starts again when you change it here or close this.";
}

/**
 * The wall test's readout while it runs, from the status's `haptics` (wire.js): how far the
 * trigger is from the wall, which sits half way along the travel the board made of twice the
 * angle. `angleDeg` is the wall's angle as started.
 */
export function wallApproach(haptics, angleDeg) {
  if (!haptics) return "";
  if (haptics.state === HAPTIC_STATES.wall) return "On the wall: push into it.";
  if (haptics.state !== HAPTIC_STATES.free) return "Starting…";
  const toWall = ((32768 - haptics.travel) / 65535) * 2 * angleDeg;
  return `Free: ${Math.max(0, toWall).toFixed(1)}° to the wall.`;
}

// The spring's zero (src/haptic_spring.h): with a force at zero, a deadband of at least
// HAPTIC_SPRING_MIN_DEAD_COUNTS, and once back inside it the spring stays off until turned out
// HAPTIC_SPRING_WAKE_COUNTS past it.
export const SPRING_ZERO = Object.freeze({ minDeadCounts: 6, wakeCounts: 6 });

/** The deadband the board uses, degrees: `deadDeg`, but at least its minimum with a force at zero. */
export function springDeadDeg(zeroMa, deadDeg) {
  const least = (SPRING_ZERO.minDeadCounts * 360) / TRIGGER_COUNTS_PER_TURN;
  return zeroMa > 0 ? Math.max(deadDeg, least) : deadDeg;
}

/**
 * The spring to zero (src/haptic_spring.h): its force at `angleDeg` from zero, on the line from
 * `zeroMa` (held to `peakMa`) at zero to `peakMa` at `fullDeg` either way, then `peakMa`; none
 * within the deadband, where the trigger rests once it is back. Near zero it is at most 1 mA a count
 * (~11 a degree), so the trigger can stop there instead of swinging through.
 */
export function springForceMa(angleDeg, peakMa, fullDeg, zeroMa = 0, deadDeg = 0) {
  const away = Math.abs(angleDeg);
  if (away <= springDeadDeg(zeroMa, deadDeg)) return 0;
  const zero = Math.min(zeroMa, peakMa);
  return Math.min(zero + (peakMa - zero) * Math.min(away / fullDeg, 1), (away * TRIGGER_COUNTS_PER_TURN) / 360);
}

/** The deadband command's `id`: tenths of a degree, 0-100. */
export const springDeadbandDdeg = (deadDeg) => Math.min(100, Math.max(0, Math.round(deadDeg * 10)));

/**
 * The law the board runs for the dialog's sliders. Return is the force at zero at every angle:
 * the spring's line from it to itself.
 */
export function springShape(mode, { zeroMa, peakMa, fullDeg, damping, deadDeg }) {
  return mode === "return"
    ? { zeroMa, peakMa: Math.max(TRIGGER_CURRENT_MA.min, zeroMa), fullDeg: 180, damping, deadDeg }
    : { zeroMa, peakMa, fullDeg, damping, deadDeg };
}

/** What the dialog says as Spring or Return starts. */
export function springStartText(mode, { zeroMa, peakMa, fullDeg, deadDeg }) {
  const rest = `none within ±${deadDeg}° of where it started`;
  if (mode === "return") return `Return: ${zeroMa} mA back toward where it started at any angle, ${rest}.`;
  const start = zeroMa > 0 ? `${Math.min(zeroMa, peakMa)} mA just off zero` : "none at zero";
  return `Spring: ${start}, rising to ${peakMa} mA at ±${fullDeg}°, ${rest}. Turn the trigger either way and let go.`;
}

/** The spring command's `level`: where its force is full, in percent of 180° (2048 counts, 1-100). */
export const springLevel = (fullDeg) => Math.min(100, Math.max(1, Math.round((fullDeg / 180) * 100)));

/**
 * Wraps an async `send` so a burst of calls (a slider being dragged) sends only what is newest:
 * while one send runs, any further calls become one more send once it ends. `send` reads the
 * values it sends when it runs, so that one carries the latest.
 */
export function latestOnly(send) {
  let running = false;
  let again = false;
  return async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await send();
      } while (again);
    } finally {
      running = false;
      again = false;
    }
  };
}

/** Degrees from the spring's zero, for a status position (counts, multi-turn). */
export const springAngle = (position, zero) => ((position - zero) * 360) / TRIGGER_COUNTS_PER_TURN;

/** The spring's readout for one status: where the horn is, what it draws, and what Hooke's law says there. */
export function springReadout(angleDeg, currentMa, peakMa, fullDeg, zeroMa = 0, deadDeg = 0) {
  const sign = angleDeg > 0 ? "+" : angleDeg < 0 ? "−" : "";
  const expected = Math.round(springForceMa(angleDeg, peakMa, fullDeg, zeroMa, deadDeg));
  return `${sign}${Math.abs(angleDeg).toFixed(1)}° from zero · drawing ${Math.abs(currentMa)} mA · the spring there: ${expected} mA`;
}

/** The last timed touch (wire.js's `wall`), or "" before the first. */
export function wallSummary(wall) {
  if (!wall?.touches) return "";
  const force = wall.peakMa
    ? `half its force in ${wall.riseMs.toFixed(1)} ms, peak ${wall.peakMa} mA at ${wall.peakMs.toFixed(1)} ms`
    : "no force: it rested on the wall";
  return `Touch ${wall.touches}: met it at ${wall.speedDps}°/s · ${force} · ${wall.pastDeg.toFixed(2)}° past the wall`;
}

/** One line on what the board knows of the servo (wire.js's decodeTriggerServo().servo). */
export function triggerServoNote(servo) {
  if (!servo) return "This board's firmware can't keep trigger servo settings: update it.";
  const faults = triggerFaults(servo.hardwareError);
  const fault = faults.length ? ` It last reported: ${faults.join(", ")}.` : "";
  if (!servo.found) return `Saved on the board. The servo takes them when the board finds it.${fault}`;
  const which = `ID ${servo.id}, firmware ${servo.firmware}`;
  return servo.inStep ? `Saved on the board; the servo (${which}) has them.${fault}`
    : `Saved on the board. The servo (${which}) takes them the next time Spring or Limp uses it.${fault}`;
}

// enum sysid_key in src/sysid_wire.h: the buttons wired to the board's pads, as key events carry them.
export const KEYS = { 1: "up", 2: "down", 3: "left", 4: "right", 5: "stick" };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The stick's position for drawing, -1 to 1 each way, from its voltages on a 3.3 V supply. */
export function stickPoint(xMv, yMv, supplyMv = 3300) {
  const half = supplyMv / 2;
  return { x: clamp((xMv - half) / half, -1, 1), y: clamp((yMv - half) / half, -1, 1) };
}

/** The held keys' names from the status's bitmask (bit key - 1). */
export const heldKeys = (mask) => Object.entries(KEYS).filter(([key]) => mask & (1 << (key - 1))).map(([, name]) => name);
