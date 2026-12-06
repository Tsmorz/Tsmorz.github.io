(function () {
  'use strict';
  document.documentElement.dataset.workspace = 'compact';
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
  const ui = P4WorkspaceUI; let dialogNumber = 0;
  function dialog(title) {
    const el = make('dialog', 'workspace-dialog'), header = make('div', 'workspace-dialog-header');
    const heading = make('h2', '', title), close = make('button', 'button quiet', 'Done'); close.type = 'button'; close.addEventListener('click', () => el.close());
    heading.id = 'workspaceDialogHeading' + (++dialogNumber); el.setAttribute('aria-labelledby', heading.id);
    header.append(heading, close); const body = make('div', 'workspace-dialog-body'); el.append(header, body); document.body.append(el);
    return {el, body, open() { el.showModal(); }};
  }
  const cameraPanel = document.querySelector('.camera-panel'), cameraPane = make('div', 'camera-status-pane'); cameraPane.id = 'cameraStatusPane';
  const workspace = $('workspacePanel'), toolbar = document.querySelector('.preview-controls'), detailsButton = make('button', 'button quiet view-details-toggle', 'Devices');
  detailsButton.id = 'viewDetails'; detailsButton.type = 'button'; detailsButton.setAttribute('aria-controls', 'viewDevices'); detailsButton.title = 'Connections and IMU devices';
  toolbar.append($('connectCamera'), detailsButton); $('previewStage').append($('previewState')); document.querySelector('.workspace-heading').remove();
  function showDevices(open) {
    cameraPanel.hidden = !open; workspace.classList.toggle('devices-open', open); detailsButton.setAttribute('aria-expanded', String(open)); detailsButton.textContent = open ? 'Hide devices' : 'Devices';
    if (!open && cameraPanel.contains(document.activeElement)) detailsButton.focus();
    window.dispatchEvent(new Event('resize'));
  }
  detailsButton.addEventListener('click', () => showDevices(cameraPanel.hidden));
  $('connectCamera').addEventListener('click', () => showDevices(true));
  P4Workspace.showDevices = showDevices; showDevices(false);
  while (cameraPanel.firstChild) cameraPane.append(cameraPanel.firstChild);
  const previewConnections = make('section', 'preview-connections panel'); previewConnections.id = 'cameraPreviewConnections'; previewConnections.hidden = true;
  previewConnections.setAttribute('aria-label', 'Camera video connections'); cameraPane.prepend(previewConnections);
  const connectionHeading = make('div', 'preview-connections-heading'), connectionCount = make('span', 'status-pill');
  connectionHeading.append(make('h3', '', 'Connections'), connectionCount);
  const connectionRows = make('div'), connectionNote = make('p', 'preview-controls-note', 'USB video, WiFi and USB-C controls connect separately.');
  previewConnections.append(connectionHeading, connectionRows, connectionNote);
  const connectionList = new ui.KeyedList(connectionRows, {key: (item) => item.key,
    create() { const row = make('div', 'preview-connection'); row.append(make('strong'), make('span', 'status-pill'), make('small')); return row; },
    update(row, item) {
      row.classList.toggle('network-connection', item.transport === 'wifi'); row.dataset.phase = item.phase;
      if (item.side) row.dataset.side = item.side; if (item.transport) row.dataset.transport = item.transport;
      ui.text(row.querySelector('strong'), item.label);
      const badge = row.querySelector('.status-pill'); badge.className = 'status-pill ' + (item.good ? 'good' : 'warn'); ui.text(badge, item.status);
      const detail = row.querySelector('small'); ui.text(detail, item.detail); detail.hidden = !item.detail;
    }});

  cameraPane.querySelector('.section-heading h2').textContent = 'Controls';
  const imuPane = document.querySelector('.devices-section'); imuPane.id = 'cameraImuPane'; imuPane.hidden = true;
  const sideNav = make('div', 'workspace-subtabs'), cameraTab = make('button', 'button quiet', 'Connection'), imuTab = make('button', 'button quiet', 'IMU devices');
  cameraTab.id = 'cameraStatusTab'; imuTab.id = 'cameraImuTab'; cameraTab.type = imuTab.type = 'button';
  function sideTab(imu) { cameraPane.hidden = imu; imuPane.hidden = !imu; cameraTab.setAttribute('aria-pressed', String(!imu)); imuTab.setAttribute('aria-pressed', String(imu)); }
  cameraTab.addEventListener('click', () => sideTab(false)); imuTab.addEventListener('click', () => sideTab(true)); sideNav.append(cameraTab, imuTab); sideTab(false);
  const pickerLabel = make('label', 'workspace-camera-picker', 'Controls'), picker = make('select'); picker.id = 'cameraPicker'; picker.setAttribute('aria-label', 'Active camera controls'); pickerLabel.append(picker);
  cameraPanel.append(sideNav, pickerLabel, cameraPane, imuPane);
  const empty = $('camerasEmpty'); empty.replaceChildren(make('h3', '', 'Connect camera controls.'), make('p'), make('button', 'button small', 'Connect controls'), make('button', 'button small quiet open-network-camera', 'Open Cameras'));
  const emptyConnect = empty.querySelector('button'); emptyConnect.type = 'button'; emptyConnect.addEventListener('click', () => $('connectCamera').click());
  const openNetwork = empty.querySelector('.open-network-camera'); openNetwork.type = 'button'; openNetwork.hidden = true; openNetwork.addEventListener('click', () => $('cameraToolsTab').click());
  let selected = '', known = new Set();
  const deviceDialog = dialog('IMU device details'); let deviceId = '';
  const deviceDialogCard = ui.createDeviceCard(document), deviceDialogState = make('p', 'message'); deviceDialogState.setAttribute('role', 'status'); deviceDialogState.hidden = true;
  deviceDialog.body.append(deviceDialogCard, deviceDialogState);
  const imageDialog = dialog('Firmware image details');
  const imageButton = make('button', 'button quiet image-details-button', 'Image details'); imageButton.type = 'button'; imageButton.addEventListener('click', () => {
    imageDialog.body.replaceChildren($('updateImageName').cloneNode(true), $('updateImageDetails').cloneNode(true), document.querySelector('.update-hash').cloneNode(true));
    imageDialog.body.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id')); imageDialog.open();
  }); $('updateImageSummary').append(imageButton);
  const logDialog = dialog('Firmware update log'), log = $('updateLog'); logDialog.body.append(log);
  document.querySelector('.update-log-details>summary').addEventListener('click', (event) => { event.preventDefault(); logDialog.open(); });
  function mountSettings(record) {
    if (record.card.querySelector('.camera-settings-dialog')) return;
    const d = dialog('Camera settings'); d.el.classList.add('camera-settings-dialog'); record.card.append(d.el);
    d.body.append(record.el('.settings-form')); const summary = record.el('.settings-details summary');
    summary.addEventListener('click', (event) => { event.preventDefault(); d.open(); });
  }
  function refresh() {
    const records = P4Workspace.cameras(), added = records.filter((r) => !known.has(String(r.number)));
    const previews = P4Workspace.previewSessions?.().connections?.() || [], live = previews.filter((p) => p.phase === 'live');
    const network = window.P4Controller?.cameraConnection?.(), networkLive = network?.state === 'connected', connections = live.length + (networkLive ? 1 : 0);
    previewConnections.hidden = !previews.length && !network; previewConnections.classList.toggle('has-controls', records.length > 0);
    ui.text(connectionCount, connections ? `${connections} ACTIVE` : previews.length ? 'OPENING' : 'STALE');
    connectionCount.className = `status-pill ${connections ? 'good' : 'warn'}`;
    const connectionModels = previews.map((preview) => ({key: 'video:' + preview.side, side: preview.side, phase: preview.phase, label: preview.label,
      good: preview.phase === 'live', status: preview.phase === 'live' ? 'VIDEO CONNECTED' : 'OPENING VIDEO',
      detail: [previews.length > 1 ? preview.side.toUpperCase() : '', preview.size, preview.rate].filter(Boolean).join(' · ')}));
    if (network) connectionModels.push({key: 'wifi:' + network.deviceId, transport: 'wifi', phase: network.state,
      label: network.name || `Camera ${String(network.deviceId || '').slice(-6).toUpperCase()}`, good: networkLive,
      status: networkLive ? 'WIFI CONNECTED' : 'WIFI STALE', detail: 'Controls in Cameras'});
    connectionList.render(connectionModels);
    empty.querySelector('h3').textContent = live.length ? 'Video is connected.' : networkLive ? 'Camera is connected.' : previews.length ? 'Opening camera video…' : 'Connect a camera.';
    empty.querySelector('p').textContent = networkLive ? 'WiFi controls are available in Cameras. Connect USB-C controls for settings and IMU data here.' : live.length ? 'Connect USB-C controls for camera settings and IMU data.' : previews.length ? 'Allow webcam access to see its picture. USB-C controls connect separately.' : 'Use Connect webcam for the picture, or connect USB-C controls for settings and IMU data.';
    openNetwork.hidden = !networkLive;
    emptyConnect.disabled = $('connectCamera').disabled;
    detailsButton.classList.toggle('has-connections', !!(connections || records.some((r) => r.camera.state.phase === 'connected')));
    if (added.length) { selected = String(added.at(-1).number); sideTab(false); showDevices(true); }
    known = new Set(records.map((r) => String(r.number)));
    if (!known.has(selected)) selected = records.length ? String(records[0].number) : '';
    pickerLabel.hidden = !records.length;
    ui.options(picker, records.length ? records.map((r) => ({value: String(r.number), label: r.camera.state.identity?.name || `Camera ${r.number}`})) : [{value: '', label: 'No controls connected'}], selected);
    for (const r of records) {
      mountSettings(r);
      const active = String(r.number) === selected;
      if (!active) r.card.querySelectorAll('dialog[open]').forEach((d) => d.close()); r.card.hidden = !active;
    }
    picker.disabled = records.length < 2;
    let count = 0, detailsCurrent = false;
    for (const card of $('deviceList').children) {
      card.hidden = card.dataset.camera !== selected;
      if (!card.hidden) count++;
      if (!card.querySelector('.device-details-button')) {
        const button = make('button', 'button quiet device-details-button', 'Details'); button.type = 'button';
        button.addEventListener('click', () => {
          deviceId = card.dataset.camera + ':' + card.dataset.objectId;
          ui.paintDeviceCard(deviceDialogCard, card.p4DeviceSnapshot); deviceDialogState.hidden = true; deviceDialog.open();
        }); card.append(button);
      }
      if (deviceDialog.el.open && card.dataset.camera + ':' + card.dataset.objectId === deviceId) { ui.paintDeviceCard(deviceDialogCard, card.p4DeviceSnapshot); detailsCurrent = true; }
    }
    if (deviceDialog.el.open) { deviceDialogState.hidden = detailsCurrent; ui.text(deviceDialogState, detailsCurrent ? '' : 'Last readings shown. Live readings are unavailable for this device.'); }
    $('devicesEmpty').hidden = count > 0;
  }
  picker.addEventListener('change', () => { selected = picker.value; refresh(); });
  document.addEventListener('p4-workspacechange', refresh); document.addEventListener('p4-previewchange', refresh); document.addEventListener('p4-networkchange', refresh); refresh();
})();
