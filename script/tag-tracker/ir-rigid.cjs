// General shapes: independent calibrated projections, never sphere shell fits.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core'), IR = require('../../tag-tracker/ir-core'), L = require('../../tag-tracker/ir-led-core');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], cam = { ...C.guessIntrinsics(1280, 720, 70), guess: false, dist: [-.06, .01, .001, -.001, 0] }, center = [.04, .03, 1.2];
  const cameras = [{ R: I, t: [0, 0, 0] }, { R: C.rodrigues([0, .2, 0]), t: [.4, .02, .05] }, { R: C.rodrigues([.1, -.2, 0]), t: [-.35, .12, .1] }];
  const local = IR.rigidLayout(14, .08), model = { format: 'ir-led-layout/2', origin: [0, 0, 0], points: local }, copy = JSON.stringify(model);
  const view = (R, points = local) => cameras.map((T, index) => {
    const inverse = C.inverse(T), pixels = points.map((p) => C.project(cam, C.compose(inverse, { R: I, t: C.add(center, C.mulv(R, p)) }).t));
    return { key: 'rigid-' + index, T, cam, time: 1, center: C.project(cam, C.compose(inverse, { R: I, t: center }).t), points: index % 2 ? pixels.reverse() : pixels };
  });
  check(C.DEFAULTS.irShape === 'rigid' && C.clampSettings({ marker: 'ir', irLeds: 4, irDiameter: .14 }).irLeds === 4 && C.clampSettings({ irDiameter: .14 }).irDiameter === .14 && C.clampSettings({ irShape: 'sphere', irDiameter: .14 }).irDiameter === .05, 'general IR shapes are the default, with independent span/count bounds and preserved sphere compatibility');
  for (const count of [4, 12, 14, 16]) {
    const points = IR.rigidLayout(count, .04), mean = [0, 1, 2].map((j) => points.reduce((s, p) => s + p[j], 0) / count);
    check(points.length === count && C.norm(mean) < 1e-12 && points.every((p, i) => points.every((q, j) => i === j || C.norm(C.sub(p, q)) > .005)), `general demo ${count}-LED geometry is centred and spatially separated, without a spherical shell`);
  }
  const shifted = local.map((p) => C.add(p, [.12, -.07, .03])), checked = IR.validateLayout({ format: 'ir-led-layout/2', points: shifted });
  const again = IR.validateLayout(checked.layout);
  check(checked.layout?.localPoints.every((p, i) => C.norm(C.sub(p, local[i])) < 1e-12) && JSON.stringify(again) === JSON.stringify(checked) && JSON.stringify(model) === copy, 'general metric layouts use an explicit or centroid origin and survive repeated validation/export without coordinate drift');
  check(IR.validateLayout({ ...model, points: local.map(() => [0, 0, 0]) }).error && IR.validateLayout({ ...model, points: local.map((p) => p.map((x) => x * 1000)) }).error && IR.validateLayout({ ...model, normals: [[0, 0, 0]] }).error, 'general layout import rejects duplicate points, wrong units and malformed emission normals');
  let genericPoints = 0;
  for (const angle of [0, .4, 1, 2]) {
    const R = C.rodrigues([angle * .2, angle, angle * .7]), sightings = view(R), truth = local.map((p) => C.add(center, C.mulv(R, p)));
    const fit = IR.refineRigid(sightings, { extent: .08, prior: center, time: 1 });
    const known = IR.refineRigid(sightings, { extent: .08, prior: C.add(center, [.003, -.002, .005]), time: 1, layout: model, modelR: R });
    const registered = IR.refineRigid(sightings, { extent: .08, prior: center, time: 1, layout: model });
    genericPoints += fit?.ledPoints.length || 0;
    check(fit && fit.ledPoints.length >= 8 && fit.originEstimated && fit.ledPoints.every((p) => Math.min(...truth.map((q) => C.norm(C.sub(p, q)))) < 1e-7) && !('R' in fit), `arbitrary LED ray reconstruction keeps measured points and an explicitly estimated origin at rotation ${angle}`);
    check(known && registered && C.norm(C.sub(known.t, center)) < 1e-6 && C.norm(C.sub(registered.t, center)) < 1e-6 && C.angleOf(C.mul3(registered.modelR, C.tr3(R))) < 1e-6 && !('R' in registered), `calibrated arbitrary rigid geometry recovers its configured origin, without inventing controller orientation, at rotation ${angle}`);
  }
  check(genericPoints >= 40, 'arbitrary-shape triangulation supports many individual LEDs across rotated multiview scenes');
  const R = C.rodrigues([.2, .4, .3]), sightings = view(R), mono = IR.refineRigid(sightings.slice(0, 1), { extent: .08, prior: C.add(center, [.02, 0, .15]), layout: model, modelR: R, time: 1 });
  check(mono && C.norm(C.sub(mono.t, center)) < 1e-6 && mono.ledPoints.length === 0 && mono.layoutMatches.length >= 4, 'a measured arbitrary model and paired rotation solve monocular translation from actual LED pixels');
  check(IR.refineRigid(sightings.slice(0, 1), { extent: .08, prior: center, time: 1 }) === null && IR.refineRigid([sightings[0], sightings[0]], { extent: .08, prior: center, time: 1 }) === null, 'an unknown general shape cannot claim monocular or zero-baseline depth from apparent width');
  check(IR.refineRigid(sightings.map((v, i) => ({ ...v, time: 1 + i * .06 })), { extent: .08, prior: center, time: 1 }) === null, 'general shape reconstruction retains the stereo capture-time freshness gate');
  const tracker = new L.LedTracker(), world = local.map((p) => C.add(center, C.mulv(R, p)));
  const first = tracker.update({ objectId: 'handle', shape: 'rigid', extent: .08, time: 1, pose: { R, t: center }, orientationMeasured: true, layout: IR.validateLayout(model).layout, ledPoints: world });
  const movedR = C.rodrigues([.3, .5, .4]), movedCenter = [.07, -.02, 1.17], movedPoints = local.map((p) => C.add(movedCenter, C.mulv(movedR, p)));
  const second = tracker.update({ objectId: 'handle', shape: 'rigid', extent: .08, time: 1.04, pose: { R: movedR, t: movedCenter }, orientationMeasured: true, ledPoints: movedPoints.slice().reverse() });
  check(first.leds.length === 14 && second.leds.filter((p) => p.observed).length === 14 && second.leds.every((p) => first.leds.some((q) => p.id === q.id && C.norm(C.sub(p.local, q.local)) < 1e-12)), 'persistent rigid LED membership follows unequal non-spherical radii through motion and array reordering');
  const raw = world.map((p) => C.project(cam, p));
  const recovered = L.recoverObjects(raw, cam, cameras[0], [{ ...tracker.models()[0], pose: { R, t: center }, lastSeen: 1 }], { time: 1.05, maxPx: 2 });
  check(recovered.objects.length === 1 && recovered.objects[0].leds.length === 14, 'general model membership does not cull LEDs using a sphere hemisphere assumption');
  {
    const base = local.slice(0, 10), origin = [0, 1, 2].map((j) => base.reduce((sum, p) => sum + p[j], 0) / base.length), firstWorld = base.map((p) => C.add(center, C.mulv(R, p))), initialOrigin = C.add(center, C.mulv(R, origin));
    const provisional = new L.LedTracker();
    provisional.update({ objectId: 0, shape: 'rigid', extent: .08, time: 1, pose: { R, t: initialOrigin }, orientationMeasured: true, ledPoints: firstWorld });
    const template = provisional.models()[0], nextR = C.rodrigues([.27, .35, .34]), partial = local.filter((_, i) => ![0, 2, 4].includes(i)), partialViews = view(nextR, partial), partialMean = [0, 1, 2].map((j) => partial.reduce((sum, p) => sum + p[j], 0) / partial.length), visibleOrigin = C.add(center, C.mulv(nextR, partialMean)), expectedOrigin = C.add(center, C.mulv(nextR, origin));
    const fit = IR.refineRigid(partialViews, { extent: .08, prior: visibleOrigin, time: 1, layout: { format: 'ir-led-layout/2', points: template.leds.map((led) => led.local), origin: [0, 0, 0] }, modelR: nextR, orientationMeasured: true, learnedLayout: true, allowPixelRegistration: false });
    check(!template.rigid && C.norm(C.sub(visibleOrigin, expectedOrigin)) > .003 && fit && C.norm(C.sub(fit.t, expectedOrigin)) < 1e-6 && fit.ledPoints.length > template.leds.length - 2, 'an unconfirmed general template keeps its first physical origin through changing visible-subset centroids using independent current 3D rays, while retaining newly exposed measured points');
    const confirmed = provisional.update({ objectId: 0, shape: 'rigid', extent: .08, time: 1.04, pose: { R: nextR, t: fit.t }, orientationMeasured: true, ledPoints: fit.ledPoints });
    check(provisional.models()[0].rigid && confirmed.leds.filter((led) => led.confirmed && led.observed).length >= 6, 'a second independently registered partial cloud can confirm the original rigid template instead of getting stuck in centroid-dependent bootstrap');
    check(IR.refineRigid(partialViews.slice(0, 1), { extent: .08, prior: expectedOrigin, time: 1, layout: { format: 'ir-led-layout/2', points: template.leds.map((led) => led.local), origin: [0, 0, 0] }, modelR: nextR, learnedLayout: true, allowPixelRegistration: false }) === null, 'an unconfirmed template cannot certify itself with its own monocular pixel predictions');
  }
  {
    const simple = [[-.025, -.018, 1.201], [.022, -.016, 1.198], [-.02, .02, 1.205], [.028, .014, 1.197]], fake = [.05, .035, 1.2], a = { R: I, t: [-.2, 0, 0] }, b = { R: I, t: [.2, 0, 0] }, d = { R: I, t: [0, .2, 0] };
    const fa = C.add(a.t, C.sub(fake, a.t).map((x) => x * 1.02)), fb = C.add(b.t, C.sub(fake, b.t).map((x) => x * .98));
    const views = [a, b, d].map((T, index) => ({ T, cam, time: 1, center: C.project(cam, C.compose(C.inverse(T), { R: I, t: [0, 0, 1.2] }).t), points: simple.concat(index === 0 ? [fa] : index === 1 ? [fb] : [fa, fb]).map((p) => C.project(cam, C.compose(C.inverse(T), { R: I, t: p }).t)) }));
    const unverified = IR.refineRigid(views.slice(0, 2), { extent: .12, prior: [0, 0, 1.2], time: 1 }), verified = IR.refineRigid(views, { extent: .12, prior: [0, 0, 1.2], time: 1 });
    check(unverified && unverified.ledPoints.some((p) => C.norm(C.sub(p, fake)) < 1e-6) && verified && !verified.ledPoints.some((p) => C.norm(C.sub(p, fake)) < .005) && verified.ledPoints.every((p) => Math.min(...simple.map((q) => C.norm(C.sub(p, q)))) < 1e-6), 'third-camera ray corroboration rejects a genuine two-camera false epipolar intersection before unknown-shape model seeding');
  }
  // The actual page must not turn a general marker's apparent span into an
  // exported metric pose before independent cameras provide range.
  {
    const fs = require('fs'), vm = require('vm'), path = require('path'), root = path.resolve(__dirname, '../..');
    let now = 1000;
    const cams = cameras.map((T, i) => ({ T, cam, key: 'page-' + i, n: i + 1, seq: 0 }));
    const S = { settings: C.clampSettings({ marker: 'ir', irShape: 'rigid', irDiameter: .08, irLeds: 14, pose: 'refined' }), mode: 'track', cams, demo: null, tracks: new Map(), fused: new Map(), filters: new Map(), vel: new Map(), seen: new Map(), hist: new C.History(), rawHist: new C.History() };
    const context = { C, IRPoseCore: require('../../tag-tracker/ir-pose-core'), S, window: { IRCore: IR, IRLedCore: L, IRTrackingCore: require('../../tag-tracker/ir-tracking-core') }, performance: { now: () => now }, Map, TASK_DATA: { marker_tracking: { names: ['Right', 'Left', 'Body'], waiting: 'waiting', uncertain: 'uncertain', partial: '{active}/{total}', stereo: '{count} cameras', mono: 'mono', bearing: 'bearing' } }, $: () => ({ textContent: '' }), tickStats() {}, irLayoutFor: () => null, irPoseAt: () => null, learnIRLayout() {}, streamTick() {}, recTick() {}, shown: (p) => C.toView(p) };
    const camSource = fs.readFileSync(path.join(root, 'tag-tracker/app-cameras.js'), 'utf8'), velocity = camSource.slice(camSource.indexOf('function trackVelocity('), camSource.indexOf('function fuse('));
    vm.createContext(context); vm.runInContext(velocity + fs.readFileSync(path.join(root, 'tag-tracker/app-ir.js'), 'utf8'), context); context.drawIROverlay = () => {};
    const centers = [[-.16, 0, 1.2], [.16, 0, 1.2]], rotations = [C.rodrigues([.1, .2, .05]), C.rodrigues([-.1, -.25, .1])];
    function frame(view, time) {
      const image = new Uint8Array(1280 * 720), inverse = C.inverse(view.T);
      for (let id = 0; id < 2; id++) for (const p of local) {
        const pixel = C.project(cam, C.compose(inverse, { R: I, t: C.add(centers[id], C.mulv(rotations[id], p)) }).t);
        for (let y = Math.floor(pixel[1] - 1.3); y <= Math.ceil(pixel[1] + 1.3); y++) for (let x = Math.floor(pixel[0] - 1.3); x <= Math.ceil(pixel[0] + 1.3); x++) if ((x - pixel[0]) ** 2 + (y - pixel[1]) ** 2 <= 1.3 ** 2 && x >= 0 && x < 1280 && y >= 0 && y < 720) image[y * 1280 + x] = 255;
      }
      const measured = IR.detectFrame(image, 1280, 720, cam, { shape: 'rigid', extent: .08, ledCount: 14 });
      now = time * 1000; context.onIRSpheres(view, { time, seq: ++view.seq, ms: 1, ...measured });
      return measured;
    }
    const monoFrame = frame(cams[0], 1);
    check(monoFrame.spheres.length === 2 && S.tracks.size === 0 && S.hist.ids().length === 0, 'actual general-shape camera pixels acquire object groups but export no fabricated monocular range');
    frame(cams[1], 1.01); frame(cams[2], 1.02);
    // Pairwise centre rays first refine the manager's coarse acquisition prior;
    // the third camera can then validate actual LED rays before model seeding.
    for(let round=1;round<=6;round++)for(let i=0;i<cams.length;i++)frame(cams[i],1+round*.04+i*.01);
    check(S.tracks.size === 2 && [...S.tracks].every(([id, track]) => track.depthMeasured && track.shape === 'rigid' && track.originEstimated && track.leds.length >= 4 && C.norm(C.sub(track.pose.t, centers[id])) < .02 && track.positionOnly), 'actual page fusion triangulates independent arbitrary LED shapes into separate metric tracks and internal LED identities without an IMU');
  }

};
if (require.main === module) { let failed = 0; module.exports({ check(ok, message) { console.log((ok ? 'ok ' : 'FAIL ') + message); if (!ok) failed++; } }); process.exitCode = failed ? 1 : 0; }
