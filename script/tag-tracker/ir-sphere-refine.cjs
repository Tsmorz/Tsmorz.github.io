// Individual LEDs are rendered/projected independently. The fitter receives
// unlabelled image points, never source LED IDs or the true sphere centre.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core.js'), IR = require('../../tag-tracker/ir-core.js');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], cam = { ...C.guessIntrinsics(1280, 720, 70), dist: [-0.09, 0.02, 0.001, -0.002, 0], guess: false };
  const cameras = [{ R: I, t: [0, 0, 0] }, { R: C.rodrigues([0, 0.2, 0]), t: [0.4, 0.02, 0.05] }, { R: C.rodrigues([0.1, -0.2, 0]), t: [-0.35, 0.12, 0.1] }];
  const center = [0.04, 0.03, 1.2], dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  function fixture(diameter, count, angle, noise = 0) {
    const R = C.rodrigues([angle * 0.2, angle, angle * 0.7]), layout = { format: 'ir-led-layout/1', diameter, points: IR.layout(count, diameter) };
    const views = cameras.map((T, vi) => {
      const inv = C.inverse(T), points = layout.points.filter((p) => {
        const normal = C.mulv(R, p), world = C.add(center, normal);
        return dot(normal, C.sub(T.t, world)) > 0;
      }).map((p, i) => {
        const uv = C.project(cam, C.add(C.mulv(inv.R, C.add(center, C.mulv(R, p))), inv.t));
        return [uv[0] + noise * Math.sin(i * 2.3 + vi * 1.7), uv[1] + noise * Math.cos(i * 1.3 - vi * 1.9)];
      });
      const pixelCenter = C.project(cam, C.add(C.mulv(inv.R, center), inv.t));
      return { points: points.reverse(), center: pixelCenter, cam, T, time: 1 };
    });
    return { R, layout, views };
  }
  let exact = 0, worst = 0;
  for (const diameter of [0.03, 0.04, 0.05]) for (const count of [12, 16]) for (const angle of [0, 0.4, 1, 2]) {
    const f = fixture(diameter, count, angle), prior = C.add(center, [0.005, -0.003, 0.008]);
    const fit = IR.refineSphere(f.views, { diameter, prior });
    if (fit && C.norm(C.sub(fit.t, center)) < 1e-6) exact++;
    if (fit) worst = Math.max(worst, C.norm(C.sub(fit.t, center)));
    check(fit && fit.inliers >= 4 && fit.ledPoints.length === fit.inliers && fit.correspondences.length >= fit.inliers && fit.method === 'led-sphere' && !('R' in fit), `individual LED sphere fit ${diameter * 1000}mm/${count} LEDs, rotation ${angle}`);
  }
  check(exact === 24 && worst < 1e-6, `individual LED geometry removes envelope rotation bias in all 24 exact scenes (worst ${(worst * 1000).toFixed(4)}mm)`);
  const f = fixture(0.04, 16, 0.4, 0.2), prior = C.add(center, [0.005, -0.003, 0.008]);
  f.views.forEach((v, i) => v.points.push([200 + i * 13, 130 + i * 9]));
  const noisy = IR.refineSphere(f.views, { diameter: 0.04, prior });
  check(noisy && C.norm(C.sub(noisy.t, center)) < 0.003 && noisy.rms < 0.0015, 'individual LED sphere fit tolerates pixel noise and rejects unmatched bright clutter');
  check(noisy && noisy.ledPoints.every((p) => Math.abs(C.norm(C.sub(p, noisy.t)) - 0.02) < 0.0021), 'only measured 3D shell inliers enter layout-learning output');
  let quantizedFits = 0, uniqueEmitters = true, consistentPixels = true;
  for (const angle of [0, .4, 1, 2]) {
    const quantized = fixture(.04, 16, angle);
    quantized.views.forEach((view) => { view.points = view.points.map((p) => p.map(Math.round)); });
    const fit = IR.refineSphere(quantized.views, { diameter: .04, prior });
    if (!fit) continue;
    quantizedFits++;
    const truth = quantized.layout.points.map((p) => C.add(center, C.mulv(quantized.R, p)));
    const physical = fit.ledPoints.map((p) => truth.map((q, i) => ({ i, d: C.norm(C.sub(p, q)) })).sort((a, b) => a.d - b.d)[0]);
    uniqueEmitters &&= physical.every((p) => p.d < .006) && new Set(physical.map((p) => p.i)).size === physical.length;
    const ownership = new Map();
    for (const match of fit.correspondences) for (const ref of [match.a, match.b]) {
      const key = ref.view + ':' + ref.index;
      if (ownership.has(key) && ownership.get(key) !== match.pointIndex) consistentPixels = false;
      ownership.set(key, match.pointIndex);
    }
  }
  check(quantizedFits === 4 && uniqueEmitters && consistentPixels, 'quantised three-camera pixels produce one measured 3D point per physical emitter, without duplicate IDs from pairwise ray noise');
  const exactFixture = fixture(0.04, 16, 0.4), same = exactFixture.views[0];
  const wrongModel = IR.refineSphere(exactFixture.views, { diameter: .04, prior, layout: exactFixture.layout, modelR: C.rodrigues([.6, .5, .3]), learnedLayout: true, layoutIds: exactFixture.layout.points.map((_, i) => i) });
  check(wrongModel && C.norm(C.sub(wrongModel.t, center)) < .003 && wrongModel.ledPoints.length >= 4, 'an incorrect learned rotation cannot replace independent multicamera LED geometry with a self-confirming shifted centre');
  check(IR.refineSphere([same], { diameter: 0.04, prior }) === null && IR.refineSphere([same, same], { diameter: 0.04, prior }) === null, 'sphere refinement refuses one-camera and zero-baseline geometry without a calibrated layout');
  check(IR.refineSphere(exactFixture.views.map((v) => ({ ...v, points: v.points.slice(0, 2) })), { diameter: 0.04, prior }) === null, 'sphere refinement refuses too few resolved LED observations');
  check(IR.refineSphere(exactFixture.views.map((v, i) => ({ ...v, time: 1 + i * 0.06 })), { diameter: 0.04, prior }) === null, 'sphere refinement cannot bypass the 50ms cross-camera timing gate');
  const moved = exactFixture.views.map((v, i) => ({ ...v, T: { ...v.T, t: C.add(v.T.t, [0, 0.15 * i, 0]) } }));
  check(IR.refineSphere(moved, { diameter: 0.04, prior }) === null, 'sphere refinement rejects incompatible camera placement rather than fitting a false shell');

  const valid = IR.validateLayout(exactFixture.layout);
  check(valid.layout && valid.layout !== exactFixture.layout && valid.layout.points[0] !== exactFixture.layout.points[0], 'measured LED layout import validates and copies a metric sphere model');
  const invalid = [null, {}, { ...exactFixture.layout, format: 'arbitrary' }, { ...exactFixture.layout, diameter: 40 }, { ...exactFixture.layout, points: [[0, 0, 0.02]] }, { ...exactFixture.layout, points: exactFixture.layout.points.map(() => [0, 0, 0.02]) }, { ...exactFixture.layout, points: exactFixture.layout.points.map((p) => p.map((x) => x * 1000)) }];
  check(invalid.every((m) => IR.validateLayout(m).error), 'layout import rejects missing units/schema, repeated points, incomplete and millimetre-scaled coordinates');
  const monoPrior = C.add(center, [0, 0, 0.05]);
  const mono = IR.refineSphere([same], { diameter: 0.04, prior: monoPrior, layout: exactFixture.layout, modelR: exactFixture.R });
  check(mono && mono.method === 'layout' && C.norm(C.sub(mono.t, center)) < 1e-6 && mono.layoutMatches.length >= 4, 'calibrated LED layout and aligned IMU orientation correct monocular envelope depth using individual pixels');
  check(mono && mono.ledPoints.length === 0 && mono.correspondences.length === 0 && !('R' in mono), 'monocular model fitting invents neither triangulated LED measurements nor optical controller orientation');
  check(IR.refineSphere([same], { diameter: 0.04, prior: monoPrior, layout: exactFixture.layout }) === null, 'a layout alone cannot claim monocular refinement without calibrated model orientation');
  check(IR.refineSphere([same], { diameter: 0.04, prior: monoPrior, layout: exactFixture.layout, modelR: I.map((x) => x * 2) }) === null, 'layout fitting rejects an uncalibrated matrix that scales or reflects model geometry');
  const misaligned = IR.refineSphere([same], { diameter: 0.04, prior: monoPrior, layout: exactFixture.layout, modelR: C.rodrigues([1, 0.2, 0.4]) });
  check(!misaligned || misaligned.rms > 0.3, 'a mismatched layout/IMU alignment cannot masquerade as an exact model fit');
  const velocity = [0.2, -0.1, 0.05], referenceTime = 1.02;
  const movingViews = cameras.map((T, i) => {
    const time = 1 + i * 0.02, modelR = C.rodrigues([0.08, 0.4 + i * 0.03, 0.28]), at = C.add(center, velocity.map((v) => v * (time - referenceTime))), inv = C.inverse(T);
    const points = exactFixture.layout.points.filter((p) => { const n = C.mulv(modelR, p); return dot(n, C.sub(T.t, C.add(at, n))) > 0; }).map((p) => C.project(cam, C.add(C.mulv(inv.R, C.add(at, C.mulv(modelR, p))), inv.t)));
    return { points, center: C.project(cam, C.add(C.mulv(inv.R, at), inv.t)), cam, T, modelR, time };
  });
  const moving = IR.refineSphere(movingViews, { diameter: 0.04, prior, layout: exactFixture.layout, modelR: exactFixture.R, time: referenceTime, velocity });
  check(moving && moving.method === 'layout' && C.norm(C.sub(moving.t, center)) < 1e-6 && moving.rms < 1e-6, 'layout fitting pairs each camera with its capture-time IMU model rotation and translates staggered views to one time');
  check(IR.refineSphere(movingViews, { diameter: 0.04, prior, layout: exactFixture.layout, modelR: exactFixture.R, time: 2, velocity }) === null, 'layout fitting cannot use stale IMU/optical pairs to bypass the observation age gate');
};

if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
