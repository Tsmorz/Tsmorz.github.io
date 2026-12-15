import {document, window} from './central-context.js';
// HC/1, the haptic contact frame (src/haptic_contact.h, docs/haptics.md): what a gripper is
// touching, for one hand. The board renders it itself (a wall on the trigger servo, taps and
// vibration on the Drake), so a frame describes the object and what the robot feels, never a force
// or a waveform. The Actuators dialog's Contact card sends them to test the feel; the camera sends
// the same 22 bytes from a robot. Pure, so tests/dashboard/haptic-contact.test.mjs runs it in Node
// against the C encoder's bytes.

export const CONTACT_VERSION = 1; // HAPTIC_CONTACT_VERSION
export const CONTACT_BYTES = 22; // HAPTIC_CONTACT_SIZE
export const CONTACT_HANDS = Object.freeze({ either: 0, left: 1, right: 2 }); // enum haptic_hand
const TOUCHING = 0x01; // HAPTIC_CONTACT_TOUCHING
export const CONTACT_LIMITS = Object.freeze({
  travelFull: 65535, // HAPTIC_TRAVEL_FULL
  permille: 1000, // HAPTIC_PERMILLE
  hzMin: 20, // HAPTIC_HZ_MIN
  hzMax: 500, // HAPTIC_HZ_MAX
  holdMinMs: 20, // HAPTIC_HOLD_MIN_MS
  holdMaxMs: 250, // HAPTIC_HOLD_MAX_MS
  holdDefaultMs: 150, // HAPTIC_HOLD_DEFAULT_MS
});

// What the board is doing with them (enum haptic_state, src/haptic_render.h), as the status says.
export const HAPTIC_STATES = Object.freeze({ off: 0, free: 1, wall: 2, noTravel: 3, busy: 4, return: 5 });

/**
 * Objects to try, as a robot's gripper might report them: how stiff and damped each is (per mille
 * of the board's stiffest, most damped wall), how hard it pushes back before it gives way (per
 * mille of the force limit), and how it rings when struck (a decaying sine: hard things ring
 * higher and longer). Starting points to tune on the bench, not measurements.
 */
export const CONTACT_OBJECTS = Object.freeze([
  { key: "foam", label: "Foam", stiffness: 120, damping: 700, force: 350, tapHz: 60, tapDecayMs: 6, tapGain: 30 },
  { key: "fruit", label: "Ripe fruit", stiffness: 250, damping: 600, force: 300, tapHz: 70, tapDecayMs: 8, tapGain: 70 },
  { key: "rubber", label: "Rubber ball", stiffness: 380, damping: 450, force: 700, tapHz: 85, tapDecayMs: 10, tapGain: 110 },
  { key: "egg", label: "Egg (gives way)", stiffness: 900, damping: 200, force: 180, tapHz: 220, tapDecayMs: 6, tapGain: 120 },
  { key: "plastic", label: "Plastic cup", stiffness: 600, damping: 300, force: 450, tapHz: 180, tapDecayMs: 12, tapGain: 160 },
  { key: "wood", label: "Wooden block", stiffness: 850, damping: 250, force: 1000, tapHz: 140, tapDecayMs: 18, tapGain: 220 },
  { key: "metal", label: "Metal can", stiffness: 1000, damping: 150, force: 1000, tapHz: 300, tapDecayMs: 45, tapGain: 255 },
]);

const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const hzValid = (hz) => whole(hz, CONTACT_LIMITS.hzMin, CONTACT_LIMITS.hzMax);

/** Whether the board takes a frame (haptic_contact_valid()). */
export function contactValid(frame) {
  const l = CONTACT_LIMITS;
  return (frame.hand === CONTACT_HANDS.left || frame.hand === CONTACT_HANDS.right) && typeof frame.touching === "boolean" &&
    whole(frame.seq, 0, 255) && whole(frame.position, 0, l.travelFull) &&
    whole(frame.stiffness, 0, l.permille) && whole(frame.damping, 0, l.permille) && whole(frame.force, 0, l.permille) &&
    hzValid(frame.tapHz) && whole(frame.tapDecayMs, 1, 255) && whole(frame.tapGain, 0, 255) &&
    whole(frame.vibration, 0, 255) && (frame.vibration === 0 ? whole(frame.vibrationHz, 0, 65535) : hzValid(frame.vibrationHz)) &&
    whole(frame.event, 0, 255) && whole(frame.eventStrength, 0, 255) && whole(frame.holdMs, l.holdMinMs, l.holdMaxMs);
}

/** Encodes a frame as haptic_contact_decode() expects; null for one it refuses. */
export function encodeContact(frame) {
  if (!contactValid(frame)) return null;
  const bytes = new Uint8Array(CONTACT_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, CONTACT_VERSION);
  view.setUint8(1, frame.hand);
  view.setUint8(2, frame.touching ? TOUCHING : 0);
  view.setUint8(3, frame.seq);
  view.setUint16(4, frame.position, true);
  view.setUint16(6, frame.stiffness, true);
  view.setUint16(8, frame.damping, true);
  view.setUint16(10, frame.force, true);
  view.setUint16(12, frame.tapHz, true);
  view.setUint8(14, frame.tapDecayMs);
  view.setUint8(15, frame.tapGain);
  view.setUint16(16, frame.vibrationHz, true);
  view.setUint8(18, frame.vibration);
  view.setUint8(19, frame.event);
  view.setUint8(20, frame.eventStrength);
  view.setUint8(21, frame.holdMs);
  return bytes;
}

/** Decodes a frame, or null if it is not one the board would take. */
export function decodeContact(view) {
  if (view.byteLength !== CONTACT_BYTES || view.getUint8(0) !== CONTACT_VERSION) return null;
  const flags = view.getUint8(2);
  if (flags & ~TOUCHING) return null;
  const frame = {
    hand: view.getUint8(1),
    touching: (flags & TOUCHING) !== 0,
    seq: view.getUint8(3),
    position: view.getUint16(4, true),
    stiffness: view.getUint16(6, true),
    damping: view.getUint16(8, true),
    force: view.getUint16(10, true),
    tapHz: view.getUint16(12, true),
    tapDecayMs: view.getUint8(14),
    tapGain: view.getUint8(15),
    vibrationHz: view.getUint16(16, true),
    vibration: view.getUint8(18),
    event: view.getUint8(19),
    eventStrength: view.getUint8(20),
    holdMs: view.getUint8(21),
  };
  return contactValid(frame) ? frame : null;
}

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * A frame for one of CONTACT_OBJECTS: `at` (0 open to 1 closed) is where the fingers meet it, null
 * for none between them; `slip` (0-1) how fast it slides in them, felt at `slipHz`; `knock` the
 * running count of knocks and `knockStrength` (0-1) the newest one's.
 */
export function contactFrame({ hand, seq, object, at, slip = 0, slipHz = 160, knock = 0, knockStrength = 0, holdMs = CONTACT_LIMITS.holdDefaultMs }) {
  const vibration = Math.round(clamp01(slip) * 255);
  return {
    hand,
    touching: at !== null && at !== undefined,
    seq: seq & 0xff,
    position: Math.round(clamp01(at ?? 1) * CONTACT_LIMITS.travelFull),
    stiffness: object.stiffness,
    damping: object.damping,
    force: object.force,
    tapHz: object.tapHz,
    tapDecayMs: object.tapDecayMs,
    tapGain: object.tapGain,
    vibrationHz: vibration ? Math.round(Math.min(CONTACT_LIMITS.hzMax, Math.max(CONTACT_LIMITS.hzMin, slipHz))) : 0,
    vibration,
    event: knock & 0xff,
    eventStrength: Math.round(clamp01(knockStrength) * 255),
    holdMs,
  };
}

/** Whether a board set to `boardHand` renders frames for `frameHand` (haptic_contact_for_hand()). */
export const contactForHand = (boardHand, frameHand) => boardHand === CONTACT_HANDS.either || boardHand === frameHand;

/** One line on what the board is doing with the frames, from the status's `haptics` (wire.js). */
export function hapticSummary(haptics) {
  if (!haptics) return "This board's firmware predates contact: update it.";
  const percent = `${Math.round((haptics.travel / CONTACT_LIMITS.travelFull) * 100)}%`;
  switch (haptics.state) {
    case HAPTIC_STATES.off:
      return "No contact frames arriving.";
    case HAPTIC_STATES.free:
      return `Free · trigger at ${percent}`;
    case HAPTIC_STATES.wall:
      return `On the object · trigger at ${percent}`;
    case HAPTIC_STATES.noTravel:
      return "Frames arriving, but the trigger's travel isn't set: only the Drake plays.";
    case HAPTIC_STATES.busy:
      return "Frames arriving, but the tests above have the actuators (Stop all frees them).";
    case HAPTIC_STATES.return:
      return `No contact frames arriving · trigger at ${percent}, springing back to Open.`;
    default:
      return `Unknown state ${haptics.state}.`;
  }
}
