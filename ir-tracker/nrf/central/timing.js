import {document, window} from './central-context.js';
// The controller's timing health (telemetry -0016-, src/timing_wire.h) and its board log (-0017-,
// src/telemetry/log_stream.h): whether contact's 2 ms steps, the Drake's live stream and the servo
// bus kept time, and the board's own log lines, for the panel under Boards. Pure, so
// tests/dashboard/timing.test.mjs runs it in Node.

export const TIMING_VERSION = 1;
export const TIMING_BYTES = 64;
const CPU_UNKNOWN = 255;
/* A contact step this late (the step is 2 ms) is worth saying: the servo held the old force. */
const LATE_GAP_US = 5000;
const BUSY_PERCENT = 85;

/** Decodes the 64-byte timing health, or null for another length or version. */
export function decodeTiming(view) {
  if (view.byteLength !== TIMING_BYTES || view.getUint8(0) !== TIMING_VERSION) return null;
  const u32 = (at) => view.getUint32(at, true);
  const cpu = view.getUint8(1);
  return {
    cpuBusyPercent: cpu === CPU_UNKNOWN ? null : cpu,
    contactRateHz: view.getUint16(2, true),
    uptimeMs: u32(4),
    contactSessions: u32(8), contactSteps: u32(12), contactLongestGapUs: u32(16), contactLate: u32(20),
    contactWorstGapUs: u32(24),
    drakeSessions: u32(28), drakeDry: u32(32), drakeWriteErrors: u32(36), drakeDrainTimeouts: u32(40),
    busTransfers: u32(44), busTimeouts: u32(48), busBad: u32(52),
    imuLongestDrainUs: u32(56),
    statusDropped: u32(60),
  };
}

const ms = (us) => `${(us / 1000).toFixed(us < 10000 ? 1 : 0)} ms`;

/** One line for the panel, and whether anything in it needs a look. Null without timing health. */
export function timingSummary(t) {
  if (!t) return null;
  const issues = [];
  if (t.contactSessions && t.contactLongestGapUs > LATE_GAP_US) issues.push(`contact steps up to ${ms(t.contactLongestGapUs)} apart`);
  if (t.drakeDry) issues.push(`Drake ran dry ${t.drakeDry}×`);
  if (t.drakeWriteErrors || t.drakeDrainTimeouts) issues.push("Drake stream errors");
  if (t.busBad) issues.push(`${t.busBad} servo bus errors`);
  if (t.cpuBusyPercent !== null && t.cpuBusyPercent >= BUSY_PERCENT) issues.push(`CPU ${t.cpuBusyPercent}% busy`);
  const parts = [
    t.cpuBusyPercent === null ? "CPU —" : `CPU ${t.cpuBusyPercent}%`,
    t.contactSessions
      ? `contact ${t.contactRateHz} Hz, longest gap ${ms(t.contactLongestGapUs)} (worst ${ms(t.contactWorstGapUs)})`
      : "no contact yet",
    t.drakeSessions ? `Drake ${t.drakeSessions} live, ${t.drakeDry ? `dry ${t.drakeDry}×` : "never dry"}` : null,
    t.busTransfers ? `servo bus in use ${t.busTransfers} transfers, ${t.busTimeouts} unanswered` : null,
    `IMU read ≤ ${ms(t.imuLongestDrainUs)}`,
  ].filter(Boolean);
  return { state: issues.length ? "attention" : "good", text: `Timing · ${parts.join(" · ")}${issues.length ? ` · ${issues.join(" · ")}` : ""}` };
}

/** Adds a piece of board log text: whole lines go to `lines` (the newest `max` kept), the rest waits in `partial`. */
export function appendBoardLog(lines, partial, text, max = 500) {
  const pieces = (partial + text).replace(/\r/g, "").split("\n");
  const rest = pieces.pop();
  const kept = lines.concat(pieces);
  return { lines: kept.length > max ? kept.slice(kept.length - max) : kept, partial: rest };
}
