// Filter health is a capture-time recording field, independent of the plotted pose frame.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core');
  const io = fs.readFileSync(path.join(__dirname, '../../tag-tracker/app-io.js'), 'utf8');
  const helper = io.slice(io.indexOf('function poseExportRow('), io.indexOf('function streamTick('));
  const R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const health = { frame: 'camera-1', status: 'settling', covarianceValid: true, positionStdM: [.004, .005, .008], rotationStdRad: [.02, .03, .04], accepted: 12, rejected: 1, restarts: 0, convergence: { settled: false }, channels: { position: { last: { time: 1, nis: 4.2, dof: 3, nisPerDof: 1.4 } } } };
  const pose = { time: 1, t: [.1, .2, .3], R, filterHealth: health };
  const orientation = { source: 'capture-imu:test', epoch: 1, orientationTime: 1, sampleTimes: [1], sync: 'device-clock-fit' };
  let current = orientation;
  const context = { C, S: { settings: { marker: 'april' }, tracks: new Map() }, nameOf: () => 'Controller', performance: { timeOrigin: 1700000000000 }, irPoseAt: () => current };
  vm.createContext(context); vm.runInContext(helper, context);
  const april = context.poseExportRow(0, pose);
  context.S.settings.marker = 'ir';
  const ir = context.poseExportRow(0, { ...pose, orientation });
  const json = JSON.parse(C.streamMessage('json', 1700000001, [april, ir], 'plot'));
  const recorded = JSON.parse(C.recordingJson({ start: 1700000000, samples: [{ t: 1700000001, frame: 'plot', rows: [ir] }] }, []));
  check(json.tracks.every(row => row.filterHealth?.channels.position.last.nisPerDof === 1.4) && recorded.samples[0].tracks[0].filterHealth?.frame === 'camera-1', 'filter health and real pre-update innovation diagnostics survive AprilTag/IR JSON streams and recordings in their stated covariance frame');
  context.S.tracks.set(0, { time: 2, filterHealth: { ...health, accepted: 90 } });
  const historical = context.poseExportRow(0, pose), missing = context.poseExportRow(0, { ...pose, filterHealth: undefined });
  check(historical.filterHealth.accepted === 12 && missing.filterHealth === undefined, 'historical poses retain their own filter health and never borrow later convergence or update counts');
  context.S.tracks.set(0, { time: 1, filterHealth: health });
  check(context.poseExportRow(0, { ...pose, filterHealth: undefined }).filterHealth.accepted === 12, 'a matching current pose may use its exact capture-time health snapshot');
  current = null;
  const stale = context.poseExportRow(0, { ...pose, orientation });
  check(stale.q === null && stale.filterHealth.rejected === 1, 'stale IMU orientation remains unavailable while its recorded filter health is preserved');
  const csv = C.streamMessage('csv', 1700000001, [ir]).trim().split(',');
  check(csv.length === 10 && C.STREAM_CSV_HEADER.split(',').length === 10, 'filter diagnostics do not change the existing ten-column pose CSV contract');
};
if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
