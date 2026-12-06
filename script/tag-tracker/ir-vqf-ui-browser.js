// VQF/capture setup with genuine encoded packets and no physical camera/device.
// task shot -- /tag-tracker/ --eval-file script/tag-tracker/ir-vqf-ui-browser.js
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); stop(true); setMode('track');
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('VQF setup fixture must not open a physical camera'); };
  await setMarkerTracking('ir'); S.settings.irControllers = 3; paintIRTracking();
  const board = newBoard('DE01', 'Packet demo · VQF body', { transport: 'esb', state: 'live', track: null, use: false });
  board.info = { gyroDpsPerLsb: 1, accelGPerLsb: .001, imuRateHz: 200 };
  const capture = newBoard('DE01', 'Packet demo · raw capture', { transport: 'capture', state: 'live', track: null, use: false, hapticSide: '-1', captureControl: new CaptureOrientation.Control(), motion: { at: performance.now(), ready: false, calibrationS: 0 } });
  let seq = 0, timer = null; const started = performance.now();
  const feed = () => {
    const elapsed = (performance.now() - started) / 1000, angle = .2 * Math.sin(elapsed), q = C.quatOf(C.rodrigues([0, 0, angle]));
    onBatch(board, C.encodeImuBatch(++seq, [0, 0, 0], [{ tUs: Math.round(2000000 + elapsed * 1e6), gyro: [0, 0, Math.round(.2 * Math.cos(elapsed) * 180 / Math.PI)], accel: [0, 0, 1000], q, rest: false }]), performance.now() / 1000);
  };
  const row = () => $('irCaptureBoards').querySelector('[data-ir-board="esb:DE01"]');
  const assign = id => { const select = row().querySelector('[data-ir-hand]'); select.value = String(id); select.dispatchEvent(new Event('change')); };
  feed(); renderIRCapture(true); $('irCapturePanel').open = true;
  assert($('irVQFBleConnect') && $('irVQFSerialConnect') && $('irCaptureConnect'), 'VQF BLE, VQF USB/ESB and raw capture have separate user-triggered connect controls');
  assert($('irCaptureBoards').querySelectorAll('[data-ir-board]').length === 2 && $('irCaptureBoards').querySelector('[data-ir-board="capture:DE01"]'), 'colliding VQF/capture IDs have independently addressed setup rows');
  assert([...row().querySelector('[data-ir-hand]').options].some(option => option.value === '2'), 'VQF can be assigned to the body marker');
  assign(2); assert(board.track === 2 && board.use && !board.irVQFNeutral && capture.hapticSide === '-1', 'body assignment enables VQF without silently centering or changing the raw capture wrist');
  feed(); row().querySelector('[data-ir-zero]').click();
  assert(board.irVQFNeutral?.id === 2 && irVQFBoardStatus(board).state === 'live', 'explicit Set neutral centers the body marker from real decoded VQF packets');
  let paired = irPoseAt(2, board.irVQFLastSample.t);
  assert(paired?.source === 'vqf-imu:DE01' && paired.rate?.source === 'vqf-bias-corrected-gyro' && paired.rate.bodyW.every(Number.isFinite), 'body marker exports a paired VQF orientation and measured gyro rather than a quaternion-derived rate');
  const neutral = board.irVQFNeutral; await sleep(130); renderIRCapture(true);
  assert(irVQFBoardStatus(board).state === 'stale' && row().querySelector('[data-ir-state]').textContent === TASK_DATA.marker_tracking.capture.vqf_status.stale && !irPoseAt(2, board.irVQFLastSample.t), 'stale VQF samples display their status and cannot supply a fresh paired orientation');
  seq += 5; feed(); renderIRCapture(true);
  assert(board.irVQFNeutral === neutral && irVQFBoardStatus(board).state === 'live', 'forward packet loss recovers fresh VQF data without falsely expiring the explicit neutral');
  let use = row().querySelector('[data-ir-use]'); use.checked = false; use.dispatchEvent(new Event('change'));
  assert(!board.use && !board.irVQFNeutral && irVQFBoardStatus(board).state === 'disabled', 'disabling the VQF input explicitly clears its neutral');
  use = row().querySelector('[data-ir-use]'); use.checked = true; use.dispatchEvent(new Event('change')); feed(); row().querySelector('[data-ir-zero]').click();
  assign(0); assert(board.track === 0 && !board.irVQFNeutral && capture.hapticSide === '-1', 'changing VQF assignment invalidates its old body neutral without changing a different transport');
  assign(2); feed(); row().querySelector('[data-ir-zero]').click();
  assert(board.irVQFNeutral?.id === 2 && $('irCaptureStatus').textContent.includes(TASK_DATA.marker_tracking.names[2]), 'VQF body assignment and neutral feedback remain visible in the setup panel');
  timer = setInterval(feed, 20); window.irVQFUIFixtureStop = () => clearInterval(timer);
  renderIRCapture(true); assert(S.cams.length === 0 && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1, 'setup works without a camera and its controls fit the viewport');
  $('irCapturePanel').scrollIntoView({ block: 'start' }); scrollBy(0, -document.querySelector('.topbar').getBoundingClientRect().height - 12);
  navigator.mediaDevices.getUserMedia = realCamera;
  paired = irPoseAt(2, board.irVQFLastSample.t);
  return { passed: true, viewport: [innerWidth, innerHeight], bodyTrack: board.track, vqfState: irVQFBoardStatus(board).state, pairedSource: paired?.source, measuredRateSource: paired?.rate?.source, independentRows: $('irCaptureBoards').querySelectorAll('[data-ir-board]').length, cameras: S.cams.length };
})()
