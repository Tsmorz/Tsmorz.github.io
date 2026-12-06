(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StereoRig = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const LENS_KEYS = ['w', 'h', 'fx', 'fy', 'cx', 'cy', 'k1', 'k2', 'k3', 'p1', 'p2'];
  const value = (L, key) => key === 'k3' && L[key] == null ? 0 : L[key];
  function lensValid(L) {
    return !!L && LENS_KEYS.every((key) => Number.isFinite(value(L, key))) &&
      Number.isInteger(L.w) && L.w > 0 && L.w <= 100000 && Number.isInteger(L.h) && L.h > 0 && L.h <= 100000 &&
      L.fx > 0 && L.fy > 0 && LENS_KEYS.every((key) => Math.abs(value(L, key)) < 1e9);
  }
  function sameLens(a, b) {
    return lensValid(a) && lensValid(b) && LENS_KEYS.every((key) => {
      const x = value(a, key), y = value(b, key);
      return Math.abs(x - y) <= 1e-8 * Math.max(1, Math.abs(x), Math.abs(y));
    });
  }
  function validate(rig) {
    if (!rig || rig.format !== 'p4-ir-stereo/1') return 'Choose a P4 IR stereo calibration file.';
    if (!Array.isArray(rig.cameras) || rig.cameras.length !== 2 || !rig.cameras.every((id) => typeof id === 'string' && /^[0-9a-f]{12}$/.test(id)) || rig.cameras[0] === rig.cameras[1]) return 'This rig has no verified camera identities. Calibrate these two cameras again.';
    const R = rig.T?.R, t = rig.T?.t;
    if (!Array.isArray(R) || R.length !== 9 || !R.every(Number.isFinite) || !Array.isArray(t) || t.length !== 3 || !t.every(Number.isFinite) || Math.hypot(...t) < 1 || Math.hypot(...t) > 1e6 || !Number.isFinite(rig.rms) || rig.rms < 0 || rig.rms > 5 || !Number.isInteger(rig.views) || rig.views < 4 || rig.views > 30 || (rig.check != null && (!Number.isFinite(rig.check) || rig.check < 0 || rig.check > 1e6))) return 'The stereo calibration file contains invalid geometry.';
    const dot = (i, j) => R[i * 3] * R[j * 3] + R[i * 3 + 1] * R[j * 3 + 1] + R[i * 3 + 2] * R[j * 3 + 2];
    const det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
    if (R.some((_, i) => Math.abs(dot(Math.floor(i / 3), i % 3) - (i % 4 === 0 ? 1 : 0)) > 1e-3) || Math.abs(det - 1) > 1e-3) return 'The stereo calibration file contains an invalid camera rotation.';
    if (!Array.isArray(rig.lenses) || rig.lenses.length !== 2 || !rig.lenses.every(lensValid)) return 'The stereo calibration file contains invalid lenses.';
    if (rig.board_mm != null && (!Number.isFinite(rig.board_mm) || rig.board_mm <= 5 || rig.board_mm > 2000)) return 'The calibration target size is invalid.';
    return '';
  }
  function issue(rig, {cameras, lenses} = {}) {
    const invalid = validate(rig);
    if (invalid) return invalid;
    if (!Array.isArray(cameras) || cameras.length !== 2 || cameras.some((id) => !id)) return 'Waiting for both camera identities.';
    if (rig.cameras.some((id, i) => id !== cameras[i])) return 'This rig belongs to different cameras or a different left/right order.';
    if (!Array.isArray(lenses) || lenses.length !== 2 || !lenses.every(Boolean)) return 'Measure both lenses at the current image size first.';
    if (rig.lenses.some((L, i) => !sameLens(L, lenses[i]))) return 'A lens calibration or image size changed. Calibrate the stereo rig again.';
    return '';
  }
  function create(fields) {
    const invalid = validate(fields);
    if (invalid) throw new Error(invalid);
    const rig = {format: 'p4-ir-stereo/1', cameras: [...fields.cameras], T: {R: [...fields.T.R], t: [...fields.T.t]},
      rms: fields.rms, views: fields.views, lenses: fields.lenses.map((L) => Object.fromEntries(LENS_KEYS.map((key) => [key, value(L, key)]))),
      baseline: Math.hypot(...fields.T.t), turn: Math.acos(Math.max(-1, Math.min(1, (fields.T.R[0] + fields.T.R[4] + fields.T.R[8] - 1) / 2))),
      date: typeof fields.date === 'string' ? fields.date.slice(0, 64) : new Date().toISOString()};
    for (const key of ['check', 'board_mm']) if (fields[key] != null) rig[key] = fields[key];
    for (const key of ['ip', 'name']) if (typeof fields[key] === 'string') rig[key] = fields[key].slice(0, 128);
    if (Array.isArray(fields.imu) && fields.imu.length === 2) rig.imu = fields.imu.map((m) => m && (typeof m.id === 'string' || typeof m.id === 'number') ? {id: m.id} : null);
    return rig;
  }
  function read(text, context) {
    if (typeof text !== 'string' || text.length > 65536) throw new Error('Choose a stereo calibration file smaller than 64 KB.');
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { throw new Error('The stereo calibration file is not valid JSON.'); }
    const rig = create(parsed), invalid = issue(rig, context);
    if (invalid) throw new Error(invalid);
    return rig;
  }
  return {validate, issue, read, create, sameLens};
});
