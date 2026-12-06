import {document, window} from './central-context.js';
// The IMU calibration the Calibrate dialog runs (calibrate-view.js shows it; the board keeps the
// result, imu_format.h): the accelerometer's offset, gain and cross-axis terms from still positions,
// any number of them held any way up, and the gyro's gains and cross-axis terms from runs of ten
// whole turns on a table, resting any way. Pure, so tests/dashboard/imu-calibration.test.mjs runs it
// in Node on simulated sensors. The camera's page does the same arithmetic (web/imu-cal.js in the
// camera repository; test/test_web/imu_parity.test.cjs runs both on the same samples): change them
// together.
//
// Each sensor is corrected by a symmetric matrix T, 1 + gain on its diagonal and the cross-axis terms
// (XY, XZ, YZ) off it: the accelerometer to T (a - offset), the gyro to T w. An axis that also senses
// a little of the others (~1% in these parts) is what the cross-axis terms undo. Only T's symmetric
// part can be measured from gravity's or a turn's size; the rest would turn the axes as a whole,
// which is the sensor's mounting, not its calibration.
//
// Samples are { seq, tUs, gyroDps: [x, y, z], accelG: [x, y, z], saturated }: every IMU sample,
// uncalibrated (raw counts times the board's scales), tUs the board's unwrapped microseconds.
import { IMU_CAL_LIMITS } from "./wire.js";

// The six faces, each a board axis that points up. The board frame (board-model.js): +z out of the
// side with the parts, +y toward the USB port, +x toward the RGB LED's side. `say` is what to do,
// `detail` how. The accelerometer no longer needs them; a gyro run about one axis (the chest tag's
// page) still waits for that axis to be up.
export const FACES = [
  { axis: 2, sign: 1, name: "+Z", say: "Lay it flat, parts up", detail: "On the table, the USB port and LEDs on top." },
  { axis: 2, sign: -1, name: "−Z", say: "Lay it flat, upside down", detail: "Parts facing the table. Resting on the USB port's shell tips it a little, which is fine." },
  { axis: 1, sign: 1, name: "+Y", say: "Stand it on its end, USB port up", detail: "Lean it against something so it stays put, then let go." },
  { axis: 1, sign: -1, name: "−Y", say: "Stand it on its end, USB port down", detail: "Lean it against something so it stays put, then let go." },
  { axis: 0, sign: 1, name: "+X", say: "Stand it on its long edge, RGB LED's side up", detail: "Lean it against something so it stays put, then let go." },
  { axis: 0, sign: -1, name: "−X", say: "Stand it on its long edge, red LED's side up", detail: "Lean it against something so it stays put, then let go." },
];
export const AXES = ["X", "Y", "Z"];

// Still enough: over HOLD_SECONDS, each axis's spread under these (the board at rest on a table
// reads ~0.05 °/s and ~0.6 mg; a hand holding it against something, a few times that). The gyro test's
// holds, which measure its bias, need it resting on the table, and then a second more, so the slow
// end of a stop is out of the window.
export const HOLD_SECONDS = 2;
const STILL = { gyroStdDps: 0.75, accelStdG: 0.005 };
const RESTING = { gyroStdDps: 0.25, accelStdG: 0.005 };
const SETTLE_SECONDS = 1;

export const TURNS = 10;
// A turn that comes out further than this from TURNS whole turns is taken for a miscount or a stop
// short of the start (0.3 turns in ten), not a gain: the gyros measured were ~1% out.
const TURN_GAIN_ACCEPT = 0.03;
// A run about one axis must turn this nearly about it (5.7°), so the other axes' own gain errors
// can't reach the result (under 0.05% at the 5% limit).
const TURN_AXIS_SHARE = 0.995;
// A pause in the samples longer than this can't be bridged.
const LONGEST_GAP_US = 100_000;

// ---- Still positions: the accelerometer --------------------------------------------------------

/** A still position counts once it's this far from every position taken (and rejected). */
export const POSITION_APART_DEG = 20;
const POSITIONS_MOST = 40;
// What one position's mean reading is taken to be off by. The sensor's own noise over a 2 s hold is
// ~0.03 mg; this is what the fit leaves out (nonlinearity, a hand's steadiness), and some to spare.
const POSITION_SIGMA_G = 0.002;
// Among this many positions (nine numbers, and some over), one this far from the fit of the rest is
// taken to have moved. Judged only where the rest can check it: a position whose leverage (how much
// of its own fit it makes) is past LEVERAGE_MOST is alone in its direction.
const OUTLIER_FROM = 12;
const OUTLIER_G = 0.015;
export const LEVERAGE_MOST = 0.8;
/** The pairs of axes the cross-axis terms couple, in order: XY, XZ, YZ. */
export const CROSS_PAIRS = [[0, 1], [0, 2], [1, 2]];
export const CROSS_NAMES = ["XY", "XZ", "YZ"];
/**
 * How sure each axis's offset, gain and cross-axis terms must be (one standard deviation). `ready`
 * ends the measurement; `usable` is enough to save it, for a board some sides of which can't be put
 * up: positions never tipped past sideways leave that axis near ±5 mg and ±0.7% however many there
 * are, still several times better than uncalibrated. A cross-axis term off by 0.2% moves a reading
 * between those axes by up to 2 mg, as much as an offset off by 2 mg.
 */
export const ACCEL_SURE = { ready: { offsetG: 0.002, gain: 0.002, cross: 0.002 }, usable: { offsetG: 0.005, gain: 0.01, cross: 0.01 } };
// The board would refuse more than its limits, so before any position the fit takes each offset,
// gain and cross-axis term to be within them: one standard deviation each. It only bounds what
// nothing measured yet.
const PRIOR = { offsetG: IMU_CAL_LIMITS.accelOffsetG, gain: IMU_CAL_LIMITS.gain, cross: IMU_CAL_LIMITS.cross };

// ---- Runs of turns resting any way: the gyro ---------------------------------------------------

// One run's turns, corrected, against TURNS, are taken to be off by this: a stop a degree from the
// mark is 0.03%, the bias left over less, and some to spare.
const TURN_SIGMA = 0.0005;
/** A gyro gain or cross-axis term counts as measured once known this nearly (one standard deviation). */
export const GYRO_SURE = 0.0025;
// A run's turning must stay this near the vertical it rests on, and it must end resting as it began.
const TURN_TILT_DEG = 8;
const REST_CHANGE_DEG = 5;
// A run stays "place" until the board has been still this long: moving smoothly can look still for
// a sample or two.
const PLACED_US = 500_000;
// Turning faster than LIFT_MIN_DPS more than 30° off the vertical for LIFT_US (net) is the board
// being picked up (to rest it another way), not turned on the table: the run starts again. The gyro's
// axis, not gravity: turned fast far from its centre, the accelerometer tips by tens of degrees.
const LIFT_MIN_DPS = 20;
const LIFT_COS = Math.cos((30 * Math.PI) / 180);
const LIFT_US = 250_000;

const norm = (v) => Math.hypot(v[0], v[1], v[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const NO_CROSS = [0, 0, 0];
// The correction matrix: `scale` (1 + gain) on the diagonal, the cross-axis terms off it.
const correction = (scale, cross) => [
  [scale[0], cross[0], cross[1]],
  [cross[0], scale[1], cross[2]],
  [cross[1], cross[2], scale[2]],
];
const times = (m, v) => m.map((row) => dot(row, v));
// d(|T v|)/d(scale, cross) at T v = tv, over |T v|: how a reading's size moves with each.
const sizeRow = (tv, v, length) => [...[0, 1, 2].map((k) => (tv[k] * v[k]) / length), ...CROSS_PAIRS.map(([i, j]) => (tv[i] * v[j] + tv[j] * v[i]) / length)];
// Parameters that involve `axis` (null: all): offsets and gains of that axis, cross terms with it.
const involves = (axisOf, axis) => (i) => axis === null || axisOf(i).includes(axis);
const unit = (v) => {
  const length = norm(v) || 1;
  return v.map((x) => x / length);
};
/** The angle between two directions, degrees. */
export const degreesBetween = (a, b) => (Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180) / Math.PI;

/** The directions a next position or run is suggested from: the 6 faces, 12 edges and 8 corners. */
export const DIRECTIONS = (() => {
  const out = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) out.push(unit([x, y, z]));
  return out;
})();

/** The most a face may be tipped and still count, degrees (a gyro run about one axis). */
export const FACE_TOLERANCE_DEG = 25;
const FACE_COS = Math.cos((FACE_TOLERANCE_DEG * Math.PI) / 180);

/** How far an accelerometer reading says `face` is from pointing straight up: { offDeg }. */
export function tiltFrom(accelG, { axis, sign }) {
  const cos = Math.max(-1, Math.min(1, (sign * accelG[axis]) / (norm(accelG) || 1)));
  return { offDeg: (Math.acos(cos) * 180) / Math.PI };
}

/** The face whose axis points up for this accelerometer reading, or -1 between faces. */
export function faceOf(accelG) {
  const length = norm(accelG);
  if (!length) return -1;
  return FACES.findIndex(({ axis, sign }) => (sign * accelG[axis]) / length >= FACE_COS);
}

/** The last `seconds` of samples, with running sums: whether they were still, and their means. */
export class StillWindow {
  constructor(seconds = HOLD_SECONDS, { gyroStdDps, accelStdG } = STILL) {
    this.spanUs = seconds * 1e6;
    this.limits = { gyroStdDps, accelStdG };
    this.clear();
  }

  clear() {
    this.samples = [];
    this.stillSinceUs = null;
    this.sum = new Float64Array(6);
    this.sumSquares = new Float64Array(6);
  }

  add(sample) {
    this.stillSinceUs ??= sample.tUs;
    this.samples.push(sample);
    this.accumulate(sample, 1);
    while (this.samples.length > 1 && sample.tUs - this.samples[1].tUs >= this.spanUs) this.accumulate(this.samples.shift(), -1);
    if (!this.still) {
      this.clear();
      this.stillSinceUs = sample.tUs;
      this.samples.push(sample);
      this.accumulate(sample, 1);
    }
  }

  accumulate({ gyroDps, accelG }, sign) {
    [...gyroDps, ...accelG].forEach((value, i) => {
      this.sum[i] += sign * value;
      this.sumSquares[i] += sign * value * value;
    });
  }

  std(i) {
    const n = this.samples.length;
    return n < 2 ? 0 : Math.sqrt(Math.max(0, this.sumSquares[i] / n - (this.sum[i] / n) ** 2));
  }

  get still() {
    return [0, 1, 2].every((i) => this.std(i) <= this.limits.gyroStdDps) && [3, 4, 5].every((i) => this.std(i) <= this.limits.accelStdG);
  }

  /** How much of the hold has passed, 0-1 (the window only holds still samples). */
  get progress() {
    return Math.min(1, this.stillUs / this.spanUs);
  }

  /** How long the samples have been still, µs: past the span once the window is full. */
  get stillUs() {
    const n = this.samples.length;
    return n < 2 ? 0 : this.samples[n - 1].tUs - this.stillSinceUs;
  }

  get full() {
    return this.progress >= 1;
  }

  /** Board time of the window's middle, µs. */
  get centerUs() {
    return (this.samples[0].tUs + this.samples[this.samples.length - 1].tUs) / 2;
  }

  get meanGyro() {
    return [0, 1, 2].map((i) => this.sum[i] / this.samples.length);
  }

  get meanAccel() {
    return [3, 4, 5].map((i) => this.sum[i] / this.samples.length);
  }
}

/**
 * Collects still positions: each is captured, as its mean reading, once the board has been still for
 * HOLD_SECONDS at least POSITION_APART_DEG from every position already taken. Any way up, any order:
 * it needn't rest on a side, only stay put.
 */
export class AccelPositions {
  constructor() {
    this.window = new StillWindow();
    this.reset();
  }

  reset() {
    this.captured = [];
    this.rejected = []; // left out by fit(): not taken again while the board rests there
    this.window.clear();
  }

  /** The position taken nearest to `accelG`: { index, deg }, or null before the first. */
  nearest(accelG) {
    let best = null;
    this.captured.forEach((reading, index) => {
      const deg = degreesBetween(reading, accelG);
      if (!best || deg < best.deg) best = { index, deg };
    });
    return best;
  }

  /** Whether `accelG` would be a new position. */
  isNew(accelG) {
    if (this.captured.length >= POSITIONS_MOST) return false;
    return [...this.captured, ...this.rejected].every((reading) => degreesBetween(reading, accelG) >= POSITION_APART_DEG);
  }

  /** Adds a sample; returns the index of the position it completed, or -1. */
  add(sample) {
    this.window.add(sample);
    if (!this.window.full) return -1;
    const mean = this.window.meanAccel;
    if (!this.isNew(mean)) return -1;
    this.captured.push(mean);
    return this.captured.length - 1;
  }

  /** "" while it moves, "new" while it's held still in a new position, "taken" in one taken. */
  get holding() {
    if (this.window.samples.length < 2) return "";
    return this.isNew(this.window.meanAccel) ? "new" : "taken";
  }

  /** How far the hold on the position it's in has got, 0-1 (1 once it's taken). */
  get progress() {
    const holding = this.holding;
    return holding === "new" ? this.window.progress : holding === "taken" ? 1 : 0;
  }

  remove(index) {
    this.captured.splice(index, 1);
    this.window.clear();
  }

  /**
   * fitAccel() of the positions, leaving out (and remembering in `rejected`) any that disagrees with
   * the rest by over OUTLIER_G once there are OUTLIER_FROM: { ...fit, dropped: [{ reading, offG }] }.
   */
  fit() {
    const dropped = [];
    let result = fitAccel(this.captured);
    while (!result.error && this.captured.length >= OUTLIER_FROM && Math.abs(result.apartG[result.worst]) > OUTLIER_G) {
      const [reading] = this.captured.splice(result.worst, 1);
      this.rejected.push(reading);
      dropped.push({ reading, offG: result.apartG[result.worst] });
      result = fitAccel(this.captured);
    }
    return { ...result, dropped };
  }
}

// Solves the n x n system a x = b (Gaussian elimination, partial pivoting); null if singular.
function solve(a, b) {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row][col] / m[col][col];
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

// The inverse of an n x n matrix (Gauss-Jordan, partial pivoting); null if singular.
function invert(a) {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row][col] / m[col][col];
      for (let k = col; k < 2 * n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  return m.map((row, i) => row.slice(n).map((v) => v / row[i]));
}

// JᵀJ, with `prior` on its diagonal, and Jᵀr, from lines of { row (of J), residual }.
function normalEquations(lines, prior) {
  const size = prior.length;
  const jtj = prior.map((weight, i) => prior.map((_, j) => (i === j ? weight : 0)));
  const jtr = new Array(size).fill(0);
  for (const { row, residual } of lines) {
    for (let i = 0; i < size; i++) {
      jtr[i] += row[i] * residual;
      for (let j = 0; j < size; j++) jtj[i][j] += row[i] * row[j];
    }
  }
  return { jtj, jtr };
}

// The accelerometer's nine parameters, in order: offsets, scales (1 + gain), cross-axis terms. Each
// one's axes, for aiming at one axis.
const ACCEL_AXES = [[0], [1], [2], [0], [1], [2], ...CROSS_PAIRS];

// Each reading's |T (a - o)| - 1 and its derivatives by the offsets, the scales and the cross terms.
function accelLines(readings, offset, scale, cross) {
  const t = correction(scale, cross);
  return readings.map((a) => {
    const d = [0, 1, 2].map((k) => a[k] - offset[k]);
    const v = times(t, d);
    const length = norm(v);
    const back = times(t, v); // T is symmetric: d|T d|/d(offset) = -T (T d) / |T d|
    return { residual: length - 1, row: [...[0, 1, 2].map((k) => -back[k] / length), ...sizeRow(v, d, length)] };
  });
}

// The prior's weight against positions each off by `sigmaG`: offsets, scales, cross terms.
const accelPrior = (sigmaG) => [
  ...new Array(3).fill((sigmaG / PRIOR.offsetG) ** 2),
  ...new Array(3).fill((sigmaG / PRIOR.gain) ** 2),
  ...new Array(3).fill((sigmaG / PRIOR.cross) ** 2),
];

// Gauss-Newton on |T (a - o)| = 1 from `offset`, `scale` (1 + g) and `cross`, in place, pulled toward
// no offset, gain or cross-axis term by `prior` (zeros: not at all). false if a step can't be solved.
function accelGaussNewton(readings, offset, scale, cross, prior) {
  for (let iteration = 0; iteration < 50; iteration++) {
    const { jtj, jtr } = normalEquations(accelLines(readings, offset, scale, cross), prior);
    for (let k = 0; k < 3; k++) {
      jtr[k] += prior[k] * offset[k];
      jtr[3 + k] += prior[3 + k] * (scale[k] - 1);
      jtr[6 + k] += prior[6 + k] * cross[k];
    }
    const step = solve(jtj, jtr);
    if (!step || !step.every(Number.isFinite)) return false;
    for (let k = 0; k < 3; k++) {
      offset[k] -= step[k];
      scale[k] -= step[3 + k];
      cross[k] -= step[6 + k];
    }
    if (Math.max(...step.map(Math.abs)) < 1e-12) break;
  }
  return true;
}

// What a fit leaves over, and how sure it is: null if it can't say.
function accelSummary(readings, offset, scale, cross) {
  const n = readings.length;
  const lines = accelLines(readings, offset, scale, cross);
  const residualsG = lines.map((line) => line.residual);
  const squares = residualsG.reduce((sum, r) => sum + r * r, 0);
  // Nine numbers from n positions: the scatter left over says what a position is off by, if more.
  const sigmaG = n > 9 ? Math.max(POSITION_SIGMA_G, Math.sqrt(squares / (n - 9))) : POSITION_SIGMA_G;
  const inverse = invert(normalEquations(lines, accelPrior(sigmaG)).jtj);
  if (!inverse || !residualsG.every(Number.isFinite)) return null;
  const covariance = inverse.map((row) => row.map((v) => v * sigmaG * sigmaG));
  const sigma = (from) => [0, 1, 2].map((k) => Math.sqrt(covariance[from + k][from + k]));
  const [sigmaOffsetG, sigmaGain, sigmaCross] = [sigma(0), sigma(3), sigma(6)];
  const sure = (level) => n >= 9 && sigmaOffsetG.every((s) => s <= level.offsetG) && sigmaGain.every((s) => s <= level.gain) && sigmaCross.every((s) => s <= level.cross);
  // Each position against the fit of the others: its residual over 1 - its leverage. 0 for one the
  // others can't check.
  const leverage = lines.map(({ row }) => row.reduce((sum, v, i) => sum + v * row.reduce((s, w, j) => s + inverse[i][j] * w, 0), 0));
  const apartG = residualsG.map((r, i) => (leverage[i] <= LEVERAGE_MOST ? r / (1 - leverage[i]) : 0));
  let worst = 0;
  apartG.forEach((e, i) => {
    if (Math.abs(e) > Math.abs(apartG[worst])) worst = i;
  });
  return {
    sigmaOffsetG, sigmaGain, sigmaCross, covariance, sigmaG, residualsG, apartG, worst, rmsG: Math.sqrt(squares / n),
    ready: sure(ACCEL_SURE.ready), usable: sure(ACCEL_SURE.usable),
  };
}

/**
 * The offset o per axis and correction T (gains and cross-axis terms) that make every still position
 * read 1 g: |T (a - o)| = 1, by Gauss-Newton over all of them, however many and whichever way up.
 * While something is still unmeasured a prior at the board's limits keeps it solvable; once the
 * positions alone pin everything down (`usable`), the prior is dropped and the answer is plain least
 * squares. The covariance says how sure each number is (`ready`, `usable`: ACCEL_SURE). The cross-axis
 * terms need positions between the axes (edges, corners): square faces alone never tell them.
 * Returns { accelOffsetG, accelGain, accelCross (XY, XZ, YZ), sigmaOffsetG, sigmaGain, sigmaCross,
 * covariance (offsets, scales, cross terms), sigmaG (what a position is taken to be off by),
 * residualsG, apartG (each against the fit of the others; 0 where they can't check it), worst (the
 * index furthest apart), rmsG, before: [smallest, largest] |a|, positions, ready, usable }, or
 * { error }.
 */
export function fitAccel(readings) {
  if (!readings.length || readings.some((r) => !Array.isArray(r) || r.length !== 3 || !r.every(Number.isFinite))) return { error: "No still positions yet." };
  const failed = { error: "The positions don't fit together: start over." };
  let offset = [0, 0, 0];
  let scale = [1, 1, 1];
  let cross = [0, 0, 0];
  if (!accelGaussNewton(readings, offset, scale, cross, accelPrior(POSITION_SIGMA_G))) return failed;
  let summary = accelSummary(readings, offset, scale, cross);
  if (!summary) return failed;
  if (summary.usable) {
    const plain = { offset: [...offset], scale: [...scale], cross: [...cross] };
    const plainSummary = accelGaussNewton(readings, plain.offset, plain.scale, plain.cross, new Array(9).fill(0)) && accelSummary(readings, plain.offset, plain.scale, plain.cross);
    if (plainSummary?.usable) {
      ({ offset, scale, cross } = plain);
      summary = plainSummary;
    }
  }
  const accelGain = scale.map((s) => s - 1);
  const lengths = readings.map(norm);
  const beyond = offset.some((o) => !(Math.abs(o) <= IMU_CAL_LIMITS.accelOffsetG)) || accelGain.some((g) => !(Math.abs(g) <= IMU_CAL_LIMITS.gain)) ||
    cross.some((c) => !(Math.abs(c) <= IMU_CAL_LIMITS.cross));
  if (summary.usable && beyond) {
    return { error: "That's beyond what this sensor could be off by: the board probably moved while held still. Start over." };
  }
  return { accelOffsetG: offset, accelGain, accelCross: cross, ...summary, before: [Math.min(...lengths), Math.max(...lengths)], positions: readings.length };
}

/** Each axis's accelerometer, its offset, gain and cross-axis terms: "ready", "usable" or "" (not yet). */
export function accelAxisSure(fit) {
  return [0, 1, 2].map((k) => {
    if (!fit || fit.error) return "";
    const pairs = CROSS_PAIRS.map((pair, p) => (pair.includes(k) ? p : -1)).filter((p) => p >= 0);
    const within = (level) => fit.sigmaOffsetG[k] <= level.offsetG && fit.sigmaGain[k] <= level.gain && pairs.every((p) => fit.sigmaCross[p] <= level.cross);
    return within(ACCEL_SURE.ready) ? "ready" : within(ACCEL_SURE.usable) ? "usable" : "";
  });
}

// ---- Suggesting where next -------------------------------------------------------------------

// How many times too uncertain the parameters still are, summed on a log scale: 0 once every one
// is within its target.
const excess = (variances, targets) => variances.reduce((sum, v, i) => sum + Math.log(Math.max(1, v / (targets[i] * targets[i]))), 0);
const diagonal = (matrix) => matrix.map((row, i) => row[i]);

// The covariance's diagonal once one more measurement, of derivatives `row` and standard deviation
// `sigma`, is added (Sherman-Morrison).
function varianceAfter(covariance, row, sigma) {
  const spread = covariance.map((line) => line.reduce((sum, v, j) => sum + v * row[j], 0));
  const denominator = sigma * sigma + row.reduce((sum, v, i) => sum + v * spread[i], 0);
  return covariance.map((line, i) => line[i] - (spread[i] * spread[i]) / denominator);
}

// Of `candidates`, the direction that would teach the fit most; among those within a tenth of the
// best, the one nearest `current` (a smaller tip to ask for). { up, offDeg } or null.
function bestDirection(candidates, now, scoreAfter, current) {
  const learned = candidates.map((u) => now - scoreAfter(u));
  const most = Math.max(0, ...learned);
  if (!(most > 1e-9)) return null;
  let pick = -1;
  candidates.forEach((u, i) => {
    if (learned[i] < 0.9 * most) return;
    if (pick < 0 || (current && dot(u, current) > dot(candidates[pick], current))) pick = i;
  });
  const up = candidates[pick];
  return { up, offDeg: current ? degreesBetween(up, current) : null };
}

// Targets for the parameters, Infinity for those that don't involve `axis` (null: all axes).
const onlyAxis = (targets, axis, axes) => targets.map((t, i) => (involves((p) => axes[p], axis)(i) ? t : Infinity));

/**
 * Where the accelerometer's next still position would help most: { up, offDeg }, `up` the board
 * direction to point up (a unit vector), `offDeg` how far that is from `accelG` (the board now).
 * Skips directions within POSITION_APART_DEG of the positions taken and of `avoid` (suggestions
 * passed over); `axis` (0-2) aims at that axis alone. null once there's nothing left to learn.
 */
export function suggestPosition(fit, readings, accelG = null, avoid = [], axis = null) {
  if (!fit || fit.error) return null;
  const { offsetG, gain, cross } = ACCEL_SURE.ready;
  const targets = onlyAxis([offsetG, offsetG, offsetG, gain, gain, gain, cross, cross, cross], axis, ACCEL_AXES);
  const t = correction(fit.accelGain.map((g) => 1 + g), fit.accelCross);
  const away = [...readings, ...avoid];
  const candidates = DIRECTIONS.filter((u) => away.every((a) => degreesBetween(a, u) >= POSITION_APART_DEG));
  // A position reading u once corrected: T (a - o) = u, |u| = 1.
  const rowFor = (u) => {
    const d = solve(t, u);
    return [...times(t, u).map((v) => -v), ...sizeRow(u, d, 1)];
  };
  const scoreAfter = (u) => excess(varianceAfter(fit.covariance, rowFor(u), fit.sigmaG), targets);
  return bestDirection(candidates, excess(diagonal(fit.covariance), targets), scoreAfter, accelG ? unit(accelG) : null);
}

/**
 * A gyro run about one axis: the board still with the axis up (its bias, before), turned TURNS times
 * and stopped where it started (lined up with a mark), still again (the bias after). With `axis` null
 * (the dialog's way), any way it rests on the table will do: the run is about whichever board
 * direction is up, and fitGyro() shares it among the axes. The turn is the gyro integrated over the
 * samples' own times, less the bias drifting in a straight line from before to after, so the result
 * doesn't depend on the sample rate or on VQF. `phase` is "place" (not yet resting as it must),
 * "settle" (holding still to start), "turn", "done" (`result`) or "failed" (`error`).
 *
 * `options.accel` ({ offset, gain }, the accelerometer's calibration) makes `up`, which way is up in
 * the board's axes, exact rather than within the accelerometer's raw offset.
 */
export class GyroTurns {
  constructor(axis = null, turns = TURNS, options = {}) {
    this.cumulative = options.cumulative === true;
    this.gapUs = options.gapUs ?? LONGEST_GAP_US;
    this.minSamples = options.minSamples ?? 1;
    this.accel = options.accel ?? null;
    this.axis = axis;
    this.turns = turns;
    this.window = new StillWindow(this.cumulative ? HOLD_SECONDS + SETTLE_SECONDS : HOLD_SECONDS, RESTING);
    this.phase = "place";
    this.result = null;
    this.error = null;
    this.angle = [0, 0, 0]; // degrees turned about each axis, bias removed
    this.up = null; // which way is up, in the board's axes, from the hold before
    this.lost = 0;
    this.offAxisUs = 0; // how long it's been turning about something other than the vertical
  }

  /** Turns so far, signed: about the axis tested, or about the vertical it rests on. */
  get turnsSoFar() {
    if (this.axis !== null) return this.angle[this.axis] / 360;
    return this.up ? dot(this.angle, this.up) / 360 : 0;
  }

  /** How far the hold to start or to finish has got, 0-1. */
  get progress() {
    if (this.phase !== "settle" && this.phase !== "turn") return 0;
    return Math.min(1, this.window.stillUs / ((HOLD_SECONDS + SETTLE_SECONDS) * 1e6));
  }

  /** Seconds left before the hold is long enough. */
  get secondsToGo() {
    return Math.max(0, HOLD_SECONDS + SETTLE_SECONDS - this.window.stillUs / 1e6);
  }

  get settled() {
    return this.window.stillUs >= (HOLD_SECONDS + SETTLE_SECONDS) * 1e6 && this.window.samples.length >= this.minSamples;
  }

  holdBias() {
    if (!this.cumulative) return this.window.meanGyro;
    const first = this.window.samples[0], last = this.window.samples[this.window.samples.length - 1];
    const dt = (last.tUs - first.tUs) / 1e6;
    return last.rawIntegralDeg.map((v, k) => (v - first.rawIntegralDeg[k]) / dt);
  }

  // Which way is up, a unit vector in the board's axes, from a mean accelerometer reading.
  upFrom(accelG) {
    if (!this.accel) return unit(accelG);
    const t = correction(this.accel.gain.map((g) => 1 + g), this.accel.cross ?? NO_CROSS);
    return unit(times(t, accelG.map((a, k) => a - this.accel.offset[k])));
  }

  // Whether a sample before the turns rests as the run needs: on the tested axis, or any way.
  resting(sample) {
    if (this.cumulative && sample.atRest !== true) return false;
    if (this.axis === null) return true;
    const face = faceOf(sample.accelG);
    return face >= 0 && FACES[face].axis === this.axis;
  }

  add(sample) {
    if (this.phase === "done" || this.phase === "failed") return;
    if (this.cumulative) {
      if (!Array.isArray(sample.rawIntegralDeg) || sample.rawIntegralDeg.length !== 3 || !sample.rawIntegralDeg.every(Number.isFinite) ||
          !Number.isSafeInteger(sample.integralEpoch) || sample.integralEpoch < 1 || !Number.isSafeInteger(sample.tUs) || sample.tUs < 1)
        return this.fail("Cumulative raw gyro data is unavailable: update the tag and start again.");
      if (sample.saturated) return this.fail("Sensor range exceeded: start again.");
      const last = this.lastCumulative;
      if (last && sample.integralEpoch !== last.integralEpoch) return this.fail("The gyro integral restarted: start again.");
      if (last && (sample.tUs <= last.tUs || sample.tUs - last.tUs > this.gapUs)) return this.fail("Raw sensor timing was interrupted: start again.");
      this.lastCumulative = sample;
    }
    if (this.phase === "turn") {
      this.integrate(sample);
      return;
    }
    if (!this.resting(sample)) {
      this.phase = "place";
      this.window.clear();
      return;
    }
    this.window.add(sample);
    this.phase = this.axis === null && this.window.stillUs < PLACED_US ? "place" : "settle";
    if (!this.settled) return;
    this.biasBefore = this.holdBias();
    this.centerBefore = this.window.centerUs;
    this.up = this.upFrom(this.window.meanAccel);
    this.startUs = sample.tUs;
    this.previous = sample;
    this.window.clear();
    this.phase = "turn";
  }

  integrate(sample) {
    const previous = this.previous;
    this.previous = sample;
    if (sample.saturated) return this.fail("It turned faster than the gyroscope's range: turn more slowly, or widen the range in Settings › IMU ranges.");
    if (sample.tUs - previous.tUs > this.gapUs) return this.fail("Samples stopped arriving for a moment: keep the board close to this computer and try again.");
    this.lost += Math.max(0, sample.seq - previous.seq - 1);
    const dt = (sample.tUs - previous.tUs) / 1e6;
    const step = [0, 1, 2].map((k) => (this.cumulative
      ? sample.rawIntegralDeg[k] - previous.rawIntegralDeg[k] - this.biasBefore[k] * dt
      : ((previous.gyroDps[k] + sample.gyroDps[k]) / 2 - this.biasBefore[k]) * dt));
    for (let k = 0; k < 3; k++) this.angle[k] += step[k];
    if (this.axis === null && this.lifted(step, dt)) return this.restart();

    if (this.cumulative && sample.atRest !== true) this.window.clear();
    else this.window.add(sample);
    if (Math.abs(this.turnsSoFar) < this.turns - 0.5 || !this.settled) return;
    this.finish(sample.tUs);
  }

  finish(endUs) {
    // The bias in a straight line between the two holds: what it added beyond biasBefore.
    const biasAfter = this.holdBias();
    const span = this.window.centerUs - this.centerBefore;
    const weight = ((endUs - this.centerBefore) ** 2 - (this.startUs - this.centerBefore) ** 2) / 2 / 1e6 / span;
    const angle = this.angle.map((a, k) => a - (biasAfter[k] - this.biasBefore[k]) * weight);
    const turned = norm(angle);
    if (!Number.isFinite(turned)) return this.fail("The gyroscope sent a reading that isn't a number: try again.");
    if (this.axis === null) return this.finishResting(angle, turned);
    const share = Math.abs(angle[this.axis]) / turned;
    if (share < TURN_AXIS_SHARE) {
      return this.fail(`It turned partly about another axis (${(Math.acos(share) * 180 / Math.PI).toFixed(0)}° off): keep the ${AXES[this.axis]} axis straight up, on a flat table.`);
    }
    const gain = (360 * this.turns) / turned - 1;
    if (Math.abs(gain) > TURN_GAIN_ACCEPT) {
      return this.fail(`That came to ${(turned / 360).toFixed(2)} turns: turn it exactly ${this.turns} times and stop where it started.`);
    }
    this.angle = angle;
    this.result = { gain, measuredTurns: turned / 360, lost: this.lost, angleDeg: angle, up: this.up, turns: this.turns };
    this.phase = "done";
  }

  // Resting any way, it turns about the vertical: turning for a while about anything else is it being
  // picked up.
  lifted(step, dt) {
    const turned = norm(step);
    if (turned > LIFT_MIN_DPS * dt && Math.abs(dot(step, this.up)) < LIFT_COS * turned) this.offAxisUs += dt * 1e6;
    else this.offAxisUs = Math.max(0, this.offAxisUs - dt * 1e6); // leaky, so a hand's jitter can't reset it
    return this.offAxisUs > LIFT_US;
  }

  // Picked up while armed: nothing so far counts, and it waits to rest again.
  restart() {
    this.angle = [0, 0, 0];
    this.up = null;
    this.lost = 0;
    this.offAxisUs = 0;
    this.window.clear();
    this.phase = "place";
  }

  // A run resting any way: about the vertical throughout, and back at rest as it started.
  finishResting(angle, turned) {
    const moved = degreesBetween(this.up, this.upFrom(this.window.meanAccel));
    if (moved > REST_CHANGE_DEG) return this.fail(`It ended up resting ${moved.toFixed(0)}° differently from how it started: keep it resting the same way as it turns.`);
    const tilt = (Math.acos(Math.min(1, Math.abs(dot(angle, this.up)) / turned)) * 180) / Math.PI;
    if (tilt > TURN_TILT_DEG) return this.fail(`It turned ${tilt.toFixed(0)}° away from straight up: keep it resting on the flat table as it turns.`);
    if (Math.abs((360 * this.turns) / turned - 1) > TURN_GAIN_ACCEPT) {
      return this.fail(`That came to ${(turned / 360).toFixed(2)} turns: turn it exactly ${this.turns} times and stop where it started.`);
    }
    this.angle = angle;
    this.result = { gain: null, measuredTurns: turned / 360, lost: this.lost, angleDeg: angle, up: this.up, turns: this.turns };
    this.phase = "done";
  }

  fail(error) {
    this.error = error;
    this.phase = "failed";
  }
}

// The gyro's six parameters, in order: scales (1 + gain), cross-axis terms; and each one's axes.
const GYRO_AXES = [[0], [1], [2], ...CROSS_PAIRS];
// Before any run, each is taken to be within the board's limits, one standard deviation.
const GYRO_PRIOR = [...new Array(3).fill(PRIOR.gain), ...new Array(3).fill(PRIOR.cross)];

// Each run's |T w| - 1, w its turn per whole turn counted (angleDeg / (360 turns)), and its
// derivatives by the scales and cross terms.
function gyroLines(runs, scale, cross) {
  const t = correction(scale, cross);
  return runs.map(({ angleDeg, turns }) => {
    const w = angleDeg.map((a) => a / (360 * turns));
    const v = times(t, w);
    const length = norm(v);
    return { residual: length - 1, row: sizeRow(v, w, length) };
  });
}

/**
 * The gyro's gain per axis and cross-axis terms from runs of turns about any fixed board direction. A
 * run of `turns` whole turns about unit direction u reads angleDeg = T⁻¹ 360 turns u, so whatever the
 * direction, |T angleDeg| = 360 turns: one equation per run, by Gauss-Newton over them all, with a
 * prior at the board's limits bounding what no run reached. A run about one axis gives that axis's
 * gain alone; a run between two axes mixes their gains with the cross term that couples them, so a
 * gain from tilted runs is only measured once enough directions tell the two apart: flat and on two
 * edges give the gains, three runs between the axes the cross terms.
 * `runs` are GyroTurns results ({ angleDeg, turns }). Returns { gyroGain, gyroCross (XY, XZ, YZ),
 * sigmaGain, sigmaCross, measured and crossMeasured (each within GYRO_SURE), complete (all of them),
 * covariance (scales then cross terms), residuals (each run's misfit, relative), runs }, or { error }.
 */
export function fitGyro(runs) {
  if (!runs.length) return { error: "No turns yet." };
  const failed = { error: "Those turns don't fit together: start over." };
  const scale = [1, 1, 1];
  const cross = [0, 0, 0];
  const prior = GYRO_PRIOR.map((sigma) => (TURN_SIGMA / sigma) ** 2);
  for (let iteration = 0; iteration < 50; iteration++) {
    const { jtj, jtr } = normalEquations(gyroLines(runs, scale, cross), prior);
    for (let k = 0; k < 3; k++) {
      jtr[k] += prior[k] * (scale[k] - 1);
      jtr[3 + k] += prior[3 + k] * cross[k];
    }
    const step = solve(jtj, jtr);
    if (!step || !step.every(Number.isFinite)) return failed;
    for (let k = 0; k < 3; k++) {
      scale[k] -= step[k];
      cross[k] -= step[3 + k];
    }
    if (Math.max(...step.map(Math.abs)) < 1e-12) break;
  }
  const lines = gyroLines(runs, scale, cross);
  const inverse = invert(normalEquations(lines, prior).jtj);
  if (!inverse || scale.some((s) => !(s > 0))) return failed;
  const covariance = inverse.map((row) => row.map((v) => v * TURN_SIGMA * TURN_SIGMA));
  const sigmaGain = [0, 1, 2].map((k) => Math.sqrt(covariance[k][k]));
  const sigmaCross = [0, 1, 2].map((k) => Math.sqrt(covariance[3 + k][3 + k]));
  const measured = sigmaGain.map((s) => s <= GYRO_SURE);
  const crossMeasured = sigmaCross.map((s) => s <= GYRO_SURE);
  const gyroGain = scale.map((s) => s - 1);
  if (gyroGain.some((g, k) => measured[k] && !(Math.abs(g) <= IMU_CAL_LIMITS.gain)) || cross.some((c, k) => crossMeasured[k] && !(Math.abs(c) <= IMU_CAL_LIMITS.cross))) {
    return { error: "That's beyond what this gyroscope could be off by: a run probably miscounted. Start over." };
  }
  return {
    gyroGain, gyroCross: cross, sigmaGain, sigmaCross, measured, crossMeasured, complete: [...measured, ...crossMeasured].every(Boolean),
    covariance, residuals: lines.map((line) => line.residual), runs: runs.length,
  };
}

/**
 * Which way up to rest the board for the next run of turns, to measure what isn't yet: { up, offDeg }
 * as suggestPosition(), from the runs' fitGyro() (null before the first). A run about u is a run about
 * -u, so `avoid` skips both. `axis` aims at that axis alone (its gain and cross terms). null once
 * everything is measured.
 */
export function suggestTurn(fit, accelG = null, avoid = [], axis = null) {
  const known = fit && !fit.error;
  const covariance = known ? fit.covariance : GYRO_PRIOR.map((sigma, i) => GYRO_PRIOR.map((_, j) => (i === j ? sigma * sigma : 0)));
  const t = known ? correction(fit.gyroGain.map((g) => 1 + g), fit.gyroCross) : correction([1, 1, 1], NO_CROSS);
  const targets = onlyAxis(new Array(6).fill(GYRO_SURE), axis, GYRO_AXES);
  const candidates = DIRECTIONS.filter((u) => avoid.every((a) => {
    const deg = degreesBetween(a, u);
    return deg >= POSITION_APART_DEG && deg <= 180 - POSITION_APART_DEG;
  }));
  // A run about u reads w with T w = u.
  const scoreAfter = (u) => excess(varianceAfter(covariance, sizeRow(u, solve(t, u), 1), TURN_SIGMA), targets);
  return bestDirection(candidates, excess(diagonal(covariance), targets), scoreAfter, accelG ? unit(accelG) : null);
}

/** Gains are shown as percent with a sign. */
export const formatGain = (gain) => `${gain >= 0 ? "+" : "−"}${Math.abs(gain * 100).toFixed(2)}%`;
/** Offsets as mg with a sign. */
export const formatOffset = (g) => `${g >= 0 ? "+" : "−"}${Math.abs(g * 1000).toFixed(1)} mg`;
/** How sure: ± mg, or ± percent. */
export const formatSureG = (g) => `±${(g * 1000).toFixed(1)} mg`;
export const formatSureGain = (gain) => `±${(gain * 100).toFixed(2)}%`;

/** A cross-axis term as percent with a sign, named by its pair: "XY +0.31%". */
export const formatCross = (cross, pair) => `${CROSS_NAMES[pair]} ${formatGain(cross)}`;

/** Whether a calibration is all zero (the board's "uncalibrated"). */
export const isUncalibrated = (cal) =>
  [...cal.accelOffsetG, ...cal.accelGain, ...cal.gyroGain, ...(cal.accelCross ?? NO_CROSS), ...(cal.gyroCross ?? NO_CROSS)].every((v) => v === 0);

/** A reading corrected as the firmware's imu_calibration_apply_cross() does (no cross terms: none). */
export function applyCalibration(cal, accelG, gyroDps) {
  const accel = correction(cal.accelGain.map((g) => 1 + g), cal.accelCross ?? NO_CROSS);
  const gyro = correction(cal.gyroGain.map((g) => 1 + g), cal.gyroCross ?? NO_CROSS);
  return { accelG: times(accel, accelG.map((a, k) => a - cal.accelOffsetG[k])), gyroDps: times(gyro, gyroDps) };
}
