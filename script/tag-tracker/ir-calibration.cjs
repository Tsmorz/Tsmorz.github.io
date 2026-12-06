// Sphere-only rig calibration: independently projected moving 3D points, with
// known optical-centre baselines, lens distortion, mismatches and degeneracies.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core.js'), Q = require('../../tag-tracker/ir-calibration-core.js');
  const camA = { w: 640, h: 480, fx: 700, fy: 690, cx: 319.5, cy: 239.5, dist: [-0.12, 0.02, 0.001, -0.002, 0.003] };
  const camB = { w: 1280, h: 720, fx: 980, fy: 970, cx: 639.5, cy: 359.5, dist: [0.04, -0.01, -0.001, 0.001, 0] };
  const pose = { R: C.rodrigues([0.04, -0.2, 0.03]), t: [0.4, 0.04, 0.08] }, baseline = C.norm(pose.t);
  const rotationError = (a, b) => C.angleOf(C.mul3(a, C.tr3(b)));
  function sweep(T = pose, options = {}) {
    const inverse = C.inverse(T), out = [];
    for (let i = 0; i < (options.count || 100); i++) {
      let point = [0.4 * Math.sin(i * 0.67), 0.3 * Math.cos(i * 0.47), 1.6 + 0.5 * Math.sin(i * 0.31)];
      if (options.plane) point[2] = 1.6;
      if (options.line) point = [point[0], 0, 1.6];
      if (options.still) point = [0, 0, 1.6];
      let a = C.project(camA, point), b = C.project(camB, C.add(C.mulv(inverse.R, point), inverse.t));
      if (options.noise) { a = a.map((x, j) => x + options.noise * Math.sin(i * 1.7 + j)); b = b.map((x, j) => x + options.noise * Math.cos(i * 2.1 + j)); }
      if (options.outliers && i % options.outliers === 0) b = [30 + (i * 173) % 1200, 20 + (i * 127) % 680];
      out.push({ a, b });
    }
    return out;
  }
  const input = sweep(), original = JSON.stringify(input), solved = Q.calibrateSweep(input, camA, camB, { baseline });
  check(solved.T && C.norm(C.sub(solved.T.t, pose.t)) < 1e-7 && rotationError(solved.T.R, pose.R) < 1e-7, 'sphere-only sweep recovers a rotated metric camera rig through two different distorted lenses');
  check(solved.inliers === 100 && solved.rms < 1e-5 && solved.approximate && !solved.intrinsicsGuess, 'sphere-only calibration reports sample count, epipolar error and retained approximation');
  check(JSON.stringify(input) === original, 'sphere-only calibration never changes captured pixel correspondences');
  const reversed = Q.calibrateSweep(input.map((p) => ({ a: p.b, b: p.a })), camB, camA, { baseline }), inverse = C.inverse(pose);
  check(reversed.T && C.norm(C.sub(reversed.T.t, inverse.t)) < 1e-7 && rotationError(reversed.T.R, inverse.R) < 1e-7, 'sphere-only calibration reverses camera order using the inverse rigid transform');
  for (const T of [{ R: C.rodrigues([-0.08, 0.3, -0.1]), t: [-0.35, 0.09, 0.04] }, { R: C.rodrigues([0.08, -0.08, 0.09]), t: [0.03, -0.4, 0.12] }]) {
    const result = Q.calibrateSweep(sweep(T), camA, camB, { baseline: C.norm(T.t) });
    check(result.T && C.norm(C.sub(result.T.t, T.t)) < 1e-7 && rotationError(result.T.R, T.R) < 1e-7, 'sphere-only calibration selects the positive-depth pose for reversed or vertical baselines');
  }
  const noisy = Q.calibrateSweep(sweep(pose, { noise: 0.35 }), camA, camB, { baseline });
  check(noisy.T && C.norm(C.sub(noisy.T.t, pose.t)) < 0.003 && rotationError(noisy.T.R, pose.R) < 0.005 && noisy.rms < 0.6, 'sphere-only calibration tolerates subpixel camera-centre noise');
  const robust = Q.calibrateSweep(sweep(pose, { noise: 0.35, outliers: 5 }), camA, camB, { baseline });
  check(robust.T && robust.inliers >= 78 && robust.inliers <= 82 && C.norm(C.sub(robust.T.t, pose.t)) < 0.01 && rotationError(robust.T.R, pose.R) < 0.005, 'sphere-only calibration rejects 20 percent mismatched frames while keeping baseline direction within one centimetre');
  const scaled = Q.calibrateSweep(input, camA, camB, { baseline: baseline * 0.5 });
  check(scaled.T && C.norm(C.sub(scaled.T.t, pose.t.map((v) => v * 0.5))) < 1e-7 && rotationError(scaled.T.R, pose.R) < 1e-7, 'sphere-only reconstruction obtains metric scale solely from the independently measured baseline');
  const guess = Q.calibrateSweep(input, { ...camA, guess: true }, camB, { baseline });
  check(guess.T && guess.intrinsicsGuess && guess.approximate, 'sphere-only calibration explicitly identifies results made with guessed lens intrinsics');
  check(Q.calibrateSweep(input, camA, camB, {}).code === 'baseline' && Q.calibrateSweep(input, camA, camB, { baseline: 0 }).code === 'baseline' && Q.calibrateSweep(input, camA, camB, { baseline: Infinity }).code === 'baseline', 'sphere-only calibration refuses missing or nonphysical metric scale');
  check(Q.calibrateSweep(input, {}, camB, { baseline }).code === 'intrinsics' && Q.calibrateSweep(input, { ...camA, fx: NaN }, camB, { baseline }).code === 'intrinsics', 'sphere-only calibration refuses missing or invalid lens models');
  check(Q.calibrateSweep(input.slice(0, 12), camA, camB, { baseline }).code === 'samples' && Q.calibrateSweep(null, camA, camB, { baseline }).code === 'samples', 'sphere-only calibration requires enough matched sweep positions');
  check(Q.calibrateSweep(sweep(pose, { still: true }), camA, camB, { baseline }).code === 'spread' && Q.calibrateSweep(sweep(pose, { line: true }), camA, camB, { baseline }).code === 'spread', 'sphere-only calibration rejects a stationary sphere and a line-only sweep');
  check(!!Q.calibrateSweep(sweep(pose, { plane: true }), camA, camB, { baseline }).error && !!Q.calibrateSweep(sweep(pose, { plane: true, noise: 0.35 }), camA, camB, { baseline }).error, 'sphere-only calibration rejects planar sweeps even when pixel noise conceals exact degeneracy');
  const mismatched = input.map((p, i) => ({ a: p.a, b: input[(i * 31 + 17) % input.length].b }));
  check(!!Q.calibrateSweep(mismatched, camA, camB, { baseline }).error, 'sphere-only calibration rejects unrelated frame correspondences');
  const invalid = input.slice(0, 20).concat([{ a: [NaN, 3], b: [4, 5] }, { a: [1, 2], b: null }, null]);
  check(Q.calibrateSweep(invalid, camA, camB, { baseline }).code === 'samples', 'sphere-only calibration excludes malformed or nonfinite samples');
  const repeat = Q.calibrateSweep(sweep(pose, { noise: 0.35, outliers: 5 }), camA, camB, { baseline });
  check(JSON.stringify(repeat) === JSON.stringify(robust), 'sphere-only robust calibration is deterministic across repeated solves');

  const at = (t) => [0.2 * t + 0.03, 0.1 * t - 0.02, 1.3 + 0.06 * t];
  const historyA = Array.from({ length: 13 }, (_, i) => ({ time: i / 30, center: C.project(camA, at(i / 30)) }));
  const historyB = Array.from({ length: 13 }, (_, i) => ({ time: i / 30 + 0.014, center: C.project(camB, C.compose(inverse, { R: I3(), t: at(i / 30 + 0.014) }).t) }));
  function I3() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; }
  const before = JSON.stringify([historyA, historyB]), aligned = Q.alignSamples(historyA, historyB, { delay: 0.04, maxGap: 0.12 });
  const expectedA = C.project(camA, at(aligned.time)), expectedB = C.project(camB, C.compose(inverse, { R: I3(), t: at(aligned.time) }).t);
  check(Math.hypot(aligned.a[0] - expectedA[0], aligned.a[1] - expectedA[1]) < 0.002 && Math.hypot(aligned.b[0] - expectedB[0], aligned.b[1] - expectedB[1]) < 0.002, 'sphere sweep interpolation aligns offset 30fps camera histories to the same moving 3D point');
  check(aligned.aTimes[0] <= aligned.time && aligned.aTimes[1] >= aligned.time && aligned.bTimes[0] <= aligned.time && aligned.bTimes[1] >= aligned.time && Math.abs(aligned.time - 0.36) < 1e-12, 'sphere sweep pairing reports the bracketed capture times and deliberately delayed common time');
  check(JSON.stringify([historyA, historyB]) === before && aligned.a !== historyA[10].center, 'sphere sweep temporal pairing never changes captured samples or exposes mutable history arrays');
  check(Q.alignSamples(historyA.slice(-1), historyB) === null && Q.alignSamples(historyA.slice(-2), historyB) === null, 'sphere sweep pairing refuses missing interpolation brackets rather than extrapolating');
  check(Q.alignSamples(historyA, historyB.map((p) => ({ ...p, time: p.time + 1 }))) === null, 'sphere sweep pairing refuses a stale stream even if the other camera keeps delivering');
  const gap = [{ time: 0, center: [1, 2] }, { time: 0.4, center: [3, 4] }];
  check(Q.alignSamples(gap, gap) === null, 'sphere sweep interpolation cannot bridge a long camera delivery gap');
  check(Q.alignSamples(historyA, historyB.map((p, i) => i === 3 ? { ...p, center: [NaN, 2] } : p)) === null && Q.alignSamples(historyA, historyB.slice().reverse()) === null, 'sphere sweep pairing rejects nonfinite or out-of-order capture history');
  const exact = Q.alignSamples(historyA, historyA, { delay: 0 });
  check(exact.time === 0.4 && exact.aTimes[0] === exact.aTimes[1] && exact.a.join(',') === historyA.at(-1).center.join(','), 'sphere sweep pairing accepts an exact shared capture time without fabricated interpolation');
  const sweepCam = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, sweepPose = C.lookAt([-0.8, -0.25, 0.45], [0, 0.05, 1.35]), sweepInverse = C.inverse(sweepPose);
  const sweepPoint = (t) => [0.32 * Math.sin(0.73 * t), 0.24 * Math.sin(1.07 * t), 1.35 + 0.34 * Math.sin(0.49 * t)];
  const samplesA = [], samplesB = [], paired = [], latest = [];
  for (let i = 0; i < 400; i++) {
    const ta = i / 30, tb = i / 30 + 0.014;
    samplesA.push({ time: ta, center: C.project(sweepCam, sweepPoint(ta)) });
    samplesB.push({ time: tb, center: C.project(sweepCam, C.compose(sweepInverse, { R: I3(), t: sweepPoint(tb) }).t) });
    if (i > 4 && i % 3 === 0) {
      paired.push(Q.alignSamples(samplesA.slice(-8), samplesB.slice(-8)));
      latest.push({ a: samplesA.at(-1).center, b: samplesB.at(-1).center });
    }
  }
  const sweepBaseline = C.norm(sweepPose.t), synchronized = Q.calibrateSweep(paired, sweepCam, sweepCam, { baseline: sweepBaseline }), asynchronous = Q.calibrateSweep(latest, sweepCam, sweepCam, { baseline: sweepBaseline });
  check(synchronized.T && C.norm(C.sub(synchronized.T.t, sweepPose.t)) < 0.001 && rotationError(synchronized.T.R, sweepPose.R) < 0.001 && synchronized.rms < 0.05, 'sphere-only calibration solves a moving 3D sweep from 30fps cameras offset by 14ms after timestamp interpolation');
  check(asynchronous.error || C.norm(C.sub(asynchronous.T.t, sweepPose.t)) > 0.005, 'the moving sweep regression exposes the inconsistent geometry of pairing latest frames without time alignment');

  // Captured pixels exercise correlated, view-dependent sparse-envelope bias.
  // The old algebraic refit collapsed its consensus on this valid aligned sweep.
  const rendered = require('./ir-calibration-rendered-fixture.json'), IR = require('../../tag-tracker/ir-core.js');
  for (let i = 0; i < rendered.sets.length; i++) {
    const set = rendered.sets[i], fit = Q.calibrateSweep(set.pairs, rendered.reference, set.camera, { baseline: set.baseline });
    check(fit.T && fit.rms < 1 && fit.inliers >= set.pairs.length * 0.8, `sphere-only camera ${i + 2} solves timestamp-aligned sparse LED pixels without collapsing valid consensus`);
    if (!fit.T) continue;
    check(Math.abs(C.norm(fit.T.t) - set.baseline) < 1e-10 && C.norm(C.sub(fit.T.t, set.truth.t)) < 0.03 && rotationError(fit.T.R, set.truth.R) < 0.025, `sphere-only camera ${i + 2} preserves the measured baseline and recovers the captured rig within sparse-shell error`);
    const trueInverse = C.inverse(set.truth), errors = [];
    for (let k = 0; k < 120; k++) {
      // These points did not enter calibration and span a separate path/volume.
      const point = [0.35 * Math.sin(k * 0.13), 0.25 * Math.cos(k * 0.19), 1.3 + 0.3 * Math.sin(k * 0.1)];
      const a = C.project(rendered.reference, point), b = C.project(set.camera, C.compose(trueInverse, { R: I3(), t: point }).t);
      const reconstructed = IR.triangulate([{ center: a, cam: rendered.reference, T: { R: I3(), t: [0, 0, 0] } }, { center: b, cam: set.camera, T: fit.T }]);
      if (reconstructed) errors.push(C.norm(C.sub(reconstructed.t, point)));
    }
    check(errors.length === 120 && Math.max(...errors) < 0.035, `sphere-only camera ${i + 2} reconstructs held-out positions within 35mm; low epipolar RMS alone is insufficient`);
  }
};

if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
