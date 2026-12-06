// Diagnostics display/export contracts, without a DOM or a camera.
const fs = require('fs'), path = require('path'), vm = require('vm');
module.exports = function ({ check }) {
  const context = { TASK_DATA: { filter_health: { channels: {} } }, S: { settings: { marker: 'ir' } }, performance: { now: () => 10000, timeOrigin: 1700000000000 } };
  vm.createContext(context); vm.runInContext(fs.readFileSync(path.join(__dirname, '../../tag-tracker/app-filter-health.js'), 'utf8'), context);
  const trace = [
    { time: 1.25, channel: 'position', accepted: false, nis: 900, dof: 3, nisPerDof: 300, gate: 40, innovationNorm: .04, positionInnovationM: .04, rotationInnovationRad: null, correctionEnergy: null, positionStdM: .002, rotationStdRad: .03, reason: 'sensor, "outlier"' },
    { time: 1.3, channel: 'corners', accepted: true, nis: null, dof: null, nisPerDof: null, correctionEnergy: 2.5, positionStdM: .0015, rotationStdRad: .02 },
  ];
  const csv = context.filterHealthCSV({ trace }), lines = csv.trim().split('\n');
  check(lines.length === 3 && lines[0].startsWith('time_s,channel,accepted,nis,dof,nis_per_dof') && lines[1].includes('"position",false,900,3,300,40') && lines[1].endsWith('"sensor, ""outlier""",1700000000'), 'filter metrics CSV exports rejected pre-update evidence, a joinable Unix clock origin and correctly quoted comma/quote fields');
  check(lines[2].includes('"corners",true,,,,,,,') && !csv.includes('null') && !csv.includes('undefined') && !csv.includes('NaN') && lines[2].includes(',2.5,0.0015,0.02,'), 'corner correction energy remains distinct from absent NIS and unavailable metrics export as blank cells');
  check(context.filterHealthVector(null, 1000, 'mm') === '—' && context.filterHealthVector([.001, .002, .003], 1000, 'mm') === 'x 1.0 · y 2.0 · z 3.0 mm' && context.filterHealthResidual({ positionInnovationM: .002, rotationInnovationRad: Math.PI / 180 }, 'pose') === '2.0 mm · 1.0°', 'diagnostic vectors and mixed pose innovations preserve their physical units without inventing unavailable values');
  const diagnostic = { imuAge: .02, orientationObserved: true, channels: { markerOrientation: { accepted: 10, last: { time: 9.5, accepted: true } } } };
  check(context.filterHealthSource(diagnostic, { fusion: { opticalOrientationObserved: false, simulated: true } }).startsWith('imu_position') && context.filterHealthSource(diagnostic, { fusion: { opticalOrientationObserved: true } }).startsWith('imu_optical'), 'a historical optical orientation correction cannot label a currently unobservable shape as fully optically corrected');
  check(context.filterHealthSource({ ...diagnostic, imuAge: .2 }, { fusion: { opticalOrientationObserved: true } }).startsWith('optical_only'), 'diagnostics stop claiming a fresh IMU source after the source freshness interval');
};
if (require.main === module) { let failures = 0; module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } }); process.exitCode = failures ? 1 : 0; }
