(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cameras = new Map();
  let nextCamera = 0, choosing = false;
  const settingNames = ['mode', 'fps', 'exposure_us', 'gain', 'threshold', 'min_area', 'max_area', 'min_contrast', 'hflip'];
  const labels = {mode: 'Picture size', fps: 'Capture rate · 0 = fastest', exposure_us: 'Exposure · µs', gain: 'Gain step', threshold: 'Brightness threshold', min_area: 'Smallest blob · px', max_area: 'Largest blob · px', min_contrast: 'Minimum contrast', hflip: 'Mirror picture'};
  const text = (value, fallback = '—') => value === undefined || value === null || !Number.isFinite(Number(value)) ? fallback : String(value);
  const age = (microseconds) => !Number.isFinite(microseconds) || microseconds < 0 ? '—' : microseconds < 1000000 ? `${Math.round(microseconds / 1000)} ms` : `${(microseconds / 1000000).toFixed(1)} s`;
  const byId = (v, id) => String(v?.object_id || '').toLowerCase() === String(id || '').toLowerCase();
  function message(value, bad = false) { $('connectionMessage').textContent = value; $('connectionMessage').hidden = !value; $('connectionMessage').className = `notice${bad ? ' error' : ''}`; }
  function node(tag, className = '', value = '') { const el = document.createElement(tag); if (className) el.className = className; if (value) el.textContent = value; return el; }
  function pill(el, value, kind = '') { el.textContent = value; el.classList.add('status-pill'); el.classList.remove('good', 'warn', 'bad'); if (kind) el.classList.add(kind); }
  function name(state) { return state.identity?.name || (state.identity ? `Camera ${state.identity.device_id.slice(-6)}` : 'Checking camera…'); }
  function isFresh(state) { return state.phase === 'connected' && state.status && Date.now() - state.seenAt < 6000; }
  function notice(record, error) { record.camera.state.message = error.message || String(error); render(record); }
  function buildCard(record) {
    const card = node('article', 'camera-card'); card.dataset.camera = String(record.number);
    card.innerHTML = '<div class="camera-head"><div><h3 class="camera-title"></h3><p class="camera-id"></p></div><div class="camera-head-actions"><span class="camera-state status-pill">CONNECTING</span><button type="button" class="button small reconnect-camera" hidden>Reconnect</button><button type="button" class="disconnect-camera" aria-label="Disconnect camera" title="Disconnect camera">×</button></div></div><div class="camera-readouts"><dl><dt>Capture</dt><dd class="capture-fps">—</dd></dl><dl><dt>Picture</dt><dd class="capture-size">—</dd></dl><dl><dt>Exposure</dt><dd class="capture-exposure">—</dd></dl></div><form class="password-form" hidden><label>Camera password</label><div class="password-line"><input type="password" name="token" maxlength="64" autocomplete="off" required aria-label="Camera password"><button type="submit" class="button small">Sign in</button></div><p>Used for this camera only. Kept in memory for sign-in.</p></form><div class="priority-panel"><div class="priority-line"><div><h4>Prioritize IMU radio</h4><p>Pause camera WiFi. Keep USB controls and capture.</p></div><button type="button" class="wifi-toggle" aria-pressed="false" disabled>OFF</button></div><p class="priority-status">Connect and sign in to start a tracking session.</p></div><details class="settings-details"><summary>Camera settings</summary><form class="settings-form"><p class="setting-note">Settings appear after sign-in.</p></form></details><p class="camera-message message" role="status"></p>';
    record.card = card;
    record.el = (selector) => card.querySelector(selector);
    record.el('.password-form').addEventListener('submit', async (event) => {
      event.preventDefault(); const input = record.el('input[name=token]'); const token = input.value; input.value = '';
      try { await record.camera.signIn(token); } catch (error) { notice(record, error); }
    });
    record.el('.wifi-toggle').addEventListener('click', async () => {
      const state = record.camera.state; const off = !(state.priority || state.status?.wifi?.requested || state.status?.wifi?.off);
      try { await record.camera.wifi(off); } catch (error) { notice(record, error); }
    });
    record.el('.reconnect-camera').addEventListener('click', () => { void reconnectControls(record).catch(() => {}); });
    record.el('.disconnect-camera').addEventListener('click', async () => {
      await record.camera.disconnect(); cameras.delete(record.port); card.remove(); updateWorkspace();
    });
    record.el('.settings-form').addEventListener('submit', (event) => event.preventDefault());
    $('cameraList').append(card); return card;
  }
  function renderSettings(record) {
    const state = record.camera.state, schema = state.settings;
    const signature = JSON.stringify(schema);
    if (signature !== record.settingsSignature) {
      record.settingsSignature = signature;
      const form = record.el('.settings-form'); form.replaceChildren();
      if (!schema?.settings?.length) { form.append(node('p', 'setting-note', 'Settings appear after sign-in.')); }
      else {
        for (const key of settingNames) {
          const setting = schema.settings.find((s) => s.name === key);
          if (!setting || !Number.isInteger(setting.min) || !Number.isInteger(setting.max) || !Number.isInteger(setting.value)) continue;
          const row = node('div', 'setting-row'), label = node('label', '', labels[key]), id = `camera-${record.number}-${key}`;
          label.htmlFor = id;
          let input;
          if (key === 'mode' || key === 'hflip') {
            input = node('select');
            const options = key === 'mode' ? (schema.modes || []).map((m, i) => [i, `${m.w} × ${m.h}`]) : [[0, 'Off'], [1, 'On']];
            for (const [value, words] of options) { if (value < setting.min || value > setting.max) continue; const option = node('option', '', words); option.value = String(value); input.append(option); }
          } else {
            input = node('input'); input.type = 'number'; input.min = String(setting.min); input.max = String(setting.max); input.step = '1'; input.inputMode = 'numeric';
          }
          input.id = id; input.name = key; input.value = String(setting.value); input.setAttribute('aria-label', labels[key]);
          const save = node('button', 'button small save-setting', 'Set'); save.type = 'button'; save.setAttribute('aria-label', `Set ${labels[key]}`);
          save.addEventListener('click', async () => {
            if (!input.reportValidity()) return;
            try { await record.camera.set(key, Number(input.value)); } catch (error) { notice(record, error); }
          });
          row.append(label, input, save); form.append(row);
        }
        form.append(node('p', 'setting-note', 'Values come from this camera. Webcam streaming can choose a different picture size and rate. Settings are persisted by the camera after applying.'));
      }
    }
    const canEdit = record.camera.canEdit() && record.camera.supported('set');
    record.el('.settings-form').querySelectorAll('input,select,button').forEach((el) => { el.disabled = !canEdit; });
  }
  function render(record) {
    if (!record.card) return;
    const state = record.camera.state, fresh = isFresh(state), camera = fresh ? state.status.camera : null;
    record.el('.camera-title').textContent = name(state);
    record.el('.camera-id').textContent = state.identity ? state.identity.device_id.toUpperCase() : 'USB SERIAL';
    record.card.dataset.phase = state.phase;
    pill(record.el('.camera-state'), state.phase === 'connecting' ? 'CONNECTING' : state.phase === 'disconnecting' ? 'CLOSING' : state.phase !== 'connected' ? 'DISCONNECTED' : !fresh ? 'STALE' : !state.authenticated ? 'LOCKED' : 'USB CONNECTED', fresh && state.authenticated ? 'good' : 'warn');
    record.el('.capture-fps').textContent = camera && Number.isFinite(camera.fps) ? `${camera.fps} fps` : '—';
    record.el('.capture-size').textContent = camera && camera.state === 'ok' ? `${text(camera.width)}×${text(camera.height)}` : camera?.state || '—';
    record.el('.capture-exposure').textContent = camera && Number.isFinite(camera.exposure_us) ? `${camera.exposure_us} µs` : '—';
    record.el('.password-form').hidden = state.phase !== 'connected' || state.authenticated || !state.authRequired;
    record.el('.password-form button').disabled = state.busy;
    record.el('input[name=token]').disabled = state.busy;
    const toggle = record.el('.wifi-toggle'), wifi = state.status?.wifi, session = state.status?.session;
    const wanted = !!(state.priority || (fresh && (wifi?.requested || wifi?.off)));
    toggle.setAttribute('aria-pressed', String(wanted)); toggle.textContent = wanted ? 'ON' : 'OFF'; toggle.disabled = !record.camera.canEdit() || !record.camera.supported('wifi');
    const note = record.el('.priority-status'); note.className = 'priority-status';
    if (!fresh) note.textContent = 'No current camera status. An interrupted session expires and restores WiFi automatically.';
    else if (!state.authenticated) note.textContent = state.authRequired ? 'Sign in to start a tracking session.' : 'Set a camera password over WiFi before starting a session.';
    else if (session?.error || session?.state === 'error' || wifi?.error) { note.textContent = session.error || `The camera could not change WiFi mode (error ${wifi.error}).`; note.classList.add('warn'); }
    else if (wifi?.off === true && session?.state === 'active') { note.textContent = 'WiFi is off · IMU radio and capture remain active. USB is keeping this session alive.'; note.classList.add('good'); }
    else if (session?.state === 'restoring' || wifi?.off === true) { note.textContent = 'Restoring WiFi…'; note.classList.add('warn'); }
    else if (session?.state === 'starting' || wifi?.requested === true || state.priority) { note.textContent = 'Waiting for the camera to confirm WiFi is off…'; note.classList.add('warn'); }
    else note.textContent = 'Camera WiFi is on. Enable to give IMU traffic priority.';
    const msg = record.el('.camera-message'); msg.textContent = state.message; msg.className = `camera-message message${state.phase === 'disconnected' ? ' bad' : ''}`;
    record.el('.disconnect-camera').disabled = state.phase === 'disconnecting' || record.camera.updating;
    const reconnect = record.el('.reconnect-camera'); reconnect.hidden = state.phase !== 'disconnected';
    reconnect.textContent = record.reconnecting ? 'Reconnecting…' : 'Reconnect'; reconnect.setAttribute('aria-label', `Reconnect ${name(state)}`);
    reconnect.disabled = !!(record.reconnecting || record.camera.updating || record.camera.audioStreaming || state.busy || !window.isSecureContext || !navigator.serial);
    renderSettings(record); updateWorkspace();
  }
  const deviceCards = new P4WorkspaceUI.KeyedList($('deviceList'), {key: (model) => model.key,
    create: () => P4WorkspaceUI.createDeviceCard(document), update: P4WorkspaceUI.paintDeviceCard});
  function updateWorkspace() {
    const records = [...cameras.values()], connected = records.filter((r) => r.camera.state.phase === 'connected');
    $('cameraCount').textContent = `${connected.length} CONTROLS CONNECTED`; $('camerasEmpty').hidden = records.length > 0;
    const models = [];
    for (const record of records) {
      const state = record.camera.state;
      if (!state.authenticated || !isFresh(state)) continue;
      for (const object of state.objects) {
        if (!object.enrolled || !/^[0-9a-f]{16}$/i.test(object.object_id || '')) continue;
        const tag = state.tags[object.object_id], pose = state.poses.find((v) => byId(v, object.object_id));
        const elapsed = tag ? Math.max(0, Date.now() - tag.seenAt) : 0;
        const telemetry = tag?.telemetry, sampleAge = Number.isFinite(telemetry?.age_us) ? telemetry.age_us + elapsed * 1000 : NaN;
        const live = tag && telemetry?.state === 'live' && sampleAge <= 250000;
        const position = Array.isArray(pose?.pos_mm) && pose.pos_mm.length === 3 && pose.pos_mm.every(Number.isFinite) ? pose.pos_mm.map((v) => v.toFixed(1)).join(', ') : '';
        models.push({key: record.number + ':' + object.object_id.toLowerCase(), camera: record.number, objectId: object.object_id.toLowerCase(),
          title: object.label || `IMU ${String(object.device_id).slice(-6)}`, owner: name(state), live: !!live,
          badge: live ? 'FRESH SAMPLE' : tag ? 'LAST CHECK' : 'WAITING',
          rate: tag && elapsed < 6000 && Number.isFinite(telemetry?.rate_hz) ? `${telemetry.rate_hz.toFixed(1)} Hz` : '—', age: age(sampleAge),
          declared: Number.isFinite(object.max_imu_hz) ? `${object.max_imu_hz} Hz` : '—',
          radio: tag?.radio?.admitted === false ? 'Radio admission: waiting for available budget' : tag?.radio?.clock === 'ready' ? 'Clock: matched' : 'Clock: waiting',
          tracking: `Tracking: ${pose?.state || 'waiting'}`, position: position ? `Position: ${position} mm` : '', device: `Device ${String(object.device_id || '').toUpperCase()}`});
      }
    }
    deviceCards.render(models); $('devicesEmpty').hidden = models.length > 0;
    document.dispatchEvent(new CustomEvent('p4-workspacechange'));
  }
  const connections = new P4WorkspaceUI.CameraConnections({records: cameras,
    create(port) {
      const record = {port, number: ++nextCamera, card: null, settingsSignature: null};
      record.camera = new P4Serial.Camera({changed: () => render(record)}); buildCard(record); return record;
    }, changed: (record) => render(record)});
  async function reconnectControls(record) {
    message('');
    try { return await connections.open(record.port); }
    catch (error) { notice(record, error); message(error.message, true); throw error; }
  }
  async function connectControls() {
    if (choosing) return;
    choosing = true; $('connectCamera').disabled = true; message('');
    try {
      if (!window.isSecureContext || !navigator.serial) throw new Error('Open this page over HTTPS or localhost in desktop Chrome or Edge to connect a serial device.');
      const port = await navigator.serial.requestPort();
      const existing = cameras.get(port);
      try { return await connections.open(port); }
      catch (error) { if (existing) notice(existing, error); throw error; }
    } catch (error) { if (error.name !== 'NotFoundError' && error.name !== 'AbortError') { message(error.message, true); throw error; } return null; }
    finally { choosing = false; $('connectCamera').disabled = !navigator.serial || !window.isSecureContext; }
  }
  $('connectCamera').addEventListener('click', () => { void connectControls().catch(() => {}); });
  if (navigator.serial) navigator.serial.addEventListener('disconnect', (event) => { const record = cameras.get(event.target || event.port); if (record) void record.camera.transport.close(new Error('USB disconnected. WiFi returns when the session expires.')); });
  function themeLabel() { $('themeToggle').setAttribute('aria-label', `Switch to ${document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'} theme`); }
  function saveAppearance(type, value) { let storage; try { storage = localStorage; } catch (_) {} P4Appearance.save(storage, type, value); }
  function reviewUrl() { const url = new URL(location.href); if (url.searchParams.has('style')) url.searchParams.set('style', document.documentElement.dataset.style); if (url.searchParams.has('theme')) url.searchParams.set('theme', document.documentElement.dataset.theme); history.replaceState(null, '', url.href); }
  $('themeToggle').addEventListener('click', () => { const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; saveAppearance('theme', theme); themeLabel(); reviewUrl(); }); themeLabel();
  const previewIds = {
    left: {video: 'previewVideo', frame: 'viewfinder', cell: 'previewLeftCell', empty: 'previewEmpty', size: 'previewSize', rate: 'previewRate', select: 'webcamSelect', connect: 'connectWebcam', rotate: 'rotateLeftWebcam', mirror: 'mirrorLeftWebcam'},
    right: {video: 'previewRightVideo', frame: 'viewfinderRight', cell: 'previewRightCell', empty: 'previewRightEmpty', size: 'previewRightSize', rate: 'previewRightRate', select: 'webcamRightSelect', connect: 'connectRightWebcam', rotate: 'rotateRightWebcam', mirror: 'mirrorRightWebcam'}
  };
  const previewRotation = {}, previewMirror = {};
  for (const [side, ids] of Object.entries(previewIds)) {
    let saved; try { saved = localStorage.getItem('p4-preview-rotation-' + side); previewMirror[side] = localStorage.getItem('p4-preview-mirror-' + side) === '1'; } catch (_) {}
    previewRotation[side] = P4PictureView.normalize(Number(saved));
    $(ids.rotate).addEventListener('click', () => {
      previewRotation[side] = P4PictureView.normalize(previewRotation[side] + 1);
      try { localStorage.setItem('p4-preview-rotation-' + side, String(previewRotation[side])); } catch (_) {}
      resizePreview();
    });
    $(ids.mirror).addEventListener('click', () => {
      previewMirror[side] = !previewMirror[side];
      try { localStorage.setItem('p4-preview-mirror-' + side, previewMirror[side] ? '1' : '0'); } catch (_) {}
      resizePreview();
    });
  }
  const stereoPreview = () => $('previewMode').value === 'stereo';
  const webcams = new P4Webcams.Sessions({mediaDevices: navigator.mediaDevices, changed: renderPreviews});
  function stopVideo() {
    webcams.stopAll();
    if ([$('viewfinder'), $('previewStage')].includes(document.fullscreenElement)) void document.exitFullscreen().catch(() => {});
  }
  window.P4Workspace = {connect: connectControls, cameras: () => [...cameras.values()], stopWebcam: stopVideo, previewSessions: () => webcams, previewMode: () => $('previewMode').value};
  function renderPreviews() {
    const stereo = stereoPreview();
    let live = 0, pending = 0;
    for (const [side, ids] of Object.entries(previewIds)) {
      const state = webcams.state(side), video = $(ids.video), frame = $(ids.frame), track = state.stream?.getVideoTracks()[0], settings = track?.getSettings?.() || {};
      if (state.stream) live++;
      if (state.phase === 'opening') pending++;
      if (video.srcObject !== state.stream) {
        video.srcObject = state.stream;
        if (state.stream) {
          const stream = state.stream;
          void video.play().catch((error) => { if (webcams.state(side).stream === stream) webcams.stop(side, error.message); });
        }
      }
      video.hidden = !state.stream; $(ids.empty).hidden = !!state.stream;
      frame.classList.toggle('has-video', !!state.stream);
      const device = [...$(ids.select).options].find((option) => option.value === (settings.deviceId || state.requested));
      frame.classList.toggle('ir-camera', !!state.stream && P4Webcams.isInfraredCamera(track?.label || device?.textContent));
      if (!state.stream) { frame.style.removeProperty('--preview-aspect'); frame.style.removeProperty('--preview-native-aspect'); frame.style.removeProperty('--preview-width'); frame.style.removeProperty('--preview-height'); }
      $(ids.size).textContent = settings.width && settings.height ? `${settings.width} × ${settings.height}` : side === 'right' ? 'RIGHT CAMERA' : 'USB WEBCAM';
      $(ids.rate).textContent = state.phase === 'opening' ? 'OPENING…' : state.stream ? (Number.isFinite(settings.frameRate) ? `${settings.frameRate.toFixed(0)} FPS REQUESTED` : 'LIVE VIDEO') : side === 'right' ? 'NOT CONNECTED' : 'MJPEG';
      $(ids.connect).disabled = !navigator.mediaDevices?.getUserMedia || state.phase === 'opening';
      $(ids.connect).textContent = state.stream ? 'Reconnect' : state.phase === 'opening' ? 'Opening…' : stereo ? 'Connect' : 'Connect webcam';
      $(ids.connect).setAttribute('aria-label', `${state.stream ? 'Reconnect' : 'Connect'} ${side} webcam`);
      $(ids.rotate).disabled = !state.stream;
      $(ids.mirror).disabled = !state.stream;
    }
    $('stopWebcam').hidden = !(live || pending); $('stopWebcam').textContent = stereo ? 'Stop both' : 'Stop';
    $('stopLeftWebcam').disabled = !webcams.state('left').stream && webcams.state('left').phase !== 'opening';
    $('stopRightWebcam').disabled = !webcams.state('right').stream && webcams.state('right').phase !== 'opening';
    $('previewFullscreen').disabled = !live || !document.fullscreenEnabled;
    pill($('previewState'), stereo ? `${live} / 2 WEBCAMS OPEN` : live ? 'WEBCAM OPEN' : pending ? 'OPENING…' : 'NOT CONNECTED', stereo ? live === 2 ? 'good' : 'warn' : live ? 'good' : '');
    $('webcamNote').textContent = stereo ? 'Left and right are separate USB previews. Stereo setup checks calibration and capture timing; browser video arrival does not prove synchronized exposures.' : webcams.state('left').stream ? `${webcams.state('left').stream.getVideoTracks()[0]?.label || 'Selected webcam'} · Video is selected separately from serial. No synchronized overlays are applied.` : 'For the picture, use the 4-pin USB connection and choose P4 IR Camera. Camera controls connect separately over USB-C.';
    const errors = [...webcams.slots.values()].map((state) => state.error).filter(Boolean);
    $('webcamMessage').textContent = errors.join(' '); $('webcamMessage').className = 'message' + (errors.length ? ' bad' : '');
    resizePreview();
    document.dispatchEvent(new CustomEvent('p4-previewchange'));
  }
  function resizePreview() {
    for (const [side, ids] of Object.entries(previewIds)) {
      const turns = previewRotation[side];
      $(ids.frame).dataset.rotation = String(turns * 90);
      $(ids.frame).dataset.mirrored = String(!!previewMirror[side]);
      $(ids.rotate).title = `Rotate ${side} webcam 90° clockwise · current ${turns * 90}°`;
      $(ids.mirror).setAttribute('aria-pressed', String(!!previewMirror[side]));
      $(ids.mirror).title = `Mirror ${side} webcam · only this view`;
      const stream = webcams.state(side).stream;
      if (!stream) continue;
      const video = $(ids.video), settings = stream.getVideoTracks()[0]?.getSettings?.() || {};
      const width = video.videoWidth || settings.width, height = video.videoHeight || settings.height;
      const [displayWidth, displayHeight] = P4PictureView.size(width, height, turns);
      if (width > 0 && height > 0) { $(ids.frame).style.setProperty('--preview-aspect', `${displayWidth} / ${displayHeight}`); $(ids.frame).style.setProperty('--preview-native-aspect', `${width} / ${height}`); $(ids.size).textContent = `${width} × ${height}`; }
    }
    fitPreviewFrame();
  }
  function fitPreviewFrame() {
    for (const [side, ids] of Object.entries(previewIds)) {
      const frame = $(ids.frame), stage = $(ids.cell), video = $(ids.video);
      const turns = previewRotation[side], width = video.videoWidth, height = video.videoHeight;
      const [displayWidth, displayHeight] = P4PictureView.size(width, height, turns);
      if (!webcams.state(side).stream || (!matchMedia('(min-width:1000px) and (min-height:600px)').matches && !stereoPreview()) || document.fullscreenElement === frame) {
        frame.style.removeProperty('--preview-width'); frame.style.removeProperty('--preview-height');
      } else if (width > 0 && height > 0 && stage.clientWidth > 0 && stage.clientHeight > 0) {
        const scale = Math.min(stage.clientWidth / displayWidth, stage.clientHeight / displayHeight);
        frame.style.setProperty('--preview-width', Math.floor(displayWidth * scale) + 'px'); frame.style.setProperty('--preview-height', Math.floor(displayHeight * scale) + 'px');
      }
      if (width > 0 && height > 0 && frame.clientWidth > 0 && frame.clientHeight > 0) {
        const scale = Math.min(frame.clientWidth / displayWidth, frame.clientHeight / displayHeight);
        video.style.width = width * scale + 'px'; video.style.height = height * scale + 'px';
        video.style.transform = `translate(-50%, -50%) rotate(${turns * 90}deg) scaleX(${previewMirror[side] ? -1 : 1})`;
      }
    }
  }
  const previewResize = new ResizeObserver(fitPreviewFrame);
  for (const ids of Object.values(previewIds)) { previewResize.observe($(ids.cell)); previewResize.observe($(ids.frame)); $(ids.video).addEventListener('loadedmetadata', resizePreview); $(ids.video).addEventListener('resize', resizePreview); }
  window.addEventListener('resize', fitPreviewFrame);
  $('previewFullscreen').addEventListener('click', () => {
    const target = stereoPreview() ? $('previewStage') : $('viewfinder');
    if ([...webcams.slots.values()].some((state) => state.stream) && target.requestFullscreen) void target.requestFullscreen().catch((error) => { $('webcamMessage').textContent = error.message; });
  });
  $('exitPreviewFullscreen').addEventListener('click', () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); });
  document.addEventListener('fullscreenchange', () => { $('exitPreviewFullscreen').hidden = ![$('viewfinder'), $('previewStage')].includes(document.fullscreenElement); fitPreviewFrame(); });
  async function webcamChoices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((v) => v.kind === 'videoinput');
    for (const [side, ids] of Object.entries(previewIds)) {
      const select = $(ids.select), state = webcams.state(side), selected = select.value || state.stream?.getVideoTracks()[0]?.getSettings?.().deviceId || '';
      select.replaceChildren();
      const placeholder = node('option', '', 'Choose webcam…'); placeholder.value = ''; select.append(placeholder);
      devices.forEach((device, i) => { const option = node('option', '', device.label || `Camera ${i + 1}`); option.value = device.deviceId; select.append(option); });
      if (devices.some((v) => v.deviceId === selected)) select.value = selected;
    }
  }
  async function startVideo(side = 'left') {
    const generation = webcams.state(side).generation;
    $('webcamMessage').textContent = '';
    // The first permission grant reveals device names/IDs. Right must be chosen
    // explicitly so a browser default cannot silently open the left device twice.
    try { await webcams.open(side, $(previewIds[side].select).value, stereoPreview() && side === 'right'); await webcamChoices(); }
    catch (error) { const friendly = P4WorkspaceUI.previewError(error, generation, webcams.state(side)); $('webcamMessage').textContent = stereoPreview() ? `${side === 'left' ? 'Left' : 'Right'}: ${friendly}` : friendly; $('webcamMessage').className = 'message bad'; await webcamChoices().catch(() => {}); }
  }
  $('connectWebcam').addEventListener('click', () => { void startVideo('left'); }); $('stopWebcam').addEventListener('click', stopVideo);
  $('stopLeftWebcam').addEventListener('click', () => webcams.stop('left'));
  $('connectRightWebcam').addEventListener('click', () => { void startVideo('right'); }); $('stopRightWebcam').addEventListener('click', () => webcams.stop('right'));
  for (const [side, ids] of Object.entries(previewIds)) $(ids.select).addEventListener('change', () => { if (!$(ids.select).value) webcams.stop(side); else void startVideo(side); });
  $('previewMode').addEventListener('change', () => {
    const stereo = stereoPreview();
    $('previewStage').classList.toggle('is-stereo', stereo); $('previewStage').closest('.preview-panel').classList.toggle('stereo-preview', stereo);
    $('rightWebcamControls').hidden = !stereo; $('previewRightCell').hidden = !stereo; $('previewLeftRole').hidden = !stereo; $('leftWebcamLabel').textContent = stereo ? 'Left' : 'Webcam'; $('stereoPreviewState').hidden = !stereo;
    if (!stereo) webcams.stop('right');
    renderPreviews();
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { void webcamChoices().catch(() => {}); });
  void webcamChoices().catch(() => {});
  const unsupported = !window.isSecureContext || !navigator.serial;
  $('connectCamera').disabled = unsupported;
  if (unsupported) { $('browserNotice').hidden = false; $('browserNotice').textContent = 'USB controls need desktop Chrome or Edge on HTTPS or localhost. Webcam video can connect separately when supported.'; }
  $('connectWebcam').disabled = !navigator.mediaDevices?.getUserMedia;
  resizePreview();
  setInterval(() => { for (const record of cameras.values()) render(record); }, 1000);
  window.addEventListener('pagehide', () => { stopVideo(); for (const record of cameras.values()) { record.camera.state.priority = false; clearTimeout(record.camera.heartbeatTimer); void record.camera.disconnect(); } });
  async function offlineAccess() {
    const el = $('offlineState');
    const show = (state) => { el.textContent = state.text; el.title = state.detail; el.classList.toggle('ready', state.ready); };
    if (!('serviceWorker' in navigator) || !window.isSecureContext) { show({text: 'Page cache unavailable', ready: false, detail: 'Offline page storage requires HTTPS or localhost in a supported browser. Devices have their own connection status.'}); return; }
    try {
      const registration = await navigator.serviceWorker.register('./sw.js');
      let check = 0;
      const verify = async () => {
        const generation = ++check;
        const value = await P4PageCache.query(navigator.serviceWorker.controller || registration.active);
        if (generation === check) show(P4PageCache.summary(value));
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => { void verify(); });
      window.addEventListener('online', () => { void verify(); });
      window.addEventListener('offline', () => { void verify(); });
      await P4PageCache.active(navigator.serviceWorker);
      await verify();
    }
    catch (_) { show({text: 'Page cache unavailable', ready: false, detail: 'The browser could not save the interface for offline reload. Cameras, controllers, Whisper and firmware downloads have separate requirements.'}); }
  }
  void offlineAccess(); updateWorkspace();
})();
