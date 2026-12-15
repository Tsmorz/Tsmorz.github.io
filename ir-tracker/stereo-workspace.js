(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), dialog = $('stereoDialog');
  if (!dialog || !window.P4Stereo || !window.StereoRig) return;
  dialog.innerHTML = `<div class="stereo-heading"><div><p class="eyebrow">TWO PERSPECTIVES</p><h2 id="stereoHeading">Stereo rig</h2></div><button type="button" class="button quiet square" id="stereoClose" aria-label="Close stereo setup">×</button></div>
    <div class="stereo-tabs" role="tablist" aria-label="Stereo setup"><button type="button" role="tab" id="stereoCalibrationTab" aria-selected="true" aria-controls="stereoCalibrationPane">Calibration</button><button type="button" role="tab" id="stereoTimingTab" aria-selected="false" aria-controls="stereoTimingPane">Timing</button></div>
    <div class="stereo-pair"><label>Left controls<select id="stereoLeft" aria-label="Left camera controls"></select></label><label>Right controls<select id="stereoRight" aria-label="Right camera controls"></select></label><button type="button" class="button" id="stereoCheck">Check pair</button></div>
    <p class="stereo-note">Assign controls to the matching USB pictures by hand. The browser cannot identify which serial port belongs to a webcam.</p>
    <section id="stereoCalibrationPane" role="tabpanel" aria-labelledby="stereoCalibrationTab">
      <div class="stereo-lenses"><div><span class="stereo-label">LEFT LENS</span><strong id="stereoLensLeft">Not checked</strong></div><div><span class="stereo-label">RIGHT LENS</span><strong id="stereoLensRight">Not checked</strong></div><button type="button" class="button quiet" id="stereoLensTools">Lens tools ↗</button></div>
      <div class="stereo-instructions"><p><b>01</b><span>Save a lens calibration for each camera in the Cameras tab. Open both USB pictures at matching sizes.</span></p><p><b>02</b><span>Fix the cameras in position. Show the same measured target to both, holding it still at each position.</span></p><p><b>03</b><span>Collect 8–24 varied views, solve, then export your rig. A geometry solve does not synchronize frames.</span></p></div>
      <div class="stereo-target-row"><label>Full target width · mm<input id="stereoBoardWidth" type="number" min="5.01" max="2000" step="0.01" placeholder="Measure the board" inputmode="decimal"></label><button type="button" class="button quiet" id="stereoTarget" disabled>Download target</button><span class="stereo-note">Measure across all squares; exclude the white margin. Use the SVG on another screen or print it without stretching.</span></div>
      <div class="stereo-collection"><div><span class="stereo-label">STILL VIEWS</span><strong id="stereoViews">0 <small>/ 8 minimum</small></strong></div><progress id="stereoProgress" value="0" max="8" aria-label="Stereo calibration views"></progress><span id="stereoBoardStatus" class="stereo-note">Check the pair before collecting.</span></div>
      <div class="stereo-actions"><button type="button" class="button primary" id="stereoStart">Collect views</button><button type="button" class="button quiet" id="stereoStop" disabled>Stop</button><button type="button" class="button" id="stereoSolve" disabled>Solve rig</button><button type="button" class="button quiet" id="stereoExport" disabled>Export rig</button><button type="button" class="button quiet" id="stereoImport">Import rig</button><input id="stereoImportFile" type="file" accept=".json,application/json" hidden></div>
      <p class="stereo-result" id="stereoRigResult"></p>
    </section>
    <section id="stereoTimingPane" role="tabpanel" aria-labelledby="stereoTimingTab" hidden>
      <div class="stereo-sync-status"><span class="status-pill warn">HARDWARE SYNC UNAVAILABLE</span><h3>Measure clocks from the Mac</h3><p>USB serial probes estimate each P4 clock against the Mac’s clock. They do not send a shared electrical edge or align sensor exposures.</p></div>
      <div class="stereo-timing-grid"><div><span class="stereo-label">LEFT ROUND TRIP / BOUND</span><strong id="stereoClockLeft">Not measured</strong></div><div><span class="stereo-label">RIGHT ROUND TRIP / BOUND</span><strong id="stereoClockRight">Not measured</strong></div><div><span class="stereo-label">CAPTURE PHASE ESTIMATE</span><strong id="stereoPhase">Unavailable</strong></div><div><span class="stereo-label">FRAME LOCK</span><strong>Not verified</strong></div></div>
      <button type="button" class="button" id="stereoMeasure">Measure timing</button><p class="stereo-note">Clock bounds include USB round-trip time and a drift allowance. Sensor/CSI timestamp error remains unmeasured. Video arrival times are not exposure timestamps.</p>
      <p class="stereo-sync-guidance">USB-only frame sync needs new firmware to use USB bus hardware timing, verify a shared clock domain, align capture phase, and preserve frame timestamps. That timing channel is not implemented yet. The console’s reset signals are not a camera trigger.</p>
    </section><p id="stereoMessage" class="message" role="status">Connect and sign in to two camera controls, then check their left/right assignments.</p>`;
  let records = [], busy = false, sampleTimer = null, actionGeneration = 0;
  const session = new P4Stereo.Session({math: Stereo, rigs: StereoRig, changed: render});
  const labels = (c) => c.state.identity?.name || `Camera ${c.state.identity?.device_id?.slice(-6) || 'disconnected'}`;
  function showMessage(message, bad = false) { $('stereoMessage').textContent = message; $('stereoMessage').classList.toggle('error', bad); }
  function refreshChoices() {
    records = window.P4Workspace?.cameras() || [];
    for (const [id, fallback] of [['stereoLeft', 0], ['stereoRight', 1]]) {
      const select = $(id), previous = select.value;
      select.replaceChildren(new Option('Choose camera controls…', ''));
      records.forEach((r) => { const identity = r.camera.state.identity; if (identity) select.add(new Option(`${labels(r.camera)} · ${identity.device_id.slice(-6).toUpperCase()}`, String(r.number))); });
      const next = [...select.options].some((o) => o.value === previous && previous) ? previous : records[fallback] ? String(records[fallback].number) : '';
      select.value = next;
    }
  }
  function pair() {
    return ['stereoLeft', 'stereoRight'].map((id) => records.find((r) => String(r.number) === $(id).value)?.camera).filter(Boolean);
  }
  async function bound() {
    const cameras = pair();
    if (cameras.length !== 2 || cameras.some((c, i) => c !== session.cameras[i] || c.epoch !== session.epochs[i])) await session.assign(cameras);
    else session.current(session.generation);
  }
  async function action(run) {
    if (busy) return;
    const generation = actionGeneration;
    busy = true; showMessage('Working…'); render();
    try { await bound(); await run(); if (generation === actionGeneration) showMessage(session.state.message || 'Both cameras checked. Choose a measured target width to collect views.'); }
    catch (error) { if (generation === actionGeneration) showMessage(error.message, true); }
    finally { busy = false; render(); }
  }
  function render() {
    if (!$('stereoViews')) return;
    const state = session.state, collecting = session.watching, solving = state.phase === 'solving';
    const disabled = busy || collecting || solving;
    for (const id of ['stereoLeft', 'stereoRight', 'stereoCheck', 'stereoStart', 'stereoImport', 'stereoBoardWidth', 'stereoLensTools']) $(id).disabled = disabled;
    $('stereoStop').disabled = !collecting || busy;
    $('stereoSolve').disabled = busy || solving || state.views.length < P4Stereo.MIN_VIEWS;
    $('stereoExport').disabled = busy || !state.rig;
    $('stereoTarget').disabled = busy || !state.calib[0]?.board;
    $('stereoMeasure').disabled = busy || solving || collecting;
    $('stereoViews').replaceChildren(document.createTextNode(String(state.views.length) + ' '), Object.assign(document.createElement('small'), {textContent: '/ 8 minimum'}));
    $('stereoProgress').value = Math.min(8, state.views.length);
    state.calib.forEach((c, i) => { const lens = c?.lens; $(`stereoLens${i ? 'Right' : 'Left'}`).textContent = P4Stereo.lensOK(lens) ? `${lens.w} × ${lens.h} · saved` : 'Needs lens calibration'; });
    $('stereoBoardStatus').textContent = collecting ? state.calib.map((c, i) => `${i ? 'R' : 'L'}: ${c?.seen ? c.corners + ' corners' : 'find target'}`).join(' · ') : 'Static target collection over USB serial.';
    if (collecting) showMessage(state.message);
    const rig = state.rig;
    $('stereoRigResult').textContent = rig ? `${Math.round(rig.baseline)} mm baseline · ${rig.rms.toFixed(2)} px fit · ${rig.check == null ? 'no held-out check' : rig.check.toFixed(2) + ' px held-out check'} · ${rig.views} views${(rig.check ?? rig.rms) >= 1 ? ' · collect a better set before relying on depth' : ''}` : '';
    renderTiming();
  }
  function renderTiming() {
    const now = performance.now(), clocks = session.clocks.map((c) => c.estimate(now));
    clocks.forEach((c, i) => { $(`stereoClock${i ? 'Right' : 'Left'}`).textContent = c ? `${c.rttMs.toFixed(1)} ms / ±${c.errorMs.toFixed(1)} ms${c.ageMs > 3000 ? ' · aging' : ''}` : 'Not measured / stale'; });
    const phase = P4Stereo.phaseEstimate(clocks);
    $('stereoPhase').textContent = phase.reason || `${phase.valueMs.toFixed(2)} ms · clock bound ±${phase.clockErrorMs.toFixed(1)} ms`;
  }
  async function sample() {
    clearTimeout(sampleTimer);
    if (!session.watching || !dialog.open) return;
    try { await session.sample(); }
    catch (error) { showMessage(error.message, true); }
    if (session.watching && dialog.open) sampleTimer = setTimeout(sample, 350);
  }
  async function stop() { clearTimeout(sampleTimer); ++actionGeneration; await session.stop(); }
  $('stereoSetup').addEventListener('click', () => { refreshChoices(); dialog.showModal(); render(); });
  $('stereoClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { void stop(); });
  window.addEventListener('pagehide', () => { void stop(); });
  for (const id of ['stereoLeft', 'stereoRight']) $(id).addEventListener('change', () => {
    void stop().then(() => { session.cameras = []; session.state.calib = []; session.state.rig = null; session.state.views = []; session.clocks = [new P4Stereo.Clock(), new P4Stereo.Clock()]; render(); showMessage('Check the new pair before collecting.'); });
  });
  $('stereoCheck').addEventListener('click', () => action(async () => { await session.inspect(); await session.measure(); }));
  $('stereoMeasure').addEventListener('click', () => action(() => session.measure()));
  $('stereoStart').addEventListener('click', () => action(async () => { await session.start(Number($('stereoBoardWidth').value)); void sample(); }));
  $('stereoStop').addEventListener('click', () => { void stop().then(() => { showMessage('Collection stopped. Views remain in this tab.'); render(); }); });
  $('stereoSolve').addEventListener('click', () => action(() => session.solve()));
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], {type})), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('stereoExport').addEventListener('click', () => { if (session.state.rig) download('p4-ir-stereo.json', JSON.stringify(session.state.rig, null, 2), 'application/json'); });
  $('stereoImport').addEventListener('click', () => $('stereoImportFile').click());
  $('stereoImportFile').addEventListener('change', () => {
    const file = $('stereoImportFile').files[0]; $('stereoImportFile').value = '';
    if (file) void action(async () => { if (file.size > 65536) throw new Error('Choose a rig smaller than 64 KB.'); await session.importRig(await file.text()); });
  });
  $('stereoTarget').addEventListener('click', () => {
    const board = session.state.calib[0]?.board;
    if (!board || !Number.isInteger(board.cols) || board.cols < 3 || board.cols > 30 || !Number.isInteger(board.rows) || board.rows < 3 || board.rows > 30 || !Array.isArray(board.codes) || board.codes.length !== Math.floor(board.cols * board.rows / 2) || !board.codes.every((c) => Number.isInteger(c) && c >= 0 && c <= 65535) || !(board.marker > 0 && board.marker < 1)) return showMessage('The camera target is invalid.', true);
    const rects = boardRects(board), rect = ([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    download('p4-ir-stereo-target.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.5 -0.5 ${board.cols + 1} ${board.rows + 1}" width="${(board.cols + 1) * 30}mm" height="${(board.rows + 1) * 30}mm"><rect x="-0.5" y="-0.5" width="${board.cols + 1}" height="${board.rows + 1}" fill="white"/><g fill="black">${rects.black.map(rect).join('')}</g><g fill="white">${rects.white.map(rect).join('')}</g></svg>`, 'image/svg+xml');
  });
  $('stereoLensTools').addEventListener('click', () => { dialog.close(); $('cameraToolsTab').click(); });
  const tabs = ['stereoCalibration', 'stereoTiming'];
  tabs.forEach((name, index) => {
    $(name + 'Tab').addEventListener('click', () => tabs.forEach((other) => { const active = name === other; $(other + 'Tab').setAttribute('aria-selected', String(active)); $(other + 'Tab').tabIndex = active ? 0 : -1; $(other + 'Pane').hidden = !active; }));
    $(name + 'Tab').addEventListener('keydown', (event) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index; $(tabs[next] + 'Tab').click(); $(tabs[next] + 'Tab').focus(); } });
  });
  $('stereoTimingTab').tabIndex = -1;
  setInterval(() => { if (dialog.open) renderTiming(); }, 1000);
})();
