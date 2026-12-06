// task build && task shot -- /tag-tracker/ --eval-file script/tag-tracker/ir-led-browser.js --diagnostics (also --phone)
// Every tracker input comes from rendered pixels. Nominal emitter positions are used only to verify the result.
(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const recent = [];
  const assert = (ok, message) => {
    if (ok) return;
    window.irLedFixtureFailure = JSON.parse(JSON.stringify({ message, time: performance.now() / 1000, recent, settings: S.settings, tracks: [...S.tracks], filters: [...S.filters], records: [...(S.irTracks?.records || [])], models: S.irLedTracker?.models(), cameras: S.cams.map((camera) => ({ key: camera.key, T: camera.T, cam: camera.cam, blocked: camera.irBlocked, frame: camera.irFrame, raw: camera.irRaw })) }));
    throw Error(message);
  };
  const until = async (predicate, message, timeout = 12000) => {
    const end = performance.now() + timeout;
    while (!predicate()) { if (performance.now() > end) throw Error(message); await sleep(30); }
  };
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close()); stop(true); setMode('track');
  S.settings.irShape = 'sphere';
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('The LED fixture never opens a physical camera'); };
  await listCameras();
  await setMarkerTracking('ir'); await until(() => S.ready, 'IR workers load');
  S.settings.irDemoImu = true; $('irDemoImu').checked = true; $('irDemo').click();
  await until(() => S.cams.length === 3 && [0, 1, 2].every((id) => S.tracks.get(id)?.leds?.length >= 4 && S.tracks.get(id).links.some((link) => link.verified)), 'all three rigid objects acquire observed LED identities');
  const physicalIds = new Map(), idPhysical = new Map(), cameraIds = new Map(), colors = new Map(), physicalEvidence = new Map();
  window.irLedIdentityFailure = null; window.irLedPixelFailure = null; window.irLedFixtureFailure = null;
  let mappedSamples = 0, maxPixelError = 0, verifiedLinks = 0, permutedFrames = 0;
  const check = () => {
    const now = performance.now() / 1000, all = new Map();
    recent.push({ now, tracks: [...S.tracks].map(([id, track]) => ({ id, time: track.time, age: now - track.time, method: track.method, views: track.views, cams: track.cams, ledCount: track.leds?.length || 0, observed: track.leds?.filter((led) => led.observed).length || 0, triangulated: track.leds?.filter((led) => led.observed && led.triangulated).length || 0, orientation: track.orientation?.source || null, orientationTime: track.orientation?.orientationTime, pairedNow: !!irPoseAt(id, now), pairedAtCapture: !!irPoseAt(id, track.time) })), models: S.irLedTracker.models().map((model) => ({ objectId: model.objectId, age: now - model.lastSeen, time: model.time, lastSeen: model.lastSeen, leds: model.leds.length, rigid: model.rigid, orientationAligned: model.orientationAligned, orientationKey: model.orientationKey })), cameras: S.cams.map((camera) => ({ key: camera.key, age: now - camera.irFrame?.time, time: camera.irFrame?.time, blocked: camera.irBlocked, raw: camera.irRaw?.blobs?.length || 0, groups: camera.irFrame?.tracks.map((q) => ({ id: q.id, center: q.center.slice(), centerMeasured: q.centerMeasured, points: q.points.length, memberships: q.memberships?.length || 0, leds: q.leds?.length || 0 })) })) });
    while (recent.length && now - recent[0].now > 2) recent.shift();
    for (const [objectId, track] of S.tracks) {
      const scene = S.demo.sceneAt(track.time - S.demo.startedAt - DEMO_LAG), truth = scene.find((object) => object.id === objectId);
      const emitters = IRCore.layout(S.settings.irLeds, S.settings.irDiameter).map((point) => C.add(truth.t, C.mulv(truth.R, point)));
      for (const led of track.leds || []) {
        assert(!all.has(led.id) || all.get(led.id) === objectId, 'a global LED ID never belongs to two objects'); all.set(led.id, objectId);
        const color = IRLedCore.color(led.id); assert(irLEDColor(led.id) === color && (!colors.has(led.id) || colors.get(led.id) === color), 'a numbered LED keeps one colour in every view'); colors.set(led.id, color);
        if (!led.observed || now - led.lastSeen > .15) continue;
        const nearest = emitters.map((point, index) => ({ index, error: C.norm(C.sub(led.p, point)) })).sort((a, b) => a.error - b.error);
        if (nearest[0].error > .006 || nearest[1].error - nearest[0].error < .003) continue;
        const physical = objectId + ':' + nearest[0].index;
        const failure = (kind) => ({ kind, recent, physical, previous: physicalIds.get(physical), previousPhysical: idPhysical.get(led.id), current: led.id, nearest, firstEvidence: physicalEvidence.get(physical), track, truth, sceneTime: track.time - S.demo.startedAt - DEMO_LAG, demoStartedAt: S.demo.startedAt, settings: { diameter: S.settings.irDiameter, count: S.settings.irLeds, imu: S.settings.irDemoImu, pose: S.settings.pose }, models: S.irLedTracker.models(), cameras: S.cams.map((camera) => ({ key: camera.key, T: camera.T, cam: camera.cam, frame: camera.irFrame })) });
        if (physicalIds.has(physical) && physicalIds.get(physical) !== led.id) window.irLedIdentityFailure = JSON.parse(JSON.stringify(failure('duplicate-physical-emitter')));
        assert(!physicalIds.has(physical) || physicalIds.get(physical) === led.id, `physical LED ${physical} retains its global ID (${physicalIds.get(physical)} became ${led.id}, ${(nearest[0].error * 1000).toFixed(2)} mm)`);
        if (idPhysical.has(led.id) && idPhysical.get(led.id) !== physical) window.irLedIdentityFailure = JSON.parse(JSON.stringify(failure('global-id-changed-emitter')));
        assert(!idPhysical.has(led.id) || idPhysical.get(led.id) === physical, `global LED ${led.id} never jumps to another physical emitter`);
        if (!physicalEvidence.has(physical)) physicalEvidence.set(physical, { id: led.id, p: led.p.slice(), time: track.time, pose: { t: track.pose.t.slice(), R: track.pose.R.slice() }, orientationSource: track.orientation?.source || null });
        physicalIds.set(physical, led.id); idPhysical.set(led.id, physical); mappedSamples++;
      }
      const ids = new Set((track.leds || []).map((led) => led.id));
      for (const link of track.links || []) {
        assert(ids.has(link.a) && ids.has(link.b), 'every rigid edge stays inside its own object');
        if (link.verified) verifiedLinks++;
      }
    }
    assert(new Set(colors.values()).size === colors.size, 'known global LED IDs have distinct colours');
    for (const camera of S.cams) for (const object of camera.irFrame?.tracks || []) {
      const ids = new Set(), indices = new Set();
      for (const led of object.leds || []) {
        assert(!ids.has(led.id) && !indices.has(led.index), 'one camera pixel cannot acquire two LED identities'); ids.add(led.id); indices.add(led.index);
        assert(object.points[led.index] && Math.hypot(...object.points[led.index].map((value, i) => value - led.point[i])) < 1e-9, 'camera LED identity refers to its actual detector point');
        const physical = idPhysical.get(led.id); if (!physical) continue;
        const [objectId, emitter] = physical.split(':').map(Number);
        assert(objectId === object.id, 'camera membership agrees with the global rigid object');
        const t = camera.irFrame.time - S.demo.startedAt - DEMO_LAG, truth = S.demo.sceneAt(t).find((body) => body.id === objectId);
        const local = IRCore.layout(S.settings.irLeds, S.settings.irDiameter)[emitter], world = C.add(truth.t, C.mulv(truth.R, local));
        const expected = C.project(camera.cam, C.mulv(C.tr3(DEMO.cams[camera.demo].R), C.sub(world, DEMO.cams[camera.demo].t)));
        const error = Math.hypot(expected[0] - led.point[0], expected[1] - led.point[1]); maxPixelError = Math.max(maxPixelError, error);
        if (error >= 4.5) window.irLedPixelFailure = { id: led.id, physical, camera: camera.key, objectId: object.id, time: camera.irFrame.time, point: led.point, expected, error, object, track: S.tracks.get(object.id), models: S.irLedTracker.models() };
        assert(error < 4.5, `camera LED ${led.id} matches its physical emitter (${error.toFixed(2)} px)`);
        if (!cameraIds.has(led.id)) cameraIds.set(led.id, new Set()); cameraIds.get(led.id).add(camera.key);
      }
    }
  };
  const sampleFor = async (duration, inspect) => { const end = performance.now() + duration; while (performance.now() < end) { check(); inspect?.(); await sleep(100); } };
  await sampleFor(1000);
  const ordinary = onIRSpheres;
  onIRSpheres = (camera, frame) => {
    // Reorder the worker's real detections without changing any camera measurement.
    const old = frame.blobs || [], order = old.map((_, index) => index).reverse(), inverse = new Map(order.map((index, next) => [index, next]));
    frame.blobs = order.map((index) => old[index]);
    for (const sphere of frame.spheres || []) {
      const points = sphere.points, pointOrder = points.map((_, index) => index).reverse();
      sphere.points = pointOrder.map((index) => points[index]);
      if (sphere.pointIndices) sphere.pointIndices = pointOrder.map((index) => inverse.get(sphere.pointIndices[index]));
    }
    permutedFrames++; ordinary(camera, frame);
  };
  await sampleFor(1700);
  assert(physicalIds.size >= 12 && [...cameraIds.values()].filter((cameras) => cameras.size >= 2).length >= 6, 'physical LED IDs agree across multiple cameras and permuted arrays');
  $('irDemoImu').checked = false; $('irDemoImu').dispatchEvent(new Event('change'));
  const imuOffAt = performance.now() / 1000, cameraOnlySamples = [];
  // Asynchronous camera arrivals can leave the final event with only one or
  // two triangulated points. Verify actual new 3D evidence during the window,
  // while check() continues enforcing identity on every sampled observation.
  await sampleFor(1000, () => {
    const objects = [...S.tracks].filter(([, track]) => !track.orientation && track.time > imuOffAt && track.leds.filter((led) => led.observed && led.triangulated && led.time > imuOffAt && led.lastSeen > imuOffAt).length >= 3).map(([id, track]) => ({ id, time: track.time }));
    if (objects.length >= 2) cameraOnlySamples.push(objects);
  });
  assert(cameraOnlySamples.length > 0, 'camera-only rigid models provide new independently triangulated LED identities during the IMU-off window');
  $('irDemoImu').checked = true; $('irDemoImu').dispatchEvent(new Event('change'));
  await until(() => [...S.tracks.values()].every((track) => track.orientation), 'paired IMU rotation resumes without relabelling LEDs');
  S.demo.occlusions.set(S.cams[0].demo, new Set([0])); await sleep(500); check();
  const hidden = irCameraObjects(S.cams[0]).find((object) => object.q.id === 0);
  assert(hidden && hidden.leds.length && hidden.leds.every((led) => !led.observed), 'camera 1 draws hidden LEDs as predictions with their existing IDs');
  assert([0, 1, 2].every((id) => performance.now() / 1000 - S.tracks.get(id).time < .3), 'other cameras maintain all objects during occlusion');
  S.demo.occlusions.clear(); await sampleFor(500);
  const known = new Set(S.tracks.get(0).leds.map((led) => led.id));
  for (const camera of S.cams) S.demo.occlusions.set(camera.demo, new Set([0])); await sleep(550);
  assert(S.tracks.get(0).leds.every((led) => irLEDStatus(led, performance.now() / 1000) === 'dormant'), 'fully hidden LEDs retain IDs and become dormant');
  S.demo.occlusions.clear();
  await until(() => S.tracks.get(0).leds.filter((led) => known.has(led.id) && led.observed).length >= 3, 'the original LED IDs recover after brief total occlusion');
  await sampleFor(500);
  const nearAt = performance.now() / 1000 - S.demo.startedAt, nearHalfGap = (S.settings.irDiameter + .004) / 2;
  S.demo.sceneOverride = (t, normal) => {
    const x = Math.max(0, Math.min(1, (t - nearAt) / 2.7)), blend = x * x * (3 - 2 * x);
    return normal.map((body) => body.id === 2 ? body : { ...body, t: body.t.map((value, i) => value + blend * ((i === 0 ? body.id === 0 ? -nearHalfGap : nearHalfGap : i === 1 ? .24 : 1.4) - value)) });
  };
  await sampleFor(3400);
  assert([0, 1, 2].every((id) => performance.now() / 1000 - S.tracks.get(id).time < .35), 'near-touching spheres remain separate rigid objects');
  for (const camera of S.cams) {
    const claimed = new Set();
    for (const object of camera.irFrame.tracks) for (const led of object.leds || []) {
      assert(!claimed.has(led.rawIndex), 'nearby rigid objects never share one raw camera spot'); claimed.add(led.rawIndex);
    }
  }
  // Smoothly return the genuine rendered objects before inspecting one rigid graph.
  const returnAt = performance.now() / 1000 - S.demo.startedAt;
  S.demo.sceneOverride = (t, normal) => {
    const x = Math.max(0, Math.min(1, (t - returnAt) / 2)), blend = x * x * (3 - 2 * x);
    return normal.map((body) => body.id === 2 ? body : { ...body, t: body.t.map((value, i) => (i === 0 ? body.id === 0 ? -nearHalfGap : nearHalfGap : i === 1 ? .24 : 1.4) * (1 - blend) + value * blend) });
  };
  await sampleFor(2400); S.demo.sceneOverride = null; onIRSpheres = ordinary;
  $('irFocus').value = '0'; $('irFocus').dispatchEvent(new Event('change')); draw3d();
  assert(S.irFocus === 0 && S.view.dist < .5 && irObjectVisible(0) && !irObjectVisible(1), 'focus mode enlarges only the selected rigid LED shape');
  const center = C.toView(S.tracks.get(0).pose).t, target = S.view.target.slice(), zoom = S.view.dist, yaw = S.view.yaw, pitch = S.view.pitch;
  await sleep(1100); draw3d();
  const movement = C.sub(C.toView(S.tracks.get(0).pose).t, center);
  assert(C.norm(C.sub(C.sub(S.view.target, target), movement)) < 1e-8, 'focused inspection follows controller motion while preserving the pan offset');
  $('resetViewBtn').click(); assert(S.view.dist < .5 && S.view.yaw === yaw && S.view.pitch === pitch, 'reset view retains physical focus and orbit orientation');
  let numericLabels=0;const fillText=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(text,...args){if(this.canvas===$('plot')&&/^\d+$/.test(String(text)))numericLabels++;return fillText.call(this,text,...args);};
  try{draw3d();}finally{CanvasRenderingContext2D.prototype.fillText=fillText;}
  assert(numericLabels===0, 'the focused 3D graph keeps LED identities out of active numeric labels');
  $('irLedDetails').open = true; renderIRLedLegend(); await sleep(150); renderIRLedLegend();
  assert($('irLedLegend').querySelectorAll('tr[data-object-id]').length===3&&$('irLedLegend').querySelectorAll('[data-trace-id]').length>=12&&!$('irLedLegend').querySelector('[data-led-id]'), 'the legend groups colored traces by object without displaying individual numeric IDs');
  assert(document.documentElement.scrollWidth <= innerWidth + 1, 'LED controls and legend fit the viewport');
  $('plot').scrollIntoView({ block: 'center' }); navigator.mediaDevices.getUserMedia = realCamera;
  return { passed: true, physicalLEDs: physicalIds.size, globalLEDs: colors.size, mappedSamples, crossCameraLEDs: [...cameraIds.values()].filter((cameras) => cameras.size > 1).length, cameraOnlySamples: cameraOnlySamples.length, verifiedLinks, permutedFrames, maxPixelError: +maxPixelError.toFixed(2), numericLEDLabels: numericLabels, focusZoom: +zoom.toFixed(3) };
})()
