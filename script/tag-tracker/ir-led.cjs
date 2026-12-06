// Persistent memberships are checked against independently moved physical LEDs;
// source labels below are only a test oracle, never input to the tracker.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core.js'), IR = require('../../tag-tracker/ir-core.js'), L = require('../../tag-tracker/ir-led-core.js');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], pose = (t, r = [0, 0, 0]) => ({ t, R: C.rodrigues(r) });
  const dist = (a, b) => C.norm(C.sub(a, b)), move = (points, p) => points.map((v) => C.add(C.mulv(p.R, v), p.t));
  const shape = IR.layout(16, 0.04), tracker = new L.LedTracker({ matchTolerance: 0.0015 });
  const firstPose = pose([-0.06, 0.01, 1.2], [0.08, 0.15, -0.04]);
  const initial = move(shape.slice(0, 10), firstPose);
  function evidence(points, count = 3) {
    const cam = C.guessIntrinsics(1280, 720, 70), cameras = [pose([0, 0, 0]), pose([-0.25, 0.04, 0]), pose([0.2, -0.03, 0])].slice(0, count);
    const sightings = cameras.map((T, i) => ({ key: 'evidence-' + i, cam, T, points: points.map((point) => C.project(cam, C.compose(C.inverse(T), { R: I, t: point }).t)) }));
    const correspondences = points.flatMap((point, index) => cameras.slice(1).map((_, i) => ({ point, a: { view: 0, index }, b: { view: i + 1, index } })));
    return { sightings, correspondences };
  }
  function update(id, time, p, points, measured = false, extras = {}) { return tracker.update({ objectId: id, time, pose: { t: p.t, R: measured ? p.R : I }, orientationMeasured: measured, ledPoints: points, diameter: 0.04, ...extras }); }
  const first = update('right', 1, firstPose, initial.slice().reverse());
  const ids = initial.map((p) => first.leds.find((l) => dist(l.p, p) < 1e-8).id);
  check(new Set(ids).size === initial.length && first.leds.every((l) => l.observed && !l.confirmed) && !first.links.some((l) => l.verified), 'individual LEDs get distinct provisional IDs while one frame cannot certify rigidity');
  const guarded = new L.LedTracker(), duplicatePoint = C.add(initial[2], [0.001633, 0, 0]);
  const seedGuard = guarded.update({ objectId: 'duplicate-rays', time: 1, pose: { R: I, t: firstPose.t }, ledPoints: initial.concat([duplicatePoint]) });
  check(seedGuard.leds.length === 9 && !seedGuard.leds.some((l) => dist(l.p, initial[2]) < 0.002 || dist(l.p, duplicatePoint) < 0.002), 'two camera-pair estimates 1.633mm apart remain unknown instead of assigning two IDs to one physical emitter');
  guarded.update({ objectId: 'duplicate-rays', time: 1.04, pose: { R: I, t: firstPose.t }, ledPoints: initial, ...evidence(initial) });
  const resolvedSeed = guarded.update({ objectId: 'duplicate-rays', time: 1.08, pose: { R: I, t: firstPose.t }, ledPoints: initial, ...evidence(initial) });
  check(resolvedSeed.leds.length === 10 && resolvedSeed.leds.filter((l) => l.observed && dist(l.p, initial[2]) < 0.002).length === 1, 'a resolved emitter subsequently receives exactly one identity after corroborated multiview observations');
  const duplicate = update('right', 1, firstPose, initial);
  check(!duplicate.links.some((l) => l.verified) && !tracker.models()[0].rigid, 'replaying the same optical time cannot manufacture repeated rigidity evidence');
  const movedPose = pose([-0.01, 0.03, 1.15], [0.13, 0.22, 0.06]), moved = move(shape.slice(0, 10), movedPose);
  const second = update('right', 1.04, movedPose, moved.slice().reverse());
  check(!second.ambiguous && second.rigidFit && second.rigidFit.inliers === 10 && moved.every((p, i) => second.leds.some((l) => l.id === ids[i] && l.observed && dist(l.p, p) < 1e-7)), '3D distance-graph alignment preserves LED IDs through rotation, translation and point permutation without IMU');
  check(second.links.length > 0 && second.links.every((l) => l.verified && Math.abs(l.error) < 1e-7) && tracker.models()[0].rigid, 'repeated independent observations certify actual within-object rigid distances');
  const stored = tracker.models()[0];
  check(C.angleOf(stored.pose.R) > 0.05 && stored.pose.R.join(',') !== I.join(','), 'the learned model keeps its fitted optical rigid rotation instead of resetting to neutral input');
  const hidden = update('right', 1.1, movedPose, []);
  check(hidden.leds.every((l) => !l.observed) && hidden.leds.map((l) => l.id).join(',') === first.leds.map((l) => l.id).join(',') && hidden.links.every((l) => !l.verified), 'occlusion retains every LED identity but supplies no invented observation or verified link');
  const returned = update('right', 2, movedPose, moved.slice(0, 7).reverse());
  check(!returned.ambiguous && returned.leds.filter((l) => l.observed).length === 7 && moved.slice(0, 7).every((p, i) => returned.leds.some((l) => l.id === ids[i] && l.observed && dist(l.p, p) < 1e-7)), 'a uniquely identifiable partial rigid constellation recovers its original IDs after a long dropout');

  const otherShape = IR.layout(12, 0.04), otherPose = pose([0.06, 0, 1.18], [-0.17, 0.11, 0.2]), other = move(otherShape.slice(0, 8), otherPose);
  const objectTwo = update('left', 2.01, otherPose, other, true);
  check(objectTwo.leds.every((l) => !ids.includes(l.id)) && new Set([...first.leds, ...objectTwo.leds].map((l) => L.color(l.id))).size === first.leds.length + objectTwo.leds.length, 'LED IDs and colors are globally distinct across independent rigid objects');
  const crossingA = pose([0.07, 0.025, 1.17], [0.18, 0.31, -0.09]), crossingB = pose([-0.07, -0.01, 1.16], [-0.1, -0.25, 0.23]);
  const crossedA = update('right', 2.05, crossingA, move(shape.slice(0, 10), crossingA).reverse()), crossedB = update('left', 2.05, crossingB, move(otherShape.slice(0, 8), crossingB).reverse(), true);
  check(crossedA.leds.filter((l) => l.observed).every((l) => ids.includes(l.id)) && crossedB.leds.every((l) => !ids.includes(l.id)), 'objects crossing image order keep their own independently moving rigid memberships');
  const beforeClutter = crossedA.leds.length;
  const clutter = update('right', 2.09, crossingA, move(shape.slice(0, 10), crossingA).concat([C.add(crossingA.t, [0.045, 0, 0])]));
  check(clutter.leds.length === beforeClutter && clutter.rigidFit.inliers === 10, 'a nearby point off the physical shell cannot join a learned rigid object');
  const novel = move(shape.slice(0, 11), crossingA), pending = update('right', 2.13, crossingA, novel, false, evidence(novel));
  check(pending.leds.length === 10, 'a newly exposed LED remains unknown until its local rigid coordinate is observed again');
  const learned = update('right', 2.17, crossingA, novel.reverse(), false, evidence(novel));
  check(learned.leds.length === 11 && learned.leds.slice(0, 10).every((l, i) => l.id === first.leds[i].id), 'a repeatedly observed rigid member adds one new global ID without relabeling earlier LEDs');
  const partialGrowth = new L.LedTracker({ matchTolerance: 0.0005 }), stablePose = pose([0, 0, 1]), seedCloud = move(shape.slice(0, 10), stablePose);
  partialGrowth.update({ objectId: 'partial', time: 1, pose: stablePose, ledPoints: seedCloud });
  partialGrowth.update({ objectId: 'partial', time: 1.04, pose: stablePose, ledPoints: seedCloud });
  const partialCloud = move(shape.slice(0, 4).concat([shape[10]]), stablePose);
  partialGrowth.update({ objectId: 'partial', time: 1.08, pose: stablePose, ledPoints: partialCloud, ...evidence(partialCloud) });
  const partialHeld = partialGrowth.update({ objectId: 'partial', time: 1.12, pose: stablePose, ledPoints: partialCloud, ...evidence(partialCloud) });
  check(partialHeld.rigidFit?.inliers === 4 && partialHeld.leds.length === 10 && partialHeld.leds.filter((l) => l.observed).length === 4, 'four known camera-only members can retain their identities but cannot authorize births from an underconstrained partial rotation');
  const broadCloud = move(shape.slice(0, 6).concat([shape[10]]), stablePose);
  partialGrowth.update({ objectId: 'partial', time: 1.16, pose: stablePose, ledPoints: broadCloud, ...evidence(broadCloud) });
  const broadGrowth = partialGrowth.update({ objectId: 'partial', time: 1.2, pose: stablePose, ledPoints: broadCloud, ...evidence(broadCloud) });
  check(broadGrowth.leds.length === 11 && broadGrowth.rigidFit.inliers === 7, 'six verified old camera-only members and independent rays permit one genuinely new member');
  const noisySeed = new L.LedTracker(), noisyCloud = seedCloud.map((p, i) => i ? p : C.add(p, [0, 0.004, 0]));
  noisySeed.update({ objectId: 'uncertain-seed', time: 1, pose: stablePose, orientationMeasured: true, ledPoints: noisyCloud });
  const noisyInitial = noisySeed.update({ objectId: 'uncertain-seed', time: 1.04, pose: stablePose, orientationMeasured: true, ledPoints: noisyCloud });
  const dormantId = noisyInitial.leds.find((l) => dist(l.p, noisyCloud[0]) < 1e-8).id, shiftedCloud = seedCloud.map((p, i) => i ? p : C.add(p, [0, -0.004, 0]));
  noisySeed.update({ objectId: 'uncertain-seed', time: 1.08, pose: stablePose, orientationMeasured: true, ledPoints: shiftedCloud, ...evidence(shiftedCloud) });
  const reserved = noisySeed.update({ objectId: 'uncertain-seed', time: 1.12, pose: stablePose, orientationMeasured: true, ledPoints: shiftedCloud, ...evidence(shiftedCloud) });
  check(reserved.leds.length === 10 && reserved.leds.some((l) => l.id === dormantId && !l.observed) && reserved.leds.filter((l) => l.observed).length === 9, 'combined old and new reconstruction uncertainty reserves a dormant member rather than duplicating it after an 8mm seed-coordinate discrepancy');
  {
    // Adjacent ray components are not one three-camera observation. Both new
    // candidates have only two independent cameras; their 1.5mm separation is
    // inside the old positional tolerance and used to fabricate a third ray.
    const distinct = new L.LedTracker(), ps = pose([0, 0, 1]), oldPoints = move(shape.slice(0, 10), ps), p = C.add(ps.t, shape[10]), q = C.add(p, [.0015, 0, 0]);
    distinct.update({ objectId: 'components', time: 1, pose: ps, ledPoints: oldPoints });
    distinct.update({ objectId: 'components', time: 1.04, pose: ps, ledPoints: oldPoints });
    const cloud = oldPoints.concat([p, q]), observations = evidence(cloud), firstComponent = { point: p, pointIndex: 10, a: { view: 0, index: 10 }, b: { view: 1, index: 10 } }, otherComponent = { point: q, pointIndex: 11, a: { view: 1, index: 11 }, b: { view: 2, index: 11 } };
    observations.correspondences = observations.correspondences.filter((c) => c.a.index < 10).concat([firstComponent, otherComponent]);
    distinct.update({ objectId: 'components', time: 1.08, pose: ps, ledPoints: cloud, ...observations });
    const held = distinct.update({ objectId: 'components', time: 1.12, pose: ps, ledPoints: cloud, ...observations });
    check(held.leds.length === 10, 'nearby independent stereo components cannot borrow each other\'s camera rays to fabricate three-camera LED birth evidence');
  }
  {
    const cam = C.guessIntrinsics(1280, 720, 70), ca = pose([-.2, 0, 0]), cb = pose([.2, 0, 0]), cc = pose([0, .2, 0]), base = IR.rigidLayout(16, .08).slice(0, 8), center = [0, 0, 1.2], virtual = C.add(center, [.04, .04, .01]), fa = C.add(ca.t, C.sub(virtual, ca.t).map((x) => x * 1.02)), fb = C.add(cb.t, C.sub(virtual, cb.t).map((x) => x * .98));
    function birth(mode) {
      const tr = new L.LedTracker(), seed = { R: I, t: center }, world = move(base, seed);
      for (const time of [1, 1.04]) tr.update({ objectId: mode, shape: 'rigid', extent: .08, time, pose: seed, orientationMeasured: true, ledPoints: world });
      let result;
      for (let k = 1; k <= 3; k++) {
        const R = mode === 'rotating-real' && k >= 2 ? C.rodrigues([.35, 0, 0]) : I, t = C.add(center, [k * .005, 0, 0]), p = { R, t }, observed = move(base, p), sources = [ca, cb, cc], actual = mode === 'phantom' ? [C.add(fa, C.sub(t, center)), C.add(fb, C.sub(t, center))] : [C.add(t, C.mulv(R, [.04, .04, .01]))];
        const sightings = sources.map((T, vi) => ({ key: 'birth-' + vi, T, cam, time: 1.04 + k * .04, points: observed.concat([actual[Math.min(vi, actual.length - 1)]]).map((x) => C.project(cam, C.compose(C.inverse(T), { R: I, t: x }).t)) }));
        const ghost = mode === 'phantom' ? IR.triangulate([{ ...sightings[0], center: sightings[0].points[8] }, { ...sightings[1], center: sightings[1].points[8] }]).t : actual[0], correspondences = [{ point: ghost, pointIndex: 8, a: { view: 0, index: 8 }, b: { view: 1, index: 8 } }];
        if (mode === 'three-view-real') correspondences.push({ point: ghost, pointIndex: 8, a: { view: 0, index: 8 }, b: { view: 2, index: 8 } });
        result = tr.update({ objectId: mode, shape: 'rigid', extent: .08, time: 1.04 + k * .04, pose: p, orientationMeasured: true, ledPoints: observed.concat([ghost]), sightings, correspondences });
      }
      return result;
    }
    check(birth('phantom').leds.length === 8, 'a real false epipolar intersection cannot become a general-shape LED from translation-only stereo observations');
    check(birth('three-view-real').leds.length === 9 && birth('rotating-real').leds.length === 9, 'new general-shape LEDs can still be learned from genuine same-component three-camera rays or substantial two-camera rotation');
  }
  const old = update('right', 1, firstPose, initial);
  check(old.reason === 'stale' && old.leds.every((l) => !l.observed), 'an old frame cannot replay observed identities into a newer rigid model');
  const sourcePose = { t: crossingA.t, R: C.mul3(crossingA.R, C.rodrigues([0.2, -0.15, 0.1])) };
  const alignedLater = update('right', 2.21, sourcePose, move(shape.slice(0, 11), crossingA), true, { orientationKey: 'capture:1' });
  const alignedModel = tracker.models().find((m) => m.objectId === 'right');
  check(alignedLater.leds.slice(0, 10).every((l, i) => l.id === first.leds[i].id) && alignedModel.orientationAligned && alignedModel.orientationKey === 'capture:1' && C.angleOf(C.mul3(C.mul3(sourcePose.R, alignedModel.orientationOffset), C.tr3(alignedModel.pose.R))) < 1e-6, 'late IMU input aligns to the existing optical model frame without relabeling or rotating its local coordinates');
  const recenteredPose = { t: crossingA.t, R: C.mul3(crossingA.R, C.rodrigues([-0.3, 0.08, 0.2])) };
  const recentered = update('right', 2.25, recenteredPose, move(shape.slice(0, 11), crossingA), true, { orientationKey: 'capture:2' });
  check(recentered.rigidFit && !recentered.ambiguous && recentered.leds.slice(0, 10).every((l, i) => l.id === first.leds[i].id) && tracker.models().find((m) => m.objectId === 'right').orientationKey === 'capture:2', 'an IMU epoch or neutral change reestablishes alignment from rigidity instead of forcing stale rotation onto LED identities');
  const beforePrediction = tracker.models().find((m) => m.objectId === 'right'), predictedPose = { t: C.add(crossingA.t, [0.03, 0.02, 0]), R: recenteredPose.R };
  const predicted = update('right', 2.29, predictedPose, [], true, { orientationKey: 'capture:2' }), afterPrediction = tracker.models().find((m) => m.objectId === 'right');
  check(predicted.leds.every((l) => !l.observed && l.positionEstimated && dist(l.p, C.add(C.mulv(afterPrediction.pose.R, l.local), predictedPose.t)) < 1e-9) && afterPrediction.lastSeen === beforePrediction.lastSeen && predicted.links.every((l) => !l.verified), 'hidden model LEDs follow the current object position while predictions never renew measured evidence or rigidity');
  const otherIds = tracker.models().find((m) => m.objectId === 'left').leds.map((l) => l.id), nextBeforeForget = tracker.nextId;
  tracker.forget('left');
  const relearned = update('left', 3, otherPose, other, true);
  check(relearned.leds.every((l) => l.id >= nextBeforeForget && !otherIds.includes(l.id)) && tracker.models().some((m) => m.objectId === 'right'), 'forgetting an imported or changed layout invalidates only that object and never recycles its LED IDs');

  const symmetric = new L.LedTracker({ matchTolerance: 0.0001 }), s = 0.02 / Math.sqrt(3), tetrahedron = [[s, s, s], [s, -s, -s], [-s, s, -s], [-s, -s, s]], sp = pose([0, 0, 1]);
  symmetric.update({ objectId: 'symmetric', time: 1, pose: sp, ledPoints: move(tetrahedron, sp) });
  const blind = symmetric.update({ objectId: 'symmetric', time: 4, pose: { R: I, t: sp.t }, ledPoints: move(tetrahedron, pose(sp.t, [0.4, 0.2, 0.1])).reverse() });
  check(blind.ambiguous && blind.reason === 'symmetry' && blind.leds.every((l) => !l.observed), 'an unlabelled symmetric constellation after blind loss remains ambiguous rather than swapping physical LED IDs');

  const camera = { ...C.guessIntrinsics(1280, 720, 70), guess: false }, cameraPose = pose([0, 0, 0]);
  const measured = new L.LedTracker(), modelLayout = { format: 'ir-led-layout/1', diameter: 0.04, points: shape }, modelPose = pose([0, 0, 1.1], [0.12, 0.3, -0.08]);
  const full = measured.update({ objectId: 0, time: 1, pose: modelPose, orientationMeasured: true, layout: modelLayout, ledPoints: move(shape, modelPose) });
  const pixels = shape.map((p) => C.project(camera, C.add(C.mulv(modelPose.R, p), modelPose.t))), pixelMatches = [0, 2, 4, 6].map((led, index) => ({ led, index, view: 0 }));
  const pixelOnly = measured.update({ objectId: 0, time: 1.04, pose: modelPose, orientationMeasured: true, layout: modelLayout, ledPoints: [], sightings: [{ key: 'camera', points: [pixels[0], pixels[2], pixels[4], pixels[6]] }], layoutMatches: pixelMatches });
  check(pixelOnly.views[0].points.length === 4 && pixelOnly.leds.filter((l) => l.observed).length === 4 && pixelOnly.leds.filter((l) => l.observed).every((l) => !l.triangulated && l.positionEstimated) && pixelOnly.links.every((l) => !l.verified), 'calibrated-layout pixels keep measured 2D IDs separate from inferred 3D positions and verified rigidity');
  const learnedOnly = new L.LedTracker(), learnedCloud = move(shape.slice(0, 10), modelPose);
  learnedOnly.update({ objectId: 'learned', time: 1, pose: modelPose, orientationMeasured: true, ledPoints: learnedCloud });
  const learnedVerified = learnedOnly.update({ objectId: 'learned', time: 1.04, pose: modelPose, orientationMeasured: true, ledPoints: learnedCloud });
  const learnedIds = learnedCloud.map((point) => learnedVerified.leds.find((l) => dist(l.p, point) < 1e-8).id), modelPixels = learnedIds.map((id, index) => ({ id, index, view: 0 }));
  const modelSight = { key: 'learned-camera', cam: camera, T: cameraPose, points: learnedCloud.map((p) => C.project(camera, p)) };
  const inferred = learnedOnly.update({ objectId: 'learned', time: 1.08, pose: { ...modelPose, t: C.add(modelPose.t, [0.02, -0.01, 0.05]) }, orientationMeasured: true, ledPoints: [], sightings: [modelSight], modelMatches: modelPixels });
  check(inferred.leds.every((l) => !l.observed && !l.triangulated && l.positionEstimated) && !inferred.views.length && inferred.links.every((l) => !l.verified) && learnedOnly.models()[0].lastSeen === 1.04, 'an unregistered learned model cannot turn its own pixel predictions into observed LED IDs or renew measured evidence');
  const independent = learnedOnly.update({ objectId: 'learned', time: 1.12, pose: modelPose, orientationMeasured: true, ledPoints: learnedCloud.slice(0, 4), sightings: [modelSight], modelMatches: modelPixels });
  check(independent.leds.filter((l) => l.observed).length === 4 && independent.views[0].points.length === 4 && independent.views[0].points.every((p) => learnedIds.slice(0, 4).includes(p.id)), 'learned model pixel IDs publish only members independently observed in the current 3D update');
  const displacedPixels = { ...modelSight, points: modelSight.points.map((p) => [p[0] + 15, p[1]]) };
  const rejectedPixels = learnedOnly.update({ objectId: 'learned', time: 1.16, pose: modelPose, orientationMeasured: true, ledPoints: learnedCloud, sightings: [displacedPixels], modelMatches: modelPixels });
  check(rejectedPixels.leds.filter((l) => l.observed).length === 10 && !rejectedPixels.views.length, 'even a measured LED cannot color a proposed camera pixel 15px away from its independent 3D projection');

  // A real pairwise triangulation correspondence carries the same physical ID
  // to differently ordered image arrays in independently identified cameras.
  const cloud = move(shape, modelPose), aPoints = pixels, bPoints = pixels.slice().reverse();
  const mapped = measured.update({ objectId: 0, time: 1.08, pose: modelPose, orientationMeasured: true, layout: modelLayout, ledPoints: cloud.slice().reverse(), sightings: [{ key: 'A', points: aPoints }, { key: 'B', points: bPoints }], correspondences: cloud.map((point, i) => ({ point, a: { view: 0, index: i }, b: { view: 1, index: 15 - i } })) });
  const viewA = mapped.views.find((v) => v.cameraKey === 'A'), viewB = mapped.views.find((v) => v.cameraKey === 'B');
  check(viewA.points.length === 16 && viewA.points.every((p) => viewB.points.some((q) => q.id === p.id && q.index === 15 - p.index)), 'cross-camera LED identities follow actual triangulation correspondences despite independent array permutations');
  const conflicted = measured.update({ objectId: 0, time: 1.12, pose: modelPose, orientationMeasured: true, layout: modelLayout, ledPoints: cloud, sightings: [{ key: 'A', points: aPoints }], correspondences: [0, 1].map((i) => ({ point: cloud[i], a: { view: 0, index: 0 } })) });
  check(!conflicted.views.some((v) => v.points.some((p) => p.index === 0)), 'contradictory 3D memberships for one image pixel remain unknown regardless of correspondence order');

  for (const diameter of [0.03, 0.05]) {
    const t = new L.LedTracker(), p = pose([0, 0, 1]), pts = move(IR.layout(12, diameter), p);
    t.update({ objectId: diameter, time: 1, pose: p, diameter, ledPoints: pts });
    check(t.models()[0].diameter === diameter, `a learned ${diameter * 1000}mm sphere preserves its configured physical diameter`);
  }
  const next = tracker.nextId; tracker.reset(); const reset = update('right', 5, firstPose, initial);
  check(reset.leds.every((l) => l.id >= next) && !reset.leds.some((l) => ids.includes(l.id)), 'reset discards models without recycling any global LED ID or color within the session');
  check(full.leds.every((l) => L.color(l.id) === L.color(l.id)), 'LED color selection is deterministic for persistent global IDs');

  // Two 40mm spheres separated by only 35mm project as a merged spot cloud.
  const splitter = new L.LedTracker(), ps = [pose([-0.0175, 0, 1]), pose([0.0175, 0, 1], [0.2, 0.5, 0.1])];
  ps.forEach((p, objectId) => splitter.update({ objectId, time: 1, pose: p, orientationMeasured: true, layout: modelLayout, ledPoints: move(shape, p) }));
  const raw = [];
  for (const p of ps) for (const local of shape) {
    const n = C.mulv(p.R, local), world = C.add(p.t, n);
    if (dot3(n, C.sub(cameraPose.t, world)) > 0) raw.push(C.project(camera, world));
  }
  function dot3(a, b) { return a.reduce((s, x, i) => s + x * b[i], 0); }
  raw.push([50, 50]); raw.reverse();
  const recovered = L.recoverObjects(raw, camera, cameraPose, splitter.models(), { time: 1.03, maxPx: 3 });
  check(recovered.objects.length === 2 && recovered.objects.every((o) => o.leds.length >= 4) && recovered.unmatched.length >= 1, 'known rigid LED projections split two touching envelopes while bright clutter stays unassigned');
  const members = recovered.objects.flatMap((o) => o.leds);
  check(new Set(members.map((m) => m.index)).size === members.length && new Set(members.map((m) => m.id)).size === members.length, 'merged-cloud splitting never assigns one camera blob to two rigid objects or LED IDs');
  check(L.recoverObjects(raw, camera, cameraPose, splitter.models().map((m) => ({ ...m, rigid: false }))).objects.length === 0, 'an unverified first-frame constellation cannot split future objects as a learned rigid model');
  check(L.recoverObjects(raw, camera, cameraPose, splitter.models(), { time: 3 }).objects.length === 0, 'expired model predictions cannot label unrelated current image spots');
};

if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
