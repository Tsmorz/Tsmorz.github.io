import {document, window} from './central-context.js';
// Public snapshots only. No device handles, GATT characteristics, profiles or credentials.
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const age = (now, then) => finite(now) && finite(then) && now >= then ? now - then : null;
export function controllerHealth(boards, {nowMs = performance.timeOrigin + performance.now(), monotonicMs = performance.now()} = {}) {
  return [...boards].slice(0, 32).map((board) => {
    const raw = board.battery;
    return {key: `nrf:bluetooth:${board.key}`, kind: "controller", transport: "bluetooth",
      name: String(board.displayName || board.name || "Controller").slice(0, 64),
      deviceId: board.boardId == null ? "" : String(board.boardId).slice(0, 64), connected: board.connected === true,
      battery: raw ? {state: String(raw.state || "unknown"), percent: finite(raw.percent) && raw.percent >= 0 && raw.percent <= 100 ? raw.percent : null,
        volts: finite(raw.volts) && raw.volts > 0 && raw.volts <= 10 ? raw.volts : null,
        currentMa: finite(raw.currentMa) ? raw.currentMa : null} : null,
      batteryAgeMs: age(monotonicMs, board.batteryReceivedMs), telemetryAgeMs: age(nowMs, board.lastImu?.hostMs),
      healthAgeMs: age(monotonicMs, board.healthReceivedMs),
      rateHz: finite(board.rateHz) && board.rateHz >= 0 ? board.rateHz : null,
      imuLost: Number.isSafeInteger(board.imuGaps) && board.imuGaps >= 0 ? board.imuGaps : null};
  });
}
