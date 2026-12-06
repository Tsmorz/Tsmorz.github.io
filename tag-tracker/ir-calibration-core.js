// Camera placement from a paired rigid-target point trajectory. Cameras/lenses remain
// fixed during capture; a separately measured camera-centre baseline sets scale.
// Sparse LED envelope centres introduce bias, so results remain approximate.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tracker-core.js'));
  else root.IRCalibrationCore = factory(root.TagCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
  const transpose = (a) => a[0].map((_, j) => a.map((r) => r[j]));
  const multiply = (a, b) => a.map((r) => b[0].map((_, j) => r.reduce((s, x, k) => s + x * b[k][j], 0)));
  const mv = (a, b) => a.map((r) => dot(r, b));
  const rows = (a) => [a.slice(0, 3), a.slice(3, 6), a.slice(6, 9)];
  const columns = (a) => transpose(a);
  const identity = (n) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i === j ? 1 : 0));
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const error = (code, text) => ({ error: text, code });

  // Symmetric Jacobi eigensolver for the bounded 3x3 and 9x9 normal systems.
  function eigen(input) {
    const a = input.map((r) => r.slice()), n = a.length, v = identity(n);
    for (let step = 0; step < 80 * n * n; step++) {
      let p = 0, q = 1, largest = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(a[i][j]) > largest) { p = i; q = j; largest = Math.abs(a[i][j]); }
      const scale = Math.max(...a.map((r, i) => Math.abs(r[i])), 1e-30);
      if (largest <= 1e-13 * scale) break;
      const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(theta), s = Math.sin(theta);
      const pp = a[p][p], qq = a[q][q], pq = a[p][q];
      for (let k = 0; k < n; k++) if (k !== p && k !== q) {
        const kp = a[k][p], kq = a[k][q]; a[k][p] = a[p][k] = c * kp - s * kq; a[k][q] = a[q][k] = s * kp + c * kq;
      }
      a[p][p] = c * c * pp - 2 * c * s * pq + s * s * qq;
      a[q][q] = s * s * pp + 2 * c * s * pq + c * c * qq; a[p][q] = a[q][p] = 0;
      for (let k = 0; k < n; k++) { const kp = v[k][p], kq = v[k][q]; v[k][p] = c * kp - s * kq; v[k][q] = s * kp + c * kq; }
    }
    return a.map((r, i) => ({ value: r[i], vector: v.map((q) => q[i]) })).sort((x, y) => x.value - y.value);
  }

  function svd3(a) {
    const ev = eigen(multiply(transpose(a), a)).reverse();
    const s = ev.map((e) => Math.sqrt(Math.max(0, e.value)));
    if (!(s[0] > 1e-12 && s[1] > s[0] * 1e-9)) return null;
    const v0 = unit(ev[0].vector), v1 = unit(ev[1].vector), v2 = unit(cross(v0, v1));
    const u0 = unit(mv(a, v0)), u1a = mv(a, v1), u1 = unit(C.sub(u1a, u0.map((x) => x * dot(u0, u1a)))), u2 = unit(cross(u0, u1));
    if (![...u0, ...u1, ...u2].every(Number.isFinite)) return null;
    return { U: columns([u0, u1, u2]), V: columns([v0, v1, v2]), s };
  }

  function normalize(points) {
    const cx = points.reduce((s, p) => s + p[0], 0) / points.length, cy = points.reduce((s, p) => s + p[1], 0) / points.length;
    const distance = points.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / points.length;
    if (distance < 1e-7) return null;
    const scale = Math.SQRT2 / distance;
    return { points: points.map((p) => [(p[0] - cx) * scale, (p[1] - cy) * scale]), H: [[scale, 0, -scale * cx], [0, scale, -scale * cy], [0, 0, 1]] };
  }

  function essential(pairs) {
    const a = normalize(pairs.map((p) => p.a)), b = normalize(pairs.map((p) => p.b));
    if (!a || !b) return null;
    const A = Array.from({ length: 9 }, () => Array(9).fill(0));
    for (let i = 0; i < pairs.length; i++) {
      const [x, y] = a.points[i], [u, v] = b.points[i], row = [u * x, u * y, u, v * x, v * y, v, x, y, 1];
      for (let j = 0; j < 9; j++) for (let k = j; k < 9; k++) A[j][k] += row[j] * row[k];
    }
    for (let j = 0; j < 9; j++) for (let k = 0; k < j; k++) A[j][k] = A[k][j];
    const eig = eigen(A), e0 = multiply(multiply(transpose(b.H), rows(eig[0].vector)), a.H), svd = svd3(e0);
    if (!svd) return null;
    const value = (svd.s[0] + svd.s[1]) / 2;
    return multiply(multiply(svd.U, [[value, 0, 0], [0, value, 0], [0, 0, 0]]), transpose(svd.V));
  }

  function epipolar(E, p) {
    const a = [p.a[0], p.a[1], 1], b = [p.b[0], p.b[1], 1], ea = mv(E, a), eb = mv(transpose(E), b), residual = dot(b, ea);
    return Math.abs(residual) / Math.sqrt(Math.max(1e-30, ea[0] ** 2 + ea[1] ** 2 + eb[0] ** 2 + eb[1] ** 2));
  }

  function essentialOfPose(T) {
    const p = C.inverse(T), t = p.t;
    return multiply([[0, -t[2], t[1]], [t[2], 0, -t[0]], [-t[1], t[0], 0]], rows(p.R));
  }

  // The linear eight-point solution is an initializer. Projecting an algebraic
  // fit to equal singular values can magnify correlated pixel errors; optimize
  // the five physical camera parameters directly while preserving metric scale.
  function refineExtrinsics(start, pairs, baseline, focal, thresholdPx) {
    let T = { R: start.R.slice(), t: start.t.slice() }, damping = 0.001;
    const residuals = (pose) => {
      const E = essentialOfPose(pose), Et = transpose(E);
      return pairs.map((p) => {
        const a = [p.a[0], p.a[1], 1], b = [p.b[0], p.b[1], 1], ea = mv(E, a), eb = mv(Et, b);
        return focal * dot(b, ea) / Math.sqrt(Math.max(1e-30, ea[0] ** 2 + ea[1] ** 2 + eb[0] ** 2 + eb[1] ** 2));
      });
    };
    const loss = (r) => r.reduce((s, x) => s + (Math.abs(x) <= thresholdPx ? x * x : 2 * thresholdPx * Math.abs(x) - thresholdPx * thresholdPx), 0);
    for (let step = 0; step < 40; step++) {
      const r = residuals(T), cost = loss(r);
      if (cost < 1e-18) break;
      const axis = unit(T.t), least = axis.map(Math.abs).indexOf(Math.min(...axis.map(Math.abs))), e = [0, 0, 0]; e[least] = 1;
      const u = unit(cross(axis, e)), v = cross(axis, u);
      const shift = (d) => {
        const direction = unit(axis.map((x, i) => x + u[i] * d[3] + v[i] * d[4]));
        return { R: C.mul3(C.rodrigues(d.slice(0, 3)), T.R), t: direction.map((x) => x * baseline) };
      };
      const J = Array.from({ length: 5 }, (_, k) => {
        const d = [0, 0, 0, 0, 0]; d[k] = 1e-6;
        return residuals(shift(d)).map((x, i) => (x - r[i]) / 1e-6);
      });
      const A = Array.from({ length: 5 }, () => Array(5).fill(0)), b = Array(5).fill(0);
      for (let i = 0; i < r.length; i++) {
        const weight = Math.min(1, thresholdPx / Math.max(1e-15, Math.abs(r[i])));
        for (let j = 0; j < 5; j++) {
          b[j] -= weight * J[j][i] * r[i];
          for (let k = 0; k < 5; k++) A[j][k] += weight * J[j][i] * J[k][i];
        }
      }
      for (let i = 0; i < 5; i++) A[i][i] += damping * Math.max(1, A[i][i]);
      const inverse = C.minv(A);
      if (!inverse) { damping *= 10; continue; }
      let d = inverse.map((row) => dot(row, b));
      const largest = Math.max(Math.hypot(...d.slice(0, 3)), Math.hypot(...d.slice(3)));
      if (largest > 0.25) d = d.map((x) => x * 0.25 / largest);
      const next = shift(d), nextCost = loss(residuals(next));
      if (nextCost < cost) {
        T = next; damping = Math.max(1e-9, damping * 0.3);
        if (Math.hypot(...d) < 1e-9 || cost - nextCost < 1e-12) break;
      } else damping *= 10;
    }
    return { T, E: essentialOfPose(T) };
  }

  function triangulate(pair, T) {
    const a = unit([pair.a[0], pair.a[1], 1]), b = unit(C.mulv(T.R, [pair.b[0], pair.b[1], 1])), d = dot(a, b), den = 1 - d * d;
    if (den < 1e-8) return null;
    const w = T.t.map((x) => -x), da = dot(a, w), db = dot(b, w), la = (d * db - da) / den, lb = (db - d * da) / den;
    const t = a.map((x, i) => (x * la + T.t[i] + b[i] * lb) / 2), local = C.mulv(C.tr3(T.R), C.sub(t, T.t));
    if (!(la > 0 && lb > 0 && t[2] > 0 && local[2] > 0)) return null;
    return { t, angle: Math.acos(Math.min(1, Math.max(-1, d))) };
  }

  function poseOf(E, pairs, baseline) {
    const s = svd3(E);
    if (!s) return null;
    const W = [[0, -1, 0], [1, 0, 0], [0, 0, 1]], out = [];
    for (const w of [W, transpose(W)]) for (const sign of [-1, 1]) {
      const R = multiply(multiply(s.U, w), transpose(s.V)).flat(), t = s.U.map((r) => r[2] * sign * baseline), Rt = C.tr3(R);
      const T = { R: Rt, t: C.mulv(Rt, t).map((x) => -x) }, points = pairs.map((p) => triangulate(p, T));
      out.push({ T, points, positive: points.filter(Boolean).length });
    }
    return out.sort((a, b) => b.positive - a.positive)[0];
  }

  function spread(points, dims) {
    const mean = Array.from({ length: dims }, (_, j) => points.reduce((s, p) => s + p[j], 0) / points.length);
    const cov = Array.from({ length: dims }, () => Array(dims).fill(0));
    for (const p of points) for (let i = 0; i < dims; i++) for (let j = 0; j < dims; j++) cov[i][j] += (p[i] - mean[i]) * (p[j] - mean[j]) / points.length;
    return eigen(cov).map((e) => Math.max(0, e.value));
  }

  // A moving calibration target must be paired at one capture time. Picking
  // the two newest camera frames introduces a systematic epipolar error even
  // for small frame offsets; interpolate bracketed observations, never predict.
  function alignSamples(historyA, historyB, inputOptions) {
    const o = inputOptions || {}, delay = Number.isFinite(o.delay) ? Math.max(0, Math.min(0.2, o.delay)) : 0.04;
    const maxGap = Number.isFinite(o.maxGap) ? Math.max(0.01, Math.min(0.5, o.maxGap)) : 0.12;
    const valid = (history) => Array.isArray(history) && history.length >= 2 && history.every((p, i) => p && Number.isFinite(p.time) && Array.isArray(p.center) && p.center.length === 2 && p.center.every(Number.isFinite) && (!i || p.time > history[i - 1].time));
    if (!valid(historyA) || !valid(historyB)) return null;
    const latestA = historyA[historyA.length - 1].time, latestB = historyB[historyB.length - 1].time;
    if (Math.abs(latestA - latestB) > maxGap + 1e-9) return null;
    const time = Math.min(latestA, latestB) - delay;
    const interpolate = (history) => {
      const exact = history.find((p) => Math.abs(p.time - time) < 1e-9);
      if (exact) return { center: exact.center.slice(), times: [exact.time, exact.time] };
      for (let i = 0; i < history.length; i++) {
        const p = history[i];
        const q = history[i + 1];
        if (!q || p.time > time || q.time < time || q.time - p.time > maxGap + 1e-9) continue;
        const f = (time - p.time) / (q.time - p.time);
        return { center: p.center.map((v, j) => v + f * (q.center[j] - v)), times: [p.time, q.time] };
      }
      return null;
    };
    const a = interpolate(historyA), b = interpolate(historyB);
    return a && b ? { a: a.center, b: b.center, time, aTimes: a.times, bTimes: b.times } : null;
  }

  function solveSweep(input, camA, camB, inputOptions) {
    const o = inputOptions || {}, baseline = Number(o.baseline);
    if (!(Number.isFinite(baseline) && baseline >= 0.03 && baseline <= 10)) return error('baseline', 'Measure the distance between camera optical centres (0.03–10 m).');
    const validCam = (cam) => cam && ['fx', 'fy', 'cx', 'cy'].every((k) => Number.isFinite(cam[k])) && cam.fx > 0 && cam.fy > 0;
    if (!validCam(camA) || !validCam(camB)) return error('intrinsics', 'Camera intrinsics are missing or invalid.');
    const pairs = (Array.isArray(input) ? input : []).slice(0, 500).filter((p) => p && ['a', 'b'].every((k) => Array.isArray(p[k]) && p[k].length === 2 && p[k].every(Number.isFinite))).map((p) => ({ a: C.undistort(camA, ...p.a), b: C.undistort(camB, ...p.b) })).filter((p) => [...p.a, ...p.b].every(Number.isFinite));
    if (pairs.length < 24) return error('samples', 'Collect at least 24 paired sphere positions.');
    if (['a', 'b'].some((k) => spread(pairs.map((p) => p[k]), 2)[0] < 0.0002)) return error('spread', 'Sweep the sphere widely across both image dimensions.');
    const focal = Math.sqrt(camA.fx * camA.fy * camB.fx * camB.fy) ** 0.5, maxRmsPx = Number.isFinite(o.maxRmsPx) ? Math.max(0.5, Math.min(10, o.maxRmsPx)) : 3;
    const threshold = maxRmsPx / focal, iterations = Number.isFinite(o.ransacIterations) ? Math.max(32, Math.min(384, Math.floor(o.ransacIterations))) : 192;
    let state = 0x73c4a91, best = null;
    const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
    const consider = (E) => {
      if (!E) return;
      const residuals = pairs.map((p) => epipolar(E, p)), inliers = pairs.filter((_, i) => residuals[i] < threshold);
      const loss = residuals.reduce((s, e) => s + Math.min(threshold * threshold, e * e), 0);
      if (!best || loss < best.loss) best = { E, inliers, loss };
    };
    const allPoints = essential(pairs);
    consider(allPoints);
    for (let i = 0; i < iterations; i++) {
      const picked = new Set(); while (picked.size < 8) picked.add(Math.floor(random() * pairs.length));
      consider(essential([...picked].map((j) => pairs[j])));
    }
    // Both broad-data and robust initializers are useful: the lowest algebraic
    // RANSAC residual is not necessarily the closest physical camera pose.
    const seeds = [allPoints, best && best.E].filter(Boolean);
    for (const E of seeds) {
      const seed = poseOf(E, pairs, baseline);
      if (seed && seed.positive >= pairs.length * 0.5) consider(refineExtrinsics(seed.T, pairs, baseline, focal, maxRmsPx).E);
    }
    if (!best || best.inliers.length < Math.max(20, pairs.length * 0.6)) return error('outliers', 'Too many inconsistent pairs; move slowly and show one isolated sphere.');
    for (let i = 0; i < 3; i++) {
      const seed = poseOf(best.E, best.inliers, baseline);
      if (!seed) return error('geometry', 'The sweep geometry could not determine camera placement.');
      const E = refineExtrinsics(seed.T, best.inliers, baseline, focal, maxRmsPx).E;
      // An accidental mismatched point can fall inside the broad acquisition
      // threshold. Tighten to the observed residual scale before the final fit.
      const cutoff = Math.min(threshold, Math.max(0.75 / focal, 3.5 * median(best.inliers.map((p) => epipolar(E, p)))));
      const inliers = pairs.filter((p) => epipolar(E, p) < cutoff);
      if (inliers.length < Math.max(20, pairs.length * 0.6)) break;
      const oldLoss = pairs.reduce((s, p) => s + Math.min(threshold * threshold, epipolar(best.E, p) ** 2), 0);
      const newLoss = pairs.reduce((s, p) => s + Math.min(threshold * threshold, epipolar(E, p) ** 2), 0);
      if (newLoss > oldLoss + 1e-16) break;
      best = { E, inliers, loss: inliers.reduce((s, p) => s + epipolar(E, p) ** 2, 0) };
    }
    if (best.inliers.length < Math.max(20, pairs.length * 0.6)) return error('outliers', 'Too many inconsistent pairs remain after refinement.');
    const pose = poseOf(best.E, best.inliers, baseline);
    if (!pose || pose.positive < best.inliers.length * 0.9) return error('cheirality', 'The sweep does not establish a unique forward-facing camera arrangement.');
    const good = pose.points.filter(Boolean), extent = spread(good.map((p) => p.t), 3);
    if (median(good.map((p) => p.angle)) < 0.01) return error('parallax', 'Camera views need a wider baseline or a closer sphere.');
    if (!(extent[0] > extent[2] * 0.005 && Math.sqrt(extent[0]) > baseline * 0.025)) return error('depth', 'Move the sphere toward and away from the cameras as well as across the image.');
    const rms = Math.sqrt(best.inliers.reduce((s, p) => s + epipolar(best.E, p) ** 2, 0) / best.inliers.length) * focal;
    if (!Number.isFinite(rms) || rms > maxRmsPx) return error('fit', 'The sphere sweep does not fit a consistent camera rig.');
    return { T: pose.T, rms, inliers: best.inliers.length, total: pairs.length, baseline, approximate: true, intrinsicsGuess: !!(camA.guess || camB.guess), parallax: median(good.map((p) => p.angle)), depthSpread: Math.sqrt(extent[0]) };
  }

  const finitePoint = (p, n) => Array.isArray(p) && p.length === n && p.every(Number.isFinite);
  const quantile = (values, fraction) => {
    if (!values.length) return null;
    const ordered = values.slice().sort((a, b) => a - b), at = (ordered.length - 1) * fraction, i = Math.floor(at);
    return ordered[i] + (ordered[Math.min(i + 1, ordered.length - 1)] - ordered[i]) * (at - i);
  };

  // Coverage is acquisition guidance, never an estimate of calibration accuracy.
  // A pose, when supplied, maps the measured target coordinates into the camera.
  function coverage(input, w, h, inputOptions) {
    const o = inputOptions || {}, cols = Math.max(1, Math.min(32, Math.floor(o.cols || 6))), gridRows = Math.max(1, Math.min(32, Math.floor(o.rows || 4)));
    const cells = Array(cols * gridRows).fill(0), quadrants = Array(4).fill(0), edges = { left: 0, right: 0, top: 0, bottom: 0 }, corners = Array(4).fill(0);
    const depth = [], poses = [], centres = [], scales = [], margin = Number.isFinite(o.edgeMargin) ? Math.max(0, Math.min(0.49, o.edgeMargin)) : 0.15;
    let pointCount = 0, viewCount = 0;
    if (w > 0 && h > 0) for (const view of Array.isArray(input) ? input : []) {
      const source = Array.isArray(view) ? (finitePoint(view, 2) ? [view] : view) : view?.imagePoints || view?.pts || (view?.center ? [view.center] : []);
      const points = source.filter((p) => finitePoint(p, 2) && p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h);
      if (!points.length) continue;
      viewCount++;
      for (const p of points) {
        const x = p[0] / w, y = p[1] / h, q = (y >= 0.5 ? 2 : 0) + (x >= 0.5 ? 1 : 0);
        cells[Math.floor(y * gridRows) * cols + Math.floor(x * cols)]++; quadrants[q]++; pointCount++;
        if (x <= margin) edges.left++; if (x >= 1 - margin) edges.right++;
        if (y <= margin) edges.top++; if (y >= 1 - margin) edges.bottom++;
        if ((x <= margin || x >= 1 - margin) && (y <= margin || y >= 1 - margin)) corners[q]++;
      }
      centres.push([0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length / (k ? h : w)));
      const scale = Math.hypot((Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0]))) / w, (Math.max(...points.map((p) => p[1])) - Math.min(...points.map((p) => p[1]))) / h);
      if (scale > 0) scales.push(scale);
      const pose = view?.pose;
      const z = Number.isFinite(view?.depth) ? view.depth : pose?.t?.[2];
      if (z > 0 && Number.isFinite(z)) depth.push(z);
      if (finitePoint(pose?.R, 9) && finitePoint(pose?.t, 3) && C.norm(pose.t) > 0) poses.push(pose);
    }
    const occupied = cells.filter(Boolean).length, minDepth = depth.length ? Math.min(...depth) : null, maxDepth = depth.length ? Math.max(...depth) : null;
    const normalBins = Array(9).fill(0); let maxTilt = 0, maxRotation = 0;
    for (const pose of poses) {
      const normal = unit([pose.R[2], pose.R[5], pose.R[8]]), direction = unit(pose.t);
      maxTilt = Math.max(maxTilt, Math.acos(Math.min(1, Math.abs(dot(normal, direction)))) * 180 / Math.PI);
      const bins = [normal[0], normal[1]].map((x) => x < -0.2 ? 0 : x > 0.2 ? 2 : 1); normalBins[3 * bins[1] + bins[0]]++;
      for (const other of poses) maxRotation = Math.max(maxRotation, C.angleOf(C.mul3(pose.R, C.tr3(other.R))) * 180 / Math.PI);
    }
    return {
      cells, cols, rows: gridRows, fraction: occupied / cells.length, occupied, total: cells.length, quadrants, edges, corners,
      edgeFraction: Object.values(edges).filter(Boolean).length / 4, cornerFraction: corners.filter(Boolean).length / 4, pointCount, viewCount,
      depth: { count: depth.length, min: minDepth, max: maxDepth, ratio: minDepth ? maxDepth / minDepth : null, relativeSpan: minDepth ? (maxDepth - minDepth) / minDepth : null, bins: minDepth ? [...new Set(depth.map((z) => Math.floor(Math.log(z / minDepth) / Math.log(1.2) + 1e-9)))].length : 0 },
      viewDiversity: { count: poses.length, maxTiltDegrees: poses.length ? maxTilt : null, maxRotationDegrees: poses.length ? maxRotation : null, normalBins },
      imageDiversity: { centroidSpan: [0, 1].map((k) => centres.length ? Math.max(...centres.map((p) => p[k])) - Math.min(...centres.map((p) => p[k])) : 0), scaleRatio: scales.length ? Math.max(...scales) / Math.min(...scales) : null },
    };
  }

  // Hold out complete captures, not individual neighbouring LEDs from one pose.
  function splitViews(input, inputOptions) {
    const views = Array.isArray(input) ? input : [], every = Math.max(3, Math.floor(inputOptions?.holdoutEvery || 5));
    const train = [], validation = [], trainIndices = [], validationIndices = [];
    views.forEach((view, i) => { const held = i % every === every - 1; (held ? validation : train).push(view); (held ? validationIndices : trainIndices).push(i); });
    return { train, validation, trainIndices, validationIndices };
  }

  // T maps camera B into camera A. Pixel residuals include each lens' distortion.
  // Sensitivity assumes independent one-pixel measurement noise and exact lenses/
  // baseline; it excludes calibration/model uncertainty and is not absolute accuracy.
  function stereoQuality(input, camA, camB, T) {
    const pairs = (Array.isArray(input) ? input : []).filter((p) => finitePoint(p?.a, 2) && finitePoint(p?.b, 2));
    const E = essentialOfPose(T), Et = transpose(E), inverse = C.inverse(T), angles = [], depths = [], position = [], epipolarErrors = [], reprojection = [];
    const ray = (cam, p) => C.undistort(cam, p[0], p[1]);
    const normalized = (pair) => ({ a: ray(camA, pair.a), b: ray(camB, pair.b) });
    for (const pair of pairs) {
      const p = normalized(pair), a = [...p.a, 1], b = [...p.b, 1];
      if (![...a, ...b].every(Number.isFinite)) continue;
      const ea = mv(E, a), eb = mv(Et, b), gradient = [];
      for (const [cam, pixel, line] of [[camA, pair.a, eb], [camB, pair.b, ea]]) for (let k = 0; k < 2; k++) {
        const lo = pixel.slice(), hi = pixel.slice(); lo[k] -= 0.5; hi[k] += 0.5;
        const l = ray(cam, lo), r = ray(cam, hi); gradient.push(line[0] * (r[0] - l[0]) + line[1] * (r[1] - l[1]));
      }
      const denominator = Math.hypot(...gradient);
      if (denominator > 1e-15) epipolarErrors.push(dot(b, ea) / denominator);
      const q = triangulate(p, T);
      if (!q) continue;
      angles.push(q.angle * 180 / Math.PI);
      const pa = C.project(camA, q.t), pb = C.project(camB, C.add(C.mulv(inverse.R, q.t), inverse.t));
      if (!pa || !pb) continue;
      reprojection.push(Math.hypot(pa[0] - pair.a[0], pa[1] - pair.a[1]), Math.hypot(pb[0] - pair.b[0], pb[1] - pair.b[1]));
      const derivatives = [];
      for (const key of ['a', 'b']) for (let k = 0; k < 2; k++) {
        const lo = { a: pair.a.slice(), b: pair.b.slice() }, hi = { a: pair.a.slice(), b: pair.b.slice() }; lo[key][k] -= 0.5; hi[key][k] += 0.5;
        const l = triangulate(normalized(lo), T), r = triangulate(normalized(hi), T);
        if (l && r) derivatives.push(C.sub(r.t, l.t));
      }
      if (derivatives.length === 4) { depths.push(Math.hypot(...derivatives.map((d) => d[2]))); position.push(Math.sqrt(derivatives.reduce((s, d) => s + dot(d, d), 0))); }
    }
    const rms = (values) => values.length ? Math.sqrt(values.reduce((s, x) => s + x * x, 0) / values.length) : null;
    return { sampleCount: pairs.length, validCount: angles.length, epipolarCount: epipolarErrors.length, epipolarRmsPx: rms(epipolarErrors), reprojectionRmsPx: rms(reprojection), cheiralityFraction: pairs.length ? angles.length / pairs.length : 0,
      parallaxDegrees: { min: quantile(angles, 0), median: quantile(angles, 0.5), p10: quantile(angles, 0.1) },
      depthSigmaPerPixel: { median: quantile(depths, 0.5), p90: quantile(depths, 0.9) }, positionSigmaPerPixel: { median: quantile(position, 0.5), p90: quantile(position, 0.9) }, sensitivityUnits: 'm per px',
    };
  }

  // Known IDs are the calibration correspondence contract. Array order or
  // nearest-pixel membership cannot establish an LED's measured target point.
  function lensViews(layout, input, w, h) {
    const points = Array.isArray(layout) ? layout : layout?.points, ids = layout?.ids || points?.map((_, i) => i);
    if (!Array.isArray(points) || points.length < 6 || !points.every((p) => finitePoint(p, 3)) || !Array.isArray(ids) || ids.length !== points.length || new Set(ids).size !== ids.length) return error('layout', 'Use at least six measured target points with distinct known LED IDs.');
    const extent = spread(points, 3), max = extent[2];
    if (!(max > 1e-12 && extent[1] > max * 1e-6)) return error('layout', 'The measured LED target must not be collinear.');
    const planar = extent[0] <= max * 1e-6, lookup = new Map(ids.map((id, i) => [id, points[i]])), views = [];
    for (const view of Array.isArray(input) ? input : []) {
      if (!Array.isArray(view?.ids) || !Array.isArray(view.pts) || view.ids.length !== view.pts.length || new Set(view.ids).size !== view.ids.length) continue;
      const objectPoints = [], imagePoints = [], usedIds = [];
      for (let i = 0; i < view.ids.length; i++) if (lookup.has(view.ids[i]) && finitePoint(view.pts[i], 2) && view.pts[i][0] >= 0 && view.pts[i][0] < w && view.pts[i][1] >= 0 && view.pts[i][1] < h) {
        objectPoints.push(lookup.get(view.ids[i]).slice()); imagePoints.push(view.pts[i].slice()); usedIds.push(view.ids[i]);
      }
      if (objectPoints.length < 6 || spread(objectPoints, 3)[1] <= max * 1e-6) continue;
      views.push({ objectPoints, imagePoints, ids: usedIds, ...(Number.isFinite(view.time) ? { time: view.time } : {}) });
    }
    return { views, planar, requiresIntrinsicGuess: !planar, pointCount: points.length, coverage: coverage(views, w, h), units: 'm' };
  }

  function lensQuality(views, cam, poses) {
    const perView = [], all = [], captured = [];
    for (let i = 0; i < (views || []).length; i++) {
      const view = views[i], pose = poses?.[i];
      if (!finitePoint(pose?.R, 9) || !finitePoint(pose?.t, 3) || view.objectPoints?.length !== view.imagePoints?.length) continue;
      const errors = [];
      for (let j = 0; j < view.objectPoints.length; j++) {
        const local = C.add(C.mulv(pose.R, view.objectPoints[j]), pose.t);
        if (!(local[2] > 0)) continue;
        const pixel = C.project(cam, local), observed = view.imagePoints[j];
        if (finitePoint(pixel, 2) && finitePoint(observed, 2)) errors.push(Math.hypot(pixel[0] - observed[0], pixel[1] - observed[1]));
      }
      if (!errors.length) continue;
      all.push(...errors); perView.push({ index: i, sampleCount: errors.length, rmsPx: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length) }); captured.push({ ...view, pose });
    }
    return { sampleCount: all.length, viewCount: perView.length, rmsPx: all.length ? Math.sqrt(all.reduce((s, e) => s + e * e, 0) / all.length) : null, maxPx: all.length ? Math.max(...all) : null, perView, coverage: coverage(captured, cam.w, cam.h) };
  }

  function calibrateSweep(input, camA, camB, inputOptions) {
    const o = inputOptions || {}, result = solveSweep(input, camA, camB, o);
    if (!result.T) return result;
    const pairs = (Array.isArray(input) ? input : []).slice(0, 500).filter((p) => finitePoint(p?.a, 2) && finitePoint(p?.b, 2));
    result.coverage = { a: coverage(pairs.map((p) => p.a), camA.w, camA.h), b: coverage(pairs.map((p) => p.b), camB.w, camB.h) };
    result.quality = stereoQuality(pairs, camA, camB, result.T);
    result.validation = { heldOut: false, trainCount: pairs.length, validationCount: 0, reason: 'At least 40 paired captures are needed for held-out validation.' };
    if (pairs.length >= 40) {
      const split = splitViews(pairs), train = solveSweep(split.train, camA, camB, o);
      result.validation = train.T ? { heldOut: true, trainCount: split.train.length, validationCount: split.validation.length, ...stereoQuality(split.validation, camA, camB, train.T) } : { heldOut: false, trainCount: split.train.length, validationCount: split.validation.length, reason: train.error, code: train.code };
    }
    return result;
  }

  return { calibrateSweep, alignSamples, coverage, splitViews, stereoQuality, lensViews, lensQuality };
});
