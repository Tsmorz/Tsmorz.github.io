'use strict';
// Two boards' cameras used together: where the second is (from a still
// calibration board both see, as the tag tracker page places its cameras),
// points seen by both in 3-D, and the two boards' own poses combined.
// Pure calculation, no page: test/test_web/stereo.test.cjs.
//
// Everything is in the sensors' own pixels (as the lens is), millimetres,
// camera 1's frame: x right, y down, z out of the lens. T = {R, t} puts a
// point of camera 2 into camera 1: p1 = R p2 + t. Rotations row by row.
const Stereo = (() => {
  const mul = (a, b) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]; return o; };
  const tr = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
  const mv = (a, v) => [a[0] * v[0] + a[1] * v[1] + a[2] * v[2], a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], norm = (a) => Math.hypot(...a);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => scale(a, 1 / (norm(a) || 1));
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function exp(w) { // rotation vector → matrix
    const a = norm(w);
    if (a < 1e-12) return I3.slice();
    const [x, y, z] = scale(w, 1 / a), c = Math.cos(a), s = Math.sin(a), k = 1 - c;
    return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
  }
  function log(R) {
    const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)), a = Math.acos(c), v = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
    if (a < 1e-9) return scale(v, 0.5);
    if (Math.PI - a > 1e-5) return scale(v, a / (2 * Math.sin(a)));
    const d = [0, 1, 2].map((i) => Math.sqrt(Math.max(0, (R[4 * i] + 1) / 2))), k = d.indexOf(Math.max(...d)); // half a turn
    return scale(unit([0, 1, 2].map((i) => (i === k ? d[k] : (R[3 * k + i] + R[3 * i + k]) / (4 * d[k])))), a);
  }
  const angle = (R) => norm(log(R));
  const compose = (a, b) => ({R: mul(a.R, b.R), t: add(mv(a.R, b.t), a.t)});
  const inverse = (a) => { const R = tr(a.R); return {R, t: scale(mv(R, a.t), -1)}; };
  const apply = (T, p) => add(mv(T.R, p), T.t);
  const quat = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  // Symmetric positive A (rows), solved by Cholesky; null if it isn't
  function solve(A, b) {
    const n = b.length, L = A.map((r) => r.slice()), x = b.slice();
    for (let j = 0; j < n; j++) {
      let d = L[j][j];
      for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
      if (!(d > 0)) return null;
      const s = L[j][j] = Math.sqrt(d);
      for (let i = j + 1; i < n; i++) { let v = L[i][j]; for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k]; L[i][j] = v / s; }
    }
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= L[i][k] * x[k]; x[i] /= L[i][i]; }
    for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= L[k][i] * x[k]; x[i] /= L[i][i]; }
    return x;
  }

  // ── The lens (Brown-Conrady, as lens.h) ──
  function distort(L, x, y) {
    const r2 = x * x + y * y, k = 1 + r2 * (L.k1 + r2 * (L.k2 + r2 * (L.k3 || 0)));
    return [L.fx * (x * k + 2 * L.p1 * x * y + L.p2 * (r2 + 2 * x * x)) + L.cx, L.fy * (y * k + L.p1 * (r2 + 2 * y * y) + 2 * L.p2 * x * y) + L.cy];
  }
  function undistort(L, u, v) {
    const xd = (u - L.cx) / L.fx, yd = (v - L.cy) / L.fy;
    let x = xd, y = yd;
    for (let i = 0; i < 20; i++) {
      const r2 = x * x + y * y, k = 1 + r2 * (L.k1 + r2 * (L.k2 + r2 * (L.k3 || 0)));
      x = (xd - 2 * L.p1 * x * y - L.p2 * (r2 + 2 * x * x)) / k;
      y = (yd - L.p1 * (r2 + 2 * y * y) - 2 * L.p2 * x * y) / k;
    }
    return [x, y];
  }
  // The picture's pixel ↔ the sensor's (blob_wire.h picture_flip)
  const flip = (picture, w, h, x, y) => [picture & 1 ? w - 1 - x : x, picture & 2 ? h - 1 + (w === 640 && h === 400 ? 0.5 : 0) - y : y];

  // ── The calibration board in one camera ──
  // A flat board's pose from its corners (obj: [X, Y, 0]) and where they are
  // (uv: undistorted, focal length 1). f: pixels, for the error
  function refineBoard(P, obj, uv, f) {
    const cost = (Q) => { let s = 0; obj.forEach((o, i) => { const p = apply(Q, o); s += p[2] > 1e-9 ? (p[0] / p[2] - uv[i][0]) ** 2 + (p[1] / p[2] - uv[i][1]) ** 2 : 1e6; }); return s; };
    let cur = P, c = cost(P), mu = 1e-3;
    for (let it = 0; it < 40; it++) {
      const H = Array.from({length: 6}, () => new Array(6).fill(0)), g = new Array(6).fill(0);
      obj.forEach((o, i) => {
        const r = mv(cur.R, o), p = add(r, cur.t), iz = 1 / p[2], e = [p[0] * iz - uv[i][0], p[1] * iz - uv[i][1]];
        for (let a = 0; a < 2; a++) {
          const d = a ? [0, iz, -p[1] * iz * iz] : [iz, 0, -p[0] * iz * iz], J = [...cross(r, d), ...d]; // turn on the left, then move
          for (let x = 0; x < 6; x++) { g[x] -= J[x] * e[a]; for (let y = 0; y < 6; y++) H[x][y] += J[x] * J[y]; }
        }
      });
      const s = solve(H.map((row, i) => row.map((v, j) => (i === j ? v * (1 + mu) + 1e-15 : v))), g);
      if (!s) { mu *= 10; continue; }
      const next = {R: mul(exp(s.slice(0, 3)), cur.R), t: add(cur.t, s.slice(3))}, c2 = cost(next);
      if (c2 < c) { const done = c - c2 < 1e-12 * c; cur = next; c = c2; mu /= 4; if (done) break; } else { mu *= 5; if (mu > 1e9) break; }
    }
    return {...cur, rms: f * Math.sqrt(c / obj.length)};
  }
  function boardPose(L, obj, px) {
    const uv = px.map(([u, v]) => undistort(L, u, v)), n = obj.length;
    if (n < 4) return null;
    // Homography, normalized (least squares, h33 = 1)
    const mean = (a, k) => a.reduce((s, p) => s + p[k], 0) / n;
    const ox = mean(obj, 0), oy = mean(obj, 1), ux = mean(uv, 0), uy = mean(uv, 1);
    const so = 1 / (Math.sqrt(mean(obj.map((p) => [(p[0] - ox) ** 2 + (p[1] - oy) ** 2]), 0)) || 1), su = 1 / (Math.sqrt(mean(uv.map((p) => [(p[0] - ux) ** 2 + (p[1] - uy) ** 2]), 0)) || 1);
    const A = Array.from({length: 8}, () => new Array(8).fill(0)), b = new Array(8).fill(0);
    obj.forEach((o, i) => {
      const X = (o[0] - ox) * so, Y = (o[1] - oy) * so, u = (uv[i][0] - ux) * su, v = (uv[i][1] - uy) * su;
      for (const [row, rhs] of [[[X, Y, 1, 0, 0, 0, -u * X, -u * Y], u], [[0, 0, 0, X, Y, 1, -v * X, -v * Y], v]])
        for (let x = 0; x < 8; x++) { b[x] += row[x] * rhs; for (let y = 0; y < 8; y++) A[x][y] += row[x] * row[y]; }
    });
    const h = solve(A, b);
    if (!h) return null;
    const N = [...h, 1], U = [1 / su, 0, ux, 0, 1 / su, uy, 0, 0, 1], O = [so, 0, -so * ox, 0, so, -so * oy, 0, 0, 1], H = mul(mul(U, N), O);
    let r1 = [H[0], H[3], H[6]], r2 = [H[1], H[4], H[7]], t = [H[2], H[5], H[8]], k = 2 / (norm(r1) + norm(r2));
    if (t[2] < 0) k = -k;
    r1 = unit(scale(r1, k)); t = scale(t, k); r2 = scale(r2, k);
    r2 = unit(sub(r2, scale(r1, dot(r1, r2))));
    const r3 = cross(r1, r2), P = {R: [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]], t};
    // A flat board fits almost as well tilted the other way: both tried
    const mid = [ox, oy, 0], c = apply(P, mid), flipR = mul(mul(exp(scale(unit(c), Math.PI)), exp(scale(r3, Math.PI))), P.R);
    const one = refineBoard(P, obj, uv, L.fx), two = refineBoard({R: flipR, t: sub(c, mv(flipR, mid))}, obj, uv, L.fx);
    const best = two.rms < one.rms ? two : one, other = best === one ? two : one;
    return {...best, other};
  }

  // ── Placing the second camera ──
  // views: [{obj1, px1, obj2, px2}], the board still in both. The second
  // camera and every board pose refined together. null if nothing fits.
  function placeFrom(L1, L2, views, start) {
    const V = views.map((v) => ({o: [v.obj1, v.obj2], uv: [v.px1.map((p) => undistort(L1, ...p)), v.px2.map((p) => undistort(L2, ...p))]}));
    const L = [L1, L2], n = V.length, N = 6 + 6 * n;
    const cost = (T, B) => {
      let s = 0; const Ti = inverse(T);
      V.forEach((v, k) => v.o.forEach((obj, c) => obj.forEach((o, i) => {
        let p = apply(B[k], o); if (c) p = apply(Ti, p);
        s += p[2] > 1e-9 ? (L[c].fx * (p[0] / p[2] - v.uv[c][i][0])) ** 2 + (L[c].fy * (p[1] / p[2] - v.uv[c][i][1])) ** 2 : 1e8;
      })));
      return s;
    };
    let {T, B} = start, e = cost(T, B), mu = 1e-3;
    for (let it = 0; it < 60; it++) {
      const H = Array.from({length: N}, () => new Float64Array(N)), g = new Float64Array(N), Rt = tr(T.R);
      V.forEach((v, k) => v.o.forEach((obj, c) => obj.forEach((o, i) => {
        const r = mv(B[k].R, o), w = add(r, B[k].t), p = c ? mv(Rt, sub(w, T.t)) : w, iz = 1 / p[2];
        for (let a = 0; a < 2; a++) {
          const f = a ? L[c].fy : L[c].fx, res = f * (p[a] * iz - v.uv[c][i][a]);
          let d = a ? [0, f * iz, -f * p[1] * iz * iz] : [f * iz, 0, -f * p[0] * iz * iz];
          if (c) d = mv(T.R, d); // the change of the point in camera 1's frame
          const J = [...cross(r, d), ...d], at = 6 + 6 * k, cols = [0, 1, 2, 3, 4, 5].map((q) => at + q), vals = J.slice();
          if (c) { const m = cross(sub(w, T.t), d); for (let q = 0; q < 3; q++) { cols.push(q, 3 + q); vals.push(-m[q], -d[q]); } } // the camera turned and moved
          for (let x = 0; x < cols.length; x++) { g[cols[x]] -= vals[x] * res; for (let y = 0; y < cols.length; y++) H[cols[x]][cols[y]] += vals[x] * vals[y]; }
        }
      })));
      let better = false;
      for (let tries = 0; tries < 12 && !better; tries++) {
        const s = solve(H.map((row, i) => { const q = Array.from(row); q[i] = q[i] * (1 + mu) + 1e-12; return q; }), Array.from(g));
        if (!s) { mu *= 10; continue; }
        const T2 = {R: mul(exp(s.slice(0, 3)), T.R), t: add(T.t, s.slice(3, 6))};
        const B2 = B.map((b, k) => ({R: mul(exp(s.slice(6 + 6 * k, 9 + 6 * k)), b.R), t: add(b.t, s.slice(9 + 6 * k, 12 + 6 * k))})), e2 = cost(T2, B2);
        if (e2 < e) { better = e - e2 > 1e-10 * e; T = T2; B = B2; e = e2; mu = Math.max(1e-9, mu / 4); break; }
        mu *= 5;
      }
      if (!better) break;
    }
    const pts = V.reduce((s, v) => s + v.o[0].length + v.o[1].length, 0);
    return {T, B, rms: Math.sqrt(e / pts)};
  }
  function solveRig(L1, L2, views) {
    const poses = views.map((v) => [boardPose(L1, v.obj1, v.px1), boardPose(L2, v.obj2, v.px2)]);
    // Each view's own answer, also with its board tilted the other way; the
    // one the others agree with most
    const all = [];
    poses.forEach(([a, b]) => { if (a && b) for (const p of [a, a.other]) for (const q of [b, b.other]) if (p.rms < 3 * a.rms + 1 && q.rms < 3 * b.rms + 1) all.push(compose(p, inverse(q))); });
    if (!all.length) return null;
    const size = Math.max(...poses.map(([a]) => (a ? norm(a.t) : 0)));
    const far = (x, y) => Math.min(1, angle(mul(x.R, tr(y.R))) / 0.2 + norm(sub(x.t, y.t)) / (0.2 * size));
    let T = all[0], least = Infinity;
    for (const x of all) { let s = 0; for (const y of all) s += far(x, y); if (s < least) { least = s; T = x; } }
    const keep = views.map((_, k) => k).filter((k) => poses[k][0] && poses[k][1]);
    const board = (k) => { // of both cameras' poses, the one nearest to what the other says
      let best = null, d = Infinity;
      for (const p of [poses[k][0], poses[k][0].other]) for (const q of [poses[k][1], poses[k][1].other]) { const m = far(p, compose(T, q)); if (m < d) { d = m; best = p; } }
      return {R: best.R, t: best.t};
    };
    return placeFrom(L1, L2, keep.map((k) => views[k]), {T, B: keep.map(board)});
  }
  // With every fourth view left out and then predicted: an error the fit
  // hasn't seen. {T, rms, check} (pixels), baseline in the board's units
  function placeCameras(L1, L2, views) {
    const full = solveRig(L1, L2, views);
    if (!full) return null;
    let check = null;
    if (views.length >= 8) {
      const part = solveRig(L1, L2, views.filter((_, i) => i % 4 !== 3));
      let s = 0, n = 0;
      if (part) for (const v of views.filter((_, i) => i % 4 === 3)) {
        const a = boardPose(L1, v.obj1, v.px1);
        if (!a) continue;
        const fixed = fixedPlace(L1, L2, v, part.T, a); // the board's pose fitted, the placement not
        s += fixed.sum; n += fixed.n;
      }
      if (n) check = Math.sqrt(s / n);
    }
    return {T: full.T, rms: full.rms, check, views: views.length, baseline: norm(full.T.t), turn: angle(full.T.R)};
  }
  // The placement kept as it is, only the board's pose fitted to both views
  function fixedPlace(L1, L2, v, T, a) {
    const Ti = inverse(T), uv1 = v.px1.map((p) => undistort(L1, ...p)), uv2 = v.px2.map((p) => undistort(L2, ...p));
    const res = (P) => {
      const r = [];
      v.obj1.forEach((o, i) => { const p = apply(P, o); r.push(L1.fx * (p[0] / p[2] - uv1[i][0]), L1.fy * (p[1] / p[2] - uv1[i][1])); });
      v.obj2.forEach((o, i) => { const p = apply(Ti, apply(P, o)); r.push(L2.fx * (p[0] / p[2] - uv2[i][0]), L2.fy * (p[1] / p[2] - uv2[i][1])); });
      return r;
    };
    let best = null;
    for (const start of [a, a.other]) {
      let P = {R: start.R, t: start.t}, r = res(P), c = r.reduce((s, x) => s + x * x, 0), mu = 1e-3;
      for (let it = 0; it < 30; it++) {
        const J = [];
        for (let q = 0; q < 6; q++) { const w = [0, 0, 0], m = [0, 0, 0], h = q < 3 ? 1e-6 : 1e-5 * norm(P.t); (q < 3 ? w : m)[q % 3] = h; J.push(res({R: mul(exp(w), P.R), t: add(P.t, m)}).map((x, i) => (x - r[i]) / h)); }
        const H = J.map((x, i) => J.map((y, j) => { let s = 0; for (let k = 0; k < x.length; k++) s += x[k] * y[k]; return i === j ? s * (1 + mu) : s; })), g = J.map((x) => { let s = 0; for (let k = 0; k < x.length; k++) s -= x[k] * r[k]; return s; });
        const d = solve(H, g);
        if (!d) break;
        const P2 = {R: mul(exp(d.slice(0, 3)), P.R), t: add(P.t, d.slice(3))}, r2 = res(P2), c2 = r2.reduce((s, x) => s + x * x, 0);
        if (c2 < c) { const done = c - c2 < 1e-9 * c; P = P2; r = r2; c = c2; mu /= 4; if (done) break; } else { mu *= 6; if (mu > 1e8) break; }
      }
      if (!best || c < best.sum) best = {sum: c, n: v.obj1.length + v.obj2.length};
    }
    return best;
  }
  const grade = (r) => { const e = r.check ?? r.rms; return e < 0.5 ? {word: 'good', cls: 'ok'} : e < 1 ? {word: 'usable', cls: 'warn'} : {word: 'poor', cls: 'warn'}; };

  // ── Points in both views ──
  // a, b: undistorted points of cameras 1 and 2. The point between the two
  // rays, how far apart they pass, and how far off each other's epipolar
  // line they are (focal length 1)
  function triangulate(T, a, b) {
    const u = unit([a[0], a[1], 1]), v = unit(mv(T.R, [b[0], b[1], 1])), w = T.t, uv = dot(u, v), den = 1 - uv * uv;
    if (den < 1e-9) return null; // parallel: infinitely far
    const s = (dot(u, w) - uv * dot(v, w)) / den, q = (uv * dot(u, w) - dot(v, w)) / den;
    if (s <= 0 || q <= 0) return null;
    const p = scale(u, s), o = add(w, scale(v, q));
    return {p: scale(add(p, o), 0.5), gap: norm(sub(p, o)), off: epipolar(T, a, b)};
  }
  function epipolar(T, a, b) {
    // p1 · (t × R p2) = 0 for the two rays
    const l1 = cross(T.t, mv(T.R, [b[0], b[1], 1])), l2 = mv(tr(T.R), cross([a[0], a[1], 1], T.t)), e = dot([a[0], a[1], 1], l1);
    return Math.max(Math.abs(e) / (Math.hypot(l1[0], l1[1]) || 1e-12), Math.abs(e) / (Math.hypot(l2[0], l2[1]) || 1e-12));
  }
  // Which blob of one is which of the other: the closest to each other's
  // epipolar lines first, within `gate`; a blob with two about equally good
  // partners is left out (one camera more would tell)
  function match(T, A, B, gate, clear = 2) {
    const pairs = [];
    A.forEach((a, i) => B.forEach((b, j) => { const r = triangulate(T, a, b); if (r && r.off <= gate) pairs.push({i, j, ...r}); }));
    const unsure = (key) => { const by = new Map(); for (const p of pairs) { if (!by.has(p[key])) by.set(p[key], []); by.get(p[key]).push(p.off); } return by; };
    const bi = unsure('i'), bj = unsure('j');
    const alone = (list) => { const s = list.slice().sort((x, y) => x - y); return s.length < 2 || s[1] > clear * s[0] + gate * 0.1; };
    pairs.sort((x, y) => x.off - y.off);
    const ti = new Set(), tj = new Set(), out = [];
    for (const p of pairs) {
      if (ti.has(p.i) || tj.has(p.j)) continue;
      if (!alone(bi.get(p.i)) || !alone(bj.get(p.j))) continue;
      ti.add(p.i); tj.add(p.j); out.push(p);
    }
    return out;
  }
  // The depth of one pixel of error at a point: what stereo can tell there
  function depthPerPixel(T, L1, L2, p) {
    const n1 = [p[0] / p[2], p[1] / p[2]], q = apply(inverse(T), p), n2 = [q[0] / q[2], q[1] / q[2]], o = [n2[0] + 1 / L2.fx, n2[1]];
    const o2 = [n2[0], n2[1] + 1 / L2.fy], z = (x) => { const r = triangulate(T, n1, x); return r ? Math.abs(r.p[2] - p[2]) : Infinity; };
    return Math.max(z(o), z(o2));
  }

  // ── Time ──
  // A board's clock against this computer's: samples {sent, got (ms here),
  // t_us (there)}; the quickest round trips say it best
  const clockSampleValid = (s) => !!s && Number.isFinite(s.sent) && Number.isFinite(s.got) && Number.isFinite(s.t_us) && s.t_us >= 0 && s.got >= s.sent;
  function clock(samples, now) {
    samples = samples.filter((s) => clockSampleValid(s) && (now == null || s.got <= now && now - s.got <= 10000));
    if (!samples.length) return null;
    const s = samples.map((x) => ({rtt: x.got - x.sent, at: (x.sent + x.got) / 2 - x.t_us / 1000})).sort((x, y) => x.rtt - y.rtt).slice(0, Math.max(1, Math.ceil(samples.length / 4)));
    return {offset: s.reduce((q, x) => q + x.at, 0) / s.length, err: s[0].rtt / 2};
  }
  // This is a network clock estimate, never evidence of a shared exposure edge.
  function clockQuality(clocks, now, maxAge = 10000) {
    const fresh = clocks.map((samples) => samples.filter((s) => clockSampleValid(s) && s.got <= now && now - s.got <= maxAge));
    const fit = fresh.map((samples) => clock(samples)), ready = fresh.length === 2 && fresh.every((s, i) => s.length >= 3 && fit[i]);
    return {ready: !!ready, err: ready ? fit[0].err + fit[1].err : null,
      age: fresh.length === 2 && fresh.every((s) => s.length) ? Math.max(...fresh.map((s) => now - s[s.length - 1].got)) : null};
  }
  // The last second of a camera's followed blobs: where each was at a time
  // between two frames
  class History {
    constructor(keep = 1000) { this.keep = keep; this.f = []; }
    push(t, blobs) { // blobs: [{id, x, y}]
      if (this.f.length && t <= this.f[this.f.length - 1].t) { if (t < this.f[this.f.length - 1].t - 500) this.f = []; else return; } // the clock went back: restarted
      this.f.push({t, blobs});
      while (this.f[0].t < t - this.keep) this.f.shift();
    }
    get last() { return this.f.length ? this.f[this.f.length - 1].t : -Infinity; }
    at(t, most = 60) { // most: the longest gap to bridge (ms)
      let k = this.f.length - 1;
      while (k >= 0 && this.f[k].t > t) k--;
      if (k < 0) return null;
      const a = this.f[k], b = this.f[k + 1];
      if (a.t === t) return a.blobs;
      if (!b || b.t - a.t > most) return null;
      const w = (t - a.t) / (b.t - a.t);
      return a.blobs.flatMap((p) => { const q = b.blobs.find((x) => x.id === p.id); return q ? [{id: p.id, x: p.x + w * (q.x - p.x), y: p.y + w * (q.y - p.y)}] : []; });
    }
  }

  // ── The two boards' own poses of the object ──
  // Each camera is sure across its view and unsure in depth; together they
  // are sure in both. Poses {R, t} in camera 1's frame, from: the camera's
  // place; px: the fit's pixel error; f
  function fuse(list) {
    const H = Array.from({length: 3}, () => [0, 0, 0]), b = [0, 0, 0];
    for (const {t, from, px, f, leds} of list) {
      const ray = sub(t, from), z = norm(ray), u = scale(ray, 1 / z), s = Math.max(0.1, px) * z / f / Math.sqrt(Math.max(1, leds)), d = 12 * s; // depth: ~12× as uncertain for a small object
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const w = (i === j ? 1 / (s * s) : 0) + u[i] * u[j] * (1 / (d * d) - 1 / (s * s)); H[i][j] += w; b[i] += w * t[j]; }
    }
    const t = solve(H, b);
    if (!t) return null;
    const R = list.length > 1 ? mul(exp(scale(log(mul(list[1].R, tr(list[0].R))), 0.5)), list[0].R) : list[0].R;
    return {t, R, apart: list.length > 1 ? norm(sub(list[0].t, list[1].t)) : 0, turned: list.length > 1 ? angle(mul(list[0].R, tr(list[1].R))) : 0};
  }
  return {mul, tr, mv, add, sub, scale, norm, unit, exp, log, angle, compose, inverse, apply, quat, solve, distort, undistort, flip, boardPose, placeCameras, grade, triangulate, epipolar, match, depthPerPixel, clock, clockQuality, History, fuse};
})();

// An MJPEG stream read by hand (another board's: an <img> can't send the
// password): feed() takes bytes as they come, frames come out whole
class MjpegParser {
  constructor(onFrame) { this.onFrame = onFrame; this.buf = new Uint8Array(0); }
  feed(chunk) {
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf); b.set(chunk, this.buf.length);
    this.buf = b;
    for (;;) {
      const end = this.find([13, 10, 13, 10], 0);
      if (end < 0) { if (this.buf.length > 4096) this.buf = new Uint8Array(0); return; } // no headers there: lost
      const head = String.fromCharCode(...this.buf.subarray(0, Math.min(end, 2048))), m = /content-length:\s*(\d+)/i.exec(head);
      if (!m) { this.buf = this.buf.slice(end + 4); continue; }
      const n = +m[1], from = end + 4;
      if (n > 4e6) { this.buf = new Uint8Array(0); return; }
      if (this.buf.length < from + n) return;
      this.onFrame(this.buf.slice(from, from + n));
      this.buf = this.buf.slice(from + n);
    }
  }
  find(what, i) {
    for (; i + what.length <= this.buf.length; i++) if (what.every((x, k) => this.buf[i + k] === x)) return i;
    return -1;
  }
}
