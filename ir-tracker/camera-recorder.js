(function (root, factory) {
  const core = typeof module === 'object' && module.exports ? require('./camera-recording.js') : root.P4CameraRecording;
  const api = factory(root, core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4CameraRecorder = api.mount();
})(typeof globalThis === 'object' ? globalThis : this, function (root, core) {
  'use strict';
  class Store {
    constructor(indexedDB = root.indexedDB) { this.indexedDB = indexedDB; this.opening = null; }
    database() {
      if (!this.indexedDB) return Promise.reject(new Error('Browser recording storage is unavailable. Export the take to keep it.'));
      return this.opening ||= new Promise((resolve, reject) => {
        const request = this.indexedDB.open('p4-camera-recordings', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('takes', {keyPath: 'id'});
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
    }
    async run(mode, operation) {
      const database = await this.database();
      return new Promise((resolve, reject) => {
        const transaction = database.transaction('takes', mode), request = operation(transaction.objectStore('takes'));
        transaction.oncomplete = () => resolve(request.result); transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Recording storage failed.'));
      });
    }
    async save(take) { const clean = core.parse(JSON.stringify(take)); await this.run('readwrite', (store) => store.put(clean)); return clean; }
    async list() { return (await this.run('readonly', (store) => store.getAll())).sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  }
  class Capture {
    constructor({now = () => root.performance.now(), video, save = async () => {}, changed = () => {}, schedule = root.setTimeout.bind(root), unschedule = root.clearTimeout.bind(root)} = {}) {
      this.now = now; this.video = video; this.save = save; this.changed = changed; this.schedule = schedule; this.unschedule = unschedule; this.current = null;
    }
    async start({camera, valid, subscribe = () => () => {}, image, video = true, audioSource = null, audio = null, decode}) {
      if (this.current) throw new Error('Finish the current Camera recording first.');
      if (!valid()) throw new Error('Connect and unlock a camera before recording.');
      const token = {camera, valid, audioSource, audio, start: this.now(), timeline: null, pcm: null, audioOffset: 0, videoController: null, finalized: false, stopping: false, videoRequested: video};
      token.timeline = new core.Timeline({now: this.now, start: token.start}); this.current = token;
      const notify = () => this.changed({phase: token.stopping ? 'stopping' : token.ready ? 'recording' : 'starting', ms: Math.min(core.MAX_MS, this.now() - token.start)});
      token.unsubscribe = subscribe(({kind, frame}) => { if (!token.stopping && this.current === token) { try {
        token.timeline.add(kind, frame);
        if (kind === 'poses' && (!frame || frame.available === false)) token.partial = true;
      } catch (_) { void this.stop({incomplete: true, reason: 'Tracking data changed or exceeded its limit.'}); } } });
      // Initial snapshots may be delivered synchronously by subscribe(). If
      // one ends the take, release the handle it returned before any producer
      // starts, including the aggregate-pose polling owned by that handle.
      if (token.stopping || this.current !== token) { token.unsubscribe?.(); return false; }
      const tick = () => {
        if (this.current !== token || token.stopping) return;
        if (!valid()) return void this.stop({incomplete: true, reason: 'Camera disconnected or changed sessions.'});
        if (audioSource && !audioSource.connected) return void this.stop({incomplete: true, reason: 'The selected microphone disconnected.'});
        if (token.videoController?.error) return void this.stop({incomplete: true, reason: token.videoController.error.message});
        if (token.timeline.limited) return void this.stop({incomplete: true, reason: 'Tracking reached its recording size limit.'});
        if (this.now() - token.start >= core.MAX_MS) return void this.stop({reason: 'Thirty-second take complete.'});
        notify(); token.timer = this.schedule(tick, 100);
      };
      notify(); token.timer = this.schedule(tick, 100);
      try {
        if (video) {
          token.videoPending = Promise.resolve(this.video({image, camera})).then(async (controller) => {
            if (token.stopping || this.current !== token) { await controller.stop(); return null; }
            return token.videoController = controller;
          });
          await token.videoPending;
        }
        if (token.stopping || this.current !== token) return false;
        if (!valid()) throw new Error('The camera disconnected or changed before microphone capture started.');
        if (audioSource) {
          if (!audio || !audioSource.connected) throw new Error('Reconnect the selected microphone before recording.');
          if (audioSource.session || audioSource.token || audioSource.audioStream || audioSource.pendingStart) throw new Error('The selected microphone is already recording.');
          token.audioStarted = true;
          await audioSource.startAudioStream((chunk) => {
            if (token.finalized || this.current !== token) return;
            if (chunk === null) { if (!token.stopping) void this.stop({incomplete: audioSource.audioIncomplete === true, reason: 'Microphone capture ended.'}); return; }
            try {
              const rate = audioSource.info?.micRateHz;
              if (!token.pcm) {
                token.audioOffset = Math.max(0, Math.min(core.MAX_MS, this.now() - token.start - chunk.firstSample / rate * 1000));
                token.pcm = new core.PCM(rate, core.MAX_MS - token.audioOffset);
              }
              if (token.pcm.rate !== rate) throw new Error('Microphone sample rate changed.');
              token.pcm.add(chunk);
            } catch (_) { void this.stop({incomplete: true, reason: 'The microphone returned invalid samples.'}); }
          }, decode);
        }
        if (token.stopping || this.current !== token) return false;
        token.ready = true; notify(); return true;
      } catch (error) {
        if (!token.stopping && this.current === token) await this.stop({incomplete: true, reason: error.message});
        throw error;
      }
    }
    stop({incomplete = false, reason = 'Recording stopped.'} = {}) {
      const token = this.current;
      if (!token) return Promise.resolve(null);
      if (token.stopTask) return token.stopTask;
      token.stopping = true; token.unsubscribe?.(); this.unschedule(token.timer);
      const duration = Math.max(0, Math.min(core.MAX_MS, this.now() - token.start));
      this.changed({phase: 'stopping', ms: duration});
      try { if (token.audioStarted) Promise.resolve(token.audioSource?.cancelAudioStart?.()).catch(() => { token.partial = true; }); } catch (_) { incomplete = true; }
      token.stopTask = (async () => {
        let video = null;
        try { if (token.audioStarted) await token.audioSource.stopAudioStream(); } catch (_) { incomplete = true; }
        try {
          const blob = await token.videoController?.stop();
          if (blob?.size) {
            if (blob.size > core.MAX_BYTES / 4) throw new Error('Video reached its size limit.');
            video = {mime: blob.type || 'video/webm', offset_ms: 0, data: core.bytesToBase64(new Uint8Array(await blob.arrayBuffer()))};
          } else if (token.videoRequested) incomplete = true;
        } catch (error) { incomplete = true; reason = error.message; }
        token.finalized = true;
        const pcm = token.pcm, audio = token.audio && pcm?.next ? {...token.audio, rate_hz: pcm.rate, offset_ms: token.audioOffset,
          incomplete: pcm.incomplete || token.audioSource.audioIncomplete === true, data: core.bytesToBase64(pcm.wav())} : null;
        incomplete ||= !!token.audioSource && !audio || audio?.incomplete === true || token.timeline.limited || token.partial;
        if (token.partial && reason === 'Recording stopped.') reason = 'Some object poses were unavailable.';
        const take = {format: core.FORMAT, version: core.VERSION, id: root.crypto?.randomUUID?.() || `take-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          created_at: new Date().toISOString(), duration_ms: Math.min(core.MAX_MS, Math.max(duration, audio ? audio.offset_ms + pcm.next / pcm.rate * 1000 : 0)), camera: token.camera, complete: !incomplete, reason: String(reason).slice(0, 160),
          alignment: 'Browser receipt times; video, audio and device clocks are not hardware synchronized.', tracking: token.timeline.events, video, audio};
        let saved = false, error = '';
        try { await this.save(take); saved = true; } catch (problem) { error = problem.message; }
        if (this.current === token) this.current = null;
        this.changed({phase: 'idle', take, saved, error}); return take;
      })();
      return token.stopTask;
    }
  }
  function videoCapture({image, camera}) {
    if (!root.MediaRecorder || !root.HTMLCanvasElement?.prototype.captureStream) throw new Error('Video recording is unavailable. Turn off Video to record tracking and audio.');
    const picture = image();
    if (!picture?.complete || !picture.naturalWidth) throw new Error('Wait for a live picture, or turn off Video for this take.');
    const canvas = root.document.createElement('canvas'), context = canvas.getContext('2d'), turns = camera.view_turns || 0;
    const width = picture.naturalWidth, height = picture.naturalHeight;
    canvas.width = turns % 2 ? height : width; canvas.height = turns % 2 ? width : height;
    const paint = () => {
      const img = image(); if (!img?.complete || !img.naturalWidth) return;
      context.save(); context.translate(canvas.width / 2, canvas.height / 2); context.rotate(turns * Math.PI / 2); context.scale(camera.mirror_view ? -1 : 1, 1);
      context.drawImage(img, -width / 2, -height / 2, width, height); context.restore();
    };
    paint(); const timer = root.setInterval(paint, 1000 / 15), stream = canvas.captureStream(15), chunks = [];
    const mime = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((type) => root.MediaRecorder.isTypeSupported(type));
    let recorder, bytes = 0, failure = null, stopTask;
    try { recorder = new root.MediaRecorder(stream, mime ? {mimeType: mime, videoBitsPerSecond: 1500000} : {}); }
    catch (error) { root.clearInterval(timer); stream.getTracks().forEach((track) => track.stop()); throw error; }
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.ondataavailable = ({data}) => { if (!data.size) return; bytes += data.size; if (bytes <= core.MAX_BYTES / 4) chunks.push(data); else { failure = new Error('Video reached its size limit.'); if (recorder.state !== 'inactive') recorder.stop(); } };
    recorder.onerror = () => { failure = new Error('The browser could not finish this video.'); };
    try { recorder.start(500); } catch (error) { root.clearInterval(timer); stream.getTracks().forEach((track) => track.stop()); throw error; }
    return {get error() { return failure; }, stop() { return stopTask ||= (async () => {
      root.clearInterval(timer); if (recorder.state !== 'inactive') recorder.stop();
      let timeout; try { await Promise.race([done, new Promise((_, reject) => { timeout = root.setTimeout(() => reject(new Error('Video did not finish in time.')), 5000); })]); }
      finally { root.clearTimeout(timeout); stream.getTracks().forEach((track) => track.stop()); }
      if (failure) throw failure; return new root.Blob(chunks, {type: recorder.mimeType || mime || 'video/webm'});
    })(); }};
  }
  function mount() {
    const document = root.document, sources = root.P4AudioSources, store = new Store(), memory = new Map();
    if (!document || !core || !sources) return null;
    const record = document.createElement('dialog'); record.id = 'cameraRecordingDialog'; record.className = 'camera-recording-dialog';
    record.innerHTML = '<div class="camera-recording-heading"><h2>Record camera</h2><button class="button quiet" id="cameraRecordingClose" type="button">Done</button></div><div class="camera-recording-body"><p>Save a take with the camera picture, tracking and one microphone. Takes finish after 30 seconds.</p><label><input id="cameraRecordingVideo" type="checkbox" checked>Include video</label><label>Microphone<select id="cameraRecordingMicrophone"></select></label><p>Camera and microphone identity stay fixed for the take. Video and audio use browser timing; this does not establish hardware frame synchronization.</p><div class="camera-recording-actions"><button class="button primary" id="cameraRecordingStart" type="button">Start recording</button><button class="button" id="cameraRecordingStop" type="button" disabled>Stop &amp; save</button><button class="button quiet" id="cameraRecordingOpenReplay" type="button">Replay recordings</button></div><p id="cameraRecordingState" role="status">Connect and unlock a camera, then press Start recording.</p></div>';
    const replay = document.createElement('dialog'); replay.id = 'cameraReplayDialog'; replay.className = 'camera-recording-dialog camera-replay-dialog';
    replay.innerHTML = '<div class="camera-recording-heading"><h2>Camera replay</h2><button class="button quiet" id="cameraReplayClose" type="button">Done</button></div><div class="camera-recording-body"><label>Recording<select id="cameraReplayTake"></select></label><div class="camera-recording-actions"><button class="button" id="cameraReplayPlay" type="button" disabled>Play</button><button class="button quiet" id="cameraReplayExport" type="button" disabled>Export recording</button><label class="button quiet camera-import-label">Import recording<input id="cameraReplayImport" type="file" accept=".json,application/json"></label></div><div class="camera-replay-picture"><video id="cameraReplayVideo" playsinline muted></video><canvas id="cameraReplayTracking"></canvas></div><audio id="cameraReplayAudio" hidden></audio><input id="cameraReplaySeek" type="range" min="0" max="0" value="0" step="10" aria-label="Recording timeline" disabled><p id="cameraReplayTime">0.00 / 0.00 s</p><label>Tracking object<select id="cameraReplayObject"><option value="primary">Primary object</option></select></label><pre id="cameraReplayPose"></pre><div class="camera-confidence-history"><canvas id="cameraReplayConfidence" width="640" height="160" aria-label="Recorded position and orientation uncertainty over time"></canvas><span id="cameraReplayConfidenceCursor"></span></div><p id="cameraReplayState" role="status">Choose a saved recording or import one.</p></div>';
    document.body.append(record, replay);
    const $ = (id) => document.getElementById(id); let owner = null, startEpoch = 0, selectedTake = null, playing = false, playAt = 0, position = 0, raf = null, urls = [], audioSignature = '';
    const cameraSource = () => {
      const frame = $('cameraToolsFrame'), doc = frame?.contentDocument, api = frame?.contentWindow?.P4CameraCapture, start = api?.snapshot?.();
      if (!start?.connected || !start.camera?.id) throw new Error('Connect and unlock a camera in Cameras first.');
      const valid = () => { const next = api.snapshot(); return frame.contentDocument === doc && next.connected && next.camera.id === start.camera.id && next.epoch === start.epoch; };
      return {camera: {...start.camera, view_turns: start.viewTurns || 0, mirror_view: !!start.mirrorView, width: start.blobs?.w || api.image()?.naturalWidth || 640, height: start.blobs?.h || api.image()?.naturalHeight || 400},
        valid, image: api.image,
        subscribe(listener) {
          let active = true, timer; const controller = new root.AbortController();
          const receive = (event) => { if (active && valid()) listener(event.detail); }; doc.addEventListener('p4-camera-tracking', receive);
          const poll = async () => {
            if (!active || !valid()) return;
            try { const poses = await api.poses({signal: controller.signal}); if (active && valid()) listener({kind: 'poses', frame: poses}); }
            catch (_) { if (active && valid()) listener({kind: 'poses', frame: {available: false, objects: []}}); }
            finally { if (active) timer = root.setTimeout(poll, 100); }
          };
          if (start.blobs) listener({kind: 'blobs', frame: start.blobs}); if (start.pose !== undefined) listener({kind: 'pose', frame: start.pose}); void poll();
          return () => { active = false; controller.abort(); root.clearTimeout(timer); doc.removeEventListener('p4-camera-tracking', receive); };
        }};
    };
    function renderAudio() {
      const devices = sources.devices(), signature = JSON.stringify(devices);
      if (signature !== audioSignature) { audioSignature = signature; $('cameraRecordingMicrophone').replaceChildren(...devices.map((device) => { const option = new root.Option(device.name + (device.available ? '' : ` · ${device.reason || 'unavailable'}`), device.key); option.disabled = !device.available; return option; })); }
      $('cameraRecordingMicrophone').value = sources.selected();
    }
    const capture = new Capture({video: videoCapture, save: async (take) => { memory.set(take.id, take); await store.save(take); }, changed(event) {
      const busy = event.phase !== 'idle';
      $('cameraRecordingStart').disabled = busy; $('cameraRecordingStop').disabled = !busy || event.phase === 'stopping'; $('cameraRecordingVideo').disabled = busy; $('cameraRecordingMicrophone').disabled = busy;
      $('cameraRecordingClose').textContent = busy ? 'Stop & close' : 'Done';
      $('cameraRecordingOpenReplay').disabled = busy;
      $('cameraRecordingState').textContent = event.phase === 'idle' ? !event.take ? 'Recording cancelled.' : event.saved ? `Saved ${event.take.complete ? 'complete' : 'partial'} take in this browser.` : 'Take kept in this tab. Export it from Replay to keep it.' : `${event.phase === 'starting' ? 'Starting' : event.phase === 'stopping' ? 'Saving' : 'Recording'} · ${(event.ms / 1000).toFixed(1)} / 30 s`;
      if (!busy && owner) { sources.release(owner); owner = null; }
      root.dispatchEvent(new root.CustomEvent('p4-camera-recordingchange', {detail: {recording: busy, phase: event.phase}}));
    }});
    async function start() {
      if (owner || capture.current) return;
      const own = {}, epoch = ++startEpoch;
      try {
        const camera = cameraSource(), key = sources.selected(), choice = sources.devices().find((device) => device.key === key), source = sources.source(key);
        if (!choice?.available || key !== 'none' && !source?.connected) throw new Error('Choose an available microphone, or No microphone.');
        owner = own; sources.lock(own);
        capture.changed({phase: 'starting', ms: 0});
        const {decodeAdpcm} = source ? await import('./nrf/adpcm.js') : {decodeAdpcm: null};
        if (epoch !== startEpoch || owner !== own || !record.open) return;
        await capture.start({...camera, video: $('cameraRecordingVideo').checked, audioSource: source,
          audio: source ? {key, name: choice.name, kind: choice.kind} : null, decode: decodeAdpcm});
      } catch (error) { if (!capture.current && owner === own) { sources.release(own); owner = null; } if (epoch === startEpoch) { if (!capture.current) capture.changed({phase: 'idle'}); $('cameraRecordingState').textContent = error.message; } }
    }
    function stop(options) {
      ++startEpoch;
      if (capture.current) return capture.stop(options);
      if (owner) { sources.release(owner); owner = null; capture.changed({phase: 'idle'}); }
      return Promise.resolve(null);
    }
    function pause() { playing = false; root.cancelAnimationFrame(raf); $('cameraReplayVideo').pause(); $('cameraReplayAudio').pause(); $('cameraReplayPlay').textContent = 'Play'; }
    function mediaPosition(media, offset, ms, seek) {
      if (!media.getAttribute('src')) return;
      const target = Math.max(0, (ms - offset) / 1000);
      if (seek || Math.abs(media.currentTime - target) > .3) { try { media.currentTime = target; } catch (_) {} }
      if (Number.isFinite(media.duration) && target >= media.duration) { media.pause(); return; }
      if (playing && ms >= offset) { if (media.paused) void media.play().catch(() => { $('cameraReplayState').textContent = 'Use Play to allow saved media playback.'; }); } else media.pause();
    }
    function show(ms, seek = false) {
      if (!selectedTake) return;
      position = Math.max(0, Math.min(selectedTake.duration_ms, ms)); $('cameraReplaySeek').value = String(position);
      $('cameraReplayTime').textContent = `${(position / 1000).toFixed(2)} / ${(selectedTake.duration_ms / 1000).toFixed(2)} s`;
      mediaPosition($('cameraReplayVideo'), selectedTake.video?.offset_ms || 0, position, seek); mediaPosition($('cameraReplayAudio'), selectedTake.audio?.offset_ms || 0, position, seek);
      const snapshot = core.at(selectedTake.tracking, position), frame = snapshot.blobs, canvas = $('cameraReplayTracking'), context = canvas.getContext('2d');
      const nativeW = frame?.w || selectedTake.camera.width || 640, nativeH = frame?.h || selectedTake.camera.height || 400, turns = selectedTake.camera.view_turns || 0;
      canvas.width = turns % 2 ? nativeH : nativeW; canvas.height = turns % 2 ? nativeW : nativeH; context.clearRect(0, 0, canvas.width, canvas.height);
      canvas.parentElement.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
      for (const point of frame?.blobs || []) if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
        let u = (point.x + .5) / nativeW, v = (point.y + .5) / nativeH; if (selectedTake.camera.mirror_view) u = 1 - u;
        [u, v] = turns === 1 ? [1 - v, u] : turns === 2 ? [1 - u, 1 - v] : turns === 3 ? [v, 1 - u] : [u, v];
        context.beginPath(); context.arc(u * canvas.width, v * canvas.height, Math.max(3, canvas.width / 150), 0, Math.PI * 2); context.strokeStyle = root.getComputedStyle(document.documentElement).getPropertyValue('--sig').trim(); context.lineWidth = 2; context.stroke();
      }
      const object = $('cameraReplayObject').value, pose = object === 'primary' ? snapshot.pose : snapshot.poses?.objects?.find((pose) => pose.object_id === object) || null;
      const uncertainty = core.confidence(pose), vector = (values) => values.map((value) => value.toPrecision(4)).join(', ');
      const confidence = uncertainty.state === 'valid' ? `Position σ (mm): ${vector(uncertainty.position)}\nOrientation σ (°): ${vector(uncertainty.orientation)}` : uncertainty.state === 'not_reported' && pose ? 'Uncertainty: not reported by this firmware.' : 'Uncertainty: unavailable for this pose.';
      $('cameraReplayPose').textContent = pose ? `Tracking: ${pose.state || (pose.found ? 'found' : 'no pose')}\n${pose.pos_mm ? 'Position (mm): ' + pose.pos_mm.join(', ') + '\n' : ''}${pose.quality !== undefined ? 'Quality: ' + pose.quality + '\n' : ''}${confidence}` : 'No pose at this point.\nUncertainty: unavailable.';
      $('cameraReplayConfidenceCursor').style.left = `${selectedTake.duration_ms ? position / selectedTake.duration_ms * 100 : 0}%`;
    }
    function confidenceHistory(take) {
      const canvas = $('cameraReplayConfidence'), context = canvas.getContext('2d'), colors = root.getComputedStyle(document.documentElement);
      canvas.width = Math.max(240, Math.round(canvas.clientWidth || 640)); canvas.height = 160;
      context.clearRect(0, 0, canvas.width, canvas.height); context.font = '12px sans-serif'; context.fillStyle = colors.getPropertyValue('--text').trim();
      const object = $('cameraReplayObject').value;
      const points = take.tracking.filter((event) => event.kind === (object === 'primary' ? 'pose' : 'poses')).map((event) => ({ms: event.ms, value: core.confidence(object === 'primary' ? event.frame : event.frame?.objects?.find((pose) => pose.object_id === object))}));
      for (const [index, field, title] of [[0, 'position', 'Position σ (mm) · X / Y / Z'], [1, 'orientation', 'Orientation σ (°) · X / Y / Z']]) {
        const top = index * 80; context.fillText(title, 8, top + 14);
        const maximum = points.reduce((maximum, point) => (point.value[field] || []).reduce((value, sigma) => Math.max(value, sigma), maximum), 1e-9);
        for (let axis = 0; axis < 3; axis++) {
          context.beginPath(); context.strokeStyle = colors.getPropertyValue(['--sig', '--good', '--amber'][axis]).trim(); let pen = false;
          for (const point of points) {
            if (!point.value[field]) { pen = false; continue; }
            const x = point.ms / Math.max(1, take.duration_ms) * canvas.width, y = top + 74 - point.value[field][axis] / maximum * 48;
            if (pen) context.lineTo(x, y); else context.moveTo(x, y); pen = true;
          }
          context.stroke();
        }
      }
    }
    function tick() { if (!playing) return; show(root.performance.now() - playAt); if (position >= selectedTake.duration_ms) pause(); else raf = root.requestAnimationFrame(tick); }
    function load(take) {
      pause(); for (const url of urls) root.URL.revokeObjectURL(url); urls = [];
      selectedTake = core.parse(JSON.stringify(take));
      const objects = new Set(selectedTake.tracking.flatMap((event) => event.kind === 'poses' ? (event.frame?.objects || []).map((pose) => pose.object_id).filter((id) => typeof id === 'string' && /^[0-9a-f]{16}$/i.test(id)) : []));
      $('cameraReplayObject').replaceChildren(new root.Option('Primary object', 'primary'), ...[...objects].map((id) => new root.Option('Object ' + id.toUpperCase(), id)));
      for (const [kind, element] of [['video', $('cameraReplayVideo')], ['audio', $('cameraReplayAudio')]]) {
        const media = selectedTake[kind]; element.removeAttribute('src');
        if (media) { const url = root.URL.createObjectURL(new root.Blob([core.base64ToBytes(media.data)], {type: kind === 'audio' ? 'audio/wav' : media.mime})); urls.push(url); element.src = url; }
      }
      $('cameraReplayVideo').hidden = !selectedTake.video; $('cameraReplaySeek').max = String(selectedTake.duration_ms); $('cameraReplaySeek').disabled = $('cameraReplayPlay').disabled = $('cameraReplayExport').disabled = false;
      $('cameraReplayState').textContent = `${selectedTake.camera.name || 'Camera'} · ${selectedTake.complete ? 'Complete take' : 'Partial take'} · ${selectedTake.audio?.name || 'No audio'}. Browser timing; media and tracking are not hardware synchronized.`;
      confidenceHistory(selectedTake);
      show(0, true);
    }
    async function list() {
      try { for (const take of await store.list()) memory.set(take.id, take); } catch (_) {}
      const takes = [...memory.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
      $('cameraReplayTake').replaceChildren(...takes.map((take) => new root.Option(`${new Date(take.created_at).toLocaleString()} · ${take.camera.name || 'Camera'} · ${(take.duration_ms / 1000).toFixed(1)} s${take.complete ? '' : ' · partial'}`, take.id)));
      if (takes.length) load(takes[0]);
    }
    async function open(mode = 'record') {
      if (mode === 'replay' && !capture.current) { if (owner) void stop(); if (record.open) record.close(); if (!replay.open) replay.showModal(); await list(); }
      else { if (replay.open) { pause(); replay.close(); } if (!record.open) record.showModal(); renderAudio(); void sources.refresh().catch(() => {}).then(renderAudio); }
    }
    $('cameraRecordingStart').onclick = () => { void start(); }; $('cameraRecordingStop').onclick = () => { void stop(); };
    $('cameraRecordingClose').onclick = () => { void stop(); record.close(); };
    record.addEventListener('cancel', () => { void stop(); });
    record.addEventListener('close', () => { if (!record.open) void stop(); });
    $('cameraRecordingOpenReplay').onclick = () => { void open('replay'); };
    $('cameraRecordingMicrophone').onchange = () => { sources.choose($('cameraRecordingMicrophone').value); renderAudio(); };
    root.addEventListener('p4-audio-selectionchange', renderAudio); root.addEventListener('p4-audio-sourceschange', renderAudio);
    $('cameraReplayClose').onclick = () => { pause(); replay.close(); }; replay.addEventListener('close', pause);
    $('cameraReplayTake').onchange = () => { const take = memory.get($('cameraReplayTake').value); if (take) load(take); };
    $('cameraReplayPlay').onclick = () => { if (playing) pause(); else { if (position >= selectedTake.duration_ms) show(0, true); playing = true; playAt = root.performance.now() - position; $('cameraReplayPlay').textContent = 'Pause'; show(position, true); tick(); } };
    $('cameraReplaySeek').oninput = () => { pause(); show(Number($('cameraReplaySeek').value), true); };
    $('cameraReplayObject').onchange = () => { if (selectedTake) { confidenceHistory(selectedTake); show(position); } };
    const historyResize = root.ResizeObserver ? new root.ResizeObserver(() => { if (selectedTake && Math.abs($('cameraReplayConfidence').width - Math.round($('cameraReplayConfidence').clientWidth)) > 1) confidenceHistory(selectedTake); }) : null;
    historyResize?.observe($('cameraReplayConfidence').parentElement);
    $('cameraReplayExport').onclick = () => {
      if (!selectedTake) return; const url = root.URL.createObjectURL(new root.Blob([JSON.stringify(selectedTake)], {type: 'application/json'})), link = document.createElement('a');
      link.href = url; link.download = `camera-${selectedTake.camera.id}-${selectedTake.id}.ir-recording.json`; link.click(); root.setTimeout(() => root.URL.revokeObjectURL(url), 1000);
    };
    $('cameraReplayImport').onchange = async () => {
      const file = $('cameraReplayImport').files[0]; if (!file) return;
      try { if (file.size > core.MAX_BYTES) throw new Error('Choose a recording smaller than 64 MB.'); const take = core.parse(await file.text()); take.id = root.crypto.randomUUID(); memory.set(take.id, take); let saved = true; try { await store.save(take); } catch (_) { saved = false; } await list(); load(take); if (!saved) $('cameraReplayState').textContent += ' Kept in this tab; export to keep it.'; }
      catch (error) { $('cameraReplayState').textContent = error.message; }
      finally { $('cameraReplayImport').value = ''; }
    };
    root.addEventListener('pagehide', () => { pause(); historyResize?.disconnect(); void stop({incomplete: true, reason: 'The page closed during recording.'}); for (const url of urls) root.URL.revokeObjectURL(url); });
    return {open, start, stop, state: () => ({recording: !!capture.current || !!owner, starting: !!owner && !capture.current || !!capture.current && !capture.current.ready, stopping: !!capture.current?.stopping}), recordings: () => [...memory.values()], importTake: async (text) => { const take = core.parse(text); memory.set(take.id, take); await store.save(take); return take; }};
  }
  return {Store, Capture, videoCapture, mount};
});
