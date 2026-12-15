// Fresh physics records into the existing procedural ContactSound player.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sound.js'));
  else root.RoboSound = factory(root.ContactSound);
})(globalThis, function (Sound) {
  'use strict';
  const vector = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  const pair = e => e?.a && e?.b && typeof e.a.kind === 'string' && typeof e.b.kind === 'string';
  function create(options = {}) {
    const now = options.now || (() => performance.now());
    let engine = null, error = '', enabled = false, world = null, time = null, stepAt = -Infinity, stopped = true;
    try { engine = options.engine === undefined ? Sound?.create() : options.engine; }
    catch (e) { error = e.message || String(e); }
    function call(method, ...args) {
      if (!engine || error) return false;
      try { engine[method](...args); return true; }
      catch (e) {
        error = e.message || String(e); enabled = false;
        try { engine.reset?.(); } catch (_) { /* Keep reporting the original audio failure; teardown is best effort. */ }
        options.onError?.(error); return false;
      }
    }
    function stop() {
      // reset() clears ringing impacts too; ContactSound.stop() only fades loops.
      if (!stopped) call('reset');
      stopped = true;
      if (world && Number.isFinite(world.time)) time = world.time;
    }
    function reset() {
      call('reset'); stopped = true; world = null; time = null; stepAt = -Infinity;
    }
    function setEnabled(value) {
      const on = !!value && !!engine && !error;
      if (on === enabled) return enabled;
      enabled = on;
      call('set', {on});
      if (!on) stop();
      return enabled;
    }
    function update(W, at = now()) {
      if (!W || !Number.isFinite(W.time) || !Number.isFinite(at)) { stop(); return false; }
      if (world !== W || time === null || W.time < time) {
        // A new task has already settled its supports. Begin from its current
        // time rather than playing initialization or the preceding world's sound.
        if (world && !stopped) call('reset');
        world = W; time = W.time; stepAt = at; stopped = true; return false;
      }
      if (W.time === time) {
        if (at < stepAt || at - stepAt > 100) stop();
        return false;
      }
      const previous = time; time = W.time; stepAt = at;
      if (!enabled || !engine || error) return false;
      const record = W.record && Number.isFinite(W.record.time) && W.record.time <= time + 1e-8 && W.record.time > previous ? W.record : null;
      const events = [...(record?.events || []), ...(W.cables || []).flatMap(c => c.contactEvents || [])]
        .filter(e => e?.type === 'impact' && pair(e) && Number.isFinite(e.t) && e.t > previous && e.t <= time + 1e-8
          && time - e.t <= .1 && Number.isFinite(e.speed) && e.speed >= 0 && Number.isFinite(e.impulse) && e.impulse >= 0)
        .map(e => ({...e, p: vector(e.p) ? e.p : [0,0,0]}));
      const touches = [...(record?.touches || []), ...(W.cables || []).flatMap(c => c.contactTouches || [])]
        .filter(t => pair(t) && [t.force,t.slip,t.roll].every(v => Number.isFinite(v) && v >= 0))
        .map(t => ({...t, p: vector(t.p) ? t.p : [0,0,0]}));
      const played = call('play', {time, dt: time - previous, events, touches}, options.pan);
      if (played) stopped = false;
      return played;
    }
    setEnabled(options.enabled === true);
    return {setEnabled, update, stop, reset, resume() { if (enabled) call('resume'); },
      get enabled() { return enabled; }, get available() { return !!engine && !error; }, get error() { return error; }};
  }
  return {create};
});
