// Actual IR page ESKF: independent marker orientation corrects incremental IMU drift.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core'), IR = require('../../tag-tracker/ir-core'), Led = require('../../tag-tracker/ir-led-core'), Tracking = require('../../tag-tracker/ir-tracking-core'), Pose = require('../../tag-tracker/ir-pose-core');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], root = path.resolve(__dirname, '../..'), angle = (a, b) => C.norm(C.so3Log(C.mul3(a, C.tr3(b))));
  const pair = (time, R, extra = {}) => ({ R, q: C.quatOf(R), source: 'test-imu', epoch: 1, orientationTime: time, sampleTimes: [time], simulated: true, sync: 'demo-clock', ...extra });
  {
    const previous = pair(1, I), current = pair(1.02, C.rodrigues([0, 0, .02])), rate = Pose.increment(previous, current);
    check(rate && C.norm(C.sub(rate.w, [0, 0, 1])) < 1e-10 && rate.time === 1.02 && rate.sigma > 0, 'IR fusion derives camera-frame angular velocity from independent timestamped quaternion increments');
    check(Pose.increment(previous, { ...current, source: 'other' }) === null && Pose.increment(previous, { ...current, epoch: 2 }) === null && Pose.increment(previous, { ...current, orientationTime: 2 }) === null, 'IR rate observations cannot cross a source, recentering epoch or unobserved time gap');
    const first = pair(1.01, I, { sampleTimes: [1, 1.02] }), interpolation = pair(1.015, C.rodrigues([0, 0, .005]), { sampleTimes: [1, 1.02] });
    check(Pose.increment(first, interpolation) === null && Pose.observationKey(first) === Pose.observationKey(interpolation), 'IR repeated camera interpolation within the same physical IMU bracket cannot count as another sensor measurement');
    const buffer = new Pose.Buffer(), gyro = (time, w, sigma = .04) => ({ time, w, bodyW: w.slice(), sigma, source: 'vqf-bias-corrected-gyro', biasCorrected: true });
    buffer.push({ time: 2, receivedAt: 2, R: I, source: 'vqf:test', epoch: 1, ready: true, centered: true, rate: gyro(2, [0, 0, .2], .03) });
    buffer.push({ time: 2.02, receivedAt: 2.02, R: C.rodrigues([.2, 0, 0]), source: 'vqf:test', epoch: 1, ready: true, centered: true, rate: gyro(2.02, [0, 0, .4], .05) });
    const paired = buffer.at(2.01, 2.025);
    check(paired?.rate && C.norm(C.sub(paired.rate.w, [0, 0, .3])) < 1e-12 && C.norm(C.sub(paired.rate.bodyW, [0, 0, .3])) < 1e-12 && paired.rate.time === 2.01 && paired.rate.sigma === .05 && paired.rate.sampleTimes.join(',') === '2,2.02' && paired.rate.biasCorrected, 'IR timestamp pairing retains camera/controller-frame direct gyro samples and conservatively interpolates rate without shrinking shared-endpoint noise');
    paired.rate.w[2] = 99;
    check(buffer.at(2.01, 2.025).rate.w[2] < 1 && Pose.angularRate({ rate: gyro(2, [0, 0, 1]) }, 2.1) === null, 'IR paired gyro observations are independent copies and cannot bypass the optical-time freshness gate');
    buffer.push({ time: 2.04, receivedAt: 2.04, R: I, source: 'vqf:test', epoch: 2, ready: true, centered: true, rate: { ...gyro(2.04, [0, 0, 1]), sigma: NaN } });
    check(buffer.at(2.04, 2.045) && !buffer.at(2.04, 2.045).rate && buffer.at(2.02, 2.045) === null, 'IR an invalid gyro field preserves a valid quaternion fallback while a new VQF epoch clears every former rate sample');
  }
  const local = IR.rigidLayout(8, .08), checked = IR.validateLayout({ format: 'ir-led-layout/2', origin: [0, 0, 0], points: local }).layout;
  const truthR = C.rodrigues([.12, -.18, .09]), offset = C.rodrigues([.03, .04, -.02]), centre = [.04, -.02, 1.1];
  const sightings = [0, 1].map(i => ({ key: 'camera-' + i, time: 1 })), points = local.map(p => C.add(centre, C.mulv(C.mul3(truthR, offset), p)));
  const opticalInput = { shape: 'rigid', layout: checked, model: { rigid: true, orientationAligned: true, orientationKey: 'test-imu:1', orientationOffset: offset, pose: { R: I, t: centre } }, orientation: pair(1, C.rodrigues([0, 0, .4])), sightings, time: 1, extent: .08,
    fit: { t: centre, modelR: C.rodrigues([1, 0, 0]), views: 2, sigma: .001, ledPoints: points, correspondences: points.map((point, pointIndex) => ({ point, pointIndex, a: { view: 0 }, b: { view: 1 } })) } };
  {
    const optical = Pose.markerOrientation(opticalInput);
    check(optical.observed && angle(optical.R, truthR) < 1e-7 && C.norm(C.sub(optical.t, centre)) < 1e-8 && optical.cov.every((row, i) => row[i] > 0), 'IR marker rotation registers current asymmetric 3D rays independently of biased IMU/fixed-pixel-fit rotations and restores controller-axis alignment');
    check(!Pose.markerOrientation({ ...opticalInput, shape: 'sphere' }).observed && !Pose.markerOrientation({ ...opticalInput, orientation: null }).observed && !Pose.markerOrientation({ ...opticalInput, sightings: sightings.map(v => ({ ...v, time: .8 })) }).observed, 'IR sphere yaw, unknown axis alignment and stale rays never become optical orientation measurements');
    const symmetric = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]].map(p => p.map(v => v * .02));
    const ambiguous = Pose.markerOrientation({ ...opticalInput, layout: { points: symmetric }, fit: { ...opticalInput.fit, ledPoints: symmetric.map(p => C.add(centre, p)) } });
    check(!ambiguous.observed && ambiguous.reason === 'geometry-ambiguous', 'IR an unlabelled symmetric LED constellation cannot manufacture an absolute heading correction');
  }
  function fixture(directGyro = false) {
    let now = 1000, imuLive = true, epoch = 1, drift = 0;
    const cam = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, centres = [[-.13, .01, 1.1], [.13, .01, 1.1]];
    const cameras = [{ R: I, t: [0, 0, 0] }, { R: C.rodrigues([0, .16, 0]), t: [.35, .015, .025] }, { R: C.rodrigues([.04, -.15, 0]), t: [-.33, .1, .03] }].map((T, i) => ({ T, cam, n: i + 1, key: 'fusion-' + i, session: i + 1, seq: 0 }));
    const S = { markerEpoch: 1, settings: C.clampSettings({ marker: 'ir', pose: 'filtered', irShape: 'rigid', irDiameter: .08, irLeds: 8 }), mode: 'track', demo: null, cams: cameras, tracks: new Map(), filters: new Map(), fused: new Map(), vel: new Map(), seen: new Map(), hist: new C.History(), rawHist: new C.History() };
    const actualR = time => C.mul3(C.rodrigues([0, 0, (time - 1) * .12]), truthR), imuR = time => C.mul3(C.rodrigues([0, 0, drift * (time - 1)]), actualR(time));
    const context = { C, S, IRPoseCore: Pose, Map, window: { IRCore: IR, IRLedCore: Led, IRTrackingCore: Tracking }, performance: { now: () => now, timeOrigin: 1700000000000 },
      TASK_DATA: { marker_tracking: { names: ['Right', 'Left', 'Body'], waiting: 'waiting', uncertain: 'uncertain', partial: '{active}/{total}', stereo: '{count}', mono: 'mono', bearing: 'bearing' } },
      $: () => ({ textContent: '' }), tickStats() {}, irLayoutFor: () => checked, irPoseAt: (id, time) => imuLive ? pair(time, imuR(time), { epoch, ...(directGyro ? { rate: { w: [0, 0, .12 + drift], bodyW: C.mulv(C.tr3(actualR(time)), [0, 0, .12 + drift]), time, sigma: .04, source: 'vqf-bias-corrected-gyro' } } : {}) }) : null, learnIRLayout() {}, streamTick() {}, recTick() {}, shown: p => C.toView(p) };
    const cameraSource = fs.readFileSync(path.join(root, 'tag-tracker/app-cameras.js'), 'utf8'), velocity = cameraSource.slice(cameraSource.indexOf('function trackVelocity('), cameraSource.indexOf('function fuse('));
    vm.createContext(context); vm.runInContext(velocity + fs.readFileSync(path.join(root, 'tag-tracker/app-ir.js'), 'utf8'), context); context.drawIROverlay = () => {};
    function frame(time, camera) {
      now = time * 1000;
      const inverse = C.inverse(camera.T), blobs = [], spheres = [];
      centres.forEach(center => {
        const t = C.compose(inverse, { R: I, t: center }).t, pointIndices = [];
        local.forEach(point => { const p = C.project(cam, C.compose(inverse, { R: I, t: C.add(center, C.mulv(actualR(time), point)) }).t); pointIndices.push(blobs.length); blobs.push({ p, index: blobs.length, area: 9, radius: 1.7 }); });
        spheres.push({ center: C.project(cam, t), points: pointIndices.map(index => blobs[index].p), pointIndices, radius: cam.fx * .04 / t[2], t, size: .08, sigma: .2, R: I });
      });
      context.onIRSpheres(camera, { time, seq: ++camera.seq, session: camera.session, epoch: S.markerEpoch, blobs, spheres, ms: 1 });
    }
    function round(time) { cameras.forEach((camera, i) => frame(time + i * .008, camera)); }
    return { S, context, cameras, frame, round, actualR, imuR, setDrift: value => { drift = value; }, setImu: value => { imuLive = value; }, setEpoch: value => { epoch = value; } };
  }
  {
    const f = fixture();
    const seeded = new C.PoseFilter(C.MOTION.balanced), sample = pair(1, I, { sampleTimes: [1, 1.02] });
    seeded.updatePosition(1, { t: [0, 0, 1], R: I }); f.context.prepareIRImuFilter(seeded, sample); f.context.updateIRImuFilter(seeded, 1, sample);
    const count = seeded.diagnostics(1).accepted;
    f.context.updateIRImuFilter(seeded, 1.01, { ...sample, orientationTime: 1.01, R: C.rodrigues([0, 0, .01]) });
    check(seeded.diagnostics(1.01).accepted === count && seeded.diagnostics(1.01).channels.imuRate === undefined, 'IR actual fusion does not repeatedly shrink attitude covariance when cameras share the same IMU interpolation bracket');
    seeded.updatePosition(1.02, { t: [0, 0, 1] });
    const spike = f.context.updateIRImuFilter(seeded, 1.02, pair(1.02, C.rodrigues([0, 0, 3])));
    check(!spike.accepted && seeded.diagnostics(1.02).channels.imuRate.rejected === 1 && angle(seeded.pose().R, I) < 1e-8, 'IR implausible derived gyro spikes are innovation-gated without steering the shared attitude');
    const future = new C.PoseFilter(C.MOTION.balanced);
    future.updatePosition(1, { t: [0, 0, 1], R: I });
    f.context.prepareIRImuFilter(future, pair(1.02, I)); f.context.updateIRImuFilter(future, 1, pair(1.02, I));
    future.updatePosition(1.01, { t: [.001, 0, 1] }); f.context.updateIRImuFilter(future, 1.01, pair(1.04, C.rodrigues([0, 0, .02])));
    check(future.x.time === 1.01 && future.diagnostics(1.01).channels.imuRate.last.time === 1.01, 'IR nearest-future IMU samples keep the shared filter at the optical capture time rather than moving position measurements into the future');
    const direct = new C.PoseFilter(C.MOTION.balanced), directSample = (time, R, rateTime = time, w = [0, 0, 0]) => pair(time, R, { source: 'vqf:test', rate: { time: rateTime, w, sigma: .04, source: 'vqf-bias-corrected-gyro' } });
    direct.updatePosition(1, { t: [0, 0, 1], R: I }); f.context.prepareIRImuFilter(direct, directSample(1, I)); f.context.updateIRImuFilter(direct, 1, directSample(1, I));
    const firstRateCount = direct.diagnostics(1).channels.imuRate.accepted;
    direct.updatePosition(1.02, { t: [0, 0, 1] }); f.context.updateIRImuFilter(direct, 1.02, directSample(1.02, C.rodrigues([.1, 0, 0]), 1));
    check(direct.diagnostics(1.02).channels.imuRate.accepted === firstRateCount, 'IR a new VQF quaternion cannot cause the same physical gyro sample to be assimilated twice or fall back to another quaternion-derived rate');
    let directResult;
    for (let step = 2; step <= 30; step++) { const time = 1 + step * .02; direct.updatePosition(time, { t: [0, 0, 1] }); directResult = f.context.updateIRImuFilter(direct, time, directSample(time, C.rodrigues([Math.sin(step * .3) * .2, 0, 0]))); }
    const directHealth = direct.diagnostics(1.6);
    check(angle(direct.pose().R, I) < 1e-10 && directHealth.channels.imuOrientation.accepted === 1 && directHealth.channels.imuRate.accepted >= 29 && directResult.derivedRate === false && directResult.rateSource === 'vqf-bias-corrected-gyro', 'IR direct gyro is preferred over changing VQF gravity/heading corrections; fused quaternions seed attitude once and are not double-counted as ongoing angular motion');
    for (let step = 31; step <= 60; step++) { const time = 1 + step * .02; direct.updatePosition(time, { t: [0, 0, 1] }); f.context.updateIRImuFilter(direct, time, directSample(time, I, time, [0, 0, .5])); }
    check(Math.abs(C.so3Log(direct.pose().R)[2] - .3) < .025, 'IR the shared attitude follows calibrated direct gyro motion even when the supplied VQF quaternion remains unchanged');
    const body = new C.PoseFilter(C.MOTION.balanced), bodySample = (time, biased) => {
      const R = C.mul3(biased ? C.rodrigues([0, 0, .8]) : I, C.rodrigues([(time - 1) * .5, 0, 0]));
      return directSample(time, R, time, C.mulv(R, [.5, 0, 0]));
    };
    body.updatePosition(1, { t: [0, 0, 1], R: I });
    const bodyFirst = bodySample(1, false); bodyFirst.rate.bodyW = [.5, 0, 0]; f.context.prepareIRImuFilter(body, bodyFirst); f.context.updateIRImuFilter(body, 1, bodyFirst);
    let bodyResult;
    for (let step = 1; step <= 50; step++) { const time = 1 + step * .02, sample = bodySample(time, true); sample.rate.bodyW = [.5, 0, 0]; body.updatePosition(time, { t: [0, 0, 1] }); bodyResult = f.context.updateIRImuFilter(body, time, sample); }
    check(angle(body.pose().R, C.rodrigues([.5, 0, 0])) < .025 && Math.abs(body.pose().w[1]) < .02 && bodyResult.rateFrame === 'controller', 'IR controller-frame gyro uses the optically anchored filter attitude, so drifting VQF heading cannot rotate a non-yaw turn onto the wrong camera axis');
    for (let step = 0; step < 15; step++) f.round(1 + step * .04);
    const first = f.S.tracks.get(0), filter = f.S.filters.get(0);
    check(f.S.tracks.size === 2 && first?.filterHealth?.covarianceValid && first.fusion.opticalOrientationObserved && filter.diagnostics(1.6).channels.markerOrientation?.accepted >= 3, 'IR actual Filtered page jointly receives optical position, independent marker rotation and timestamped IMU orientation/rate observations');
    f.setDrift(.04);
    for (let step = 15; step < 165; step++) f.round(1 + step * .04);
    const track = f.S.tracks.get(0), trueRotation = f.actualR(track.time), rawImu = f.imuR(track.time), error = angle(track.pose.R, trueRotation), uncorrected = angle(rawImu, trueRotation), health = filter.diagnostics(track.time, { trace: false });
    check(error < .08 && error < uncorrected * .4 && uncorrected > .2 && health.channels.imuRate.accepted > 80 && health.channels.markerOrientation.accepted > 80, `IR absolute marker corrections bound accumulated IMU heading drift in the actual page filter (${(error * 180 / Math.PI).toFixed(2)}° fused versus ${(uncorrected * 180 / Math.PI).toFixed(2)}° IMU)`);
    check(track.orientation.filtered && angle(track.orientation.R, track.pose.R) < 1e-10 && track.orientation.source === 'test-imu' && track.filterHealth.clock === 'performance' && track.filterHealth.timeOrigin === 1700000000 && !('trace' in track.filterHealth), 'IR published orientation is the fused state with original IMU provenance and a compact timestamped health snapshot');
    const oldEpoch = track.orientation.epoch, beforeRestart = health.restarts;
    f.setEpoch(2); f.round(7.7);
    const restarted = f.S.tracks.get(0);
    check(restarted.orientation.epoch !== oldEpoch && f.S.filters.get(0).diagnostics(restarted.time).restarts > beforeRestart && f.S.filters.get(0).irImuLast.epoch === 2, 'IR recentering/source epochs reset the shared attitude and rate seed without borrowing previous-reference increments');
    f.setImu(false); f.round(7.8);
    const missing = f.S.tracks.get(0), history = f.S.hist.latest(0);
    check(missing.time > restarted.time && missing.positionOnly && missing.orientation === null && history.orientation == null && !missing.fusion.opticalOrientationObserved, 'IR fresh optical positions continue while absent IMU orientation stays unavailable in tracks and recorded history');
  }
  {
    const f = fixture(true);
    for (let step = 0; step < 10; step++) f.round(1 + step * .04);
    f.setDrift(.03);
    for (let step = 10; step < 60; step++) f.round(1 + step * .04);
    const track = f.S.tracks.get(0), health = f.S.filters.get(0).diagnostics(track.time);
    check(track.fusion.estimator === 'gyro-optical-ekf' && track.fusion.imuRateDerived === false && track.fusion.imuRateFrame === 'controller' && track.filterHealth.fusion.imuRateSource === 'vqf-bias-corrected-gyro' && health.channels.imuRate.accepted > 25 && health.channels.markerOrientation.accepted > 25 && angle(track.pose.R, f.actualR(track.time)) < .04, 'IR actual camera pipeline prefers timestamped VQF gyro/body rates, applies independent marker corrections and exports direct-rate estimator provenance');
  }
};
if (require.main === module) { let failures = 0; module.exports({ check(ok, message) { console.log((ok ? 'ok ' : 'FAIL ') + message); if (!ok) failures++; } }); process.exitCode = failures ? 1 : 0; }
