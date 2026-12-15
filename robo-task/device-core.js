// nRF controller wire boundary. HC/1 and dashboard v2, little endian; no DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoboDeviceCore = api;
})(globalThis, function () {
  'use strict';
  const UUID = Object.freeze({
    service: '6f524c01-0001-4a3c-9d21-1122334455aa',
    status: '6f524c01-000d-4a3c-9d21-1122334455aa',
    trigger: '6f524c01-0019-4a3c-9d21-1122334455aa', // was -0013- (now the IMU calibration's) on 1BDE until 2026-12-15
    contact: '6f524c01-0014-4a3c-9d21-1122334455aa',
  });
  const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(value) ? value : lo));
  const handKey = hand => hand === 'left' || hand === 1 ? 'left' : hand === 'right' || hand === 2 ? 'right' : null;
  const handId = hand => handKey(hand) === 'left' ? 1 : handKey(hand) === 'right' ? 2 : 0;
  const viewOf = value => value instanceof DataView ? value : value instanceof ArrayBuffer ? new DataView(value)
    : ArrayBuffer.isView(value) ? new DataView(value.buffer, value.byteOffset, value.byteLength) : null;

  function decodeStatus(value) {
    const v = viewOf(value);
    if (!v || ![15, 27, 38].includes(v.byteLength) || v.getUint8(0) !== 2) return null;
    const flags = v.getUint8(1), current = v.byteLength >= 27;
    return {
      railOn: !!(flags & 1), tachammerReady: !!(flags & 2), analogReady: !!(flags & 16), keys: v.getUint8(4),
      trigger: current ? {state: v.getUint8(15), model: v.getUint16(16, true), position: v.getInt16(18, true),
        currentMa: v.getInt16(20, true), voltage: v.getUint8(22) / 10, temperatureC: v.getUint8(23)} : null,
      haptics: current ? {state: v.getUint8(24), travel: v.getUint16(25, true)} : null,
    };
  }

  function decodeTrigger(value) {
    const v = viewOf(value);
    if (!v || v.byteLength !== 17 || v.getUint8(0) !== 2 || (v.getUint8(1) & ~1) || v.getUint8(8) > 2) return null;
    const result = {hand: v.getUint8(8), open: v.getUint16(9, true), closed: v.getUint16(11, true),
      currentLimitMa: v.getUint16(2, true), stiffness: v.getUint16(4, true), damping: v.getUint16(6, true),
      reverse: !!(v.getUint8(1) & 1), found: !!(v.getUint8(13) & 1), hardwareError: v.getUint8(16)};
    if (result.open >= 4096 || result.closed >= 4096) return null;
    const travel = ((result.closed - result.open + 6144) % 4096) - 2048;
    result.travelSet = Math.abs(travel) >= 100 && Math.abs(travel) < 2048;
    return result;
  }

  function opening(status) {
    return status?.haptics && [1, 2].includes(status.haptics.state) ? 1 - status.haptics.travel / 65535 : null;
  }

  // The wall is described in normalized trigger travel. Limits remain on the board;
  // a radio/browser loop never commands torque or absolute servo positions.
  // A known object (feedback-core's `object`) is described as it is, from before the pads reach it: its own
  // surface, stiffness and the most it pushes back, so nothing about its feel waits for the simulated load.
  function frame(hand, sample, seq, event = 0, impact = 0, strength = 1) {
    const object = sample?.object || null;
    const touching = !!object || !!sample && (sample.touching === undefined ? sample.force > .02 : !!sample.touching);
    const gain = clamp(strength, 0, 1), slip = clamp(sample?.slip, 0, 1), force = clamp(sample?.force, 0, 20);
    const push = object ? clamp(object.force, 0, 1000) : clamp(force / 20, .05, 1) * 1000;
    return {hand: handId(hand), touching, seq: seq & 255,
      position: Math.round((1 - clamp(object?.opening ?? sample?.opening ?? 1, 0, 1)) * 65535),
      stiffness: touching ? Math.round(clamp(object?.stiffness ?? sample?.stiffness ?? 800, 0, 1000)) : 0,
      damping: touching ? Math.round(clamp(object?.damping ?? sample?.damping ?? 400, 0, 1000)) : 0,
      force: touching ? Math.round(push * gain) : 0,
      tapHz: Math.round(clamp(object?.tapHz ?? sample?.tapHz ?? 140, 20, 500)), tapDecayMs: Math.round(clamp(object?.tapDecayMs ?? 16, 1, 255)),
      tapGain: Math.round(clamp(object?.tapGain ?? 180, 0, 255) * gain), vibrationHz: slip > 0 ? 140 : 0,
      vibration: Math.round(slip * 170 * gain), event: event & 255,
      eventStrength: Math.round(Math.sqrt(clamp(impact, 0, 240) / 240) * 255 * gain), holdMs: 100};
  }

  function encodeContact(f) {
    const integer = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
    if (!f || !integer(f.hand, 1, 2) || typeof f.touching !== 'boolean'
      || !integer(f.seq, 0, 255) || !integer(f.position, 0, 65535)
      || !['stiffness', 'damping', 'force'].every(k => integer(f[k], 0, 1000))
      || !integer(f.tapHz, 20, 500) || !integer(f.tapDecayMs, 1, 255)
      || !['tapGain', 'vibration', 'event', 'eventStrength'].every(k => integer(f[k], 0, 255))
      || !(f.vibration ? integer(f.vibrationHz, 20, 500) : integer(f.vibrationHz, 0, 65535))
      || !integer(f.holdMs, 20, 250)) return null;
    const bytes = new Uint8Array(22), v = new DataView(bytes.buffer);
    bytes.set([1, f.hand, f.touching ? 1 : 0, f.seq]);
    for (const [at, key] of [[4, 'position'], [6, 'stiffness'], [8, 'damping'], [10, 'force'], [12, 'tapHz'], [16, 'vibrationHz']]) v.setUint16(at, f[key], true);
    bytes[14] = f.tapDecayMs; bytes[15] = f.tapGain; bytes[18] = f.vibration;
    bytes[19] = f.event; bytes[20] = f.eventStrength; bytes[21] = f.holdMs;
    return bytes;
  }
  return {UUID, handKey, handId, decodeStatus, decodeTrigger, opening, frame, encodeContact};
});
