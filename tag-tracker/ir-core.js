// Position-only tracking of bright LED spheres. No DOM or OpenCV dependency.
// A sparse, unlabelled shell is not a 6-DoF marker. Its projected envelope only
// approximates the sphere centre/diameter; use calibrated stereo for depth and
// a controller IMU for orientation. Bright visible lights can also be detected.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tracker-core.js'), () => require('./ir-led-core.js'));
  else root.IRCore = factory(root.TagCore, () => root.IRLedCore);
})(typeof self !== 'undefined' ? self : this, function (C, getRigidMath) {
  'use strict';

  const NEUTRAL = [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const unit = (a) => { const n = C.norm(a); return a.map((x) => x / n); };
  const finite = (x, fallback, lo, hi) => Number.isFinite(+x) ? Math.max(lo, Math.min(hi, +x)) : fallback;
  const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  function options(o) {
    o = o || {};
    return {
      shape: o.shape === 'rigid' ? 'rigid' : 'sphere',
      extent: finite(o.extent, 0.08, 0.01, 0.5),
      diameter: finite(o.diameter, 0.04, 0.03, 0.05),
      ledCount: Math.round(finite(o.ledCount, 16, o.shape === 'rigid' ? 4 : 12, 16)),
      threshold: Math.round(finite(o.threshold, 220, 100, 254)),
      minVisible: Math.round(finite(o.minVisible, 4, 3, 8)),
      minRadius: finite(o.minRadius, 3, 2, 100), maxRadius: finite(o.maxRadius, 100, 5, 250),
      maxBlobs: Math.round(finite(o.maxBlobs, 160, 16, 256)),
    };
  }

  // Golden-angle surface normals, also used by the rendered camera demo.
  // This is a demo/reference layout, not a required wiring pattern.
  function layout(count, diameter) {
    count = Math.round(finite(count, 16, 12, 16));
    const radius = finite(diameter, 0.04, 0.03, 0.05) / 2;
    return Array.from({ length: count }, (_, i) => {
      const z = 1 - 2 * (i + 0.5) / count, a = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(1 - z * z);
      return [r * Math.cos(a) * radius, r * Math.sin(a) * radius, z * radius];
    });
  }

  // An asymmetric open frame, with a bend and unequal offsets on all axes.
  // Unlike a sphere this has no radial emission/occlusion assumption.
  function rigidLayout(count, extent) {
    count = Math.round(finite(count, 16, 4, 16)); extent = finite(extent, 0.08, 0.01, 0.5);
    const order = [0, 15, 3, 12, 5, 10, 6, 9, 1, 14, 4, 11, 2, 13, 7, 8];
    const points = order.slice(0, count).map((i) => {
      const x = i % 4, y = Math.floor(i / 4);
      return [x - 1.5 + .14 * Math.sin(i * 2.3), .75 * (y - 1.5) + .1 * Math.cos(i * 1.7), .3 * Math.sin(i * 1.3) + .1 * y];
    });
    const mean = [0, 1, 2].map((j) => points.reduce((s, p) => s + p[j], 0) / count);
    const span = Math.max(...[0, 1, 2].map((j) => Math.max(...points.map((p) => p[j])) - Math.min(...points.map((p) => p[j]))));
    return points.map((p) => p.map((x, j) => (x - mean[j]) * extent / span));
  }

  // Flood fill is bounded by the image size. An excess of bright components or
  // a flooded exposure rejects the frame instead of doing quadratic grouping.
  function blobs(gray, w, h, o) {
    if (!gray || gray.length !== w * h || w < 2 || h < 2) return [];
    const seen = new Uint8Array(gray.length), queue = new Int32Array(gray.length), out = [];
    let bright = 0;
    for (let k = 0; k < gray.length; k++) {
      if (seen[k] || gray[k] < o.threshold) continue;
      let head = 0, tail = 1, weight = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      queue[0] = k; seen[k] = 1;
      while (head < tail) {
        const p = queue[head++], x = p % w, y = Math.floor(p / w), b = gray[p] - o.threshold + 1;
        bright++; weight += b; sx += x * b; sy += y * b;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, q = ny * w + nx;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h || seen[q] || gray[q] < o.threshold) continue;
          seen[q] = 1; queue[tail++] = q;
        }
      }
      if (bright > gray.length * 0.12) return [];
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      // One merged pool of light has no independently resolved LEDs.
      if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1 || tail < 2 || tail > 400 || Math.max(bw, bh) > 3 * Math.min(bw, bh)) continue;
      out.push({ p: [sx / weight, sy / weight], radius: Math.sqrt(tail / Math.PI), area: tail, bounds: [x0, y0, x1, y1] });
      if (out.length > o.maxBlobs) return [];
    }
    return out;
  }

  // Deterministic minimum enclosing circle, at most 16 points for a candidate.
  function circle(points) {
    const contains = (c, p) => dist2(c.center, p) <= c.radius * c.radius + 1e-6;
    const pair = (a, b) => ({ center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], radius: Math.sqrt(dist2(a, b)) / 2 });
    const triple = (a, b, c) => {
      const bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1], d = 2 * (bx * cy - by * cx);
      if (Math.abs(d) < 1e-8) return null;
      const bb = bx * bx + by * by, cc = cx * cx + cy * cy;
      const center = [a[0] + (cy * bb - by * cc) / d, a[1] + (bx * cc - cx * bb) / d];
      return { center, radius: Math.sqrt(dist2(center, a)) };
    };
    let best = null;
    const consider = (c) => { if (c && (!best || c.radius < best.radius) && points.every((p) => contains(c, p))) best = c; };
    for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) {
      consider(pair(points[i], points[j]));
      for (let k = 0; k < j; k++) consider(triple(points[i], points[j], points[k]));
    }
    return best;
  }

  function bearing(cam, center) {
    if (!cam || !(cam.fx > 0 && cam.fy > 0) || !center || !center.every(Number.isFinite)) return null;
    const p = C.undistort(cam, center[0], center[1]);
    return p.every(Number.isFinite) ? unit([p[0], p[1], 1]) : null;
  }

  function detectFrame(gray, w, h, cam, input) {
    const o = options(input), bs = blobs(gray, w, h, o).map((b, index) => ({ ...b, index }));
    const candidates = o.shape === 'rigid' ? detectRigidGroups(bs, w, h, cam, o) : detectGroups(bs, w, h, cam, o);
    return { blobs: bs, spheres: candidates, objects: candidates };
  }
  function detect(gray, w, h, cam, input) { return detectFrame(gray, w, h, cam, input).spheres; }
  function detectGroups(bs, w, h, cam, o) {
    if (bs.length < o.minVisible || !cam) return [];
    const nearest = bs.map((b, i) => Math.sqrt(Math.min(...bs.filter((_, j) => i !== j).map((q) => dist2(b.p, q.p)))));
    const used = new Set(), groups = [];
    for (let i = 0; i < bs.length; i++) {
      if (used.has(i)) continue;
      const todo = [i], group = []; used.add(i);
      for (let k = 0; k < todo.length; k++) {
        const a = todo[k]; group.push(bs[a]);
        for (let b = 0; b < bs.length; b++) {
          const link = Math.min(o.maxRadius * 1.2, 2.2 * Math.min(nearest[a], nearest[b]));
          if (!used.has(b) && dist2(bs[a].p, bs[b].p) <= link * link) { used.add(b); todo.push(b); }
        }
      }
      groups.push(group);
    }
    const out = [];
    for (const group of groups) {
      // An opaque, approximately uniform shell exposes about half its LEDs.
      // A near-full count usually means two touching controllers were grouped.
      if (group.length < o.minVisible || group.length > Math.ceil(o.ledCount * 0.7)) continue;
      const points = group.map((b) => b.p), c = circle(points);
      if (!c || c.radius < o.minRadius || c.radius > o.maxRadius) continue;
      // Require a 2D constellation spread across the envelope, not a row of
      // reflections, a clipped half sphere, or two nearby merged controllers.
      const mx = points.reduce((s, p) => s + p[0], 0) / points.length, my = points.reduce((s, p) => s + p[1], 0) / points.length;
      let xx = 0, yy = 0, xy = 0;
      for (const p of points) { xx += (p[0] - mx) ** 2; yy += (p[1] - my) ** 2; xy += (p[0] - mx) * (p[1] - my); }
      const disc = Math.hypot(xx - yy, 2 * xy), aspect = (xx + yy + disc) / Math.max(1e-6, xx + yy - disc);
      const spot = median(group.map((b) => b.radius));
      if (aspect > 5 || spot > c.radius * 0.45 || C.norm([mx - c.center[0], my - c.center[1], 0]) > c.radius * 0.48) continue;
      if (c.center[0] - c.radius - spot < 1 || c.center[1] - c.radius - spot < 1 || c.center[0] + c.radius + spot > w - 2 || c.center[1] + c.radius + spot > h - 2) continue;
      const ray = bearing(cam, c.center);
      if (!ray) continue;
      const rays = points.map((p) => bearing(cam, p));
      const alpha = Math.max(...rays.map((r) => Math.acos(Math.max(-1, Math.min(1, dot(ray, r))))));
      if (!(alpha > 0.0001 && alpha < 0.3)) continue;
      const distance = o.diameter / 2 / Math.sin(alpha), t = ray.map((v) => v * distance);
      const bounds = [Math.min(...group.map((b) => b.bounds[0])), Math.min(...group.map((b) => b.bounds[1])), Math.max(...group.map((b) => b.bounds[2])), Math.max(...group.map((b) => b.bounds[3]))];
      out.push({ center: c.center, radius: c.radius, points, pointIndices: group.map((b) => b.index), bounds, t, R: NEUTRAL.slice(), size: o.diameter, confidence: Math.min(1, group.length / 8) / Math.sqrt(aspect), approximate: true, positionOnly: true, sigma: Math.max(0.01, distance * 0.2) });
    }
    return out.sort((a, b) => a.center[0] - b.center[0]);
  }

  function detectRigidGroups(bs, w, h, cam, o) {
    if (!cam || bs.length < o.minVisible) return [];
    const nearest = bs.map((b, i) => Math.sqrt(Math.min(...bs.filter((_, j) => i !== j).map((q) => dist2(b.p, q.p))))), used = new Set(), out = [];
    for (let seed = 0; seed < bs.length; seed++) {
      if (used.has(seed)) continue;
      const todo = [seed], group = []; used.add(seed);
      for (let k = 0; k < todo.length; k++) {
        const a = todo[k]; group.push(bs[a]);
        for (let b = 0; b < bs.length; b++) {
          const link = Math.min(160, 2.5 * Math.min(nearest[a], nearest[b]));
          if (!used.has(b) && dist2(bs[a].p, bs[b].p) <= link * link) { used.add(b); todo.push(b); }
        }
      }
      if (group.length < o.minVisible || group.length > o.ledCount) continue;
      const points = group.map((b) => b.p), bounds = [Math.min(...group.map((b) => b.bounds[0])), Math.min(...group.map((b) => b.bounds[1])), Math.max(...group.map((b) => b.bounds[2])), Math.max(...group.map((b) => b.bounds[3]))];
      const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
      if (span < 4 || span > 480 || bounds[0] < 1 || bounds[1] < 1 || bounds[2] > w - 2 || bounds[3] > h - 2) continue;
      const center = [0, 1].map((j) => points.reduce((s, p) => s + p[j], 0) / points.length), ray = bearing(cam, center);
      if (!ray) continue;
      const distance = Math.sqrt(cam.fx * cam.fy) * o.extent / span, radius = Math.max(...points.map((p) => Math.sqrt(dist2(p, center))));
      out.push({ center, radius, points, pointIndices: group.map((b) => b.index), bounds, t: ray.map((v) => v * distance), R: NEUTRAL.slice(), size: o.extent, extent: o.extent, shape: 'rigid', confidence: Math.min(1, points.length / 8), sigma: Math.max(0.03, distance * 0.5), approximate: true, positionOnly: true, depthApproximation: 'span' });
    }
    return out.sort((a, b) => a.center[0] - b.center[0]);
  }

  // Least-squares closest point to calibrated camera rays. Envelope centres
  // inherit sparse-layout bias; nonzero sigma is retained even for perfect rays.
  function triangulate(sightings, input) {
    const o = input || {}, views = (sightings || []).filter((s) => s && s.T && Array.isArray(s.T.R) && s.T.R.length === 9 && s.T.R.every(Number.isFinite) && Array.isArray(s.T.t) && s.T.t.length === 3 && s.T.t.every(Number.isFinite) && bearing(s.cam, s.center));
    if (views.length < 2) return null;
    const times = views.map((s) => s.time).filter(Number.isFinite);
    const maxTime = finite(o.maxTime, 0.05, 0.001, 0.05);
    if (times.length > 1 && Math.max(...times) - Math.min(...times) > maxTime + 1e-9) return null;
    const moving = Number.isFinite(o.time) && Array.isArray(o.velocity) && o.velocity.length === 3 && o.velocity.every(Number.isFinite);
    if (moving && times.some((t) => Math.abs(t - o.time) > maxTime + 1e-9)) return null;
    const offsets = views.map((s) => moving && Number.isFinite(s.time) ? o.velocity.map((v) => v * (s.time - o.time)) : [0, 0, 0]);
    // P(s.time) = P(reference) + v*dt. Translate the ray's origin by
    // -v*dt to solve for one reference-time position without rotating its ray.
    const rays = views.map((s, i) => ({ d: unit(C.mulv(s.T.R, bearing(s.cam, s.center))), origin: C.sub(s.T.t, offsets[i]) }));
    let parallax = 0, baseline = 0;
    for (let i = 0; i < rays.length; i++) for (let j = 0; j < i; j++) {
      parallax = Math.max(parallax, Math.acos(Math.max(-1, Math.min(1, dot(rays[i].d, rays[j].d)))));
      baseline = Math.max(baseline, C.norm(C.sub(views[i].T.t, views[j].T.t)));
    }
    if (parallax < finite(o.minParallax, 0.015, 0.005, 0.5) || baseline < 0.01) return null;
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (const r of rays) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const v = (i === j ? 1 : 0) - r.d[i] * r.d[j]; A[i][j] += v; b[i] += v * r.origin[j];
    }
    const inv = C.minv(A);
    if (!inv) return null;
    const t = inv.map((r) => dot(r, b));
    let err = 0;
    for (let i = 0; i < views.length; i++) {
      const s = views[i], p = C.mulv(C.tr3(s.T.R), C.sub(C.add(t, offsets[i]), s.T.t));
      if (p[2] <= 0.02 || p[2] > finite(o.maxDepth, 10, 0.1, 50)) return null;
      const image = C.project(s.cam, p), e = Math.sqrt(dist2(image, s.center));
      if (!Number.isFinite(e) || e > finite(o.maxReprojection, 6, 0.5, 30)) return null;
      err += e * e;
    }
    const rms = Math.sqrt(err / views.length), sigma = Math.max(0.005, (o.diameter || 0.04) * 0.2, C.norm(t) * (rms + 1) / (views[0].cam.fx * Math.sin(parallax)));
    return { t, rms, parallax, views: views.length, sigma, approximate: true, positionOnly: true };
  }

  // Layout coordinates are measured LED optical centres, in metres, relative to
  // the physical sphere centre. The frame must be aligned separately before an
  // IMU's rotation can be used as modelR; a raw IMU matrix is not that alignment.
  function validateLayout(input) {
    if (input?.format === 'ir-led-layout/2') {
      const points = input.points;
      if (!Array.isArray(points) || points.length < 4 || points.length > 16 || points.some((p) => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))) return { error: 'A rigid layout needs 4–16 metric LED positions.' };
      const origin = input.origin === undefined ? [0, 1, 2].map((j) => points.reduce((s, p) => s + p[j], 0) / points.length) : input.origin;
      if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite)) return { error: 'Rigid layout origin must contain three metric coordinates.' };
      const local = points.map((p) => C.sub(p, origin)), span = Math.max(...[0, 1, 2].map((j) => Math.max(...points.map((p) => p[j])) - Math.min(...points.map((p) => p[j]))));
      if (!(span >= 0.005 && span <= 0.5) || local.some((p) => C.norm(p) > 1)) return { error: 'Rigid layout span must be 0.005–0.5 metres; use metres, not millimetres.' };
      if (points.some((p, i) => points.some((q, j) => j < i && C.norm(C.sub(p, q)) < 0.0005))) return { error: 'Rigid layout contains repeated LED positions.' };
      let normals;
      if (input.normals !== undefined) {
        if (!Array.isArray(input.normals) || input.normals.length !== points.length || input.normals.some((p) => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite) || C.norm(p) < 0.5 || C.norm(p) > 2)) return { error: 'Supply one finite emission normal per LED.' };
        normals = input.normals.map(unit);
      }
      // Return source coordinates plus explicit origin so import/export remains
      // idempotent; consumers use localPoints in the model frame.
      return { layout: { format: 'ir-led-layout/2', shape: 'rigid', points: points.map((p) => p.slice()), origin: origin.slice(), localPoints: local, extent: span, ...(normals ? { normals } : {}) } };
    }
    if (!input || input.format !== 'ir-led-layout/1') return { error: 'Expected an ir-led-layout/1 or ir-led-layout/2 model.' };
    const diameter = Number(input.diameter), points = input.points;
    if (!(diameter >= 0.03 && diameter <= 0.05)) return { error: 'Layout diameter must be 0.03–0.05 metres.' };
    if (!Array.isArray(points) || points.length < 4 || points.length > 16) return { error: 'A layout needs 4–16 measured LED centres.' };
    const radius = diameter / 2;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite) || Math.abs(C.norm(p) - radius) > radius * 0.25) return { error: 'LED coordinates must lie on the measured sphere shell.' };
      if (points.some((q, j) => j < i && C.norm(C.sub(p, q)) < radius * 0.05)) return { error: 'Layout contains repeated LED centres.' };
    }
    return { layout: { format: 'ir-led-layout/1', diameter, points: points.map((p) => p.slice()) } };
  }

  function solve3(A, b) { const inv = C.minv(A); return inv ? inv.map((r) => dot(r, b)) : null; }
  function validRotation(R) {
    if (!Array.isArray(R) || R.length !== 9 || !R.every(Number.isFinite)) return false;
    const eye = C.mul3(R, C.tr3(R));
    return eye.every((x, i) => Math.abs(x - (i % 4 === 0 ? 1 : 0)) < 0.01) && dot(cross(R.slice(0, 3), R.slice(3, 6)), R.slice(6, 9)) > 0.99;
  }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function shellResidual(point, center, radius) { return Math.abs(C.norm(C.sub(point, center)) - radius); }
  // The two possible known-radius sphere centres through three measured LEDs.
  function sphereSeeds(a, b, c, radius) {
    const ab = C.sub(b, a), ac = C.sub(c, a), n = cross(ab, ac), nn = dot(n, n);
    if (nn < radius ** 4 * 1e-7) return [];
    const u = cross(ac, n), v = cross(n, ab), mid = C.add(a, u.map((x, i) => (dot(ab, ab) * x + dot(ac, ac) * v[i]) / (2 * nn)));
    const h2 = radius * radius - dot(C.sub(mid, a), C.sub(mid, a));
    if (h2 < -radius * radius * 0.05) return [];
    const h = Math.sqrt(Math.max(0, h2)), normal = unit(n);
    return [C.add(mid, normal.map((x) => x * h)), C.sub(mid, normal.map((x) => x * h))];
  }
  function fitSphere(points, radius, prior, tolerance) {
    if (points.length < 4) return null;
    let best = null, tried = 0;
    const score = (center) => {
      if (!center.every(Number.isFinite) || C.norm(C.sub(center, prior)) > radius * 3) return;
      const residuals = points.map((p) => shellResidual(p, center, radius)), inliers = residuals.filter((e) => e <= tolerance).length;
      const cost = residuals.reduce((s, e) => s + Math.min(e * e, tolerance * tolerance), 0) + 0.002 * C.norm(C.sub(center, prior)) ** 2;
      if (!best || inliers > best.inliers || (inliers === best.inliers && cost < best.cost)) best = { center, inliers, cost };
    };
    score(prior.slice());
    // Candidate triples are deterministically subsampled for dense multiview
    // data. The final solve uses every supported LED, never the sampled subset.
    const total = points.length * (points.length - 1) * (points.length - 2) / 6, stride = Math.max(1, Math.ceil(total / 256));
    for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) for (let k = 0; k < j; k++) {
      if (tried++ % stride) continue;
      sphereSeeds(points[i], points[j], points[k], radius).forEach(score);
    }
    if (!best || best.inliers < 4) return null;
    let center = best.center, A = null;
    for (let iteration = 0; iteration < 10; iteration++) {
      A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const b = [0, 0, 0];
      let used = 0;
      for (const p of points) {
        const d = C.sub(center, p), length = C.norm(d), residual = length - radius;
        if (!length || Math.abs(residual) > tolerance * 1.5) continue;
        const n = d.map((x) => x / length), weight = Math.min(1, tolerance * 0.5 / Math.max(Math.abs(residual), 1e-9)); used++;
        for (let i = 0; i < 3; i++) { b[i] -= weight * n[i] * residual; for (let j = 0; j < 3; j++) A[i][j] += weight * n[i] * n[j]; }
      }
      if (used < 4) return null;
      const dx = solve3(A, b);
      if (!dx || C.norm(dx) > radius) return null;
      center = C.add(center, dx);
      if (C.norm(dx) < 1e-7) break;
    }
    const inliers = points.map((p, i) => ({ p, i, e: shellResidual(p, center, radius) })).filter((q) => q.e <= tolerance);
    const inv = C.minv(A);
    if (inliers.length < 4 || !inv || Math.max(...inv.map((r, i) => r[i])) > 30) return null;
    const rms = Math.sqrt(inliers.reduce((s, q) => s + q.e * q.e, 0) / inliers.length);
    return { t: center, rms, inlierIndices: inliers.map((q) => q.i), sigma: Math.max(0.0015, Math.max(rms, 0.0005) * Math.sqrt(Math.max(...inv.map((r, i) => r[i])))) };
  }

  // Match projected LEDs only when each association is isolated. Geometry can
  // reject a bad alignment, but cannot establish an IMU/layout alignment itself.
  function layoutMatches(view, layout, pose, gate) {
    const inv = C.inverse(view.T), projected = layout.points.map((p) => {
      const normal = C.mulv(pose.R, p), world = C.add(pose.t, normal);
      const emission = layout.normals ? C.mulv(pose.R, layout.normals[layout.points.indexOf(p)]) : normal;
      if (layout.shape !== 'rigid' && dot(emission, C.sub(view.T.t, world)) <= 0) return null;
      if (layout.shape === 'rigid' && layout.normals && dot(emission, C.sub(view.T.t, world)) <= 0) return null;
      return C.project(view.cam, C.add(C.mulv(inv.R, world), inv.t));
    });
    const matches = [], used = new Set();
    for (let i = 0; i < view.points.length; i++) {
      const p = view.points[i], member = view.leds?.find((led) => led.index === i), choices = projected.map((q, j) => q && (!member || !layout.ids || layout.ids[j] === member.id) ? { j, d: Math.sqrt(dist2(p, q)) } : null).filter(Boolean).sort((a, b) => a.d - b.d);
      if (!choices.length || choices[0].d > gate || (choices.length > 1 && choices[1].d - choices[0].d < 1)) continue;
      const j = choices[0].j;
      if (used.has(j) || view.points.some((q, k) => k !== i && dist2(q, projected[j]) < choices[0].d ** 2)) continue;
      used.add(j); matches.push({ image: p, object: layout.points[j], index: i, led: j });
    }
    return matches;
  }
  // With a calibrated model orientation, fit translation using individual LED
  // pixels, not the envelope radius. Rotation is an externally supplied nuisance
  // parameter; this routine never exports it as optical controller orientation.
  function fitLayout(views, layout, modelR, prior, input) {
    if (!validRotation(modelR)) return null;
    let center = prior.slice(), matches = [];
    const gate = finite(input.layoutGatePx, 8, 2, 20);
    const moving = Number.isFinite(input.time) && Array.isArray(input.velocity) && input.velocity.length === 3 && input.velocity.every(Number.isFinite);
    const offsets = views.map((view) => moving && Number.isFinite(view.time) ? input.velocity.map((v) => v * (view.time - input.time)) : [0, 0, 0]);
    const rotations = views.map((view) => validRotation(view.modelR) ? view.modelR : modelR);
    for (let iteration = 0; iteration < 7; iteration++) {
      matches = [];
      views.forEach((view, vi) => layoutMatches(view, layout, { R: rotations[vi], t: C.add(center, offsets[vi]) }, gate).forEach((m) => matches.push({ ...m, vi })));
      if (matches.length < 4 || new Set(matches.map((m) => m.led)).size < 4) return null;
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      for (const m of matches) {
        const view = views[m.vi], world = C.add(C.add(center, offsets[m.vi]), C.mulv(rotations[m.vi], m.object)), local = C.mulv(C.tr3(view.T.R), C.sub(world, view.T.t)), pixel = C.project(view.cam, local);
        if (!pixel) return null;
        const residual = C.sub([m.image[0], m.image[1], 0], [pixel[0], pixel[1], 0]), J = [[], []];
        for (let j = 0; j < 3; j++) {
          const d = [0, 0, 0]; d[j] = 1e-5;
          const p = C.project(view.cam, C.add(local, C.mulv(C.tr3(view.T.R), d)));
          if (!p) return null;
          for (let k = 0; k < 2; k++) J[k][j] = (p[k] - pixel[k]) / 1e-5;
        }
        for (let i = 0; i < 3; i++) { for (let k = 0; k < 2; k++) b[i] += J[k][i] * residual[k]; for (let j = 0; j < 3; j++) for (let k = 0; k < 2; k++) A[i][j] += J[k][i] * J[k][j]; }
      }
      const dx = solve3(A, b);
      if (!dx || C.norm(dx) > Math.max((layout.extent || layout.diameter) * 3, C.norm(center) * 0.25)) return null;
      center = C.add(center, dx);
      if (C.norm(dx) < 1e-7) break;
    }
    let sum = 0;
    for (const m of matches) {
      const view = views[m.vi], p = C.project(view.cam, C.mulv(C.tr3(view.T.R), C.sub(C.add(C.add(center, offsets[m.vi]), C.mulv(rotations[m.vi], m.object)), view.T.t)));
      if (!p) return null;
      const e = Math.sqrt(dist2(p, m.image));
      if (e > 2.5) return null;
      sum += e * e;
    }
    const rms = Math.sqrt(sum / matches.length);
    if (rms > finite(input.layoutMaxRmsPx, 1.25, 0.1, 2)) return null;
    return { t: center, rms, sigma: Math.max(0.002, C.norm(center) * (rms + 0.3) / (views[0].cam.fx * Math.max(0.003, (layout.extent || layout.diameter) / C.norm(center)))), views: new Set(matches.map((m) => m.vi)).size, inliers: matches.length, layoutMatches: matches.map((m) => ({ view: m.vi, index: m.index, led: m.led })), method: 'layout', ledPoints: [], correspondences: [], approximate: true, positionOnly: true };
  }

  // Individual LED correspondence plus a robust, known-radius 3D sphere fit.
  // Views are {points:[[u,v],...],center,cam,T,time}; T maps camera→rig.
  // No observations are invented for LEDs visible to only one camera.
  function refineSphere(sightings, input) {
    const o = input || {}, diameter = finite(o.diameter, 0.04, 0.03, 0.05), radius = diameter / 2;
    const views = (sightings || []).filter((s) => s && s.T && validRotation(s.T.R) && Array.isArray(s.T.t) && s.T.t.length === 3 && s.T.t.every(Number.isFinite) && s.cam && Array.isArray(s.points) && s.points.length >= 3).slice(0, 6).map((s) => ({ ...s, points: s.points.filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 16) }));
    const times = views.map((v) => v.time).filter(Number.isFinite);
    if (times.length > 1 && Math.max(...times) - Math.min(...times) > 0.05 + 1e-9) return null;
    if (Number.isFinite(o.time) && times.some((t) => Math.abs(t - o.time) > 0.05 + 1e-9)) return null;
    let prior = Array.isArray(o.prior) ? o.prior : o.prior && o.prior.t;
    if (!prior) prior = triangulate(views, o)?.t;
    if (!prior || prior.length !== 3 || !prior.every(Number.isFinite)) return null;
    const layout = o.layout ? validateLayout(o.layout).layout : null;
    if (layout && o.layoutIds?.length === layout.points.length) layout.ids = o.layoutIds;
    let registered = null;
    if (layout && Math.abs(layout.diameter - diameter) < 0.0005 && o.modelR) {
      const fitted = fitLayout(views, layout, o.modelR, prior, o);
      if (fitted && (!o.learnedLayout || C.norm(C.sub(fitted.t, prior)) <= Math.max(.006, diameter * .2))) {
        if (!o.learnedLayout) return fitted;
        registered = { ...fitted, method: 'rigid-led', modelMatches: fitted.layoutMatches.map((m) => ({ view: m.view, index: m.index, id: layout.ids?.[m.led] })) };
      }
    }
    if (views.length < 2) return registered;
    const edges = [], correspondences = [], all = [], tolerance = finite(o.shellTolerance, Math.max(0.0015, radius * 0.1), 0.0005, radius * 0.3);
    for (let va = 0; va < views.length; va++) for (let vb = 0; vb < va; vb++) {
      const a = views[va], b = views[vb], possible = [];
      for (let ia = 0; ia < a.points.length; ia++) for (let ib = 0; ib < b.points.length; ib++) {
        const aid = a.leds?.find((led) => led.index === ia)?.id, bid = b.leds?.find((led) => led.index === ib)?.id;
        if (aid !== undefined && bid !== undefined && aid !== bid) continue;
        const fit = triangulate([{ ...a, center: a.points[ia] }, { ...b, center: b.points[ib] }], { ...o, maxReprojection: finite(o.ledMaxReprojection, 1.2, 0.3, 3) });
        if (!fit || C.norm(C.sub(fit.t, prior)) > radius * 3) continue;
        possible.push({ ia, ib, point: fit.t, rms: fit.rms, score: fit.rms + shellResidual(fit.t, prior, radius) / radius * 0.15 });
      }
      for (const p of possible) {
        const row = possible.filter((q) => q.ia === p.ia).sort((x, y) => x.score - y.score), col = possible.filter((q) => q.ib === p.ib).sort((x, y) => x.score - y.score);
        if (row[0] !== p || col[0] !== p || (row.length > 1 && row[1].score - p.score < 0.12) || (col.length > 1 && col[1].score - p.score < 0.12)) continue;
        edges.push({ a: { view: va, index: p.ia }, b: { view: vb, index: p.ib } });
      }
    }
    // A camera pixel is one emitter observation. Pairwise triangulations of
    // that observation can differ by millimetres after pixel quantisation;
    // join their rays before assigning a 3D point or a persistent LED ID.
    const parent = new Map(), key = (ref) => ref.view + ':' + ref.index;
    const find = (id) => { if (!parent.has(id)) parent.set(id, id); const p = parent.get(id); if (p !== id) parent.set(id, find(p)); return parent.get(id); };
    for (const edge of edges) parent.set(find(key(edge.a)), find(key(edge.b)));
    const components = new Map();
    for (const edge of edges) { const id = find(key(edge.a)); if (!components.has(id)) components.set(id, []); components.get(id).push(edge); }
    for (const component of components.values()) {
      const observations = new Map();
      for (const edge of component) for (const ref of [edge.a, edge.b]) observations.set(key(ref), ref);
      const refs = [...observations.values()];
      // Conflicting pixels from one camera cannot be the same physical LED.
      if (new Set(refs.map((ref) => ref.view)).size !== refs.length) continue;
      const fitted = triangulate(refs.map((ref) => ({ ...views[ref.view], center: views[ref.view].points[ref.index] })), { ...o, maxReprojection: finite(o.ledMaxReprojection, 1.2, 0.3, 3) });
      if (!fitted || C.norm(C.sub(fitted.t, prior)) > radius * 3) continue;
      const pointIndex = all.push(fitted.t) - 1;
      for (const edge of component) correspondences.push({ ...edge, point: fitted.t, rms: fitted.rms, pointIndex });
    }
    const fitted = fitSphere(all, radius, prior, tolerance);
    const registeredPoints = (measured) => {
      const accepted = measured.filter((p) => shellResidual(p.point, registered.t, radius) <= tolerance);
      const indices = new Set(accepted.map((p) => p.pointIndex));
      return { ...registered, ledPoints: [...indices].map((i) => all[i]), correspondences: accepted };
    };
    // A partial view can triangulate individual LEDs even when their shell
    // alone cannot constrain a new sphere centre. Preserve those measured rays.
    if (!fitted) return registered ? registeredPoints(correspondences) : null;
    const inlierSet = new Set(fitted.inlierIndices), selected = correspondences.filter((p) => inlierSet.has(p.pointIndex));
    if (registered && C.norm(C.sub(registered.t, fitted.t)) <= Math.max(.003, tolerance * 2)) {
      // The registered rigid layout fixes the centre. New LED rays may grow its
      // model, but cannot drag it toward a changing visible-envelope centroid.
      return registeredPoints(selected);
    }
    return { t: fitted.t, sigma: fitted.sigma, rms: fitted.rms, views: new Set(selected.flatMap((p) => [p.a.view, p.b.view])).size, inliers: fitted.inlierIndices.length, ledPoints: fitted.inlierIndices.map((i) => all[i]), correspondences: selected, method: 'led-sphere', approximate: true, positionOnly: true };
  }

  // General rigid constellations have no sphere shell and no radial visibility
  // assumption. Depth comes from intersecting LED rays or a measured model.
  function refineRigid(sightings, input) {
    const o = input || {}, extent = finite(o.extent, .08, .01, .5);
    const views = (sightings || []).filter((s) => s && s.T && validRotation(s.T.R) && Array.isArray(s.T.t) && s.T.t.every(Number.isFinite) && s.cam && Array.isArray(s.points) && s.points.length >= 3).slice(0, 6).map((s) => ({ ...s, points: s.points.filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 16) }));
    if (!views.length || views.some((s) => !Number.isFinite(s.time)) || Math.max(...views.map((s) => s.time)) - Math.min(...views.map((s) => s.time)) > .05 + 1e-9 || Number.isFinite(o.time) && views.some((s) => Math.abs(s.time - o.time) > .05 + 1e-9)) return null;
    let prior = Array.isArray(o.prior) ? o.prior : o.prior?.t;
    if (!prior) prior = triangulate(views, o)?.t;
    if (!prior || prior.length !== 3 || !prior.every(Number.isFinite)) return null;
    const checked = o.layout ? validateLayout(o.layout).layout : null;
    const layout = checked ? { ...checked, shape: 'rigid', points: checked.localPoints || checked.points, extent: checked.extent || extent } : null;
    if (layout && o.layoutIds?.length === layout.points.length) layout.ids = o.layoutIds;
    let registered = null;
    if (layout && validRotation(o.modelR) && o.allowPixelRegistration !== false) {
      let fit = fitLayout(views, layout, o.modelR, prior, o);
      if (!fit && !o.learnedLayout) {
        // Bootstrap a measured model using its actual rotated geometry. This
        // is a model fit, not generic apparent-width depth for unknown objects.
        for (const view of views) {
          const R = C.mul3(C.tr3(view.T.R), view.modelR || o.modelR), rotated = layout.points.map((p) => C.mulv(R, p));
          const span = [0, 1].map((j) => Math.max(...rotated.map((p) => p[j])) - Math.min(...rotated.map((p) => p[j]))), imageSpan = [0, 1].map((j) => Math.max(...view.points.map((p) => p[j])) - Math.min(...view.points.map((p) => p[j])));
          const estimates = span.map((value, j) => value > .001 && imageSpan[j] > 3 ? value * (j ? view.cam.fy : view.cam.fx) / imageSpan[j] : null).filter((v) => v > .05 && v < 10);
          if (!estimates.length) continue;
          const z = estimates.reduce((a, b) => a + b) / estimates.length, imageMean = [0, 1].map((j) => view.points.reduce((sum, p) => sum + p[j], 0) / view.points.length), mean = [0, 1, 2].map((j) => rotated.reduce((sum, p) => sum + p[j], 0) / rotated.length), uv = C.undistort(view.cam, ...imageMean), seed = C.compose(view.T, { R: NEUTRAL, t: [uv[0] * z - mean[0], uv[1] * z - mean[1], z - mean[2]] }).t;
          fit = fitLayout(views, layout, o.modelR, seed, o); if (fit) break;
        }
      }
      if (fit && (!o.learnedLayout || C.norm(C.sub(fit.t, prior)) < Math.max(.01, extent * .2))) registered = { ...fit, method: o.learnedLayout ? 'rigid-led' : 'layout', modelR: o.modelR.slice(), originEstimated: !!o.learnedLayout, modelMatches: layout.ids ? fit.layoutMatches.map((m) => ({ view: m.view, index: m.index, id: layout.ids[m.led] })) : [] };
    }
    if (views.length < 2) return registered;
    const edges = [];
    for (let a = 0; a < views.length; a++) for (let b = 0; b < a; b++) {
      const A = views[a], B = views[b], candidates = [];
      for (let i = 0; i < A.points.length; i++) for (let j = 0; j < B.points.length; j++) {
        const ai = A.leds?.find((m) => m.index === i)?.id, bi = B.leds?.find((m) => m.index === j)?.id;
        if (ai !== undefined && bi !== undefined && ai !== bi) continue;
        const fit = triangulate([{ ...A, center: A.points[i] }, { ...B, center: B.points[j] }], { ...o, maxReprojection: finite(o.ledMaxReprojection, 1.2, .3, 3) });
        if (!fit || C.norm(C.sub(fit.t, prior)) > extent * 1.5) continue;
        candidates.push({ i, j, score: fit.rms });
      }
      for (const p of candidates) {
        const row = candidates.filter((q) => q.i === p.i).sort((x, y) => x.score - y.score), col = candidates.filter((q) => q.j === p.j).sort((x, y) => x.score - y.score);
        if (row[0] !== p || col[0] !== p || row[1] && row[1].score - p.score < .12 || col[1] && col[1].score - p.score < .12) continue;
        edges.push({ a: { view: a, index: p.i }, b: { view: b, index: p.j } });
      }
    }
    const parent = new Map(), key = (r) => r.view + ':' + r.index;
    const find = (k) => { if (!parent.has(k)) parent.set(k, k); const p = parent.get(k); if (p !== k) parent.set(k, find(p)); return parent.get(k); };
    for (const edge of edges) parent.set(find(key(edge.a)), find(key(edge.b)));
    const groups = new Map();
    for (const edge of edges) { const k = find(key(edge.a)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(edge); }
    const points = [], correspondences = [], errors = [];
    for (const group of groups.values()) {
      const refs = new Map(); for (const edge of group) for (const r of [edge.a, edge.b]) refs.set(key(r), r);
      const observations = [...refs.values()]; if (new Set(observations.map((r) => r.view)).size !== observations.length || !layout && views.length >= 3 && observations.length < 3) continue;
      const fit = triangulate(observations.map((r) => ({ ...views[r.view], center: views[r.view].points[r.index] })), { ...o, maxReprojection: finite(o.ledMaxReprojection, 1.2, .3, 3) });
      if (!fit || C.norm(C.sub(fit.t, prior)) > extent * 1.5) continue;
      const pointIndex = points.push(fit.t) - 1; errors.push(fit.rms);
      for (const edge of group) correspondences.push({ ...edge, point: fit.t, pointIndex, rms: fit.rms });
    }
    if (points.length < 4) return registered ? { ...registered, ledPoints: points, correspondences } : null;
    if (layout) {
      const math = getRigidMath();
      const fit = math?.registerRigid(layout.points, points, { prior: { R: o.modelR || NEUTRAL, t: registered?.t || prior }, modelR: validRotation(o.modelR) && o.orientationMeasured !== false ? o.modelR : null, tolerance: finite(o.matchTolerance, .003, .0005, .01), centerGate: extent * 2 });
      if (fit && !fit.ambiguous) {
        const mapped = new Map(fit.matches.map((m) => [m.point, m.led]));
        const measured = correspondences.filter((m) => mapped.has(m.pointIndex));
        const indices = [...new Set(measured.map((m) => m.pointIndex))];
        const matches = measured.flatMap((m) => [m.a, m.b].map((r) => ({ ...r, led: mapped.get(m.pointIndex) })));
        return { t: fit.pose.t, modelR: fit.pose.R, rms: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length), sigma: Math.max(.003, fit.rms), views: new Set(measured.flatMap((m) => [m.a.view, m.b.view])).size, inliers: indices.length, ledPoints: points, correspondences, layoutMatches: matches, modelMatches: layout.ids ? matches.map((m) => ({ view: m.view, index: m.index, id: layout.ids[m.led] })) : [], method: 'rigid-led', positionOnly: true, approximate: true, originEstimated: !!o.learnedLayout };
      }
      // An uncertain learned model cannot override independent current geometry.
      return registered ? { ...registered, ledPoints: points, correspondences } : null;
    }
    const center = [0, 1, 2].map((j) => points.reduce((s, p) => s + p[j], 0) / points.length);
    return { t: center, rms: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length), sigma: Math.max(.008, extent * .1), views: new Set(correspondences.flatMap((m) => [m.a.view, m.b.view])).size, inliers: points.length, ledPoints: points, correspondences, method: 'led-rigid', positionOnly: true, approximate: true, originEstimated: true };
  }

  // Null previous explicitly arms acquisition. [] means identities have been
  // lost: the caller must deliberately reset before identical lights reacquire.
  function associate(candidates, previous, input) {
    const o = input || {}, time = Number.isFinite(o.time) ? o.time : 0, ids = o.ids || [0, 1], all = (candidates || []).slice(0, 8);
    const ambiguous = () => ({ tracks: [], ambiguous: true });
    if (all.some((a, i) => all.some((b, j) => j < i && Math.sqrt(dist2(a.center, b.center)) < 0.8 * ((a.radius || 5) + (b.radius || 5))))) return ambiguous();
    if (previous == null) {
      if (all.length !== ids.length) return { tracks: [], ambiguous: all.length > ids.length };
      return { tracks: all.slice().sort((a, b) => a.center[0] - b.center[0]).map((c, i) => ({ ...c, id: ids[i], time })), ambiguous: false };
    }
    const prev = previous.filter((p) => time - (p.time == null ? time : p.time) <= finite(o.maxAge, 0.25, 0.01, 1));
    if (!prev.length) return { tracks: [], ambiguous: false, lost: true };
    const choices = prev.map((p) => {
      const dt = Math.max(0, time - (p.time == null ? time : p.time)), center = p.velocity ? p.center.map((x, i) => x + p.velocity[i] * dt) : p.center;
      const gate = finite(o.maxJumpPx, Math.max(20, (p.radius || 6) * 3), 2, 500);
      return all.map((c, i) => ({ i, distance: Math.sqrt(dist2(center, c.center)) })).filter((q) => q.distance <= gate).sort((a, b) => a.distance - b.distance);
    });
    const picked = [], tracks = [];
    for (let i = 0; i < prev.length; i++) {
      const a = choices[i];
      if (!a.length) continue;
      if (a.length > 1 && a[1].distance - a[0].distance < finite(o.ambiguityPx, Math.max(4, (prev[i].radius || 6) * 0.6), 1, 50)) return ambiguous();
      if (picked.includes(a[0].i)) return ambiguous();
      picked.push(a[0].i); tracks.push({ ...all[a[0].i], id: prev[i].id, time });
    }
    return { tracks, ambiguous: false, lost: tracks.length < prev.length };
  }

  return { NEUTRAL, options, layout, rigidLayout, bearing, detect, detectFrame, triangulate, validateLayout, refineSphere, refineRigid, associate };
});
