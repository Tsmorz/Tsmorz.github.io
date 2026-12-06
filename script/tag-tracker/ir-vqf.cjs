// Existing nrf-controller VQF wire bytes -> explicit IR neutral -> timestamped pose/gyro.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core'), Pose = require('../../tag-tracker/ir-pose-core'), Capture = require('../../tag-tracker/capture-core');
  const root = path.resolve(__dirname, '../..'), I = [1, 0, 0, 0, 1, 0, 0, 0, 1], near = (a, b, tolerance = 1e-8) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) < tolerance);
  function fixture() {
    let now = 1000;
    const elements = new Map(), element = id => { if (!elements.has(id)) elements.set(id, { open: false, textContent: '' }); return elements.get(id); };
    const S = { settings: { marker: 'ir', frame: 'camera' }, tab: 'track', mode: 'track', demo: null, boards: [] };
    const context = { C, IRPoseCore: Pose, CaptureOrientation: Capture, Map, S, RB: { scene: null, prev: new Map() }, TB: { drive: new Map() }, TASK_DATA: { link: { capture_neutral_help: 'help', capture_still: 'still', capture_on: 'on' } },
      $: element, performance: { now: () => now }, document: { hidden: false, hasFocus: () => true, addEventListener() {} }, window: { addEventListener() {} }, V: {}, gameView: () => false, paintControllerPanel() {}, boardLineUp() {}, boardFuse() {} };
    const boards = fs.readFileSync(path.join(root, 'tag-tracker/app-boards.js'), 'utf8'), batch = boards.slice(boards.indexOf('function onBatch('), boards.indexOf('function imuAt('));
    vm.createContext(context); vm.runInContext(batch + fs.readFileSync(path.join(root, 'tag-tracker/app-capture.js'), 'utf8'), context);
    const board = (id = 'ABCD', track = 0) => { const b = { id, track, use: true, transport: 'serial', state: 'live', info: { gyroDpsPerLsb: 1, imuRateHz: 200 }, clock: new C.BoardClock(), buf: [], lastSeq: null, lost: 0, n: 0 }; S.boards.push(b); return b; };
    const feed = (b, seq, time, options = {}) => {
      now = options.arrival === undefined ? time * 1000 : options.arrival * 1000;
      const packet = C.encodeImuBatch(seq, options.bias || [1, -2, 3], [{ tUs: options.tUs ?? Math.round(time * 1e6), q: options.q || [1, 0, 0, 0], gyro: options.gyro || [11, 18, 33], accel: [0, 0, 1000], rest: false }]);
      context.onBatch(b, packet, now / 1000); return packet;
    };
    return { context, S, board, feed, setNow: value => { now = value; } };
  }
  {
    const f = fixture(), b = f.board(); f.feed(b, 1, 1);
    check(f.context.irPoseAt(0, 1) === null && f.context.irVQFBoardStatus(b).state === 'neutral', 'IR VQF data remains unaligned until the user explicitly sets neutral');
    check(f.context.zeroIRVQFOrientation(b) && near(f.context.irPoseAt(0, 1).R, C.tr3(C.CAM_TO_VIEW)), 'IR VQF board can establish an explicit controller neutral without a robot scene');
    const sample = f.context.irPoseAt(0, 1), expected = C.mulv(C.mul3(C.tr3(C.CAM_TO_VIEW), Capture.SENSOR_TO_ROBOT), [10, 20, 30].map(value => value * Math.PI / 180));
    check(sample.source === 'vqf-imu:ABCD' && sample.sync === 'device-clock-fit' && sample.rate.source === 'vqf-bias-corrected-gyro' && near(sample.rate.w, expected) && sample.rate.time === 1, 'IR actual VQF wire batches retain source/time and subtract transmitted gyro bias exactly once before camera-axis mapping');
    check(near(sample.rate.bodyW, C.mulv(Capture.SENSOR_TO_ROBOT, [10, 20, 30].map(value => value * Math.PI / 180))), 'IR VQF gyro also retains controller-frame angular rate independent of VQF world heading');
    f.feed(b, 2, 1.01, { q: C.quatOf(C.rodrigues([.01, 0, 0])) });
    const paired = f.context.irPoseAt(0, 1.005);
    check(paired?.interpolated && paired.sampleTimes.join(',') === '1,1.01' && paired.rate.sampleTimes.join(',') === '1,1.01' && paired.rate.sigma >= .03, 'IR VQF orientation and direct gyro interpolate at optical capture time while preserving real sensor observations and conservative noise');
    const count = b.irVQFBuffer.samples.length, epoch = paired.epoch;
    f.feed(b, 2, 1.01);
    check(b.irVQFBuffer.samples.length === count && f.context.irPoseAt(0, 1.01).epoch === epoch, 'IR duplicate VQF packet samples cannot create additional sensor evidence');
    f.setNow(1150);
    check(f.context.irPoseAt(0, 1.01) === null && f.context.irVQFBoardStatus(b).state === 'stale', 'IR VQF delivery older than 100ms cannot export a fresh quaternion');
    f.feed(b, 62, 1.31);
    check(f.context.irPoseAt(0, 1.31)?.epoch === epoch && b.lost === 59 && f.context.irPoseAt(0, 1.16) === null, 'IR a forward VQF transport gap preserves onboard orientation calibration but never interpolates across the missing interval');
    b.clock = new C.BoardClock(); b.buf = []; b.lastSeq = null; f.feed(b, 63, 1.32);
    check(f.context.irPoseAt(0, 1.32) === null && f.context.irVQFBoardStatus(b).state === 'recenter' && f.context.zeroIRVQFOrientation(b) && f.context.irPoseAt(0, 1.32).epoch !== epoch, 'IR a replacement device clock requires explicit neutral and starts a new source epoch');
    const currentEpoch = b.irVQFEpoch; f.feed(b, 1, 1.33, { tUs: 1000 });
    check(b.irVQFEpoch > currentEpoch && f.context.irPoseAt(0, 1.33) === null, 'IR a board sequence/clock restart cannot reuse the previous VQF reference');
  }
  {
    const f = fixture(), b = f.board('BODY', 2), q0 = C.quatOf(C.rodrigues([.2, -.3, .4]));
    const basis = C.rodrigues([.2, -.1, .35]); f.context.RB.scene = { chest: { R: basis }, arms: [] };
    f.feed(b, 10, 2, { q: q0 }); check(f.context.zeroIRVQFOrientation(b, 2), 'IR VQF body marker supports its own explicit IMU assignment');
    const neutral = { ...b.irVQFNeutral }, q1 = C.quatOf(C.mul3(C.rotOfQuat(q0), C.rodrigues([.02, -.01, .03])));
    f.feed(b, 11, 2.01, { q: q1 }); const output = f.context.irPoseAt(2, 2.01), measured = b.irVQFLastSample;
    const A = C.mul3(C.tr3(C.CAM_TO_VIEW), C.mul3(neutral.basis, C.tr3(C.rotOfQuat(neutral.q)))), expected = C.mulv(C.mul3(A, C.rotOfQuat(measured.q)), measured.w);
    check(output && near(output.R, Pose.captureRotation({ ready: true, q: measured.q, epoch: measured.epoch }, neutral)) && near(output.rate.w, expected), 'IR VQF arbitrary sensor heading and body reference use the same proper neutral transform for quaternion and camera-frame gyro');
    const dt = 1e-6, nextQ = C.quatOf(C.mul3(C.rotOfQuat(measured.q), C.rodrigues(measured.w.map(value => value * dt)))), nextR = Pose.captureRotation({ ready: true, q: nextQ, epoch: measured.epoch }, neutral);
    const differentiated = C.so3Log(C.mul3(nextR, C.tr3(output.R))).map(value => value / dt);
    check(near(differentiated, output.rate.w, 1e-7), 'IR VQF direct gyro mapping matches the finite-difference derivative of its calibrated rotation');
    f.S.settings.frame = 'other'; check(f.context.irPoseAt(2, 2.01) === null && f.context.irVQFBoardStatus(b).state === 'recenter', 'IR changing the tracking reference frame invalidates a previous VQF neutral');
    f.S.settings.frame = 'camera'; f.context.stopIRVQFOrientation(b); b.track = 0;
    check(f.context.irPoseAt(2, 2.01) === null && f.context.irPoseAt(0, 2.01) === null, 'IR reassigning a VQF board cannot move its former neutral to another object');
  }
  {
    const f = fixture(), first = f.board('FIRST'), second = f.board('SECOND'); f.feed(first, 1, 3); f.context.zeroIRVQFOrientation(first); f.feed(second, 1, 3);
    f.S.boards.reverse();
    check(f.context.irPoseAt(0, 3)?.source === 'vqf-imu:FIRST', 'IR an uncentered VQF peer cannot mask the explicitly centered source for the same object');
    f.context.zeroIRVQFOrientation(second);
    check(f.context.irPoseAt(0, 3)?.source === 'vqf-imu:SECOND' && first.irVQFNeutral === null, 'IR explicit recentering selects one VQF source without silently mixing board references');
    const capture = { id: 'RAW', transport: 'capture', state: 'live', hapticSide: '-1', captureControl: new Capture.Control(), motion: { ready: true, q: [1, 0, 0, 0], at: 3000, epoch: 1, t_us: 100, seq: 1 } }; f.S.boards.push(capture);
    f.context.zeroCaptureOrientation(capture);
    check(f.context.irPoseAt(0, 3)?.source === 'capture-imu:RAW' && second.irVQFNeutral === null, 'IR raw capture remains an explicit fallback and cannot apply a VQF orientation twice');
    f.context.zeroIRVQFOrientation(second);
    check(f.context.irPoseAt(0, 3)?.source === 'vqf-imu:SECOND' && !capture.captureControl.neutral, 'IR selecting a VQF neutral clears a conflicting raw capture neutral');
    f.context.clearCaptureOrientations();
    check(f.context.irPoseAt(0, 3) === null && !second.irVQFNeutral, 'IR clearing orientation references clears both VQF and raw-capture sources');
  }
  {
    const f = fixture(), b = f.board('WRAP');
    f.feed(b, 0xffffffff, 4, { tUs: 0xffffff00 }); f.context.zeroIRVQFOrientation(b);
    const epoch = b.irVQFEpoch; f.feed(b, 0, 4.005, { tUs: 4744 });
    check(b.irVQFEpoch === epoch && f.context.irPoseAt(0, 4.005), 'IR 32-bit sensor-clock and sequence wraps retain the same continuous VQF source');
    const before = b.buf.length; f.context.onBatch(b, C.encodeImuBatch(1, [0, 0, 0], []), 4.01);
    check(b.buf.length === before, 'IR an empty VQF wire batch is ignored without dereferencing a missing sample');
    f.feed(b, 1, 4.01, { tUs: 9744, gyro: [32767, 0, 0] });
    check(!b.irVQFNeutral && f.context.irPoseAt(0, 4.01) === null, 'IR saturated VQF gyro samples cannot silently supply a usable optical-fusion orientation');
  }
};
if (require.main === module) { let failures = 0; module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } }); process.exitCode = failures ? 1 : 0; }
