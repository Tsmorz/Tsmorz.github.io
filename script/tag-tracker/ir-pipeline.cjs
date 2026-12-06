// Exercise the actual page fusion and export functions with camera-shaped input.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core.js'), IR = require('../../tag-tracker/ir-core.js'), Tracking = require('../../tag-tracker/ir-tracking-core.js'), Pose = require('../../tag-tracker/ir-pose-core.js'), Led = require('../../tag-tracker/ir-led-core.js');
  const root = path.resolve(__dirname, '../..');
  const source = fs.readFileSync(path.join(root, 'tag-tracker/app-ir.js'), 'utf8');
  const cameras = fs.readFileSync(path.join(root, 'tag-tracker/app-cameras.js'), 'utf8');
  const velocitySource = cameras.slice(cameras.indexOf('function trackVelocity('), cameras.indexOf('function fuse('));
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], cam = C.guessIntrinsics(640, 480, 70);
  const clone = (p) => JSON.parse(JSON.stringify(p));
  const candidate = (x, id) => ({ center: [x, 240], radius: 8, points: [[x - 8, 240], [x, 232], [x + 8, 240], [x, 248]], size: 0.04, sigma: 0.2, t: [(x - cam.cx) / cam.fx, 0, 1], R: C.rodrigues([id || 0, 0.5, 0.3]) });
  const see = (camera, points) => points.map((point) => { const local = C.compose(C.inverse(camera.T), { R: I, t: point }).t, center = C.project(camera.cam, local); return { ...candidate(center[0]), center, t: local }; });
  function fixture(pose = 'raw') {
    let now = 1000, streams = 0, recordings = 0, overlays = 0, corrections = 0, learned = 0;
    const sequences = new Map();
    const primary = { n: 1, key: 'camera-one', cam, T: { R: I, t: [0, 0, 0] }, irAssigned: null, irBlocked: false };
    const S = { settings: C.clampSettings({ marker: 'ir', irShape: 'sphere', pose }), mode: 'track', demo: null, irCalTarget: 'board', cams: [primary], tracks: new Map(), filters: new Map(), fused: new Map(), vel: new Map(), seen: new Map(), hist: new C.History(), rawHist: new C.History() };
    const ui = { textContent: '' }, context = {
      C: { ...C, PoseFilter: function (options) { const filter = new C.PoseFilter(options); for (const method of ['update', 'updatePosition', 'updateCorners']) { const update = filter[method].bind(filter); filter[method] = (...args) => { corrections++; return update(...args); }; } return filter; } }, IRPoseCore: Pose, S, window: { IRCore: IR, IRTrackingCore: Tracking, IRLedCore: Led }, performance: { now: () => now }, Map,
      TASK_DATA: { marker_tracking: { names: ['Right controller', 'Left controller', 'Body'], uncertain: 'uncertain', partial: '{active}/{total} active', waiting: 'waiting', stereo: '{count} cameras', mono: 'approximate depth' } },
      $: () => ui, tickStats() {}, shown: (p) => C.toView(p),
      irLayoutFor: () => null, irPoseAt: () => null, learnIRLayout: () => learned++,
      streamTick: () => streams++, recTick: () => recordings++,
    };
    vm.createContext(context); vm.runInContext(velocitySource + source, context);
    context.drawIROverlay = () => overlays++;
    const frame = (time, spheres = [candidate(250, 0), candidate(390, 1)], camera = primary) => {
      const seq = (sequences.get(camera.key) || 0) + 1; sequences.set(camera.key, seq);
      now = time * 1000; context.onIRSpheres(camera, { time, seq, ms: 1, spheres });
    };
    return { context, S, primary, ui, frame, counts: () => ({ streams, recordings, overlays, corrections, learned }) };
  }

  {
    const f = fixture();
    f.frame(1, [candidate(100), candidate(250), candidate(390)]);
    f.frame(1.03, [candidate(319), candidate(323)]);
    check(!f.S.irTracks.acquired && f.S.tracks.size === 0, 'IR clutter and overlapping lights before first acquisition keep identities unassigned');
    f.frame(1.06);
    check(f.S.irTracks.acquired && !f.primary.irBlocked && f.S.tracks.size === 2 && f.primary.irAssigned.length === 2, 'IR clean separated controllers can acquire after initial clutter without pressing reacquire');
  }
  {
    const f = fixture(); f.frame(1);
    check(f.S.tracks.size === 2 && f.S.hist.ids().length === 2 && f.counts().streams === 1 && f.counts().recordings === 1, 'IR page fusion sends actual acquired controller positions to history and exports');
    check([...f.S.tracks.values()].every((t) => t.positionOnly && t.approximate && t.views === 1 && t.pose.R.join(',') === IR.NEUTRAL.join(',') && t.raw.R.join(',') === IR.NEUTRAL.join(',')), 'IR page poses carry explicit position-only status and ignore injected optical rotation');
    check([...f.S.tracks.values()].every((t) => t.cov[3][3] === 1 && t.cov[4][4] === 1 && t.cov[5][5] === 1) && f.ui.textContent === 'approximate depth', 'IR monocular tracking retains orientation uncertainty and labels approximate depth');
    const before = [...f.S.tracks].map(([id, t]) => [id, t.time, clone(t.pose)]);
    f.frame(1.03, [candidate(319), candidate(323)]);
    check(f.primary.irBlocked && f.ui.textContent === 'uncertain' && JSON.stringify([...f.S.tracks].map(([id, t]) => [id, t.time, t.pose])) === JSON.stringify(before), 'IR ambiguous overlapping controller identities hold their last actual poses');
    f.frame(1.06);
    check(!f.primary.irBlocked && [...f.S.tracks.values()].every((t) => t.time === 1.06), 'IR separated controllers recover their predicted identities after a short ambiguous observation');
  }
  {
    const f = fixture(); f.frame(1);
    f.frame(1.3, []); f.frame(1.32);
    check(!f.primary.irBlocked && [...f.S.tracks.values()].every((t) => t.time === 1.32), 'IR a brief complete occlusion beyond250ms recovers bounded camera-independent identities');
  }
  {
    const f = fixture(); f.frame(1); f.frame(1.1, [candidate(252)]); f.frame(1.24, [candidate(254)]);
    check(!f.primary.irBlocked && f.S.tracks.get(0).time === 1.24 && f.S.tracks.get(1).time === 1, 'IR one briefly occluded controller preserves its identity while the other keeps moving');
    for (let i = 1; i <= 8; i++) f.frame(1.24 + .15 * i, [candidate(254)]);
    check(!f.primary.irBlocked && f.S.tracks.get(0).time > 2.4 && f.S.tracks.get(1).time === 1 && f.ui.textContent === '1/2 active', 'IR loss of one controller beyond250ms does not freeze its continuously observed peer');
    f.frame(2.5, [candidate(254), candidate(390)]);
    check([...f.S.tracks.values()].every((track) => track.time === 2.5), 'IR a controller absent for1.5seconds can recover its bounded identity without resetting the other hand');
    f.frame(4.6, [candidate(254), candidate(390)]);
    check([...f.S.tracks.values()].every((track) => track.time === 2.5), 'IR identities absent beyond the bounded recovery interval cannot silently relabel returning controllers');
    f.context.resetIRAcquisition(); f.frame(4.63);
    check([...f.S.tracks.values()].every((track) => track.time === 4.63), 'IR explicit reacquisition restores safely expired identities in the declared start order');
  }
  {
    const f = fixture(); f.frame(1); f.frame(1.03, [candidate(252), candidate(392)]);
    f.frame(1.02, [candidate(254), candidate(394)]);
    check([...f.S.tracks.values()].every((t) => t.time === 1.03) && f.S.hist.get(0).length === 2, 'IR an older result cannot overwrite a newer pose or append old history');
  }
  {
    const f = fixture(), secondary = { n: 2, key: 'camera-two', cam, T: { R: I, t: [.2, 0, 0] } }, points = [[-.15, 0, 1], [.15, 0, 1]];
    f.S.cams.push(secondary); f.frame(1, see(f.primary, points));
    for (let i = 1; i <= 8; i++) f.frame(1 + i * .1, see(secondary, points), secondary);
    check([...f.S.tracks.values()].every((track) => track.time === 1.8 && track.cams[0] === 2) && f.S.hist.get(0).length === 9, 'IR a calibrated secondary camera carries both controller identities while camera1 has been absent for800ms');
    f.frame(1.9, see(f.primary, points));
    check([...f.S.tracks.values()].every((track) => track.time === 1.9 && track.cams[0] === 1), 'IR camera1 can rejoin without resetting identities maintained by another camera');
  }
  {
    const f = fixture(); f.S.settings.irControllers = 3;
    f.frame(1, [candidate(100), candidate(320), candidate(500)]);
    f.frame(1.03, [candidate(100), candidate(410), candidate(414)]);
    check(f.S.tracks.get(0).time === 1.03 && f.S.tracks.get(2).time === 1 && f.S.tracks.get(1).time === 1 && f.ui.textContent === 'uncertain', 'IR ambiguity holds only the two involved identities while the separate controller continues updating');
  }
  {
    const f = fixture('filtered'); f.frame(1); f.frame(1.03, [candidate(251), candidate(391)]);
    check(f.S.filters.size === 2 && [...f.S.tracks.values()].every((t) => t.positionOnly && t.pose.R.join(',') === IR.NEUTRAL.join(',')), 'IR filtered positions do not turn the Kalman filter neutral into an observed orientation');
  }
  {
    const f = fixture('filtered'), calibrated = { ...cam, guess: false };
    f.primary.cam = calibrated;
    const secondary = { n: 2, key: 'camera-two', cam: calibrated, T: { R: I, t: [0.2, 0, 0] }, irAssigned: null, irBlocked: false };
    f.S.cams.push(secondary);
    const points = [[-0.15, 0, 1], [0.15, 0, 1]], view = (camera) => points.map((point) => {
      const local = C.compose(C.inverse(camera.T), { R: I, t: point }).t, center = C.project(calibrated, local);
      const pixels = IR.layout(16, .04).filter((p) => p.reduce((sum, value, axis) => sum + value * (camera.T.t[axis] - point[axis] - value), 0) > 0).map((p) => C.project(calibrated, C.compose(C.inverse(camera.T), { R: I, t: C.add(point, p) }).t));
      return { ...candidate(center[0]), center, points: pixels, t: C.add(local, [0, 0, .35]) };
    });
    f.frame(1, view(f.primary)); const first = f.counts().corrections;
    check(first === 0 && !f.S.filters.size && !f.S.tracks.size && !f.S.hist.ids().length && f.S.irTracks.acquired && f.primary.irFrame.tracks.length === 2, 'IR calibrated multi-camera Filtered acquisition keeps identity rays but never seeds biased monocular envelope depth or history');
    f.frame(1.01, view(secondary), secondary);
    check(f.counts().corrections === 2 && f.S.tracks.size === 2 && [...f.S.tracks.values()].every((track, id) => track.time === 1.01 && track.views === 2 && C.norm(C.sub(track.pose.t, points[id])) < 1e-8 && C.norm(track.v) < 1e-10), 'IR the first complete stereo pair initializes both filtered controllers at physical depth with zero artificial depth-jump velocity');
    const paired = f.counts().corrections;
    f.frame(1.02, view(f.primary));
    check(f.counts().corrections === paired && [...f.S.tracks.values()].every((track) => track.time === 1.01) && f.S.hist.get(0).length === 1, 'IR a fresh primary frame cannot count its cached secondary evidence in a second filter correction');
    f.frame(1.03, view(secondary), secondary);
    check(f.counts().corrections === paired + 2 && [...f.S.tracks.values()].every((track) => track.time === 1.03 && C.norm(track.v) < 1e-10), 'IR a fresh camera pair resumes filtered corrections without inventing motion for stationary controllers');
    f.frame(1.04, view(f.primary));
    f.frame(1.05, view(secondary).slice(0, 1), secondary);
    check(f.counts().corrections === paired + 3 && f.S.tracks.get(0).time === 1.05 && f.S.tracks.get(1).time === 1.03, 'IR one controller missing from a camera cannot prevent fresh stereo evidence from updating its visible peer');
  }
  for (const source of ['charuco', 'ir-spheres']) {
    const f = fixture('filtered'), camera = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, rotation = C.rodrigues([.08, .4, .28]), centers = [[.04, .03, 1.2], [.32, .03, 1.2]], leds = IR.layout(16, .04);
    f.primary.cam = camera; f.S.rig = { source };
    const secondary = { n: 2, key: 'camera-two', cam: camera, T: { R: C.rodrigues([0, .2, 0]), t: [.4, .02, .05] } }; f.S.cams.push(secondary);
    const shells = (camera) => centers.map((point) => {
      const inv = C.inverse(camera.T), local = C.compose(inv, { R: I, t: point }).t;
      const points = leds.filter((p) => { const n = C.mulv(rotation, p); return n.reduce((sum, value, k) => sum + value * (camera.T.t[k] - point[k] - n[k]), 0) > 0; }).map((p) => C.project(camera.cam, C.compose(inv, { R: I, t: C.add(point, C.mulv(rotation, p)) }).t));
      return { ...candidate(0), center: C.project(camera.cam, local), radius: camera.cam.fx * .02 / local[2], points, t: local };
    });
    const primaryShells = shells(f.primary), secondaryShells = shells(secondary);
    const exactFit = IR.refineSphere([f.primary, secondary].map((camera, i) => ({ cam: camera.cam, T: camera.T, center: (i ? secondaryShells : primaryShells)[0].center, points: (i ? secondaryShells : primaryShells)[0].points, time: 1 })), { diameter: .04, prior: centers[0] });
    check(exactFit?.method === 'led-sphere' && exactFit.sigma < .004, 'IR covariance fixture resolves actual LED shell geometry more tightly than camera-rig model uncertainty');
    f.frame(1, primaryShells); f.frame(1.01, secondaryShells, secondary);
    const floor = source === 'ir-spheres' ? .014 : .008;
    check(f.S.tracks.size === 2 && [...f.S.tracks.values()].every((track) => track.method === 'led-sphere' && [0, 1, 2].every((axis) => track.cov[axis][axis] >= floor * floor - 1e-12)), `IR ${source} rig uncertainty remains at least${floor * 1000}mm even when exact LED fits report millimetre precision`);
    f.frame(1.02, primaryShells); f.frame(1.03, secondaryShells, secondary);
    check([...f.S.tracks.values()].every((track) => track.time === 1.03 && C.norm(track.v) < 1e-8) && f.S.hist.get(0).length === 2, `IR fresh ${source} rig observations continue after conservative filtered initialization without false velocity or dropout`);
  }
  for (const remaining of [0, 1]) {
    const f = fixture('filtered'), camera = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, initial = [[.04, .03, 1.2], [.32, .03, 1.2]], leds = IR.layout(16, .04), buffers = [new Pose.Buffer(), new Pose.Buffer()];
    f.primary.cam = camera; f.S.rig = { source: 'ir-spheres' };
    const secondary = { n: 2, key: 'camera-two', cam: camera, T: { R: C.rodrigues([0, .2, 0]), t: [.4, .02, .05] } }; f.S.cams.push(secondary);
    const active = f.S.cams[remaining], inv = C.inverse(active.T), localStart = initial.map((point) => C.compose(inv, { R: I, t: point }).t), zAxis = C.mulv(active.T.R, [0, 0, 1]);
    f.context.irPoseAt = (id, time) => buffers[id].at(time, time);
    const send = (time, view, centers, bias = false) => {
      const R = C.rodrigues([0, .1 * (time - 1), .2]);
      for (const buffer of buffers) buffer.push({ R, time, receivedAt: time, source: 'simulated-imu', epoch: 1, ready: true, centered: true, simulated: true });
      const reverse = C.inverse(view.T), spheres = centers.map((point) => {
        const local = C.compose(reverse, { R: I, t: point }).t, pixels = leds.filter((p) => { const n = C.mulv(R, p); return n.reduce((sum, value, k) => sum + value * (view.T.t[k] - point[k] - n[k]), 0) > 0; }).map((p) => C.project(view.cam, C.compose(reverse, { R: I, t: C.add(point, C.mulv(R, p)) }).t));
        return { ...candidate(0), center: C.project(view.cam, local), radius: view.cam.fx * .02 / local[2], points: pixels, t: bias ? local.map((v) => v * (local[2] + .35) / local[2]) : local };
      });
      f.frame(time, spheres, view);
    };
    send(1, f.primary, initial); send(1.01, secondary, initial);
    check(f.S.tracks.size === 2 && [...f.S.tracks.values()].every((track) => track.views >= 2), `IR bearing-loss fixture starts with measured stereo positions before camera${remaining + 1} becomes the sole view`);
    const filter = f.S.filters.get(0); let maxDepthError = 0, maxDepthSpeed = 0, allBearing = true;
    let moved = initial;
    for (let i = 0; i < 12; i++) {
      const lateral = .008 * Math.min(1, (i + 1) / 4), delta = C.mulv(active.T.R, [lateral, 0, 0]); moved = initial.map((point) => C.add(point, delta));
      send(1.1 + i * .033, active, moved, true);
      for (const [id, track] of f.S.tracks) {
        const local = C.compose(inv, { R: I, t: track.pose.t }).t;
        maxDepthError = Math.max(maxDepthError, Math.abs(local[2] - localStart[id][2]));
        maxDepthSpeed = Math.max(maxDepthSpeed, Math.abs(track.v.reduce((sum, value, k) => sum + value * zAxis[k], 0)));
        allBearing &&= track.method === 'bearing' && track.views === 1 && track.orientation?.source === 'simulated-imu';
      }
    }
    check(allBearing && maxDepthError < .012 && maxDepthSpeed < .08, `IR camera${remaining + 1} bearing updates ignore a350mm false envelope-depth change without a radial position or velocity spike`);
    check([...f.S.tracks].every(([id, track]) => { const local = C.compose(inv, { R: I, t: track.pose.t }).t, direction = C.sub(track.pose.t, active.T.t), ray = direction.map((v) => v / C.norm(direction)); return local[0] > localStart[id][0] + .003 && Math.abs(local[0] - localStart[id][0] - .008) < .006 && C.sigmaAlong(track.cov, ray) >= .05; }), `IR camera${remaining + 1} still measures lateral travel while retaining conservative unobserved range uncertainty`);
    check([0, 1].every((id) => f.S.hist.latest(id).orientation?.orientationTime === f.S.tracks.get(id).time && f.S.hist.latest(id).orientation.source === 'simulated-imu'), 'IR bearing-only optical frames preserve their fresh timestamp-paired IMU orientation metadata');
    for (let i = 0; i < 7; i++) send(1.5 + i * .01, i % 2 ? secondary : f.primary, moved);
    check(f.S.filters.get(0) === filter && [...f.S.tracks].every(([id, track]) => track.views >= 2 && track.method !== 'bearing' && track.time >= 1.54 && C.norm(C.sub(track.pose.t, moved[id])) < .015 && C.norm(track.v) < .12), `IR stereo recovery after camera${remaining + 1} bearing-only tracking keeps the continuous filter and physical controller position`);
  }
  for (const mode of ['raw', 'refined']) {
    const f = fixture(mode); f.frame(1); f.frame(1.03, [candidate(252), candidate(392)]);
    check([...f.S.tracks.values()].every((track) => Array.isArray(track.v) && track.v.every(Number.isFinite) && track.v[0] > 0 && Math.abs(track.v[0] - 2 / cam.fx / 0.03) < 1e-10), `IR ${mode} tracking exposes the actual camera-frame displacement velocity in its speed readout`);
  }
  {
    const f = fixture('refined'), camera = { ...cam, fx: 900, fy: 900, guess: false }, points = [[-.15, 0, 1], [.15, 0, 1]], rotations = [C.rodrigues([.1, -.2, .3]), C.rodrigues([-.2, .1, -.4])];
    f.primary.cam = camera;
    const layout = IR.validateLayout({ format: 'ir-led-layout/1', diameter: .04, points: IR.layout(14, .04) }).layout, buffers = rotations.map((R) => { const b = new Pose.Buffer(); b.push({ R, time: 1, receivedAt: 1, epoch: 1, source: 'simulated-imu', simulated: true, centered: true, ready: true }); return b; });
    let active = new Set([0, 1]);
    f.context.irLayoutFor = () => layout;
    f.context.irPoseAt = (id, time) => active.has(id) ? buffers[id].at(time, time) : null;
    const spheres = points.map((point, id) => {
      const center = C.project(camera, point), pixels = layout.points.filter((p) => { const n = C.mulv(rotations[id], p), world = C.add(point, n); return n.reduce((sum, v, k) => sum - v * world[k], 0) > 0; }).map((p) => C.project(camera, C.add(point, C.mulv(rotations[id], p))));
      return { ...candidate(center[0]), center, radius: 18, points: pixels, t: C.add(point, [0, 0, .02]) };
    });
    f.frame(1, spheres);
    check([...f.S.tracks.values()].every((track, id) => track.method === 'layout' && C.norm(C.sub(track.pose.t, points[id])) < 1e-5 && track.rms < 1e-4 && track.orientation?.simulated && !track.positionOnly) && f.counts().learned === 2, 'IR actual page pipeline fits individual calibrated LED pixels to the physical sphere centre and preserves paired IMU provenance');
    check([0, 1].every((id) => f.S.hist.latest(id).orientation?.source === 'simulated-imu' && f.S.hist.latest(id).orientation.orientationTime === 1 && C.norm(C.so3Log(C.mul3(f.S.tracks.get(id).pose.R, C.tr3(rotations[id])))) < 1e-8), 'IR fused camera-frame rotations and their optical-time pairing metadata reach ordinary history without fake optical orientation');
    active = new Set([0]); f.frame(1.03, spheres);
    check(!f.S.tracks.get(0).positionOnly && f.S.tracks.get(1).positionOnly && !f.S.hist.latest(1).orientation && f.S.tracks.get(1).pose.R.join(',') === IR.NEUTRAL.join(','), 'IR loss of one IMU leaves its optical position live and marks only that controller orientation unavailable');
  }
  {
    const f = fixture(); f.S.mode = 'calib'; f.frame(1);
    check(f.S.tracks.size === 0 && f.primary.irAssigned === null && !f.counts().streams, 'IR camera detections cannot steer controllers while the calibration board is active');
  }
  {
    const f = fixture();
    const secondary = { n: 2, key: 'unplaced', cam, T: null, irAssigned: null, irBlocked: false };
    f.S.cams.push(secondary); f.frame(1, [candidate(250), candidate(390)], secondary);
    check(f.S.tracks.size === 0 && f.primary.irAssigned === null && !f.primary.irBlocked, 'IR unplaced secondary cameras cannot invent rig positions or initialize hand identities');
  }

  const defaults = C.clampSettings({});
  check(defaults.marker === 'april' && defaults.irDiameter === 0.04 && defaults.irLeds === 14 && defaults.irControllers === 2, 'IR additions preserve AprilTag defaults and initialize the intended controller hardware');
  const invalid = C.clampSettings({ marker: 'infrared-ish', irDiameter: Infinity, irLeds: NaN, irThreshold: NaN, irControllers: 9 });
  check(invalid.marker === 'april' && invalid.irDiameter === 0.04 && invalid.irLeds === 14 && invalid.irThreshold === 220 && invalid.irControllers === 2, 'IR malformed saved preferences recover safe defaults');
  const low = C.clampSettings({ marker: 'ir', irShape: 'sphere', irDiameter: 0, irLeds: 1, irThreshold: 1, irControllers: '3' }), high = C.clampSettings({ irShape: 'sphere', irDiameter: 1, irLeds: 100, irThreshold: 1000 });
  check(low.marker === 'ir' && low.irDiameter === 0.03 && low.irLeds === 12 && low.irThreshold === 100 && low.irControllers === 3 && high.irDiameter === 0.05 && high.irLeds === 16 && high.irThreshold === 254, 'IR saved controls clamp diameter, LED count, exposure threshold and optional chest mode');

  // Run the actual UI row producers as well as the serializers: a neutral
  // internal rotation is required by robot maths but must never escape as data.
  const io = fs.readFileSync(path.join(root, 'tag-tracker/app-io.js'), 'utf8');
  const take = (start, end) => io.slice(io.indexOf(start), io.indexOf(end));
  const hist = new C.History(); hist.push(0, 1, { R: IR.NEUTRAL.slice(), t: [0.1, -0.2, 1.2] });
  const exports = [], REC = { on: true, t0: 0, saved: true, rec: { start: 1700000001, samples: [], poses: 0, tracks: new Set() } };
  const ctx = { C, S: { settings: { marker: 'ir', frame: 'camera' }, hist }, ST: { rate: 0, fmt: 'json' }, stLive: { last: 0 }, REC,
    REC_MAX_POSES: 600000, performance: { now: () => 1000, timeOrigin: 1700000000000 }, frameName: () => 'camera', keySort: (a, b) => a - b, nameOf: () => 'Right controller', send: (msg) => exports.push(msg) };
  vm.createContext(ctx); vm.runInContext(take('function poseExportRow(', 'function send(') + take('function recTick(', 'function recSummary('), ctx);
  ctx.streamTick(1); ctx.recTick(1);
  const json = JSON.parse(exports[0]), recJson = JSON.parse(C.recordingJson(REC.rec, []));
  check(json.tracks[0].q === null && recJson.samples[0].tracks[0].q === null && REC.rec.samples[0].rows[0].q === null, 'IR actual stream and recording paths export null orientation rather than a fabricated quaternion');
  const row = { track: 0, name: 'Right controller', p: [0.1, -0.2, 1.2], q: null };
  const csv = C.streamMessage('csv', 1700000001, [row], 'camera'), columns = csv.trimEnd().split(',');
  const recCsv = C.recordingCsv(REC.rec, []).trimEnd().split('\n'), recColumns = recCsv[1].split(',');
  check(columns.length === 10 && columns.slice(6).every((v) => v === '') && recColumns.length === 11 && recColumns.slice(6, 10).every((v) => v === ''), 'IR stream and recording CSV preserve the schema with four empty quaternion columns');
  ctx.S.settings.marker = 'april'; ctx.streamTick(1); ctx.recTick(1);
  check(Array.isArray(JSON.parse(exports[1]).tracks[0].q) && REC.rec.samples[1].rows[0].q.length === 4, 'AprilTag streaming and recordings keep their measured four-component orientation');
  const mixed = JSON.parse(C.streamMessage('json', 1, [row, { ...row, track: 1, q: [1, 0, 0, 0] }], 'camera'));
  check(mixed.tracks[0].q === null && mixed.tracks[1].q.join(',') === '1,0,0,0', 'mixed position-only and oriented serializer rows retain each measurement type');
};

if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
