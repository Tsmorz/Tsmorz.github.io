// Filter health comes from actual prediction/measurement updates, never demo truth.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], covariance = s => [0, 1, 2].map(i => [0, 1, 2].map(j => i === j ? s * s : 0));
  const measurement = (t = [0, 0, 1], s = .01) => ({ t, cov: covariance(s) });
  const angle = (a, b = I) => C.norm(C.so3Log(C.mul3(a, C.tr3(b))));
  {
    const f = new C.PoseFilter({ qa: .0001, qw: .0001 });
    const empty = f.diagnostics(0);
    check(empty.status === 'uninitialized' && !empty.covarianceValid && empty.accepted === 0 && empty.trace.length === 0, 'filter health starts unavailable without fabricated innovations or covariance');
    f.updatePosition(0, measurement());
    const seeded = f.diagnostics(0), rotationVariance = f.x.P[6][6], positionVariance = f.x.P[0][0];
    check(seeded.accepted === 0 && !seeded.orientationObserved && rotationVariance > 9 && Object.keys(seeded.channels).length === 0, 'a position seed leaves rotation unobserved and does not invent a successful NIS sample');
    for (let k = 1; k <= 90; k++) f.updatePosition(k / 30, measurement());
    const settled = f.diagnostics(3);
    check(f.x.P[0][0] < positionVariance * .5 && f.x.P[6][6] >= rotationVariance && settled.convergence.positionSettled && !settled.convergence.orientationSettled && !settled.convergence.settled, 'repeated position observations contract only position uncertainty and report component-specific settling');
    check(settled.channels.position.accepted === 90 && settled.channels.position.last.dof === 3 && settled.channels.position.last.nis === 0 && settled.covarianceValid, 'health counts real three-DOF position innovations and validates the complete posterior covariance');
    const before = JSON.stringify(f.x), held = f.diagnostics(3.7);
    check(held.status === 'stale' && held.positionStdM[0] > settled.positionStdM[0] && held.rotationStdRad[0] > settled.rotationStdRad[0] && held.projectionAge > .69 && JSON.stringify(f.x) === before, 'dropout diagnostics project growing uncertainty and optical age without advancing or changing the estimate');
    check(f.updateOrientation(3.7, I, .03) === null && f.updateRate(3.7, [0, 0, 0], .02) === null, 'IMU updates cannot keep a stale optical track alive');
  }
  {
    const f = new C.PoseFilter({ qa: .001, qw: .01, maxMiss: 3 });
    f.updatePosition(0, measurement());
    const initial = f.x.P[6][6], wanted = C.rodrigues([.1, -.2, .3]);
    const imu = f.updateOrientation(.01, wanted, .02, { channel: 'imuOrientation' });
    const seeded = f.diagnostics(.01);
    check(imu.pose && angle(imu.pose.R, wanted) < .001 && f.x.P[6][6] < initial * .001 && f.lastCam === 0 && seeded.orientationChannels.includes('imuOrientation'), 'a fresh paired IMU orientation updates the same Kalman rotation state without renewing optical freshness');
    const state = JSON.stringify(f.x), optical = f.lastCam;
    const outlier = f.updateOrientation(.02, C.rodrigues([2, 0, 0]), .002, { channel: 'markerOrientation', gate: 25 });
    const health = f.diagnostics(.02);
    check(outlier.rejected && JSON.stringify(f.x) === state && f.lastCam === optical && health.channels.markerOrientation.last.nis > 25 && health.channels.markerOrientation.last.accepted === false && health.channels.markerOrientation.last.dof === 3, 'a rejected marker rotation retains its genuine pre-update NIS and cannot change the state or optical age');
    const reflected = f.updateOrientation(.021, [1, 0, 0, 0, 1, 0, 0, 0, -1], .02, { channel: 'markerOrientation' });
    const stretched = f.updateOrientation(.022, [2, 0, 0, 0, 1, 0, 0, 0, .5], .02, { channel: 'markerOrientation' });
    check(reflected.rejected && stretched.rejected && JSON.stringify(f.x) === state && f.diagnostics(.022).channels.markerOrientation.last.reason === 'invalid-orientation', 'reflection and nonorthogonal orientation inputs are rejected before they can invalidate the state');
    f.updateOrientation(.025, wanted, .02);
    f.updateOrientation(.03, C.rodrigues([2, 0, 0]), .002);
    const rejectedImu = f.diagnostics(.04);
    check(Math.abs(rejectedImu.imuAge - .015) < 1e-12 && rejectedImu.channels.imuOrientation.lastRejectedTime === .03, 'a rejected latest IMU sample preserves the age of the last accepted sample');
    f.reset('imu-source-change');
    f.updatePosition(.05, measurement());
    const reset = f.diagnostics(.05);
    check(reset.restarts === 1 && reset.restartReason === 'imu-source-change' && !reset.orientationObserved && reset.accepted > 0, 'an IMU source reset clears the estimate alignment while retaining health counters and an explicit restart reason');
    f.reset();
    check(f.diagnostics(.06).accepted === 0 && f.diagnostics(.06).restarts === 0 && f.diagnostics(.06).status === 'uninitialized', 'a full explicit reset starts fresh health and convergence history');
  }
  {
    const run = optical => {
      const f = new C.PoseFilter({ qa: .001, qw: .5 });
      f.updatePosition(0, measurement()); f.updateOrientation(0, I, .01);
      for (let k = 1; k <= 240; k++) {
        const time = k * .02;
        if (k % 5 === 0) f.updatePosition(time, measurement());
        f.updateRate(time, [0, 0, .28], .01, { gate: 25 });
        if (optical && k % 10 === 0) f.updateOrientation(time, C.rodrigues([0, 0, .25 * time]), .012, { channel: 'markerOrientation' });
      }
      return f;
    };
    const fused = run(true), imuOnly = run(false), truth = C.rodrigues([0, 0, 1.2]), health = fused.diagnostics(4.8);
    check(angle(fused.pose().R, truth) < .04 && angle(imuOnly.pose().R, truth) > .1 && health.channels.markerOrientation.accepted === 24 && health.channels.imuRate.accepted === 240, 'independent optical rotation corrections bound biased gyro drift while health records both sensor channels');
    const state = JSON.stringify(fused.x), spike = fused.updateRate(4.81, [0, 0, 20], .01, { gate: 25 });
    check(spike.rejected && JSON.stringify(fused.x) === state && fused.diagnostics(4.81).channels.imuRate.last.nis > 25, 'optional gyro gating rejects a rate spike before assimilation and reports its innovation');
  }
  {
    const f = new C.PoseFilter({ qa: .001, qw: .001 });
    f.updatePosition(0, measurement());
    const expected = .01 ** 2 / (.000101 + .000101);
    f.updatePosition(0, measurement([.01, 0, 1]));
    const event = f.diagnostics(0).channels.position.last;
    check(Math.abs(event.nis - expected) < 1e-12 && Math.abs(event.nisPerDof - expected / 3) < 1e-12 && Math.abs(event.innovationNorm - .01) < 1e-12, 'position NIS is residualᵀ innovation-covariance⁻¹ residual before correction and is normalized by the three measured DOF');
    const x = JSON.stringify(f.x), rejected = f.updatePosition(.01, measurement([3, 0, 1]));
    check(rejected.rejected && JSON.stringify(f.x) === x && f.diagnostics(.01).channels.position.rejected === 1, 'a large position outlier is counted without changing the posterior');
    f.x.P[0][1] = f.x.P[1][0] = 10;
    check(!f.diagnostics(.01).covarianceValid && f.diagnostics(.01).status === 'invalid', 'health detects an indefinite covariance even when every diagonal entry is positive');
  }
  {
    const f = new C.PoseFilter(), cam = C.guessIntrinsics(640, 480, 70), point = [.02, .01, 0];
    f.updatePosition(0, measurement());
    f.updateCorners(.01, [C.sighting(cam, null, [point], [C.project(cam, C.add(point, [0, 0, 1]))], .5)], null);
    const health = f.diagnostics(.01);
    check(health.channels.corners.accepted === 1 && !health.orientationObserved && !health.convergence.orientationSettled, 'one off-origin image landmark cannot claim a fully observed orientation');
  }
  {
    const f = new C.PoseFilter({ qa: .01, qw: .01 }), cam = C.guessIntrinsics(640, 480, 70), obj = C.tagCorners(.08), sigma = .5;
    const truth = { R: C.rodrigues([.15, -.1, .05]), t: [.015, -.01, .85] };
    const cov = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => i === j ? (i < 3 ? .0001 : .001) : 0));
    f.init(0, { ...truth, cov });
    const time = .02, pr = f.predict(time), obs = obj.map((point, index) => {
      const p = C.project(cam, C.add(C.mulv(truth.R, point), truth.t));
      return [p[0] + [.3, -.2, .1, -.15][index], p[1] + [-.1, .25, -.2, .1][index]];
    });
    const residual = pose => obj.flatMap((point, index) => C.project(cam, C.add(C.mulv(pose.R, point), pose.p)).map((v, axis) => (v - obs[index][axis]) / sigma));
    const r = residual(pr), eps = 1e-6, J = r.map(() => new Array(12).fill(0));
    for (const col of [0, 1, 2, 6, 7, 8]) {
      const plus = { p: pr.p.slice(), R: pr.R.slice() }, minus = { p: pr.p.slice(), R: pr.R.slice() };
      if (col < 3) { plus.p[col] += eps; minus.p[col] -= eps; }
      else { const d = [0, 0, 0]; d[col - 6] = eps; plus.R = C.mul3(C.rodrigues(d), pr.R); minus.R = C.mul3(C.rodrigues(d.map(v => -v)), pr.R); }
      const a = residual(plus), b = residual(minus); r.forEach((_, row) => { J[row][col] = (a[row] - b[row]) / (2 * eps); });
    }
    const S = J.map((row, i) => J.map((other, j) => row.reduce((sum, v, a) => sum + v * pr.P[a].reduce((inner, p, b) => inner + p * other[b], 0), i === j ? 1 : 0)));
    const Si = C.minv(S), direct = r.reduce((sum, v, i) => sum + v * Si[i].reduce((s, a, j) => s + a * r[j], 0), 0);
    f.updateCorners(time, [C.sighting(cam, null, obj, obs, sigma)], null);
    const last = f.diagnostics(time).channels.corners.last;
    check(last.dof === 8 && Math.abs(last.nis - direct) < 1e-7 && Number.isFinite(last.correctionEnergy), 'corner NIS matches a direct eight-dimensional innovation matrix and remains distinct from iterated correction energy');
    const count = f.health.trace.length;
    f.diagnostics(.3); f.diagnostics(.4);
    check(f.health.trace.length === count && !('trace' in f.diagnostics(time, { trace: false })), 'reading diagnostics never creates measurements and compact snapshots omit graph history');
  }
  {
    const f = new C.PoseFilter({ qa: .001, qw: .001 });
    f.updatePosition(0, measurement());
    for (let k = 1; k <= 1800; k++) { const t = k / 100; f.updatePosition(t, measurement()); f.updateRate(t, [0, 0, 0], .01); }
    const d = f.diagnostics(18);
    check(d.trace.length <= 600 && d.channels.position.accepted === 1800 && d.channels.imuRate.accepted === 1800 && d.trace[0].time < 5, 'bounded decimated health history spans seconds at high sensor rates while counters include every update');
  }
};

if (require.main === module) {
  let failed = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failed++; } });
  if (failed) process.exitCode = 1;
}
