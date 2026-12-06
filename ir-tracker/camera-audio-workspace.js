(function () {
  'use strict';
  const api = window.P4CameraAudio, sources = new Map(), serialSources = new Map();
  let networkSources = [], networkOwner = null, networkAt = 0, pending = null;
  function objects(values) { return (Array.isArray(values) ? values : []).filter((o) => o?.enrolled && /^[0-9a-f]{16}$/i.test(o.object_id || '') && !/^0+$/.test(o.object_id) && /^[0-9a-f]{16}$/i.test(o.device_id || '') && !/^0+$/.test(o.device_id)); }
  function serialChoices() {
    const choices = [], present = new Set();
    for (const record of window.P4Workspace?.cameras?.() || []) {
      const camera = record.camera, state = camera.state, id = state.identity?.device_id;
      if (!id || state.phase !== 'connected' || !state.authenticated || !camera.supported('audio')) continue;
      for (const object of objects(state.objects)) {
        const key = `camera:${id}:${object.object_id}`, cache = serialSources.get(key);
        let source = cache?.source;
        if (!source || cache.epoch !== camera.epoch || source.boardId !== object.device_id) {
          source = new api.Source({transport: api.serialTransport(camera), cameraId: id, objectId: object.object_id, deviceId: object.device_id,
            name: `${object.label || 'Controller'} via ${state.identity.name || 'camera'}`});
          serialSources.set(key, {source, epoch: camera.epoch});
        }
        present.add(key); sources.set(key, source);
        choices.push({key, name: source.displayName + ' · camera USB', available: !state.busy && !camera.updating,
          reason: state.busy || camera.updating ? 'Camera controls are busy' : ''});
      }
    }
    for (const [key, value] of serialSources) if (!present.has(key)) { serialSources.delete(key); if (sources.get(key) === value.source) sources.delete(key); }
    return choices;
  }
  function devices() {
    const choices = serialChoices(), seen = new Set(choices.map((d) => d.key));
    for (const {source, ...choice} of networkSources) if (!seen.has(choice.key) && source.connected) {
      sources.set(choice.key, source); seen.add(choice.key); choices.push(choice);
    }
    for (const [key, source] of sources) if (!seen.has(key) && !source.token && !source.stream) sources.delete(key);
    return choices;
  }
  async function refresh() {
    if (pending) return pending;
    const session = window.P4Controller?.audioSession?.();
    if (!session) { networkSources = []; networkOwner = null; return devices(); }
    if (session.owner === networkOwner && Date.now() - networkAt < 5000) return devices();
    networkOwner = session.owner; networkAt = Date.now();
    pending = (async () => {
      try {
        const response = await session.request('/audio');
        if (!response.ok || !session.valid()) { networkSources = []; return; }
        const capability = await response.json();
        if (capability.supported !== true || capability.rate_hz !== api.RATE) { networkSources = []; return; }
        const registry = await session.request('/objects');
        if (!registry.ok || !session.valid()) { networkSources = []; return; }
        const entries = objects((await registry.json()).objects);
        networkSources = entries.map((object) => {
          const key = `camera:${session.id}:${object.object_id}`, previous = sources.get(key);
          const source = previous && previous.transport.owner === session.owner && previous.connected && previous.boardId === object.device_id ? previous : new api.Source({transport: api.httpTransport(session),
            cameraId: session.id, objectId: object.object_id, deviceId: object.device_id, name: `${object.label || 'Controller'} via ${session.name || 'camera'}`});
          // Prefer the serial instance if both links reach the same camera.
          if (!serialSources.has(key)) sources.set(key, source);
          return {source, key, name: source.displayName + ' · camera WiFi', available: true, reason: ''};
        });
      } catch (_) { networkSources = []; }
      finally { pending = null; window.dispatchEvent(new CustomEvent('p4-audio-sourceschange')); }
    })();
    await pending; return devices();
  }
  async function start(key) {
    const source = sources.get(key);
    if (!source?.connected) throw new Error('Reconnect the selected camera before recording.');
    if (!window.P4NrfWorkspace?.startRelayedSpeech) throw new Error('Refresh the page to load camera speech support.');
    return P4NrfWorkspace.startRelayedSpeech(source);
  }
  window.addEventListener('pagehide', () => { for (const source of new Set(sources.values())) if (source.stream) void source.stopAudioStream(); });
  document.addEventListener('p4-networkchange', () => { networkAt = 0; if (document.getElementById('voiceDialog')?.open) void refresh(); });
  window.P4CameraAudioWorkspace = {devices, refresh, start};
})();
