(function () {
  'use strict';
  const api = window.P4CameraAudio, sources = new Map(), serialSources = new Map();
  let networkSources = [], networkOwner = null, networkEpoch = null, networkAt = 0, pending = null;
  function objects(values) { return (Array.isArray(values) ? values : []).filter((o) => o?.enrolled && /^[0-9a-f]{16}$/i.test(o.object_id || '') && !/^0+$/.test(o.object_id) && /^[0-9a-f]{16}$/i.test(o.device_id || '') && !/^0+$/.test(o.device_id)); }
  function nativeChoice(id, name, info, firmware, busy, route) {
    const supported = firmware && api.nativeCapability(info, id);
    const reason = !firmware ? 'Update camera firmware to use its microphone.' : !info ? 'Checking the camera microphone…' :
      !supported ? info.reason || 'The camera microphone is unavailable.' : busy ? 'Camera controls are busy' : '';
    return {key: `camera:${id}:native`, name: `${name || 'Camera'} microphone · camera ${route}`, sourceKind: 'camera', supported, available: supported && !busy, reason};
  }
  function serialChoices() {
    const choices = [], present = new Set();
    for (const record of window.P4Workspace?.cameras?.() || []) {
      const camera = record.camera, state = camera.state, id = state.identity?.device_id;
      if (!/^[0-9a-f]{12}$/i.test(id || '') || /^0+$/.test(id) || state.phase !== 'connected' || !state.authenticated || !camera.transport.connected) continue;
      const native = nativeChoice(id, state.identity.name, state.microphone, camera.supported('microphone'), state.busy || camera.updating, 'USB');
      present.add(native.key); choices.push(native);
      if (native.supported) {
        let cached = serialSources.get(native.key);
        if (!cached || cached.epoch !== camera.epoch || cached.source.transport.owner !== camera) {
          cached = {epoch: camera.epoch, source: new api.NativeSource({transport: api.serialTransport(camera, {native: true}), cameraId: id, name: `${state.identity.name || 'Camera'} microphone`})};
          serialSources.set(native.key, cached);
        }
        sources.set(native.key, cached.source);
      } else if (!sources.get(native.key)?.token) sources.delete(native.key);
      for (const object of camera.supported('audio') ? objects(state.objects) : []) {
        const key = `camera:${id}:${object.object_id}`, cache = serialSources.get(key);
        let source = cache?.source;
        if (!source || cache.epoch !== camera.epoch || source.boardId !== object.device_id) {
          source = new api.Source({transport: api.serialTransport(camera), cameraId: id, objectId: object.object_id, deviceId: object.device_id,
            name: `${object.label || 'Controller'} via ${state.identity.name || 'camera'}`});
          serialSources.set(key, {source, epoch: camera.epoch});
        }
        present.add(key); sources.set(key, source);
        choices.push({key, name: source.displayName + ' · camera USB', sourceKind: 'controller', available: !state.busy && !camera.updating,
          reason: state.busy || camera.updating ? 'Camera controls are busy' : ''});
      }
    }
    for (const [key, value] of serialSources) if (!present.has(key)) { serialSources.delete(key); if (sources.get(key) === value.source) sources.delete(key); }
    return choices;
  }
  function devices() {
    const choices = serialChoices(), seen = new Set(choices.map((d) => d.key));
    for (const {source, valid, ...choice} of networkSources) if (source ? source.connected : valid?.()) {
      const index = choices.findIndex((device) => device.key === choice.key);
      if (seen.has(choice.key) && !(index >= 0 && choices[index].sourceKind === 'camera' && choices[index].supported === false && source)) continue;
      if (source) sources.set(choice.key, source); seen.add(choice.key);
      if (index >= 0) choices[index] = choice; else choices.push(choice);
    }
    for (const [key, source] of sources) if (!seen.has(key) && !source.token && !source.stream) sources.delete(key);
    return choices;
  }
  async function refresh() {
    if (pending) return pending;
    const session = window.P4Controller?.audioSession?.();
    if (!session) { networkSources = []; networkOwner = networkEpoch = null; return devices(); }
    if (session.owner === networkOwner && session.epoch === networkEpoch && !networkSources.some((choice) => choice.source && !choice.source.connected) && Date.now() - networkAt < 5000) return devices();
    networkOwner = session.owner; networkEpoch = session.epoch; networkAt = Date.now();
    pending = (async () => {
      const found = [];
      try {
        let nativeInfo = null, nativeFirmware = false;
        try {
          const response = await session.request('/microphone');
          nativeFirmware = response.ok;
          if (response.ok) nativeInfo = await response.json();
        } catch (_) { /* Older firmware has no native microphone endpoint. */ }
        if (!session.valid()) { networkSources = []; return; }
        const networkLabel = session.transport === 'usb-network' ? 'USB network' : 'Network';
        const native = nativeChoice(session.id, session.name, nativeInfo, nativeFirmware, false, networkLabel);
        let nativeSource = null;
        if (native.supported) {
          const previous = sources.get(native.key);
          nativeSource = previous?.transport.owner === session.owner && previous.connected ? previous : new api.NativeSource({transport: api.httpTransport(session, {native: true}), cameraId: session.id, name: `${session.name || 'Camera'} microphone`});
        }
        found.push({...native, source: nativeSource, valid: session.valid});
        const response = await session.request('/audio');
        if (!session.valid()) { networkSources = []; return; }
        if (!response.ok) { networkSources = found; return; }
        const capability = await response.json();
        if (!session.valid()) { networkSources = []; return; }
        if (capability.supported !== true || capability.rate_hz !== api.RATE) { networkSources = found; return; }
        const registry = await session.request('/objects');
        if (!registry.ok || !session.valid()) { networkSources = session.valid() ? found : []; return; }
        const entries = objects((await registry.json()).objects);
        if (!session.valid()) { networkSources = []; return; }
        networkSources = [...found, ...entries.map((object) => {
          const key = `camera:${session.id}:${object.object_id}`, previous = sources.get(key);
          const source = previous && previous.transport.owner === session.owner && previous.connected && previous.boardId === object.device_id ? previous : new api.Source({transport: api.httpTransport(session),
            cameraId: session.id, objectId: object.object_id, deviceId: object.device_id, name: `${object.label || 'Controller'} via ${session.name || 'camera'}`});
          // Prefer the serial instance if both links reach the same camera.
          if (!serialSources.has(key)) sources.set(key, source);
          return {source, key, name: source.displayName + ' · camera ' + networkLabel, sourceKind: 'controller', available: true, reason: ''};
        })];
      } catch (_) { networkSources = session.valid() ? found : []; }
      finally { pending = null; window.dispatchEvent(new CustomEvent('p4-audio-sourceschange')); }
    })();
    await pending; return devices();
  }
  async function start(key) {
    const selected = source(key);
    if (!selected) throw new Error('Reconnect the selected camera before recording.');
    if (!window.P4NrfWorkspace?.startRelayedSpeech) throw new Error('Refresh the page to load camera speech support.');
    return P4NrfWorkspace.startRelayedSpeech(selected);
  }
  function source(key) {
    const choice = devices().find((device) => device.key === key), value = sources.get(key);
    return choice && choice.supported !== false && value?.connected ? value : null;
  }
  window.addEventListener('pagehide', () => { for (const source of new Set(sources.values())) if (source.stream) void source.stopAudioStream(); });
  document.addEventListener('p4-networkchange', () => { networkAt = 0; if (document.getElementById('voiceDialog')?.open) void refresh(); });
  window.P4CameraAudioWorkspace = {devices, refresh, start, source};
})();
