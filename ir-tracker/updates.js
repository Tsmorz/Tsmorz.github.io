(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), api = P4Updates;
  let image = null, filename = '', fileEpoch = 0, choice = null, ota = null, rom = null, active = false, connecting = false, committed = false, controller = null;
  const selection = new P4UpdateDevices.Selection();
  let selectedApplied = '', controllerSurface = '', controllerInit = null, surfaceEpoch = 0;
  let connectionEpoch = 0, connectionSelection = '', selectionWasMissing = false, connectionCleanup = Promise.resolve();
  let deviceOptions = '', deviceCommitted = null, serialOptions = '', serialCommitted = null;
  const selectedDevice = () => selection.current() || selection.lastKnown();
  const controllerSelected = () => selectedDevice()?.kind === 'controller';
  const controllerUpdating = () => (window.P4NrfWorkspace?.devices?.() || []).some((d) => d.updating);
  const mode = () => $('updateTransport').value, target = () => $('updateTarget').value;
  const records = () => P4Workspace.cameras();
  const tabs = ['workspace', 'cameraTools', 'nrf', 'updates'];
  const record = () => records().find((r) => String(r.number) === choice);
  function status(text, bad = false) { $('updateStatus').textContent = text; $('updateStatus').classList.toggle('bad', bad); }
  function log(text) { const el = $('updateLog'); el.textContent = (el.textContent + text + '\n').slice(-12000); }
  function tab(name, focus = false) {
    for (const key of tabs) {
      const selected = key === name; $(key + 'Panel').hidden = !selected;
      $(key + 'Tab').setAttribute('aria-selected', String(selected)); $(key + 'Tab').tabIndex = selected ? 0 : -1;
    }
    if (focus) $(name + 'Tab').focus();
    const url = new URL(location.href); url.hash = name === 'workspace' ? '' : name; history.replaceState(null, '', url.href);
    syncControllerSurface();
    if (name === 'updates') void discoverControllers();
  }
  for (const key of tabs) {
    $(key + 'Tab').addEventListener('click', () => tab(key));
    $(key + 'Tab').addEventListener('keydown', (event) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); const index = tabs.indexOf(key), step = event.key === 'ArrowLeft' ? -1 : 1;
        tab(event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(index + step + tabs.length) % tabs.length], true);
      }
    });
  }
  async function discoverControllers() {
    if (!window.P4NrfWorkspace) return;
    if (!controllerInit) controllerInit = P4NrfWorkspace.mount($('nrfApp')).then(() => P4NrfWorkspace.refreshDevices?.()).catch((error) => { controllerInit = null; if (controllerSelected()) status(error.message, true); });
    await controllerInit; refreshCameras();
  }
  function syncControllerSurface() {
    if (!window.P4NrfWorkspace) return;
    const show = !$('updatesPanel').hidden && controllerSelected(), device = selectedDevice();
    const key = show ? device.key : 'controllers';
    if (key === controllerSurface) return;
    controllerSurface = key; const epoch = ++surfaceEpoch;
    if (show) { $('controllerUpdateState').hidden = false; $('controllerUpdateState').textContent = 'Opening controller updater…'; }
    const work = show ? P4NrfWorkspace.showUpdates($('controllerUpdatesHost'), {deviceKey: device.manual ? null : device.key, transport: device.transport}) : P4NrfWorkspace.showControllers();
    Promise.resolve(work).then(() => { if (show && epoch === surfaceEpoch) $('controllerUpdateState').hidden = true; }).catch((error) => {
      if (epoch === surfaceEpoch) { $('controllerUpdateState').hidden = false; $('controllerUpdateState').textContent = `The controller updater could not load: ${error.message}`; status(error.message, true); }
    });
  }
  function refreshDevices() {
    const network = window.P4Controller?.cameraConnection?.();
    const devices = P4UpdateDevices.inventory({cameras: records(), network, controllers: window.P4NrfWorkspace?.devices?.() || []});
    if (ota?.id && !devices.some((device) => device.deviceId === ota.id)) devices.push(...P4UpdateDevices.inventory({network: {deviceId: ota.id, name: ota.status?.identity?.name, state: 'connected'}}));
    const pinned = selection.pinned;
    if (active || connecting) selection.pinned = true; // An inventory change cannot retarget an operation.
    selection.refresh(devices); selection.pinned = pinned;
    const changed = selection.key !== connectionSelection, lost = selection.missing && !selectionWasMissing;
    connectionSelection = selection.key; selectionWasMissing = selection.missing;
    if (!active && (changed || lost)) {
      connecting = false;
      const epoch = connectionEpoch + 1;
      void resetConnection().catch((error) => { if (epoch === connectionEpoch) status(error.message, true); });
    }
    const select = $('updateDevice'), device = selectedDevice();
    const options = [[selection.devices.length > 1 ? 'Choose a connected device…' : 'Detect connected device…', ''],
      ...selection.devices.map((d) => [`${d.name} · ${d.model} · ${d.transport === 'ota' ? 'WiFi' : d.transport === 'serial' ? 'USB' : d.transport === 'usb' ? 'USB programmer' : 'Bluetooth'}`, d.key])];
    if (selection.missing) options.push(['Selected device disconnected', selection.key]);
    const manual = Object.entries(P4UpdateDevices.MANUAL).map(([key, d]) => [d.name, key]);
    const signature = JSON.stringify([options, manual]), changedOptions = signature !== deviceOptions;
    if (changedOptions) {
      select.replaceChildren(...options.map(([label, key]) => new Option(label, key)));
      const group = document.createElement('optgroup'); group.label = 'Connect another device';
      for (const [label, key] of manual) group.append(new Option(label, key));
      select.append(group); deviceOptions = signature;
    }
    // Native menus may have an uncommitted keyboard choice. Unchanged status
    // polls must leave their options and displayed selection alone.
    if (changedOptions || deviceCommitted !== selection.key) { select.value = selection.key; deviceCommitted = selection.key; }
    if (device && device.key !== selectedApplied && !active && !connecting) {
      selectedApplied = device.key; $('updateReview').checked = false;
      if (device.kind === 'camera') {
        $('updateTransport').value = device.transport;
        if (device.record) choice = device.record;
        if (device.transport === 'ota' && device.deviceId) {
          const host = window.P4Controller?.cameraHost?.(device.deviceId);
          if (host) $('updateHost').value = host;
        }
        if (image) { const inferred = P4UpdateDevices.targetFor(image, device); if (inferred) $('updateTarget').value = inferred; }
      }
    }
    $('updatesPanel').dataset.family = controllerSelected() ? 'controller' : 'camera';
    $('controllerUpdatesHost').hidden = !controllerSelected();
    document.querySelector('#updatesPanel .updates-grid').hidden = controllerSelected();
    document.querySelector('#updatesPanel .update-install-panel').hidden = controllerSelected();
    $('updateDeviceInfo').textContent = selection.missing ? 'The selected device disconnected. Choose or reconnect it before updating.' : device ? device.manual ? 'Connect and identify the device before installing.' : `${device.model} detected${device.version ? ' · running ' + device.version : ''}${device.radio ? ' · matching ' + device.radio.toUpperCase() + ' radio' : ''}. Choose another device here at any time.` : selection.devices.length > 1 ? 'Several devices are connected. Choose the one to update.' : 'Connect a camera or controller. Previously authorized devices are recognized automatically.';
    syncControllerSurface();
  }
  function refreshCameras() {
    refreshDevices();
    const select = $('updateSerialCamera'), values = records();
    if (choice === null) choice = String(values.find((r) => r.camera.state.phase === 'connected')?.number || '');
    const options = [['Connect another camera…', ''], ...values.map((r) => [`${r.camera.state.identity?.name || 'Camera'} · ${r.camera.state.identity?.device_id?.slice(-6) || r.number}${r.camera.state.authenticated ? '' : ' · sign in'}`, String(r.number)])];
    const signature = JSON.stringify(options), changedOptions = signature !== serialOptions;
    if (changedOptions) { select.replaceChildren(...options.map(([label, key]) => new Option(label, key))); serialOptions = signature; }
    if (!values.some((r) => String(r.number) === choice)) choice = '';
    if (changedOptions || serialCommitted !== choice) { select.value = choice; serialCommitted = choice; }
    render();
  }
  function problem() {
    if (controllerSelected()) return 'Use the controller firmware panel.';
    if (selection.missing) return 'Reconnect the selected device before updating.';
    if (!selection.key && selection.devices.length > 1) return 'Choose the connected device to update.';
    if (!image) return 'Choose a firmware image.';
    try {
      if (mode() === 'recovery') {
        if (!rom || rom.state !== 'connected') return 'Connect the P4 in recovery mode.';
        if (image.kind !== 'factory' || image.chip !== 'p4') return 'USB recovery needs a complete P4 factory image.';
        if (image.radio !== $('updateRecoveryRadio').value) return 'The factory image does not match the selected radio variant.';
      } else {
        const camera = record()?.camera;
        if (mode() === 'serial' && (!camera?.state.authenticated || !camera.transport.connected)) return 'Connect and sign in to the intended camera.';
        if (mode() === 'serial' && !camera.supported('update_begin')) return 'This camera needs newer serial-update firmware. Use OTA or P4 USB recovery first.';
        if (mode() === 'ota' && !ota?.id) return 'Connect to the camera over WiFi first.';
        api.assertConnection(selectedDevice(), mode() === 'ota' ? {transport: 'ota', deviceId: ota.id, host: ota.host, expectedHost: $('updateHost').value} :
          {transport: 'serial', deviceId: camera.state.identity?.device_id, record: record()?.number});
        if ((mode() === 'ota' ? ota.status : camera.state.status)?.ota_pending) return 'Wait for boot confirmation, then reconnect before updating.';
        api.assertMatch(image, target(), api.radioOf(mode() === 'ota' ? ota.status : camera.state.status));
        if (mode() === 'serial' && (camera.state.priority || camera.state.status?.wifi?.off || camera.state.status?.wifi?.requested)) return 'Turn off IMU priority in View before updating.';
      }
      return '';
    } catch (error) { return error.message; }
  }
  function render() {
    const transport = mode(), camera = record()?.camera;
    $('updateSerialFields').hidden = transport !== 'serial'; $('updateOtaFields').hidden = transport !== 'ota'; $('updateRecoveryNote').hidden = transport !== 'recovery';
    $('updatePasswordRow').hidden = transport === 'recovery' || transport === 'serial' && camera?.state.authenticated;
    $('updateTarget').disabled = active || connecting || transport === 'recovery';
    if (transport === 'recovery') $('updateTarget').value = 'p4';
    $('updateConnect').textContent = connecting ? 'Connecting…' : transport === 'recovery' ? 'Connect P4 recovery' : transport === 'ota' ? 'Connect over WiFi' : 'Connect / sign in';
    $('updateDisconnect').hidden = !(rom || ota); $('updateDisconnect').disabled = active || connecting;
    $('updateConnect').disabled = active || connecting || !window.isSecureContext || transport !== 'ota' && !navigator.serial;
    for (const id of ['updateTransport', 'updateSerialCamera', 'updateHost', 'updatePassword', 'updateRecoveryRadio', 'updateFile', 'updateReview']) $(id).disabled = active || connecting;
    $('updateDevice').disabled = active || connecting || controllerUpdating();
    const why = problem(); $('updatePreflight').textContent = why || 'Image and device match. Review the update, then choose Install firmware.';
    $('updateInstall').disabled = active || connecting || !!why || !$('updateReview').checked;
    $('updateCancel').disabled = !active || committed;
    $('updateReviewText').textContent = transport === 'recovery' ? 'I have checked the P4 and radio variant. I understand factory recovery may replace saved settings.' : 'I have checked the firmware image and the camera to update. The board will restart.';
    if (transport === 'serial') {
      $('updateConnectionInfo').textContent = camera?.state.authenticated ? 'Signed in over USB serial.' : camera?.state.phase === 'connected' ? 'Enter the selected camera’s password and connect.' : 'Connect the camera’s USB-C data cable.';
      $('updateConnectionDetails').textContent = camera?.state.identity ? `${camera.state.identity.name || 'Camera'} · ${camera.state.identity.device_id.toUpperCase()} · ${api.radioOf(camera.state.status)?.toUpperCase() || 'radio unknown'} · ${camera.state.status?.version || 'version unknown'}${camera.state.status?.ota_pending ? ' · awaiting boot confirmation' : ''}` : '';
    } else if (transport === 'ota') {
      $('updateConnectionInfo').textContent = ota?.id ? 'Signed in over WiFi.' : 'Enter this camera’s network address and password.';
      $('updateConnectionDetails').textContent = ota?.id ? `${ota.host} · ${ota.id.toUpperCase()} · ${api.radioOf(ota.status)?.toUpperCase()} · ${ota.status.version}` : '';
    } else {
      $('updateConnectionInfo').textContent = rom?.state === 'connected' ? 'P4 bootloader connected. No firmware has been written.' : 'Connect the camera’s USB-C data cable.';
      $('updateConnectionDetails').textContent = rom?.identity?.description || '';
    }
  }
  function clearConnection() {
    const previousOta = ota, previousRom = rom; ota = rom = null;
    previousOta?.close();
    const close = previousRom ? previousRom.disconnect() : Promise.resolve();
    connectionCleanup = Promise.all([connectionCleanup.catch(() => {}), close]).then(() => {});
    return connectionCleanup;
  }
  function resetConnection() {
    ++connectionEpoch;
    return clearConnection();
  }
  async function connect() {
    if (active || connecting) return;
    const cleanup = resetConnection(), epoch = connectionEpoch, route = mode(), key = selection.key;
    const selected = selectedDevice(), address = $('updateHost').value;
    const current = () => epoch === connectionEpoch && key === selection.key && route === mode();
    connecting = true; $('updateReview').checked = false; render(); status('Connecting…');
    const password = $('updatePassword').value; $('updatePassword').value = '';
    let ownedOta = null, ownedRom = null;
    try {
      await cleanup; if (!current()) return;
      if (route === 'serial') {
        let r = record();
        if (!r || r.camera.state.phase !== 'connected') { r = await P4Workspace.connect(); if (!current()) return; if (!r) { status('Connection cancelled.'); return; } choice = String(r.number); }
        if (!r.camera.state.authenticated) await r.camera.signIn(password);
        if (!current()) return;
        api.assertConnection(selected, {transport: 'serial', deviceId: r.camera.state.identity?.device_id, record: r.number});
        status('Camera connected. Choose its firmware image.');
      } else if (route === 'ota') {
        ownedOta = new api.OtaSession(); ota = ownedOta;
        await ownedOta.connect(address, password);
        if (!current()) { ownedOta.close(); return; }
        api.assertConnection(selected, {transport: 'ota', deviceId: ownedOta.id, host: ownedOta.host, expectedHost: address});
        status('Camera connected over WiFi.');
      } else {
        P4Workspace.stopWebcam();
        if (records().some((r) => r.camera.transport.connected)) throw new Error('Disconnect camera controls in View before opening the bootloader port.');
        ownedRom = new P4Flasher.Session({serial: navigator.serial, onLog: log}); rom = ownedRom;
        const identity = await ownedRom.connect();
        if (!current()) { await ownedRom.disconnect(); return; }
        ownedRom.identity = identity;
        status('P4 bootloader connected. Review the factory image before installing.');
      }
      log('Connected to the selected device.');
    } catch (error) {
      if (!current()) { ownedOta?.close(); await ownedRom?.disconnect().catch(() => {}); return; }
      status(error.message + (route === 'ota' ? ' If local network access is blocked, open the camera page or use USB.' : ''), true); log(error.message);
      if (rom?.state !== 'connected') await clearConnection().catch((closeError) => log(closeError.message));
    } finally { if (current()) { connecting = false; refreshCameras(); } }
  }
  async function selectFile(file) {
    if (active || connecting) return;
    const epoch = ++fileEpoch; image = null; $('updateReview').checked = false; $('updateImageSummary').hidden = true; render();
    if (!file) return;
    try {
      if (!file.name.toLowerCase().endsWith('.bin') || file.size > 32 * 1024 * 1024) throw new Error('Choose a firmware .bin file of at most 32 MB.');
      status('Checking firmware image…'); const inspected = await P4Firmware.inspect(new Uint8Array(await file.arrayBuffer()));
      if (epoch !== fileEpoch) return;
      image = inspected; filename = file.name;
      const inferred = P4UpdateDevices.targetFor(image, selectedDevice() || {kind: 'camera'});
      if (inferred) $('updateTarget').value = inferred;
      $('updateImageName').textContent = filename; $('updateImageDetails').textContent = `${image.chip.toUpperCase()}${image.radio ? ` + ${image.radio.toUpperCase()}` : ''} · ${image.version} · ${image.kind === 'factory' ? 'factory recovery' : 'application'} · ${(image.size / 1024).toFixed(0)} KB`;
      $('updateImageHash').textContent = image.sha256; $('updateImageSummary').hidden = false;
      status('Firmware checksum checked. Review the matching device before installing.'); log(`Checked ${filename}: ${image.chip.toUpperCase()} ${image.version}.`);
    } catch (error) { if (epoch === fileEpoch) { status(error.message, true); log(error.message); } }
    finally { if (epoch === fileEpoch) render(); }
  }
  function progress(value) {
    const size = value.size || value.total || image?.size || 1, written = value.written || 0;
    if (value.indeterminate) $('updateProgress').removeAttribute('value'); else $('updateProgress').value = Math.min(100, written * 100 / size);
    $('updateProgressText').textContent = value.indeterminate ? 'Uploading…' : `${Math.floor(written * 100 / size)}%`;
    if (['committing', 'writing', 'restarting', 'verified', 'verifying'].includes(value.phase) && written >= size) committed = true;
    status(value.phase === 'uploading' ? 'Sending firmware…' : value.phase === 'writing' ? 'Writing firmware. Keep the board powered.' : value.phase === 'verifying' ? 'Checking the restarted camera…' : 'Waiting for the board to restart…'); render();
  }
  async function install() {
    if (active || problem() || !$('updateReview').checked) return;
    if (selection.key) selection.choose(selection.key);
    active = true; committed = false; controller = new AbortController(); let updatingCamera = null; render(); log(`Starting ${mode()} update of ${target().toUpperCase()}: ${filename}`);
    try {
      P4Workspace.stopWebcam();
      if (mode() === 'recovery') {
        const result = await rom.write(image, {radio: $('updateRecoveryRadio').value, onProgress: progress});
        status(result.restartRequested ? 'Flash contents verified. Reconnect camera controls to check the running build.' : 'Flash contents verified. Press RESET on the board to boot, then reconnect camera controls.');
        if (result.restartError) log(result.restartError);
        await resetConnection();
      } else if (mode() === 'ota') {
        const result = await ota.write(image, target(), {signal: controller.signal, onProgress: progress}); committed = true; render();
        const verification = await ota.verify(image, target(), result.before, {onProgress: progress});
        status(verification.verified ? `Restart and running firmware ${image.version} verified.` : 'Image accepted, but the restarted firmware could not be verified. Open the camera page to check its version.', !verification.verified);
      } else {
        const camera = record().camera; updatingCamera = camera;
        const result = await new api.SerialSession(camera).write(image, target(), {signal: controller.signal, onProgress: progress}); committed = true; render();
        if (result.state === 'writing') {
          status('Firmware accepted. The P4 is writing its radio; keep the board powered until it restarts.');
          const end = Date.now() + 300000;
          while (camera.transport.connected && Date.now() < end) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            let current; try { current = await camera.command('update_status'); } catch (_) { break; }
            if (current.state === 'failed') throw new Error(current.radio?.update?.why || 'Radio update failed.');
            if (['restarting', 'done', 'idle'].includes(current.state)) break;
          }
          if (camera.transport.connected && Date.now() >= end) throw new Error('The radio is still writing or has not confirmed completion. Keep the board powered and check its status before retrying.');
        }
        status('Firmware transferred. Reconnect camera controls after restart and verify the running version.');
        if (camera.transport.connected) await camera.disconnect();
      }
      log($('updateStatus').textContent);
    } catch (error) { status(error.name === 'AbortError' && mode() !== 'recovery' ? 'Upload cancelled. Reconnect and check the firmware before retrying.' : error.message, true); log(error.message); }
    finally { updatingCamera?.resumeAfterUpdate(); active = false; controller = null; $('updateReview').checked = false; render(); }
  }
  $('updateConnect').addEventListener('click', () => { void connect(); });
  $('updateDevice').addEventListener('change', () => {
    if (active || connecting || controllerUpdating()) return;
    try { selection.choose($('updateDevice').value); selectedApplied = ''; $('updateReview').checked = false; $('updatePassword').value = ''; refreshCameras(); if (controllerSelected()) void discoverControllers(); }
    catch (error) { status(error.message, true); }
  });
  $('updateDisconnect').addEventListener('click', () => { const cleanup = resetConnection(), epoch = connectionEpoch; void cleanup.then(() => { if (epoch === connectionEpoch) { connecting = false; $('updateReview').checked = false; render(); status('Disconnected.'); } }).catch((e) => { if (epoch === connectionEpoch) status(e.message, true); }); });
  $('updateTransport').addEventListener('change', async () => { selection.choose('camera:' + mode()); selectedApplied = selection.key; connecting = true; $('updateReview').checked = false; $('updatePassword').value = ''; render(); const cleanup = resetConnection(), epoch = connectionEpoch; try { await cleanup; } catch (e) { if (epoch === connectionEpoch) status(e.message, true); } finally { if (epoch === connectionEpoch) { connecting = false; refreshCameras(); } } });
  for (const id of ['updateTarget', 'updateRecoveryRadio']) $(id).addEventListener('change', () => { $('updateReview').checked = false; render(); });
  $('updateSerialCamera').addEventListener('change', () => { choice = $('updateSerialCamera').value; const d = selection.devices.find((d) => d.record === choice); if (d) { selection.choose(d.key); selectedApplied = d.key; } $('updateReview').checked = false; $('updatePassword').value = ''; refreshCameras(); });
  $('updateHost').addEventListener('input', () => { if (active) return; connecting = false; void resetConnection().catch((error) => status(error.message, true)); $('updateReview').checked = false; try { $('updateOpenCamera').href = api.normalizeHost($('updateHost').value) + '/'; $('updateOpenCamera').hidden = false; } catch (_) { $('updateOpenCamera').hidden = true; } render(); });
  $('updateFile').addEventListener('change', () => { void selectFile($('updateFile').files[0]); });
  for (const name of ['dragenter', 'dragover']) $('updateDropzone').addEventListener(name, (event) => { event.preventDefault(); if (!active) $('updateDropzone').classList.add('dragover'); });
  for (const name of ['dragleave', 'drop']) $('updateDropzone').addEventListener(name, (event) => { event.preventDefault(); $('updateDropzone').classList.remove('dragover'); });
  $('updateDropzone').addEventListener('drop', (event) => { if (!active && !connecting) { if (event.dataTransfer.files.length !== 1) { ++fileEpoch; image = null; $('updateReview').checked = false; $('updateImageSummary').hidden = true; render(); status('Drop one firmware file at a time.', true); } else void selectFile(event.dataTransfer.files[0]); } });
  $('updateReview').addEventListener('change', render); $('updateInstall').addEventListener('click', () => { void install(); });
  $('updateCancel').addEventListener('click', () => { if (!committed) { controller?.abort(); if (mode() === 'recovery') void rom?.cancel(); } });
  document.addEventListener('p4-workspacechange', refreshCameras);
  document.addEventListener('p4-networkchange', refreshCameras);
  document.addEventListener('p4-controllerschange', refreshCameras);
  document.addEventListener('p4-open-controller-updates', (event) => {
    refreshCameras(); const key = event.detail?.deviceKey;
    selection.choose(selection.devices.some((d) => d.key === key) ? key : 'controller:new'); selectedApplied = ''; refreshCameras(); tab('updates');
  });
  window.addEventListener('DOMContentLoaded', () => { refreshCameras(); if (!$('updatesPanel').hidden) void discoverControllers(); });
  window.addEventListener('beforeunload', (event) => { if (active) { event.preventDefault(); event.returnValue = ''; } });
  window.addEventListener('pagehide', () => { connecting = false; void resetConnection().catch(() => {}); });
  refreshCameras(); tab(tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'workspace');
})();
