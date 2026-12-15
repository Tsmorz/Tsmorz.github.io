(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.P4ControllerHealth = api; api.mount(root.document, root); }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const nonnegative = (v) => finite(v) && v >= 0 ? v : null;
  const id = (v, length) => typeof v === 'string' && new RegExp(`^[0-9a-f]{${length}}$`, 'i').test(v) && !/^0+$/.test(v) ? v.toLowerCase() : '';
  const elapsed = (now, at) => finite(at) && now >= at ? now - at : null;
  const ageText = (ms) => ms === null ? 'age unknown' : ms < 1000 ? `${Math.round(ms)} ms old` : `${Math.round(ms / 1000)} s old`;
  const voltage = (v) => finite(v) && v > 0 && v <= 10 ? `${v.toFixed(2)} V` : '';
  function bluetooth(raw) {
    if (raw?.transport !== 'bluetooth' || !String(raw.key || '').startsWith('nrf:bluetooth:')) return null;
    const connected = raw.connected === true, age = nonnegative(raw.telemetryAgeMs), b = raw.battery;
    const state = !connected ? 'disconnected' : age === null ? 'unknown' : age > 2500 ? 'stale' : 'receiving';
    const label = {disconnected: 'Disconnected', unknown: 'Connected', stale: 'IMU stale', receiving: 'Receiving'}[state];
    const percent = finite(b?.percent) && b.percent >= 0 && b.percent <= 100 ? `≈${Math.round(b.percent)}%` : '';
    const volts = voltage(b?.volts), batteryAge = nonnegative(raw.batteryAgeMs);
    let battery = b?.state === 'absent' ? 'USB · no cell' : b?.state === 'fault' ? 'Battery fault' : percent || volts || 'Battery unknown';
    if (b?.state === 'charging') battery += ' ⚡';
    const staleBattery = !!b && (!connected || batteryAge === null || batteryAge > 60000);
    const rate = state === 'receiving' && finite(raw.rateHz) && raw.rateHz > 0 ? `${raw.rateHz.toFixed(1)} Hz` : '';
    const detail = [`Bluetooth ${connected ? 'connected' : 'disconnected'}`, `IMU ${ageText(age)}`,
      raw.deviceId ? `Device ${raw.deviceId}` : '', `Battery ${ageText(batteryAge)}`,
      percent ? 'Percentage is a firmware voltage-based estimate' : '', volts,
      b?.state ? `Battery: ${b.state}` : '', staleBattery ? 'Last battery reading; current state is unconfirmed' : '',
      Number.isSafeInteger(raw.imuLost) ? `${raw.imuLost} cumulative missing IMU samples` : '', 'Bluetooth signal strength is not reported'].filter(Boolean).join(' · ');
    return {key: raw.key, physical: raw.key, name: String(raw.name || 'Controller'), deviceId: raw.deviceId || '', transport: 'bluetooth',
      state, label, battery, batteryState: b?.state || 'unknown', batteryStale: staleBattery, metrics: rate, detail, rank: connected ? state === 'receiving' ? 6 : 3 : 0, checkedAge: age ?? Infinity};
  }
  function tag(raw, now) {
    const device = id(raw?.deviceId, 16), camera = id(raw?.cameraId, 12), object = id(raw?.objectId, 16);
    if (!device || !camera || !object || !['serial', 'wifi', 'network', 'usb-network'].includes(raw.transport)) return null;
    const t = raw.telemetry || {}, radio = raw.radio || {}, checkedAge = elapsed(now, raw.observedAt);
    const sourceAge = nonnegative(t.age_us), sampleAge = sourceAge !== null && checkedAge !== null ? sourceAge / 1000 + checkedAge : null;
    const gateway = raw.gatewayConnected === true, checked = checkedAge !== null && checkedAge <= 8000;
    const receiving = gateway && checked && t.state === 'live' && sampleAge !== null && sampleAge <= 6000;
    const state = !gateway ? 'disconnected' : checkedAge === null ? 'unknown' : !checked ? 'stale' : receiving ? 'receiving' :
      radio.link_online === true ? 'online' : radio.link_online === false ? 'unseen' : sampleAge !== null ? 'stale' : 'unknown';
    const label = {disconnected: 'Camera offline', stale: 'Status stale', receiving: 'Receiving', online: 'Radio online', unseen: 'Radio not seen', unknown: 'Waiting'}[state];
    const volts = voltage(finite(t.battery_mv) ? t.battery_mv / 1000 : null);
    let battery = volts || 'Battery unknown';
    if (volts && t.charging === true) battery += ' ⚡';
    if (volts && t.low_battery === true) battery += ' LOW';
    const measured = sourceAge !== null && ['live', 'stale'].includes(t.state);
    const metrics = [receiving && finite(t.rate_hz) && t.rate_hz > 0 ? `${t.rate_hz.toFixed(1)} Hz` : '',
      measured && finite(t.rssi_dbm) && t.rssi_dbm >= -127 && t.rssi_dbm <= 0 ? `${t.rssi_dbm} dBm` : '',
      measured && Number.isInteger(t.lqi) && t.lqi >= 0 && t.lqi <= 255 ? `LQI ${t.lqi}` : ''].filter(Boolean).join(' · ');
    const route = `CT/1 via ${raw.cameraName || 'Camera'} ${raw.transport === 'serial' ? 'USB-C' : raw.transport === 'usb-network' ? 'USB network' : 'Network'}`;
    const detail = [route, `Device ${device.toUpperCase()}`, `Object ${object.toUpperCase()}`, `Camera ${camera.toUpperCase()}`,
      `Camera checked ${ageText(checkedAge)}`, `IMU ${ageText(sampleAge)}`, radio.admitted === false ? 'Waiting for radio admission' : '',
      t.state === 'stale' ? 'Camera reports stale IMU telemetry' : '',
      volts ? 'Last reported voltage; no calibrated battery percentage or battery sample timestamp' : 'No battery reading reported',
      !gateway || !checked ? 'Cached readings; current controller state is unconfirmed' : 'RSSI and LQI are receiver measurements, not a connection-quality percentage'].filter(Boolean).join(' · ');
    return {key: `tag:${device}`, physical: `tag:${device}`, name: String(raw.name || 'Controller'), deviceId: device, cameraId: camera, objectId: object,
      transport: raw.transport, state, label, battery, batteryState: t.low_battery ? 'low' : t.charging ? 'charging' : volts ? 'reported' : 'unknown',
      batteryStale: !gateway || !checked || t.state !== 'live', metrics, detail, rank: state === 'receiving' ? 6 : state === 'online' ? 5 : gateway ? 2 : 0, checkedAge: checkedAge ?? Infinity};
  }
  function serialSnapshots(records, now = Date.now()) {
    const result = [];
    for (const record of (records || []).slice(0, 4)) {
      const state = record.camera?.state, cameraId = id(state?.identity?.device_id, 12);
      if (!cameraId) continue;
      const cameraAge = elapsed(now, state.seenAt), gatewayConnected = state.phase === 'connected' && state.authenticated === true && cameraAge !== null && cameraAge <= 6000;
      for (const object of (Array.isArray(state.objects) ? state.objects : []).slice(0, 4)) {
        if (object?.enrolled !== true) continue;
        const objectId = id(object.object_id, 16), deviceId = id(object.device_id, 16);
        if (!objectId || !deviceId) continue;
        const value = state.tags?.[object.object_id] || state.tags?.[objectId] || state.tags?.[objectId.toUpperCase()];
        const confirmed = value && (!value.radio?.device_id || id(value.radio.device_id, 16) === deviceId);
        result.push({key: `camera:${cameraId}:${objectId}`, kind: 'tag', transport: 'serial', cameraId,
          cameraName: String(state.identity.name || 'Camera'), objectId, deviceId, name: String(object.label || 'Controller'), gatewayConnected,
          observedAt: confirmed ? value.seenAt : null, radio: confirmed ? value.radio : {}, telemetry: confirmed ? value.telemetry : {}});
      }
    }
    return result;
  }
  function recording(item, speech) {
    if (!speech?.listening || speech.sourceKind === 'computer' || item.state === 'disconnected') return item;
    const key = typeof speech.boardKey === 'string' ? speech.boardKey : '';
    if (!key || key === 'computer:default') return item;
    const selected = item.transport === 'bluetooth' ? item.key === `nrf:bluetooth:${key}` :
      key.toLowerCase() === `camera:${item.cameraId}:${item.objectId}`;
    if (!selected) return item;
    const radioMetrics = item.metrics.split(' · ').filter((value) => !value.endsWith(' Hz')).join(' · ');
    return {...item, state: 'recording', label: 'Recording · IMU paused', rank: 7, batteryStale: item.batteryState !== 'unknown',
      metrics: radioMetrics ? `Last ${radioMetrics}` : '',
      detail: `${item.detail} · Microphone recording intentionally pauses this controller’s IMU transmission. Battery and radio measurements remain the last reported readings.`};
  }
  function summaries({bluetooth: ble = [], serial = [], network = [], speech = null, now = Date.now()} = {}) {
    const merged = new Map();
    for (const snapshot of [...ble.slice(0, 32).map(bluetooth), ...serial.concat(network).slice(0, 32).map((value) => tag(value, now))].filter(Boolean)) {
      const item = recording(snapshot, speech);
      const prior = merged.get(item.physical);
      if (!prior || item.rank > prior.rank || item.rank === prior.rank &&
          (item.checkedAge < prior.checkedAge || item.checkedAge === prior.checkedAge && item.transport === 'serial')) merged.set(item.physical, item);
    }
    return [...merged.values()];
  }
  function rememberSerial(history, records, now = Date.now()) {
    const current = serialSnapshots(records, now), keys = new Set(current.map((item) => item.key));
    for (const [key, prior] of history) if (!keys.has(key)) {
      const owner = records.find((record) => record.camera?.state?.identity?.device_id === prior.cameraId)?.camera?.state;
      if (owner?.phase === 'connected' && owner.authenticated && Array.isArray(owner.objects)) history.delete(key);
      else history.set(key, {...prior, gatewayConnected: false});
    }
    for (const item of current) history.set(item.key, item);
    while (history.size > 32) history.delete(history.keys().next().value);
    return [...history.values()];
  }
  function networkDevices(records, now = Date.now()) {
    return (records || []).slice(0, 4).flatMap((raw) => {
      const item = tag(raw, now); if (!item) return [];
      const t = raw.telemetry || {}, checked = elapsed(now, raw.observedAt), sourceAge = nonnegative(t.age_us);
      const sampleAge = sourceAge !== null && checked !== null ? sourceAge + checked * 1000 : null;
      const live = raw.gatewayConnected === true && checked !== null && checked <= 8000 && t.state === 'live' && sampleAge !== null && sampleAge <= 250000;
      const quaternionAge = nonnegative(t.quaternion_age_us), quaternionSampleAge = quaternionAge !== null && checked !== null ? quaternionAge + checked * 1000 : null;
      const quaternionLive = raw.gatewayConnected === true && checked !== null && checked <= 8000 && quaternionSampleAge !== null && quaternionSampleAge <= 250000;
      const vector = (values, size, label, fresh = live) => Array.isArray(values) && values.length === size && values.every(finite) ? `${fresh ? '' : 'Last '}${label}: ${values.map((v) => v.toFixed(3)).join(', ')}` : '';
      return [{key: `network:${item.cameraId}:${item.objectId}`, camera: `network:${item.cameraId}`, objectId: item.objectId,
        title: item.name, owner: `${raw.cameraName || 'Camera'} · ${raw.transport === 'usb-network' ? 'USB network' : 'Network'}`, live,
        badge: !raw.gatewayConnected ? 'CAMERA OFFLINE' : live ? 'FRESH SAMPLE' : checked === null || checked > 8000 ? 'STATUS STALE' : 'LAST CHECK',
        rate: checked !== null && checked <= 8000 && finite(t.rate_hz) && t.rate_hz >= 0 ? `${t.rate_hz.toFixed(1)} Hz` : '—',
        age: sampleAge === null ? '—' : sampleAge < 1000000 ? `${Math.round(sampleAge / 1000)} ms` : `${(sampleAge / 1000000).toFixed(1)} s`,
        declared: finite(raw.maxImuHz) ? `${raw.maxImuHz} Hz` : '—', radio: item.detail,
        tracking: raw.radio?.tracking_enabled === true ? 'Tracking enabled' : raw.radio?.tracking_enabled === false ? 'Tracking disabled' : '', position: '',
        device: `Device ${item.deviceId.toUpperCase()}`, quaternion: vector(t.quaternion, 4, 'Quaternion', quaternionLive), gyro: vector(t.gyro_rad_s, 3, 'Gyro · rad/s'), acceleration: vector(t.accel_m_s2, 3, 'Accel · m/s²')}];
    });
  }
  function mount(document, window) {
    const host = document?.getElementById('viewControllerHealth');
    if (!host) return null;
    const nodes = new Map(), serialHistory = new Map(); let stopped = false, refreshing = false;
    const visible = () => !document.hidden && !document.getElementById('workspacePanel')?.hidden;
    const setText = (element, value) => { if (element.textContent !== value) element.textContent = value; };
    function render() {
      if (stopped) return;
      const items = summaries({bluetooth: window.P4NrfWorkspace?.health?.() || [],
        serial: rememberSerial(serialHistory, window.P4Workspace?.cameras?.() || []), network: window.P4Controller?.controllerHealth?.() || [],
        speech: window.P4NrfWorkspace?.speechState?.()});
      const present = new Set(items.map((item) => item.key));
      for (const [key, node] of nodes) if (!present.has(key)) { node.remove(); nodes.delete(key); }
      host.hidden = items.length === 0;
      host.setAttribute('aria-label', 'Controller battery and link status');
      for (const item of items) {
        let node = nodes.get(item.key);
        if (!node) {
          node = document.createElement('article'); node.className = 'controller-health-card'; node.tabIndex = 0;
          const top = document.createElement('div'), bottom = document.createElement('div'); top.className = 'controller-health-top'; bottom.className = 'controller-health-bottom';
          for (const [parent, name] of [[top, 'name'], [top, 'link'], [bottom, 'battery'], [bottom, 'metrics']]) {
            const span = document.createElement('span'); span.className = `controller-health-${name}`; node[name] = span; parent.append(span);
          }
          node.append(top, bottom); nodes.set(item.key, node); host.append(node);
        }
        Object.assign(node.dataset, {key: item.key, deviceId: item.deviceId, cameraId: item.cameraId || '', objectId: item.objectId || '',
          transport: item.transport, state: item.state, batteryState: item.batteryState, batteryStale: String(item.batteryStale)});
        setText(node.name, item.name); setText(node.link, item.label); setText(node.battery, item.battery); setText(node.metrics, item.metrics);
        node.title = item.detail;
        node.setAttribute('aria-label', `${item.name}: ${item.battery}; ${item.label}; ${item.metrics}. ${item.transport === 'bluetooth' ? 'Bluetooth' : 'CT/1 through camera'}`);
      }
      return items;
    }
    async function refresh() {
      if (stopped || refreshing || !visible()) return;
      refreshing = true;
      try {
        render(); await window.P4Controller?.refreshControllerHealth?.({live: window.P4Workspace?.controllerMonitoring?.() === true});
        if (!stopped) { render(); document.dispatchEvent(new window.CustomEvent('p4-controllertelemetrychange')); }
      } finally { refreshing = false; }
    }
    const changed = () => { render(); if (visible()) void refresh(); };
    for (const event of ['p4-workspacechange', 'p4-networkchange', 'p4-controllerschange', 'visibilitychange']) document.addEventListener(event, changed);
    const panel = document.getElementById('workspacePanel'), observer = panel ? new window.MutationObserver(() => { if (visible()) void refresh(); }) : null;
    observer?.observe(panel, {attributes: true, attributeFilter: ['hidden']});
    const timer = window.setInterval(() => { if (visible()) void refresh(); }, 250);
    const dispose = () => { stopped = true; window.clearInterval(timer); observer?.disconnect(); for (const event of ['p4-workspacechange', 'p4-networkchange', 'p4-controllerschange', 'visibilitychange']) document.removeEventListener(event, changed); };
    window.addEventListener('pagehide', dispose, {once: true}); render(); if (visible()) void refresh();
    return {render, refresh, dispose};
  }
  return {bluetooth, tag, serialSnapshots, recording, summaries, rememberSerial, networkDevices, mount};
});
