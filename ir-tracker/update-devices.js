(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4UpdateDevices = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const MANUAL = {
    'camera:serial': {kind: 'camera', transport: 'serial', name: 'Connect camera · USB'},
    'camera:ota': {kind: 'camera', transport: 'ota', name: 'Connect camera · WiFi'},
    'camera:recovery': {kind: 'camera', transport: 'recovery', name: 'P4 USB recovery'},
    'controller:new': {kind: 'controller', transport: 'bluetooth', name: 'Connect controller · Bluetooth / USB'}
  };
  const cameraId = (id) => typeof id === 'string' && /^[0-9a-f]{12}$/.test(id) && !/^0+$/.test(id);
  function inventory({cameras = [], network = null, controllers = []} = {}) {
    const devices = [];
    for (const record of cameras) {
      const state = record.camera?.state, id = state?.identity?.device_id;
      if (!cameraId(id) || state.phase !== 'connected' || !record.camera.transport?.connected) continue;
      const chip = state.status?.c6?.chip, radio = chip === 'esp32c5' ? 'c5' : chip === 'esp32c6' ? 'c6' : null;
      devices.push({key: `p4:serial:${id}:${record.number}`, kind: 'camera', transport: 'serial', record: String(record.number), deviceId: id,
        name: state.identity.name || `Camera ${id.slice(-6)}`, model: radio ? `P4 + ${radio.toUpperCase()}` : 'P4 camera', radio,
        version: state.status?.version || null, authenticated: !!state.authenticated});
    }
    if (cameraId(network?.deviceId) && network.state === 'connected' && !devices.some((d) => d.deviceId === network.deviceId)) devices.push({key: `p4:ota:${network.deviceId}`, kind: 'camera', transport: 'ota', deviceId: network.deviceId,
      name: network.name || `Camera ${network.deviceId.slice(-6)}`, model: 'P4 camera', version: null});
    for (const controller of controllers) {
      if (!controller || typeof controller.key !== 'string' || !controller.key.startsWith('nrf:') || controller.kind !== 'controller' || !['bluetooth', 'usb'].includes(controller.transport) || (!controller.connected && !controller.updating)) continue;
      devices.push({key: controller.key, kind: 'controller', transport: controller.transport, name: String(controller.name || 'Controller'),
        model: String(controller.model || 'nRF controller'), version: controller.version || null, available: controller.available !== false,
        reason: controller.reason || null, updating: !!controller.updating});
    }
    return devices.filter((device, index) => devices.findIndex((other) => other.key === device.key) === index);
  }
  class Selection {
    constructor() { this.key = ''; this.pinned = false; this.devices = []; this.previous = null; }
    refresh(devices) {
      this.devices = devices;
      if (!this.pinned && !devices.some((d) => d.key === this.key)) this.key = devices.length === 1 ? devices[0].key : '';
      const current = this.current(); if (current) this.previous = {...current};
      return this.current();
    }
    choose(key) {
      if (key && !MANUAL[key] && !this.devices.some((d) => d.key === key)) throw new Error('Choose a connected device.');
      this.key = key; this.pinned = !!key;
      return this.refresh(this.devices);
    }
    current() { return this.devices.find((d) => d.key === this.key) || (MANUAL[this.key] ? {key: this.key, ...MANUAL[this.key], manual: true} : null); }
    lastKnown() { return this.previous?.key === this.key ? {...this.previous} : null; }
    get missing() { return !!this.key && !this.current(); }
  }
  function targetFor(image, device) {
    if (device?.kind !== 'camera' || !image || !['p4', 'c5', 'c6'].includes(image.chip)) return null;
    return image.chip;
  }
  return {MANUAL, inventory, Selection, targetFor};
});
