(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4WorkspaceUI = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  function text(element, value) { value = String(value ?? ''); if (element.textContent !== value) element.textContent = value; }
  class KeyedList {
    constructor(parent, {key, create, update}) { this.parent = parent; this.key = key; this.create = create; this.update = update; this.nodes = new Map(); }
    render(items) {
      const wanted = new Set(items.map(this.key));
      for (const [key, node] of this.nodes) if (!wanted.has(key)) { node.remove(); this.nodes.delete(key); }
      let cursor = this.parent.firstElementChild;
      for (const item of items) {
        const key = this.key(item);
        let node = this.nodes.get(key);
        if (!node) { node = this.create(item); this.nodes.set(key, node); }
        this.update(node, item);
        // Avoid even moving an existing node when its order did not change:
        // re-insertion can disturb keyboard focus and open browser controls.
        if (node !== cursor) this.parent.insertBefore(node, cursor);
        cursor = node.nextElementSibling;
      }
      return this.nodes;
    }
  }
  const selections = new WeakMap();
  function options(select, choices, selected) {
    let state = selections.get(select);
    if (!state) {
      state = {selected: null, keys: '', list: new KeyedList(select, {key: (choice) => String(choice.value),
        create: () => select.ownerDocument.createElement('option'),
        update(option, choice) { const value = String(choice.value), disabled = !!choice.disabled; if (option.value !== value) option.value = value; text(option, choice.label); if (option.disabled !== disabled) option.disabled = disabled; }})};
      for (const option of select.options) state.list.nodes.set(String(option.value), option);
      selections.set(select, state);
    }
    const keys = JSON.stringify(choices.map((choice) => String(choice.value))), changed = keys !== state.keys;
    state.list.render(choices);
    selected = String(selected ?? '');
    // While a native picker is open, its tentative value can differ from the
    // committed application value. A telemetry tick must not overwrite it.
    if ((changed || state.selected !== selected) && select.value !== selected) select.value = selected;
    state.keys = keys; state.selected = selected;
  }
  function createDeviceCard(document) {
    const el = (tag, cls, value) => { const node = document.createElement(tag); if (cls) node.className = cls; if (value) node.textContent = value; return node; };
    const card = el('article', 'device-card panel'), header = el('div', 'device-head'), title = el('div');
    title.append(el('h3'), el('p', 'device-owner')); header.append(title, el('span', 'status-pill'));
    const values = el('div', 'device-readouts');
    for (const label of ['Reported RX', 'Sample age', 'Declared']) { const dl = el('dl'); dl.append(el('dt', '', label), el('dd')); values.append(dl); }
    const detail = el('div', 'device-detail'); for (let i = 0; i < 7; i++) detail.append(el('p'));
    card.append(header, values, detail); return card;
  }
  function paintDeviceCard(card, model) {
    card.dataset.camera = String(model.camera); card.dataset.objectId = model.objectId;
    text(card.querySelector('h3'), model.title); text(card.querySelector('.device-owner'), model.owner);
    const badge = card.querySelector('.status-pill'); text(badge, model.badge); badge.className = `status-pill ${model.live ? 'good' : 'warn'}`;
    const values = card.querySelectorAll('dd'); [model.rate, model.age, model.declared].forEach((value, i) => text(values[i], value));
    const details = card.querySelectorAll('.device-detail p');
    [model.radio, model.tracking, model.position, model.device, model.quaternion, model.gyro, model.acceleration].forEach((value, i) => { text(details[i], value); details[i].hidden = !value; });
    card.p4DeviceSnapshot = model;
  }
  function previewError(error, generation, state) { return state.generation !== generation && state.error ? state.error : error.message; }
  class CameraConnections {
    constructor({records, create, changed = () => {}, limit = 4}) { this.records = records; this.create = create; this.changed = changed; this.limit = limit; }
    active(record) { const camera = record.camera; return record.reconnecting || camera.state.phase !== 'disconnected' || camera.transport.connected || camera.updating || camera.audioStreaming || camera.state.busy; }
    reason(record, ownAttempt = false) {
      const camera = record.camera;
      if (camera.updating) return 'Wait for this camera’s firmware update to finish before reconnecting.';
      if (camera.audioStreaming) return 'Stop this camera’s microphone recording before reconnecting.';
      if ((record.reconnecting && !ownAttempt) || camera.state.busy || ['connecting', 'disconnecting'].includes(camera.state.phase)) return 'Wait for this camera’s current operation to finish.';
      if (camera.transport.connected || camera.state.phase === 'connected') return 'That camera is already connected.';
      return '';
    }
    async open(port) {
      let record = this.records.get(port);
      if (record) { const reason = this.reason(record); if (reason) throw new Error(reason); }
      if ([...this.records.values()].filter((item) => item !== record && this.active(item)).length >= this.limit)
        throw new Error('Four cameras are connected. Disconnect one before adding or reconnecting another.');
      if (!record) {
        // Never acquire or close a port already held by recovery or another app.
        if (port.readable || port.writable) throw new Error('This port is already open. Finish its update or close the other serial connection first.');
        record = this.create(port); this.records.set(port, record);
      }
      record.reconnecting = true; this.changed(record);
      try {
        if (record.camera.transport.closing) await record.camera.transport.closing;
        if (this.records.get(port) !== record) throw new Error('This camera was removed before it could reconnect.');
        const reason = this.reason(record, true); if (reason) throw new Error(reason);
        if (port.readable || port.writable) throw new Error('This port is already open. Finish its update or close the other serial connection first.');
        const expected = record.camera.expectedId || record.camera.state.identity?.device_id || '';
        await record.camera.connect(port, expected);
        if (this.records.get(port) !== record || record.camera.state.phase !== 'connected' || !record.camera.transport.connected)
          throw new Error(record.camera.state.message || 'The camera disconnected before reconnecting finished.');
        return record;
      } finally { record.reconnecting = false; this.changed(record); }
    }
  }
  return {text, KeyedList, options, createDeviceCard, paintDeviceCard, previewError, CameraConnections};
});
