(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4CameraAudio = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const RATE = 8000, FRAME_BYTES = 72, MAX_BATCH = 16, MAX_SAMPLES = RATE * 30;
  const u32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  const hexId = (v) => typeof v === 'string' && /^[0-9a-f]{16}$/i.test(v) && !/^0+$/.test(v);
  const owners = new WeakMap();
  function decodeBatch(reply, {stream, objectId, deviceId, after = 0, decode}) {
    if (!reply || !u32(reply.stream_id) || reply.stream_id !== stream || reply.rate_hz !== RATE || reply.codec !== 'ima-adpcm' || String(reply.object_id).toLowerCase() !== objectId.toLowerCase() || String(reply.device_id).toLowerCase() !== deviceId.toLowerCase()) throw new Error('The audio source changed. Start a new take.');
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
      complete: reply.complete === true, lost: reply.lost_samples || 0, acknowledged: reply.acknowledged === true, micReady: reply.mic_ready === true};
  }
  function serialTransport(camera) {
    const epoch = camera.epoch;
    const valid = () => camera.epoch === epoch && camera.transport.connected && camera.state.phase === 'connected' && camera.state.authenticated && !camera.updating;
    const call = (op, args) => { if (!valid()) throw new Error('The camera disconnected or changed sessions.'); return camera.command(op, args); };
    return {kind: 'serial', owner: camera, valid,
      start: (id) => call('audio_start', {object_id: id}), renew: (id) => call('audio_renew', {size: id}),
      stop: (id) => call('audio_stop', {size: id}), read: (id, after) => call('audio_read', {size: id, offset: after}),
      acquire(token) { if (!camera.canEdit()) throw new Error('Wait for a fresh signed-in camera before recording.'); owners.set(camera, token); camera.audioStreaming = true; camera.state.busy = true; camera.emit(); },
      release(token) { if (owners.get(camera) !== token) return; owners.delete(camera); if (camera.epoch === epoch) { camera.audioStreaming = false; camera.state.busy = false; camera.emit(); } }
    };
  }
  function httpTransport({request, valid, owner}) {
    const json = async (path, body) => {
      if (!valid()) throw new Error('The camera connection changed.');
      const response = await request(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || value.reason || 'The camera could not stream this microphone.');
      if (!valid()) throw new Error('The camera connection changed.'); return value;
    };
    return {kind: 'wifi', owner, valid,
      start: (id) => json('/audio', {action: 'start', object_id: id}), renew: (id) => json('/audio', {action: 'renew', stream_id: id}),
      stop: (id) => json('/audio', {action: 'stop', stream_id: id}), read: (id, after) => json(`/audio?stream=${id}&after=${after}`),
      acquire(token) { if (owners.has(owner)) throw new Error('This camera microphone is already in use.'); owners.set(owner, token); },
      release(token) { if (owners.get(owner) === token) owners.delete(owner); }
    };
  }
  class Source {
    constructor({transport, cameraId, objectId, deviceId, name, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => Date.now()}) {
      if (!/^[0-9a-f]{12}$/i.test(cameraId || '') || /^0+$/.test(cameraId) || !hexId(objectId) || !hexId(deviceId)) throw new Error('Choose an enrolled microphone source.');
      this.transport = transport; this.objectId = objectId; this.boardId = deviceId; this.displayName = name;
      this.key = `camera:${cameraId}:${objectId}`; this.info = {micRateHz: RATE}; this.canStreamAudio = true; this.route = 'camera'; this.sleep = sleep; this.now = now;
      this.speechRoute = transport.kind === 'serial' ? 'camera-serial' : 'camera-wifi';
      this.generation = 0; this.stream = 0; this.cursor = 0; this.running = false; this.audioIncomplete = false; this.stopTask = null; this.token = null; this.pendingStart = null;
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
        if (generation !== this.generation) { await this.transport.stop(reply.stream_id).catch(() => {}); throw new Error('The take was cancelled.'); }
        this.stream = reply.stream_id; this.renewed = this.now();
        const deadline = this.now() + 5000;
        while (generation === this.generation) {
          const batch = await this.read();
          if (generation !== this.generation) throw new Error('The take was cancelled.');
          if (batch.state === 'streaming') {
            if (!batch.acknowledged || !batch.micReady) throw new Error('The controller did not confirm a working microphone.');
            this.running = true; this.loopTask = this.loop(generation); return;
          }
          if (!['starting', 'querying'].includes(batch.state) || this.now() >= deadline) throw new Error(batch.reason || 'The controller microphone did not confirm audio streaming.');
          await this.sleep(200);
        }
        throw new Error('The take was cancelled.');
      } catch (error) { await this.stopAudioStream().catch(() => {}); throw error; }
      finally { if (this.pendingStart === token) this.pendingStart = null; }
    }
    async read() {
      const generation = this.generation, stream = this.stream, cursor = this.cursor;
      const reply = await this.transport.read(stream, cursor);
      if (generation !== this.generation || stream !== this.stream) throw new Error('The audio take was cancelled.');
      const batch = decodeBatch(reply, {stream, objectId: this.objectId, deviceId: this.boardId, after: cursor, decode: this.decode});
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
          if (batch.state !== 'streaming') { if (!batch.complete) this.audioIncomplete = true; this.running = false; this.onChunk(null); return; }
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
              if (['stopped', 'refused'].includes(batch.state) && batch.chunks.length < MAX_BATCH) { this.audioIncomplete ||= !batch.complete; finished = true; break; }
              if (this.now() >= deadline) break;
              if (batch.chunks.length < MAX_BATCH) await this.sleep(this.transport.kind === 'serial' ? 200 : 100);
            }
            if (!finished) this.audioIncomplete = true;
          } else if (stream) this.audioIncomplete = true;
        }
        catch (_) { this.audioIncomplete = true; }
        finally { this.stream = 0; if (token && this.token === token) { this.token = null; this.onChunk = null; this.decode = null; this.transport.release(token); } }
      })();
      task.finally(() => { if (this.stopTask === task) this.stopTask = null; });
      return task;
    }
  }
  return {RATE, FRAME_BYTES, MAX_BATCH, MAX_SAMPLES, decodeBatch, serialTransport, httpTransport, Source};
});
