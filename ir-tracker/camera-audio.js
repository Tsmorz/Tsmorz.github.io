(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4CameraAudio = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const RATE = 8000, FRAME_BYTES = 72, MAX_BATCH = 16, MAX_SAMPLES = RATE * 30;
  const u32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  const hexId = (v) => typeof v === 'string' && /^[0-9a-f]{16}$/i.test(v) && !/^0+$/.test(v);
  const cameraIdOk = (v) => typeof v === 'string' && /^[0-9a-f]{12}$/i.test(v) && !/^0+$/.test(v);
  const owners = new WeakMap();
  function nativeCapability(info, cameraId) {
    return cameraIdOk(cameraId) && !!info && info.supported === true && info.source_id === 'native' && info.rate_hz === RATE && info.codec === 'ima-adpcm' && info.frame_samples === 120 &&
      cameraIdOk(info.camera_id) && info.camera_id.toLowerCase() === cameraId.toLowerCase();
  }
  function decodeBatch(reply, {stream, objectId, deviceId, cameraId, native = false, after = 0, decode}) {
    const binding = native ? cameraIdOk(cameraId) && reply?.source_id === 'native' && cameraIdOk(reply.camera_id) && reply.camera_id.toLowerCase() === cameraId.toLowerCase() :
      String(reply?.object_id).toLowerCase() === objectId.toLowerCase() && String(reply?.device_id).toLowerCase() === deviceId.toLowerCase();
    if (!reply || !binding || !u32(reply.stream_id) || reply.stream_id !== stream || reply.rate_hz !== RATE || reply.codec !== 'ima-adpcm') throw new Error('The audio source changed. Start a new take.');
    if (!u32(reply.next_cursor) || reply.next_cursor < after || typeof reply.data !== 'string' || reply.data.length > MAX_BATCH * FRAME_BYTES / 3 * 4 || reply.data.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(reply.data)) throw new Error('The camera returned invalid audio data.');
    let binary; try { binary = atob(reply.data); } catch (_) { throw new Error('The camera returned invalid audio data.'); }
    if (binary.length % FRAME_BYTES || binary.length > FRAME_BYTES * MAX_BATCH) throw new Error('The camera returned an invalid audio batch.');
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer), chunks = [];
    for (let at = 0; at < bytes.length; at += FRAME_BYTES) {
      const id = view.getUint32(at, true), firstSample = view.getUint32(at + 4, true), predictor = view.getInt16(at + 8, true), stepIndex = bytes[at + 10], count = bytes[at + 11];
      if (id !== stream || !count || count > 120 || count % 2 || stepIndex > 88 || firstSample + count > MAX_SAMPLES) throw new Error('An audio packet belongs to another take or has invalid samples.');
      chunks.push({firstSample, samples: decode(bytes.subarray(at + 12, at + 12 + count / 2), {predictor, stepIndex})});
    }
    return {chunks, next: reply.next_cursor, state: reply.state, reason: reply.reason || reply.error || '', dropped: reply.dropped_packets || 0,
      complete: reply.complete === true, stopping: reply.stopping === true, lost: reply.lost_samples || 0, acknowledged: reply.acknowledged === true, micReady: reply.mic_ready === true};
  }
  function serialTransport(camera, {native = false} = {}) {
    const epoch = camera.epoch, cameraId = camera.state.identity?.device_id;
    const valid = () => camera.epoch === epoch && camera.transport.connected && camera.state.phase === 'connected' && camera.state.authenticated && !camera.updating &&
      (!native || cameraIdOk(cameraId) && camera.state.identity?.device_id === cameraId);
    const call = async (op, args) => { if (!valid()) throw new Error('The camera disconnected or changed sessions.'); const value = await camera.command(op, args); if (!valid()) throw new Error('The camera disconnected or changed sessions.'); return value; };
    const prefix = native ? 'microphone' : 'audio';
    return {kind: 'serial', owner: camera, valid,
      start: (id) => call(prefix + '_start', native ? {} : {object_id: id}), renew: (id) => call(prefix + '_renew', {size: id}),
      stop: (id) => call(prefix + '_stop', {size: id}), read: (id, after) => call(prefix + '_read', {size: id, offset: after}),
      acquire(token) { if (owners.has(camera)) throw new Error('This camera microphone is already in use.'); if (!valid() || !camera.canEdit()) throw new Error('Wait for a fresh signed-in camera before recording.'); owners.set(camera, token); camera.audioStreaming = true; camera.state.busy = true; camera.emit(); },
      release(token) { if (owners.get(camera) !== token) return; owners.delete(camera); if (camera.epoch === epoch) { camera.audioStreaming = false; camera.state.busy = false; camera.emit(); } }
    };
  }
  function httpTransport({request, valid, owner}, {native = false} = {}) {
    const json = async (path, body) => {
      if (!valid()) throw new Error('The camera connection changed.');
      const response = await request(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || value.reason || 'The camera could not stream this microphone.');
      if (!valid()) throw new Error('The camera connection changed.'); return value;
    };
    const path = native ? '/microphone' : '/audio';
    return {kind: 'wifi', owner, valid,
      start: (id) => json(path, native ? {action: 'start'} : {action: 'start', object_id: id}), renew: (id) => json(path, {action: 'renew', stream_id: id}),
      stop: (id) => json(path, {action: 'stop', stream_id: id}), read: (id, after) => json(`${path}?stream=${id}&after=${after}`),
      acquire(token) { if (owners.has(owner)) throw new Error('This camera microphone is already in use.'); owners.set(owner, token); },
      release(token) { if (owners.get(owner) === token) owners.delete(owner); }
    };
  }
  class Source {
    constructor({transport, cameraId, objectId, deviceId, native = false, name, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => Date.now()}) {
      if (!cameraIdOk(cameraId) || !native && (!hexId(objectId) || !hexId(deviceId))) throw new Error(native ? 'Choose a connected camera microphone.' : 'Choose an enrolled microphone source.');
      this.transport = transport; this.native = native; this.cameraId = cameraId; this.objectId = objectId; this.boardId = native ? cameraId : deviceId; this.displayName = name;
      this.key = `camera:${cameraId}:${native ? 'native' : objectId}`; this.sourceKind = native ? 'camera' : 'controller'; this.info = {micRateHz: RATE}; this.canStreamAudio = true; this.route = 'camera'; this.sleep = sleep; this.now = now;
      this.speechRoute = (native ? 'camera-native-' : 'camera-') + (transport.kind === 'serial' ? 'serial' : 'wifi');
      this.generation = 0; this.stream = 0; this.cursor = 0; this.running = false; this.audioIncomplete = false; this.stopTask = null; this.token = null; this.pendingStart = null; this.pendingRelease = null;
    }
    get connected() { return this.transport.valid(); }
    async startAudioStream(onChunk, decode) {
      if (this.pendingStart || this.running || this.stream || this.token || this.stopTask) throw new Error('This microphone is already recording.');
      const token = {}, generation = ++this.generation; this.pendingStart = token; this.token = token; this.onChunk = onChunk; this.decode = decode; this.audioIncomplete = false; this.cursor = 0;
      try {
        this.transport.acquire(token);
        const reply = await this.transport.start(this.objectId);
        if (!u32(reply.stream_id) || !reply.stream_id) throw new Error(reply.reason || 'The camera did not create an audio take.');
        // A cancelled pending START still owns its late reply. Stop that exact
        // producer without ever assigning its ID into a newer take's state.
        if (generation !== this.generation) {
          const stopped = await this.transport.stop(reply.stream_id).catch(() => null);
          // A native STOP replies before its I2S worker has closed. Keep the
          // shared source fence until the cancelled late producer is closed.
          if (this.native && stopped?.stopping) {
            const deadline = this.now() + 3500; let cursor = 0;
            for (let i = 0; i < 64 && this.transport.valid(); i++) {
              const value = await this.transport.read(reply.stream_id, cursor);
              const batch = decodeBatch(value, {stream: reply.stream_id, native: true, cameraId: this.cameraId, after: cursor, decode: this.decode});
              cursor = batch.next;
              if (!batch.stopping && ['stopped', 'refused'].includes(batch.state) && batch.chunks.length < MAX_BATCH || this.now() >= deadline) break;
              if (batch.chunks.length < MAX_BATCH) await this.sleep(this.transport.kind === 'serial' ? 200 : 100);
            }
          }
          throw new Error('The take was cancelled.');
        }
        this.stream = reply.stream_id; this.renewed = this.now();
        const deadline = this.now() + 5000;
        while (generation === this.generation) {
          const batch = await this.read();
          if (generation !== this.generation) throw new Error('The take was cancelled.');
          if (batch.state === 'streaming') {
            if (!batch.acknowledged || !batch.micReady) throw new Error(`The ${this.native ? 'camera' : 'controller'} did not confirm a working microphone.`);
            this.running = true; this.loopTask = this.loop(generation); return;
          }
          if (!['starting', 'querying'].includes(batch.state) || this.now() >= deadline) throw new Error(batch.reason || `The ${this.native ? 'camera' : 'controller'} microphone did not confirm audio streaming.`);
          await this.sleep(200);
        }
        throw new Error('The take was cancelled.');
      } catch (error) { await this.stopAudioStream().catch(() => {}); throw error; }
      finally {
        if (this.pendingStart === token) {
          this.pendingStart = null;
          if (this.pendingRelease === token) { this.pendingRelease = null; this.releaseToken(token); }
        }
      }
    }
    releaseToken(token) {
      if (!token || this.token !== token) return;
      this.token = null; this.onChunk = null; this.decode = null; this.transport.release(token);
    }
    async read() {
      const generation = this.generation, stream = this.stream, cursor = this.cursor;
      const reply = await this.transport.read(stream, cursor);
      if (generation !== this.generation || stream !== this.stream) throw new Error('The audio take was cancelled.');
      const batch = decodeBatch(reply, {stream, native: this.native, cameraId: this.cameraId, objectId: this.objectId, deviceId: this.boardId, after: cursor, decode: this.decode});
      this.cursor = batch.next;
      if (batch.dropped || batch.lost) this.audioIncomplete = true;
      for (const chunk of batch.chunks) this.onChunk(chunk);
      return batch;
    }
    async loop(generation) {
      try {
        while (this.running && generation === this.generation) {
          await this.sleep(this.transport.kind === 'serial' ? 200 : 100);
          if (!this.running || generation !== this.generation) return;
          if (this.now() - this.renewed >= 900) {
            await this.transport.renew(this.stream);
            if (!this.running || generation !== this.generation) return;
            this.renewed = this.now();
          }
          const batch = await this.read();
          if (!this.running || generation !== this.generation) return;
          if (batch.state !== 'streaming' && !batch.stopping && batch.chunks.length < MAX_BATCH) { if (!batch.complete) this.audioIncomplete = true; this.running = false; this.onChunk(null); return; }
        }
      } catch (_) { if (generation === this.generation && this.running) { this.audioIncomplete = true; this.running = false; this.onChunk(null); } }
    }
    cancelAudioStart() {
      if (!this.pendingStart || this.running) return;
      this.audioIncomplete = true;
      return this.stopAudioStream();
    }
    stopAudioStream() {
      if (this.stopTask) return this.stopTask;
      ++this.generation; this.running = false;
      const stream = this.stream, token = this.token;
      const task = this.stopTask = (async () => {
        try {
          if (stream && this.transport.valid()) {
            await this.transport.stop(stream);
            const deadline = this.now() + 3500;
            let finished = false;
            // STOP waits for the tag's acknowledgement; packets already in
            // flight still belong to this take and must reach Whisper.
            for (let i = 0; i < 64; i++) {
              const batch = await this.read();
              if (['stopped', 'refused'].includes(batch.state) && !batch.stopping && batch.chunks.length < MAX_BATCH) { this.audioIncomplete ||= !batch.complete; finished = true; break; }
              if (this.now() >= deadline) break;
              if (batch.chunks.length < MAX_BATCH) await this.sleep(this.transport.kind === 'serial' ? 200 : 100);
            }
            if (!finished) this.audioIncomplete = true;
          } else if (stream) this.audioIncomplete = true;
        }
        catch (_) { this.audioIncomplete = true; }
        finally {
          this.stream = 0;
          // Keep the shared camera lock until a cancelled pending START has
          // returned its producer ID and that exact producer has been stopped.
          if (!stream && this.pendingStart === token) this.pendingRelease = token;
          else this.releaseToken(token);
        }
      })();
      task.finally(() => { if (this.stopTask === task) this.stopTask = null; });
      return task;
    }
  }
  class NativeSource extends Source { constructor(options) { super({...options, native: true}); } }
  return {RATE, FRAME_BYTES, MAX_BATCH, MAX_SAMPLES, decodeBatch, nativeCapability, serialTransport, httpTransport, Source, NativeSource};
});
