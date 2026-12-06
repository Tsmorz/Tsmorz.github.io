(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.P4Controller = api;
    api.mount(root.document, root, {panelId: 'cameraToolsPanel', frameId: 'cameraToolsFrame', noticeId: 'cameraToolsState', linkId: 'cameraToolsStandalone', source: './camera/', label: 'Cameras page', ready: '#hostedCameraConnect', permissions: 'clipboard-write; fullscreen', reportCamera: true});
  }
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  let connection = null;
  let connectionHost = '';
  let connectionSession = null;
  const knownCameras = new Map();
  function usbOrigin(id) {
    return /^[0-9a-f]{12}$/.test(id || '') && !/^0+$/.test(id) ? `http://10.${parseInt(id.slice(8, 10), 16)}.${parseInt(id.slice(10), 16)}.1` : '';
  }
  function networkTransport(session) { return session?.secret && session.route === 'usb-network' && session.host === usbOrigin(session.ownerId) ? 'usb-network' : 'network'; }
  const routeLabel = (transport) => transport === 'usb-network' ? 'USB network' : 'Network';
  const manualConnections = new WeakSet();
  function pauseWiredAutoConnect(child) { if (child && typeof child === 'object') manualConnections.add(child); }
  function consumeWiredAutoConnect(child) { if (!manualConnections.has(child)) return true; manualConnections.delete(child); return false; }
  function cameraConnection() { return connection && {...connection}; }
  function cameraHost(deviceId) { return connection?.state === 'connected' && connection.deviceId === deviceId ? connectionHost : ''; }
  function wiredCameras(workspace = root.P4Workspace) {
    const choices = new Map();
    for (const record of workspace?.cameras?.() || []) {
      const camera = record.camera, state = camera?.state, id = state?.identity?.device_id;
      if (state?.phase !== 'connected' || !camera.transport?.connected || !/^[0-9a-f]{12}$/.test(id || '') || /^0+$/.test(id)) continue;
      choices.set(id, {id, name: String(state.identity.name || 'USB camera').slice(0, 64), host: `http://p4-ir-${id}.local`, usbHost: usbOrigin(id), access: camera.networkAccess?.() || null});
    }
    return [...choices.values()];
  }
  function cameraChoices() {
    const choices = new Map([...knownCameras].map(([id, value]) => [id, {...value, access: null}]));
    for (const value of wiredCameras()) choices.set(value.id, value);
    return [...choices.values()].slice(-4);
  }
  function audioSession() {
    const session = connectionSession, current = connection;
    if (!session || current?.state !== 'connected') return null;
    const epoch = session.epoch, id = current.deviceId;
    return {id, name: current.name, owner: session, epoch, transport: networkTransport(session),
      valid: () => session.epoch === epoch && session.ownerId === id && session.identity?.device_id === id,
      request: session.request.bind(session)};
  }
  // Read-only public health cache. No requests occur unless View asks to refresh
  // an already signed-in camera. One bounded all-object status read replaces
  // separate per-tag polling and shares the existing authenticated transport.
  class ControllerHealthCache {
    constructor({session, now = () => Date.now()} = {}) {
      this.session = session; this.now = now; this.owner = null; this.epoch = null; this.cameraId = ''; this.records = [];
      this.registry = []; this.registryAt = null; this.attemptAt = null; this.pending = null;
    }
    snapshots() {
      const session = this.session?.(), current = session?.valid?.() && session.authenticated;
      return this.records.map((record) => ({...record, gatewayConnected: !!current && session.owner === this.owner && session.epoch === this.epoch && session.id === this.cameraId,
        radio: {...record.radio}, telemetry: {...record.telemetry,
          ...Object.fromEntries(['quaternion', 'gyro_rad_s', 'accel_m_s2'].filter((key) => record.telemetry[key]).map((key) => [key, [...record.telemetry[key]]]))}}));
    }
    async refresh({live = false} = {}) {
      const session = this.session?.();
      if (!session?.authenticated || !session.valid()) return this.snapshots();
      if (this.owner !== session.owner || this.epoch !== session.epoch || this.cameraId !== session.id) {
        this.owner = session.owner; this.epoch = session.epoch; this.cameraId = session.id;
        this.records = []; this.registry = []; this.registryAt = this.attemptAt = null;
      }
      const {owner, epoch, id: cameraId, name: cameraName} = session, now = this.now();
      if (this.pending?.owner === owner && this.pending.epoch === epoch) return this.pending.task;
      if (this.attemptAt !== null && now - this.attemptAt >= 0 && now - this.attemptAt < (live === true ? 200 : 3000)) return this.snapshots();
      this.attemptAt = now;
      const token = {owner, epoch};
      const valid = () => this.owner === owner && this.epoch === epoch && this.cameraId === cameraId && session.valid();
      token.task = (async () => {
        try {
          if (this.registryAt === null || now - this.registryAt >= 10000) {
            const response = await session.request('/objects');
            if (!response.ok || !valid()) return this.snapshots();
            const value = await response.json();
            if (!valid() || !Array.isArray(value.objects) || value.objects.length > 4) return this.snapshots();
            this.registry = value.objects.filter((item) => item?.enrolled === true &&
              /^[0-9a-f]{16}$/i.test(item.object_id || '') && !/^0+$/.test(item.object_id) &&
              /^[0-9a-f]{16}$/i.test(item.device_id || '') && !/^0+$/.test(item.device_id)).map((item) => ({
                objectId: item.object_id.toLowerCase(), deviceId: item.device_id.toLowerCase(), name: String(item.label || 'Controller').slice(0, 64),
                maxImuHz: Number.isFinite(item.max_imu_hz) && item.max_imu_hz >= 0 && item.max_imu_hz <= 1000 ? item.max_imu_hz : null}));
            this.registryAt = this.now();
          }
          // Start of the read is a conservative age bound: a delayed body must
          // not make an old sample look freshly observed on arrival.
          const observedAt = this.now();
          const response = await session.request('/objects/status');
          if (!response.ok || !valid()) return this.snapshots();
          const value = await response.json();
          if (!valid() || !Array.isArray(value.objects) || value.objects.length > 4) return this.snapshots();
          this.records = this.registry.map((item) => {
            const status = value.objects.find((entry) => entry?.object_id?.toLowerCase() === item.objectId &&
              entry.radio?.device_id?.toLowerCase() === item.deviceId);
            const radio = status?.radio || {}, telemetry = status?.telemetry || {};
            const vector = (key, length) => Array.isArray(telemetry[key]) && telemetry[key].length === length && telemetry[key].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6) ? [...telemetry[key]] : null;
            const timestamp = (key) => Number.isSafeInteger(telemetry[key]) && telemetry[key] >= 0 ? telemetry[key] : null;
            return {...item, key: `camera:${cameraId}:${item.objectId}`, kind: 'tag', transport: session.transport === 'usb-network' ? 'usb-network' : 'network',
              cameraId, cameraName: cameraName || 'Camera', observedAt,
              radio: {link_online: radio.link_online, admitted: radio.admitted, tracking_enabled: radio.tracking_enabled, state: radio.state},
              telemetry: {state: telemetry.state, age_us: telemetry.age_us, rate_hz: telemetry.rate_hz,
                source_t_us: timestamp('source_t_us'), quaternion_source_t_us: timestamp('quaternion_source_t_us'), quaternion_age_us: timestamp('quaternion_age_us'),
                battery_mv: telemetry.battery_mv, charging: telemetry.charging, low_battery: telemetry.low_battery,
                rssi_dbm: telemetry.rssi_dbm, lqi: telemetry.lqi,
                quaternion: vector('quaternion', 4), gyro_rad_s: vector('gyro_rad_s', 3), accel_m_s2: vector('accel_m_s2', 3)}};
          });
        } catch (_) { /* Existing cached readings age; a failed refresh cannot become fresh. */ }
        finally { if (this.pending === token) this.pending = null; }
        return this.snapshots();
      })();
      this.pending = token;
      return token.task;
    }
  }
  const controllerHealthCache = new ControllerHealthCache({session: () => {
    const session = audioSession();
    return session ? {...session, authenticated: !!connectionSession?.secret} : null;
  }});
  function controllerHealth() { return controllerHealthCache.snapshots(); }
  async function refreshControllerHealth(options) { await controllerHealthCache.refresh(options); return controllerHealth(); }
  function cameraSnapshot(frame, now = Date.now()) {
    try {
      const session = frame.contentWindow?.TrackerCamera?.session, identity = session?.identity;
      if (!session?.ownerId || session.ownerId !== identity?.device_id || !/^[0-9a-f]{12}$/.test(identity.device_id) || !Number.isFinite(session.freshAt) || session.freshAt <= 0) return null;
      return {transport: networkTransport(session), deviceId: identity.device_id, name: typeof identity.name === 'string' ? identity.name.slice(0, 64) : '', state: now - session.freshAt >= 0 && now - session.freshAt <= 10000 ? 'connected' : 'stale'};
    } catch (_) { return null; }
  }
  // Keep the nRF app in one document. Replacing it when switching tabs would
  // tear down its Bluetooth connections and active recording buffers.
  function mount(document, window, {panelId = 'nrfPanel', frameId = 'controllerFrame', noticeId = 'controllerState', linkId = 'controllerStandalone', source = './nrf/', label = 'controllers', ready = 'script[type="module"]', permissions = 'bluetooth; usb; clipboard-write', reportCamera = false} = {}) {
    const panel = document.getElementById(panelId);
    const frame = document.getElementById(frameId);
    const notice = document.getElementById(noticeId);
    const standalone = document.getElementById(linkId);
    if (!panel || !frame || !notice || !standalone) return null;
    window.P4Dismiss?.watchFrame(frame);
    const url = new URL(source, document.baseURI);
    let started = false, disposed = false, statusTimer = null;
    function publishCamera() {
      if (!reportCamera) return;
      const next = disposed ? null : cameraSnapshot(frame);
      try { connectionSession = next && next.state === 'connected' ? frame.contentWindow.TrackerCamera.session : null; connectionHost = connectionSession?.host || ''; }
      catch (_) { connectionHost = ''; connectionSession = null; }
      if (connectionSession) {
        knownCameras.set(next.deviceId, {id: next.deviceId, name: next.name, host: `http://p4-ir-${next.deviceId}.local`, usbHost: usbOrigin(next.deviceId)});
        while (knownCameras.size > 4) knownCameras.delete(knownCameras.keys().next().value);
      }
      if (JSON.stringify(next) === JSON.stringify(connection)) return;
      connection = next;
      document.dispatchEvent(new window.CustomEvent('p4-networkchange'));
    }
    standalone.href = url.href;
    frame.setAttribute('allow', permissions);
    frame.setAttribute('referrerpolicy', 'same-origin');
    function resize() {
      if (disposed || panel.hidden) return;
      // Measure the shell above the iframe, not a hard-coded header height:
      // appearance changes and narrow screens wrap the navigation differently.
      const top = frame.getBoundingClientRect().top + (window.scrollY || 0);
      panel.style.setProperty('--controller-offset', Math.max(0, Math.round(top)) + 'px');
    }
    function syncTheme() {
      if (disposed || !started) return;
      const theme = document.documentElement.dataset.theme;
      if (theme !== 'light' && theme !== 'dark') return;
      try {
        const child = frame.contentDocument;
        if (child?.documentElement && child.documentElement.dataset.theme !== theme) child.documentElement.dataset.theme = theme;
      } catch (_) { /* A user can follow a link out of the same-origin app. */ }
    }
    function failed() {
      if (disposed) return;
      notice.hidden = false;
      notice.textContent = `The ${label} could not load here. Open it separately to continue.`;
      notice.classList.add('bad');
      standalone.hidden = false;
    }
    function loaded() {
      if (disposed || !started) return;
      try {
        const child = frame.contentDocument;
        if (child?.URL === 'about:blank') return;
        // A 404 also fires load. Check for the app document rather than claiming
        // success because a browser finished loading an error response.
        if (!child?.querySelector(ready)) { failed(); return; }
        notice.hidden = true;
        standalone.hidden = true;
        notice.classList.remove('bad');
        syncTheme(); resize(); publishCamera();
        if (reportCamera && !statusTimer) statusTimer = window.setInterval(publishCamera, 1000);
      } catch (_) { failed(); }
    }
    function show() {
      if (disposed || panel.hidden) return;
      if (!started) {
        started = true;
        notice.hidden = false;
        notice.classList.remove('bad');
        notice.textContent = `Opening ${label}…`;
        frame.src = url.href;
      }
      resize();
    }
    frame.addEventListener('load', loaded);
    frame.addEventListener('error', failed);
    const visibility = new window.MutationObserver(show);
    visibility.observe(panel, {attributes: true, attributeFilter: ['hidden']});
    const theme = new window.MutationObserver(() => { syncTheme(); resize(); });
    theme.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-style', 'data-family']});
    window.addEventListener('resize', resize, {passive: true});
    document.fonts?.ready?.then(resize);
    show();
    return {
      show, syncTheme, resize,
      // Test/teardown helper; deliberately leaves the live iframe in place.
      dispose() {
        disposed = true; visibility.disconnect(); theme.disconnect();
        if (statusTimer) window.clearInterval(statusTimer);
        publishCamera();
        frame.removeEventListener('load', loaded); frame.removeEventListener('error', failed);
        window.removeEventListener('resize', resize);
      }
    };
  }
  return {mount, cameraConnection, cameraSnapshot, cameraHost, wiredCameras, cameraChoices, usbOrigin, networkTransport, routeLabel, pauseWiredAutoConnect, consumeWiredAutoConnect, audioSession, controllerHealth, refreshControllerHealth, ControllerHealthCache};
});
