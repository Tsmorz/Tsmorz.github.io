// Timestamped IR position/IMU rotation pairing. Rotations are controller -> common camera.
// No DOM, device access or acceleration/translation integration.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tracker-core.js'), require('./ir-led-core.js'));
  else root.IRPoseCore = factory(root.TagCore, root.IRLedCore);
})(typeof self !== 'undefined' ? self : this, function (C, Led) {
  'use strict';
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const finite = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const quaternion = (q) => finite(q, 4) && Math.abs(Math.hypot(...q) - 1) < 1e-5;
  function rotation(R) {
    if (!finite(R, 9)) return false;
    const orthogonal = C.mul3(R, C.tr3(R));
    const determinant = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
    return Math.abs(determinant - 1) < 1e-4 && orthogonal.every((v, i) => Math.abs(v - I[i]) < 1e-4);
  }
  // CaptureOrientation.Control's calibrated sensor-axis mapping, expressed back in
  // the common camera frame instead of the plot's x-right/y-away/z-up frame.
  function captureRotation(sample, neutral) {
    if (!sample?.ready || !neutral || sample.epoch !== neutral.epoch || !quaternion(sample.q) || !quaternion(neutral.q) || !rotation(neutral.R) || !rotation(neutral.basis)) return null;
    const delta = C.mul3(C.tr3(C.rotOfQuat(neutral.q)), C.rotOfQuat(sample.q));
    const plotted = C.mul3(C.mul3(C.mul3(neutral.basis, delta), C.tr3(neutral.basis)), neutral.R);
    return C.mul3(C.tr3(C.CAM_TO_VIEW), plotted);
  }
  function observationKey(sample) {
    return sample ? sample.source + ':' + sample.epoch + ':' + (sample.sampleTimes || [sample.orientationTime]).join(',') : null;
  }
  function validRate(rate) {
    return !!rate && finite(rate.w, 3) && Number.isFinite(rate.sigma) && rate.sigma > 0 && Number.isFinite(rate.time) && typeof rate.source === 'string' && !!rate.source && (rate.sampleTimes === undefined || Array.isArray(rate.sampleTimes) && rate.sampleTimes.length > 0 && rate.sampleTimes.every(Number.isFinite));
  }
  function copyRate(rate) {
    if (!validRate(rate)) return null;
    const copy = { ...rate, w: rate.w.slice(), sampleTimes: (rate.sampleTimes || [rate.time]).slice() };
    if (finite(rate.bodyW, 3)) copy.bodyW = rate.bodyW.slice(); else delete copy.bodyW;
    return copy;
  }
  function angularRate(sample, time, maxPair = .035) {
    const rate = copyRate(sample?.rate);
    return rate && Number.isFinite(time) && Math.abs(rate.time - time) <= maxPair + 1e-9 ? rate : null;
  }
  function rateObservationKey(sample, rate) {
    return sample && rate ? sample.source + ':' + sample.epoch + ':' + rate.source + ':' + (rate.sampleTimes || [rate.time]).join(',') : null;
  }
  function pairedRate(before, after, time, options) {
    const a = before && Math.abs(before.rate?.time - before.time) <= options.maxPair ? copyRate(before.rate) : null;
    const b = after && Math.abs(after.rate?.time - after.time) <= options.maxPair ? copyRate(after.rate) : null;
    if (a && b && a.source === b.source && before !== after && after.time - before.time <= options.maxGap && time >= before.time && time <= after.time) {
      const fraction = (time - before.time) / (after.time - before.time);
      const rate = { ...a, w: a.w.map((v, i) => v + fraction * (b.w[i] - v)), time: a.time + fraction * (b.time - a.time), sigma: Math.max(a.sigma, b.sigma), sampleTimes: [...new Set(a.sampleTimes.concat(b.sampleTimes))] };
      if (a.bodyW && b.bodyW) rate.bodyW = a.bodyW.map((v, i) => v + fraction * (b.bodyW[i] - v)); else delete rate.bodyW;
      // Shared endpoints and VQF bias estimates correlate gyro samples; an
      // interpolation must not claim a smaller variance than either endpoint.
      if (Math.abs(rate.time - time) <= options.maxPair + 1e-9) return rate;
    }
    const candidates = [a, b].filter(rate => rate && Math.abs(rate.time - time) <= options.maxPair + 1e-9).sort((x, y) => Math.abs(x.time - time) - Math.abs(y.time - time));
    return candidates[0] || null;
  }
  // Quaternion differences are an angular-rate observation, not an absolute
  // heading reference. Reusing an interpolation bracket is not new IMU data.
  function increment(previous, sample) {
    if (!previous || !sample || previous.source !== sample.source || previous.epoch !== sample.epoch || observationKey(previous) === observationKey(sample) || !rotation(previous.R) || !rotation(sample.R)) return null;
    const dt = sample.orientationTime - previous.orientationTime;
    if (!(dt >= .002 && dt <= .15)) return null;
    const w = C.so3Log(C.mul3(sample.R, C.tr3(previous.R))).map(v => v / dt);
    // This is an assumed differencing-noise model, not a calibrated sensor
    // covariance. Receipt-clock delivery has additional timing uncertainty.
    const timing = sample.sync === 'receipt-clock' ? 2 : 1;
    return { time: sample.orientationTime, w, sigma: Math.max(.035, Math.SQRT2 * .003 / dt) * timing, dt };
  }
  // Independently register CURRENT triangulated LEDs to a frozen asymmetric
  // layout. Neither the IMU's rotation nor the pixel fit's fixed rotation is a
  // rotation measurement. The model's existing alignment defines controller axes.
  function markerOrientation(input) {
    const o = input || {}, unavailable = reason => ({ observed: false, reason });
    if (o.shape !== 'rigid') return unavailable('sphere-unobservable');
    const model = o.model, sample = o.orientation, layout = o.layout?.localPoints || o.layout?.points;
    if (!model?.rigid || !Array.isArray(layout) || layout.length < 4) return unavailable('layout-unavailable');
    if (!sample || !model.orientationAligned || model.orientationKey !== sample.source + ':' + sample.epoch || !rotation(model.orientationOffset)) return unavailable('alignment-unavailable');
    const fit = o.fit, cloud = fit?.ledPoints;
    if (!Array.isArray(cloud) || cloud.length < 4 || !cloud.every(p => finite(p, 3)) || fit.views < 2) return unavailable('insufficient-rays');
    const views = o.sightings || [], measured = new Map();
    for (const edge of fit.correspondences || []) {
      const a = views[edge.a?.view], b = views[edge.b?.view];
      if (!a || !b || a.key === b.key || Math.abs(a.time - o.time) > .05 || Math.abs(b.time - o.time) > .05 || !Number.isInteger(edge.pointIndex)) continue;
      measured.set(edge.pointIndex, cloud[edge.pointIndex]);
    }
    const indices = [...measured.keys()], points = indices.map(index => cloud[index]);
    if (points.length < 4 || points.some(p => !finite(p, 3))) return unavailable('insufficient-rays');
    const span = o.extent || .04, tolerance = Math.max(.001, Math.min(.004, span * .08));
    const registered = Led?.registerRigid(layout, points, { prior: { R: model.pose.R, t: fit.t }, centerGate: span * 2, tolerance });
    if (!registered || registered.ambiguous || registered.matches.length < 4) return unavailable('geometry-ambiguous');
    const pairs = registered.matches, mean = values => [0, 1, 2].map(j => values.reduce((sum, p) => sum + p[j], 0) / values.length);
    const localMean = mean(pairs.map(pair => layout[pair.led])), worldMean = mean(pairs.map(pair => points[pair.point]));
    let R = registered.pose.R.slice(), H;
    // Refine all supported pairs, including rotation; the registration helper
    // deliberately only refines translation after its unique triangle match.
    for (let it = 0; it < 5; it++) {
      H = [0, 1, 2].map(() => [0, 0, 0]); const g = [0, 0, 0];
      for (const pair of pairs) {
        const a = C.mulv(R, C.sub(layout[pair.led], localMean)), residual = C.sub(a, C.sub(points[pair.point], worldMean)), length2 = a.reduce((sum, v) => sum + v * v, 0);
        const cross = [a[1] * residual[2] - a[2] * residual[1], a[2] * residual[0] - a[0] * residual[2], a[0] * residual[1] - a[1] * residual[0]];
        for (let i = 0; i < 3; i++) { g[i] += cross[i]; for (let j = 0; j < 3; j++) H[i][j] += (i === j ? length2 : 0) - a[i] * a[j]; }
      }
      const delta = C.solveSym(H, g.map(v => -v));
      if (!delta) return unavailable('geometry-degenerate');
      R = C.mul3(C.rodrigues(delta), R);
      if (C.norm(delta) < 1e-8) break;
    }
    const inverse = C.minv(H);
    if (!inverse) return unavailable('geometry-degenerate');
    const condition = Math.max(...H.map(row => row.reduce((sum, v) => sum + Math.abs(v), 0))) * Math.max(...inverse.map(row => row.reduce((sum, v) => sum + Math.abs(v), 0)));
    if (!Number.isFinite(condition) || condition > 1000) return unavailable('geometry-degenerate');
    const t = C.sub(worldMean, C.mulv(R, localMean)), residuals = pairs.map(pair => C.norm(C.sub(C.add(C.mulv(R, layout[pair.led]), t), points[pair.point]))), rms = Math.sqrt(residuals.reduce((sum, v) => sum + v * v, 0) / residuals.length);
    if (rms > tolerance || residuals.some(v => v > tolerance * 2)) return unavailable('fit-rejected');
    const pointSigma = Math.max(.001, fit.sigma || rms), floor = (2 * Math.PI / 180) ** 2;
    // The same rays measure position and rotation. With unknown cross covariance,
    // twice each marginal block bounds their joint covariance conservatively;
    // the caller also doubles its position measurement covariance.
    const cov = inverse.map((row, i) => row.map((v, j) => 2 * (v * pointSigma * pointSigma + (i === j ? floor : 0))));
    return { observed: true, reason: 'observed', R: C.mul3(R, C.tr3(model.orientationOffset)), modelR: R, t, cov, rms, count: pairs.length, pointIndices: pairs.map(pair => indices[pair.point]) };
  }
  class Buffer {
    constructor(options) { this.options = Object.assign({ maxAge: 0.1, maxPair: 0.035, maxGap: 0.07, span: 1.5, capacity: 512 }, options); this.clear(); }
    clear() { this.samples = []; this.epoch = null; this.source = null; this.validFrom = Infinity; }
    push(sample) {
      if (!sample?.ready || !sample.centered || !rotation(sample.R) || !Number.isFinite(sample.time) || !Number.isFinite(sample.receivedAt) || typeof sample.source !== 'string' || !sample.source || !['number', 'string'].includes(typeof sample.epoch)) { this.clear(); return false; }
      if (this.epoch !== sample.epoch || this.source !== sample.source) { this.clear(); this.epoch = sample.epoch; this.source = sample.source; this.validFrom = sample.time; }
      const last = this.samples[this.samples.length - 1];
      if (last && sample.time <= last.time) return false;
      this.samples.push({ ...sample, R: sample.R.slice(), rate: copyRate(sample.rate), simulated: !!sample.simulated });
      while (this.samples.length > this.options.capacity || this.samples.length > 1 && sample.time - this.samples[0].time > this.options.span) this.samples.shift();
      return true;
    }
    at(time, now, expected) {
      const a = this.samples, last = a[a.length - 1], o = this.options;
      if (!last || !Number.isFinite(time) || !Number.isFinite(now) || time < this.validFrom || now < last.receivedAt || now - last.receivedAt >= o.maxAge || time > now + 0.005 || expected && (expected.epoch !== this.epoch || expected.source !== this.source)) return null;
      let before = null, after = null;
      for (const sample of a) { if (sample.time <= time) before = sample; if (sample.time >= time) { after = sample; break; } }
      let R, orientationTime, sampleTimes;
      if (before && after && after.time - before.time <= o.maxGap && time - before.time <= o.maxPair && after.time - time <= o.maxPair) {
        const fraction = after.time === before.time ? 0 : (time - before.time) / (after.time - before.time);
        R = C.mul3(C.rodrigues(C.so3Log(C.mul3(after.R, C.tr3(before.R))).map((v) => v * fraction)), before.R);
        orientationTime = time; sampleTimes = before === after ? [before.time] : [before.time, after.time];
      } else {
        const nearest = !before ? after : !after ? before : time - before.time <= after.time - time ? before : after;
        if (!nearest || Math.abs(nearest.time - time) > o.maxPair) return null;
        R = nearest.R.slice(); orientationTime = nearest.time; sampleTimes = [nearest.time];
      }
      const rate = pairedRate(before, after, time, o);
      return { R, q: C.quatOf(R), orientationTime, source: last.source, epoch: last.epoch, simulated: last.simulated, sampleTimes, sync: last.sync || 'receipt-clock', interpolated: sampleTimes.length === 2, ...(rate ? { rate } : {}) };
    }
  }
  return { Buffer, captureRotation, rotation, observationKey, angularRate, rateObservationKey, increment, markerOrientation };
});
