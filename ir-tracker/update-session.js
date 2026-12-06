(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Updates = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function aborted(signal) { if (signal?.aborted) throw new DOMException('Update cancelled.', 'AbortError'); }
  function radioOf(status) {
    const value = String(status?.c6?.chip || status?.radio || '').toLowerCase();
    return ['c5', 'esp32c5', 'esp32-c5'].includes(value) ? 'c5' : ['c6', 'esp32c6', 'esp32-c6'].includes(value) ? 'c6' : null;
  }
  function normalizeHost(value) {
    const input = String(value).trim();
    let url;
    try { url = new URL(input.includes('://') ? input : `http://${input}`); } catch (_) { throw new Error('Enter the camera’s .local name or private network IP address.'); }
    const host = url.hostname, octets = host.split('.').map(Number);
    const privateIP = /^\d+\.\d+\.\d+\.\d+$/.test(host) && octets.every((n) => n >= 0 && n <= 255) && (octets[0] === 10 || octets[0] === 192 && octets[1] === 168 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31);
    if (!input || url.protocol !== 'http:' || url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/' || !(privateIP || /^p4-ir(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\.local$/.test(host))) throw new Error('Use an HTTP camera address on your local network, without a path, password or port.');
    return url.origin;
  }
  function checkIdentity(status, expected) {
    const id = status?.identity?.device_id;
    if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id) || /^0{12}$/.test(id)) throw new Error('The device did not identify itself as a P4 IR camera.');
    if (expected && id !== expected) throw new Error('Camera identity changed. Connect to the intended camera again.');
    return id;
  }
  function assertMatch(image, target, radio) {
    if (!image || !(image.bytes instanceof Uint8Array) || image.kind !== 'application') throw new Error('Use an application image for updates. Factory images belong in USB recovery.');
    if (!['p4', 'c5', 'c6'].includes(target)) throw new Error('Choose the processor to update.');
    if (!['c5', 'c6'].includes(radio)) throw new Error('The camera has not reported its radio variant. Reconnect with current firmware.');
    if (image.chip !== target || (target === 'p4' ? image.radio !== radio : target !== radio)) throw new Error('The selected firmware does not match this camera and its radio.');
  }
  function assertConnection(device, {transport, deviceId, host, expectedHost, record} = {}) {
    if (device && (device.kind !== 'camera' || device.transport !== transport)) throw new Error('Connect using the selected device and transport.');
    if (device && !device.manual && device.deviceId !== deviceId) throw new Error('This connection belongs to a different camera. Choose that camera or reconnect the selected device.');
    if (transport === 'ota' && normalizeHost(host) !== normalizeHost(expectedHost)) throw new Error('The camera address changed. Connect to the selected address again.');
    if (transport === 'serial' && device?.record && device.record !== String(record)) throw new Error('The USB connection belongs to a different camera. Choose it before updating.');
  }
  function base64(bytes) {
    let value = ''; for (const byte of bytes) value += String.fromCharCode(byte);
    return btoa(value);
  }
  function acknowledgement(data, expected, size) {
    if (!data || data.written !== expected || data.size !== size) throw new Error('The camera acknowledged a different firmware offset. Reconnect before retrying.');
  }
  class SerialSession {
    constructor(camera) { this.camera = camera; }
    async write(image, target, {signal, onProgress = () => {}} = {}) {
      const camera = this.camera;
      assertMatch(image, target, radioOf(camera.state.status));
      if (!camera.state.authenticated || !camera.supported('update_begin')) throw new Error('Sign in to a camera with serial update support, or use USB recovery for a P4 factory image.');
      let begun = false, committed = false;
      await camera.pauseForUpdate();
      try {
        aborted(signal);
        let response = await camera.command('update_begin', {target, size: image.size, probe: base64(image.bytes.subarray(0, 320))});
        begun = true; acknowledgement(response, 320, image.size);
        const chunk = response.chunk_bytes;
        if (!Number.isInteger(chunk) || chunk < 1 || chunk > 384) throw new Error('Unsupported serial update chunk size.');
        let offset = 320;
        onProgress({phase: 'uploading', written: offset, size: image.size});
        while (offset < image.size) {
          aborted(signal);
          const end = Math.min(offset + chunk, image.size);
          response = await camera.command('update_chunk', {offset, data: base64(image.bytes.subarray(offset, end))});
          acknowledgement(response, end, image.size); offset = end;
          onProgress({phase: 'uploading', written: offset, size: image.size});
        }
        aborted(signal);
        onProgress({phase: 'committing', written: image.size, size: image.size});
        response = await camera.command('update_finish'); committed = true;
        if (!response.needs_restart || !['writing', 'restarting'].includes(response.state)) throw new Error('The camera did not confirm firmware handoff. Reconnect and verify its running version.');
        onProgress({phase: response.state, written: image.size, size: image.size});
        return {...response, verified: false};
      } finally {
        if (begun && !committed && camera.transport.connected) { try { await camera.command('update_abort'); } catch (_) {} }
        // A radio continues writing after handoff. The controller releases
        // the reservation only after that stage finishes or disconnects.
        if (!committed) camera.resumeAfterUpdate();
      }
    }
  }
  class OtaSession {
    constructor({fetcher = globalThis.fetch, sleep = delay, now = () => Date.now()} = {}) {
      this.fetcher = fetcher.bind(globalThis); this.sleep = sleep; this.now = now; this.host = ''; this.token = ''; this.status = null; this.id = '';
    }
    async request(path, {body, signal, timeout = 15000} = {}) {
      const controller = new AbortController(), cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, {once: true});
      const timer = setTimeout(cancel, timeout);
      try {
        aborted(signal);
        const response = await this.fetcher(this.host + path, {method: body ? 'POST' : 'GET', body,
          headers: {...(body ? {'Content-Type': 'application/octet-stream'} : {}), 'X-Token': this.token},
          signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', targetAddressSpace: 'local'});
        if (!response.ok) throw new Error((await response.text()).slice(0, 240) || `Camera returned HTTP ${response.status}.`);
        return body ? response.text() : response.json();
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
    async connect(host, token, {signal} = {}) {
      this.close(); this.host = normalizeHost(host);
      if (typeof token !== 'string' || !token || new TextEncoder().encode(token).length > 64 || /[\x00-\x1f\x7f]/.test(token)) throw new Error('Enter this camera’s password.');
      this.token = token;
      try {
        const status = await this.request('/status', {signal});
        this.id = checkIdentity(status);
        if (status.password !== true || status.signed_in !== true) throw new Error('The camera did not accept the password. Set its password on the camera page first if needed.');
        if (!radioOf(status)) throw new Error('The camera did not report its radio variant.');
        this.status = status; return status;
      } catch (error) { this.close(); throw error; }
    }
    async write(image, target, {signal, onProgress = () => {}} = {}) {
      if (!this.id || !this.token) throw new Error('Connect and sign in to the camera first.');
      const before = await this.request('/status', {signal}); checkIdentity(before, this.id);
      if (before.signed_in !== true) throw new Error('Camera sign-in expired. Connect again.');
      if (before.ota_pending === true) throw new Error('Wait for the camera to confirm its current boot before updating again.');
      if (before.wifi?.off || before.wifi?.requested || before.wifi?.tracking_off) throw new Error('Wait for WiFi to resume before updating.');
      assertMatch(image, target, radioOf(before));
      onProgress({phase: 'uploading', written: 0, size: image.size, indeterminate: true});
      await this.request(target === 'p4' ? '/ota' : '/c6/update', {body: image.bytes, signal, timeout: 180000});
      onProgress({phase: target === 'p4' ? 'restarting' : 'writing', written: image.size, size: image.size});
      return {state: target === 'p4' ? 'restarting' : 'writing', needs_restart: true, verified: false, before};
    }
    async verify(image, target, before, {signal, onProgress = () => {}, timeout = 300000} = {}) {
      const start = this.now(); let restarted = false, previous = before.uptime_s;
      while (this.now() - start < timeout) {
        aborted(signal); await this.sleep(1500);
        let status;
        try { status = await this.request('/status', {signal, timeout: 6000}); }
        catch (error) { if (signal?.aborted) throw error; continue; }
        checkIdentity(status, this.id);
        if (Number.isFinite(status.uptime_s) && Number.isFinite(previous) && status.uptime_s < previous) restarted = true;
        const oldVersion = target === 'p4' ? before.version : before.c6?.version;
        const newVersion = target === 'p4' ? status.version : status.c6?.version;
        if (oldVersion !== image.version && newVersion === image.version) restarted = true;
        previous = status.uptime_s;
        if (status.c6?.update?.state === 'failed') throw new Error(status.c6.update.why || 'The radio update failed.');
        const running = target === 'p4' ? status.version : status.c6?.version;
        onProgress({phase: restarted ? 'verifying' : status.c6?.update?.state || 'restarting', written: image.size, size: image.size});
        if (restarted && status.uptime_s >= 20 && running === image.version && status.ota_pending === false) { this.status = status; return {verified: true, status}; }
      }
      return {verified: false};
    }
    close() { this.token = ''; this.status = null; this.id = ''; this.host = ''; }
  }
  return {normalizeHost, radioOf, checkIdentity, assertMatch, assertConnection, base64, acknowledgement, SerialSession, OtaSession};
});
