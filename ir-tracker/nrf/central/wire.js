import {document, window} from './central-context.js';
// Wire formats shared with the firmware (src/sysid_wire.h for the recorded data streams,
// src/dashboard_wire.h for the control service). Pure functions only, no DOM or Bluetooth, so
// tests/dashboard/wire.test.mjs can run them in Node. Everything on the wire is little-endian.
import { KEYS, TACHAMMER_WAVEFORMS, TRIGGER_CURRENT_MA, TRIGGER_RETURN, TRIGGER_SETTINGS } from "./actuators.js";

// Control service: LED, mouse settings, latency (DASHBOARD_PROTOCOL_VERSION in dashboard_wire.h).
export const PROTOCOL_VERSION = 2;
// Data streams: IMU, mic envelope, events, board info (SYSID_WIRE_VERSION in sysid_wire.h).
export const DATA_VERSION = 1;

export const TELEMETRY_SERVICE = "6f524c01-0001-4a3c-9d21-1122334455aa";
export const TELEMETRY_LED = "6f524c01-0003-4a3c-9d21-1122334455aa";
export const TELEMETRY_MOUSE = "6f524c01-0004-4a3c-9d21-1122334455aa";
export const TELEMETRY_LATENCY = "6f524c01-0005-4a3c-9d21-1122334455aa";
export const TELEMETRY_BATTERY = "6f524c01-0006-4a3c-9d21-1122334455aa";
export const TELEMETRY_POWER = "6f524c01-0007-4a3c-9d21-1122334455aa";
export const TELEMETRY_IMU_RANGES = "6f524c01-0008-4a3c-9d21-1122334455aa";
export const TELEMETRY_MOTION_WAKE = "6f524c01-0009-4a3c-9d21-1122334455aa";
export const TELEMETRY_CLOCK = "6f524c01-000a-4a3c-9d21-1122334455aa";
export const TELEMETRY_TEMPERATURE_OFFSET = "6f524c01-000b-4a3c-9d21-1122334455aa";
export const TELEMETRY_IMU_CALIBRATION = "6f524c01-000c-4a3c-9d21-1122334455aa";
export const TELEMETRY_IMU_CALIBRATION_FULL = "6f524c01-0013-4a3c-9d21-1122334455aa";
export const TELEMETRY_ACTUATORS = "6f524c01-000d-4a3c-9d21-1122334455aa";
export const TELEMETRY_JOYSTICK = "6f524c01-000e-4a3c-9d21-1122334455aa";
export const TELEMETRY_IR_LEDS = "6f524c01-000f-4a3c-9d21-1122334455aa";
export const TELEMETRY_TRIGGER = "6f524c01-0019-4a3c-9d21-1122334455aa"; // -0013- on 1BDE's firmware before 2026-12-15
export const TELEMETRY_CONTACT = "6f524c01-0014-4a3c-9d21-1122334455aa"; // contact frames (haptic-contact.js)
export const TELEMETRY_CRASH = "6f524c01-0015-4a3c-9d21-1122334455aa"; // the last crash's core dump (crash.js)
export const TELEMETRY_TIMING = "6f524c01-0016-4a3c-9d21-1122334455aa"; // whether the real-time loops kept time (timing.js)
export const TELEMETRY_BOARD_LOG = "6f524c01-0017-4a3c-9d21-1122334455aa"; // the board's log as text, while subscribed (timing.js)
export const TELEMETRY_TRIGGER_RETURN = "6f524c01-0018-4a3c-9d21-1122334455aa"; // what pulls the trigger back to Open
export const DATA_SERVICE = "6f524c03-0001-4a3c-9d21-1122334455aa";
export const DATA_IMU = "6f524c03-0002-4a3c-9d21-1122334455aa";
export const DATA_ENVELOPE = "6f524c03-0003-4a3c-9d21-1122334455aa";
export const DATA_EVENTS = "6f524c03-0004-4a3c-9d21-1122334455aa";
export const DATA_INFO = "6f524c03-0005-4a3c-9d21-1122334455aa";
export const DATA_SPECTRUM = "6f524c03-0006-4a3c-9d21-1122334455aa";
export const DATA_CLOCK = "6f524c03-0007-4a3c-9d21-1122334455aa";
// -0008- was the gyro spectrum (firmware 1.5.0 only): retired, never reused.
// On-board recording (src/logger/log_service.c; formats in src/log_format.h, LOG_WIRE_VERSION).
export const LOG_SERVICE = "6f524c04-0001-4a3c-9d21-1122334455aa";
export const LOG_COMMAND = "6f524c04-0002-4a3c-9d21-1122334455aa";
export const LOG_STATUS = "6f524c04-0003-4a3c-9d21-1122334455aa";
export const LOG_DATA = "6f524c04-0004-4a3c-9d21-1122334455aa";
export const LOG_VERSION = 1;
export const LOG_STATES = ["idle", "recording", "erasing", "reading", "full", "error"];
// The board's microphone, streamed for Talk (src/audio/audio_service.c; formats in src/audio_wire.h,
// AUDIO_WIRE_VERSION). Its UUIDs are the old keyword service's: -0003, -0004, -0006 and -0007 (clips,
// voice settings, the voice model, its vocabulary) were retired with voice commands, 2026-11-10.
export const AUDIO_SERVICE = "6f524c05-0001-4a3c-9d21-1122334455aa";
export const AUDIO_COMMAND = "6f524c05-0002-4a3c-9d21-1122334455aa";
export const AUDIO_STREAM = "6f524c05-0005-4a3c-9d21-1122334455aa";
export const AUDIO_VERSION = 1;
const AUDIO_HEADER_BYTES = 10;
const LOG_STATUS_BYTES = 36;
const LOG_ERASE_CONFIRM = 0xe5a5e5a5;

export const MOUSE_SETTINGS_BYTES = 4;
export const MOUSE_SPEED_PERCENT = { min: 10, default: 100, max: 300 };

// struct dashboard_latency_report / dashboard_latency_command in dashboard_wire.h.
export const LATENCY_REPORT_BYTES = 57;
export const LATENCY_COMMAND_RESET = 1;

const IMU_HEADER_BYTES = 12;
const IMU_SAMPLE_BYTES = 25;
const ENVELOPE_HEADER_BYTES = 10;
const SPECTRUM_HEADER_BYTES = 13;
// A spectrum level byte is half-dB steps above this (MIC_SPECTRUM_FLOOR_DBFS in mic_spectrum.h).
export const SPECTRUM_FLOOR_DBFS = -127.5;
const EVENT_BYTES = 12;
const BOARD_INFO_BYTES = 20;
const Q14 = 16384;

// enum sysid_event_type in sysid_wire.h.
export const EVENT_TYPES = {
  1: "sync", 2: "press", 3: "release", 4: "temperature", 5: "tap", 6: "double_tap", 7: "keyword", 8: "key_press", 9: "key_release",
};

/** A key event's key ("up", "down", "left", "right", "stick"), from its peak (enum sysid_key). */
export const keyFromEvent = (peak) => KEYS[peak] ?? "unknown";
const CLOCK_PAIR_BYTES = 15;

/** A temperature event's value in degrees C: the IMU's raw OUT_TEMP count, signed, 256 per degree from 25. */
export function temperatureFromEvent(peak) {
  return 25 + ((peak << 16) >> 16) / 256;
}

/**
 * Decodes one IMU batch: consecutive samples, raw counts as sent (scale them with the board
 * info's gyroDpsPerLsb / accelGPerLsb). Times are the board's microseconds, low 32 bits only.
 */
export function decodeImuBatch(view) {
  if (view.byteLength < IMU_HEADER_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  const count = view.getUint8(1);
  if (view.byteLength !== IMU_HEADER_BYTES + count * IMU_SAMPLE_BYTES) return null;
  const i16 = (offset) => view.getInt16(offset, true);
  const firstSeq = view.getUint32(2, true);
  const samples = [];
  for (let i = 0; i < count; i++) {
    const at = IMU_HEADER_BYTES + i * IMU_SAMPLE_BYTES;
    samples.push({
      seq: (firstSeq + i) >>> 0,
      tUs: view.getUint32(at, true),
      gyroRaw: [i16(at + 4), i16(at + 6), i16(at + 8)],
      accelRaw: [i16(at + 10), i16(at + 12), i16(at + 14)],
      quat: { w: i16(at + 16) / Q14, x: i16(at + 18) / Q14, y: i16(at + 20) / Q14, z: i16(at + 22) / Q14 },
      atRest: Boolean(view.getUint8(at + 24) & 1),
    });
  }
  return { firstSeq, gyroBiasDps: [i16(6) / 100, i16(8) / 100, i16(10) / 100], samples };
}

/** Decodes one mic envelope batch: the peak level of consecutive 1 ms windows. */
export function decodeEnvelopeBatch(view) {
  if (view.byteLength < ENVELOPE_HEADER_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  const count = view.getUint8(1);
  if (view.byteLength !== ENVELOPE_HEADER_BYTES + count * 2) return null;
  const peaks = Array.from({ length: count }, (_, i) => view.getUint16(ENVELOPE_HEADER_BYTES + i * 2, true));
  return { firstWindow: view.getUint32(2, true), tUs: view.getUint32(6, true), peaks };
}

/**
 * Decodes one mic spectrum batch: consecutive frames, each the level of every frequency bin in
 * dBFS (SPECTRUM_FLOOR_DBFS or below reads as the floor). Bin b is centered on
 * b * micRateHz / (2 * bins); frames start frameSamples mic samples apart.
 */
export function decodeSpectrumBatch(view) {
  if (view.byteLength < SPECTRUM_HEADER_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  const count = view.getUint8(1);
  const bins = view.getUint8(2);
  if (!bins || view.byteLength !== SPECTRUM_HEADER_BYTES + count * bins) return null;
  const frames = Array.from({ length: count }, (_, frame) => {
    const levels = new Float32Array(bins);
    for (let b = 0; b < bins; b++) levels[b] = view.getUint8(SPECTRUM_HEADER_BYTES + frame * bins + b) / 2 + SPECTRUM_FLOOR_DBFS;
    return levels;
  });
  return {
    frameSamples: view.getUint16(3, true),
    firstFrame: view.getUint32(5, true),
    tUs: view.getUint32(9, true),
    bins,
    frames,
  };
}

/** Decodes one event (EVENT_TYPES; sync, tap and double_tap come only from older firmware). */
export function decodeEvent(view) {
  if (view.byteLength !== EVENT_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  return {
    type: EVENT_TYPES[view.getUint8(1)] ?? "unknown",
    seq: view.getUint32(2, true),
    tUs: view.getUint32(6, true),
    peak: view.getUint16(10, true),
  };
}

const hexId = (id) => id.toString(16).toUpperCase().padStart(4, "0");

/**
 * Decodes one radio clock pair (struct sysid_clock_pair): the source board's packet `counter`
 * happened at sourceTUs on the source's clock and tUs on this board's, both low 32 bits.
 */
export function decodeClockPair(view) {
  if (view.byteLength !== CLOCK_PAIR_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  return {
    sourceBoard: hexId(view.getUint16(1, true)),
    counter: view.getUint32(3, true),
    sourceTUs: view.getUint32(7, true),
    tUs: view.getUint32(11, true),
  };
}

/** Decodes the board info: its ID and the scales its data needs. */
export function decodeBoardInfo(view) {
  if (view.byteLength !== BOARD_INFO_BYTES || view.getUint8(0) !== DATA_VERSION) return null;
  return {
    boardId: hexId(view.getUint16(1, true)),
    imuRateHz: view.getUint16(3, true),
    gyroDpsPerLsb: view.getFloat32(5, true),
    accelGPerLsb: view.getFloat32(9, true),
    micRateHz: view.getUint16(13, true),
    envelopeWindowSamples: view.getUint8(15),
    imuDropped: view.getUint32(16, true),
  };
}

/** Number of items lost between two consecutive 32-bit sequence numbers (wrap aware). */
export function missedSince(previousSeq, seq) {
  return (seq - previousSeq - 1) >>> 0;
}

const clampByte = (value) => Math.max(0, Math.min(255, Math.round(value)));

/** Encodes the LED color the firmware's dashboard_decode_led_color() expects. */
export function encodeLedColor({ red, green, blue }) {
  return Uint8Array.of(PROTOCOL_VERSION, clampByte(red), clampByte(green), clampByte(blue));
}

/** Decodes the color the board's LED shows (read and notified), or null if it is not that. */
export function decodeLedColor(view) {
  if (view.byteLength !== 4 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return { red: view.getUint8(1), green: view.getUint8(2), blue: view.getUint8(3) };
}

// The IMU's full-scale ranges (struct dashboard_imu_ranges, imu_format.h): degrees/sec and g.
export const GYRO_RANGES_DPS = [125, 250, 500, 1000, 2000];
export const ACCEL_RANGES_G = [2, 4, 8, 16];
const IMU_RANGES_BYTES = 4;

/** Encodes the ranges the firmware's dashboard_decode_imu_ranges() expects; null for one it lacks. */
export function encodeImuRanges({ gyroDps, accelG }) {
  if (!GYRO_RANGES_DPS.includes(gyroDps) || !ACCEL_RANGES_G.includes(accelG)) return null;
  const bytes = new Uint8Array(IMU_RANGES_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint16(1, gyroDps, true);
  view.setUint8(3, accelG);
  return bytes;
}

/** Decodes the ranges the board reads back, or null if they are not that. */
export function decodeImuRanges(view) {
  if (view.byteLength !== IMU_RANGES_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const ranges = { gyroDps: view.getUint16(1, true), accelG: view.getUint8(3) };
  return GYRO_RANGES_DPS.includes(ranges.gyroDps) && ACCEL_RANGES_G.includes(ranges.accelG) ? ranges : null;
}

/** Encodes wake on motion as the firmware's dashboard_decode_motion_wake() expects. */
export const encodeMotionWake = (enabled) => Uint8Array.of(PROTOCOL_VERSION, enabled ? 1 : 0);

/** Decodes whether the board wakes on motion (true/false), or null. */
export function decodeMotionWake(view) {
  if (view.byteLength !== 2 || view.getUint8(0) !== PROTOCOL_VERSION || view.getUint8(1) > 1) return null;
  return view.getUint8(1) === 1;
}

// The thermometer's calibration (struct dashboard_temperature_offset, dashboard_wire.h): what to add
// to the IMU's temperature on this board. 0.01 °C on the wire, degrees here.
const TEMPERATURE_OFFSET_MAX_CENTI_C = 3000; // IMU_TEMPERATURE_OFFSET_MAX_CENTI_C

/** Encodes an offset as dashboard_decode_temperature_offset() expects; null for one it refuses. */
export function encodeTemperatureOffset(offsetC) {
  const centiC = Math.round(offsetC * 100);
  if (!Number.isFinite(centiC) || Math.abs(centiC) > TEMPERATURE_OFFSET_MAX_CENTI_C) return null;
  const bytes = new Uint8Array(3);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setInt16(1, centiC, true);
  return bytes;
}

/** Decodes the board's offset in degrees, or null if it is not one. */
export function decodeTemperatureOffset(view) {
  if (view.byteLength !== 3 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return view.getInt16(1, true) / 100;
}

// The IMU's calibration (struct dashboard_imu_calibration, dashboard_wire.h; imu_format.h): the
// accelerometer's offset (g) and gain, then the gyro's gain, per axis. A gain is the fraction the
// value is multiplied up by (0.011 is ×1.011). µg and ppm on the wire.
export const IMU_CALIBRATION_BYTES = 37;
export const IMU_CAL_LIMITS = { accelOffsetG: 0.2, gain: 0.05, cross: 0.05 }; // IMU_CAL_ACCEL_OFFSET_MAX_UG, IMU_CAL_GAIN_MAX_PPM, IMU_CAL_CROSS_MAX_PPM
export const UNCALIBRATED = Object.freeze({ accelOffsetG: [0, 0, 0], accelGain: [0, 0, 0], gyroGain: [0, 0, 0], accelCross: [0, 0, 0], gyroCross: [0, 0, 0] });

/** Encodes a calibration as dashboard_decode_imu_calibration() expects; null for one it refuses. */
export function encodeImuCalibration({ accelOffsetG, accelGain, gyroGain }) {
  const words = [...accelOffsetG.map((g) => Math.round(g * 1e6)), ...[...accelGain, ...gyroGain].map((gain) => Math.round(gain * 1e6))];
  const limits = [...Array(3).fill(IMU_CAL_LIMITS.accelOffsetG * 1e6), ...Array(6).fill(IMU_CAL_LIMITS.gain * 1e6)];
  if (words.length !== 9 || words.some((word, i) => !Number.isFinite(word) || Math.abs(word) > Math.round(limits[i]))) return null;
  const bytes = new Uint8Array(IMU_CALIBRATION_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  words.forEach((word, i) => view.setInt32(1 + 4 * i, word, true));
  return bytes;
}

/** Decodes the board's calibration, or null if it is not one. */
export function decodeImuCalibration(view) {
  if (view.byteLength !== IMU_CALIBRATION_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const word = (i) => view.getInt32(1 + 4 * i, true) / 1e6;
  return { accelOffsetG: [0, 1, 2].map(word), accelGain: [3, 4, 5].map(word), gyroGain: [6, 7, 8].map(word) };
}

// The same with the cross-axis terms (struct dashboard_imu_calibration_full, firmware from
// 2026-12-06, on a characteristic of its own): the nine numbers above, then the accelerometer's and
// the gyro's cross-axis terms (XY, XZ, YZ), ppm on the wire. Written whole; a write to the 37-byte
// characteristic, from a page that doesn't know them, clears them.
export const IMU_CALIBRATION_FULL_BYTES = 61;

/** Encodes a calibration as dashboard_decode_imu_calibration_full() expects; null for one it refuses. */
export function encodeImuCalibrationFull({ accelOffsetG, accelGain, gyroGain, accelCross = [0, 0, 0], gyroCross = [0, 0, 0] }) {
  const words = [...accelOffsetG.map((g) => Math.round(g * 1e6)), ...[...accelGain, ...gyroGain, ...accelCross, ...gyroCross].map((v) => Math.round(v * 1e6))];
  const limits = [...Array(3).fill(IMU_CAL_LIMITS.accelOffsetG), ...Array(6).fill(IMU_CAL_LIMITS.gain), ...Array(6).fill(IMU_CAL_LIMITS.cross)].map((limit) => Math.round(limit * 1e6));
  if (words.length !== 15 || words.some((word, i) => !Number.isFinite(word) || Math.abs(word) > limits[i])) return null;
  const bytes = new Uint8Array(IMU_CALIBRATION_FULL_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  words.forEach((word, i) => view.setInt32(1 + 4 * i, word, true));
  return bytes;
}

/** Decodes the board's calibration with its cross-axis terms, or null if it is not one. */
export function decodeImuCalibrationFull(view) {
  if (view.byteLength !== IMU_CALIBRATION_FULL_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const word = (i) => view.getInt32(1 + 4 * i, true) / 1e6;
  return {
    accelOffsetG: [0, 1, 2].map(word), accelGain: [3, 4, 5].map(word), gyroGain: [6, 7, 8].map(word),
    accelCross: [9, 10, 11].map(word), gyroCross: [12, 13, 14].map(word),
  };
}

// The radio clock sync (struct dashboard_clock_status, dashboard_wire.h).
export const CLOCK_ROLES = ["listener", "source"];
export const CLOCK_STATES = ["searching", "synced", "broadcasting", "failed"];

/** Encodes a role ("listener" or "source") as dashboard_decode_clock_role() expects; null otherwise. */
export function encodeClockRole(role) {
  const index = CLOCK_ROLES.indexOf(role);
  return index < 0 ? null : Uint8Array.of(PROTOCOL_VERSION, index);
}

/** Decodes the board's clock role and state, and the source it hears (or is), or null. */
export function decodeClockStatus(view) {
  if (view.byteLength !== 5 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const source = view.getUint16(3, true);
  return {
    role: CLOCK_ROLES[view.getUint8(1)] ?? "unknown",
    state: CLOCK_STATES[view.getUint8(2)] ?? "unknown",
    sourceBoard: source ? hexId(source) : null,
  };
}

/** Encodes the mouse settings the firmware's dashboard_decode_mouse_settings() expects. */
export function encodeMouseSettings({ enabled, speedPercent }) {
  const bytes = new Uint8Array(MOUSE_SETTINGS_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint8(1, enabled ? 1 : 0);
  // Out-of-range speeds clamp to what the firmware accepts rather than being rejected by it.
  const speed = Math.max(MOUSE_SPEED_PERCENT.min, Math.min(MOUSE_SPEED_PERCENT.max, Math.round(speedPercent)));
  view.setUint16(2, speed, true);
  return bytes;
}

/** Decodes the mouse settings the board reads and notifies, or null if they are not that. */
export function decodeMouseSettings(view) {
  if (view.byteLength !== MOUSE_SETTINGS_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return { enabled: view.getUint8(1) !== 0, speedPercent: view.getUint16(2, true) };
}

/**
 * Decodes the bench latency probe's results, or null if they are not that. Times stay in
 * microseconds, as sent: "ack" is IMU sample to the host's radio acknowledging the HID report,
 * "queue" is IMU sample to the report being handed to the board's Bluetooth stack.
 */
export function decodeLatencyReport(view) {
  if (view.byteLength !== LATENCY_REPORT_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const u32 = (offset) => view.getUint32(offset, true);
  return {
    elapsedMs: u32(1),
    imuSamples: u32(5),
    reports: u32(9),
    deferred: u32(13),
    sendErrors: u32(17),
    connIntervalUs: u32(21),
    ackUs: { min: u32(25), p50: u32(29), p90: u32(33), p99: u32(37), max: u32(41) },
    queueUs: { p50: u32(45), max: u32(49) },
    loopMaxUs: u32(53),
  };
}

// struct dashboard_battery in dashboard_wire.h; enum battery_state in battery_level.h.
export const BATTERY_BYTES = 11;
export const BATTERY_STATES = ["absent", "discharging", "charging", "charged", "fault"];

/** Decodes a battery reading, or null if it is not one. Unknown values come back as null. */
export function decodeBattery(view) {
  if (view.byteLength !== BATTERY_BYTES || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const percent = view.getUint8(2);
  const temp = view.getInt16(7, true);
  const hours = view.getUint16(9, true);
  return {
    state: BATTERY_STATES[view.getUint8(1)] ?? "unknown",
    percent: percent === 0xff ? null : percent,
    volts: view.getUint16(3, true) / 1000,
    currentMa: view.getInt16(5, true) / 10,
    tempC: temp === -32768 ? null : temp / 10,
    hoursLeft: hours === 0xffff ? null : hours,
  };
}

/** Puts the board to sleep (as a 5 s USER hold does); a USER press wakes it. */
export const encodeSleep = () => Uint8Array.of(PROTOCOL_VERSION, 1); // POWER_COMMAND_SLEEP
export const encodeStorage = () => Uint8Array.of(PROTOCOL_VERSION, 2); // POWER_COMMAND_STORAGE

/** Encodes the command that clears the latency probe, to start a measurement. */
export function encodeLatencyReset() {
  return Uint8Array.of(PROTOCOL_VERSION, LATENCY_COMMAND_RESET);
}

/** Decodes the on-board recorder's status. */
export function decodeLogStatus(view) {
  if (view.byteLength !== LOG_STATUS_BYTES || view.getUint8(0) !== LOG_VERSION) return null;
  const u32 = (offset) => view.getUint32(offset, true);
  return {
    state: LOG_STATES[view.getUint8(1)] ?? "unknown",
    error: view.getInt16(2, true),
    usedBytes: u32(4),
    capacityBytes: u32(8),
    sessionTag: u32(12),
    recordingS: u32(16),
    droppedBytes: u32(20),
    read: { offset: u32(24), length: u32(28), crc32: u32(32) },
  };
}

/** Starts recording to the board's flash. Boards started together share sessionTag. */
export function encodeLogStart(sessionTag, hostEpochMs) {
  const bytes = new Uint8Array(14);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, LOG_VERSION);
  view.setUint8(1, 1);
  view.setUint32(2, sessionTag, true);
  view.setBigUint64(6, BigInt(Math.round(hostEpochMs)), true);
  return bytes;
}

export const encodeLogStop = () => Uint8Array.of(LOG_VERSION, 2);

/** Erases the whole log. The confirmation word is what stops a stray write from doing it. */
export function encodeLogErase() {
  const bytes = new Uint8Array(6);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, LOG_VERSION);
  view.setUint8(1, 3);
  view.setUint32(2, LOG_ERASE_CONFIRM, true);
  return bytes;
}

/** Asks for log bytes [offset, offset + length) to be streamed back on the data characteristic. */
export function encodeLogRead(offset, length) {
  const bytes = new Uint8Array(10);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, LOG_VERSION);
  view.setUint8(1, 4);
  view.setUint32(2, offset, true);
  view.setUint32(6, length, true);
  return bytes;
}

/** One read-out chunk: the offset of its first byte, then the bytes. */
export function decodeLogChunk(view) {
  if (view.byteLength < 4) return null;
  return { offset: view.getUint32(0, true), bytes: new Uint8Array(view.buffer, view.byteOffset + 4, view.byteLength - 4) };
}

/** Starts the board streaming its mic (ADPCM) as stream `streamId`, until encodeStreamStop(). */
export const encodeStreamStart = (streamId) => Uint8Array.of(AUDIO_VERSION, 2, streamId & 0xff, (streamId >> 8) & 0xff);
export const encodeStreamStop = () => Uint8Array.of(AUDIO_VERSION, 3);

/** One chunk of the microphone stream: where it starts, the ADPCM state, and its bytes. */
export function decodeAudioChunk(view) {
  if (view.byteLength <= AUDIO_HEADER_BYTES || view.getUint8(0) !== AUDIO_VERSION) return null;
  return {
    streamId: view.getUint16(1, true),
    firstSample: view.getUint32(3, true),
    predictor: view.getInt16(7, true),
    stepIndex: view.getUint8(9),
    adpcm: new Uint8Array(view.buffer, view.byteOffset + AUDIO_HEADER_BYTES, view.byteLength - AUDIO_HEADER_BYTES),
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** IEEE CRC-32, matching Zephyr's crc32_ieee(). */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// The Actuators dialog's test commands and the board's status (struct dashboard_actuator_command /
// dashboard_actuator_status, dashboard_wire.h). 3-5 were the ERM's and 6-8 the B2122 servo's,
// retired with them.
export const ACTUATOR_COMMANDS = {
  stopAll: 1, tachammerPlay: 2, triggerSpring: 9, triggerLimp: 10, triggerWall: 11, triggerHooke: 12, triggerHookeZero: 13,
};
// The spring's deadband, tenths of a degree (ACTUATOR_SPRING_DEADBAND_MAX_DDEG).
export const ACTUATOR_SPRING_DEADBAND_MAX_DDEG = 100;
// The wall test's angle, tenths of a degree (ACTUATOR_WALL_MIN_DDEG/MAX_DDEG).
export const ACTUATOR_WALL_DDEG = { min: 50, max: 890 };
export const ACTUATOR_STATUS_BYTES = 38;
const ACTUATOR_STATUS_BYTES_BEFORE_WALL = 27; // firmware from before the wall test
const ACTUATOR_STATUS_BYTES_BEFORE_TRIGGER = 15; // firmware from before the trigger servo

const inList = (list, id) => list.some((entry) => entry.id === id);
const isLevel = (level) => Number.isInteger(level) && level >= 1 && level <= 100;
const within = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

/** Whether the firmware would take a command (dashboard_decode_actuator_command()). */
function actuatorCommandValid({ command, id, level, value }) {
  const c = ACTUATOR_COMMANDS;
  switch (command) {
    case c.stopAll:
    case c.triggerLimp:
      return true;
    case c.tachammerPlay:
      return inList(TACHAMMER_WAVEFORMS, id) && isLevel(level);
    case c.triggerSpring:
      return within(value, TRIGGER_CURRENT_MA.min, TRIGGER_CURRENT_MA.max);
    case c.triggerWall:
      return within(id, 0, 1) && isLevel(level) && within(value, ACTUATOR_WALL_DDEG.min, ACTUATOR_WALL_DDEG.max);
    case c.triggerHooke:
      return within(value, TRIGGER_CURRENT_MA.min, TRIGGER_CURRENT_MA.max) && isLevel(level) && within(id, 0, 100);
    case c.triggerHookeZero:
      return within(value, 0, TRIGGER_CURRENT_MA.max) && within(id, 0, ACTUATOR_SPRING_DEADBAND_MAX_DDEG);
    default:
      return false;
  }
}

/** Encodes a command ({ command, id, level, value }, unused fields 0) as the firmware expects; null for one it refuses. */
export function encodeActuatorCommand({ command, id = 0, level = 0, value = 0 }) {
  if (!actuatorCommandValid({ command, id, level, value })) return null;
  const bytes = new Uint8Array(6);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint8(1, command);
  view.setUint8(2, id);
  view.setUint8(3, level);
  view.setUint16(4, value, true);
  return bytes;
}

/**
 * Decodes the board's actuator status, or null if it is not one. `trigger` is the XL330 trigger
 * servo's part ({ state, model, position, currentMa, voltage (V), temperatureC }; all but state
 * and model 0 unless it is being read) and `haptics` what it does with contact frames ({ state
 * (haptic-contact.js's HAPTIC_STATES), travel (0 open to 65535 closed) }); both null from firmware
 * too old to send them. `wall` is the wall test's last touch ({ touches, speedDps, riseMs, peakMs,
 * peakMa, pastDeg }: wall_probe.h), null from firmware before it.
 */
export function decodeActuatorStatus(view) {
  const length = view.byteLength;
  const lengths = [ACTUATOR_STATUS_BYTES, ACTUATOR_STATUS_BYTES_BEFORE_WALL, ACTUATOR_STATUS_BYTES_BEFORE_TRIGGER];
  if (!lengths.includes(length) || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const flags = view.getUint8(1);
  return {
    railOn: Boolean(flags & 0x01),
    tachammerReady: Boolean(flags & 0x02),
    analogReady: Boolean(flags & 0x10),
    tachammerWaveform: view.getUint8(2) || null,
    keys: view.getUint8(4),
    joystickXMv: view.getUint16(11, true),
    joystickYMv: view.getUint16(13, true),
    trigger: length === ACTUATOR_STATUS_BYTES_BEFORE_TRIGGER ? null : {
      state: view.getUint8(15),
      model: view.getUint16(16, true),
      position: view.getInt16(18, true),
      currentMa: view.getInt16(20, true),
      voltage: view.getUint8(22) / 10,
      temperatureC: view.getUint8(23),
    },
    haptics: length === ACTUATOR_STATUS_BYTES_BEFORE_TRIGGER ? null : {
      state: view.getUint8(24),
      travel: view.getUint16(25, true),
    },
    wall: length !== ACTUATOR_STATUS_BYTES ? null : {
      touches: view.getUint8(27),
      speedDps: view.getUint16(28, true),
      riseMs: view.getUint16(30, true) / 10,
      peakMs: view.getUint16(32, true) / 10,
      peakMa: view.getUint16(34, true),
      pastDeg: view.getUint16(36, true) / 100,
    },
  };
}

// The trigger servo's settings and what the board knows of the servo (struct dashboard_trigger_settings
// and dashboard_trigger_servo, dashboard_wire.h): the host writes the 13 bytes of settings and reads
// them back followed by 4 about the servo.
const TRIGGER_REVERSE = 0x01; // DASHBOARD_TRIGGER_REVERSE
const TRIGGER_SERVO_FOUND = 0x01; // DASHBOARD_TRIGGER_SERVO_FOUND
const TRIGGER_SERVO_IN_STEP = 0x02; // DASHBOARD_TRIGGER_SERVO_IN_STEP

/** Whether the firmware would take these settings (trigger_settings_valid()). */
export function triggerSettingsValid({ currentLimitMa, stiffness, damping, reverse, hand, open, closed }) {
  const t = TRIGGER_SETTINGS;
  return typeof reverse === "boolean" && within(currentLimitMa, t.currentLimitMinMa, t.currentLimitMaxMa) &&
    within(stiffness, 0, t.gainMax) && within(damping, 0, t.gainMax) && within(hand, 0, t.handMax) &&
    within(open, 0, t.countsPerTurn - 1) && within(closed, 0, t.countsPerTurn - 1);
}

/** Encodes settings as dashboard_decode_trigger_settings() expects; null for ones it refuses. */
export function encodeTriggerSettings(settings) {
  if (!triggerSettingsValid(settings)) return null;
  const bytes = new Uint8Array(13);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint8(1, settings.reverse ? TRIGGER_REVERSE : 0);
  view.setUint16(2, settings.currentLimitMa, true);
  view.setUint16(4, settings.stiffness, true);
  view.setUint16(6, settings.damping, true);
  view.setUint8(8, settings.hand);
  view.setUint16(9, settings.open, true);
  view.setUint16(11, settings.closed, true);
  return bytes;
}

/**
 * Decodes the board's reply: { settings: { currentLimitMa, stiffness, damping, reverse, hand, open,
 * closed }, servo: { found, inStep, id, firmware, hardwareError } }, or null if it is not that.
 */
export function decodeTriggerServo(view) {
  if (view.byteLength !== 17 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const flags = view.getUint8(13);
  return {
    settings: {
      currentLimitMa: view.getUint16(2, true),
      stiffness: view.getUint16(4, true),
      damping: view.getUint16(6, true),
      reverse: (view.getUint8(1) & TRIGGER_REVERSE) !== 0,
      hand: view.getUint8(8),
      open: view.getUint16(9, true),
      closed: view.getUint16(11, true),
    },
    servo: {
      found: (flags & TRIGGER_SERVO_FOUND) !== 0,
      inStep: (flags & TRIGGER_SERVO_IN_STEP) !== 0,
      id: view.getUint8(14),
      firmware: view.getUint8(15),
      hardwareError: view.getUint8(16),
    },
  };
}

// What the trigger is pulled back to Open with whenever nothing else uses it (struct
// dashboard_trigger_return, dashboard_wire.h): mA, 0 for none.

/** Whether the firmware would take this pull (trigger_return_valid()). */
export const triggerReturnValid = ({ pullMa }) => pullMa === 0 || within(pullMa, TRIGGER_RETURN.minMa, TRIGGER_RETURN.maxMa);

/** Encodes it as dashboard_decode_trigger_return() expects; null for one it refuses. */
export function encodeTriggerReturn(wanted) {
  if (!triggerReturnValid(wanted)) return null;
  return Uint8Array.of(PROTOCOL_VERSION, 0, wanted.pullMa & 255, wanted.pullMa >>> 8);
}

/** Decodes the board's, or null if it is not one. */
export function decodeTriggerReturn(view) {
  if (view.byteLength !== 4 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return { pullMa: view.getUint16(2, true) };
}

// The joystick's response curve (struct dashboard_joystick_tuning, dashboard_wire.h; joystick_mouse.h):
// a dead zone (% of the stick's reach), then slowGain * d + fastGain * d³ counts a second.
export const JOYSTICK_LIMITS = { deadzoneMaxPercent: 40, gainMax: 5000 }; // JOYSTICK_DEADZONE_MAX_PERCENT, JOYSTICK_GAIN_MAX
export const JOYSTICK_DEFAULT = Object.freeze({ deadzonePercent: 8, slowGain: 450, fastGain: 1050 }); // JOYSTICK_*_DEFAULT

/** Whether the firmware would take a curve (joystick_tuning_valid()). */
export function joystickTuningValid({ deadzonePercent, slowGain, fastGain }) {
  const within = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
  return within(deadzonePercent, JOYSTICK_LIMITS.deadzoneMaxPercent) && within(slowGain, JOYSTICK_LIMITS.gainMax) &&
    within(fastGain, JOYSTICK_LIMITS.gainMax) && slowGain + fastGain > 0;
}

/** Encodes a curve as dashboard_decode_joystick_tuning() expects; null for one it refuses. */
export function encodeJoystickTuning(tuning) {
  if (!joystickTuningValid(tuning)) return null;
  const bytes = new Uint8Array(6);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint8(1, tuning.deadzonePercent);
  view.setUint16(2, tuning.slowGain, true);
  view.setUint16(4, tuning.fastGain, true);
  return bytes;
}

/** Decodes the board's curve, or null if it is not one. */
export function decodeJoystickTuning(view) {
  if (view.byteLength !== 6 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return { deadzonePercent: view.getUint8(1), slowGain: view.getUint16(2, true), fastGain: view.getUint16(4, true) };
}

// The IR tracking LEDs (struct dashboard_ir_leds, dashboard_wire.h; src/ir_led_drive.h): on or off
// and a level, which the board holds as a steady average current whatever the cell's charge.
export const IR_LEDS = Object.freeze({
  count: 5, // IR_LED_COUNT
  fullAverageMa: 60, // IR_LED_FULL_AVERAGE_MA, each LED at 100%
  levelMinPercent: 1, // IR_LED_LEVEL_MIN_PERCENT
  levelMaxPercent: 100, // IR_LED_LEVEL_MAX_PERCENT
  levelDefaultPercent: 50, // IR_LED_LEVEL_DEFAULT_PERCENT
});
const IR_LEDS_ON = 1; // DASHBOARD_IR_LEDS_ON

/** Whether the firmware would take these settings (ir_led_settings_valid()). */
export function irLedsValid({ on, levelPercent }) {
  return typeof on === "boolean" && Number.isInteger(levelPercent) &&
    levelPercent >= IR_LEDS.levelMinPercent && levelPercent <= IR_LEDS.levelMaxPercent;
}

/** Encodes settings as dashboard_decode_ir_leds() expects; null for ones it refuses. */
export function encodeIrLeds(settings) {
  if (!irLedsValid(settings)) return null;
  return Uint8Array.of(PROTOCOL_VERSION, settings.on ? IR_LEDS_ON : 0, settings.levelPercent);
}

/** Decodes the board's settings, or null if they are not that. */
export function decodeIrLeds(view) {
  if (view.byteLength !== 3 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  return { on: (view.getUint8(1) & IR_LEDS_ON) !== 0, levelPercent: view.getUint8(2) };
}

/** What all the LEDs draw from the cell on average at a level, in mA. */
export const irLedsCellMa = (levelPercent) => (levelPercent * IR_LEDS.fullAverageMa * IR_LEDS.count) / 100;

export const TELEMETRY_CONTROL = "6f524c01-0010-4a3c-9d21-1122334455aa";

export const TELEMETRY_HEALTH = "6f524c01-0011-4a3c-9d21-1122334455aa";
export const TELEMETRY_PROFILE = "6f524c01-0012-4a3c-9d21-1122334455aa";

// The last crash's core dump (struct dashboard_crash_request / _status / _chunk, dashboard_wire.h): a
// write says what the next read gives, the status or a piece of the stream from an offset.
export const CRASH_COMMANDS = Object.freeze({ status: 0, read: 1, erase: 2 }); // enum dashboard_crash_command
export const CRASH_CHUNK = 200; // DASHBOARD_CRASH_CHUNK

/** A crash request ({ command, offset }) as dashboard_decode_crash_request() takes it. */
export function encodeCrashRequest({ command, offset = 0 }) {
  if (!Object.values(CRASH_COMMANDS).includes(command) || !Number.isInteger(offset) || offset < 0 || offset > 0xffffffff) return null;
  const bytes = new Uint8Array(6);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, PROTOCOL_VERSION);
  view.setUint8(1, command);
  view.setUint32(2, offset, true);
  return bytes;
}

/** The board's crash status ({ present, truncated, length, crc32 }), or null if it isn't one. */
export function decodeCrashStatus(view) {
  if (view.byteLength !== 12 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const flags = view.getUint8(1);
  return { present: Boolean(flags & 1), truncated: Boolean(flags & 2), length: view.getUint32(4, true), crc32: view.getUint32(8, true) };
}

/** A piece of the stream ({ offset, bytes }), or null if it isn't one. */
export function decodeCrashChunk(view) {
  if (view.byteLength < 8 || view.getUint8(0) !== PROTOCOL_VERSION) return null;
  const count = view.getUint16(2, true);
  if (view.byteLength !== 8 + count || count > CRASH_CHUNK) return null;
  return { offset: view.getUint32(4, true), bytes: new Uint8Array(view.buffer, view.byteOffset + 8, count).slice() };
}
