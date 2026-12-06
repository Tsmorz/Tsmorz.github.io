import {document, window} from './central-context.js';
// Public update inventory only. Detecting a granted programmer never opens it,
// reads target memory, infers a firmware role, or starts an update.
export function controllerUpdateBlocker(board, {recording = false, updating = false} = {}) {
  if (!board.smp) return "firmware predates Bluetooth updates: use the USB cable once";
  if (board.audioStream) return "stop its microphone recording first";
  if (["recording", "reading", "erasing"].includes(board.log?.state)) return "stop its flash recording or upload first";
  if (recording) return "stop the recording first";
  if (updating) return "updating";
  return null;
}
export function controllerUpdateDevices(boards, jobs, probes, blocker = () => null) {
  const devices = [], connected = new Set();
  for (const board of boards) {
    if (!board.connected) continue;
    connected.add(board.key);
    const reason = blocker(board), job = jobs.get(board.key);
    devices.push({key: `nrf:bluetooth:${board.key}`, kind: "controller", transport: "bluetooth", connected: true,
      available: !reason, name: board.displayName || "Controller", model: "XIAO nRF54LM20A",
      version: board.firmwareVersion || null, role: typeof board.health?.role === "string" ? board.health.role : null,
      reason, updating: Boolean(job?.active)});
  }
  for (const [key, job] of jobs) {
    if (!job.active || connected.has(key)) continue;
    devices.push({key: `nrf:bluetooth:${key}`, kind: "controller", transport: "bluetooth", connected: false,
      available: false, name: job.name || "Controller", model: "XIAO nRF54LM20A", version: null, role: null,
      reason: job.text || "Restarting after update", updating: true});
  }
  for (const [key, probe] of probes) devices.push({key, kind: "controller", transport: "usb", connected: true,
    available: true, name: probe.productName || "Controller USB programmer", model: "XIAO nRF54LM20A",
    version: null, role: null, reason: null, updating: false});
  return devices;
}

export function matchingControllerProbes(devices, filter) {
  return devices.filter((device) => device.vendorId === filter.vendorId && device.productId === filter.productId);
}
