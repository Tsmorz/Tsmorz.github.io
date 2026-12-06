(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4AudioSources = api.mount(root);
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const NONE = 'none', STORAGE = 'p4-audio-source';
  class Registry {
    constructor({computer, camera = () => null, controllers = () => null, storage, speaking = () => false, changed = () => {}} = {}) {
      this.computer = computer; this.camera = camera; this.controllers = controllers; this.storage = storage; this.speaking = speaking; this.changed = changed; this.owner = null;
      try { this.key = storage?.getItem(STORAGE) || computer?.key || NONE; } catch (_) { this.key = computer?.key || NONE; }
    }
    get locked() { return !!this.owner; }
    get busy() { return this.locked || this.speaking(); }
    selected() { return this.key; }
    devices() {
      const entries = [{key: NONE, name: 'No microphone', kind: 'none', available: true, reason: ''},
        ...(this.camera()?.devices?.() || []), ...(this.controllers()?.speechDevices?.() || []), ...(this.computer ? [this.computer.device()] : [])];
      const seen = new Set(), devices = [];
      for (const entry of entries) {
        if (!entry || typeof entry.key !== 'string' || entry.key.length > 128 || seen.has(entry.key)) continue;
        seen.add(entry.key); devices.push({...entry, kind: entry.kind || entry.sourceKind || (entry.key === this.computer?.key ? 'computer' : 'controller')});
      }
      if (!seen.has(this.key)) devices.push({key: this.key, name: 'Disconnected microphone', kind: 'controller', available: false, reason: 'Reconnect it or choose another microphone'});
      return devices;
    }
    choose(key) {
      if (this.busy || !this.devices().some((device) => device.key === key && device.available)) return false;
      this.key = key; try { this.storage?.setItem(STORAGE, key); } catch (_) {}
      this.changed(); return true;
    }
    source(key = this.key) {
      if (key === NONE) return null;
      if (key === this.computer?.key) return this.computer;
      return this.camera()?.source?.(key) || this.controllers()?.audioSource?.(key) || null;
    }
    lock(owner) {
      if (!owner || this.busy) throw new Error('Finish the current microphone take before recording.');
      this.owner = owner; this.changed();
    }
    release(owner) { if (this.owner === owner) { this.owner = null; this.changed(); } }
    async refresh() { await this.camera()?.refresh?.(); this.changed(); return this.devices(); }
  }
  function mount(root) {
    const computer = root.P4ComputerAudio ? new root.P4ComputerAudio.Source() : null;
    let storage; try { storage = root.localStorage; } catch (_) {}
    const registry = new Registry({computer, camera: () => root.P4CameraAudioWorkspace, controllers: () => root.P4NrfWorkspace, storage,
      speaking: () => !!root.P4VoiceWorkspace?.audioBusy?.(), changed: () => root.dispatchEvent(new root.CustomEvent('p4-audio-selectionchange'))});
    return registry;
  }
  return {NONE, Registry, mount};
});
