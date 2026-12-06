(function (root, factory) {
  const script = typeof document === 'object' ? document.currentScript?.src : '';
  const api = factory(root, script);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4ComputerAudio = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root, script) {
  'use strict';
  const KEY = 'computer:default', MAX_SECONDS = 30, DRAIN_MS = 1000;
  const workletUrl = script ? new URL('computer-audio-worklet.js', script).href : 'computer-audio-worklet.js';
  const stopTracks = (stream) => { for (const track of stream?.getTracks?.() || []) track.stop(); };
  const cancelError = () => new Error('Computer microphone capture was cancelled.');

  // The same finite PCM-source interface as a controller, with its own identity.
  // Construction and inventory never open an AudioContext or request permission.
  class Source {
    constructor(options = {}) {
      this.media = options.mediaDevices || root.navigator?.mediaDevices;
      const Context = root.AudioContext || root.webkitAudioContext;
      this.createContext = options.createContext || (Context ? () => new Context() : null);
      this.createNode = options.createNode || (root.AudioWorkletNode ? (context) => new root.AudioWorkletNode(context, 'p4-computer-microphone', {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]}) : null);
      this.workletUrl = options.workletUrl || workletUrl;
      this.drainMs = options.drainMs ?? DRAIN_MS;
      this.schedule = options.schedule || ((callback, delay) => root.setTimeout(callback, delay));
      this.unschedule = options.unschedule || ((timer) => root.clearTimeout(timer));
      this.key = KEY; this.sourceKind = 'computer'; this.speechRoute = 'computer';
      this.displayName = 'Computer microphone'; this.info = {micRateHz: 16000};
      this.audioIncomplete = false; this.session = null;
    }
    get connected() { return !!(this.media?.getUserMedia && this.createContext && this.createNode); }
    get canStreamAudio() { return this.connected; }
    device({busy = false} = {}) {
      return {key: KEY, kind: 'computer', name: this.displayName, available: this.connected && !busy,
        reason: !this.connected ? 'Use Chrome or Edge with microphone access on HTTPS or localhost' : busy ? 'Finish the current speech take first' : ''};
    }
    async startAudioStream(onChunk) {
      if (!this.connected) throw new Error('This browser cannot capture the computer microphone.');
      if (this.session) throw new Error('The computer microphone is already in use.');
      if (typeof onChunk !== 'function') throw new Error('A microphone audio receiver is required.');
      const take = {onChunk, next: 0, cancelled: false, ready: false, stopped: false, ended: false, stream: null, context: null, source: null, node: null};
      take.cancel = new Promise((_, reject) => { take.reject = reject; });
      // Stop can run while synchronous browser setup is already failing, before
      // the startup race below is attached. Keep that cancellation observed too.
      take.cancel.catch(() => {});
      take.drained = new Promise((resolve) => { take.resolveDrain = resolve; });
      this.session = take; this.audioIncomplete = false;
      const alive = () => { if (this.session !== take || take.cancelled) throw cancelError(); };
      try {
        // Resume from the explicit Talk action. The graph's actual rate, rather
        // than a requested device rate, is what its PCM samples are measured at.
        const context = take.context = this.createContext();
        if (!context.audioWorklet?.addModule || !Number.isFinite(context.sampleRate) || context.sampleRate < 8000 || context.sampleRate > 192000) throw new Error('AudioWorklet microphone capture is unavailable.');
        this.info.micRateHz = context.sampleRate;
        const resumed = Promise.resolve(context.resume());
        const acquired = Promise.resolve(this.media.getUserMedia({audio: {channelCount: {ideal: 1}}, video: false}));
        // getUserMedia has no portable cancellation API. A late permission grant
        // belongs to this cancelled take and is stopped immediately, never reused.
        acquired.then((stream) => { if (take.cancelled || this.session !== take) stopTracks(stream); else take.stream = stream; }, () => {});
        const setup = Promise.all([acquired, context.audioWorklet.addModule(this.workletUrl), resumed]);
        const [stream] = await Promise.race([setup, take.cancel]);
        take.stream = stream; alive();
        const tracks = stream.getAudioTracks?.() || [];
        if (!tracks.length || tracks.some((track) => track.readyState === 'ended')) throw new Error('No computer microphone is available.');
        take.trackEnded = () => this.end(take, true);
        for (const track of tracks) track.addEventListener('ended', take.trackEnded);
        take.source = context.createMediaStreamSource(stream);
        take.node = this.createNode(context);
        take.node.port.onmessage = ({data}) => this.message(take, data);
        take.node.onprocessorerror = () => this.end(take, true);
        take.source.connect(take.node);
        take.node.connect(context.destination); // The processor outputs silence.
        take.ready = true;
        // The worklet clamps precisely to 30 seconds of PCM. Allow one second
        // for its last batch/ACK; this watchdog handles a stalled audio graph.
        take.timer = this.schedule(() => this.end(take, true), (MAX_SECONDS + 1) * 1000);
        take.timer.unref?.();
        alive();
      } catch (error) {
        // Also release the stream when a module/context error beats permission.
        take.cancelled = true;
        await this.cleanup(take);
        throw error;
      }
    }
    message(take, data) {
      if (this.session !== take || take.cancelled) return;
      if (data?.type === 'samples') {
        const max = MAX_SECONDS * this.info.micRateHz;
        if (!(data.samples instanceof Int16Array) || !Number.isSafeInteger(data.firstSample) || data.firstSample < take.next || data.firstSample > max || data.samples.length > max - data.firstSample) { this.end(take, true); return; }
        if (data.firstSample !== take.next) this.audioIncomplete = true;
        take.next = data.firstSample + data.samples.length;
        if (data.samples.length) take.onChunk?.({firstSample: data.firstSample, samples: data.samples});
      } else if (data?.type === 'stopped') {
        take.stopped = true;
        if (data.samples !== take.next || !['stop', 'limit'].includes(data.reason)) this.audioIncomplete = true;
        take.resolveDrain();
        if (!take.stopping) this.end(take, data.reason !== 'limit');
      }
    }
    end(take, incomplete) {
      if (this.session !== take || take.ended) return;
      take.ended = true; this.audioIncomplete ||= incomplete;
      take.onChunk?.(null);
      void this.stopAudioStream();
    }
    cancelAudioStart() {
      const take = this.session;
      if (!take || take.ready) return;
      this.audioIncomplete = true;
      return this.stopAudioStream();
    }
    async stopAudioStream() {
      const take = this.session;
      if (!take) return;
      if (take.stopping) return take.stopping;
      take.stopping = Promise.resolve().then(async () => {
        try { this.unschedule(take.timer); } catch (_) { this.audioIncomplete = true; }
        try {
          if (!take.ready) {
            take.cancelled = true; take.reject(cancelError());
          } else if (!take.stopped) {
            // Stop the graph's input, then let the worklet flush its final partial
            // block over the ordered port before disconnecting/closing it.
            take.source.disconnect();
            take.node.port.postMessage({type: 'stop'});
            let timeout;
            await Promise.race([take.drained, new Promise((resolve) => { timeout = root.setTimeout(() => { this.audioIncomplete = true; resolve(); }, this.drainMs); })]);
            root.clearTimeout(timeout);
          }
        } catch (_) {
          this.audioIncomplete = true;
        } finally {
          take.cancelled = true;
          await this.cleanup(take);
        }
      });
      return take.stopping;
    }
    cleanup(take) {
      if (take.cleaning) return take.cleaning;
      take.cleaning = Promise.resolve().then(async () => {
        try { this.unschedule(take.timer); } catch (_) { this.audioIncomplete = true; }
        for (const track of take.stream?.getAudioTracks?.() || []) track.removeEventListener('ended', take.trackEnded);
        stopTracks(take.stream);
        try { take.source?.disconnect(); } catch (_) {}
        if (take.node) { take.node.port.onmessage = null; take.node.onprocessorerror = null; try { take.node.disconnect(); take.node.port.close(); } catch (_) {} }
        try { await take.context?.close(); } catch (_) {}
        take.onChunk = null;
        if (this.session === take) this.session = null;
      });
      return take.cleaning;
    }
  }
  return {Source, KEY, MAX_SECONDS};
});
