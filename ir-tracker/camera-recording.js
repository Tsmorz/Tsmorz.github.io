(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4CameraRecording = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const FORMAT = 'p4-camera-recording', VERSION = 1, MAX_MS = 30000, MAX_BYTES = 64 * 1024 * 1024, MAX_EVENTS = 20000;
  const finite = (value, max = MAX_MS) => Number.isFinite(value) && value >= 0 && value <= max;
  const label = (value) => typeof value === 'string' && value.length <= 160;
  const cameraId = (value) => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value) && !/^0+$/.test(value);
  const base64 = (value) => {
    if (typeof value !== 'string' || value.length > MAX_BYTES * 4 / 3 + 4 || value.length % 4 || /[^A-Za-z0-9+/=]/.test(value)) return false;
    const pad = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
    return value.slice(0, value.length - pad).indexOf('=') === -1;
  };
  function bytesToBase64(bytes) {
    let binary = '';
    for (let at = 0; at < bytes.length; at += 16384) binary += String.fromCharCode(...bytes.subarray(at, at + 16384));
    return btoa(binary);
  }
  function base64ToBytes(value) {
    if (!base64(value)) throw new Error('The recording contains invalid media bytes.');
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  }
  function cleanFrame(kind, value) {
    if (['pose', 'poses'].includes(kind) && value === null) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid tracking frame.');
    // Keep every additive tracking/confidence field, including full covariance
    // matrices and null invalid estimates, without ever serializing credentials.
    const privateKeys = new Set(['password', 'token', 'secret', 'ssid', 'wifi_password', 'headers', 'accessLease']);
    const text = JSON.stringify(value, (key, entry) => privateKeys.has(key) ? undefined : entry);
    if (text.length > 128 * 1024) throw new Error('The tracking frame exceeds the recording limit.');
    const frame = JSON.parse(text);
    if (kind === 'blobs' && frame.blobs !== undefined && (!Array.isArray(frame.blobs) || frame.blobs.length > 256 || !frame.blobs.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y)))) throw new Error('Invalid recorded blobs.');
    if (kind === 'poses' && (!Array.isArray(frame.objects) || frame.objects.length > 4)) throw new Error('Invalid recorded object poses.');
    const poses = kind === 'poses' ? frame.objects : kind === 'pose' ? [frame] : [];
    for (const pose of poses) {
      if (!pose || typeof pose !== 'object' || pose.pos_mm !== undefined && pose.pos_mm !== null && (!Array.isArray(pose.pos_mm) || pose.pos_mm.length !== 3 || !pose.pos_mm.every(Number.isFinite))) throw new Error('Invalid recorded position.');
      for (const name of ['state', 'quality']) if (pose[name] !== undefined && pose[name] !== null && typeof pose[name] !== 'string' && !Number.isFinite(pose[name])) throw new Error('Invalid recorded tracking state.');
    }
    return frame;
  }
  class Timeline {
    constructor({now = () => performance.now(), start = now()} = {}) { this.now = now; this.start = start; this.events = []; this.limited = false; this.bytes = 0; }
    add(kind, frame, time = this.now()) {
      if (!['blobs', 'pose', 'poses'].includes(kind)) throw new Error('Unknown tracking frame type.');
      const ms = time - this.start;
      if (!finite(ms) || this.events.length >= MAX_EVENTS) { this.limited = true; return false; }
      if (this.events.length && ms < this.events.at(-1).ms) throw new Error('The recording clock moved backwards.');
      const clean = cleanFrame(kind, frame), bytes = new TextEncoder().encode(JSON.stringify(clean)).length + 64;
      if (this.bytes + bytes > MAX_BYTES / 4) { this.limited = true; return false; }
      this.bytes += bytes; this.events.push({ms, kind, frame: clean}); return true;
    }
  }
  class PCM {
    constructor(rate, maxMs = MAX_MS) {
      if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw new Error('Invalid microphone sample rate.');
      if (!finite(maxMs)) throw new Error('Invalid microphone capture length.');
      this.rate = rate; this.max = Math.floor(rate * maxMs / 1000); this.next = 0; this.chunks = []; this.incomplete = false;
    }
    add(chunk) {
      if (!(chunk?.samples instanceof Int16Array) || !Number.isSafeInteger(chunk.firstSample) || chunk.firstSample < 0 || chunk.firstSample > this.max) throw new Error('Invalid microphone samples.');
      if (chunk.firstSample < this.next) { this.incomplete = true; return false; }
      if (chunk.firstSample !== this.next) this.incomplete = true;
      const samples = chunk.samples.slice(0, this.max - chunk.firstSample);
      if (samples.length !== chunk.samples.length) this.incomplete = true;
      if (samples.length) this.chunks.push({firstSample: chunk.firstSample, samples});
      this.next = chunk.firstSample + samples.length; return true;
    }
    wav() {
      const bytes = new Uint8Array(44 + this.next * 2), view = new DataView(bytes.buffer);
      const text = (at, value) => [...value].forEach((char, index) => bytes[at + index] = char.charCodeAt(0));
      text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, this.rate, true); view.setUint32(28, this.rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      text(36, 'data'); view.setUint32(40, this.next * 2, true);
      for (const chunk of this.chunks) for (let i = 0; i < chunk.samples.length; i++) view.setInt16(44 + (chunk.firstSample + i) * 2, chunk.samples[i], true);
      return bytes;
    }
  }
  function validate(take) {
    if (!take || take.format !== FORMAT || take.version !== VERSION || !label(take.id) || !take.id || !label(take.created_at) || !Number.isFinite(Date.parse(take.created_at)) ||
        !finite(take.duration_ms) || !cameraId(take.camera?.id) || !label(take.camera.name) || typeof take.complete !== 'boolean' || !label(take.reason) ||
        !Array.isArray(take.tracking) || take.tracking.length > MAX_EVENTS) throw new Error('This is not a supported Camera recording.');
    let previous = -1;
    for (const event of take.tracking) {
      if (!finite(event?.ms) || event.ms > take.duration_ms || event.ms < previous || !['blobs', 'pose', 'poses'].includes(event.kind)) throw new Error('The recording has an invalid tracking timeline.');
      cleanFrame(event.kind, event.frame); previous = event.ms;
    }
    if (take.video !== null && (!take.video || !['video/webm', 'video/mp4'].includes(take.video.mime?.split(';')[0]) || !finite(take.video.offset_ms) || !base64(take.video.data))) throw new Error('The recording has invalid video.');
    if (take.audio !== null && (!take.audio || !label(take.audio.key) || !label(take.audio.name) || !['camera', 'controller', 'computer'].includes(take.audio.kind) ||
        !Number.isInteger(take.audio.rate_hz) || take.audio.rate_hz < 8000 || take.audio.rate_hz > 192000 || !finite(take.audio.offset_ms) || typeof take.audio.incomplete !== 'boolean' || !base64(take.audio.data))) throw new Error('The recording has invalid audio.');
    if (take.audio) {
      const bytes = base64ToBytes(take.audio.data.slice(0, 64)), view = new DataView(bytes.buffer), size = take.audio.data.length / 4 * 3 - (take.audio.data.endsWith('==') ? 2 : take.audio.data.endsWith('=') ? 1 : 0);
      const word = (at, count) => String.fromCharCode(...bytes.subarray(at, at + count));
      if (bytes.length < 44 || word(0, 4) !== 'RIFF' || word(8, 4) !== 'WAVE' || word(12, 4) !== 'fmt ' || word(36, 4) !== 'data' ||
          view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 16 || view.getUint32(24, true) !== take.audio.rate_hz ||
          view.getUint32(40, true) !== size - 44 || size < 44 || (size - 44) % 2 || (size - 44) / 2 / take.audio.rate_hz * 1000 > MAX_MS) throw new Error('The recording has invalid WAV samples.');
    }
    return take;
  }
  function parse(text) {
    if (typeof text !== 'string' || text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) throw new Error('Choose a recording smaller than 64 MB.');
    let value; try { value = JSON.parse(text); } catch (_) { throw new Error('The recording file is not valid JSON.'); }
    validate(value);
    // Imported data is inert. Keep only the format's fields; never import a URL,
    // HTML, a device command, a credential, or an executable replay action.
    return {format: FORMAT, version: VERSION, id: value.id, created_at: value.created_at, duration_ms: value.duration_ms,
      camera: {id: value.camera.id, name: value.camera.name,
        width: Number.isInteger(value.camera.width) && value.camera.width > 0 && value.camera.width <= 4096 ? value.camera.width : 640,
        height: Number.isInteger(value.camera.height) && value.camera.height > 0 && value.camera.height <= 4096 ? value.camera.height : 400,
        view_turns: Number.isInteger(value.camera.view_turns) && value.camera.view_turns >= 0 && value.camera.view_turns < 4 ? value.camera.view_turns : 0,
        mirror_view: value.camera.mirror_view === true}, complete: value.complete, reason: value.reason,
      alignment: 'Browser receipt times; video, audio and device clocks are not hardware synchronized.',
      tracking: value.tracking.map((event) => ({ms: event.ms, kind: event.kind, frame: cleanFrame(event.kind, event.frame)})),
      video: value.video && {mime: value.video.mime, offset_ms: value.video.offset_ms, data: value.video.data},
      audio: value.audio && {key: value.audio.key, name: value.audio.name, kind: value.audio.kind, rate_hz: value.audio.rate_hz, offset_ms: value.audio.offset_ms, incomplete: value.audio.incomplete, data: value.audio.data}};
  }
  function at(events, ms) {
    const result = {blobs: null, pose: null, poses: null}, found = new Set();
    let lo = 0, hi = events.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (events[mid].ms <= ms) lo = mid + 1; else hi = mid; }
    for (let i = lo - 1; i >= 0 && found.size < 3; i--) if (!found.has(events[i].kind)) { result[events[i].kind] = events[i].frame; found.add(events[i].kind); }
    return result;
  }
  function confidence(pose) {
    if (!pose) return {state: 'invalid', position: null, orientation: null};
    const value = pose?.confidence;
    if (value === undefined) return {state: 'not_reported', position: null, orientation: null};
    const vector = (items) => Array.isArray(items) && items.length === 3 && items.every((number) => Number.isFinite(number) && number >= 0);
    if (!value || value.valid !== true || value.kind !== 'filter_covariance' || !Array.isArray(value.covariance) || value.covariance.length !== 36 || !value.covariance.every(Number.isFinite) || !vector(value.position_std_mm) || !vector(value.orientation_std_deg)) return {state: 'invalid', position: null, orientation: null};
    return {state: 'valid', position: value.position_std_mm.slice(), orientation: value.orientation_std_deg.slice()};
  }
  return {FORMAT, VERSION, MAX_MS, MAX_BYTES, MAX_EVENTS, Timeline, PCM, cleanFrame, validate, parse, at, confidence, bytesToBase64, base64ToBytes};
});
