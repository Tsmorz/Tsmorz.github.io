// Persistent individual LED identities and rigid membership. IDs are assigned to
// measured/model points, never image-array positions. Indistinguishable rigid
// symmetries are explicitly ambiguous; missing LEDs retain their existing IDs.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tracker-core.js'));
  else root.IRLedCore = factory(root.TagCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const distance = (a, b) => C.norm(C.sub(a, b));
  const finitePoint = (p, n = 3) => Array.isArray(p) && p.length === n && p.every(Number.isFinite);
  const copyPose = (p) => ({ R: p.R.slice(), t: p.t.slice() });
  const at = (pose, p) => C.add(C.mulv(pose.R, p), pose.t);
  const lex = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  function color(id) { const n = Number.isFinite(Number(id)) ? Number(id) : String(id).split('').reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 0); return `hsl(${((n * 137.50776405) % 360).toFixed(3)} 76% ${n % 2 ? 58 : 43}%)`; }
  function validPose(p) { return p && finitePoint(p.t) && Array.isArray(p.R) && p.R.length === 9 && p.R.every(Number.isFinite); }
  function basis(a, b, c) {
    const ab = C.sub(b, a), ac = C.sub(c, a), length = C.norm(ab), normal = cross(ab, ac), area = C.norm(normal);
    if (length < 1e-6 || area < 1e-8) return null;
    const x = ab.map((v) => v / length), z = normal.map((v) => v / area), y = cross(z, x);
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  }
  function fromTriangle(model, cloud) {
    const A = basis(...model), B = basis(...cloud);
    if (!A || !B) return null;
    const R = C.mul3(B, C.tr3(A));
    return { R, t: C.sub(cloud[0], C.mulv(R, model[0])) };
  }
  function triangles(points) {
    const out = [];
    for (let a = 0; a < points.length; a++) for (let b = 0; b < a; b++) for (let c = 0; c < b; c++) {
      const p = [points[a], points[b], points[c]], lengths = [distance(p[0], p[1]), distance(p[0], p[2]), distance(p[1], p[2])];
      const area = C.norm(cross(C.sub(p[1], p[0]), C.sub(p[2], p[0])));
      if (area > 1e-8) out.push({ indices: [a, b, c], points: p, lengths, sorted: lengths.slice().sort((x, y) => x - y), area });
    }
    return out.sort((a, b) => b.area - a.area);
  }
  function scorePose(leds, points, pose, tolerance) {
    const predictions = leds.map((l) => at(pose, l.local)), d = predictions.map((p) => points.map((q) => distance(p, q))), matches = [];
    for (let i = 0; i < leds.length; i++) {
      const row = d[i].map((v, j) => ({ v, j })).sort((a, b) => a.v - b.v);
      if (!row.length || row[0].v > tolerance || (row.length > 1 && row[1].v - row[0].v < tolerance * 0.15)) continue;
      const j = row[0].j, other = d.map((r, k) => ({ v: r[j], k })).sort((a, b) => a.v - b.v);
      if (other[0].k !== i || (other.length > 1 && other[1].v - other[0].v < tolerance * 0.15)) continue;
      matches.push({ led: i, point: j, error: row[0].v });
    }
    // Every retained match must agree with the learned rigid distance graph.
    const supported = matches.filter((m) => matches.every((q) => q === m || Math.abs(distance(points[m.point], points[q.point]) - distance(leds[m.led].local, leds[q.led].local)) <= tolerance * 2));
    return { pose, matches: supported, rms: supported.length ? Math.sqrt(supported.reduce((s, m) => s + m.error * m.error, 0) / supported.length) : Infinity };
  }
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  function matchRigid(state, points, center, measuredR, tolerance, continuity) {
    const hypotheses = [], signatures = new Set(), centerGate = state.centerGate || Math.max(0.02, tolerance * 5);
    const consider = (pose) => {
      if (!pose || distance(pose.t, center) > centerGate) return;
      if (!measuredR && continuity && C.angleOf(C.mul3(pose.R, C.tr3(state.pose.R))) > continuity) return;
      const q = scorePose(state.leds, points, pose, tolerance);
      if (q.matches.length < (measuredR ? 3 : 4)) return;
      const signature = q.matches.slice().sort((a, b) => a.point - b.point).map((m) => `${m.point}:${m.led}`).join('|');
      if (signatures.has(signature)) return;
      signatures.add(signature); hypotheses.push(q);
    };
    if (measuredR) consider({ R: measuredR, t: center });
    else {
      consider({ R: state.pose.R, t: center });
      const modelTriangles = triangles(state.leds.map((l) => l.local)), observed = triangles(points);
      let trials = 0;
      outer: for (const b of observed) for (const a of modelTriangles) {
        if (a.sorted.some((x, i) => Math.abs(x - b.sorted[i]) > tolerance * 2)) continue;
        for (const permutation of permutations) {
          const cloud = permutation.map((i) => b.points[i]);
          if (Math.abs(distance(cloud[0], cloud[1]) - a.lengths[0]) > tolerance * 2 || Math.abs(distance(cloud[0], cloud[2]) - a.lengths[1]) > tolerance * 2 || Math.abs(distance(cloud[1], cloud[2]) - a.lengths[2]) > tolerance * 2) continue;
          consider(fromTriangle(a.points, cloud));
          if (++trials >= 512) break outer;
        }
      }
    }
    hypotheses.sort((a, b) => b.matches.length - a.matches.length || a.rms - b.rms);
    const best = hypotheses[0];
    if (!best) return null;
    const second = hypotheses.find((q) => q !== best && q.matches.length === best.matches.length && q.matches.some((m) => best.matches.some((b) => b.point === m.point && b.led !== m.led)));
    if (!measuredR && second && second.rms - best.rms < Math.max(0.00015, tolerance * 0.08)) return { ambiguous: true };
    return best;
  }

  // Fit a measured arbitrary point layout to an unlabelled 3D cloud. No sphere
  // radius is involved; a unique proper rotation and rigid distances are needed.
  function registerRigid(modelPoints, worldPoints, options) {
    const o = options || {}, model = (modelPoints || []).filter((p) => finitePoint(p)).slice(0, 16), points = (worldPoints || []).filter((p) => finitePoint(p)).slice(0, 16), tolerance = o.tolerance || .003;
    if (model.length < 4 || points.length < 4) return null;
    const center = o.prior?.t || [0, 1, 2].map((j) => points.reduce((s, p) => s + p[j], 0) / points.length), state = { leds: model.map((local) => ({ local })), pose: o.prior || { R: I, t: center }, centerGate: o.centerGate || .3 };
    let fit = null;
    if (o.modelR) {
      const candidates = [center];
      for (const p of points) for (const local of model) candidates.push(C.sub(p, C.mulv(o.modelR, local)));
      for (const t of candidates) {
        if (distance(t, center) > state.centerGate) continue;
        const q = scorePose(state.leds, points, { R: o.modelR, t }, tolerance);
        if (q.matches.length >= 4 && (!fit || q.matches.length > fit.matches.length || q.matches.length === fit.matches.length && q.rms < fit.rms)) fit = q;
      }
    } else fit = matchRigid(state, points, center, null, tolerance, 0);
    if (!fit || fit.ambiguous) return fit;
    // Refine translation from every supported pair with the measured/registered
    // rotation fixed, rather than selecting one noisy triangle's translation.
    for (let k = 0; k < 4; k++) {
      const t = [0, 1, 2].map((j) => fit.matches.reduce((s, m) => s + points[m.point][j] - C.mulv(fit.pose.R, model[m.led])[j], 0) / fit.matches.length);
      const q = scorePose(state.leds, points, { R: fit.pose.R, t }, tolerance);
      if (q.matches.length < 4) break; fit = q;
    }
    return fit;
  }

  function LedTracker(options) {
    this.options = Object.assign({ matchTolerance: 0.003, maxGap: 0.5, maxLeds: 16, maxAngularSpeed: 12 }, options || {});
    this.objects = new Map(); this.nextId = 0;
  }
  // Reset invalidates models but deliberately never recycles session IDs.
  LedTracker.prototype.reset = function () { this.objects.clear(); };
  LedTracker.prototype.forget = function (objectId) { return this.objects.delete(objectId); };
  LedTracker.prototype.models = function () {
    return [...this.objects.values()].map((s) => ({ objectId: s.objectId, pose: copyPose(s.pose), time: s.time, lastSeen: s.lastSeen, diameter: s.diameter, extent: s.extent, shape: s.shape, normals: s.normals?.map((n) => n.slice()), orientationAligned: !!s.orientationOffset, orientationKey: s.orientationKey, orientationOffset: s.orientationOffset?.slice() || null, rigid: s.leds.filter((l) => l.support >= 2).length >= 3 || s.known, leds: s.leds.map((l) => ({ id: l.id, localId: l.localId, local: l.local.slice(), support: l.support })) }));
  };
  LedTracker.prototype.update = function (input) {
    const objectId = input.objectId, time = input.time, pose = input.pose, tolerance = this.options.matchTolerance;
    if (!Number.isFinite(time) || !validPose(pose)) return { leds: [], links: [], views: [], rigidFit: null, ambiguous: true, reason: 'invalid' };
    let state = this.objects.get(objectId);
    if (state && time < state.time) return this.result(state, [], input, null, true, 'stale');
    const shape = input.shape === 'rigid' || input.layout?.format === 'ir-led-layout/2' || state?.shape === 'rigid' ? 'rigid' : 'sphere';
    const diameter = input.layout?.diameter || input.diameter || state?.diameter || 0.04, extent = input.layout?.extent || input.extent || state?.extent || diameter;
    let points = (input.ledPoints || []).filter((p) => finitePoint(p) && distance(p, pose.t) <= (shape === 'rigid' ? extent * 1.5 : diameter / 2 + tolerance * 2)).slice(0, this.options.maxLeds).map((p) => p.slice()).sort(lex);
    const orientationKey = String(input.orientationKey ?? 'default');
    if (input.orientationMeasured && state && state.orientationKey !== orientationKey) state.orientationOffset = null;
    let measuredR = input.orientationMeasured && state?.orientationOffset ? C.mul3(pose.R, state.orientationOffset) : null;
    const layoutPoints = input.layout?.localPoints || input.layout?.points;
    const layout = Array.isArray(layoutPoints) ? layoutPoints.filter((p) => finitePoint(p)).slice(0, this.options.maxLeds) : null;
    if (!state) {
      // Several camera pairs can produce nearby estimates of the same emitter.
      // A close cloud cannot establish two new identities. Proper ray-union
      // reconstruction resolves it upstream; until then both remain unknown.
      // Explicit measured layouts already establish their physical membership.
      if (!layout) {
        const separation = Math.max(0.002, tolerance * 1.2), raw = points;
        points = raw.filter((p, i) => !raw.some((q, j) => i !== j && distance(p, q) < separation));
      }
      measuredR = input.orientationMeasured ? pose.R : null;
      state = { objectId, leds: [], pending: [], pose: copyPose({ R: measuredR || I, t: pose.t }), time, lastSeen: time, diameter, extent, shape, normals: input.layout?.normals, known: !!(layout && layout.length >= 3), orientationOffset: measuredR ? I.slice() : null, orientationKey: measuredR ? orientationKey : null };
      const model = state.known ? layout : points.map((p) => C.mulv(C.tr3(state.pose.R), C.sub(p, state.pose.t)));
      model.forEach((local, localId) => state.leds.push({ id: this.nextId++, localId, local: local.slice(), support: state.known ? 2 : 0, lastSeen: -Infinity, p: at(state.pose, local) }));
      this.objects.set(objectId, state);
      if (!state.known && points.length < 4) { this.objects.delete(objectId); return { leds: [], links: [], views: [], rigidFit: null, ambiguous: true, reason: 'insufficient' }; }
      if (!state.known) {
        const matches = points.map((_, i) => ({ led: i, point: i, error: 0 }));
        return this.commit(state, points, input, { pose: state.pose, matches, rms: 0 }, false);
      }
    }
    const modelPixels = (input.modelMatches || []).filter((m) => state.leds.some((l) => l.id === m.id));
    if (!points.length && state.known && measuredR && ((input.layoutMatches || []).length >= 3 || new Set(modelPixels.map((m) => m.id)).size >= 4)) {
      state.pose = { R: (measuredR || state.pose.R).slice(), t: pose.t.slice() }; state.time = time; state.lastSeen = time;
      return this.result(state, [], input, { pose: state.pose, matches: [], rms: input.rms || 0, source: modelPixels.length ? 'model-pixels' : 'calibrated-layout' }, false, '');
    }
    const dt = time - state.lastSeen, continuity = dt >= 0 && dt <= this.options.maxGap ? Math.min(Math.PI, 0.15 + dt * this.options.maxAngularSpeed) : 0;
    const fit = points.length >= 3 ? state.shape === 'rigid' ? registerRigid(state.leds.map((l) => l.local), points, { prior: { R: state.pose.R, t: pose.t }, modelR: measuredR, tolerance, centerGate: extent * 2 }) : matchRigid(state, points, pose.t, measuredR, tolerance, continuity) : null;
    if (!fit || fit.ambiguous) {
      state.time = time; state.pose = { R: (measuredR || state.pose.R).slice(), t: pose.t.slice() };
      return this.result(state, [], input, null, !!fit?.ambiguous, fit?.ambiguous ? 'symmetry' : points.length ? 'rigidity' : 'occluded');
    }
    if (input.orientationMeasured && !state.orientationOffset) { state.orientationOffset = C.mul3(C.tr3(pose.R), fit.pose.R); state.orientationKey = orientationKey; }
    return this.commit(state, points, input, fit, true);
  };
  // A new member needs independently corroborated rays, not repeated false
  // matches from one unchanged stereo pair. Existing IDs never depend on this
  // growth path. A two-camera model can grow after a changed object viewpoint.
  function pointEvidence(input, point) {
    const views = new Map();
    // Coordinates here are exact clones of one ray-union component. A nearby
    // component is different evidence, even inside the position-match tolerance.
    for (const correspondence of input.correspondences || []) {
      if (!finitePoint(correspondence.point) || distance(correspondence.point, point) > 1e-9) continue;
      for (const ref of [correspondence.a, correspondence.b]) {
        const view = input.sightings?.[ref?.view], pixel = view?.points?.[ref?.index];
        if (!validPose(view?.T) || !view.cam || !finitePoint(pixel, 2)) continue;
        const dt = Number.isFinite(view.time) ? view.time - input.time : 0;
        const offset = finitePoint(input.velocity) ? input.velocity.map((v) => v * dt) : [0, 0, 0];
        const projected = C.project(view.cam, C.compose(C.inverse(view.T), { R: I, t: C.add(point, offset) }).t);
        if (!projected || Math.hypot(projected[0] - pixel[0], projected[1] - pixel[1]) > 3) continue;
        const key = view.cameraKey ?? view.key ?? String(ref.view);
        if (![...views.values()].some((v) => distance(v, view.T.t) < 0.01)) views.set(key, view.T.t);
      }
    }
    return [...views.entries()].map(([key, origin]) => ({ key, origin }));
  }
  LedTracker.prototype.commit = function (state, points, input, fit, grow) {
    const matched = new Set(fit.matches.map((m) => m.point));
    state.pose = copyPose(fit.pose); state.time = input.time; state.lastSeen = input.time;
    for (const m of fit.matches) { const led = state.leds[m.led]; led.p = points[m.point].slice(); if (led.lastSeen !== input.time) led.support++; led.lastSeen = input.time; }
    // An unlabelled partial constellation can fit a plausible rotation without
    // determining which unseen emitter it exposes. Preserve its established
    // members, but require a broader graph before creating any new identity.
    const alignedOrientation = input.orientationMeasured && state.orientationOffset;
    const growthMinimum = alignedOrientation ? 4 : 6;
    if (grow && !state.known && fit.matches.length >= growthMinimum && fit.rms < this.options.matchTolerance * 0.6) {
      state.pending = state.pending.filter((p) => input.time - p.lastSeen <= this.options.maxGap);
      for (let i = 0; i < points.length && state.leds.length < this.options.maxLeds; i++) {
        if (matched.has(i)) continue;
        const local = C.mulv(C.tr3(state.pose.R), C.sub(points[i], state.pose.t));
        // Novelty must account for both the stored seed's error and the new
        // reconstruction's error. A missing old member reserves its vicinity;
        // a noisy reappearance must not acquire a second physical identity.
        if (state.leds.some((l) => distance(l.local, local) < this.options.matchTolerance * 3)) continue;
        if (state.shape !== 'rigid' && Math.abs(C.norm(local) - state.diameter / 2) > this.options.matchTolerance * 2) continue;
        const evidence = pointEvidence(input, points[i]);
        if (evidence.length < 2) continue;
        let pending = state.pending.find((p) => distance(p.local, local) < this.options.matchTolerance);
        if (!pending) { state.pending.push({ local, support: 1, lastSeen: input.time, pose: copyPose(state.pose), evidence }); continue; }
        const rotated = C.angleOf(C.mul3(state.pose.R, C.tr3(pending.pose.R))) > (state.shape === 'rigid' ? .25 : .12);
        const changedView = evidence.some((view) => {
          const old = pending.evidence.find((p) => p.key === view.key);
          if (!old) return true;
          const a = C.sub(pending.pose.t, old.origin), b = C.sub(state.pose.t, view.origin);
          return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (C.norm(a) * C.norm(b))))) > (state.shape === 'rigid' ? .25 : .02);
        });
        const moved = distance(state.pose.t, pending.pose.t) > .004;
        const independent = state.shape === 'rigid' ? rotated || changedView || evidence.length >= 3 && moved : evidence.length >= 3 || rotated || changedView;
        if (pending.lastSeen !== input.time && independent) pending.support++;
        pending.lastSeen = input.time;
        if (pending.support < 2) continue;
        const led = { id: this.nextId++, localId: state.leds.length, local: pending.local, support: 2, lastSeen: input.time, p: points[i].slice() };
        state.leds.push(led); fit.matches.push({ led: state.leds.length - 1, point: i, error: 0 });
        state.pending.splice(state.pending.indexOf(pending), 1);
      }
    }
    return this.result(state, fit.matches, input, fit, false, '');
  };
  LedTracker.prototype.result = function (state, matches, input, fit, ambiguous, reason) {
    const observed = new Set(matches.map((m) => m.led)), leds = state.leds.map((l, i) => ({ id: l.id, localId: l.localId, objectId: state.objectId, p: observed.has(i) ? l.p.slice() : at(state.pose, l.local), local: l.local.slice(), observed: observed.has(i), triangulated: observed.has(i), positionEstimated: !observed.has(i), time: input.time, lastSeen: l.lastSeen, confirmed: l.support >= 2 }));
    if (state.known && !ambiguous && ['calibrated-layout', 'model-pixels'].includes(fit?.source)) {
      for (const m of [...(state.known ? input.layoutMatches || [] : []), ...(input.modelMatches || [])]) {
        const led = leds.find((l) => m.id !== undefined ? l.id === m.id : l.localId === m.led);
        if (led) { led.observed = true; led.lastSeen = input.time; led.positionEstimated = true; state.leds[led.localId].lastSeen = input.time; }
      }
    }
    const links = [];
    for (let a = 0; a < leds.length; a++) for (let b = 0; b < a; b++) {
      const length = distance(leds[a].local, leds[b].local), error = leds[a].observed && leds[b].observed ? distance(leds[a].p, leds[b].p) - length : null;
      links.push({ a: leds[a].id, b: leds[b].id, objectId: state.objectId, length, error, verified: error !== null && leds[a].triangulated && leds[b].triangulated && Math.abs(error) <= this.options.matchTolerance * 2 && leds[a].confirmed && leds[b].confirmed });
    }
    const conflicts = new Set(), views = new Map(), add = (viewIndex, pointIndex, id) => {
      const view = input.sightings?.[viewIndex], point = view?.points?.[pointIndex];
      if (!point || !finitePoint(point, 2)) return;
      const cameraKey = view.cameraKey ?? view.key ?? String(viewIndex);
      if (!views.has(cameraKey)) views.set(cameraKey, { cameraKey, points: [] });
      const list = views.get(cameraKey).points;
      const key = cameraKey + ':' + pointIndex;
      if (conflicts.has(key)) return;
      const previous = list.find((p) => p.index === pointIndex), duplicate = list.find((p) => p.id === id && p.index !== pointIndex);
      if ((previous && previous.id !== id) || duplicate) {
        conflicts.add(key);
        if (duplicate) conflicts.add(cameraKey + ':' + duplicate.index);
        for (let i = list.length - 1; i >= 0; i--) if (list[i].index === pointIndex || list[i] === duplicate) list.splice(i, 1);
        return;
      }
      if (!previous) list.push({ index: pointIndex, id, point: point.slice(), observed: true });
    };
    for (const correspondence of input.correspondences || []) {
      if (!finitePoint(correspondence.point)) continue;
      const near = leds.filter((l) => l.observed).map((l) => ({ l, d: distance(l.p, correspondence.point) })).sort((a, b) => a.d - b.d);
      if (!near.length || near[0].d > this.options.matchTolerance || (near.length > 1 && near[1].d - near[0].d < this.options.matchTolerance * 0.2)) continue;
      add(correspondence.a?.view, correspondence.a?.index, near[0].l.id); add(correspondence.b?.view, correspondence.b?.index, near[0].l.id);
    }
    // Known-layout pixel matches have explicit model membership, but still need
    // an observed, nonambiguous point before their identity is displayed.
    if (state.known && !ambiguous && fit) for (const m of input.layoutMatches || []) {
      const led = leds.find((l) => l.localId === m.led);
      if (led && (input.orientationMeasured || observed.has(led.localId))) add(m.view, m.index, led.id);
    }
    if (!ambiguous && fit) for (const m of input.modelMatches || []) {
      const led = leds.find((l) => l.id === m.id);
      if (!led) continue;
      if (!state.known) {
        // A learned model proposes a correspondence; its own projection cannot
        // verify itself. Require this emitter's independently measured 3D point
        // and validate the actual camera pixel before publishing its color/ID.
        if (!led.observed || !led.triangulated) continue;
        const view = input.sightings?.[m.view], pixel = view?.points?.[m.index];
        if (!validPose(view?.T) || !view.cam || !finitePoint(pixel, 2)) continue;
        const dt = Number.isFinite(view.time) ? view.time - input.time : 0;
        const offset = finitePoint(input.velocity) ? input.velocity.map((v) => v * dt) : [0, 0, 0];
        const projected = C.project(view.cam, C.compose(C.inverse(view.T), { R: I, t: C.add(led.p, offset) }).t);
        if (!projected || Math.hypot(projected[0] - pixel[0], projected[1] - pixel[1]) > 3) continue;
      }
      add(m.view, m.index, led.id);
    }
    return { objectId: state.objectId, leds, links, views: [...views.values()], rigidFit: fit ? { pose: copyPose(fit.pose), rms: fit.rms, inliers: matches.length } : null, ambiguous, reason };
  };

  // Model-projected memberships split touching image clouds before envelope
  // grouping. Global competition prevents one camera spot joining two objects.
  // This supplies pixel identities, not a new pose measurement from prediction.
  function recoverObjects(rawPoints, cam, T, predictedObjects, inputOptions) {
    const o = inputOptions || {}, maxPx = o.maxPx || 6, minVisible = o.minVisible || 4;
    if (!validPose(T) || !cam) return { objects: [], unmatched: [], ambiguous: true };
    const raw = (rawPoints || []).slice(0, 256).map((p, index) => ({ point: Array.isArray(p) ? p : p.p || p.point, index })).filter((p) => finitePoint(p.point, 2));
    const inverse = C.inverse(T), members = [], objects = (predictedObjects || []).slice(0, 8);
    objects.forEach((object, oi) => {
      if (!object.rigid || !validPose(object.pose) || !object.leds || (Number.isFinite(o.time) && Number.isFinite(object.lastSeen) && o.time - object.lastSeen > (o.maxAge || 0.5))) return;
      for (const led of object.leds.slice(0, 16)) {
        if (!finitePoint(led.local)) continue;
        const normal = C.mulv(object.pose.R, led.local), world = C.add(object.pose.t, normal);
        const emission = object.normals?.[led.localId] ? C.mulv(object.pose.R, object.normals[led.localId]) : normal;
        if ((object.shape !== 'rigid' || object.normals) && dot(emission, C.sub(T.t, world)) <= 0) continue;
        const point = C.project(cam, C.add(C.mulv(inverse.R, world), inverse.t));
        if (point) members.push({ object, oi, led, point });
      }
    });
    const d = members.map((m) => raw.map((p) => Math.hypot(m.point[0] - p.point[0], m.point[1] - p.point[1]))), groups = new Map(), assigned = new Set();
    let ambiguous = false;
    members.forEach((m, mi) => {
      const row = d[mi].map((v, ri) => ({ v, ri })).sort((a, b) => a.v - b.v);
      if (!row.length || row[0].v > maxPx) return;
      const closest = row[0], competition = d.map((r, i) => ({ v: r[closest.ri], i })).sort((a, b) => a.v - b.v);
      if (competition[0].i !== mi) return;
      if ((row.length > 1 && row[1].v - closest.v < 0.75) || (competition.length > 1 && competition[1].v - closest.v < 0.75)) { ambiguous = true; return; }
      if (!groups.has(m.oi)) groups.set(m.oi, []);
      groups.get(m.oi).push({ id: m.led.id, localId: m.led.localId, index: raw[closest.ri].index, point: raw[closest.ri].point.slice(), observed: true });
    });
    const recovered = [];
    for (const [oi, leds] of groups) {
      if (leds.length < minVisible) continue;
      leds.forEach((l) => assigned.add(l.index));
      const model = objects[oi], points = leds.map((l) => l.point), center = [0, 1].map((j) => points.reduce((s, p) => s + p[j], 0) / points.length), radius = Math.max(...points.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1])));
      const size = model.extent || model.diameter || 2 * Math.max(...model.leds.map((l) => C.norm(l.local))), xy = C.undistort(cam, ...center), ray = [xy[0], xy[1], 1], z = Math.sqrt(cam.fx * cam.fy) * size / (2 * Math.max(radius, 1));
      recovered.push({ objectId: model.objectId, points, leds, center, radius, bounds: [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))], size, shape: model.shape, extent: model.extent, t: model.shape === 'rigid' ? C.compose(inverse, model.pose).t : ray.map((x) => x * z), R: [1, 0, 0, 0, -1, 0, 0, 0, -1], sigma: z * 0.2, confidence: Math.min(1, leds.length / 8), approximate: true, positionOnly: true, recovered: true });
    }
    return { objects: recovered, unmatched: raw.filter((p) => !assigned.has(p.index)).map((p) => p.index), ambiguous };
  }

  return { LedTracker, color, recoverObjects, registerRigid };
});
