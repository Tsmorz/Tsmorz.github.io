// Shared robot geometry. Row-major rotations and metre translations; no detection or camera capture.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.RoboMath=factory();})(globalThis,function(){
'use strict';
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mul3(A, B) {
    const C = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j];
    return C;
  }
  function tr3(A) { return [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]]; }
  function mulv(A, v) {
    return [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
  }
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);

  // Rodrigues: a rotation vector (axis times angle) to a rotation matrix.
  function rodrigues(r) {
    const th = norm(r);
    if (th < 1e-12) return I3.slice();
    const k = [r[0] / th, r[1] / th, r[2] / th], c = Math.cos(th), s = Math.sin(th), v = 1 - c;
    return [
      c + k[0] * k[0] * v, k[0] * k[1] * v - k[2] * s, k[0] * k[2] * v + k[1] * s,
      k[1] * k[0] * v + k[2] * s, c + k[1] * k[1] * v, k[1] * k[2] * v - k[0] * s,
      k[2] * k[0] * v - k[1] * s, k[2] * k[1] * v + k[0] * s, c + k[2] * k[2] * v,
    ];
  }
  // The angle of a rotation matrix, in radians.
  function angleOf(R) { return Math.acos(Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2))); }

  // A rotation matrix as a unit quaternion [w, x, y, z] with w ≥ 0 (q and −q are the same turn). Shepperd's
  // method: start from the largest of w, x, y, z so nothing divides by a small number.
  function quatOf(R) {
    const tr = R[0] + R[4] + R[8], c = [tr, R[0], R[4], R[8]], k = c.indexOf(Math.max(...c));
    let q;
    if (k === 0) { const s = 2 * Math.sqrt(1 + tr); q = [s / 4, (R[7] - R[5]) / s, (R[2] - R[6]) / s, (R[3] - R[1]) / s]; }
    else if (k === 1) { const s = 2 * Math.sqrt(1 + R[0] - R[4] - R[8]); q = [(R[7] - R[5]) / s, s / 4, (R[1] + R[3]) / s, (R[2] + R[6]) / s]; }
    else if (k === 2) { const s = 2 * Math.sqrt(1 - R[0] + R[4] - R[8]); q = [(R[2] - R[6]) / s, (R[1] + R[3]) / s, s / 4, (R[5] + R[7]) / s]; }
    else { const s = 2 * Math.sqrt(1 - R[0] - R[4] + R[8]); q = [(R[3] - R[1]) / s, (R[2] + R[6]) / s, (R[5] + R[7]) / s, s / 4]; }
    const n = Math.hypot(...q) * (q[0] < 0 ? -1 : 1);
    return q.map((x) => x / n);
  }
  // The sign of q that is nearest `prev`, so a plotted quaternion doesn't jump between q and −q.
  function quatNear(q, prev) { return prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0 ? q.map((x) => -x) : q; }
  // Tare: the orientation measured from R0, in R0's own axes (R0ᵀR), so a pose that is still at R0 reads as the
  // identity. Position is left alone. R0 null means no tare.
  function tared(p, R0) { return R0 ? { R: mul3(tr3(R0), p.R), t: p.t } : p; }

  function compose(a, b) { return { R: mul3(a.R, b.R), t: add(mulv(a.R, b.t), a.t) }; }
  function inverse(p) { const Rt = tr3(p.R); return { R: Rt, t: mulv(Rt, p.t).map((x) => -x) }; }
  // Pose of `p` seen from `ref` (both given in the camera frame).
  function relative(ref, p) { return compose(inverse(ref), p); }

  function orbit(o) {
    const cy = Math.cos(o.yaw), sy = Math.sin(o.yaw), cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
    // where the eye sits, relative to the target
    const back = [sy * cp, -cy * cp, sp]; // looking along -back
    const eye = add(o.target, back.map((x) => x * o.dist));
    const fwd = back.map((x) => -x), right = [cy, sy, 0], up = [-sy * sp, cy * sp, cp];
    const f = o.h / 2 / Math.tan((o.fov * Math.PI) / 360);
    return {
      eye, right, up, fwd,
      project(P) {
        const d = sub(P, eye), z = d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2];
        if (z < 1e-3) return null;
        const x = d[0] * right[0] + d[1] * right[1] + d[2] * right[2], y = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
        return [o.w / 2 + (f * x) / z, o.h / 2 - (f * y) / z, z];
      },
    };
  }
  const scale=(a,s)=>a.map(v=>v*s);
  function so3Log(R) {
    const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)), th = Math.acos(c);
    if (th < 1e-7) return [(R[7] - R[5]) / 2, (R[2] - R[6]) / 2, (R[3] - R[1]) / 2];
    if (Math.PI - th < 1e-4) {
      // R ≈ 2aaᵀ − I: take the largest diagonal entry for the axis
      const d = [R[0], R[4], R[8]], i = d.indexOf(Math.max(...d)), a = [0, 0, 0];
      a[i] = Math.sqrt(Math.max(0, (d[i] + 1) / 2));
      for (let j = 0; j < 3; j++) if (j !== i) a[j] = (R[3 * i + j] + R[3 * j + i]) / (4 * a[i]);
      const n = norm(a), s = (R[7] - R[5]) * a[0] + (R[2] - R[6]) * a[1] + (R[3] - R[1]) * a[2] < 0 ? -1 : 1;
      return scale(a, (s * th) / n);
    }
    const k = th / (2 * Math.sin(th));
    return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k];
  }
  function rotOfQuat(q) {
    const n = Math.hypot(...q), [w, x, y, z] = q.map((v) => v / n);
    return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  }
  return {mul3,tr3,mulv,add,sub,norm,rodrigues,angleOf,quatOf,quatNear,tared,compose,inverse,relative,orbit,so3Log,rotOfQuat};
});
