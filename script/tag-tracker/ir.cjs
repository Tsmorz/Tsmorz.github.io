// Bright-sphere fixtures use only rendered pixels; no truth reaches detection.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core.js'), IR = require('../../tag-tracker/ir-core.js');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], W = 640, H = 480;
  const cam = { w: W, h: H, fx: 700, fy: 700, cx: 319.5, cy: 239.5, dist: [0, 0, 0, 0, 0] };
  const camera = { R: I, t: [0, 0, 0] };
  const pixels = () => new Uint8Array(W * H).fill(9);
  function dot(gray, center, radius = 1.1, value = 255) {
    for (let y = Math.max(0, Math.floor(center[1] - radius)); y <= Math.min(H - 1, Math.ceil(center[1] + radius)); y++)
      for (let x = Math.max(0, Math.floor(center[0] - radius)); x <= Math.min(W - 1, Math.ceil(center[0] + radius)); x++)
        if ((x - center[0]) ** 2 + (y - center[1]) ** 2 <= radius * radius) gray[y * W + x] = value;
  }
  function sphere(gray, center, diameter, count, R = I, radius = 1.1) {
    const points = [];
    for (const local of IR.layout(count, diameter)) {
      const n = C.mulv(R, local), world = C.add(center, n);
      if (n.reduce((s, x, i) => s - x * world[i], 0) <= 0) continue;
      const p = C.project(cam, world); points.push(p); dot(gray, p, radius);
    }
    return points;
  }
  let detected = 0, mostError = 0;
  for (const diameter of [0.03, 0.04, 0.05]) for (const count of [12, 16]) for (const turn of [0, 0.4, 1.1, 2]) {
    const gray = pixels(), t = [0.07, -0.03, 1], R = C.rodrigues([turn * 0.3, turn, turn * 0.7]);
    sphere(gray, t, diameter, count, R);
    const found = IR.detect(gray, W, H, cam, { diameter, ledCount: count });
    if (found.length === 1) {
      detected++;
      const f = found[0], truth = C.project(cam, t);
      mostError = Math.max(mostError, Math.hypot(f.center[0] - truth[0], f.center[1] - truth[1]));
      check(f.approximate && f.positionOnly && f.t.every(Number.isFinite) && f.points.length >= 4 && f.R.join(',') === IR.NEUTRAL.join(','), `IR ${diameter * 1000}mm/${count} LEDs rotation ${turn}: finite position-only estimate`);
    }
  }
  check(detected >= 20 && mostError < 5, `IR detects rotated 30–50mm sparse shells (${detected}/24; worst envelope-centre bias ${mostError.toFixed(2)}px)`);
  const gray = pixels();
  sphere(gray, [-0.1, 0, 1], 0.04, 16); sphere(gray, [0.1, 0, 1], 0.04, 16);
  dot(gray, [40, 42]); dot(gray, [590, 410]);
  const pair = IR.detect(gray, W, H, cam, { diameter: 0.04 });
  check(pair.length === 2 && pair[0].center[0] < pair[1].center[0], 'IR groups two separated sphere shells and excludes isolated bright clutter');
  const dim = pixels(); sphere(dim, [0, 0, 1], 0.04, 16);
  for (let i = 0; i < dim.length; i++) if (dim[i] > 220) dim[i] = 180;
  check(IR.detect(dim, W, H, cam, { threshold: 220 }).length === 0 && IR.detect(dim, W, H, cam, { threshold: 150 }).length === 1, 'IR threshold responds to camera exposure without fabricating absent dots');
  const partial = pixels(); [[300, 239], [305, 240], [310, 241]].forEach((p) => dot(partial, p));
  check(IR.detect(partial, W, H, cam).length === 0, 'IR fewer than four resolved LEDs does not produce a sphere');
  const line = pixels(); for (let i = 0; i < 8; i++) dot(line, [290 + i * 7, 240]);
  check(IR.detect(line, W, H, cam).length === 0, 'IR rejects a row of reflections as a degenerate constellation');
  const clipped = pixels(); sphere(clipped, [-0.455, 0, 1], 0.04, 16);
  check(IR.detect(clipped, W, H, cam).length === 0, 'IR rejects a sphere clipped by the camera boundary');
  const bloom = pixels(); sphere(bloom, [0, 0, 1], 0.04, 16, I, 8);
  check(IR.detect(bloom, W, H, cam).length === 0, 'IR rejects overexposed LEDs merged into a single pool');
  const merged = pixels(); sphere(merged, [-0.0175, 0, 1], 0.04, 16); sphere(merged, [0.0175, 0, 1], 0.04, 16);
  check(IR.detect(merged, W, H, cam).length === 0, 'IR rejects the excessive LED count of two touching merged shells');
  const half = pixels(); sphere(half, [0, 0, 1], 0.04, 16);
  for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) half[y * W + x] = 9;
  check(IR.detect(half, W, H, cam).length === 0, 'IR rejects a half-occluded shell instead of inflating monocular depth');
  const flooded = new Uint8Array(W * H).fill(255);
  check(IR.detect(flooded, W, H, cam).length === 0, 'IR saturated frames are rejected with bounded work');
  check(IR.detect(new Uint8Array(1), W, H, cam).length === 0 && IR.detect(gray, W, H, null).length === 0, 'IR malformed image and missing calibration are safe');
  check(IR.layout(12, 0.03).length === 12 && IR.layout(16, 0.05).every((p) => Math.abs(C.norm(p) - 0.025) < 1e-12), 'IR reference LED layouts lie on the selected physical sphere');
  check(IR.options({ diameter: 100, ledCount: 100, threshold: Infinity }).diameter === 0.05 && IR.options({ ledCount: 2 }).ledCount === 12, 'IR hardware settings clamp to 30–50mm and 12–16 LEDs');

  const lens = { ...cam, dist: [-0.13, 0.02, 0.001, -0.002, 0.003] }, truth = [0.08, -0.04, 1.4];
  const poses = [camera, { R: I, t: [0.4, 0, 0] }, { R: C.rodrigues([0, 0.15, 0]), t: [-0.3, 0.05, 0.1] }];
  const sight = (T, time = 1) => ({ T, cam: lens, center: C.project(lens, C.mulv(C.tr3(T.R), C.sub(truth, T.t))), time });
  const views = poses.map((T) => sight(T)), stereo = IR.triangulate(views);
  check(stereo && C.norm(C.sub(stereo.t, truth)) < 1e-8 && stereo.views === 3 && stereo.sigma >= 0.008 && stereo.approximate, 'IR calibrated three-camera triangulation undistorts lenses and retains sparse-shell uncertainty');
  const ray = IR.bearing(lens, views[0].center);
  check(C.norm(C.sub(ray, truth.map((x) => x / C.norm(truth)))) < 1e-9, 'IR normalized bearings undo radial and tangential lens distortion');
  check(IR.triangulate([views[0]]) === null && IR.triangulate([views[0], views[0]]) === null, 'IR stereo rejects one camera or coincident cameras');
  check(IR.triangulate([views[0], { ...views[1], T: {} }]) === null && IR.triangulate([views[0], { ...views[1], T: { R: I, t: [NaN, 0, 0] } }]) === null, 'IR stereo ignores malformed camera placements');
  check(IR.triangulate([views[0], sight(poses[1], 1.051)]) === null && IR.triangulate([views[0], sight(poses[1], 1.05)]) !== null, 'IR stereo never combines frames more than 50ms apart');
  check(IR.triangulate([views[0], { ...views[1], center: [views[1].center[0], views[1].center[1] + 35] }]) === null, 'IR stereo rejects incompatible reprojections');
  check(IR.triangulate([views[0], { ...views[1], center: [views[0].center[0] + 100, views[0].center[1]] }]) === null, 'IR stereo rejects ray intersections behind the cameras');
  const nearParallel = [{ ...views[0], cam, center: [320, 240] }, { ...views[1], cam, center: [319, 240] }];
  check(IR.triangulate(nearParallel) === null, 'IR stereo rejects insufficient parallax instead of reporting arbitrary depth');
  const velocity = [0.5, -0.2, 0.1], reference = 1.025;
  const movingViews = poses.map((T, i) => {
    const time = 1 + 0.025 * i, atCapture = C.add(truth, velocity.map((v) => v * (time - reference)));
    return { T, cam: lens, time, center: C.project(lens, C.mulv(C.tr3(T.R), C.sub(atCapture, T.t))) };
  });
  const compensated = IR.triangulate(movingViews, { time: reference, velocity }), uncompensated = IR.triangulate(movingViews);
  check(compensated && C.norm(C.sub(compensated.t, truth)) < 1e-8 && compensated.rms < 1e-6, 'IR stereo moves 50ms-staggered observations to their reference time using track velocity');
  check(!uncompensated || C.norm(C.sub(uncompensated.t, truth)) > 0.005, 'IR moving-camera fixture exposes the depth bias from uncompensated asynchronous observations');
  const atLatest = IR.triangulate(movingViews, { time: 1.05, velocity });
  check(atLatest && C.norm(C.sub(atLatest.t, C.add(truth, velocity.map((v) => v * 0.025)))) < 1e-8, 'IR stereo compensation reports the requested current-frame position');
  check(IR.triangulate(movingViews, { time: 2, velocity }) === null, 'IR motion compensation cannot extrapolate stale observations beyond 50ms');
  const stationary = IR.triangulate(views, { time: 1, velocity: [0, 0, 0] });
  check(stationary && C.norm(C.sub(stationary.t, stereo.t)) < 1e-12 && IR.triangulate(views, { time: 1, velocity: [NaN, 0, 0] }).rms === stereo.rms, 'IR optional motion compensation leaves stationary and absent-velocity measurements unchanged');

  const c = (x, y = 100) => ({ center: [x, y], radius: 8, t: [0, 0, 1], points: [] });
  const acquired = IR.associate([c(200), c(100)], null, { ids: [0, 1], time: 1 });
  check(acquired.tracks[0].id === 0 && acquired.tracks[0].center[0] === 100 && acquired.tracks[1].id === 1, 'IR identity acquisition explicitly seeds right/left from camera image order');
  const next = IR.associate([c(196), c(104)], acquired.tracks, { time: 1.02 });
  check(next.tracks.length === 2 && next.tracks[0].id === 0 && next.tracks[0].center[0] === 104, 'IR identity association persists through detection array reordering');
  const overlap = IR.associate([c(145), c(150)], acquired.tracks, { time: 1.04, maxJumpPx: 80 });
  check(overlap.ambiguous && !overlap.tracks.length, 'IR overlapping identical controllers hold instead of swapping hand identities');
  const ambiguous = IR.associate([c(120), c(125)], [c(100)].map((p) => ({ ...p, id: 0, time: 1 })), { time: 1.02 });
  check(ambiguous.ambiguous && !ambiguous.tracks.length, 'IR near-equal association choices are rejected');
  check(IR.associate([c(100), c(200)], [], { time: 3 }).tracks.length === 0 && IR.associate([c(100), c(200)], acquired.tracks, { time: 3 }).lost, 'IR lost/stale identities require explicit reacquisition');
  const three = IR.associate([c(300), c(200), c(100)], null, { ids: [0, 2, 1], time: 1 });
  check(three.tracks.map((p) => p.id).join(',') === '0,2,1', 'IR optional chest sphere uses the explicit right/body/left role order');
  require('./ir-pipeline.cjs')({ check });
};

if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
