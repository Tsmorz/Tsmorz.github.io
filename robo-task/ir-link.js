// Same-origin camera link. Run camera-bridge.py locally to connect a LAN camera.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ir-core.js'));
  else root.RoboIR = factory(root.RoboIRCore);
})(globalThis, function (Core) {
  'use strict';
  function create(options = {}) {
    const core = Core.create(), now = options.now || (() => performance.now()), get = options.fetch || ((...args) => fetch(...args));
    const timer = options.setTimeout || ((fn, ms) => setTimeout(fn, ms)), untimer = options.clearTimeout || (id => clearTimeout(id));
    let connected = false, error = '', identity = null, base = '', generation = 0, scheduled = null, pending = null;
    function snapshot(at = now()) {
      const state = core.snapshot(at);
      if (!connected) for (const hand of Object.values(state.hands)) hand.active = false;
      return {...state, connected, error, identity};
    }
    function changed() { options.onChange?.(snapshot()); }
    function disconnect() {
      generation++; connected = false; error = ''; identity = null; core.clear();
      if (scheduled !== null) untimer(scheduled);
      scheduled = null; pending?.abort(); pending = null; changed();
    }
    async function request(path, signal) {
      const response = await get(base + path, {signal, cache: 'no-store', credentials: 'same-origin'});
      if (!response.ok) throw new Error('Camera bridge answered ' + response.status);
      return response.json();
    }
    async function poll(epoch) {
      if (generation !== epoch) return;
      const controller = new AbortController(); pending = controller;
      const requestAt = now();
      const deadline = timer(() => controller.abort(), 1200);
      try {
        const packet = await request('/api/camera/poses', controller.signal);
        if (generation !== epoch) return;
        const receivedAt = now();
        core.ingest(packet, receivedAt, receivedAt - requestAt); connected = true; error = '';
        for (const [hand, p] of Object.entries(core.snapshot(now()).hands)) if (p.active) options.onPose?.(hand, p);
      } catch (e) {
        if (generation !== epoch) return;
        connected = false; error = e.name === 'AbortError' ? 'Camera timed out' : e.message;
      } finally {
        untimer(deadline);
        if (pending === controller) pending = null;
      }
      if (generation === epoch) { changed(); scheduled = timer(() => poll(epoch), connected ? 25 : 500); }
    }
    async function connect(value = '') {
      disconnect();
      const page = options.pageURL || (typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/');
      const destination = new URL(value || '/', page), origin = new URL(page).origin;
      // A LAN camera has no public CORS interface. Fetch only the bridge on this page's origin.
      if (destination.origin !== origin || !['localhost', '127.0.0.1', '[::1]'].includes(destination.hostname) || destination.protocol !== 'http:') {
        error = 'Open robo-task through the local camera bridge to use the IR camera'; changed(); throw new Error(error);
      }
      base = destination.origin; const epoch = generation;
      const controller = new AbortController(); pending = controller;
      const deadline = timer(() => controller.abort(), 1200);
      try {
        identity = await request('/api/camera/identity', controller.signal);
        if (epoch !== generation) return;
        connected = true; error = ''; changed();
      } catch (e) {
        if (epoch !== generation) return;
        error = e.name === 'AbortError' ? 'Camera timed out' : e.message; changed(); throw new Error(error);
      } finally { untimer(deadline); if (pending === controller) pending = null; }
      if (epoch === generation) await poll(epoch);
    }
    function setMapping(hand, id) { core.setMapping(hand, id); changed(); }
    function recenter() { const n = core.recenter(now()); changed(); return n; }
    return {connect, disconnect, snapshot, setMapping, recenter};
  }
  return {create};
});
