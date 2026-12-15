// P4 /poses boundary. Camera X right / Y down / Z forward -> robot X forward / Y left / Z up.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoboIRCore = api;
})(globalThis, function () {
  'use strict';
  // The camera faces the operator. This is a rotation (det=+1), never a reflection.
  const BASIS = [0, 0, -1, 1, 0, 0, 0, -1, 0], I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const MAX_AGE = 100;
  const vector = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
  const id = v => typeof v === 'string' && /^[a-f0-9]{16}$/i.test(v) && !/^0+$/.test(v) ? v.toLowerCase() : '';
  const transpose = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
  const mul = (A, B) => Array.from({length: 9}, (_, i) => [0, 1, 2].reduce((s, k) => s + A[Math.floor(i / 3) * 3 + k] * B[k * 3 + i % 3], 0));
  const mv = (A, p) => [0, 1, 2].map(r => p.reduce((s, v, k) => s + A[r * 3 + k] * v, 0));
  const fresh = (at, now) => Number.isFinite(at) && now >= at && now - at <= MAX_AGE;
  function rotation(q) {
    if (!vector(q, 4) || Math.abs(Math.hypot(...q) - 1) > .01) return null;
    const n = Math.hypot(...q), [w, x, y, z] = q.map(v => v / n);
    return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
      2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
      2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  }
  function sample(p, packet, transitMs) {
    const key = id(p?.object_id), R = rotation(p?.quat);
    if (!key || !R || p.enabled !== true || p.state !== 'tracking' || p.identity_ambiguous || p.ambiguous || p.conflicted || p.size_assumed) return null;
    if (!['optical', 'degraded'].includes(p.quality) || !vector(p.pos_mm, 3) || p.pos_mm.some(v => Math.abs(v) > 50000)) return null;
    if (!Number.isSafeInteger(p.t_us) || p.t_us <= 0 || !Number.isInteger(p.seq) || p.seq < 0 || p.seq > 0xffffffff) return null;
    if (!Number.isFinite(p.optical_age_us) || p.optical_age_us < 0) return null;
    // The full HTTP round trip is a conservative transport-age bound. Retain the
    // source's optical age and pose lag too, so receipt never makes old data young.
    const ageMs = transitMs + (p.optical_age_us + Math.abs(packet.t_us - p.t_us)) / 1000;
    if (ageMs > MAX_AGE) return null;
    return {id: key, label: typeof p.label === 'string' ? p.label.slice(0, 80) : key, t: p.pos_mm.map(v => v / 1000), R, seq: p.seq >>> 0, t_us: p.t_us, quality: p.quality, ageMs};
  }
  function create() {
    let last = null, objects = new Map(), neutral = new Map(), mapping = new Map(), epoch = 0;
    function clear() { last = null; objects.clear(); neutral.clear(); epoch++; }
    function ingest(packet, at, transitMs = 0) {
      if (!Number.isFinite(at) || !Number.isFinite(transitMs) || transitMs < 0 || transitMs > MAX_AGE || !Number.isSafeInteger(packet?.t_us) || packet.t_us <= 0 || !Number.isInteger(packet.seq) || packet.seq < 0 || packet.seq > 0xffffffff || !Array.isArray(packet.objects) || packet.objects.length > 4) { objects.clear(); return false; }
      if (last) {
        const advance = (packet.seq - last.seq) >>> 0;
        if (packet.t_us < last.t_us || advance >= 0x80000000) { clear(); return false; }
        if (!advance || packet.t_us === last.t_us) return false; // A held frame never renews receipt freshness.
      }
      last = {seq: packet.seq >>> 0, t_us: packet.t_us};
      const next = new Map(), duplicates = new Set(), seen = new Set();
      for (const p of packet.objects) {
        const key = id(p?.object_id);
        if (key && seen.has(key)) duplicates.add(key);
        if (key) seen.add(key);
        const s = sample(p, packet, transitMs);
        if (!s) continue;
        const old = objects.get(s.id), advance = old ? (s.seq - old.seq) >>> 0 : 1;
        if (old && (!advance || advance >= 0x80000000 || s.t_us <= old.t_us)) continue;
        next.set(s.id, {...s, at: at - s.ageMs});
      }
      for (const key of duplicates) next.delete(key);
      objects = next;
      return true;
    }
    function setMapping(hand, value) {
      if (!['left', 'right'].includes(hand)) throw new Error('Choose a hand');
      const key = value ? id(value) : '';
      if (value && !key) throw new Error('Choose a camera object');
      if (mapping.get(hand) !== key) neutral.delete(hand);
      for (const [other, mapped] of mapping) if (other !== hand && key && mapped === key) { mapping.delete(other); neutral.delete(other); }
      mapping.set(hand, key);
    }
    function recenter(now) {
      neutral.clear();
      for (const [hand, key] of mapping) { const p = objects.get(key); if (p && fresh(p.at, now)) neutral.set(hand, {t: p.t.slice(), R: p.R.slice()}); }
      return neutral.size;
    }
    function snapshot(now) {
      const hands = {};
      for (const hand of ['left', 'right']) {
        const key = mapping.get(hand) || '', p = objects.get(key), zero = neutral.get(hand), active = !!p && !!zero && fresh(p.at, now);
        hands[hand] = {id: key, active, centered: !!zero, at: p?.at ?? null, t: active ? mv(BASIS, p.t.map((v, i) => v - zero.t[i])) : [0, 0, 0], R: active ? mul(mul(mul(BASIS, p.R), transpose(zero.R)), transpose(BASIS)) : I.slice()};
      }
      return {epoch, objects: [...objects.values()].map(p => ({id: p.id, label: p.label, quality: p.quality, fresh: fresh(p.at, now)})), hands};
    }
    return {ingest, setMapping, recenter, snapshot, clear};
  }
  return {create, rotation, BASIS, MAX_AGE};
});
