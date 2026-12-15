(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Webcams = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  function isInfraredCamera(label) {
    return typeof label === 'string' && /\b(?:ESP32[-\s]*)?P4\s+IR\s+Camera(?=$|[\s(])/i.test(label);
  }
  // Own each capture independently. A cancelled permission prompt can resolve
  // after Stop or after another source was selected; that stream must close.
  class Sessions {
    constructor({mediaDevices, changed = () => {}} = {}) {
      this.mediaDevices = mediaDevices; this.changed = changed;
      this.slots = new Map(['left', 'right'].map((side) => [side, {stream: null, generation: 0, requested: '', phase: 'idle', error: ''}]));
    }
    state(side) { const state = this.slots.get(side); if (!state) throw new Error('Unknown camera side.'); return state; }
    connections() {
      return [...this.slots].flatMap(([side, state]) => {
        if (state.phase === 'opening') return [{side, phase: 'opening', label: `${side === 'left' ? 'Left' : 'Right'} camera`, size: '', rate: ''}];
        const track = state.stream?.getVideoTracks()[0];
        if (state.phase !== 'live' || !track || track.readyState === 'ended') return [];
        const settings = track.getSettings?.() || {};
        return [{side, phase: 'live', label: track.label || `${side === 'left' ? 'Left' : 'Right'} camera`,
          size: Number.isFinite(settings.width) && settings.width > 0 && Number.isFinite(settings.height) && settings.height > 0 ? `${settings.width} × ${settings.height}` : '',
          rate: Number.isFinite(settings.frameRate) && settings.frameRate > 0 ? `${settings.frameRate.toFixed(0)} fps` : ''}];
      });
    }
    stop(side, error = '') {
      const state = this.state(side), stream = state.stream;
      ++state.generation; state.stream = null; state.requested = ''; state.phase = error ? 'error' : 'idle'; state.error = error;
      if (stream) stream.getTracks().forEach((track) => track.stop());
      this.changed(side, state);
    }
    stopAll() { for (const side of this.slots.keys()) this.stop(side); }
    async open(side, deviceId = '', explicit = false) {
      const state = this.state(side), other = this.state(side === 'left' ? 'right' : 'left');
      if (!this.mediaDevices?.getUserMedia) throw new Error('USB webcam access needs HTTPS or localhost in a supported browser.');
      if (explicit && !deviceId) throw new Error(`Choose the ${side} webcam before connecting it.`);
      if (deviceId && (other.requested === deviceId || other.stream?.getVideoTracks()[0]?.getSettings?.().deviceId === deviceId)) throw new Error('Choose a different webcam for each side.');
      this.stop(side);
      const generation = state.generation; state.requested = deviceId; state.phase = 'opening'; this.changed(side, state);
      try {
        const stream = await this.mediaDevices.getUserMedia({audio: false, video: deviceId ? {deviceId: {exact: deviceId}} : true});
        if (generation !== state.generation) { stream.getTracks().forEach((track) => track.stop()); return null; }
        const track = stream.getVideoTracks()[0], actualId = track?.getSettings?.().deviceId;
        if (!track) { stream.getTracks().forEach((item) => item.stop()); throw new Error('The selected device did not provide a video track.'); }
        if (actualId && (other.requested === actualId || other.stream?.getVideoTracks()[0]?.getSettings?.().deviceId === actualId)) {
          stream.getTracks().forEach((item) => item.stop()); throw new Error('Both sides opened the same webcam. Choose two different devices.');
        }
        state.stream = stream; state.requested = actualId || deviceId; state.phase = 'live';
        track.addEventListener('ended', () => { if (state.stream === stream) this.stop(side, `The ${side} webcam disconnected. Reconnect it to resume the picture.`); });
        this.changed(side, state); return stream;
      } catch (error) {
        if (generation !== state.generation) return null;
        this.stop(side, error.name === 'NotAllowedError' ? 'Camera permission was declined. Allow camera access to open the webcam.' : error.message);
        throw error;
      }
    }
  }
  return {Sessions, isInfraredCamera};
});
