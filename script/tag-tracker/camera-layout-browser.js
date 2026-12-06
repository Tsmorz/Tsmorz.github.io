// Real synthetic-camera tiles: adding/removing a view must not move the rest of the page.
// Run with task shot -- /tag-tracker/ --eval-file script/tag-tracker/camera-layout-browser.js
// and again with --phone. Set CAMERA_LAYOUT_BASELINE=true to report an unfixed layout.
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (fn, message, timeout = 18000) => {
    const end = performance.now() + timeout;
    while (!fn()) { if (performance.now() > end) throw Error(message); await sleep(40); }
  };
  const rounded = n => Math.round(n * 100) / 100;
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  stop(true); setMode('track');
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('Camera layout fixture must not open a physical camera'); };
  await listCameras(); await setMarkerTracking('ir');
  await until(() => S.ready, 'IR worker becomes ready');
  $('irDemo').click();
  await until(() => S.demo?.ir && S.cams.length === 3 && S.cams.every(camera => camera.video.videoWidth), 'three synthetic camera streams start');
  const cameras = S.cams.slice(), poses = cameras.map(camera => camera.T), savedArrange = S.arrange;
  const ready = S.ready, statusText = $('irStatus').textContent;
  // Drain detector work so independent tracking-status changes cannot contaminate the layout measurement.
  S.ready = false; await sleep(300);
  $('irLedDetails').open = false;
  const box = $('stages'), card = box.closest('.card');
  const sample = () => {
    const stageRect = box.getBoundingClientRect(), cardRect = card.getBoundingClientRect();
    return { top: rounded(stageRect.top + scrollY), height: rounded(stageRect.height), bottom: rounded(cardRect.bottom + scrollY), scrollHeight: document.documentElement.scrollHeight, scrollY: rounded(scrollY), width: rounded(stageRect.width) };
  };
  const show = async (count, full = false) => {
    S.cams = cameras.slice(0, count);
    cameras.forEach((camera, index) => { camera.el.hidden = index >= count; });
    box.classList.toggle('multi', count > 1);
    layoutTiles(); await sleep(70);
    const observed = sample(), stable = [];
    for (let step = 0; step < 4; step++) { layoutTiles(); await sleep(20); stable.push(sample()); }
    assert(stable.every(value => value.height === observed.height && value.width === observed.width), 'camera layout converges without ResizeObserver oscillation');
    for (const camera of S.cams) {
      const tile = camera.el.getBoundingClientRect(), aspect = camera.video.videoWidth / camera.video.videoHeight;
      assert(Math.abs(tile.width / tile.height - aspect) < .005, 'camera tiles preserve the source aspect ratio');
      assert(tile.left >= box.getBoundingClientRect().left - 1 && tile.right <= box.getBoundingClientRect().right + 1 && tile.top >= box.getBoundingClientRect().top - 1 && tile.bottom <= box.getBoundingClientRect().bottom + 1, 'camera tiles fit inside their viewport');
    }
    if (full) assert(Math.abs(box.getBoundingClientRect().height - innerHeight) <= 1, 'fullscreen camera viewport fills the window');
    return observed;
  };
  const changes = [];
  const pair = async (name, full = false) => {
    const three = await show(3, full), two = await show(2, full), restored = await show(3, full);
    changes.push({ name, three, two, restored, heightDelta: rounded(two.height - three.height), cardDelta: rounded(two.bottom - three.bottom), scrollDelta: two.scrollHeight - three.scrollHeight });
  };
  try {
    $('irStatus').textContent = TASK_DATA.marker_tracking.stereo.replace('{count}', 3);
    S.arrange = { mode: 'auto', tiles: {} };
    card.scrollIntoView({ block: 'start' }); await sleep(50);
    await pair('auto-placed');
    cameras.forEach(camera => { camera.T = null; });
    await pair('auto-unplaced');
    cameras.forEach((camera, index) => { camera.T = poses[index]; });
    S.arrange = { mode: 'custom', tiles: Object.fromEntries(cameras.map((camera, index) => [camera.key, { x: index === 2 ? 660 : index * 1320, y: index === 2 ? 760 : 0, w: 1280 }])) };
    await pair('custom');
    $('camsBox').classList.add('full'); paintCamsFull(); await sleep(70);
    await pair('fullscreen-custom', true);
    $('camsBox').classList.remove('full'); paintCamsFull();
    S.arrange = { mode: 'auto', tiles: {} }; await show(3);
    const statuses = [];
    for (const [name, text] of [
      ['two-cameras', TASK_DATA.marker_tracking.stereo.replace('{count}', 2)],
      ['three-cameras', TASK_DATA.marker_tracking.stereo.replace('{count}', 3)],
      ['waiting', TASK_DATA.marker_tracking.waiting],
      ['partial', TASK_DATA.marker_tracking.partial.replace('{active}', 2).replace('{total}', 3)],
      ['single-camera', TASK_DATA.marker_tracking.mono],
      ['bearing', TASK_DATA.marker_tracking.bearing],
      ['ambiguous', TASK_DATA.marker_tracking.uncertain],
    ]) {
      $('irStatus').textContent = text; await sleep(40); statuses.push({ name, ...sample(), statusHeight: rounded($('irStatus').getBoundingClientRect().height) });
    }
    const result = { passed: true, viewport: [innerWidth, innerHeight], changes, statuses };
    window.cameraLayoutFixture = result;
    if (!window.CAMERA_LAYOUT_BASELINE) {
      assert(changes.every(change => Math.abs(change.heightDelta) <= 1), 'two and three camera views keep a stable viewport height');
      assert(changes.filter(change => !change.name.startsWith('fullscreen')).every(change => Math.abs(change.cardDelta) <= 1 && Math.abs(change.scrollDelta) <= 1 && change.three.scrollY === change.two.scrollY && change.three.scrollY === change.restored.scrollY), 'camera count changes preserve the page anchor, scroll position and document height');
      assert(statuses.every(value => Math.abs(value.top - statuses[0].top) <= 1 && value.scrollHeight === statuses[0].scrollHeight && value.scrollY === statuses[0].scrollY), 'live IR status text keeps the camera and page anchors stable');
    }
    return result;
  } finally {
    S.cams = cameras; cameras.forEach((camera, index) => { camera.el.hidden = false; camera.T = poses[index]; });
    S.arrange = savedArrange; S.ready = ready; $('irStatus').textContent = statusText;
    $('camsBox').classList.remove('full'); paintCamsFull();
    navigator.mediaDevices.getUserMedia = realCamera;
    card.scrollIntoView({ block: 'start' });
  }
})()
