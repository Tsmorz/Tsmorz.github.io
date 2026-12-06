// Actual page integration of unlabelled LED pixels, learned rigid identities and camera provenance.
module.exports = function ({ check }) {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const C = require('../../tag-tracker/tracker-core'), IR = require('../../tag-tracker/ir-core'), Led = require('../../tag-tracker/ir-led-core'), Tracking = require('../../tag-tracker/ir-tracking-core'), Pose = require('../../tag-tracker/ir-pose-core');
  const root = path.resolve(__dirname, '../..'), I = [1, 0, 0, 0, 1, 0, 0, 0, 1], layout = IR.layout(16, .04);
  const camera = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, initialCenters = [[-.06, .03, 1.2], [.06, .03, 1.2]], initialRotations = [C.rodrigues([.08, .4, .28]), C.rodrigues([-.12, -.25, -.1])];
  function fixture() {
    let now = 1000;
    const cams = [{ R: I, t: [0, 0, 0] }, { R: C.rodrigues([0, .2, 0]), t: [.4, .02, .05] }, { R: C.rodrigues([.1, -.2, 0]), t: [-.35, .12, .1] }].map((T, i) => ({ key: 'led-camera-' + i, n: i + 1, session: 11 + i, seq: 0, T, cam: camera }));
    const buffers = [new Pose.Buffer(), new Pose.Buffer()], truth = new Map(), S = { markerEpoch: 1, settings: C.clampSettings({ marker: 'ir', irShape: 'sphere', pose: 'refined' }), mode: 'track', irCalTarget: 'board', demo: null, cams, tracks: new Map(), filters: new Map(), fused: new Map(), vel: new Map(), seen: new Map(), hist: new C.History(), rawHist: new C.History() };
    const ui = { textContent: '' }, context = { C, IRPoseCore: Pose, Map, S, window: { IRCore: IR, IRTrackingCore: Tracking, IRLedCore: Led }, performance: { now: () => now },
      TASK_DATA: { marker_tracking: { names: ['Right', 'Left', 'Body'], waiting: 'waiting', uncertain: 'uncertain', partial: '{active}/{total}', stereo: '{count} cameras', mono: 'mono', bearing: 'bearing' } },
      $: () => ui, tickStats() {}, shown: (p) => C.toView(p), irLayoutFor: () => null, irPoseAt: (id, time) => buffers[id]?.at(time, now / 1000), learnIRLayout() {}, streamTick() {}, recTick() {} };
    const cameraSource = fs.readFileSync(path.join(root, 'tag-tracker/app-cameras.js'), 'utf8'), velocity = cameraSource.slice(cameraSource.indexOf('function trackVelocity('), cameraSource.indexOf('function fuse('));
    vm.createContext(context); vm.runInContext(velocity + fs.readFileSync(path.join(root, 'tag-tracker/app-ir.js'), 'utf8'), context); context.drawIROverlay = () => {};
    const frame = (time, view, { centers = initialCenters, rotations = initialRotations, imuRotations = rotations, imuEpoch = S.markerEpoch, permutation = 0, merged = false, clutter = true, empty = false } = {}) => {
      now = time * 1000;
      buffers.forEach((buffer, id) => buffer.push({ time, receivedAt: time, R: imuRotations[id], source: 'simulated-imu', epoch: imuEpoch, simulated: true, ready: true, centered: true }));
      const inverse = C.inverse(view.T), rows = [];
      if (!empty) centers.forEach((center, objectId) => layout.forEach((local, led) => {
        const normal = C.mulv(rotations[objectId], local), world = C.add(center, normal);
        if (normal.reduce((sum, value, axis) => sum + value * (view.T.t[axis] - world[axis]), 0) <= 0) return;
        const p = C.project(view.cam, C.compose(inverse, { R: I, t: world }).t);
        if (!p || p[0] < 2 || p[1] < 2 || p[0] > view.cam.w - 3 || p[1] > view.cam.h - 3) return;
        rows.push({ p, radius: 1.7, area: 9, bounds: [p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1], truth: { objectId, led } });
      }));
      if (clutter && !empty) rows.push({ p: [30, 30], radius: 1.7, area: 9, bounds: [29, 29, 31, 31], truth: null });
      if (permutation % 2) rows.reverse();
      for (let i = 0; i < permutation % Math.max(1, rows.length); i++) rows.push(rows.shift());
      truth.set(view.key, rows.map((row) => row.truth));
      const blobs = rows.map(({ truth: ignored, ...blob }, index) => ({ ...blob, index }));
      const spheres = [];
      if (!empty) centers.forEach((center, objectId) => {
        const indices = rows.flatMap((row, index) => row.truth?.objectId === objectId ? [index] : []), local = C.compose(inverse, { R: I, t: center }).t;
        if (permutation % 2) indices.reverse();
        spheres.push({ center: C.project(view.cam, local), radius: view.cam.fx * .02 / local[2], points: indices.map((index) => blobs[index].p), pointIndices: indices, size: .04, sigma: .2, t: local.map((v) => v * 1.02), R: IR.NEUTRAL.slice() });
      });
      if (merged && spheres.length) {
        const points = spheres.flatMap((sphere) => sphere.points), pointIndices = spheres.flatMap((sphere) => sphere.pointIndices), center = [0, 1].map((axis) => spheres.reduce((sum, sphere) => sum + sphere.center[axis], 0) / spheres.length);
        spheres.splice(0, spheres.length, { ...spheres[0], center, points, pointIndices, radius: Math.max(...points.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1]))) });
      }
      context.onIRSpheres(view, { type: 'tags', marker: 'ir', src: view.key, session: view.session, epoch: S.markerEpoch, seq: ++view.seq, time, ms: 1, blobs, spheres });
      return { blobs, spheres };
    };
    const round = (time, options) => { for (let i = 0; i < S.cams.length; i++) frame(time + i * .01, S.cams[i], options); };
    return { context, S, cams, truth, buffers, frame, round };
  }
  const ids = (f) => [...f.S.irLedTracker.objects.values()].flatMap((object) => object.leds.map((led) => led.id));
  {
    const f = fixture(); f.frame(1, f.cams[0]); f.frame(1.01, f.cams[1]);
    check([...f.S.tracks.values()].every((track) => (track.leds || []).length >= 4 && track.leds.some((led) => led.observed)), 'IR actual multi-camera LED ray fits create measured individual LED identities on both physical controllers');
    check([...f.S.tracks.values()].every((track) => !track.links.some((link) => link.verified)), 'IR a first measured frame cannot certify rigid links using repeated evidence from that same frame');
    f.frame(1.02, f.cams[2]); f.round(1.1, { permutation: 7 });
    const physical = new Map(), colors = new Map(); let mappingOK = true, known = 0, shared = false, unknownColored = false;
    for (const track of f.S.tracks.values()) for (const led of track.leds || []) {
      const nearest = layout.map((point, index) => ({ index, error: C.norm(C.sub(point, led.local)) })).sort((a, b) => a.error - b.error)[0];
      if (nearest.error >= .003) mappingOK = false;
      physical.set(led.id, track === f.S.tracks.get(0) ? '0:' + nearest.index : '1:' + nearest.index); colors.set(led.id, Led.color(led.id));
    }
    const camerasPerId = new Map();
    for (const view of f.cams) for (const object of view.irFrame.tracks) for (const led of object.leds || []) {
      const observed = f.truth.get(view.key)?.[led.rawIndex];
      if (!observed) { unknownColored = true; continue; }
      mappingOK &&= physical.get(led.id) === observed.objectId + ':' + observed.led && object.points[led.index]?.every((v, axis) => Math.abs(v - led.point[axis]) < 1e-9);
      known++; if (!camerasPerId.has(led.id)) camerasPerId.set(led.id, new Set()); camerasPerId.get(led.id).add(view.key);
    }
    shared = [...camerasPerId.values()].some((cameras) => cameras.size >= 2);
    check(mappingOK && known >= 8 && shared && !unknownColored && physical.size === new Set(ids(f)).size, 'IR global LED IDs identify the same physical light in every camera after pixel-array permutation while raw clutter remains unassigned');
    check([...f.S.tracks.values()].every((track) => track.links.length > 0 && track.links.some((link) => link.verified) && track.links.every((link) => {
      const a = track.leds.find((led) => led.id === link.a), b = track.leds.find((led) => led.id === link.b); return a && b && a.objectId === b.objectId && a.objectId === link.objectId && Math.abs(C.norm(C.sub(a.local, b.local)) - link.length) < 1e-9;
    })), 'IR confirmed rigid distance links join only LEDs of the same physical object with their measured model lengths');
    check(f.cams.every((view) => view.irRaw.seq === view.seq && view.irRaw.session === view.session && view.irRaw.epoch === f.S.markerEpoch && view.irRaw.blobs.some((blob) => blob.p[0] === 30 && blob.p[1] === 30)), 'IR actual page raw LED snapshots retain capture session, sequence, calibration epoch and ungrouped spots');
    f.round(1.2, { permutation: 13 });
    check([...physical.keys()].every((id) => ids(f).includes(id)) && [...f.S.tracks].every(([objectId, track]) => track.leds.every((led) => {
      if (!colors.has(led.id)) return true;
      const nearest = layout.map((point, index) => ({ index, error: C.norm(C.sub(point, led.local)) })).sort((a, b) => a.error - b.error)[0];
      return colors.get(led.id) === Led.color(led.id) && physical.get(led.id) === objectId + ':' + nearest.index && nearest.error < .003;
    })), 'IR reordered raw components never recycle colors or rename already learned physical LEDs');
    const seenBefore = new Set(ids(f)); let learned = false;
    for (let i = 1; i <= 15; i++) {
      const rotations = initialRotations.map((R, objectId) => C.mul3(C.rodrigues([0, i * .06, objectId ? -.02 * i : .01 * i]), R));
      f.round(1.3 + i * .05, { rotations, permutation: i });
      learned ||= ids(f).some((id) => !seenBefore.has(id));
    }
    check(learned && ids(f).length > seenBefore.size, 'IR separated learned objects retain newly visible raw LEDs so additional measured surface points can grow the rigid model');
  }
  {
    const f = fixture(); f.round(1); f.round(1.1, { permutation: 3 });
    const before = new Map([...f.S.irLedTracker.objects].map(([id, object]) => [id, object.leds.map((led) => led.id)]));
    const candidates = f.frame(1.2, f.cams[0], { merged: true, permutation: 5 });
    check(candidates.spheres.length === 1 && f.cams[0].irFrame.tracks.length === 2 && f.cams[0].irFrame.tracks.every((object) => object.recovered && object.memberships?.length >= 4 && !object.leds.length), 'IR learned rigid memberships split a merged cloud without publishing projected IDs before fresh multi-camera evidence');
    f.frame(1.21, f.cams[1], { merged: true, permutation: 7 });
    check(f.cams.slice(0, 2).every((view) => view.irFrame.tracks.length === 2 && view.irFrame.tracks.every((object) => object.leds.length >= 4 && object.leds.every((led) => before.get(object.id).includes(led.id)))), 'IR fresh paired cameras validate individual LED identities after learned memberships split their merged controller clouds');
    const claimed = f.cams[0].irFrame.tracks.flatMap((object) => object.leds.map((led) => led.rawIndex));
    check(new Set(claimed).size === claimed.length && f.cams[0].irFrame.tracks.every((object) => object.leds.every((led) => f.truth.get(f.cams[0].key)[led.rawIndex]?.objectId === object.id)), 'IR a raw LED component belongs to at most one recovered object and never forms a bridge between controller shapes');
    let crossingOK = true;
    for (let i = 1; i <= 20; i++) {
      const centers = initialCenters.map((center, id) => C.add(center, [id ? -.002 * i : .002 * i, 0, 0]));
      f.round(1.3 + i * .03, { centers, merged: i >= 16, permutation: i });
      for (const view of f.cams) for (const object of view.irFrame.tracks) for (const led of object.leds || []) crossingOK &&= f.truth.get(view.key)?.[led.rawIndex]?.objectId === object.id;
    }
    check(crossingOK && f.cams[0].irFrame.tracks.length === 2 && f.cams[0].irFrame.tracks.every((object) => object.recovered && object.leds.length >= 4), 'IR learned controller links preserve object membership as physical40mm shells approach touching and their projected light clouds merge');
    f.frame(2.7, f.cams[0], { merged: true });
    check(f.cams[0].irFrame.tracks.every((q) => !(q.leds || []).some((led) => led.observed)) && !f.context.irObjectCandidates(f.cams[0], { time: 2.7, blobs: f.cams[0].irRaw.blobs, spheres: [] }).length, 'IR stale rigid predictions cannot color arbitrary returning spots or split clouds after their model freshness expires');
  }
  {
    const f = fixture(); f.round(1); f.round(1.1);
    const old = ids(f), previousLeft = f.S.irLedTracker.models().find((model) => model.objectId === 1).leds.map((led) => led.id), before = Math.max(...old);
    f.context.invalidateIRLedLayout('0');
    check(!f.S.irLedTracker.models().some((model) => model.objectId === 0) && f.S.irLedTracker.models().find((model) => model.objectId === 1).leds.map((led) => led.id).join(',') === previousLeft.join(',') && !f.S.tracks.get(0).leds.length && f.cams.every((view) => !(view.irFrame.tracks.find((q) => q.id === 0)?.leds || []).length), 'IR changing one controller layout invalidates its old LED labels and rigid links without erasing its peer model');
    f.round(1.2); f.round(1.3);
    check(f.S.irLedTracker.models().find((model) => model.objectId === 0).leds.every((led) => led.id > before) && f.S.irLedTracker.models().find((model) => model.objectId === 1).leds.some((led) => previousLeft.includes(led.id)), 'IR a replaced layout allocates fresh global LED identities while the unchanged controller keeps its physical LED colors');
  }
  {
    const f = fixture(); f.round(1); f.round(1.1);
    const measured = f.S.irLedTracker.models().find((model) => model.objectId === 0), velocity = [.4, 0, 0], time = 1.3, nextTime = 1.32;
    const predicted = { ...f.S.tracks.get(0), time, orientation: null, v: velocity, pose: { R: measured.pose.R, t: C.add(measured.pose.t, velocity.map((v) => v * (time - measured.time))) } };
    f.S.tracks.set(0, predicted); f.context.updateIRLeds(0, predicted, null, [], time);
    const model = f.S.irLedTracker.models().find((object) => object.objectId === 0), view = f.cams[0];
    const picture = (at) => {
      const pose = { R: model.pose.R, t: C.add(predicted.pose.t, velocity.map((v) => v * (at - time))) }, inverse = C.inverse(view.T);
      return model.leds.filter((led) => { const normal = C.mulv(pose.R, led.local), world = C.add(pose.t, normal); return normal.reduce((sum, v, axis) => sum + v * (view.T.t[axis] - world[axis]), 0) > 0; }).map((led, index) => ({ index, p: C.project(view.cam, C.compose(inverse, { R: I, t: C.add(pose.t, C.mulv(pose.R, led.local)) }).t), radius: 1.7, area: 9 }));
    };
    const recovered = f.context.irObjectCandidates(view, { time: nextTime, spheres: [], blobs: picture(nextTime) });
    check(model.time === time && model.lastSeen === measured.lastSeen && recovered.some((object) => object.objectId === 0 && object.memberships.length >= 4 && object.leds.length === 0), 'IR model recovery extrapolates velocity only from the latest predicted pose timestamp rather than moving it twice since its older measured frame');
    const later = 1.7, advanced = { ...predicted, time: later, pose: { R: model.pose.R, t: C.add(predicted.pose.t, velocity.map((v) => v * (later - time))) } };
    f.S.tracks.set(0, advanced); f.context.updateIRLeds(0, advanced, null, [], later);
    check(!f.context.irObjectCandidates(view, { time: 1.72, spheres: [], blobs: picture(1.72) }).length && f.S.irLedTracker.models().find((object) => object.objectId === 0).lastSeen === measured.lastSeen, 'IR fresh predicted model timestamps cannot renew expired measured LED evidence or bypass the rigid-model age gate');
  }
  {
    const f = fixture(), imported = { format: 'ir-led-layout/1', diameter: .04, points: layout };
    f.context.irLayoutFor = () => imported; f.round(1); f.round(1.1);
    const original = new Map(f.S.irLedTracker.models().map((model) => [model.objectId, model.leds.map((led) => led.id).join(',')])), change = C.rodrigues([.4, -.6, .3]);
    const recentered = initialRotations.map((R) => C.mul3(R, change));
    f.round(1.2, { imuRotations: recentered, imuEpoch: 2, permutation: 3 });
    const aligned = f.S.irLedTracker.models();
    check(aligned.every((model) => model.orientationKey === 'simulated-imu:2' && model.orientationAligned && C.norm(C.so3Log(C.mul3(C.mul3(recentered[model.objectId], model.orientationOffset), C.tr3(initialRotations[model.objectId])))) < 1e-6 && model.leds.map((led) => led.id).join(',') === original.get(model.objectId)), 'IR imported-layout identities survive an IMU source epoch change by deriving the new model alignment from actual LED rigidity');
    const rotated = initialRotations.map((R) => C.mul3(C.rodrigues([0, .04, 0]), R)), imuRotations = rotated.map((R) => C.mul3(R, change));
    f.frame(1.3, f.cams[0], { rotations: rotated, imuRotations, imuEpoch: 2, permutation: 5 });
    check([...f.S.tracks].every(([id, track]) => track.method === 'layout' && track.views === 1 && C.norm(C.sub(track.pose.t, initialCenters[id])) < 1e-5 && track.rms < 1e-5 && track.orientation.epoch === 2 && track.leds.map((led) => led.id).join(',') === original.get(id)), 'IR monocular imported-layout pixel fits use the aligned model orientation after recentering rather than the raw new-neutral IMU matrix');
  }
  {
    const f = fixture(); f.round(1); f.round(1.1);
    f.frame(1.2, f.cams[0], { permutation: 5 });
    const picture = f.frame(1.21, f.cams[1], { permutation: 7 });
    const proposals = f.context.irObjectCandidates(f.cams[1], { time: 1.21, blobs: picture.blobs, spheres: picture.spheres });
    check(proposals.length === 2 && proposals.every((q) => q.memberships.length >= 4 && q.leds.length === 0) && f.cams[1].irFrame.tracks.every((q) => q.leds.length >= 4), 'IR rigid-model grouping keeps projected LED proposals private while only joint-fit-validated pixel identities reach camera overlays');
    f.S.settings.pose = 'filtered'; f.frame(1.22, f.cams[2], { permutation: 9 });
    const before = [...f.S.tracks].map(([id, track]) => [id, track.time]), filterTime = f.S.filters.get(0).x.time;
    f.frame(1.23, f.cams[0], { permutation: 11 });
    check(f.cams[0].irFrame.tracks.length === 2 && f.cams[0].irFrame.tracks.every((q) => q.memberships.length >= 4 && q.leds.length === 0) && [...f.S.tracks].every(([id, track]) => track.time === before.find(([key]) => key === id)[1]) && f.S.filters.get(0).x.time === filterTime, 'IR a Filtered frame rejected for reused camera evidence cannot publish proposed LED colors or retain old pixel identities');
    const sightings = f.cams.slice(1, 3).map((view) => { const q = view.irFrame.tracks.find((object) => object.id === 0); return { key: view.key, seq: view.irFrame.seq, time: view.irFrame.time, points: q.points, pointIndices: q.pointIndices, cam: view.cam, T: view.T }; });
    const otherIds = f.cams[1].irFrame.tracks.find((q) => q.id === 1).leds.map((led) => led.id).join(',');
    const result = f.context.updateIRLeds(0, { ...f.S.tracks.get(0), orientation: null }, null, sightings, 1.24);
    check(otherIds.length > 0 && result.views.length === 0 && f.cams.slice(1, 3).every((view) => view.irFrame.tracks.find((q) => q.id === 0).leds.length === 0) && f.cams[1].irFrame.tracks.find((q) => q.id === 1).leds.map((led) => led.id).join(',') === otherIds, 'IR a failed current LED fit clears that object\'s previous camera labels without clearing valid identities on its peer');
  }
  {
    const f = fixture(); f.round(1); f.round(1.1);
    const last = f.S.tracks.get(1).time, nearOther = { ...f.cams[0].irFrame.tracks.find((q) => q.id === 1), recovered: true, objectId: 0 };
    f.context.onIRSpheres(f.cams[0], { time: 1.14, seq: ++f.cams[0].seq, session: f.cams[0].session, epoch: f.S.markerEpoch, spheres: [nearOther], blobs: [], ms: 1 });
    check(f.S.tracks.get(1).time === last && f.cams[0].irFrame.tracks.every((q) => q.id === 0), 'IR a recovered model hint cannot be reassigned to the other controller even when it is nearer that controller prediction');
    const oldIds = ids(f), next = Math.max(...oldIds), oldEpoch = f.S.markerEpoch;
    f.context.resetIRAcquisition(); f.S.tracks.clear(); f.S.fused.clear(); f.S.vel.clear(); f.S.hist.clear(); f.S.rawHist.clear(); f.S.filters.clear(); f.buffers.forEach((buffer) => buffer.clear());
    check(!f.S.irLedTracker.models().length && f.cams.every((view) => view.irRaw === null && view.irFrame === null) && f.S.markerEpoch > oldEpoch, 'IR calibration/acquisition reset clears every raw correspondence snapshot and learned active-frame model');
    f.cams[0].session++; f.cams[0].seq = 0; f.round(2); f.round(2.1);
    check(ids(f).length >= 8 && Math.min(...ids(f)) > next && f.cams[0].irRaw.session === f.cams[0].session, 'IR a replacement camera session learns fresh identities without silently recycling previous LED IDs or their colors');
    const nextFrame = C.inverse(f.cams[1].T), centers = initialCenters.map((center) => C.compose(nextFrame, { R: I, t: center }).t), rotations = initialRotations.map((R) => C.mul3(nextFrame.R, R)), beforeOrder = Math.max(...ids(f));
    for (const view of f.cams) view.T = C.compose(nextFrame, view.T);
    f.S.cams.splice(0, 2, f.cams[1], f.cams[0]);
    f.context.resetIRAcquisition(); f.S.tracks.clear(); f.S.fused.clear(); f.S.vel.clear(); f.S.hist.clear(); f.S.rawHist.clear(); f.S.filters.clear(); f.buffers.forEach((buffer) => buffer.clear());
    f.round(3, { centers, rotations }); f.round(3.1, { centers, rotations });
    check(ids(f).length >= 8 && Math.min(...ids(f)) > beforeOrder && f.S.cams.every((view) => view.irRaw.epoch === f.S.markerEpoch), 'IR changing the common camera frame cannot attach old LED correspondence colors to re-expressed new object models');
  }
};
if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
