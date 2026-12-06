// task build && task shot -- /tag-tracker/ --eval-file script/tag-tracker/ir-browser.js --diagnostics (also --phone)
// Synthetic camera input only. No physical camera or controller is opened.
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (predicate, message, timeout = 20000) => {
    const end = performance.now() + timeout;
    while (!predicate()) { if (performance.now() > end) throw Error(message); await sleep(40); }
  };
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  stop(true); setMode('track');
  S.settings.irShape = 'sphere';
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('The synthetic IR fixture must never request a physical camera'); };
  await listCameras();
  const april = { tags: JSON.stringify(S.tags), bodies: JSON.stringify(S.bodies), family: S.settings.family, tagSize: S.settings.tagSize };
  const saved = { diameter: S.settings.irDiameter, leds: S.settings.irLeds, threshold: S.settings.irThreshold };
  const canvas = document.createElement('canvas'); canvas.width = DEMO.W; canvas.height = DEMO.H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let renderedFrames = 0, maxCenterError = 0;
  for (const diameter of [.03, .04, .05]) for (const ledCount of [12, 16]) for (const time of [0, 3, 6, 9, 12, 15, 17]) for (const pose of DEMO.cams) {
    S.settings.irDiameter = diameter; S.settings.irLeds = ledCount;
    renderIrDemoFrame(canvas, pose, DEMO.intr, time);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data, gray = new Uint8Array(canvas.width * canvas.height);
    for (let k = 0; k < gray.length; k++) gray[k] = (rgba[k * 4] * 77 + rgba[k * 4 + 1] * 150 + rgba[k * 4 + 2] * 29) >> 8;
    const candidates = IRCore.detect(gray, canvas.width, canvas.height, DEMO.intr, { diameter, ledCount, threshold: 220 });
    assert(candidates.length === 3, `rendered ${diameter * 1000} mm / ${ledCount} LEDs at ${time}s: expected three sphere envelopes, got ${candidates.length}`);
    for (const truth of demoTags(time)) {
      const local = C.compose(C.inverse(pose), truth), center = C.project(DEMO.intr, local.t);
      const err = Math.min(...candidates.map((candidate) => Math.hypot(candidate.center[0] - center[0], candidate.center[1] - center[1])));
      maxCenterError = Math.max(maxCenterError, err);
      assert(err < 6, `sparse rendered sphere centre stays within six pixels (${err.toFixed(2)})`);
    }
    assert(candidates.every((candidate) => candidate.positionOnly && candidate.approximate && candidate.points.length >= 4), 'the pixel detector reports resolved LEDs and position-only uncertainty');
    renderedFrames++;
  }
  S.settings.irDiameter = saved.diameter; S.settings.irLeds = saved.leds; S.settings.irThreshold = saved.threshold;
  document.querySelector('button[data-marker="ir"]').click();
  await until(() => S.settings.marker === 'ir', 'IR mode is selected');
  assert(!$('irSettings').hidden && document.querySelector('button[data-marker="ir"]').getAttribute('aria-checked') === 'true', 'the IR toggle exposes sphere controls accessibly');
  const roles = JSON.stringify(S.settings.robot);
  openSetup(1);
  assert(!$('setupDlg').open && document.querySelector('.ir-help').open, 'IR setup opens its own instructions');
  assert(applySetupTags().length === 0 && JSON.stringify(S.settings.robot) === roles && JSON.stringify(S.tags) === april.tags, 'IR setup cannot apply AprilTag roles or mutate saved tags');
  document.querySelector('.ir-help').open = false;
  await until(() => S.ready, 'the detection worker becomes ready');
  $('irDemo').click();
  await until(() => S.demo?.ir && S.cams.length === 3 && S.tracks.size === 3, 'rendered IR streams reach all three live tracks');
  await until(() => [...S.tracks.values()].every((track) => track.cams.length >= 2), 'calibrated IR demo tracks use multiple cameras');
  await until(() => [...S.tracks.values()].every((track) => track.orientation?.source === 'simulated-imu'), 'timestamped simulated IMU rotations pair with every optical controller');
  const exportRows = () => [0, 1, 2].map((id) => poseExportRow(id, S.hist.latest(id)));
  let rows = exportRows();
  assert(rows.every((row) => row.q?.length === 4 && row.orientationSimulated && row.orientationSource === 'simulated-imu' && Number.isFinite(row.positionTime) && Number.isFinite(row.orientationTime) && row.orientationEpoch && row.orientationSampleTimes.length > 0), 'fused quaternion exports retain simulated source, epoch and timestamps');
  const json = JSON.parse(C.streamMessage('json', rows[0].positionTime, rows, 'camera'));
  assert(json.tracks.every((row) => row.q.length === 4 && row.orientationSource === 'simulated-imu'), 'stream JSON carries the paired orientation and provenance');
  assert(C.streamMessage('csv', rows[0].positionTime, rows, 'camera').trim().split('\n').every((line) => line.split(',').slice(6, 10).every((cell) => cell !== '' && Number.isFinite(Number(cell)))), 'CSV carries paired quaternion values');
  $('irDemoImu').checked = false; $('irDemoImu').dispatchEvent(new Event('change'));
  assert(exportRows().every((row) => row.q === null), 'turning off the IMU immediately invalidates old quaternion exports');
  await until(() => [...S.tracks.values()].every((track) => track.orientation === null), 'fresh optical frames report missing orientation when the IMU is off');
  assert(!irAxisFrame(S.tracks.get(0)).measured && irUnitDirections(irAxisFrame(null).R).every((direction) => Math.abs(C.norm(direction) - 1) < 1e-10), 'unmeasured axes are explicitly reference directions of unit length');
  rows = exportRows();
  assert(C.streamMessage('csv', rows[0].positionTime, rows, 'camera').trim().split('\n').every((line) => line.split(',').slice(6, 10).every((cell) => cell === '')), 'CSV leaves unavailable quaternion fields empty');
  $('irDemoImu').checked = true; $('irDemoImu').dispatchEvent(new Event('change'));
  await until(() => [...S.tracks.values()].every((track) => !!track.orientation), 'simulated IMU rotation resumes through ordinary timestamp pairing');
  await until(() => S.cams.every((camera) => camera.irTrace && [...camera.irTrace.tracks.values()].some((track) => track.centers.length > 2 && [...track.leds.values()].some((points) => points.length > 2))), 'camera views retain both sphere-centre and resolved-LED trails');
  for (const camera of S.cams) for (const candidate of camera.irFrame.tracks) {
    const track = S.tracks.get(candidate.id), center = irViewCenter(camera, candidate, camera.irFrame.time);
    if (!center.inRig) continue;
    const expected = C.project(camera.cam, C.mulv(C.tr3(camera.T.R), C.sub(track.pose.t, camera.T.t)));
    assert(Math.hypot(...center.center.map((value, i) => value - expected[i])) < 1e-9 && irUnitDirections(irAxisFrame(track).R).every((direction) => Math.abs(C.norm(direction) - 1) < 1e-10), 'sphere outline and unit triad share the refined physical centre');
  }
  const snapshot = () => JSON.stringify([...S.tracks].map(([id, track]) => [id, track.time, track.pose.t, track.pose.R]));
  const beforeDisplay = snapshot();
  $('mirrorBtn').click(); $('flipBtn').click(); S.cams.forEach(drawIRView);
  assert(snapshot() === beforeDisplay, 'mirror and flip only transform the displayed axes and trails');
  $('mirrorBtn').click(); $('flipBtn').click();
  S.demo.occlusions.set(S.cams[0].demo, new Set([0]));
  await until(() => !S.cams[0].irFrame.tracks.some((track) => track.id === 0) && performance.now() / 1000 - S.tracks.get(0).time < .2 && S.tracks.get(0).cams.some((camera) => camera !== 1), 'other cameras maintain controller identity while camera 1 cannot see it');
  await sleep(600);
  assert([0, 1, 2].every((id) => performance.now() / 1000 - S.tracks.get(id).time < .3), 'camera 1 occlusion leaves every controller active');
  S.demo.occlusions.clear();
  await until(() => S.cams[0].irFrame.tracks.some((track) => track.id === 0), 'camera 1 rejoins the same controller identity');
  for (const camera of S.cams) S.demo.occlusions.set(camera.demo, new Set([0]));
  await sleep(650);
  assert(performance.now() / 1000 - S.tracks.get(0).time > .35 && [1, 2].every((id) => performance.now() / 1000 - S.tracks.get(id).time < .3), 'an independently lost controller does not stop the remaining tracks');
  S.demo.occlusions.clear();
  await until(() => performance.now() / 1000 - S.tracks.get(0).time < .2, 'a briefly lost controller recovers without relabelling either hand');
  assert([0, 1, 2].every((id) => S.hist.get(id).length > 1), 'all three sphere positions enter ordinary tracking history');
  stop(true); document.querySelector('button[data-marker="april"]').click();
  await until(() => S.settings.marker === 'april', 'AprilTag mode is restored');
  assert($('irSettings').hidden && S.settings.family === april.family && S.settings.tagSize === april.tagSize && JSON.stringify(S.tags) === april.tags && JSON.stringify(S.bodies) === april.bodies, 'switching marker source preserves AprilTag setup and rigid objects');
  document.querySelector('button[data-marker="ir"]').click(); $('irDemo').click();
  await until(() => S.demo?.ir && S.cams.length === 3 && S.tracks.size === 3, 'the IR demo restarts after toggling sources');
  setMode('calib'); $('irCalTarget').value = 'board'; $('irCalTarget').dispatchEvent(new Event('change'));
  await until(() => S.cams.every((camera) => camera.lastBoard?.ids.length > 8), 'the IR demo also renders a detectable calibration board in each camera');
  $('irCalTarget').value = 'spheres'; $('irCalTarget').dispatchEvent(new Event('change'));
  $('irCalStart').click();
  const sweepAt = performance.now();
  await until(() => performance.now() - sweepAt >= 12000 && S.cams.slice(1).every((camera) => (S.irCalibration.pairs.get(camera.key) || []).length >= 80), 'a broad moving sphere supplies paired calibration pixels', 25000);
  const calibrationPairs = S.cams.slice(1).map((camera) => (S.irCalibration.pairs.get(camera.key) || []).length);
  $('irCalSolve').click();
  assert(S.rig?.source === 'ir-spheres' && !S.irCalibration.collecting, 'sphere-only calibration solves from rendered camera pixels: ' + $('irCalStatus').textContent);
  const calibrationError = Math.max(...S.rig.poses.map((pose, i) => C.norm(C.sub(pose.t, DEMO.cams[i].t))));
  assert(calibrationError < .15, 'the paired-pixel sweep recovers a plausible metric camera rig');
  setMode('track');
  // Let the capture streams replace their last board frame before deliberately acquiring identities.
  await until(() => S.cams.every((camera) => camera.last?.spheres?.length === 3), 'sphere pixels replace the calibration board');
  $('irAcquire').click();
  await until(() => S.tracks.size === 3, 'sphere acquisition resumes after viewing the calibration board');
  document.querySelector('[data-show3d="robot"]').click();
  let samples = 0, stereoSamples = 0, ledFits = 0, orientationSamples = 0, maxStereoError = 0, maxMonoError = 0, maxRotationError = 0, robotCalibrated = false;
  const robotHomes = new Map(), robotTravel = new Map();
  const liveAt = performance.now();
  while (performance.now() - liveAt < 22000) {
    assert(!S.cams[0].irBlocked, `IR identities stay acquired through the demo cycle (${((performance.now() - liveAt) / 1000).toFixed(1)} s)`);
    assert(S.tracks.size === 3, 'all three IR identities remain present');
    for (const id of [0, 1, 2]) {
      const track = S.tracks.get(id), age = performance.now() / 1000 - track.time;
      assert(age < .35 && S.hist.get(id).length > 0, `sphere ${id} stays fresh and present in history (${age.toFixed(3)} s old)`);
      assert(track.pose.t.every(Number.isFinite) && IRPoseCore.rotation(track.pose.R), 'live position and rotation matrices remain finite and valid');
      // Compare with the scene when this measurement was captured, including the stream delay.
      const truth = demoTags(track.time - S.demo.startedAt - DEMO_LAG).find((sphere) => sphere.id === id);
      const error = C.norm(C.sub(track.pose.t, truth.t));
      if (track.orientation) {
        orientationSamples++;
        maxRotationError = Math.max(maxRotationError, C.norm(C.so3Log(C.mul3(track.pose.R, C.tr3(truth.R)))));
        assert(track.orientation.source === 'simulated-imu' && track.orientation.simulated, 'demo rotations remain explicitly sourced from the simulated IMU');
      }
      if (['led-sphere', 'layout', 'rigid-led'].includes(track.method)) ledFits++;
      if (track.views > 1) { stereoSamples++; maxStereoError = Math.max(maxStereoError, error); }
      else maxMonoError = Math.max(maxMonoError, error);
      assert(error < (track.views > 1 ? .12 : .6), `sphere ${id} position stays near its captured scene (${track.views} views, ${(error * 1000).toFixed(1)} mm)`);
      samples++;
    }
    if (RB.cal) {
      robotCalibrated = true;
      assert(RB.cal.roles.body === 2 && RB.cal.roles.arms.length === 2 && [0, 1].every((id) => RB.cal.roles.arms.some((arm) => arm.key === id)), 'IR demo automatically calibrates its body and two controller roles');
      const scene = RB.scene;
      assert(scene && !scene.preview && scene.chest.t.every(Number.isFinite) && scene.chest.R.every(Number.isFinite), 'IR tracks drive a finite live robot pose');
      for (const arm of scene.arms) {
        assert(arm.q.length === 7 && arm.q.every(Number.isFinite), 'both controller-driven robot arms have finite joint poses');
        const wrist = C.compose(scene.chest, RCORE.fk(scene.m, arm.side, arm.q)).t;
        if (!robotHomes.has(arm.side)) robotHomes.set(arm.side, wrist.slice());
        robotTravel.set(arm.side, Math.max(robotTravel.get(arm.side) || 0, C.norm(C.sub(wrist, robotHomes.get(arm.side)))));
      }
    }
    await sleep(200);
  }
  assert(stereoSamples > 0, 'the moving demo retains calibrated multicamera observations');
  assert(ledFits > 0 && orientationSamples > 0 && maxRotationError < .15, 'individual LED centre refinement and timestamped IMU rotations remain active through the moving demo');
  assert(robotCalibrated && robotTravel.size === 2 && [...robotTravel.values()].every((travel) => travel > .025), 'both IR controllers move their calibrated robot hand through the demo cycle');
  assert(document.documentElement.scrollWidth <= innerWidth + 1, 'IR controls fit the viewport');
  $('irShapes').click(); await sleep(100);
  assert(S.settings.show3d === 'tags' && $('legend3d').textContent.includes(TASK_DATA.marker_tracking.axes_measured), 'sphere view shows the measured unit-axis legend');
  window.scrollTo(0, 0);
  navigator.mediaDevices.getUserMedia = realCamera;
  return { passed: true, renderedFrames, maxCenterError: +maxCenterError.toFixed(2), continuousSeconds: +((performance.now() - liveAt) / 1000).toFixed(1), samples, stereoSamples, ledFits, orientationSamples, maxRotationErrorDegrees: +(maxRotationError * 180 / Math.PI).toFixed(2), maxStereoErrorMm: +(maxStereoError * 1000).toFixed(1), maxMonoErrorMm: +(maxMonoError * 1000).toFixed(1), calibrationPairs, calibrationPositionErrorMm: +(calibrationError * 1000).toFixed(1), robotCalibrated, robotHandTravelMm: [...robotTravel].map(([side, travel]) => ({ side, travel: +(travel * 1000).toFixed(1) })), liveIRTracks: S.tracks.size, cameras: S.cams.length, calibrationBoard: true, pairedOrientation: true, aprilSetupPreserved: true };
})()
