import {document, window} from './central-context.js';
// The Calibrate the IMU dialog (Settings › IMU calibration): the selected board's accelerometer from
// still positions, any number held any way up, then its gyroscope from runs of ten turns on the table,
// resting any way; each sensor's offsets, gains and cross-axis terms. The pose view, drawn large,
// shows where the next position or run would help most: an arrow out of the side to put up, and the
// pose to reach dashed. Beside it, each axis (click one to aim the suggestions at it), how sure it is
// so far, and what the sensor itself reads.
// imu-calibration.js measures; the board keeps the result and applies it before VQF (imu_format.h).
import {
  AXES, AccelPositions, CROSS_NAMES, CROSS_PAIRS, GyroTurns, HOLD_SECONDS, POSITION_APART_DEG, TURNS, accelAxisSure, applyCalibration, degreesBetween, fitGyro, formatCross, formatGain, formatOffset,
  formatSureG, formatSureGain, isUncalibrated, suggestPosition, suggestTurn,
} from "./imu-calibration.js";
import { headingChangeDegrees, uprightPose, zeroedPose } from "./pose.js";
import { UNCALIBRATED } from "./wire.js";

const $ = (id) => document.getElementById(id);
// The target pose keeps its heading until the board's has turned this far from it.
const GHOST_RESNAP_DEG = 60;
// The accelerometer reading shown, smoothed over about 50 ms so its numbers don't flicker.
const LEVEL_SMOOTHING = 0.1;
const IDENTITY = { w: 1, x: 0, y: 0, z: 0 };
// An axis's numbers are shown once its offset is known to this (10 × ready); before, "not yet".
const SHOWN_FROM_G = 0.02;

let getBoard = () => null;
let drawPose = () => {};
let drawBoardPicture = () => {};
let setStatus = () => {};
let mode = "accel";
let positions = new AccelPositions();
let fit = null; // positions.fit() after the last position taken
let runs = []; // the gyroscope's finished runs: GyroTurns results
let gyroFit = null; // fitGyro(runs)
let gyroTest = new GyroTurns();
let suggestion; // { up, offDeg }: where next. null for nowhere, undefined until worked out again
let skipped = []; // suggestions passed over with Another way: not offered again this time
let aimAxis = null; // the axis tile clicked: suggestions aim at that axis alone
let note = null; // { text, bad }
let tapped = null; // the board feeding samples in
let lastSample = null;
let level = null; // the smoothed accelerometer reading
let ghost = null; // { key, quat }: the pose to reach, held steady
let saving = false;
let picturesShown = null; // the tab whose pictures were drawn last
let frame = 0;

export const calibrateDialogOpen = () => $("cal-dialog").open;

const axisVector = (axis) => [0, 1, 2].map((k) => (k === axis ? 1 : 0));

// The board's saved accelerometer calibration, which makes a run's "up" exact: { offset, gain, cross }
// or null.
function savedAccel() {
  const cal = getBoard()?.imuCalibration;
  return cal && [...cal.accelOffsetG, ...cal.accelGain, ...cal.accelCross].some(Boolean) ? { offset: cal.accelOffsetG, gain: cal.accelGain, cross: cal.accelCross } : null;
}

// The cross-axis pairs an axis is in (indexes into CROSS_PAIRS).
const pairsOf = (axis) => CROSS_PAIRS.map((pair, p) => (pair.includes(axis) ? p : -1)).filter((p) => p >= 0);

function newRun() {
  gyroTest = new GyroTurns(null, TURNS, { accel: savedAccel() });
}

function startOver() {
  positions = new AccelPositions();
  fit = null;
  runs = [];
  gyroFit = null;
  newRun();
  skipped = [];
  aimAxis = null;
  suggestion = undefined;
  note = null;
}

function onSamples(samples) {
  for (const sample of samples) {
    lastSample = sample;
    level = level ? level.map((a, k) => a + LEVEL_SMOOTHING * (sample.accelG[k] - a)) : [...sample.accelG];
    if (mode === "accel") {
      if (positions.add(sample) >= 0) positionTaken();
      continue;
    }
    const wasTurning = gyroTest.phase === "turn";
    gyroTest.add(sample);
    if (gyroTest.phase === "turn" && !wasTurning) note = null;
    if (gyroTest.phase === "failed") {
      note = { text: gyroTest.error, bad: true };
      newRun();
    } else if (gyroTest.phase === "done") {
      runFinished(gyroTest.result);
      newRun();
    }
  }
}

function positionTaken() {
  fit = positions.fit();
  suggestion = undefined;
  const [dropped] = fit.dropped;
  if (fit.error) note = { text: fit.error, bad: true };
  else if (dropped) note = { text: `A position read ${formatOffset(dropped.offG)} off the others, so it was left out: it probably moved while held.`, bad: true };
  else note = null;
}

function runFinished(result) {
  const next = fitGyro([...runs, result]);
  suggestion = undefined;
  if (next.error) {
    note = { text: next.error, bad: true };
    return;
  }
  runs.push(result);
  gyroFit = next;
  const lost = result.lost ? ` (${result.lost} samples bridged)` : "";
  note = { text: `Run ${runs.length}: ${result.measuredTurns.toFixed(3)} turns measured${lost}. ${gyroSummary()}`, bad: false };
}

// Keeps the selected board's samples coming in while the dialog is open, and only then.
function tap(board) {
  if (tapped === board) return;
  if (tapped) tapped.imuTap = null;
  // Another board's samples mustn't finish what this one's started.
  if (tapped && board) startOver();
  tapped = board?.connected ? board : null;
  if (tapped) tapped.imuTap = onSamples;
  lastSample = null;
  level = null;
  ghost = null;
  suggestion = undefined;
}

// Where next, worked out again only after a position, a run or a click, so the arrow doesn't wander
// while the board moves. An aim or skips that leave nothing to suggest are let go. A position is
// asked for near how the board is held now; a run, near lying flat (either side up), the easiest to
// turn on a table.
function currentSuggestion() {
  if (suggestion !== undefined || !level) return suggestion ?? null;
  const flat = [0, 0, level[2] < 0 ? -1 : 1];
  const work = () => (mode === "accel" ? suggestPosition(fit, positions.captured, level, skipped, aimAxis) : suggestTurn(gyroFit, flat, skipped, aimAxis));
  suggestion = work();
  if (!suggestion && aimAxis !== null) {
    aimAxis = null;
    suggestion = work();
  }
  if (!suggestion && skipped.length) {
    skipped = [];
    suggestion = work();
  }
  return suggestion;
}

// The pose to reach: the board as it is, tipped until board direction `up` points up. Held still
// while the board moves, so it doesn't swim; it follows only a new direction, or the board's heading
// turning far from it.
function steadyGhost(board, up) {
  if (!board?.quat) return null;
  const key = up.map((v) => v.toFixed(3)).join();
  const fresh = uprightPose(zeroedPose(board.quat, board.yawZero), up);
  if (!ghost || ghost.key !== key || Math.abs(headingChangeDegrees(ghost.quat, fresh)) > GHOST_RESNAP_DEG) ghost = { key, quat: fresh };
  return ghost.quat;
}

// A run's suggestion as whichever of its two ways up is nearer the board now: turning about u is
// turning about -u.
function nearerWay(target) {
  if (!target || target.up.reduce((sum, v, k) => sum + v * level[k], 0) >= 0) return target;
  return { ...target, up: target.up.map((v) => -v) };
}

// The pose view's arrow and ghost for the suggestion, if there is one.
function aimAt(board, target) {
  if (!target) return {};
  return { target: { vector: target.up, name: "this way up", toleranceDeg: POSITION_APART_DEG }, ghost: steadyGhost(board, target.up) };
}

// What to show: `step` (how far along), `say` (the instruction), `detail` (how), `progress` (the bar:
// a hold, or the turns), and for the pose view `target`, `ghost`, `ring` and `caption` (drawPose in
// app.js).
function guide() {
  const board = getBoard();
  if (!lastSample) return { step: "", say: "Waiting for the IMU…", detail: "" };
  return mode === "accel" ? accelGuide(board) : gyroGuide(board);
}

function accelGuide(board) {
  const count = positions.captured.length;
  const sure = accelAxisSure(fit).filter((state) => state === "ready").length;
  const step = `${count} position${count === 1 ? "" : "s"} · ${sure} of 3 axes sure`;
  if (fit?.error) return { step, say: "Those didn't fit: start over", detail: "" };
  if (fit?.ready) return { step, say: "Done: save it to the board", detail: "More positions can only help. Then the gyroscope." };
  const target = currentSuggestion();
  const aim = aimAt(board, target);
  const usable = fit?.usable ? " Sure enough to save now, if it can't go any other way." : "";
  const off = target ? degreesBetween(level, target.up) : null;
  const toward = target ? `Tip it ${off.toFixed(0)}° toward the arrow` : "Any way up";
  if (positions.holding === "new") {
    const left = Math.max(0, HOLD_SECONDS * (1 - positions.progress));
    return { step, say: "Hold it still", detail: `Let go, or keep holding it against something: it's taken when the bar fills, in ${left.toFixed(1)} s.`, progress: positions.progress, ...aim, caption: `New position · ${left.toFixed(1)} s to go` };
  }
  if (positions.holding === "taken") {
    const latest = positions.nearest(level)?.index === count - 1;
    return { step, say: latest ? "Got it: now another way" : "Already have this one", detail: `At least ${POSITION_APART_DEG}° from every position so far: toward the arrow helps most.${usable}`, progress: 1, ...aim, caption: toward };
  }
  return {
    step,
    say: target ? "Tip it toward the arrow" : "Hold it still, any way up",
    detail: `Or any other way it stays put for ${HOLD_SECONDS} s: every position counts, and it needn't rest on a side. Lean it on something, or hold it against something.${usable}`,
    ...aim,
    caption: toward,
  };
}

// How many of the six (three gains, three cross-axis terms) are measured.
const gyroMeasured = () => (gyroFit && !gyroFit.error ? [...gyroFit.measured, ...gyroFit.crossMeasured].filter(Boolean).length : 0);

function gyroGuide(board) {
  const step = `Run ${runs.length + 1} · ${gyroMeasured()} of 6 measured`;
  if (gyroFit?.complete && gyroTest.phase !== "turn") return { step: `${runs.length} runs · all 6 measured`, say: "Done: save it to the board", detail: "Another run can only help." };
  const target = nearerWay(currentSuggestion());
  const off = target ? degreesBetween(level, target.up) : null;
  if (gyroTest.phase === "place") {
    return {
      step,
      say: target ? "Rest it on the table as the arrow shows" : "Rest it on the table",
      detail: "Flat, on an edge, or propped up on something (then turn what it rests on with it): any way that stays put counts, and Another way suggests a different one. Line it up with a mark or an edge, so it can come back to exactly the same place.",
      ...aimAt(board, target),
      caption: target ? `${off.toFixed(0)}° from the arrow · 0 of ${TURNS} turns` : `0 of ${TURNS} turns`,
    };
  }
  if (gyroTest.phase === "settle") {
    const settle = { step, progress: gyroTest.progress, ring: { fraction: 0 }, caption: `Ready in ${gyroTest.secondsToGo.toFixed(1)} s` };
    // Resting far from the suggestion, another run here would mostly measure again what's measured.
    if (target && off > POSITION_APART_DEG) {
      return { ...settle, say: "Rest it as the arrow shows", detail: "As it rests now, a run mostly measures again the axes already measured. Or leave it and turn it as it is.", ...aimAt(board, target) };
    }
    return { ...settle, say: "Let go and leave it still", detail: "It measures the gyroscope's offset first." };
  }
  const turns = Math.abs(gyroTest.turnsSoFar);
  const ring = { fraction: Math.min(1, turns / TURNS), turnedDeg: gyroTest.turnsSoFar * 360 };
  if (turns >= TURNS - 0.5 && gyroTest.progress > 0) {
    return { step, say: "Leave it still", detail: "It measures the offset again, then the gains.", progress: gyroTest.progress, ring, caption: `${turns.toFixed(2)} turns · ${gyroTest.secondsToGo.toFixed(1)} s to go` };
  }
  return { step, say: `Turn it ${TURNS} times on the table`, detail: "Either way, at any speed, keeping it resting as it is. Stop lined up exactly where it started.", progress: ring.fraction, ring, caption: `${turns.toFixed(1)} of ${TURNS} turns` };
}

function renderBar(fraction) {
  const percent = Math.round(Math.min(1, fraction) * 100);
  $("cal-bar").firstElementChild.style.width = `calc(${percent}% - 4px)`;
  $("cal-bar").firstElementChild.hidden = percent === 0;
  if ($("cal-bar").getAttribute("aria-valuenow") !== String(percent)) $("cal-bar").setAttribute("aria-valuenow", String(percent));
}

// Written only when it changes, so the live regions don't announce the same thing every frame.
function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function loop() {
  if (!calibrateDialogOpen()) {
    frame = 0;
    return;
  }
  tap(getBoard());
  const now = guide();
  drawPose($("cal-pose"), now);
  setText("cal-step", now.step);
  setText("cal-say", now.say);
  setText("cal-detail", now.detail);
  renderBar(now.progress ?? 0);
  // Another way only while there's an arrow to replace.
  if ($("cal-skip").disabled !== !now.target) $("cal-skip").disabled = !now.target;
  if (mode === "accel") {
    renderAccelAxes();
    renderReading();
  } else {
    renderGyroAxes();
  }
  frame = requestAnimationFrame(loop);
}

// ---- the axis tiles ----------------------------------------------------------------------------

function makeTile(name, onClick) {
  const tile = Object.assign(document.createElement("button"), { type: "button", className: "cal-face" });
  tile.append(
    Object.assign(document.createElement("canvas"), { ariaHidden: "true" }),
    Object.assign(document.createElement("span"), { className: "lamp" }),
    Object.assign(document.createElement("span"), { className: "name", textContent: name }),
    Object.assign(document.createElement("span"), { className: "sure" }),
  );
  tile.addEventListener("click", onClick);
  return tile;
}

// A tile clicked: suggestions aim at that axis alone; clicked again, at all of them.
function aimSuggestions(axis) {
  aimAxis = aimAxis === axis ? null : axis;
  suggestion = undefined;
  ghost = null;
  note = null;
}

function buildTiles() {
  $("cal-faces").replaceChildren(...AXES.map((name, axis) => makeTile(name, () => aimSuggestions(axis))));
  $("cal-axes").replaceChildren(...AXES.map((name, axis) => makeTile(name, () => aimSuggestions(axis))));
}

// The tiles' pictures: the board with each axis up, and for the gyroscope a turn round it. Drawn
// once the dialog is open: its canvases have no size until then.
function drawPictures() {
  [...$("cal-faces").children].forEach((tile, axis) => drawBoardPicture(tile.querySelector("canvas"), uprightPose(IDENTITY, axisVector(axis))));
  [...$("cal-axes").children].forEach((tile, axis) => drawBoardPicture(tile.querySelector("canvas"), uprightPose(IDENTITY, axisVector(axis)), { turn: true }));
}

function renderTile(tile, { done, partly, sure, title }) {
  tile.classList.toggle("done", done);
  tile.classList.toggle("partly", partly);
  tile.classList.toggle("current", aimAxis === [...tile.parentElement.children].indexOf(tile));
  const text = tile.querySelector(".sure");
  if (text.textContent !== sure) text.textContent = sure;
  tile.title = title;
}

// An axis's tile shows its offset's certainty and the worst of its gain's and its two cross-axis
// terms', so the numbers say what the lamp does: done at ±2 mg and ±0.2%.
function renderAccelAxes() {
  const sure = accelAxisSure(fit);
  [...$("cal-faces").children].forEach((tile, axis) => {
    const known = fit && !fit.error && fit.sigmaOffsetG[axis] <= SHOWN_FROM_G;
    const worst = known ? Math.max(fit.sigmaGain[axis], ...pairsOf(axis).map((p) => fit.sigmaCross[p])) : 0;
    const numbers = known ? `${formatSureG(fit.sigmaOffsetG[axis])} · ${formatSureGain(worst)}` : "not yet";
    const detail = known
      ? `offset ${formatSureG(fit.sigmaOffsetG[axis])}, gain ${formatSureGain(fit.sigmaGain[axis])}, ${pairsOf(axis).map((p) => `cross-axis ${CROSS_NAMES[p]} ${formatSureGain(fit.sigmaCross[p])}`).join(", ")}`
      : "nothing much yet";
    renderTile(tile, {
      done: sure[axis] === "ready",
      partly: sure[axis] === "usable",
      sure: numbers,
      title: `${AXES[axis]}: known to ${detail}. Click to aim the arrow at ${AXES[axis]} alone`,
    });
  });
}

// Each gyro axis: done once its gain and both its cross-axis terms are measured.
function gyroAxesDone() {
  if (!gyroFit || gyroFit.error) return [false, false, false];
  return [0, 1, 2].map((axis) => gyroFit.measured[axis] && pairsOf(axis).every((p) => gyroFit.crossMeasured[p]));
}

function renderGyroAxes() {
  const done = gyroAxesDone();
  [...$("cal-axes").children].forEach((tile, axis) => {
    const gain = Boolean(gyroFit && !gyroFit.error && gyroFit.measured[axis]);
    const numbers = gain ? `${formatGain(gyroFit.gyroGain[axis])} ${formatSureGain(gyroFit.sigmaGain[axis])}` : "not yet";
    const left = gain && !done[axis] ? `; its cross-axis terms with ${pairsOf(axis).filter((p) => !gyroFit.crossMeasured[p]).map((p) => AXES[CROSS_PAIRS[p].find((a) => a !== axis)]).join(" and ")} not yet` : "";
    renderTile(tile, { done: done[axis], partly: gain && !done[axis], sure: numbers, title: `${AXES[axis]}: gain ${numbers}${left}. Click to aim the arrow at ${AXES[axis]} alone` });
  });
  setText("cal-turns", gyroReading());
  setText("cal-gains", gyroFit && !gyroFit.error ? gyroSummary() : "No gains measured yet");
}

// ---- readings ----------------------------------------------------------------------------------

// The accelerometer's own reading: the positions so far, how far the suggestion is, and |a| raw and
// corrected.
function renderReading() {
  const count = positions.captured.length;
  const target = suggestion ?? null;
  const off = target && level ? degreesBetween(level, target.up) : null;
  const toward = off === null ? "" : ` · the arrow is ${off.toFixed(0)}° from up${off <= POSITION_APART_DEG ? ": near enough" : ""}`;
  setText("cal-tilt", `${count} position${count === 1 ? "" : "s"} taken${toward}`);
  if (!level) {
    setText("cal-reading", "");
    return;
  }
  const saved = getBoard()?.imuCalibration;
  const usable = fit && !fit.error && fit.usable;
  const cal = usable ? { ...UNCALIBRATED, accelOffsetG: fit.accelOffsetG, accelGain: fit.accelGain, accelCross: fit.accelCross } : saved && !isUncalibrated(saved) ? saved : null;
  const corrected = cal ? Math.hypot(...applyCalibration(cal, level, [0, 0, 0]).accelG) : null;
  setText("cal-reading", `|a| ${Math.hypot(...level).toFixed(3)} g${corrected === null ? "" : ` · ${corrected.toFixed(3)} g ${usable ? "with this fit" : "as saved"}`}`);
}

// The gyroscope's own say about the run under way.
function gyroReading() {
  if (gyroFit?.complete && gyroTest.phase !== "turn") return "All three axes measured, and how they cross.";
  if (!level) return "";
  if (gyroTest.phase === "place") return `Resting any way counts · ${runs.length} run${runs.length === 1 ? "" : "s"} so far`;
  if (gyroTest.phase === "settle") return `Measuring its offset · ${gyroTest.secondsToGo.toFixed(1)} s`;
  return `${Math.abs(gyroTest.turnsSoFar).toFixed(2)} of ${TURNS} turns`;
}

// The gains and cross-axis terms measured so far, and what's left.
function gyroSummary() {
  if (!gyroFit || gyroFit.error) return "";
  const measured = [0, 1, 2].filter((axis) => gyroFit.measured[axis]);
  const crossed = [0, 1, 2].filter((p) => gyroFit.crossMeasured[p]);
  const gains = measured.length ? `Gains ${measured.map((axis) => `${AXES[axis]} ${formatGain(gyroFit.gyroGain[axis])} ${formatSureGain(gyroFit.sigmaGain[axis])}`).join(" · ")}` : "No gain measured yet";
  const cross = crossed.length ? `; cross-axis ${crossed.map((p) => formatCross(gyroFit.gyroCross[p], p)).join(", ")}` : "";
  const left = 6 - measured.length - crossed.length;
  return `${gains}${cross}${left ? `; ${left} more to measure, from runs tipped as the arrow shows` : ""}.`;
}

/** Redraws the dialog's controls from the selected board (renderBoards() calls it, 4 times a second). */
export function renderCalibrate() {
  const board = getBoard();
  const blocked = !board?.connected ? "Connect a board first." : !board.imuCalibration ? "This board's firmware can't keep a calibration: update it." : "";
  $("cal-board").textContent = board?.displayName ?? "";
  for (const input of document.querySelectorAll('input[name="cal-mode"]')) input.checked = input.value === mode;
  $("cal-accel-help").hidden = mode !== "accel";
  $("cal-gyro-help").hidden = mode !== "gyro";
  // A tab's pictures can only be drawn once it shows: hidden, its canvases have no size.
  if (picturesShown !== mode) {
    picturesShown = mode;
    drawPictures();
  }
  const ready = mode === "accel" ? Boolean(fit && !fit.error && fit.usable) : Boolean(gyroFit && !gyroFit.error && [...gyroFit.measured, ...gyroFit.crossMeasured].some(Boolean));
  $("cal-save").disabled = Boolean(blocked) || saving || !ready;
  const mouseOn = mode === "gyro" && board?.mouse?.enabled;
  const text = blocked || note?.text || (mouseOn ? "Its mouse is on, so the cursor will move as it turns: switch it off in Settings › Mouse first." : "") || summary(board);
  $("cal-status").textContent = text;
  $("cal-status").className = `dialog-status ${blocked || note?.bad ? "bad-text" : ""}`;
}

// "cross-axis XY +0.31%, XZ …", or "" for none.
const crossText = (cross) => (cross?.some(Boolean) ? `, cross-axis ${cross.map(formatCross).join(", ")}` : "");
// A firmware that can't keep cross-axis terms: what it'll do with them.
const crossUnkept = (board) => (board?.connected && !board.imuCrossAxis ? " This board's firmware keeps no cross-axis terms, so it saves the rest: update it to use them." : "");

function summary(board) {
  if (mode === "accel" && fit && !fit.error && fit.usable) {
    const [low, high] = fit.before;
    return `Offsets ${fit.accelOffsetG.map(formatOffset).join(", ")}; gains ${fit.accelGain.map(formatGain).join(", ")}${crossText(fit.accelCross)}${fit.ready ? "" : ", not yet sure on every axis"}. The ${fit.positions} positions read ${low.toFixed(3)}–${high.toFixed(3)} g; with this, 1 g to within ${(fit.rmsG * 1000).toFixed(1)} mg.${crossUnkept(board)}`;
  }
  return describeCalibration(board?.imuCalibration);
}

/** One line for what a board keeps, for here and the Settings drawer. */
export function describeCalibration(cal) {
  if (!cal) return "";
  if (isUncalibrated(cal)) return "Not calibrated yet.";
  const accelValues = [...cal.accelOffsetG, ...cal.accelGain, ...(cal.accelCross ?? [])];
  const accel = accelValues.some(Boolean) ? `accelerometer offsets ${cal.accelOffsetG.map(formatOffset).join(", ")}, gains ${cal.accelGain.map(formatGain).join(", ")}${crossText(cal.accelCross)}` : "accelerometer not calibrated";
  const gyro = [...cal.gyroGain, ...(cal.gyroCross ?? [])].some(Boolean) ? `gyroscope gains ${cal.gyroGain.map(formatGain).join(", ")}${crossText(cal.gyroCross)}` : "gyroscope not calibrated";
  return `Saved: ${accel}; ${gyro}.`;
}

async function save() {
  const board = getBoard();
  const current = { ...UNCALIBRATED, ...board.imuCalibration };
  // The gyroscope's measured gains and cross-axis terms; the rest as the board has them.
  const measuredOr = (values, measured, kept) => kept.map((value, i) => (measured[i] ? values[i] : value));
  const next = mode === "accel"
    ? { ...current, accelOffsetG: fit.accelOffsetG, accelGain: fit.accelGain, accelCross: fit.accelCross }
    : { ...current, gyroGain: measuredOr(gyroFit.gyroGain, gyroFit.measured, current.gyroGain), gyroCross: measuredOr(gyroFit.gyroCross, gyroFit.crossMeasured, current.gyroCross) };
  saving = true;
  renderCalibrate();
  try {
    await board.setImuCalibration(next);
    note = { text: `Saved on ${board.displayName}.${crossUnkept(board)} ${mode === "accel" ? "Next, the gyroscope." : ""}`, bad: false };
    setStatus(`${board.displayName}: IMU calibration saved`);
    if (mode === "accel") {
      positions = new AccelPositions();
      fit = null;
      setMode("gyro");
    } else {
      runs = [];
      gyroFit = null;
      setMode("gyro");
    }
  } catch (error) {
    note = { text: `Couldn't save it: ${error.message}`, bad: true };
  }
  saving = false;
  renderCalibrate();
}

function setMode(next) {
  mode = next;
  ghost = null;
  suggestion = undefined;
  skipped = [];
  aimAxis = null;
  // A run not yet turning starts afresh, so it uses the accelerometer as now saved.
  if (gyroTest.phase !== "turn") newRun();
}

/**
 * Wires the dialog up. `getBoard()` is the selected board; drawPose(canvas, guide) the pose view and
 * drawBoardPicture(canvas, quat) a still of the board (both app.js).
 */
export function initCalibrate(options) {
  ({ getBoard, drawPose, drawBoardPicture, setStatus } = options);
  buildTiles();
  $("imu-cal-open").addEventListener("click", () => {
    startOver();
    setMode("accel");
    if (!$("cal-dialog").open) $("cal-dialog").showModal();
    tap(getBoard());
    picturesShown = null; // drawn by renderCalibrate(), now the canvases have a size
    renderCalibrate();
    if (!frame) frame = requestAnimationFrame(loop);
  });
  $("cal-close").addEventListener("click", () => $("cal-dialog").close());
  $("cal-dialog").addEventListener("close", () => tap(null));
  for (const input of document.querySelectorAll('input[name="cal-mode"]')) {
    input.addEventListener("change", () => {
      setMode(input.value);
      note = null;
      renderCalibrate();
    });
  }
  $("cal-save").addEventListener("click", save);
  $("cal-skip").addEventListener("click", () => {
    if (suggestion) skipped.push(suggestion.up);
    suggestion = undefined;
    ghost = null;
    renderCalibrate();
  });
  $("cal-restart").addEventListener("click", () => {
    startOver();
    ghost = null;
    renderCalibrate();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => calibrateDialogOpen() && drawPictures());
  $("theme").addEventListener("click", () => calibrateDialogOpen() && drawPictures());
}
