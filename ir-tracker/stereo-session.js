(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Stereo = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const MIN_VIEWS = 8, MAX_VIEWS = 24;
  const ownership = new WeakMap();
  const lensKeys = ['w', 'h', 'fx', 'fy', 'cx', 'cy', 'k1', 'k2', 'k3', 'p1', 'p2'];
  const sameLens = (a, b) => !!a && !!b && lensKeys.every((k) => (a[k] || 0) === (b[k] || 0));
  function lensOK(lens) {
    return !!lens && ['w', 'h', 'fx', 'fy'].every((k) => Number.isFinite(lens[k]) && lens[k] > 0) && ['cx', 'cy', 'k1', 'k2', 'p1', 'p2'].every((k) => Number.isFinite(lens[k]));
  }
  function boardSeen(c, width, math) {
    if (!lensOK(c?.lens) || !c.seen || !c.watching || !Number.isSafeInteger(c.t_us) || c.t_us <= 0 || !Array.isArray(c.found?.corners) || c.found.corners.length < 8) return null;
    const cols = c.board?.cols, rows = c.board?.rows;
    if (!Number.isInteger(cols) || cols < 3 || !Number.isInteger(rows) || rows < 3) return null;
    const mm = width / cols, ids = [], obj = [], px = [];
    for (const corner of c.found.corners) {
      if (!Array.isArray(corner) || corner.length !== 3) return null;
      const [id, x, y] = corner;
      if (!Number.isInteger(id) || id < 0 || id >= (cols - 1) * (rows - 1) || ids.includes(id) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      ids.push(id); obj.push([mm * (1 + id % (cols - 1)), mm * (1 + Math.floor(id / (cols - 1))), 0]);
      px.push(math.flip(c.picture || 0, c.lens.w, c.lens.h, x, y));
    }
    const span = (k) => Math.max(...obj.map((p) => p[k])) - Math.min(...obj.map((p) => p[k]));
    return span(0) >= 2 * mm && span(1) >= 2 * mm ? {ids, obj, px, t: c.t_us} : null;
  }
  function moved(a, b) {
    let sum = 0, count = 0;
    for (let i = 0; i < a.ids.length; i++) {
      const j = b.ids.indexOf(a.ids[i]);
      if (j >= 0) { sum += Math.hypot(a.px[i][0] - b.px[j][0], a.px[i][1] - b.px[j][1]); count++; }
    }
    return count >= 6 ? sum / count : Infinity;
  }
  class Clock {
    constructor() { this.samples = []; }
    add(sent, got, reply) {
      const t = reply?.t_us;
      if (![sent, got, t].every(Number.isFinite) || got < sent || !Number.isSafeInteger(t) || t <= 0 || reply.hardware_sync !== false) throw new Error('The camera returned invalid timing data. Update its firmware.');
      const last = this.samples.at(-1);
      if (last && (t <= last.t_us || (reply.capture?.epoch_us && last.capture?.epoch_us !== reply.capture.epoch_us))) this.samples = [];
      this.samples.push({sent, got, t_us: t, capture: reply.capture});
      if (this.samples.length > 30) this.samples.shift();
    }
    estimate(now) {
      const recent = this.samples.filter((s) => now - s.got >= 0 && now - s.got < 10000);
      if (!recent.length) return null;
      const best = recent.reduce((a, b) => b.got - b.sent < a.got - a.sent ? b : a), latest = recent.at(-1);
      // Engineering drift allowance, not a measured oscillator specification.
      return {offsetMs: (best.sent + best.got) / 2 - best.t_us / 1000, errorMs: (best.got - best.sent) / 2 + (now - best.got) * 0.0002, rttMs: best.got - best.sent, ageMs: now - latest.got, capture: latest.capture};
    }
  }
  function phaseEstimate(clocks) {
    if (clocks.length !== 2 || !clocks.every((c) => c?.capture?.valid === true && c.capture.capture_valid === true && Number.isFinite(c.capture.period_us) && c.capture.period_us > 0 && Number.isFinite(c.capture.midpoint_us) && c.capture.midpoint_us > 0 && Number.isFinite(c.offsetMs) && Number.isFinite(c.errorMs) && c.errorMs >= 0)) return {reason: 'Capture cadence not qualified'};
    const [a, b] = clocks;
    if (Math.abs(a.capture.period_us - b.capture.period_us) / Math.max(a.capture.period_us, b.capture.period_us) >= 0.01) return {reason: 'Capture rates differ'};
    const periodMs = (a.capture.period_us + b.capture.period_us) / 2000, clockErrorMs = a.errorMs + b.errorMs;
    if (clockErrorMs >= periodMs / 2) return {reason: 'Clock bound exceeds half a frame'};
    const difference = a.capture.midpoint_us / 1000 + a.offsetMs - b.capture.midpoint_us / 1000 - b.offsetMs;
    return {valueMs: ((difference + periodMs / 2) % periodMs + periodMs) % periodMs - periodMs / 2, clockErrorMs};
  }
  class Session {
    constructor({math, rigs, now = () => performance.now(), changed = () => {}}) {
      this.math = math; this.rigs = rigs; this.now = now; this.changed = changed;
      this.cameras = []; this.epochs = []; this.ids = []; this.generation = 0; this.owned = []; this.watching = false;
      this.clocks = [new Clock(), new Clock()]; this.state = {phase: 'idle', message: '', views: [], calib: [], imu: [], rig: null, boardWidth: 0};
    }
    emit() { this.changed(this.state); }
    pair(cameras, editable = false) {
      if (cameras.length !== 2 || cameras[0] === cameras[1]) throw new Error('Choose two different camera control connections.');
      const ids = cameras.map((c) => c.state.identity?.device_id);
      if (ids.some((id) => !/^[0-9a-f]{12}$/.test(id || '')) || ids[0] === ids[1]) throw new Error('Left and right must be different cameras.');
      for (const camera of cameras) {
        if (!camera.transport.connected || camera.state.phase !== 'connected' || !camera.state.authenticated || !camera.state.status || Date.now() - camera.state.seenAt >= 6000 || camera.updating || (editable && !camera.canEdit())) throw new Error('Connect and sign in to both cameras with fresh status first.');
        if (['time', 'calib', 'calib_command', 'calib_watch_stop', 'imu'].some((op) => !camera.supported(op))) throw new Error('Update both cameras to firmware with USB stereo calibration support.');
      }
      return ids;
    }
    current(generation) {
      if (generation !== this.generation) throw new Error('Stereo setup was stopped.');
      const ids = this.pair(this.cameras);
      if (this.cameras.some((c, i) => c.epoch !== this.epochs[i] || ids[i] !== this.ids[i])) throw new Error('A camera reconnected. Check the left and right assignments again.');
    }
    async assign(cameras) {
      const generation = await this.stop();
      if (generation !== this.generation) throw new Error('Stereo setup was stopped.');
      const ids = this.pair(cameras, true);
      if (ids.join() !== this.ids.join()) { this.state.rig = null; this.clocks = [new Clock(), new Clock()]; }
      this.cameras = cameras; this.ids = ids; this.epochs = cameras.map((c) => c.epoch);
      this.state.views = []; this.state.phase = 'ready'; this.state.message = ''; this.emit();
    }
    async inspect() {
      const generation = this.generation; this.current(generation);
      const calib = await Promise.all(this.cameras.map((c) => c.command('calib'))); this.current(generation);
      const imu = await Promise.all(this.cameras.map((c) => c.command('imu'))); this.current(generation);
      this.state.calib = calib; this.state.imu = imu;
      if (this.state.rig && this.rigs.issue(this.state.rig, {cameras: this.ids, lenses: calib.map((c) => c.lens)})) { this.state.rig = null; this.state.phase = this.watching ? 'collecting' : 'ready'; }
      this.emit(); return this.state.calib;
    }
    async measure(rounds = 6) {
      const generation = this.generation; this.current(generation);
      for (let round = 0; round < rounds; round++) {
        await Promise.all(this.cameras.map(async (c, i) => {
          const sent = this.now(), reply = await c.command('time'), got = this.now();
          this.current(generation); this.clocks[i].add(sent, got, reply);
        }));
      }
      this.emit(); return this.clocks.map((c) => c.estimate(this.now()));
    }
    async start(width) {
      if (this.watching) throw new Error('Stereo calibration is already collecting.');
      this.pair(this.cameras, true);
      if (!Number.isFinite(width) || width <= 5 || width > 2000) throw new Error('Enter the measured full board width in millimetres (5–2000).');
      const generation = this.generation;
      await this.inspect(); this.current(generation);
      const both = this.state.calib;
      if (!both.every((c) => lensOK(c.lens))) throw new Error('Calibrate and save each camera’s lens in the Cameras tab first.');
      if (both.some((c) => c.active || c.solving)) throw new Error('Finish the running calibration on each camera first.');
      if (JSON.stringify(both[0].board) !== JSON.stringify(both[1].board)) throw new Error('The cameras use different calibration targets. Update both to the same firmware.');
      await this.measure(3); this.current(generation);
      this.lenses = both.map((c) => structuredClone(c.lens)); this.board = JSON.stringify(both[0].board);
      this.state.boardWidth = width; this.state.views = []; this.state.rig = null; this.still = [null, null]; this.moves = null;
      this.owned = this.cameras.map((camera) => ({camera, epoch: camera.epoch, token: {}}));
      this.owned.forEach(({camera, token}) => { ownership.set(camera, token); camera.state.busy = true; camera.emit(); });
      this.watching = true; this.state.phase = 'collecting'; this.state.message = 'Hold the target still in both views, then move it to a new position.'; this.emit();
      try {
        const results = await Promise.allSettled(this.cameras.map((c) => c.command('calib_command', {name: 'watch'})));
        this.current(generation);
        const failure = results.find((r) => r.status === 'rejected');
        if (failure) throw failure.reason;
      } catch (error) { await this.stop(); throw error; }
    }
    async sample() {
      if (!this.watching) return;
      const generation = this.generation;
      try {
        this.current(generation);
        // Renew the firmware's bounded watch lease while the dialog is active.
        await Promise.all(this.cameras.map((c) => c.command('calib_command', {name: 'watch'})));
        await this.measure(1); this.current(generation);
        await this.inspect(); this.current(generation);
        const both = this.state.calib;
        if (both.some((c, i) => !sameLens(c.lens, this.lenses[i]) || JSON.stringify(c.board) !== this.board)) throw new Error('Lens or target changed. Start stereo calibration again.');
        const moves = this.state.imu.map((i) => i?.moves ?? 0), moving = this.state.imu.some((i) => i?.state === 'moving');
        if (this.moves && moves.some((m, i) => m !== this.moves[i])) { this.state.views = []; this.still = [null, null]; }
        this.moves = moves;
        const now = this.now(), estimates = this.clocks.map((c) => c.estimate(now));
        const seen = both.map((c, i) => {
          const seen = boardSeen(c, this.state.boardWidth, this.math), clock = estimates[i];
          if (!seen || !clock) return null;
          const age = now - (seen.t / 1000 + clock.offsetMs);
          return age >= -clock.errorMs && age <= 800 + clock.errorMs ? seen : null;
        });
        if (seen.every(Boolean) && Math.abs(seen[0].t / 1000 + estimates[0].offsetMs - seen[1].t / 1000 - estimates[1].offsetMs) > 200 + estimates[0].errorMs + estimates[1].errorMs) seen.fill(null);
        seen.forEach((s, i) => {
          const previous = this.still[i];
          if (!s || moving) this.still[i] = null;
          else if (!previous || moved(previous.first, s) > 0.7 * both[i].lens.w / 640) this.still[i] = {first: s, latest: s, count: 1};
          else if (s.t > previous.latest.t) { previous.latest = s; previous.count++; }
        });
        if (this.still.every((s) => s && s.count >= 3)) {
          const fresh = this.state.views.every((v) => moved({ids: v.ids1, px: v.px1}, seen[0]) > 0.035 * both[0].lens.w || moved({ids: v.ids2, px: v.px2}, seen[1]) > 0.035 * both[1].lens.w);
          if (fresh && this.state.views.length < MAX_VIEWS) {
            this.state.views.push({obj1: seen[0].obj, px1: seen[0].px, ids1: seen[0].ids, obj2: seen[1].obj, px2: seen[1].px, ids2: seen[1].ids});
            this.still = [null, null];
          }
          this.state.message = 'View checked. Move the target to a different position or angle.';
        } else this.state.message = moving ? 'A camera moved. Keep both cameras fixed; collected views have been reset.' : 'Hold the target still and visible in both cameras for three fresh detections.';
        this.emit();
      } catch (error) {
        if (generation !== this.generation) return;
        await this.stop(); this.state.phase = 'error'; this.state.message = error.message; this.emit(); throw error;
      }
    }
    async stop() {
      const generation = ++this.generation, owned = this.owned;
      this.owned = [];
      this.watching = false;
      await Promise.allSettled(owned.map(({camera, epoch, token}) => camera.transport.connected && camera.epoch === epoch && ownership.get(camera) === token ? camera.command('calib_command', {name: 'watch_stop'}) : undefined));
      owned.forEach(({camera, epoch, token}) => {
        if (ownership.get(camera) !== token) return;
        ownership.delete(camera);
        if (camera.epoch === epoch) { camera.state.busy = false; camera.emit(); }
      });
      if (generation === this.generation) {
        if (['collecting', 'solving'].includes(this.state.phase)) this.state.phase = 'ready';
        this.emit();
      }
      return generation;
    }
    async solve() {
      if (this.state.views.length < MIN_VIEWS) throw new Error(`Collect at least ${MIN_VIEWS} different still views first.`);
      const originalGeneration = this.generation;
      this.current(originalGeneration);
      await this.inspect(); this.current(originalGeneration);
      if (this.state.calib.some((c, i) => !sameLens(c.lens, this.lenses[i]) || JSON.stringify(c.board) !== this.board) || this.state.imu.some((m, i) => m?.state === 'moving' || (this.moves && (m?.moves ?? 0) !== this.moves[i]))) {
        this.state.views = []; this.state.rig = null;
        await this.stop(); throw new Error('A camera, lens or target changed after collection. Collect a new set of views.');
      }
      const lenses = structuredClone(this.lenses), views = structuredClone(this.state.views), ids = this.ids.slice(), width = this.state.boardWidth;
      const generation = await this.stop();
      this.current(generation);
      this.state.phase = 'solving'; this.emit();
      await new Promise((resolve) => setTimeout(resolve, 0));
      this.current(generation);
      const result = this.math.placeCameras(lenses[0], lenses[1], views);
      if (!result || !Number.isFinite(result.rms) || result.rms > 5 || !(result.baseline > 0)) { this.state.phase = 'error'; throw new Error('The views do not fit. Keep cameras fixed and collect a new set.'); }
      this.state.rig = this.rigs.create({format: 'p4-ir-stereo/1', cameras: ids, lenses, ...result, board_mm: width, date: new Date().toISOString()});
      this.state.phase = 'calibrated'; this.state.message = 'Stereo geometry saved in this tab. Export the rig to keep it.'; this.emit(); return this.state.rig;
    }
    async importRig(text) {
      if (this.watching) throw new Error('Stop collecting before importing a rig.');
      await this.inspect();
      this.state.rig = this.rigs.read(text, {cameras: this.ids, lenses: this.state.calib.map((c) => c.lens)});
      this.state.phase = 'calibrated'; this.state.message = 'Rig imported for these cameras and lenses. Keep the physical camera positions unchanged.'; this.emit(); return this.state.rig;
    }
  }
  return {MIN_VIEWS, MAX_VIEWS, lensOK, boardSeen, moved, phaseEstimate, Clock, Session};
});
