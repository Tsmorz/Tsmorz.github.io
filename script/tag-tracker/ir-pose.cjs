// Real timestamped rotation pairing and fused row exports, without camera/USB hardware.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core'), Pose = require('../../tag-tracker/ir-pose-core'), Capture = require('../../tag-tracker/capture-core');
  const root = path.resolve(__dirname, '../..'), I = [1, 0, 0, 0, 1, 0, 0, 0, 1], near = (a, b, tolerance = 1e-10) => a.every((v, i) => Math.abs(v - b[i]) < tolerance);
  const sample = (time, angle, extra) => ({ time, receivedAt: time, R: C.rodrigues([0, 0, angle]), source: 'capture-imu:test', epoch: 1, ready: true, centered: true, sync: 'device-clock-fit', ...extra });
  for (const turn of [[.2, 0, 0], [0, -.3, 0], [0, 0, .4], [.2, -.3, .4]]) {
    const control = new Capture.Control(), neutral = { ready: true, q: C.quatOf(C.rodrigues([.1, .2, -.1])), at: 1000, epoch: 7 }, basis = C.rodrigues([.2, -.1, .4]), R = C.rodrigues([-.1, .3, .5]);
    control.zero(neutral, R, -1, 'camera', 1000, basis);
    const moving = { ...neutral, q: C.quatOf(C.mul3(C.rotOfQuat(neutral.q), C.rodrigues(turn))), at: 1010 };
    const camera = Pose.captureRotation(moving, control.neutral), actual = control.rotation(moving, -1, 'camera', 1010, true);
    check(camera && near(C.mul3(C.CAM_TO_VIEW, camera), actual), `IR capture rotation uses the calibrated physical sensor axes in common camera coordinates for ${turn.join(',')}`);
    check(Pose.captureRotation({ ...moving, epoch: 8 }, control.neutral) === null, 'IR a restarted IMU cannot borrow its former camera-frame orientation reference');
  }
  {
    const b = new Pose.Buffer(); b.push(sample(5, .1)); b.push(sample(5.02, .3));
    const paired = b.at(5.01, 5.025);
    check(paired && near(paired.R, C.rodrigues([0, 0, .2])) && Math.abs(Math.hypot(...paired.q) - 1) < 1e-12 && paired.orientationTime === 5.01 && paired.sampleTimes.join(',') === '5,5.02' && paired.interpolated, 'IR optical capture timestamps interpolate a normalized IMU rotation between its actual bounding observations');
    const bounded = b.at(5.05, 5.06);
    check(bounded && bounded.orientationTime === 5.02 && bounded.sampleTimes.length === 1 && !bounded.interpolated && b.at(5.056, 5.06) === null, 'IR nearest-sample pairing reports its real timestamp and never exceeds the35ms bound or integrates unobserved rotation');
    check(b.at(5.01, 5.2) === null && b.at(5.01, 5.025, { epoch: 2, source: 'capture-imu:test' }) === null && b.at(5.01, 5.025, { epoch: 1, source: 'simulated-imu' }) === null, 'IR stale delivery, a different estimator epoch or a different source cannot produce a quaternion');
    b.push(sample(5.03, .4, { epoch: 2 }));
    check(b.at(5.02, 5.04) === null && b.samples.length === 1, 'IR a newly centered epoch clears former observations and cannot label an earlier optical frame with its new reference');
    b.push(sample(5.04, .5, { epoch: 2, centered: false }));
    check(b.at(5.04, 5.04) === null && !b.samples.length, 'IR uncentered IMU data invalidates prior orientation instead of keeping a fake neutral quaternion');
    check(!b.push(sample(5.05, .5, { R: [1, 0, 0, 0, 1, 0, 0, 0, -1] })) && !b.push(sample(5.05, .5, { ready: false })), 'IR pairing rejects reflected matrices and uncalibrated sensor data');
    b.push(sample(6, .6, { source: 'simulated-imu', simulated: true }));
    check(b.at(6, 6.01)?.simulated === true && b.at(6, 6.01).source === 'simulated-imu', 'IR simulated orientation uses the same timestamp pairing API and keeps explicit simulated provenance');
  }
  {
    let now = 1000;
    const control = new Capture.Control(), board = { id: 'ABCD', transport: 'capture', state: 'live', hapticSide: '-1', captureControl: control, motion: { ready: true, q: [1, 0, 0, 0], at: 1000, epoch: 7, t_us: 100000, seq: 1 } };
    const elements = new Map(), element = (id) => { if (!elements.has(id)) elements.set(id, { open: false, textContent: '' }); return elements.get(id); };
    const context = { C, IRPoseCore: Pose, CaptureOrientation: Capture, Map, S: { settings: { marker: 'ir', frame: 'camera' }, tab: 'track', mode: 'track', demo: null, boards: [board] }, RB: { scene: null, prev: new Map() }, TB: { drive: new Map() },
      TASK_DATA: { link: { capture_neutral_help: 'help', capture_still: 'still', capture_on: 'on' } }, $: element, performance: { now: () => now }, document: { hidden: false, hasFocus: () => true, addEventListener() {} }, window: { addEventListener() {} }, V: {}, gameView: () => false, paintControllerPanel() {} };
    vm.createContext(context); vm.runInContext(fs.readFileSync(path.join(root, 'tag-tracker/app-capture.js'), 'utf8'), context);
    check(context.irPoseAt(0, 1) === null, 'IR capture hardware without an explicit neutral never exports fabricated orientation');
    context.zeroCaptureOrientation(board);
    const first = context.irPoseAt(0, 1);
    check(first && near(first.R, C.tr3(C.CAM_TO_VIEW)) && first.source === 'capture-imu:ABCD' && first.sync === 'device-clock-fit' && !first.simulated, 'IR Tracking can center a real capture board without a robot scene and emit its calibrated camera-frame source');
    context.S.boards.unshift({ ...board, id: 'UNCENTERED', captureControl: new Capture.Control() });
    check(context.irPoseAt(0, 1)?.source === 'capture-imu:ABCD', 'IR an uncentered board with the same hand selection cannot mask the explicitly centered controller source');
    now = 1020; board.motion = { ...board.motion, q: C.quatOf(C.rodrigues([0, 0, .2])), at: now, t_us: 120000, seq: 2 }; context.rememberIRCapturePose(board, board.motion);
    const paired = context.irPoseAt(0, 1.01);
    check(paired && paired.interpolated && paired.sampleTimes.join(',') === '1,1.02' && paired.orientationTime === 1.01, 'IR hardware receipt/device-clock samples pair at the optical capture timestamp rather than at render time');
    now = 1150;
    check(context.irPoseAt(0, 1.02) === null, 'IR optical positions remain independent when the mapped capture IMU becomes stale');
    now = 1160; board.motion = { ...board.motion, at: now, epoch: 8, t_us: 1000, seq: 1 };
    check(context.irPoseAt(0, 1.16) === null, 'IR a capture clock/estimator restart requires a new neutral before any fused export');
    context.zeroCaptureOrientation(board);
    check(context.irPoseAt(0, 1.16)?.epoch !== first.epoch && context.irPoseAt(2, 1.16) === null, 'IR recentering creates a new calibration generation and a body sphere cannot borrow a wrist IMU');
    context.stopCaptureOrientation(board);
    check(context.irPoseAt(0, 1.16) === null, 'IR stopping capture orientation clears the paired stream immediately');
  }
  {
    const io = fs.readFileSync(path.join(root, 'tag-tracker/app-io.js'), 'utf8'), helper = io.slice(io.indexOf('function poseExportRow('), io.indexOf('function streamTick('));
    const R = C.rodrigues([.2, -.3, .4]), orientation = { R, q: C.quatOf(R), source: 'capture-imu:ABCD', epoch: '7:1', orientationTime: 1.01, sampleTimes: [1, 1.02], simulated: false, sync: 'device-clock-fit' }, pose = { time: 1.01, t: [.1, .2, .3], R: C.mul3(C.CAM_TO_VIEW, R), orientation, positionSource: 'bearing', positionViews: 1, positionDepthMeasured: false };
    let current = orientation;
    const context = { C, S: { settings: { marker: 'ir' }, tracks: new Map() }, performance: { timeOrigin: 1700000000000 }, nameOf: () => 'Controller', irPoseAt: () => current };
    vm.createContext(context); vm.runInContext(helper, context);
    const row = context.poseExportRow(0, pose), missing = context.poseExportRow(1, { ...pose, orientation: null });
    const json = JSON.parse(C.streamMessage('json', 1700000001.01, [row, missing], 'camera'));
    const recording = JSON.parse(C.recordingJson({ start: 1700000000, samples: [{ t: 1700000001.01, frame: 'camera', rows: [row, missing] }] }, []));
    check(Array.isArray(json.tracks[0].q) && json.tracks[1].q === null && near(row.q, C.quatOf(pose.R)) && row.positionTime === 1700000001.01 && row.orientationTime === 1700000001.01, 'IR mixed fused/position-only stream rows keep the plotted-frame real quaternion and independent Unix measurement timestamps');
    check(json.tracks[0].orientationSource === 'capture-imu:ABCD' && json.tracks[0].orientationEpoch === '7:1' && json.tracks[0].orientationSampleTimes.join(',') === '1700000001,1700000001.02' && recording.samples[0].tracks[0].timeSync === 'device-clock-fit' && recording.samples[0].tracks[1].orientationSource === null, 'IR JSON streaming and recordings retain actual orientation provenance, calibration epoch and bounding sample times');
    check(json.tracks[0].positionSource === 'bearing' && json.tracks[0].positionViews === 1 && json.tracks[0].positionDepthMeasured === false && recording.samples[0].tracks[0].positionDepthMeasured === false, 'IR bearing-only JSON and recording rows identify the actual view count without claiming a fresh depth measurement');
    context.S.tracks.set(0, { time: pose.time, method: 'bearing', views: 1, depthMeasured: true });
    const withoutQuality = { ...pose, positionSource: undefined, positionViews: undefined, positionDepthMeasured: undefined };
    check(context.poseExportRow(0, withoutQuality).positionDepthMeasured === false, 'IR matching-track export fallback distinguishes an inherited metric seed from a current bearing-only observation');
    context.S.tracks.set(0, { time: 2, method: 'led-sphere', views: 3, depthMeasured: true });
    const historical = context.poseExportRow(0, pose), unknown = context.poseExportRow(0, { ...pose, positionSource: undefined, positionViews: undefined, positionDepthMeasured: undefined });
    check(historical.positionSource === 'bearing' && historical.positionViews === 1 && historical.positionDepthMeasured === false && unknown.positionSource === null && unknown.positionViews === null && unknown.positionDepthMeasured === null, 'IR historical stream samples retain their captured position quality and cannot borrow a future track method or range status');
    const csv = C.streamMessage('csv', 1700000001.01, [row, missing]).trimEnd().split('\n').map((line) => line.split(','));
    check(csv.every((columns) => columns.length === 10) && csv[0].slice(6).every((cell) => cell !== '') && csv[1].slice(6).every((cell) => cell === ''), 'IR CSV preserves its ten-column contract while emitting real paired quaternions and empty missing orientations');
    current = null; const stale = context.poseExportRow(0, pose);
    current = { ...orientation, epoch: '8:1' }; const restarted = context.poseExportRow(0, pose);
    check(stale.q === null && stale.orientationTime === null && restarted.q === null, 'IR exports do not replay a once-paired quaternion after sensor staleness or an epoch/calibration change');
    context.S.settings.marker = 'april';
    check(Array.isArray(context.poseExportRow(0, { ...pose, orientation: null }).q), 'AprilTag measured optical orientation remains exportable without an IMU pairing');
  }
};
if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
