import {document, window} from './central-context.js';
import { runEndurance } from "./endurance.js";
import { healthSummary, diagnostics, downloadDiagnostics, wiringChoices } from "./device-health.js";
import { crashFileName, crashSummary } from "./crash.js";
import { appendBoardLog, timingSummary } from "./timing.js";
import { controllerHealth } from "./controller-health.js";
import { bindProfileEditor } from "./profile-view.js";
import { Board, DISPLAY_DECIMATION, ENVELOPE_SECONDS, TRACE_POINTS } from "./board.js";
import { fitCanvas, hairline } from "./canvas.js";
import { describeLatency, resultRow } from "./latency.js";
import { dragSeam, gridTracks, parseSavedLayout, toFractions } from "./layout.js";
import { headingChangeDegrees, quatFromTo, quatToEulerDegrees, rotateVector, zeroedPose } from "./pose.js";
import { decodeFlashLog, firstSessionTag, flashSessionFiles, groupSessions, holdsSameRecording, lostSamples, startsWithSession } from "./flashlog.js";
import { BoardRecording, LIVE_FILES, RADIO_CLOCK_COLUMNS, SaveRecovery, clockSources, competingClockSources, liveFileParts, parseEventRows, safeName, unsyncedBoards } from "./recording.js";
import { initReplay, openDroppedRecording, openReplayFiles, replayShown } from "./replay-view.js";
import { clockRoleChanges } from "./clock-roles.js";
import { syncBoard } from "./settings-sync.js";
import { calibrateDialogOpen, describeCalibration, initCalibrate, renderCalibrate } from "./calibrate-view.js";
import { FACE_TOLERANCE_DEG, isUncalibrated } from "./imu-calibration.js";
import { initSpeech, pushToTalk, renderSpeech, speechState, startSpeech, stopSpeech } from "./speech-view.js";
import { speechDevices } from "./speech.js";
import { actuatorDialogOpen, initActuators, renderActuatorSummary, renderActuators } from "./actuator-view.js";
import { initHaptics, renderHaptics } from "./haptics-view.js";
import { initJoystick, joystickDialogOpen, renderJoystick, renderJoystickKey } from "./joystick-view.js";
import { initIrLeds, renderIrLeds } from "./ir-leds-view.js";
import { firmwareMark, initWhatsNew } from "./whats-new.js";
import { kvGet, kvSet, openSpool } from "./storage.js";
import {
  formatReading, ledDisplayColor, levelFraction, loudestIndex, meterFraction, peakOf, peakToDbfs, pickRange, recentPeak,
} from "./signal.js";
import { ACCEL_RANGES_G, DATA_SERVICE, GYRO_RANGES_DPS, AUDIO_SERVICE, LOG_SERVICE, TELEMETRY_SERVICE, UNCALIBRATED, encodeTemperatureOffset } from "./wire.js";
import { awaitConfirmation } from "./dfu.js";
import { SMP_SERVICE, parseMcubootImage } from "./smp.js";
import { Dap, Nrf54lm20a, PROBE_FILTER, openProbe } from "./swd.js";
import { flashOverUsb, readImageFile, signingKeyCheck } from "./usbflash.js";
import { SharedAttempts, withTimeout } from "./attempts.js";
import { AlertWatch } from "./alerts.js";
import { sessionShareFiles, shareSize } from "./share.js";
import { boardName, tappedBoardId, tappedPairingCode, withoutTappedBoard } from "./tapped.js";
import { moveBoard, parseSavedOrder, sortByOrder } from "./board-order.js";
import { drawList, mixColors } from "./board-model.js";
import { initCentralLayout } from "./central-layout.js";
import { controllerUpdateBlocker, controllerUpdateDevices, matchingControllerProbes } from "./controller-update-devices.js";

const $ = (id) => document.getElementById(id);
let profileEditor = null;
const ENVELOPE_FLOOR_DBFS = -80;
// A tap's press and release can arrive together, so a press keeps the USER lamp lit at least this
// long; short enough that the gap in a double press still shows (the lamp redraws every frame).
const USER_LAMP_MIN_MS = 100;

const boards = new Map(); // by Web Bluetooth device id
let selected = null;
// The board log panel's board and lines (syncBoardLog()). Up here with the rest of the page's state:
// renderBoards() reads it, and a `let` it reached before its declaration threw and stopped the
// whole module there, leaving Settings dead.
let boardLog = { board: null, lines: [], partial: "" };
let boardLogWatching = false; // Watch board log pressed: the selected board streams its log only while it is
let centralFirmware = null;
// A live recording: its boards (members, by device id) and where their rows are spooled. See
// "recording live" below.
// `retired`: the earlier parts of boards that restarted mid-recording (startPart()), still saved.
const recorder = {
  active: false, startedAt: null, members: new Map(), retired: [], dirHandle: null,
  spool: null, spoolId: null, flushTimer: null, flushing: Promise.resolve(), unflushed: [],
};

// ---- "seen working" checklist, for the selected board ------------------------------------
const CHECKS = [
  ["rate", "IMU samples arrive at ~208 Hz"],
  ["loss", "No IMU samples lost over 10 s"],
  ["accel", "Accelerometer reads ~1 g at rest"],
  ["pose", "Orientation estimate arriving (VQF)"],
  ["rest", "VQF detected rest (leave the board still for a few seconds)"],
  ["gyro-x", "Gyro X responded to rotation"],
  ["gyro-y", "Gyro Y responded to rotation"],
  ["gyro-z", "Gyro Z responded to rotation"],
  ["mic", "Microphone envelope arriving"],
  ["spectrum", "Microphone spectrum arriving"],
  ["button", "USER button press recorded"],
  ["clock", "Radio clock pairs arriving (synced to a source)"],
  ["led", "LED command accepted"],
  ["latency", "Mouse reports acknowledged by the host (latency measured)"],
];
$("checks").innerHTML = CHECKS.map(([id, text]) => `<li id="check-${id}">${text}</li>`).join("");
function renderChecks() {
  const seen = selected?.seen ?? new Set();
  for (const [id] of CHECKS) $(`check-${id}`).classList.toggle("done", seen.has(id));
  $("check-count").textContent = `${CHECKS.filter(([id]) => seen.has(id)).length} of ${CHECKS.length}`;
}
renderChecks();

// ---- theme --------------------------------------------------------------------------------
// The page follows the OS until the toggle is used; the choice is then remembered per browser.
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
let colors = {};
// Every canvas is a dark "screen" in both themes, so it draws with the screen tokens.
function readColors() {
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(`--${name}`).trim();
  colors = {
    grid: token("screen-grid"), line: token("screen-line"), muted: token("screen-muted"), text: token("screen-text"), screen: token("screen"),
    readout: token("readout"), board: token("board"), mono: token("mono"), signal: token("signal"), outline: token("panel-outline"), bad: token("bad"),
    ledRed: token("led-red"), slot: token("slot"),
    // The board token is the light one on the dark theme's screens, the dark one on the light theme's.
    boardIsLight: effectiveTheme() === "dark",
    series: [token("series-x"), token("series-y"), token("series-z")],
  };
  // The phone browser's bar follows the header, toggle included.
  document.querySelector('meta[name="theme-color"]').content = token("panel");
  syncThemeSwitch();
}
function effectiveTheme() {
  return document.documentElement.dataset.theme ?? (darkQuery.matches ? "dark" : "light");
}
function syncThemeSwitch() {
  $("theme").setAttribute("aria-checked", String(effectiveTheme() === "dark"));
}
$("theme").addEventListener("click", () => {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    /* storage blocked: the choice lasts for this page load */
  }
  readColors();
});
darkQuery.addEventListener("change", readColors);
// The centralized workspace can change this same-origin page's theme without
// clicking its toggle. Refresh the cached canvas palette and controls as well
// as CSS; observing only this attribute avoids changes made by readColors().
new MutationObserver(readColors).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});
readColors();

// Settings (mouse, lights, firmware update, latency, the seen-working checklist) open in a drawer over the page's
// right edge, just below the header, so they never take room from the panels.
function setSettingsOpen(open) {
  const drawer = $("settings-drawer");
  const top = document.querySelector("header").getBoundingClientRect().bottom;
  const offset = window.P4_CENTRAL_WORKSPACE ? document.body.getBoundingClientRect().top : 0;
  drawer.style.top = `${Math.max(0, top - offset)}px`;
  drawer.style.maxHeight = window.P4_CENTRAL_WORKSPACE ? `${Math.max(0, innerHeight - top)}px` : "";
  drawer.hidden = !open;
  $("settings").setAttribute("aria-expanded", String(open));
}
$("settings").addEventListener("click", () => setSettingsOpen($("settings-drawer").hidden));
$("settings-close").addEventListener("click", () => setSettingsOpen(false));
window.addEventListener("resize", () => !$("settings-drawer").hidden && setSettingsOpen(true));
const drawerDialogOpen = () => ["fw-dialog", "panel-dialog", "cal-dialog", "act-dialog", "joy-dialog"].some((id) => $(id).open) || !!document.querySelector(":popover-open");
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("settings-drawer").hidden && !drawerDialogOpen()) setSettingsOpen(false);
});
// The central workspace owns cross-shadow/iframe gestures. Standalone pages
// require both pointer ends outside so dragging a slider or selecting text
// beyond the drawer never dismisses it.
if (!(window.P4_CENTRAL_WORKSPACE && window.P4Dismiss)) {
  let drawerPress = null;
  const outsideDrawer = (event) => !$("settings-drawer").contains(event.target) && !$("settings").contains(event.target);
  document.addEventListener("pointerdown", (event) => {
    drawerPress = !$("settings-drawer").hidden && !drawerDialogOpen() && event.isPrimary !== false && event.button === 0 && outsideDrawer(event) ? event.pointerId : null;
  });
  document.addEventListener("pointerup", (event) => {
    const pressed = drawerPress; drawerPress = null;
    if (pressed !== null && pressed === event.pointerId && !$("settings-drawer").hidden && !drawerDialogOpen() && outsideDrawer(event)) setSettingsOpen(false);
  });
  document.addEventListener("pointercancel", () => { drawerPress = null; });
}

// ---- draggable seams ----------------------------------------------------------------------
// In the laptop layout the seams between panels can be dragged, or moved with the arrow keys once
// focused, to resize them; a double-click puts that split back to its default. The sizes are kept
// as fractions in this browser (layout.js), so they scale with the window. The splits are the page
// grid's tracks; the plots within a panel always share its height equally.
const LAYOUT_KEY = "layout";
const WIDE_LAYOUT = matchMedia("(min-width: 1200px) and (min-height: 600px)");
const mainEl = document.querySelector("main");
const SPLITS = {
  top: { axis: "x", minPx: 320, panels: [".boards-section", ".recording-section"] },
  bottom: { axis: "x", minPx: 240, panels: [".orientation-section", ".motion-section", ".mic-section"] },
  rows: { axis: "y", minPx: 150, panels: [".top-row", ".motion-section"] },
};
let savedLayout = {};
try {
  savedLayout = parseSavedLayout(localStorage.getItem(LAYOUT_KEY));
} catch { /* storage blocked: the default layout */ }

function saveLayout() {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(savedLayout));
  } catch { /* storage blocked: the sizes last until the page reloads */ }
}

function applySplit(name) {
  const fractions = savedLayout[name];
  if (fractions) mainEl.style.setProperty(`--${name}-tracks`, gridTracks(fractions));
  else mainEl.style.removeProperty(`--${name}-tracks`);
  mainEl.classList.toggle(`${name}-sized`, Boolean(fractions));
}

const seams = [];
function placeSeams() {
  if (!WIDE_LAYOUT.matches) return;
  const box = mainEl.getBoundingClientRect();
  for (const { seam, split, index } of seams) {
    const panel = document.querySelector(split.panels[index]).getBoundingClientRect();
    if (split.axis === "x") {
      Object.assign(seam.style, { left: `${panel.right - box.left}px`, top: `${panel.top - box.top}px`, height: `${panel.height}px` });
    } else {
      Object.assign(seam.style, { left: "0px", top: `${panel.bottom - box.top}px`, width: `${box.width}px` });
    }
  }
}

function addSeam(name, split, index) {
  const seam = document.createElement("div");
  seam.className = `seam ${split.axis === "x" ? "vertical" : "horizontal"}`;
  seam.tabIndex = 0;
  seam.title = "Drag to resize; double-click to reset";
  seam.setAttribute("role", "separator");
  seam.setAttribute("aria-orientation", split.axis === "x" ? "vertical" : "horizontal");
  seam.setAttribute("aria-label", "Resize panels");
  mainEl.append(seam);
  seams.push({ seam, split, index });

  const sizes = () => split.panels.map((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return split.axis === "x" ? rect.width : rect.height;
  });
  const resize = (from, delta) => {
    savedLayout[name] = toFractions(dragSeam(from, index, delta, split.minPx));
    applySplit(name);
    placeSeams();
  };
  const position = (event) => (split.axis === "x" ? event.clientX : event.clientY);

  seam.addEventListener("pointerdown", (event) => {
    const start = position(event);
    const from = sizes();
    const drag = new AbortController();
    seam.setPointerCapture(event.pointerId);
    seam.classList.add("dragging");
    document.body.classList.add(`resizing-${split.axis}`);
    seam.addEventListener("pointermove", (move) => resize(from, position(move) - start), { signal: drag.signal });
    const end = () => {
      drag.abort();
      seam.classList.remove("dragging");
      document.body.classList.remove(`resizing-${split.axis}`);
      saveLayout();
    };
    seam.addEventListener("pointerup", end, { signal: drag.signal });
    seam.addEventListener("pointercancel", end, { signal: drag.signal });
  });
  seam.addEventListener("keydown", (event) => {
    const keys = split.axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    const direction = keys.indexOf(event.key);
    if (direction < 0) return;
    event.preventDefault();
    resize(sizes(), (direction ? 1 : -1) * (event.shiftKey ? 64 : 16));
    saveLayout();
  });
  seam.addEventListener("dblclick", () => {
    delete savedLayout[name];
    applySplit(name);
    placeSeams();
    saveLayout();
  });
}

for (const [name, split] of Object.entries(SPLITS)) {
  applySplit(name);
  for (let index = 0; index < split.panels.length - 1; index++) addSeam(name, split, index);
}
const seamObserver = new ResizeObserver(placeSeams);
seamObserver.observe(mainEl);
for (const split of Object.values(SPLITS)) for (const selector of split.panels) seamObserver.observe(document.querySelector(selector));
WIDE_LAYOUT.addEventListener("change", placeSeams);

// ---- enlarged panels ----------------------------------------------------------------------
// A click on a data panel moves it into a dialog most of the window's size, still live (the draw
// loop finds its canvases wherever they are); ✕, a click outside or Escape puts it back. An empty
// copy holds its grid cell meanwhile, and as it comes first in the page, the seams measure that.
const ENLARGEABLE = ".orientation-section, .motion-section, .mic-section";
const CLICK_SLOP_PX = 4; // further than this from the press is a drag (turning the pose view, selecting text)
let panelSlot = null;
let panelPress = null;

function enlargePanel(panel) {
  const dialog = $("panel-dialog");
  panelSlot = panel.cloneNode(false);
  panelSlot.style.minHeight = `${panel.offsetHeight}px`;
  panel.replaceWith(panelSlot);
  // Keeps its module number: the panels before the slot, then its own increment.
  dialog.style.counterReset = `module ${[...mainEl.querySelectorAll("section")].indexOf(panelSlot)}`;
  dialog.append(panel);
  dialog.showModal();
}

$("panel-dialog").addEventListener("close", () => {
  const panel = $("panel-dialog").querySelector("section");
  panelSlot.replaceWith(panel);
  panelSlot = null;
  panel.focus({ preventScroll: true }); // the dialog's own focus return found it still inside
});
$("panel-close").addEventListener("click", () => $("panel-dialog").close());
closeOnBackdropClick($("panel-dialog"));

mainEl.addEventListener("pointerdown", (event) => {
  // A press that dismisses the drawer or a popover does only that. They close after this runs.
  const dismissing = !$("settings-drawer").hidden || document.querySelector(":popover-open");
  panelPress = dismissing ? null : { x: event.clientX, y: event.clientY };
});
mainEl.addEventListener("click", (event) => {
  const panel = event.target.closest(ENLARGEABLE);
  if (!panel || !panelPress || event.target.closest("button, .info-pop, .transcript")) return;
  if (Math.hypot(event.clientX - panelPress.x, event.clientY - panelPress.y) <= CLICK_SLOP_PX) enlargePanel(panel);
});
mainEl.addEventListener("keydown", (event) => {
  if ((event.key !== "Enter" && event.key !== " ") || !event.target.matches(ENLARGEABLE)) return;
  event.preventDefault();
  enlargePanel(event.target);
});

// ---- info popovers -----------------------------------------------------------------------
// The longer explanations wait behind an (i) key beside their heading, in a popover (the browser
// closes it on a click elsewhere or Escape). It opens under its key, kept inside the window, or
// above the key if there's no room below; it stays invisible until placed, as the toggle event
// comes after the browser has shown it.
const POPOVER_MARGIN_PX = 8;
for (const popover of document.querySelectorAll(".info-pop")) {
  const key = document.querySelector(`[popovertarget="${popover.id}"]`);
  popover.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    key.classList.toggle("open", open);
    popover.classList.toggle("placed", open);
    if (!open) return;
    const anchor = key.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = popover;
    const below = anchor.bottom + 6;
    const top = below + height <= innerHeight - POPOVER_MARGIN_PX ? below : Math.max(POPOVER_MARGIN_PX, anchor.top - 6 - height);
    const left = Math.min(Math.max(POPOVER_MARGIN_PX, anchor.left - 12), innerWidth - width - POPOVER_MARGIN_PX);
    Object.assign(popover.style, { top: `${top}px`, left: `${left}px` });
  });
}

// ---- canvas helpers -----------------------------------------------------------------------
// Tracks the pointer over a plot as a 0..1 fraction of its width (null when outside).
function trackHover(canvas) {
  const hover = { fraction: null, fractionY: null };
  const update = (event) => {
    const box = canvas.getBoundingClientRect();
    hover.fraction = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    hover.fractionY = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height));
  };
  canvas.addEventListener("pointermove", update);
  canvas.addEventListener("pointerdown", update);
  // pointercancel: a touch that turns into a page scroll.
  for (const type of ["pointerleave", "pointercancel"]) canvas.addEventListener(type, () => (hover.fraction = null));
  return hover;
}

// Fills a tooltip with a heading and rows of [value, label, key color]. Uses text nodes only.
function showTooltip(tip, canvas, fraction, heading, rows) {
  tip.replaceChildren();
  const head = document.createElement("div");
  head.className = "when";
  head.textContent = heading;
  tip.append(head);
  for (const [value, label, color] of rows) {
    const row = document.createElement("div");
    const val = Object.assign(document.createElement("span"), { className: "val", textContent: value });
    const name = Object.assign(document.createElement("span"), { className: "name", textContent: label });
    if (color) {
      const key = Object.assign(document.createElement("span"), { className: "key" });
      key.style.background = color;
      row.append(val, key, name);
    } else {
      row.append(val, name);
    }
    tip.append(row);
  }
  tip.hidden = false;
  const x = fraction * canvas.clientWidth;
  const flip = x > canvas.clientWidth - tip.offsetWidth - 16;
  tip.style.left = `${flip ? x - tip.offsetWidth - 10 : x + 10}px`;
}

// Live X/Y/Z values beside each plot's heading, then `extra` (each sensor's magnitude). The colors
// are keyed once, in Motion's heading.
function buildLive(container, extra = []) {
  const names = [..."XYZ", ...extra];
  container.innerHTML = names.map((name) => `<span>${name} <b>–</b></span>`).join("");
}
function setLive(container, values, decimals) {
  values.forEach((value, i) => (container.children[i].lastElementChild.textContent = formatReading(value, decimals)));
}
buildLive($("gyro-live"), ["|ω|"]);
buildLive($("accel-live"), ["|a|"]);

// ---- orientation --------------------------------------------------------------------------
// A camera looks at the world frame, by default x toward the front-left, y toward the front-right,
// z up, seen from 30 degrees above the horizon; dragging the view orbits it (double-click goes
// back), and where it was left is remembered in this browser. The board's own X/Y/Z axes are drawn
// rotated by the quaternion, over a solid model of the board (board-model.js).
const DEFAULT_CAMERA = { azimuth: (-135 * Math.PI) / 180, elevation: (30 * Math.PI) / 180 };
const CAMERA_KEY = "pose-camera";
const RADIANS_PER_PIXEL = 0.01;
// Short of straight up or down, where the view would flip over.
const MAX_ELEVATION = (89 * Math.PI) / 180;
let camera = { ...DEFAULT_CAMERA };
try {
  const saved = JSON.parse(localStorage.getItem(CAMERA_KEY));
  if (Number.isFinite(saved?.azimuth) && Number.isFinite(saved?.elevation)) camera = saved;
} catch {
  /* storage blocked or unreadable: the default view */
}
const AXIS_NAMES = ["X", "Y", "Z"];

// The board is drawn in mm, scaled so its 21 mm length spans 1.8 axis lengths.
const AXIS_LENGTHS_PER_MM = 0.9 / 10.5;

// A board-model.js face's color. The board's materials are the board token mixed onto the screen
// by a tone, a lit face (shade 1) shifted toward whichever of the two is lighter; pads and LEDs
// darken toward the slot color in shadow.
function boardPaint(material, shade, led) {
  const tone = (base, span) => mixColors(colors.screen, colors.board, base + (colors.boardIsLight ? 1 : -1) * span * (shade - 0.5));
  const shaded = (color) => mixColors(color, colors.slot, 0.6 * (1 - shade));
  switch (material) {
    case "pcb":
      return tone(0.22, 0.16);
    case "metal":
      return tone(0.55, 0.4);
    case "tongue":
      return tone(0.3, 0.1);
    case "pad":
      return shaded(colors.readout);
    case "led-red":
      return shaded(colors.ledRed);
    case "led-rgb": {
      // The color the board reports, unlit (barely off the screen) when it's off or there's none.
      const lit = led ? ledDisplayColor(led) : null;
      return lit ? shaded(lit) : tone(0.08, 0.1);
    }
    default:
      return colors.slot;
  }
}

// World point -> screen offset (right, up) plus depth (larger is farther from the camera).
function project([x, y, z], { azimuth, elevation } = camera) {
  const right = x * Math.cos(azimuth) - y * Math.sin(azimuth);
  const away = x * Math.sin(azimuth) + y * Math.cos(azimuth);
  return {
    right,
    up: z * Math.cos(elevation) + away * Math.sin(elevation),
    depth: away * Math.cos(elevation) - z * Math.sin(elevation),
  };
}

function setCamera(next) {
  camera = { azimuth: next.azimuth % (2 * Math.PI), elevation: Math.max(-MAX_ELEVATION, Math.min(MAX_ELEVATION, next.elevation)) };
  try {
    localStorage.setItem(CAMERA_KEY, JSON.stringify(camera));
  } catch {
    /* storage blocked: the view lasts for this page load */
  }
}

// Drag left/right turns the world about its up axis, its near side following the pointer; drag
// up/down tips it toward or away.
{
  const canvas = $("pose");
  let last = null;
  canvas.addEventListener("pointerdown", (event) => {
    last = [event.clientX, event.clientY];
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!last) return;
    const [dx, dy] = [event.clientX - last[0], event.clientY - last[1]];
    last = [event.clientX, event.clientY];
    setCamera({ azimuth: camera.azimuth + dx * RADIANS_PER_PIXEL, elevation: camera.elevation + dy * RADIANS_PER_PIXEL });
  });
  const release = () => {
    last = null;
    canvas.classList.remove("dragging");
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("dblclick", () => setCamera(DEFAULT_CAMERA));
}

// The solid board in pose q, back to front (board-model.js), through `cam`, its RGB LED showing `led`
// (the color a board reports; none draws it unlit).
function paintBoard(ctx, q, toPixels, cam = camera, led = null) {
  ctx.lineJoin = "round";
  for (const item of drawList((point) => project(rotateVector(q, point), cam))) {
    ctx.beginPath();
    if (item.line) {
      ctx.moveTo(...toPixels(item.line[0]));
      ctx.lineTo(...toPixels(item.line[1]));
      ctx.strokeStyle = colors.board;
      ctx.lineWidth = item.part === "board" ? 1.25 : 0.75;
      ctx.stroke();
      continue;
    }
    item.points.map(toPixels).forEach(([sx, sy], i) => (i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy)));
    ctx.closePath();
    // Stroked in its own color too, so neighboring faces leave no seam between them.
    ctx.fillStyle = ctx.strokeStyle = boardPaint(item.material, item.shade, led);
    ctx.lineWidth = 0.6;
    ctx.fill();
    ctx.stroke();
  }
}

// An arrow from screen point `from` to `to`, its head `head` px long.
function screenArrow(ctx, from, to, color, lineWidth, head) {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const shaftEnd = [to[0] - head * 0.8 * Math.cos(angle), to[1] - head * 0.8 * Math.sin(angle)];
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...shaftEnd);
  ctx.stroke();
  arrowHead(ctx, to, angle, head);
}

function arrowHead(ctx, [x, y], angle, head) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - head * Math.cos(angle - 0.42), y - head * Math.sin(angle - 0.42));
  ctx.lineTo(x - head * Math.cos(angle + 0.42), y - head * Math.sin(angle + 0.42));
  ctx.closePath();
  ctx.fill();
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// `guide` (the Calibrate dialog's, calibrate-view.js) adds what to do next: { target: { axis, sign,
// name }, the board axis to stand up, drawn as an arrow out of the board with a curved arrow from
// its tip to an UP mark; ghost, the pose to reach, drawn dashed (the dialog holds it steady); ring:
// { fraction, turnedDeg }, a ring about world up filling as the turns go; caption }.
function drawPose(canvas = $("pose"), guide = null) {
  const { ctx, width, height } = fitCanvas(canvas);
  // An axis and its label reach ~1.3 lengths from the origin in any direction.
  const scale = Math.min(width, height) / 2.7;
  const toScreen = (point) => {
    const p = project(point);
    return [width / 2 + p.right * scale, height / 2 - p.up * scale];
  };
  const line = (from, to, color, lineWidth) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(...toScreen(from));
    ctx.lineTo(...toScreen(to));
    ctx.stroke();
  };

  // World frame: ENU axes (x East, y North, z Up) as labeled arrows, so tilt reads against
  // something fixed. Without a magnetometer "East" and "North" are nominal: Zero yaw sets them.
  const WORLD_AXES = [["E", [1.15, 0, 0]], ["N", [0, 1.15, 0]], ["U", [0, 0, 1.15]]];
  ctx.font = `500 11px ${colors.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [name, tip] of WORLD_AXES) {
    if (guide?.target && name === "U") continue; // the UP mark stands there instead
    line([0, 0, 0], tip, colors.muted, 1);
    const [sx, sy] = toScreen(tip);
    const [fx, fy] = toScreen([0, 0, 0]);
    ctx.fillStyle = colors.muted;
    arrowHead(ctx, [sx, sy], Math.atan2(sy - fy, sx - fx), 8);
    const [lx, ly] = toScreen(tip.map((v) => v * 1.14));
    ctx.fillText(name, lx, ly);
  }
  ctx.textAlign = "start";

  if (!selected?.quat) {
    ctx.fillStyle = colors.muted;
    ctx.font = `12px ${colors.mono}`;
    ctx.textAlign = "center";
    ctx.fillText(selected ? "Waiting for the IMU…" : "Add a board to see orientation", width / 2, height - 14);
    ctx.textAlign = "start";
    return;
  }
  const q = zeroedPose(selected.quat, selected.yawZero);
  if (guide?.ring) drawGuideRing(ctx, toScreen, guide.ring);

  const toPixels = ([right, up]) => [width / 2 + right * AXIS_LENGTHS_PER_MM * scale, height / 2 - up * AXIS_LENGTHS_PER_MM * scale];
  if (guide?.ghost) drawGhost(ctx, toPixels, guide.ghost);
  paintBoard(ctx, q, toPixels, camera, selected.led);

  // Farthest axis first, so nearer ones draw over it. Faded behind a guide's arrow, which takes
  // the place of its own axis.
  const tips = AXIS_NAMES.flatMap((name, i) => {
    if (guide?.target?.axis === i) return [];
    const unit = [0, 0, 0];
    unit[i] = 1;
    const tip = rotateVector(q, unit);
    return [{ name, color: colors.series[i], tip, depth: project(tip).depth }];
  }).sort((a, b) => b.depth - a.depth);

  ctx.save();
  if (guide?.target) ctx.globalAlpha = 0.45;
  ctx.font = `500 12px ${colors.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { name, color, tip } of tips) {
    line([0, 0, 0], tip, color, 2);
    const [sx, sy] = toScreen(tip);
    ctx.beginPath();
    ctx.arc(sx, sy, 4, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.screen;
    ctx.stroke();
    const [lx, ly] = toScreen(tip.map((v) => v * 1.22));
    ctx.fillStyle = colors.text;
    ctx.fillText(name, lx, ly);
  }
  ctx.restore();
  ctx.textAlign = "start";
  if (guide?.target) drawGuideTarget(ctx, toScreen, q, guide.target);
  if (guide?.caption) drawGuideCaption(ctx, width, height, guide.caption);
}

// The pose to reach, as the board's outline, dashed, under the board itself.
function drawGhost(ctx, toPixels, ghost) {
  ctx.save();
  ctx.strokeStyle = colors.signal;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  for (const item of drawList((point) => project(rotateVector(ghost, point)))) {
    if (!item.line || item.part !== "board") continue;
    ctx.moveTo(...toPixels(item.line[0]));
    ctx.lineTo(...toPixels(item.line[1]));
  }
  ctx.stroke();
  ctx.restore();
}

// What to tip: an arrow out of the side that must face up (a face's `axis` and `sign`, or any board
// direction `vector`), an UP mark straight above the board, and a wide curved arrow, its dashes
// running toward the mark, from the one to the other.
function drawGuideTarget(ctx, toScreen, q, { axis, sign, vector, name, toleranceDeg = FACE_TOLERANCE_DEG }) {
  const unit = vector ?? [0, 1, 2].map((k) => (k === axis ? sign : 0));
  const now = rotateVector(q, unit);
  const offDeg = (Math.acos(Math.max(-1, Math.min(1, now[2]))) * 180) / Math.PI;
  const aligned = offDeg <= toleranceDeg;
  const mark = toScreen([0, 0, 1.12]);
  const MARK_RADIUS = 13;

  // Filled once the side is up near enough to count.
  ctx.save();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = ctx.fillStyle = colors.signal;
  ctx.beginPath();
  ctx.arc(...mark, MARK_RADIUS, 0, 2 * Math.PI);
  ctx.globalAlpha = aligned ? 0.35 : 0;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
  ctx.font = `650 11px ${colors.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("UP", mark[0], mark[1] - MARK_RADIUS - 10);

  const origin = toScreen([0, 0, 0]);
  const tip = toScreen(now);
  screenArrow(ctx, origin, tip, colors.signal, 5, 15);
  if (!aligned) {
    // Haloed in the screen's color, as it often lands over the board.
    ctx.font = `700 13px ${colors.mono}`;
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.strokeStyle = colors.screen;
    const label = toScreen(now.map((v) => v * 1.22));
    ctx.strokeText(name, ...label);
    ctx.fillText(name, ...label);
  }

  if (offDeg > 8) {
    // Along the great circle from the arrow's tip to straight up, stopping at the mark's edge.
    const toUp = quatFromTo(now, [0, 0, 1]);
    const half = Math.acos(Math.max(-1, Math.min(1, toUp.w)));
    const points = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const s = Math.sin(half * t) / (Math.sin(half) || 1);
      const step = { w: Math.cos(half * t), x: toUp.x * s, y: toUp.y * s, z: toUp.z * s };
      const point = toScreen(rotateVector(step, now).map((v) => v * (1.12 + 0.06 * Math.sin(Math.PI * t))));
      if (Math.hypot(point[0] - mark[0], point[1] - mark[1]) < MARK_RADIUS + 4) break;
      points.push(point);
    }
    if (points.length > 3) {
      ctx.strokeStyle = ctx.fillStyle = colors.signal;
      ctx.lineWidth = 4;
      ctx.lineCap = "butt";
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = reducedMotion.matches ? 0 : -(performance.now() / 25) % 17;
      ctx.beginPath();
      points.slice(0, -1).forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.stroke();
      ctx.setLineDash([]);
      const [px, py] = points.at(-3);
      const end = points.at(-1);
      arrowHead(ctx, end, Math.atan2(end[1] - py, end[0] - px), 18);
    }
  }
  ctx.restore();
}

// A ring about world up, level with the board: a hairline, filled clockwise from in front by
// `fraction`; a dot where the turns have reached when turning.
function drawGuideRing(ctx, toScreen, { fraction, turnedDeg = null }) {
  const RADIUS = 1.32;
  const at = (deg) => toScreen([RADIUS * Math.cos((deg * Math.PI) / 180), RADIUS * Math.sin((deg * Math.PI) / 180), 0]);
  const start = (-camera.azimuth * 180) / Math.PI - 90; // the point nearest the viewer
  const stroke = (from, to, color, lineWidth) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let deg = from, i = 0; ; deg += Math.sign(to - from) * 3, i++) {
      const clamped = to > from ? Math.min(deg, to) : Math.max(deg, to);
      i ? ctx.lineTo(...at(clamped)) : ctx.moveTo(...at(clamped));
      if (clamped === to) break;
    }
    ctx.stroke();
  };
  ctx.lineCap = "round";
  stroke(0, 360, colors.line, 1);
  if (fraction > 0) stroke(start, start - 360 * Math.min(1, fraction), colors.signal, 4);
  if (turnedDeg !== null) {
    const [x, y] = at(start + turnedDeg);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, 2 * Math.PI);
    ctx.fillStyle = colors.readout;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.screen;
    ctx.stroke();
  }
}

function drawGuideCaption(ctx, width, height, caption) {
  ctx.font = `500 13px ${colors.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = colors.readout;
  ctx.fillText(caption, width / 2, height - 14);
  ctx.textAlign = "start";
}

// A small still picture of the board in pose q, seen from the default view, with an arrow straight
// up out of it and, with `turn`, a curved arrow round it: the Calibrate dialog's tiles.
function drawBoardPicture(canvas, q, { turn = false } = {}) {
  const { ctx, width, height } = fitCanvas(canvas);
  const scale = Math.min(width, height) / 30; // px per mm: the board's 21 mm and the arrow fit
  const center = [width / 2, height / 2 + 4];
  const toPixels = ([right, up]) => [center[0] + right * scale, center[1] - up * scale];
  const seen = (point) => {
    const { right, up } = project(point, DEFAULT_CAMERA);
    return toPixels([right, up]);
  };
  paintBoard(ctx, q, toPixels, DEFAULT_CAMERA);
  screenArrow(ctx, seen([0, 0, 4]), seen([0, 0, 13]), colors.signal, 2.5, 8);
  if (!turn) return;
  const RADIUS_MM = 13;
  const points = [];
  for (let deg = 150; deg <= 430; deg += 10) points.push(seen([RADIUS_MM * Math.cos((deg * Math.PI) / 180), RADIUS_MM * Math.sin((deg * Math.PI) / 180), -2]));
  ctx.strokeStyle = ctx.fillStyle = colors.signal;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  points.slice(0, -1).forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
  ctx.stroke();
  const [end, before] = [points.at(-1), points.at(-2)];
  arrowHead(ctx, end, Math.atan2(end[1] - before[1], end[0] - before[0]), 7);
}

function renderAngles() {
  const quat = selected?.quat;
  $("at-rest").classList.toggle("on", Boolean(selected?.atRest));
  if (!quat) {
    for (const name of ["roll", "pitch", "yaw"]) $(name).textContent = "–";
    return;
  }
  // Roll and pitch come from gravity alone. Yaw is the turn about world up since Zero yaw, not
  // Euler yaw, which a tiny tilt swamps near pitch ±90° (see headingChangeDegrees).
  const { roll, pitch } = quatToEulerDegrees(quat);
  const yaw = headingChangeDegrees(selected.yawZero, quat);
  for (const [name, deg] of Object.entries({ roll, pitch, yaw })) $(name).textContent = `${deg.toFixed(1)}°`;
}

$("zero-yaw").addEventListener("click", () => selected?.zeroYaw());

// ---- traces -------------------------------------------------------------------------------
// The last ~4 s of each IMU sensor (every DISPLAY_DECIMATION-th sample). The vertical range steps
// through `ladder` to fit the biggest value on screen, so it widens on a flick and narrows again
// once the flick scrolls out.
const TRACE_PAD_Y = 8;
function makeTrace(name, ladder, decimals) {
  const canvas = $(`${name}-trace`);
  return { name, canvas, tip: $(`${name}-tip`), hover: trackHover(canvas), ladder, decimals, range: ladder[0] };
}
const traces = {
  gyro: makeTrace("gyro", [250, 500, 1000, 2000], 1),
  accel: makeTrace("accel", [2, 4, 8, 16], 2),
};

function drawTrace(trace, samples) {
  const { canvas } = trace;
  const range = pickRange(peakOf(samples), trace.ladder);
  if (range !== trace.range) {
    trace.range = range;
    $(`${trace.name}-range`).textContent = `±${range}`;
  }
  const { ctx, width, height } = fitCanvas(canvas);
  const plotHeight = height - 2 * TRACE_PAD_Y;
  const toY = (value) => TRACE_PAD_Y + plotHeight / 2 - (Math.max(-1, Math.min(1, value / range)) * plotHeight) / 2;
  // The newest sample sits at the right edge, so a partly filled trace grows in from the right.
  const toX = (i) => ((i + TRACE_POINTS - samples.length) / (TRACE_POINTS - 1)) * width;

  ctx.font = `11px ${colors.mono}`;
  ctx.textBaseline = "middle";
  // Scope graticule: a division every 0.5 s and at half range.
  for (let i = 1; i < 8; i++) hairline(ctx, (i / 8) * width, 0, (i / 8) * width, height, colors.grid);
  for (const value of [range / 2, -range / 2]) hairline(ctx, 0, toY(value), width, toY(value), colors.grid);
  for (const value of [range, 0, -range]) {
    hairline(ctx, 0, toY(value), width, toY(value), value === 0 ? colors.line : colors.grid);
    ctx.fillStyle = colors.muted;
    ctx.fillText(value > 0 ? `+${value}` : `${value}`, 4, toY(value) + (value > 0 ? 8 : -8));
  }

  colors.series.forEach((color, axis) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    samples.forEach((point, i) => (i ? ctx.lineTo(toX(i), toY(point[axis])) : ctx.moveTo(toX(i), toY(point[axis]))));
    ctx.stroke();
  });

  const { tip, hover } = trace;
  const index = hover.fraction === null ? -1 : Math.round(hover.fraction * (TRACE_POINTS - 1)) - (TRACE_POINTS - samples.length);
  if (index < 0 || index >= samples.length) {
    tip.hidden = true;
    return;
  }
  const x = toX(index);
  const point = samples[index];
  hairline(ctx, x, 0, x, height, colors.muted);
  colors.series.forEach((color, axis) => {
    ctx.beginPath();
    ctx.arc(x, toY(point[axis]), 4, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.screen;
    ctx.stroke();
  });
  const displayRateHz = (selected?.info?.imuRateHz ?? 208) / DISPLAY_DECIMATION;
  const secondsAgo = (samples.length - 1 - index) / displayRateHz;
  showTooltip(tip, canvas, x / width, secondsAgo ? `${secondsAgo.toFixed(2)} s ago` : "now",
    AXIS_NAMES.map((name, axis) => [formatReading(point[axis], trace.decimals), name, colors.series[axis]]));
}

function renderLive() {
  const temperature = selected?.calibratedTemperatureC;
  $("imu-temp").textContent = Number.isFinite(temperature) ? ` · IMU ${temperature.toFixed(1)} °C` : "";
  const g = selected?.gyro.at(-1);
  const a = selected?.accel.at(-1);
  setLive($("gyro-live"), g ? [...g, Math.hypot(...g)] : [NaN, NaN, NaN, NaN], 1);
  setLive($("accel-live"), a ? [...a, Math.hypot(...a)] : [NaN, NaN, NaN, NaN], 2);
}

// ---- microphone ---------------------------------------------------------------------------
// The board's 1 ms peak envelope over the last 4 s, as a dBFS bar graph (one bar per pixel
// column, the loudest window in it).
const envelopeHover = trackHover($("envelope"));

function drawEnvelope() {
  const canvas = $("envelope");
  const { ctx, width, height } = fitCanvas(canvas);
  const toY = (dbfs) => height - meterFraction(dbfs, ENVELOPE_FLOOR_DBFS) * height;

  ctx.font = `11px ${colors.mono}`;
  ctx.textBaseline = "middle";
  for (let i = 1; i < ENVELOPE_SECONDS * 2; i++) {
    const x = (i / (ENVELOPE_SECONDS * 2)) * width;
    hairline(ctx, x, 0, x, height, colors.grid);
  }
  for (const dbfs of [-20, -40, -60]) hairline(ctx, 0, toY(dbfs), width, toY(dbfs), colors.grid);
  // Drawn last, over the bars, so a noisy room doesn't hide them.
  const drawScale = () => {
    for (const dbfs of [-20, -40, -60]) {
      ctx.fillStyle = colors.muted;
      ctx.fillText(`${dbfs}`, 4, toY(dbfs) - 7);
    }
  };

  const tip = $("envelope-tip");
  const board = selected;
  if (!board?.info || !board.envelope.length) {
    drawScale();
    tip.hidden = true;
    return;
  }
  const windowUs = (1e6 * board.info.envelopeWindowSamples) / board.info.micRateHz;
  const slots = Math.round((ENVELOPE_SECONDS * 1e6) / windowUs);
  const peaks = board.envelope;
  const columns = Math.max(1, Math.floor(width));
  const perColumn = slots / columns;
  const offset = slots - peaks.length; // a partly filled envelope grows in from the right
  const columnPeak = (column) => {
    let peak = 0;
    const from = Math.max(0, Math.floor(column * perColumn) - offset);
    const to = Math.min(peaks.length, Math.floor((column + 1) * perColumn) - offset);
    for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
    return peak;
  };

  ctx.fillStyle = colors.readout;
  for (let x = 0; x < columns; x++) {
    const top = toY(peakToDbfs(columnPeak(x)));
    if (top < height) ctx.fillRect(x, top, 1, height - top);
  }

  drawScale();
  if (envelopeHover.fraction === null) {
    tip.hidden = true;
    return;
  }
  const column = Math.min(columns - 1, Math.floor(envelopeHover.fraction * columns));
  hairline(ctx, column, 0, column, height, colors.muted);
  const dbfs = peakToDbfs(columnPeak(column));
  const secondsAgo = ENVELOPE_SECONDS * (1 - column / columns);
  showTooltip(tip, canvas, column / width, `${secondsAgo.toFixed(2)} s ago`,
    [[Number.isFinite(dbfs) ? `${dbfs.toFixed(1)}` : "–∞", "dBFS peak"]]);
}

// The board's spectrum frames (64 ms each) on the same 4 s as the level above, so a click's spike
// sits over its stripe: 0 Hz at the bottom to 8 kHz at the top, each bin lit in the readout color
// by its level. The newest frames lag the level by a frame or two, the time they take to arrive.
const SPECTRUM_DIM_DBFS = -110;
const SPECTRUM_BRIGHT_DBFS = -50;
const spectrumHover = trackHover($("spectrum"));
// One pixel per frame and bin, stretched over the plot.
const spectrumImage = document.createElement("canvas");

function paintSpectrumImage(frames) {
  const bins = frames[0].levels.length;
  if (spectrumImage.width !== frames.length || spectrumImage.height !== bins) {
    spectrumImage.width = frames.length;
    spectrumImage.height = bins;
  }
  const image = spectrumImage.getContext("2d");
  const pixels = image.createImageData(frames.length, bins);
  frames.forEach(({ levels }, x) => {
    for (let b = 0; b < bins; b++) {
      const at = ((bins - 1 - b) * frames.length + x) * 4;
      pixels.data.fill(255, at, at + 3);
      pixels.data[at + 3] = Math.round(levelFraction(levels[b], SPECTRUM_DIM_DBFS, SPECTRUM_BRIGHT_DBFS) * 255);
    }
  });
  // Lightness as alpha, then tinted: no need to parse the theme's color.
  image.putImageData(pixels, 0, 0);
  image.globalCompositeOperation = "source-in";
  image.fillStyle = colors.readout;
  image.fillRect(0, 0, frames.length, bins);
  image.globalCompositeOperation = "source-over";
}

function drawSpectrum() {
  const canvas = $("spectrum");
  const { ctx, width, height } = fitCanvas(canvas);
  const board = selected;
  const frames = board?.spectrum ?? [];
  const nyquistHz = (board?.info?.micRateHz ?? 16000) / 2;
  const toY = (hz) => height - (hz / nyquistHz) * height;
  const tip = $("spectrum-tip");

  if (frames.length) {
    paintSpectrumImage(frames);
    const endUs = board.envelopeEndUs ?? frames.at(-1).tUs + board.spectrumFrameUs;
    const startUs = endUs - ENVELOPE_SECONDS * 1e6;
    const toX = (tUs) => Math.round(((tUs - startUs) / (ENVELOPE_SECONDS * 1e6)) * width);
    ctx.imageSmoothingEnabled = false;
    frames.forEach(({ tUs }, x) => {
      const left = toX(tUs);
      const right = toX(tUs + board.spectrumFrameUs);
      if (right > left) ctx.drawImage(spectrumImage, x, 0, 1, frames[0].levels.length, left, 0, right - left, height);
    });
  }

  ctx.font = `11px ${colors.mono}`;
  ctx.textBaseline = "middle";
  for (let i = 1; i < ENVELOPE_SECONDS * 2; i++) {
    const x = (i / (ENVELOPE_SECONDS * 2)) * width;
    hairline(ctx, x, 0, x, height, colors.grid);
  }
  for (const khz of [2, 4, 6]) {
    hairline(ctx, 0, toY(khz * 1000), width, toY(khz * 1000), colors.grid);
    ctx.fillStyle = colors.muted;
    ctx.fillText(`${khz}k`, 4, toY(khz * 1000) - 7);
  }

  if (!frames.length || spectrumHover.fraction === null) {
    tip.hidden = true;
    return;
  }
  const endUs = board.envelopeEndUs ?? frames.at(-1).tUs + board.spectrumFrameUs;
  const hoverUs = endUs - ENVELOPE_SECONDS * 1e6 * (1 - spectrumHover.fraction);
  const frame = frames.find(({ tUs }) => hoverUs >= tUs && hoverUs < tUs + board.spectrumFrameUs);
  if (!frame) {
    tip.hidden = true;
    return;
  }
  const bins = frame.levels.length;
  const bin = Math.min(bins - 1, Math.floor((1 - spectrumHover.fractionY) * bins));
  const x = spectrumHover.fraction * width;
  const y = spectrumHover.fractionY * height;
  hairline(ctx, x, 0, x, height, colors.muted);
  hairline(ctx, 0, y, width, y, colors.muted);
  const secondsAgo = (endUs - hoverUs) / 1e6;
  const level = frame.levels[bin];
  showTooltip(tip, canvas, spectrumHover.fraction, `${secondsAgo.toFixed(2)} s ago`, [
    [((bin * nyquistHz) / bins / 1000).toFixed(2), "kHz"],
    [level > -127.5 ? level.toFixed(1) : "floor", "dBFS"],
  ]);
}

function renderMic() {
  const board = selected;
  const levelDbfs = board ? peakToDbfs(recentPeak(board.envelope, 100)) : -Infinity;
  $("mic-level").textContent = board?.envelope.length ? `${Number.isFinite(levelDbfs) ? levelDbfs.toFixed(1) : "–∞"} dBFS` : "–";
  $("spectrum-peak").textContent = spectrumSummary(board);
}

// The loudest frequency in the newest frame, above the lowest bin (what's left of the DC offset).
function spectrumSummary(board) {
  if (board?.connected && !board.hasSpectrum) return "Update this board's firmware to see it";
  const levels = board?.spectrum.at(-1)?.levels;
  if (!levels) return "–";
  const bin = loudestIndex(levels, 1);
  const khz = (bin * board.info.micRateHz) / (2 * levels.length) / 1000;
  return `loudest ${khz.toFixed(2)} kHz · ${levels[bin].toFixed(0)} dBFS`;
}

function drawFrame() {
  // The live panels are hidden while the Replay view is up.
  if (mainEl.hidden) {
    requestAnimationFrame(drawFrame);
    return;
  }
  drawTrace(traces.gyro, selected?.gyro ?? []);
  drawTrace(traces.accel, selected?.accel ?? []);
  drawPose();
  drawEnvelope();
  drawSpectrum();
  renderLive();
  renderAngles();
  renderMic();
  renderUserLamps();
  requestAnimationFrame(drawFrame);
}
requestAnimationFrame(drawFrame);

// ---- board list ---------------------------------------------------------------------------
function setStatus(text, { bad = false } = {}) {
  $("status").textContent = text;
  $("status").className = `status-line ${bad ? "bad-text" : "muted"}`;
}

function connectedSummary() {
  const count = [...boards.values()].filter((board) => board.shown && board.connected).length;
  $("board-count").textContent = count ? `${count} connected` : "";
  return count;
}

// Drawn, not typed: Android Chrome showed the ✕ glyph as nothing.
const SLEEP_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path transform="translate(1.3 -1.3)" d="M5.6 5.6A9 9 0 0 0 18.4 18.4A12 12 0 0 1 5.6 5.6Z"/></svg>`;
const DISCONNECT_ICON = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

function buildRow(board) {
  const row = document.createElement("tr");
  row.innerHTML = `
    <td class="num name"></td>
    <td><input type="text" placeholder="label" aria-label="Board label"></td>
    <td class="num battery"></td>
    <td class="num imu"></td>
    <td class="num"><span class="bar"><i style="left:0;width:0"></i></span><span class="level"></span></td>
    <td class="num flash"></td>
    <td class="num fw"></td>
    <td><span class="chip user-lamp" title="Lit while USER is held" aria-label="USER button"></span></td>
    <td class="actions"><div><button type="button" class="sleep" title="Sleep (press USER on the board to wake it)" aria-label="Sleep">${SLEEP_ICON}</button><button type="button" class="disconnect" title="Disconnect" aria-label="Disconnect">${DISCONNECT_ICON}</button></div></td>`;
  const input = row.querySelector("input");
  input.value = board.label;
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("change", () => board.setLabel(input.value));
  row.querySelector(".disconnect").addEventListener("click", (event) => {
    event.stopPropagation();
    if (awayBoards.get(board.key)?.board === board) return stopReconnecting(board);
    board.leaving = true;
    board.disconnect();
  });
  row.querySelector(".sleep").addEventListener("click", (event) => {
    event.stopPropagation();
    if (confirm(`Put ${board.displayName} to sleep? Press its USER button to wake it.`)) sleepBoards([board]);
  });
  row.addEventListener("click", () => boards.get(board.key) === board && select(board));
  dragByHandle(row, row.querySelector(".name"), board);
  rowBoards.set(row, board);
  board.row = row;
  $("boards").append(row);
  placeRows();
}

// ---- the board list's order --------------------------------------------------------------
// Rows are dragged by their ID cell (board-order.js); the order is remembered by board ID in this
// browser, so a board that reconnects, or the page reloaded, keeps its place.
const BOARD_ORDER_KEY = "board-order";
let boardOrder = [];
try {
  boardOrder = parseSavedOrder(localStorage.getItem(BOARD_ORDER_KEY));
} catch {
  /* storage blocked: rows stay in the order they connected */
}
let draggedBoard = null;

// A row's board, the one connected or, for a dropped board's row, the one that dropped out.
const rowBoards = new WeakMap();
const shownBoards = () => [...$("boards").children].map((row) => rowBoards.get(row));

// Puts the rows in the remembered order; only touches the table when they're out of it.
function placeRows() {
  const shown = shownBoards();
  const sorted = sortByOrder(shown, boardOrder, (board) => board.boardId);
  if (sorted.every((board, i) => board === shown[i])) return;
  $("boards").append(...sorted.map((board) => board.row));
}

function moveBoardRow(board, before) {
  boardOrder = moveBoard(boardOrder, shownBoards().map((each) => each.boardId), board.boardId, before?.boardId ?? null);
  try {
    localStorage.setItem(BOARD_ORDER_KEY, JSON.stringify(boardOrder));
  } catch {
    /* storage blocked: the order lasts for this page load */
  }
  placeRows();
}

function clearDropMarks() {
  for (const row of $("boards").children) row.classList.remove("drop-before", "drop-after");
}

// The row is draggable only while the pointer is down on its handle, so the label's text field
// still selects text as usual.
function dragByHandle(row, handle, board) {
  handle.title = "Drag to move this board in the list";
  handle.addEventListener("pointerdown", () => (row.draggable = true));
  handle.addEventListener("pointerup", () => (row.draggable = false));
  row.addEventListener("dragstart", (event) => {
    draggedBoard = board;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", board.boardId);
    row.classList.add("dragging");
  });
  row.addEventListener("dragend", () => {
    row.draggable = false;
    row.classList.remove("dragging");
    draggedBoard = null;
    clearDropMarks();
  });
  const lowerHalf = (event) => event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
  row.addEventListener("dragover", (event) => {
    if (!draggedBoard || draggedBoard === board) return;
    event.preventDefault();
    clearDropMarks();
    row.classList.add(lowerHalf(event) ? "drop-after" : "drop-before");
  });
  row.addEventListener("dragleave", () => row.classList.remove("drop-before", "drop-after"));
  row.addEventListener("drop", (event) => {
    if (!draggedBoard || draggedBoard === board) return;
    event.preventDefault();
    const next = row.nextElementSibling ? rowBoards.get(row.nextElementSibling) : null;
    moveBoardRow(draggedBoard, lowerHalf(event) ? (next === draggedBoard ? null : next) : board);
    clearDropMarks();
  });
}

function renderBoardRow(board) {
  if (!board.row) buildRow(board);
  const { row } = board;
  row.classList.toggle("selected", board === selected);
  row.querySelector(".name").textContent = board.boardId;
  const input = row.querySelector("input");
  if (document.activeElement !== input && input.value !== board.label) input.value = board.label;
  const lost = board.imuGaps ? ` · ${board.imuGaps} lost` : "";
  row.querySelector(".imu").textContent = `${board.rateHz} Hz${lost}`;
  const dbfs = peakToDbfs(recentPeak(board.envelope, 100));
  row.querySelector(".bar i").style.width = `${meterFraction(dbfs, ENVELOPE_FLOOR_DBFS) * 100}%`;
  row.querySelector(".level").textContent = Number.isFinite(dbfs) ? `${dbfs.toFixed(0)}` : "–∞";
  const led = ledDisplayColor(board.led);
  if (led) row.style.setProperty("--led", led);
  else row.style.removeProperty("--led");
  row.querySelector(".flash").textContent = flashSummary(board);
  const job = firmwareJobs.get(board.key);
  const fw = firmwareMark(board);
  row.querySelector(".fw").textContent = job?.stage === "uploading" ? `↑ ${Math.round(job.progress * 100)}%` : fw.text;
  row.querySelector(".fw").title = fw.title;
  const battery = row.querySelector(".battery");
  battery.textContent = batterySummary(board.battery);
  battery.title = batteryDetail(board.battery);
  battery.classList.toggle("bad-text", Boolean(board.battery && (board.battery.state === "fault" ||
    (board.battery.state === "discharging" && board.battery.percent !== null && board.battery.percent <= 15))));
  row.querySelector(".sleep").disabled = !board.chars.power;
}

// The battery at a glance: charge (estimated from voltage) and what it's doing.
function batterySummary(battery) {
  if (!battery) return "–";
  switch (battery.state) {
    case "absent": return "USB, no battery";
    case "fault": return "charger fault";
    case "charging": return `${battery.percent}% ⚡`;
    case "charged": return "charged";
    default: return battery.hoursLeft !== null ? `${battery.percent}% · ~${battery.hoursLeft} h` : `${battery.percent}%`;
  }
}

function batteryDetail(battery) {
  if (!battery) return "This firmware doesn't report the battery.";
  const parts = [`${battery.volts.toFixed(3)} V`, `${battery.currentMa > 0 ? "+" : ""}${battery.currentMa.toFixed(1)} mA`];
  if (battery.tempC !== null) parts.push(`${battery.tempC.toFixed(1)} °C`);
  return parts.join(" · ");
}

// ---- dropped boards' rows
// The list shows only boards that are connected and set up (so the page's reconnect attempts don't
// flicker rows in and out), plus, dimmed, any that just dropped out or fell asleep while the page
// tries to get them back: until they're back, CHROME_FORGETS_MS has passed (Chrome can't find them
// by itself after that), or ✕ stops the page trying. Not during a recording they're in, as the
// recorder still waits for them.
const awayBoards = new Map(); // device id -> { board (the one that dropped out), since }
const notWanted = new Set(); // device ids whose reconnecting ✕ stopped

function showAway(board, text) {
  if (!board.shown) return;
  awayBoards.set(board.key, { board, since: Date.now() });
  const { row } = board;
  row.classList.add("away");
  row.classList.remove("selected");
  for (const cell of [".battery", ".flash"]) row.querySelector(cell).textContent = "–";
  row.querySelector(".imu").textContent = text;
  row.querySelector(".bar i").style.width = "0";
  row.querySelector(".level").textContent = "";
  row.querySelector(".user-lamp").classList.remove("on");
  row.querySelector(".sleep").disabled = true;
  row.querySelector(".disconnect").title = "Stop reconnecting";
}

function forgetAway(key) {
  awayBoards.get(key)?.board.row.remove();
  awayBoards.delete(key);
}

function renderAwayRows() {
  for (const [key, { board, since }] of awayBoards) {
    if (boards.get(key)?.shown || Date.now() - since > CHROME_FORGETS_MS) forgetAway(key);
    else board.row.querySelector(".disconnect").disabled = Boolean(recorder.active && recorder.members.has(key));
  }
}

function stopReconnecting(board) {
  if (reconnecting.has(board.key)) notWanted.add(board.key);
  forgetAway(board.key);
  setStatus(`Stopped reconnecting ${board.displayName}`);
  renderBoards();
}

async function sleepBoards(list) {
  for (const board of list) board.sleeping = true;
  const results = await Promise.allSettled(list.map((board) => board.sleep()));
  results.forEach((result, i) => result.status === "rejected" && (list[i].sleeping = false));
  const failed = results.filter((result) => result.status === "rejected").length;
  setStatus(failed ? `${failed} board(s) didn't take the sleep command` : `Sleeping ${list.length} board${list.length === 1 ? "" : "s"}: press USER to wake`, { bad: failed > 0 });
}

$("sleep-all").addEventListener("click", () => {
  const list = [...boards.values()].filter((board) => board.connected && board.chars.power);
  if (list.length && confirm(`Put all ${list.length} connected board${list.length === 1 ? "" : "s"} to sleep? Press each one's USER button to wake it.`)) sleepBoards(list);
});

// The board's flash at a glance: what it's doing and how full it is.
function flashSummary(board) {
  const log = board.log;
  if (!log) return "–";
  const used = `${((100 * log.usedBytes) / log.capacityBytes).toFixed(log.usedBytes ? 1 : 0)}%`;
  const time = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  switch (log.state) {
    case "recording": return `rec ${time(log.recordingS)} · ${used}`;
    case "reading": return board.downloadProgress != null ? `upload ${Math.round(board.downloadProgress * 100)}%` : "reading";
    case "erasing": return "erasing…";
    case "full": return "full";
    case "error": return `${used} · error ${log.error}`;
    default: return used;
  }
}

// Every frame rather than with the 250 ms table redraw, which would merge a double press into one.
function renderUserLamps() {
  const now = performance.timeOrigin + performance.now();
  for (const board of boards.values()) {
    const lit = board.userPressed || now - board.userPressHostMs < USER_LAMP_MIN_MS;
    board.row?.querySelector(".user-lamp").classList.toggle("on", lit);
  }
}

function renderBoards() {
  renderDeviceHealth();
  renderAwayRows();
  for (const board of boards.values()) if (board.shown) renderBoardRow(board);
  placeRows(); // a board's ID is known only once it has connected
  const count = connectedSummary();
  renderPairPrompt();
  $("sleep-all").hidden = count === 0;
  $("settings-sync").disabled = settingsSyncing || count < 2 || !selected?.connected;
  $("settings-board").textContent = selected ? `· ${selected.displayName}` : "";
  renderRecorder();
  renderFirmware();
  renderImuRanges();
  renderClock();
  settleClockRoles();
  renderMotionWake();
  renderThermometer();
  renderImuCalibration();
  if (calibrateDialogOpen()) renderCalibrate();
  renderActuatorSummary();
  if (actuatorDialogOpen()) renderActuators();
  renderHaptics();
  renderJoystickKey();
  if (joystickDialogOpen()) renderJoystick();
  renderIrLeds();
  renderSpeech();
  centralFirmware?.publish();
}
setInterval(renderBoards, 250);

setInterval(() => {
  for (const board of boards.values()) {
    board.tick();
    if (board.streamsReady) { board.refreshHealth().catch(() => {}); if (board === selected) board.refreshTiming().catch(() => {}); }
  }
}, 1000);

function select(board) {
  selected = board;
  // The mic spectrum only for the board on screen: it is a quarter of a board's packets.
  for (const each of boards.values()) each.wantSpectrum(each === selected);
  renderBoards();
  renderChecks();
  renderMouse();
  renderLatency();
}

// The board whose NFC tag opened the page (tapped.js), until it connects or its picker is
// dismissed: Add board becomes Connect XXXX and the picker shows only that board.
let tappedBoard = tappedBoardId(location.search);
// The pairing code its tag carried (ble/pairing.c), shown while connecting to it.
const tappedCode = tappedBoard ? tappedPairingCode(location.hash) : null;
const tappedName = tappedBoard ? boardName(tappedBoard) : null;

/** Where the code is, for a computer or phone that asks for one while pairing. */
function pairingHint(device) {
  return tappedCode && device.name === tappedName
    ? `If asked for a pairing code, enter ${tappedCode}`
    : "If asked for a pairing code: it's in the board's USB console (task monitor). A board that has paired before needs a double press of USER first";
}

// Easy to forget, and a refused pairing says little: shown with no boards connected, while adding
// one, and after a failed attempt. The picker opens over the page, so it stays readable there.
let pairPromptWanted = false;
function renderPairPrompt() {
  $("pair-prompt").hidden = !pairPromptWanted && connectedSummary() > 0;
}
function askForPairing(wanted) {
  pairPromptWanted = wanted;
  renderPairPrompt();
}

function showTappedBoard() {
  $("connect").textContent = tappedBoard ? `Connect ${tappedBoard}` : "Connect board";
  if (tappedBoard) setStatus(`Opened from board ${tappedBoard}'s tag: press Connect ${tappedBoard}`);
}

function forgetTappedBoard() {
  if (!tappedBoard) return;
  tappedBoard = null;
  history.replaceState(history.state, "", withoutTappedBoard(location.href));
  showTappedBoard();
}

async function addBoard() {
  if (!navigator.bluetooth) {
    // Chrome hides Web Bluetooth outside a secure context, so a LAN address (http://192.168...) has none.
    const reason = isSecureContext
      ? "Web Bluetooth isn't available here. Use Chrome or Edge (on Android: Chrome)."
      : "Web Bluetooth needs https or localhost. On a phone, see docs/dashboard.md.";
    setStatus(reason, { bad: true });
    return;
  }
  askForPairing(true);
  let device;
  // Asked for once: dismissing the picker goes back to Add board, so a board that never shows up
  // can't leave the button stuck on it.
  const only = tappedBoard;
  forgetTappedBoard();
  try {
    setStatus(only ? `Choose ${boardName(only)} in the browser prompt…` : "Choose a board in the browser prompt…");
    device = await navigator.bluetooth.requestDevice({
      filters: [only ? { name: boardName(only) } : { namePrefix: "nrf-controller" }],
      // Chrome only lets the page reach the services named here (firmware-consistency test).
      optionalServices: [DATA_SERVICE, TELEMETRY_SERVICE, LOG_SERVICE, AUDIO_SERVICE, SMP_SERVICE, "device_information"],
    });
  } catch (error) {
    askForPairing(false);
    setStatus(connectedSummary() ? `${connectedSummary()} connected` : `No board chosen (${error.message})`);
    return;
  }
  if (boards.get(device.id)?.connected) {
    askForPairing(false);
    select(boards.get(device.id));
    setStatus(`${device.name} is already connected`);
    return;
  }
  // Tried until ADD_BOARD_MS: a board just woken, or one the page was already reconnecting (whose
  // attempt this joins), may take more than one go.
  const deadline = Date.now() + ADD_BOARD_MS;
  let board;
  for (;;) {
    try {
      setStatus(`Connecting to ${device.name}… ${pairingHint(device)}`);
      board = await connectWithin(device, deadline - Date.now());
      break;
    } catch (error) {
      if (boards.get(device.id)?.connected) {
        board = boards.get(device.id);
        break;
      }
      // On macOS, Chrome's picker first shows the Mac's saved record of a board it has bonded
      // with, which it can't open over GATT; the board as scanned replaces it a moment later.
      const saved = /unsupported device/i.test(error.message);
      // Only a lost or slow link is worth another go, not a board that answered "no".
      const transient = !saved && (error.name === "NetworkError" || /timed out/.test(error.message));
      // A board refuses new pairings outside its pairing window (src/ble/pairing.c).
      // Chrome on macOS reports a refused or failed pairing only as "GATT operation failed for
      // unknown reason".
      const unpaired = error.name === "SecurityError" || /authenticat|pair|insufficient|unknown reason/i.test(error.message);
      if (!transient || Date.now() + RECONNECT_PAUSE_MS >= deadline) {
        setStatus(saved
          ? `Couldn't connect to ${device.name}: that was the Mac's saved record of it. Choose Connect board again and wait a moment before picking it`
          : unpaired ? `Couldn't pair with ${device.name}. If this computer paired with it before its current firmware, forget it in the Bluetooth settings first. Then double-press its USER button (it flashes cyan), choose Connect board, and enter the code from its USB console`
          : transient ? `Couldn't connect to ${device.name}: ${error.message}. Wake it (USER) or bring it closer, then choose Connect board`
            : `Couldn't connect to ${device.name}: ${error.message}`, { bad: true });
        return;
      }
      await sleepMs(RECONNECT_PAUSE_MS);
    }
  }
  askForPairing(false);
  setStatus("");
  select(board);
}
$("connect").addEventListener("click", addBoard);

/**
 * Connects to a board the browser already knows (picked once, back after a firmware update, or
 * dropped out). During a live recording, a board already in it carries on in its files where its
 * last connection left off, and any other board joins it.
 */
async function connectDevice(device, onStatus = setStatus) {
  boards.get(device.id)?.row?.remove();
  const member = recorder.active ? recorder.members.get(device.id) : undefined;
  const board = new Board(device, member ? { continueFrom: member.lastBoard, recording: member.recording } : {});
  board.addEventListener("seen", () => board === selected && renderChecks());
  board.addEventListener("change", () => {
    if (board !== selected) return;
    renderMouse();
    renderLatency();
  });
  board.addEventListener("change", () => watchAlerts(board));
  board.addEventListener("press", renderBoards);
  // The joystick pressed in: push to talk, on that board.
  board.addEventListener("key", ({ detail }) => detail.key === "stick" && pushToTalk(board, detail.pressed));
  board.addEventListener("disconnected", () => onDisconnected(board));
  boards.set(device.id, board);
  try {
    await board.connect(onStatus);
  } catch (error) {
    if (boards.get(device.id) === board) boards.delete(device.id);
    board.row?.remove();
    board.recording = null;
    // Whatever arrived before it failed is in the recording: the next attempt goes on from there.
    // (Data only flows once the board info has been read; none did if it was held back.)
    if (member && board.info && board.recording) member.lastBoard = board;
    // Also abandons a connection attempt still in progress.
    device.gatt.disconnect();
    throw error;
  }
  board.shown = true;
  // A board the page reconnected by itself may be the one whose tag opened it.
  if (tappedBoard && board.boardId === tappedBoard) {
    forgetTappedBoard();
    select(board);
  }
  if (recorder.active && member && recorder.members.get(device.id) === member) {
    if (board.restarted) startPart(member, board);
    else resumeMember(member, board);
  } else if (recorder.active && !recorder.members.has(device.id)) joinRecording(board, { late: true });
  else if (memberOf(board)?.board !== board) board.release(null); // the recording stopped while it connected
  return board;
}

// Add board's time for one board: long enough to enter the code in macOS's pairing prompt (it gives
// up after 30 s), with a retry or two for a board that was asleep.
const ADD_BOARD_MS = 45000;
const connectAttempts = new SharedAttempts();

/**
 * connectDevice(), given up after `ms`: the attempt is then abandoned. One attempt per board at a
 * time (attempts.js): asked while one is under way (Add board during a reconnect), this shares
 * it, with that attempt's time limit.
 */
function connectWithin(device, ms, onStatus = () => {}) {
  return connectAttempts.run(device.id, async () => {
    const connecting = connectDevice(device, onStatus);
    try {
      return await withTimeout(connecting, ms);
    } catch (error) {
      device.gatt.disconnect();
      // Let the abandoned attempt clean up before the next one starts, or its clean-up could
      // disconnect that one; but not for ever, should Chrome never settle it.
      await Promise.race([connecting.catch(() => {}), sleepMs(RECONNECT_PAUSE_MS)]);
      throw error;
    }
  });
}

function onDisconnected(board) {
  if (boards.get(board.key) !== board) return;
  boards.delete(board.key);
  const member = memberOf(board);
  if (member?.board === board) detachMember(member);
  const job = firmwareJobs.get(board.key);
  if (job?.stage === "restarting") {
    board.row?.remove();
    setStatus(`${board.displayName} restarting into v${job.version}…`);
  } else if (board.leaving || job?.active) {
    board.row?.remove();
    setStatus(`${board.displayName} disconnected`);
  } else if (board.sleeping || board.sleptOnHold(performance.timeOrigin + performance.now())) {
    showAway(board, "asleep: press USER");
    setStatus(`${board.displayName} is asleep: press its USER button and it reconnects`);
    keepConnected(board.device, board.displayName, { asleep: true });
  } else {
    showAway(board, "reconnecting…");
    setStatus(`${board.displayName} dropped out: reconnecting…`, { bad: Boolean(member) });
    keepConnected(board.device, board.displayName);
  }
  if (board === selected) select([...boards.values()].find((each) => each.shown) ?? null);
  else renderBoards();
}

// ---- notifications -------------------------------------------------------------------------
// Desktop notifications while the page isn't the window in front: what alerts.js finds in a
// board's state, a board that drops out and doesn't come back, a firmware update or upload
// finishing. Off until turned on in Settings (and allowed by the browser); kept in this browser.
const NOTIFY_KEY = "notify";
const alertWatches = new Map(); // by device id, kept across reconnects
const canNotify = () => "Notification" in window;
let notifyOn = false;
try {
  notifyOn = localStorage.getItem(NOTIFY_KEY) === "on";
} catch {
  /* storage blocked: off until turned on */
}

function notify(title, body, tag = title) {
  if (!notifyOn || !canNotify() || Notification.permission !== "granted" || document.hasFocus()) return;
  try {
    const note = new Notification(title, { body, tag, icon: "xiao.svg" });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    /* Chrome on Android shows them only from a service worker, which this page doesn't have */
  }
}

function watchAlerts(board) {
  let watch = alertWatches.get(board.key);
  if (!watch) alertWatches.set(board.key, (watch = new AlertWatch(board.displayName)));
  watch.name = board.displayName;
  for (const alert of watch.update(board)) notify(alert.title, alert.body, `${board.key}:${alert.kind}`);
}

function renderNotify() {
  const blocked = canNotify() && Notification.permission === "denied";
  $("notify").disabled = !canNotify();
  $("notify").setAttribute("aria-checked", String(notifyOn && !blocked));
  $("notify-status").textContent = !canNotify() ? "This browser can't show notifications."
    : blocked ? "Blocked for this page: allow them in its site settings (left of the address)."
    : notifyOn ? "On: shown while this page isn't the window in front." : "Off.";
}
$("notify").addEventListener("click", async () => {
  if (!notifyOn && Notification.permission === "default") await Notification.requestPermission();
  notifyOn = !notifyOn && Notification.permission === "granted";
  try {
    localStorage.setItem(NOTIFY_KEY, notifyOn ? "on" : "off");
  } catch {
    /* storage blocked: the choice lasts for this page load */
  }
  renderNotify();
});
renderNotify();

// ---- reconnecting -------------------------------------------------------------------------
// A board that drops out (out of range, a radio hiccup, or asleep: the page can't always tell, as
// a board also sleeps by itself on a low battery or NFC idling) is tried again
// for as long as the page is open, so it's back once it's woken or in range; one disconnected with
// ✕, or whose reconnecting ✕ stopped, isn't. Boards from before a reload aren't: the page starts
// with an empty list. After RECONNECT_WINDOW_MS the attempts slow down. Chrome needs no click to reconnect a
// board it still remembers, but about 3 minutes after last seeing one Chrome forgets it. From then
// on gatt.connect() and getDevices() never settle, whatever the board does, until a picker scans
// again (Add board). A connect left pending, watchAdvertisements() and getDevices() didn't help
// (D892, Chrome 156, 2026-10-30).
const RECONNECT_WINDOW_MS = 60000;
const RECONNECT_PAUSE_MS = 2000;
const RECONNECT_SLOW_PAUSE_MS = 10000;
const CHROME_FORGETS_MS = 150000;
const reconnecting = new Set(); // device ids

async function keepConnected(device, name, { asleep = false } = {}) {
  if (reconnecting.has(device.id)) return;
  reconnecting.add(device.id);
  const slowFrom = Date.now() + RECONNECT_WINDOW_MS;
  const wanted = () => !boards.get(device.id)?.connected && !firmwareJobs.get(device.id)?.active && !notWanted.has(device.id);
  let warned = asleep; // a sleeping board is meant to be away
  const forgottenAt = Date.now() + CHROME_FORGETS_MS;
  let toldToAdd = false;
  try {
    while (wanted()) {
      const slow = Date.now() >= slowFrom;
      if (!toldToAdd && Date.now() >= forgottenAt) {
        toldToAdd = true;
        setStatus(`${name} has been away too long for Chrome to find it by itself: press USER, then choose Connect board`, { bad: true });
      }
      if (slow && !warned) {
        warned = true;
        const recording = recorder.active && recorder.members.has(device.id);
        setStatus(`${name} hasn't come back: press its USER button. It stays away after being disconnected in the Bluetooth settings, or asleep`, { bad: recording });
        notify(`${name} hasn't come back`, recording ? "It dropped out of the recording a minute ago; the page keeps trying." : "The page reconnects it once it's awake (USER) and in range.", `${device.id}:gone`);
      }
      try {
        const board = await connectWithin(device, CONNECT_ATTEMPT_MS);
        if (notWanted.has(device.id)) {
          // ✕ was pressed while this attempt was under way.
          board.leaving = true;
          board.disconnect();
          return;
        }
        // Its row says it's back; the line only clears the news of it going.
        if ($("status").textContent.startsWith(board.displayName) || $("status").textContent.startsWith(name)) setStatus("");
        if (!selected) select(board);
        else renderBoards();
        return;
      } catch {
        await sleepMs(slow ? RECONNECT_SLOW_PAUSE_MS : RECONNECT_PAUSE_MS);
      }
    }
  } finally {
    reconnecting.delete(device.id);
    notWanted.delete(device.id);
  }
}

// ---- recording ----------------------------------------------------------------------------
// Local date and time, sortable: 2026-09-30_14-05-09.
function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

// The suggested name is retaken at Record, so it's when the recording started, not when the page
// loaded; a name someone typed is kept.
let sessionNamed = false;
$("session").value = timestamp();
$("session").addEventListener("input", () => {
  sessionNamed = $("session").value.trim() !== "";
});

function setRecStatus(text, { bad = false } = {}) {
  $("rec-status").textContent = text;
  $("rec-status").className = `status-line ${bad ? "bad-text" : "muted"}`;
}

// The recorder's status when nothing has happened since the boards changed. It replaces only
// another of these, so the outcome of a Record, Stop, Upload or Erase stays until the next one.
const NO_BOARD_TEXT = "Connect a board first.";
const OLD_FIRMWARE_TEXT = "These boards' firmware can't record on its own. Flash the current build.";
const IDLE_TEXTS = ["", NO_BOARD_TEXT, OLD_FIRMWARE_TEXT];
function setIdleRecStatus(text) {
  if (IDLE_TEXTS.includes($("rec-status").textContent)) setRecStatus(text);
}

// ---- where recordings go
// The chosen folder is remembered in this browser (storage.js) and used again after a reload.
// Chrome asks once per visit to allow writing to it again, at the next Record, Stop or Upload,
// so that's when saveFolder() is called. Without a folder, files download.
const FOLDER_KEY = "save-folder";
const READ_WRITE = { mode: "readwrite" };

function renderFolder(permission) {
  const name = recorder.dirHandle?.name;
  const text = !name ? "No folder: files download instead."
    : permission === "denied" ? `Not allowed to write to ${name}/: files download instead.`
    : permission === "granted" ? `Saving into ${name}/` : `Saving into ${name}/ (Chrome asks to allow it at Record)`;
  $("folder").textContent = text;
  $("folder").className = permission === "denied" ? "bad-text" : "muted";
}

async function restoreFolder() {
  const handle = await kvGet(FOLDER_KEY);
  if (!handle || recorder.dirHandle) return;
  recorder.dirHandle = handle;
  try {
    renderFolder(await handle.queryPermission(READ_WRITE));
  } catch {
    renderFolder("prompt");
  }
}
restoreFolder();

/** The folder to save into, asking Chrome to allow it again if needed; null to download. Call it from a click. */
async function saveFolder() {
  const handle = recorder.dirHandle;
  if (!handle) return null;
  let permission = "denied";
  try {
    permission = await handle.queryPermission(READ_WRITE);
    if (permission !== "granted") permission = await handle.requestPermission(READ_WRITE);
  } catch {
    /* the folder is gone, or the browser refused: download instead */
  }
  renderFolder(permission);
  return permission === "granted" ? handle : null;
}

$("pick-folder").addEventListener("click", async () => {
  if (!window.showDirectoryPicker) {
    $("folder").textContent = "This browser can't write folders; files will download instead.";
    return;
  }
  try {
    // Chrome won't let a page write to Downloads, Desktop or the home folder themselves ("contains
    // system files"), only to a folder inside one, so the picker opens in Downloads to make one.
    recorder.dirHandle = await window.showDirectoryPicker({ id: "recordings", mode: "readwrite", startIn: "downloads" });
  } catch {
    return; // picker dismissed
  }
  kvSet(FOLDER_KEY, recorder.dirHandle);
  renderFolder("granted");
});

// Chrome keeps only the first 10 of a burst of downloads from a page and drops the rest without a
// word (a flash upload of three sessions lost the newest one's events and session.json). Spaced
// 100 ms apart, every one lands (headless Chrome, 2026-10-23), so each waits DOWNLOAD_GAP_MS.
const DOWNLOAD_GAP_MS = 200;
let downloadQueue = Promise.resolve();
function download(file) {
  downloadQueue = downloadQueue.then(async () => {
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    await sleepMs(DOWNLOAD_GAP_MS);
  });
  return downloadQueue;
}

const mediaType = (name) => (name.endsWith(".json") ? "application/json" : name.endsWith(".bin") ? "application/octet-stream" : "text/csv");

/**
 * Saves one file into `folder` (path = subfolders), or downloads it with the path in its name.
 * `parts` are strings or bytes, written in order. Returns [path, File] as Replay takes them, so a
 * session just saved can be opened at once.
 */
async function saveFile(folder, path, name, parts) {
  if (!folder) {
    const file = new File(parts, [...path, name].join("__"), { type: mediaType(name) });
    await download(file);
    return [file.name, file];
  }
  let directory = folder;
  for (const part of path) directory = await directory.getDirectoryHandle(part, { create: true });
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  for (const part of parts) await writable.write(part);
  await writable.close();
  return [[folder.name, ...path, name].join("/"), await handle.getFile()];
}

// "Open in Replay" opens what was saved last, without picking it again.
let lastSaved = null; // { entries: [[path, File]], folder, session }
function offerReplay(saved) {
  lastSaved = saved;
  $("rec-replay").hidden = !saved;
  $("rec-share").hidden = !saved || !shareFiles(saved).length;
}

// "Share…" hands the last saved session to the system's share sheet: mail on a phone, or another
// app. Only where the browser can share files (navigator.canShare).
function shareFiles(saved) {
  const prefix = saved.folder ? `${saved.folder.name}/` : "";
  const entries = saved.entries.map(([path, file]) => [path.startsWith(prefix) ? path.slice(prefix.length) : path, file]);
  const files = sessionShareFiles(entries, saved.session, (parts, name, options) => new File(parts, name, options));
  return files.length && navigator.canShare?.({ files }) ? files : [];
}
$("rec-share").addEventListener("click", async () => {
  const files = lastSaved ? shareFiles(lastSaved) : [];
  if (!files.length) return;
  const { bytes, tooBigToMail } = shareSize(files);
  if (tooBigToMail) setRecStatus(`${lastSaved.session} is ${Math.round(bytes / 1e6)} MB, too big for most mail: share it to a drive instead.`, { bad: true });
  try {
    await navigator.share({ files, title: lastSaved.session, text: `Recording ${lastSaved.session} (${files.length} files).` });
  } catch (error) {
    if (error.name !== "AbortError") setRecStatus(`Share failed: ${error.message}`, { bad: true });
  }
});
$("rec-replay").addEventListener("click", () => {
  if (!lastSaved) return;
  showReplay(true);
  openReplayFiles(lastSaved.entries, { handles: lastSaved.folder ? [lastSaved.folder] : null, session: lastSaved.session });
});

// A board's folder in the session: its label (if any) and ID, so it is unique and recognizable.
const boardFolder = (board) => safeName(board.label ? `${board.label}_${board.boardId}` : board.boardId);

// Where Record goes: this computer (live, over Bluetooth) or each board's flash. Remembered here.
const targetInputs = () => [...document.querySelectorAll('input[name="rec-target"]')];
const recordTarget = () => targetInputs().find((input) => input.checked)?.value ?? "live";
try {
  const saved = localStorage.getItem("rec-target");
  targetInputs().forEach((input) => (input.checked = input.value === (saved ?? "live")));
} catch {
  /* storage blocked: start on this computer */
}
targetInputs().forEach((input) =>
  input.addEventListener("change", () => {
    try {
      localStorage.setItem("rec-target", recordTarget());
    } catch {
      /* storage blocked: the choice lasts for this page load */
    }
    // The other mode's news and board list don't apply here.
    setRecStatus("");
    $("rec-boards").innerHTML = "";
    renderRecorder();
  }));

const flashBoards = () => [...boards.values()].filter((board) => board.connected && board.log);
const flashBusy = { upload: false, erase: false };
let recordBusy = false; // between a Record or Stop click and the recording having started or been saved

function renderRecorder() {
  const flash = recordTarget() === "flash";
  targetInputs().forEach((input) => (input.disabled = recorder.active));
  $("session-label").hidden = flash;
  $("flash-hint").hidden = !flash;
  $("upload").hidden = $("erase").hidden = !flash;
  $("flash-join").hidden ||= !flash;
  if (flash) {
    renderFlashRecorder();
    return;
  }
  const connected = [...boards.values()].filter((board) => board.connected && board.info);
  $("record").disabled = recordBusy || (!recorder.active && connected.length === 0);
  $("record").textContent = recorder.active ? "Stop" : "Record";
  $("record").classList.toggle("recording", recorder.active);
  $("session").disabled = recorder.active;
  if (!recorder.active) {
    if (!recordBusy) setIdleRecStatus(connected.length ? "" : NO_BOARD_TEXT);
    return;
  }
  const seconds = Math.floor((Date.now() - recorder.startedAt.getTime()) / 1000);
  $("rec-elapsed").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  $("rec-boards").innerHTML = "";
  for (const member of recorder.members.values()) {
    const { counts } = member.recording;
    const item = document.createElement("li");
    item.textContent = `${member.lastBoard.displayName}: ${counts.imuSamples} samples · ${counts.clockPairs} clock pairs · ${counts.buttonEvents} button edges` +
      (member.board ? "" : " · dropped out, reconnecting…");
    if (!member.board) item.className = "bad-text";
    $("rec-boards").append(item);
  }
}

// ---- recording live, to this computer
// Each board's rows go into the browser's storage (storage.js) every FLUSH_MS and are put
// together into files at Stop, so a recording survives the page closing or crashing (it's offered
// for saving at the next visit) and a long one doesn't fill the page's memory. A board that drops
// out is reconnected and carries on in the same files, the samples it missed counted as lost; a
// board connected after Record joins in.
const FLUSH_MS = 2000;
// The page holds a lock named after its spool while it records, which the browser lets go of when
// the page closes or crashes: a spool nobody holds is a recording to save. Without locks, one not
// written to for ABANDONED_MS is taken for that.
const ABANDONED_MS = 15000;
const spoolLock = (id) => `recording:${id}`;
const spoolReady = openSpool();
const saveRecovery = new SaveRecovery();
spoolReady.then(({ durable }) => { recorder.durable = durable; });

function holdLock(name) {
  let release = () => {};
  navigator.locks?.request(name, () => new Promise((resolve) => (release = resolve)));
  return () => release();
}

const memberOf = (board) => (recorder.active ? recorder.members.get(board.key) : undefined);
// Every part of the recording, for spooling and saving: earlier parts first, then each board's
// current one, so session.json lists a board's parts in order.
const allMembers = () => [...recorder.retired, ...recorder.members.values()];
const isRecording = (board) => memberOf(board)?.board === board;
const gapCounts = (board) => ({ imu: board.imuGaps, envelope: board.envelopeGaps, events: board.eventGaps });
const NO_GAPS = { imu: 0, envelope: 0, events: 0 };

// What session.json says about a board, kept with the spool so a recovered recording has it too.
// A later `part` of a board that restarted has its own folder: its clock began again.
function memberMeta(board, late, part) {
  return {
    folder: part ? `${boardFolder(board)}_part${part}` : boardFolder(board),
    ...(part && { part }),
    board_id: board.boardId,
    name: `nrf-controller-${board.boardId}`,
    label: board.label,
    firmware: board.firmwareVersion,
    ...(board.health && { health: board.health }),
    ...(board.hardwareProfile && { hardware_profile: board.hardwareProfile }),
    imu_rate_hz: board.info.imuRateHz,
    gyro_dps_per_lsb: Math.round(board.info.gyroDpsPerLsb * 1e9) / 1e9,
    accel_g_per_lsb: Math.round(board.info.accelGPerLsb * 1e9) / 1e9,
    mic_rate_hz: board.info.micRateHz,
    envelope_window_samples: board.info.envelopeWindowSamples,
    // What the board corrected samples by: imu.csv's counts are raw, its quaternions corrected.
    ...(board.imuCalibration && {
      imu_calibration: {
        accel_offset_g: board.imuCalibration.accelOffsetG,
        accel_gain: board.imuCalibration.accelGain,
        gyro_gain: board.imuCalibration.gyroGain,
        accel_cross: board.imuCalibration.accelCross,
        gyro_cross: board.imuCalibration.gyroCross,
      },
    }),
    ...(late && { joined: new Date().toISOString() }),
    reconnects: 0,
  };
}

function saveMembers() {
  const members = Object.fromEntries(allMembers().map((member) => [member.spoolKey, member.meta]));
  return recorder.spool.update(recorder.spoolId, { members }).catch(() => { /* written again at the next change */ });
}

// Adds `board` to the running recording: at Record, or when it connects during one (`late`), or as
// a new `part` of it (startPart()). Spooled under the device id, and a later part under its own.
function joinRecording(board, { late = false, part = null } = {}) {
  const member = {
    board, lastBoard: board, recording: new BoardRecording(board.info), meta: memberMeta(board, late, part),
    gaps: { ...NO_GAPS }, gapBase: gapCounts(board), part, spoolKey: part ? `${board.key}#part${part}` : board.key,
  };
  recorder.members.set(board.key, member);
  board.release(member.recording);
  saveMembers();
}

// A member back after restarting (it slept and woke, or reset) carries on in a new part, in a
// folder of its own: its clock and counts began again, so its data can't go on in the old files.
function startPart(member, board) {
  recorder.retired.push(member);
  joinRecording(board, { late: true, part: (member.part ?? 1) + 1 });
}

// A member back after dropping out. connectDevice gave the new connection its recording and last
// sequence numbers, so its gap counts already include what was missed while it was away.
function resumeMember(member, board) {
  member.board = member.lastBoard = board;
  member.gapBase = { ...NO_GAPS };
  member.meta.reconnects++;
  saveMembers();
}

// Stops adding the member's board's data (it dropped out, or the recording stopped).
function detachMember(member) {
  const { board } = member;
  if (!board) return;
  for (const [stream, count] of Object.entries(gapCounts(board))) member.gaps[stream] += count - member.gapBase[stream];
  member.meta.imu_dropped_on_board_since_boot = board.info.imuDropped;
  if (board.health) member.meta.health_at_stop = board.health;
  board.recording = null;
  member.board = null;
}

// Moves the rows added since the last flush into the spool. A failed write is tried again with the
// next one, the rows kept in memory meanwhile.
function flushRecording() {
  recorder.flushing = recorder.flushing.then(async () => {
    const chunks = recorder.unflushed;
    for (const member of allMembers()) {
      for (const [file, text] of Object.entries(member.recording.takePending())) chunks.push({ member: member.spoolKey, file, text });
    }
    if (!chunks.length) return;
    try {
      await recorder.spool.append(recorder.spoolId, chunks);
      recorder.unflushed = [];
      recorder.storageError = false;
    } catch (error) {
      recorder.unflushed = chunks;
      recorder.storageError = true;
      setRecStatus(`Couldn't store the recording in this browser (${error.message}); it's kept in memory meanwhile.`, { bad: true });
    }
  });
  return recorder.flushing;
}

async function startRecording() {
  const folder = await saveFolder(); // asked now, not after the experiment
  const members = [...boards.values()].filter((board) => board.connected && board.info);
  if (!members.length) return;
  const name = safeName((sessionNamed && $("session").value) || timestamp());
  $("session").value = name;
  const { spool, durable } = await spoolReady;
  const startedAt = new Date();
  let record;
  try {
    record = await spool.create({ session: name, started: startedAt.toISOString(), members: {} });
  } catch (error) {
    setRecStatus(`Couldn't start: ${error.message}`, { bad: true });
    return;
  }
  Object.assign(recorder, { active: true, durable, storageError: false, startedAt, members: new Map(), retired: [], spool, spoolId: record.id, unflushed: [], releaseLock: holdLock(spoolLock(record.id)) });
  for (const board of members) joinRecording(board);
  recorder.flushTimer = setInterval(flushRecording, FLUSH_MS);
  offerReplay(null);
  const notes = [folder ? "" : " (files download at Stop)", durable ? "" : " This browser can't keep it if the page closes."];
  setRecStatus(`Recording ${members.length} board${members.length === 1 ? "" : "s"}${notes[0]}.${notes[1]}${clockSourceNote(members)}`);
}

// Several boards are only lined up closely by the radio clock: says so if nothing is a source, or
// if more than one is.
function clockSourceNote(list) {
  if (list.length < 2) return "";
  const connected = [...boards.values()].filter((board) => board.connected);
  const sources = competingClockSources(connected.map((board) => ({ name: board.displayName, clock: board.clock })));
  if (sources.length) {
    return ` ${sources.slice(0, -1).join(", ")} and ${sources.at(-1)} are all set as the clock source (Settings › Clock sync): ` +
      "keep one, or the boards split between them and can't all be lined up closely.";
  }
  const synced = connected.some((board) => board.clock?.role === "source" || board.clock?.state === "synced");
  return synced ? "" : " No clock source is set (Settings › Clock sync), so these boards can only be lined up to ~20 ms.";
}

async function stopRecording() {
  const folder = await saveFolder();
  clearInterval(recorder.flushTimer);
  const stopped = new Date();
  for (const member of recorder.members.values()) {
    if (member.board?.connected) {
      try {
        await member.board.refreshInfo(); // for its count of samples dropped on the board
      } catch {
        /* keep the count from connect */
      }
    }
    detachMember(member);
  }
  recorder.active = false;
  $("rec-elapsed").textContent = "";
  await flushRecording();
  const members = Object.fromEntries(allMembers().map((member) => [member.spoolKey, { ...member.meta, lost_in_recording: member.gaps }]));
  const unflushed = recorder.unflushed;
  try {
    await recorder.spool.update(recorder.spoolId, { stopped: stopped.toISOString(), members });
  } catch {
    /* saved from memory below all the same */
  }
  const record = { id: recorder.spoolId, session: $("session").value, started: recorder.startedAt.toISOString(), stopped: stopped.toISOString(), members };
  recorder.members = new Map();
  recorder.retired = [];
  recorder.unflushed = [];
  recorder.releaseLock();
  setRecStatus("Saving…");
  await saveLiveRecording(record, folder, unflushed);
  $("session").value = timestamp();
  sessionNamed = false;
}

const rowCount = (chunks) => chunks.reduce((count, chunk) => count + chunk.split("\n").length - 1, 0);

/**
 * Puts a spooled recording together into its session folder (or downloads), with session.json,
 * then frees the spool. `extra`: chunks the spool couldn't take. Reports the result in the status.
 */
async function saveLiveRecording(record, folder, extra) {
  const { spool, durable } = await spoolReady;
  const pending = saveRecovery.keep(record, extra);
  const entries = [];
  const saved = [];
  const synced = [];
  const clockSourcesOf = {};
  try {
    for (const [key, meta] of Object.entries(record.members)) {
      const chunksOf = async (file) => [
        ...(await spool.chunks(record.id, key, file)),
        ...pending.extra.filter((chunk) => chunk.member === key && chunk.file === file).map((chunk) => chunk.text),
      ];
      const eventChunks = await chunksOf("events.csv");
      const events = parseEventRows(eventChunks.join(""));
      const counts = { imuSamples: 0, envelopeWindows: 0, buttonEvents: 0, voiceCommands: 0, clockPairs: 0 };
      const countFor = { keyword: "voiceCommands", press: "buttonEvents", release: "buttonEvents" };
      for (const { type } of events) if (countFor[type]) counts[countFor[type]]++;
      for (const file of Object.keys(LIVE_FILES)) {
        const chunks = file === "events.csv" ? eventChunks : await chunksOf(file);
        // Written only when there is something in them: older firmware sends neither.
        if ((file === "temperature.csv" || file === "radio_clock.csv") && !chunks.length) continue;
        if (file === "radio_clock.csv") {
          counts.clockPairs = rowCount(chunks);
          clockSourcesOf[key] = clockSources(chunks.join(""), RADIO_CLOCK_COLUMNS);
        }
        if (file === "imu.csv") counts.imuSamples = rowCount(chunks);
        if (file === "mic_envelope.csv") counts.envelopeWindows = rowCount(chunks);
        entries.push(await saveFile(folder, [record.session, meta.folder], file, liveFileParts(file, chunks, events)));
      }
      saved.push({ ...meta, counts });
      synced.push({ name: meta.label || meta.name, boardId: meta.board_id, clockPairs: counts.clockPairs, clockSources: clockSourcesOf[key] ?? [] });
    }
    const manifest = {
      session: record.session,
      started: record.started,
      stopped: record.stopped ?? new Date(record.updated).toISOString(),
      ...(!record.stopped && { recovered: "the page closed while it recorded; stopped is the last data stored" }),
      format: "docs/data-collection.md",
      boards: saved,
    };
    entries.push(await saveFile(folder, [record.session], "session.json", [JSON.stringify(manifest, null, 2) + "\n"]));
  } catch (error) {
    const kept = !durable || pending.extra.length
      ? "The recording has rows kept only in this tab: keep it open and save again below."
      : "The recording is kept in this browser: save it again below.";
    setRecStatus(`Save failed: ${error.message}. ${kept}`, { bad: true });
    renderRecovery();
    return;
  }
  await spool.remove(record.id).catch(() => {});
  saveRecovery.forget(record.id);
  renderRecovery();

  const where = folder ? `${folder.name}/${record.session}/` : "your downloads";
  const unsynced = unsyncedBoards(synced);
  setRecStatus(unsynced.length
    ? `Saved to ${where}, but ${unsynced.join(", ")} recorded no radio clock pairs: ${unsynced.length === 1 ? "its clock" : "their clocks"} can only be lined up with the others to ~20 ms.`
    : `Saved ${saved.length} board${saved.length === 1 ? "" : "s"} to ${where}.`, { bad: unsynced.length > 0 });
  offerReplay({ entries, folder, session: record.session });
}

// A recording the page didn't get to save (it closed mid-recording, or the save failed), offered
// for saving. A spool still being written to belongs to a recording running in another tab.
let recoverable = null;
async function renderRecovery() {
  const { spool } = await spoolReady;
  let waiting = [];
  let held = null;
  try {
    held = navigator.locks ? new Set((await navigator.locks.query()).held.map((lock) => lock.name)) : null;
    waiting = await spool.list();
  } catch {
    /* failed exports still have their metadata and remaining rows in this tab */
  }
  const abandoned = (record) => (held ? !held.has(spoolLock(record.id)) : Date.now() - record.updated > ABANDONED_MS);
  waiting = saveRecovery.list(waiting).filter((record) => !(recorder.active && record.id === recorder.spoolId) && (record.stopped || abandoned(record)));
  for (const record of waiting.filter((record) => !Object.keys(record.members).length)) spool.remove(record.id).catch(() => {});
  recoverable = waiting.filter((record) => Object.keys(record.members).length).sort((a, b) => b.updated - a.updated)[0] ?? null;
  $("rec-recover").hidden = !recoverable;
  if (!recoverable) return;
  const count = Object.keys(recoverable.members).length;
  const last = new Date(recoverable.updated).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  $("rec-recover-text").textContent = `${recoverable.session} (${count} board${count === 1 ? "" : "s"}) not saved` +
    (recoverable.stopped ? "." : `: the page closed mid-recording, at ${last}.`);
}
renderRecovery();

$("rec-recover-save").addEventListener("click", async () => {
  if (!recoverable) return;
  const folder = await saveFolder();
  const record = recoverable;
  $("rec-recover").hidden = true;
  setRecStatus("Saving…");
  await saveLiveRecording(record, folder);
});
$("rec-recover-discard").addEventListener("click", async () => {
  const record = recoverable;
  if (!record || !confirm(`Discard ${record.session} for good? It can't be got back.`)) return;
  await (await spoolReady).spool.remove(record.id).catch(() => {});
  saveRecovery.forget(record.id);
  renderRecovery();
});

$("record").addEventListener("click", async () => {
  if (recordTarget() === "flash") {
    flashRecordingActive() ? stopFlash() : startFlash();
    return;
  }
  if (recordBusy) return;
  recordBusy = true;
  renderRecorder();
  try {
    await (recorder.active ? stopRecording() : startRecording());
  } finally {
    recordBusy = false;
    renderRecorder();
  }
});

// Leaving mid-recording, mid-upload or mid-update stops it, so the browser asks first.
window.addEventListener("beforeunload", (event) => {
  if (recorder.active || saveRecovery.size || flashBusy.upload || usbFlashing || [...firmwareJobs.values()].some((job) => job.active)) event.preventDefault();
});
// The last rows, in case the page is closing.
window.addEventListener("pagehide", () => recorder.active && flushRecording());

// ---- recording to the boards' flash ------------------------------------------------------
const flashRecordingActive = () => flashBoards().some((board) => board.log.state === "recording");

function renderFlashRecorder() {
  const list = flashBoards();
  const active = flashRecordingActive();
  const busy = flashBusy.upload || flashBusy.erase;
  $("record").disabled = !list.length || busy;
  $("record").textContent = active ? "Stop" : "Record";
  $("record").classList.toggle("recording", active);
  $("upload").disabled = active || busy || !list.some((board) => board.log.usedBytes > 0);
  $("erase").disabled = active || busy || !list.length;
  $("rec-elapsed").textContent = "";
  // Boards connected after Record aren't recording: offered to start them in the same session.
  const idle = active ? list.filter((board) => board.log.state === "idle") : [];
  $("flash-join").hidden = !idle.length;
  $("flash-join").textContent = `Record ${idle.map((board) => board.displayName).join(", ")} too`;
  if (!busy) {
    // A board's flash service attaches a moment after it connects, so an earlier message may be stale.
    const old = [...boards.values()].some((board) => board.connected && !board.log);
    setIdleRecStatus(list.length ? "" : old ? OLD_FIRMWARE_TEXT : NO_BOARD_TEXT);
  }
  $("rec-boards").innerHTML = "";
  for (const board of list) {
    const log = board.log;
    const item = document.createElement("li");
    const used = (log.usedBytes / 1048576).toFixed(log.usedBytes ? 2 : 0);
    item.textContent = `${board.displayName}: ${flashSummary(board)} · ${used} of ${(log.capacityBytes / 1048576).toFixed(0)} MB` +
      (log.droppedBytes ? ` · ${log.droppedBytes} bytes dropped` : "");
    if (log.state === "error" || log.droppedBytes) item.className = "bad-text";
    $("rec-boards").append(item);
  }
}

async function forEachFlashBoard(list, action, verb) {
  const results = await Promise.allSettled(list.map((board) => action(board)));
  const failed = results.flatMap((result, i) => (result.status === "rejected" ? [`${list[i].displayName} (${result.reason.message})`] : []));
  if (failed.length) setRecStatus(`Couldn't ${verb}: ${failed.join(", ")}`, { bad: true });
  return failed.length === 0;
}

async function startFlash() {
  // One tag for every board started together, so uploads group into one session: the start time.
  const tag = Math.floor(Date.now() / 1000);
  setRecStatus("Starting…");
  offerReplay(null);
  if (await forEachFlashBoard(flashBoards(), (board) => board.logStart(tag, Date.now()), "start")) {
    setRecStatus(`Recording on the boards. You can disconnect; they carry on.${clockSourceNote(flashBoards())}`);
  }
}

$("flash-join").addEventListener("click", async () => {
  const list = flashBoards();
  const tag = list.find((board) => board.log.state === "recording")?.log.sessionTag;
  const idle = list.filter((board) => board.log.state === "idle");
  if (!tag || !idle.length) return;
  if (await forEachFlashBoard(idle, (board) => board.logStart(tag, Date.now()), "start")) {
    setRecStatus(`${idle.map((board) => board.displayName).join(", ")} joined the recording.`);
  }
});

async function stopFlash() {
  setRecStatus("Stopping…");
  const recording = flashBoards().filter((board) => board.log.state === "recording");
  const results = await Promise.allSettled(recording.map((board) => board.logStop()));
  const failed = results.filter((result) => result.status === "rejected").length;
  setRecStatus(failed ? `${failed} board(s) didn't stop; try again.` : "Stopped. Upload when you're ready; the recordings stay on the boards until erased.", { bad: failed > 0 });
}

$("erase").addEventListener("click", async () => {
  const list = flashBoards();
  if (!confirm(`Erase the recordings on ${list.length} board${list.length === 1 ? "" : "s"}? Upload them first: this can't be undone.`)) return;
  flashBusy.erase = true;
  setRecStatus("Erasing (up to a minute)…");
  const ok = await forEachFlashBoard(list, (board) => board.logErase(), "erase");
  flashBusy.erase = false;
  for (const board of list) rememberUploaded(board.boardId, null);
  if (ok) setRecStatus("Erasing on the boards; each shows 0% when done.");
});

// What the last upload from each board to this browser read: the log's first recording, to know
// it's still the same log, and how far it got. The next upload reads on from there, so it takes
// only the new recordings and doesn't save the old ones again.
const LOG_HEAD_BYTES = 64;
const uploadedKey = (boardId) => `flash-uploaded:${boardId}`;

function uploadedSoFar(boardId) {
  try {
    const saved = JSON.parse(localStorage.getItem(uploadedKey(boardId)));
    return Number.isInteger(saved?.bytes) && Number.isInteger(saved?.firstTag) ? saved : null;
  } catch {
    return null;
  }
}

function rememberUploaded(boardId, uploaded) {
  try {
    if (uploaded) localStorage.setItem(uploadedKey(boardId), JSON.stringify(uploaded));
    else localStorage.removeItem(uploadedKey(boardId));
  } catch {
    /* storage blocked: the next upload reads the whole log */
  }
}

// The part of the board's log not uploaded yet (all of it unless this browser uploaded from this
// log before): { offset, used, bytes, firstTag }.
async function readNewLog(board, onProgress) {
  const used = board.log.usedBytes;
  const before = uploadedSoFar(board.boardId);
  let offset = 0;
  if (before && before.bytes <= used) {
    const head = await board.logDownload(0, Math.min(used, LOG_HEAD_BYTES));
    if (firstSessionTag(head) === before.firstTag) offset = before.bytes;
  }
  let bytes = await board.logDownload(offset, used - offset, onProgress);
  if (offset && !startsWithSession(bytes)) {
    offset = 0;
    bytes = await board.logDownload(0, used, onProgress);
  }
  return { offset, used, bytes, firstTag: offset ? before.firstTag : firstSessionTag(bytes) };
}

$("upload").addEventListener("click", uploadFlash);

async function uploadFlash() {
  const folder = await saveFolder();
  const list = flashBoards().filter((board) => board.log.usedBytes > 0);
  flashBusy.upload = true;
  offerReplay(null);
  setRecStatus(`Uploading from ${list.length} board${list.length === 1 ? "" : "s"}…`);
  const started = Date.now();
  const results = await Promise.allSettled(list.map(async (board) => {
    board.downloadProgress = 0;
    try {
      const read = await readNewLog(board, (fraction) => (board.downloadProgress = fraction));
      return { board, ...read, ...decodeFlashLog(read.bytes) };
    } finally {
      board.downloadProgress = null;
    }
  }));
  flashBusy.upload = false;

  const uploaded = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
  const failed = results.flatMap((result, i) => (result.status === "rejected" ? [`${list[i].displayName} (${result.reason.message})`] : []));
  try {
    const { names, entries, unsynced } = await saveFlashUploads(uploaded, folder);
    for (const { board, used, firstTag } of uploaded) if (firstTag !== null) rememberUploaded(board.boardId, { firstTag, bytes: used });
    const seconds = Math.round((Date.now() - started) / 1000);
    const problems = uploaded.flatMap(({ board, problems }) => problems.map((problem) => `${board.displayName}: ${problem}`));
    const where = folder ? `${folder.name}/` : "your downloads";
    setRecStatus([
      names.length ? `Saved ${names.length} session${names.length === 1 ? "" : "s"} (${names.join(", ")}) to ${where} in ${seconds} s.`
        : uploaded.length ? "Nothing new on the boards since the last upload." : "",
      unsynced.length ? `No radio clock pairs, so lined up only to ~20 ms: ${unsynced.join(", ")}.` : "",
      failed.length ? `Failed: ${failed.join(", ")}.` : "",
      problems.length ? `Damaged data skipped: ${problems.join("; ")}.` : "",
    ].filter(Boolean).join(" "), { bad: Boolean(failed.length || problems.length || unsynced.length) });
    if (names.length) offerReplay({ entries, folder, session: names.at(-1) });
    notify("Upload finished", failed.length ? `Failed: ${failed.join(", ")}.` : names.length ? `Saved ${names.join(", ")}.` : "Nothing new on the boards.", "upload");
  } catch (error) {
    setRecStatus(`Save failed: ${error.message}`, { bad: true });
    notify("Upload failed", `Saving failed: ${error.message}`, "upload");
  }
}

/**
 * Writes each recording session (boards grouped by start) as a session folder, and each board's
 * raw log as read. Returns the session names, what was saved (for Replay) and the boards that
 * nothing lines their clocks up with (unsyncedBoards()).
 */
async function saveFlashUploads(uploaded, folder) {
  const groups = groupSessions(uploaded.map(({ board, sessions }) => ({ board, sessions })));
  const stamp = timestamp();
  const entries = [];
  const unsynced = [];
  const names = [];
  for (const group of groups) {
    const name = await sessionFolderName(folder, group);
    names.push(name);
    const manifest = {
      session: name,
      source: "flash",
      format: "docs/data-collection.md",
      uploaded: new Date().toISOString(),
      boards: group.boards.map(({ board, session }) => ({
        folder: boardFolder(board),
        board_id: session.start.boardId,
        name: `nrf-controller-${session.start.boardId}`,
        label: board.label,
        firmware: board.firmwareVersion,
        session_tag: session.start.sessionTag,
        host_epoch_ms: session.start.hostEpochMs,
        start_us: session.start.startUs,
        imu_rate_hz: session.start.imuRateHz,
        gyro_dps_per_lsb: Math.round(session.start.gyroDpsPerLsb * 1e9) / 1e9,
        accel_g_per_lsb: Math.round(session.start.accelGPerLsb * 1e9) / 1e9,
        counts: {
          imuSamples: session.imu.length,
          buttonEvents: session.events.filter((e) => e.type === "press" || e.type === "release").length,
          clockPairs: session.clock.length,
        },
        lost_samples: lostSamples(session),
        dropped_bytes: session.end?.droppedBytes ?? null,
        complete: Boolean(session.end),
      })),
    };
    for (const { board, session } of group.boards) {
      for (const [file, text] of Object.entries(flashSessionFiles(session))) entries.push(await saveFile(folder, [name, boardFolder(board)], file, [text]));
    }
    entries.push(await saveFile(folder, [name], "session.json", [JSON.stringify(manifest, null, 2) + "\n"]));
    const synced = group.boards.map(({ board, session }) => ({
      name: board.label || `nrf-controller-${session.start.boardId}`,
      boardId: session.start.boardId,
      clockPairs: session.clock.length,
      clockSources: [...new Set(session.clock.map((pair) => pair.sourceBoard))],
    }));
    for (const boardName of unsyncedBoards(synced)) unsynced.push(`${boardName} in ${name}`);
  }
  // The raw logs too, so nothing is lost if decoding ever needs redoing; named by where they start.
  for (const { board, bytes, offset } of uploaded) {
    if (bytes.length) await saveFile(folder, ["flash_raw"], `${board.boardId}_${stamp}${offset ? `_from${offset}` : ""}.bin`, [bytes]);
  }
  return { names, entries, unsynced };
}

/**
 * The folder to save `group` in: its own name, unless the save folder already has one by that name
 * holding other recordings (holdsSameRecording()), then the name with _2, _3… Uploading the same
 * recording again writes over its folder, as before. Downloads need nothing: the browser renames.
 */
async function sessionFolderName(folder, group) {
  if (!folder) return group.name;
  for (let copy = 1; ; copy++) {
    const name = copy === 1 ? group.name : `${group.name}_${copy}`;
    let existing;
    try {
      existing = await folder.getDirectoryHandle(name);
    } catch {
      return name; // not there yet
    }
    let manifest = null;
    try {
      manifest = JSON.parse(await (await (await existing.getFileHandle("session.json")).getFile()).text());
    } catch {
      /* a folder without a readable session.json isn't one of ours to write over */
    }
    if (manifest && holdsSameRecording(manifest, group)) return name;
  }
}

// ---- lights -------------------------------------------------------------------------------
function currentLedCommand({ off = false } = {}) {
  const hex = $("led-color").value;
  const level = off ? 0 : Number($("led-level").value) / 255;
  const channel = (offset) => parseInt(hex.slice(offset, offset + 2), 16) * level;
  return { red: channel(1), green: channel(3), blue: channel(5) };
}

async function sendLed(options) {
  if (!selected?.connected) return;
  try {
    await selected.setLed(currentLedCommand(options));
  } catch (error) {
    setStatus(`LED write failed: ${error.message}`, { bad: true });
  }
}
// "Off" is a toggle: while lights are off the button reads "On" and restores the controls' values.
let lightsOff = false;
function setLightsOff(off) {
  lightsOff = off;
  $("led-off").textContent = off ? "On" : "Off";
  $("led-off").setAttribute("aria-pressed", String(off));
}
["led-color", "led-level"].forEach((id) =>
  $(id).addEventListener("input", () => {
    setLightsOff(false); // adjusting a control means the user wants light again
    sendLed();
  }));
$("led-off").addEventListener("click", async () => {
  const off = !lightsOff;
  setLightsOff(off);
  await sendLed({ off });
});

// ---- mouse --------------------------------------------------------------------------------
// The board owns these settings (they persist in its flash); the page shows what it notifies back
// rather than what was last asked for, for the selected board.
// Only the clock source can be the pointer; firmware from before the clock sync has no roles.
const canPoint = (board) => !board.clock || board.clock.role === "source";

function renderMouse() {
  const settings = selected?.mouse;
  const toggle = $("mouse-toggle");
  const pointer = Boolean(settings) && canPoint(selected);
  toggle.disabled = !settings;
  toggle.setAttribute("aria-checked", String(pointer && settings.enabled));
  toggle.title = !pointer && settings ? `Click to make ${selected.displayName} the pointer: it becomes the clock source` : settings
    ? `${selected.displayName}'s mouse is ${settings.enabled ? "on" : "off"}: click to switch it ${settings.enabled ? "off" : "on"} (saved on the board)`
    : "Connect a board to switch its mouse on or off";
  $("mouse-speed").disabled = !settings;
  if (!settings) {
    $("mouse-status").textContent = "Switch the mouse off on boards you are only recording, so they don't move your cursor.";
    return;
  }
  if (document.activeElement !== $("mouse-speed")) {
    $("mouse-speed").value = settings.speedPercent;
    $("mouse-speed-value").textContent = `${settings.speedPercent}%`;
  }
  $("mouse-status").textContent = !pointer
    ? "Turn the mouse on to make this board the pointer: it becomes the clock source, the only board that can be."
    : settings.enabled
    ? selected?.hasActuators // firmware that points with the joystick
      ? "The joystick moves the cursor, Left and Right click, Up and Down scroll. Pair it as a mouse to use it."
      : "Turn the board to move the cursor; USER is the left button. Pair it as a mouse to use it."
    : "This board sends no mouse reports. Its data still streams and records.";
}

// ---- IMU ranges ---------------------------------------------------------------------------
// The selected board's full-scale ranges. Fixed while it records (live or to flash) or uploads,
// since a recording's scale is set when it starts.
$("imu-gyro-range").replaceChildren(...GYRO_RANGES_DPS.map((dps) => new Option(`±${dps} °/s`, String(dps))));
$("imu-accel-range").replaceChildren(...ACCEL_RANGES_G.map((g) => new Option(`±${g} g`, String(g))));
let imuRangesBusy = false;

function imuRangesBlocker(board) {
  if (!board?.connected) return "Connect a board to choose its ranges.";
  if (!board.imuRanges) return "This board's firmware runs at ±2000 °/s and ±8 g: update it to choose.";
  if (["recording", "reading", "erasing"].includes(board.log?.state)) return "Fixed while this board records to flash or uploads.";
  if (isRecording(board)) return "Fixed while this board is recording.";
  return null;
}

function renderImuRanges() {
  const board = selected;
  const blocker = imuRangesBlocker(board);
  for (const id of ["imu-gyro-range", "imu-accel-range"]) $(id).disabled = Boolean(blocker) || imuRangesBusy;
  const ranges = board?.imuRanges;
  if (ranges && !imuRangesBusy && ![$("imu-gyro-range"), $("imu-accel-range")].includes(document.activeElement)) {
    $("imu-gyro-range").value = String(ranges.gyroDps);
    $("imu-accel-range").value = String(ranges.accelG);
  }
  if (imuRangesBusy) return;
  const info = board?.info;
  $("imu-ranges-status").textContent = blocker ?? (info
    ? `One count is ${+(info.gyroDpsPerLsb).toPrecision(3)} °/s and ${+(info.accelGPerLsb * 1000).toPrecision(3)} mg; faster or harder motion clips.`
    : "A narrower range resolves smaller motions but clips faster ones.");
}

async function sendImuRanges() {
  const board = selected;
  if (imuRangesBlocker(board)) return;
  // Read before anything redraws the section, which would put the board's current ranges back.
  const ranges = { gyroDps: Number($("imu-gyro-range").value), accelG: Number($("imu-accel-range").value) };
  imuRangesBusy = true;
  $("imu-ranges-status").textContent = "Setting…";
  renderImuRanges();
  try {
    await board.setImuRanges(ranges);
    imuRangesBusy = false;
  } catch (error) {
    imuRangesBusy = false;
    renderImuRanges();
    $("imu-ranges-status").textContent = `Couldn't change the ranges: ${error.message}`;
    return;
  }
  renderImuRanges();
}
for (const id of ["imu-gyro-range", "imu-accel-range"]) $(id).addEventListener("change", sendImuRanges);

async function sendMouseSettings({ enabled = selected?.mouse?.enabled } = {}) {
  if (!selected?.connected || enabled === undefined) return;
  try {
    await selected.setMouse({ enabled, speedPercent: Number($("mouse-speed").value) });
  } catch (error) {
    $("mouse-status").textContent = `Couldn't change the mouse: ${error.message}`;
  }
}
// Turning the mouse on makes the board the pointer, which means the clock source. The old source's
// mouse goes off, so it doesn't start pointing again if it's made the source later.
async function takePointer(board) {
  const connected = [...boards.values()].filter((each) => each.connected);
  if (connected.some(isRecordingBoard)) {
    $("mouse-status").textContent = "Stop the recording first: the pointer is the clock source, which can't move during one.";
    return;
  }
  const previous = connected.filter((each) => each !== board && each.clock?.role === "source" && each.mouse?.enabled);
  await chooseClockSource(board.key);
  await Promise.all(previous.map((each) => each.setMouse({ ...each.mouse, enabled: false }).catch(() => {})));
  await sendMouseSettings({ enabled: true });
}
$("mouse-toggle").addEventListener("click", () => {
  if (selected && !canPoint(selected)) takePointer(selected);
  else sendMouseSettings({ enabled: !selected?.mouse?.enabled });
});
// The label follows the slider as it moves; the board gets the value once it is released, since
// each write is also saved to its flash.
$("mouse-speed").addEventListener("input", () => ($("mouse-speed-value").textContent = `${$("mouse-speed").value}%`));
$("mouse-speed").addEventListener("change", () => sendMouseSettings());

// ---- syncing settings -----------------------------------------------------------------------
// Copies the selected board's settings to every other connected board (settings-sync.js).
let settingsSyncing = false;

$("settings-sync").addEventListener("click", async () => {
  const from = selected;
  const others = [...boards.values()].filter((board) => board.connected && board !== from);
  if (!from?.connected || !others.length) return;
  settingsSyncing = true;
  $("settings-sync").disabled = true;
  $("settings-sync-status").textContent = "Syncing…";
  const results = await Promise.all(others.map(async (board) => ({ board, ...(await syncBoard(from, board, { blocker: imuRangesBlocker })) })));
  settingsSyncing = false;
  const problems = results.flatMap(({ board, skipped, failed }) => [...failed, ...skipped].map((text) => `${board.displayName}: ${text}`));
  const changed = results.reduce((sum, { changed }) => sum + changed.length, 0);
  const summary = changed ? `${from.displayName}'s settings copied to ${others.length} board${others.length === 1 ? "" : "s"}.` : "Already in sync.";
  $("settings-sync-status").textContent = problems.length ? `${summary} Not copied: ${problems.join("; ")}.` : summary;
  $("settings-sync-status").className = problems.length ? "bad-text" : "muted";
  renderBoards();
});

// ---- radio clock sync ---------------------------------------------------------------------
// One connected board is the clock source; choosing it here makes it the source and every other
// connected board a listener (src/clock_sync/). The choice is saved on each board.
const CLOCK_STATE_TEXT = { searching: "listening for a source", broadcasting: "broadcasting", failed: "radio refused: see its log" };

function boardNameById(boardId) {
  const board = [...boards.values()].find((b) => b.info?.boardId === boardId);
  return board ? board.displayName : `nrf-controller-${boardId}`;
}

function clockText(board) {
  if (!board.clock) return { text: "firmware too old for clock sync", bad: false };
  const { role, state, sourceBoard } = board.clock;
  if (role === "source") return { text: `source, ${CLOCK_STATE_TEXT[state] ?? state}`, bad: state === "failed" };
  if (state === "synced") return { text: `synced to ${boardNameById(sourceBoard)} · ${board.clockPairs} pairs`, bad: false };
  return { text: CLOCK_STATE_TEXT[state] ?? state, bad: state === "failed" };
}

function renderClock() {
  const capable = [...boards.values()].filter((board) => board.connected && board.clock);
  const sources = capable.filter((board) => board.clock.role === "source");
  const select = $("clock-source");
  if (document.activeElement !== select) {
    const options = [new Option(capable.length ? "None" : "No board with clock sync", "")];
    for (const board of capable) options.push(new Option(board.displayName, board.key));
    if (select.options.length !== options.length || [...select.options].some((o, i) => o.value !== options[i].value || o.text !== options[i].text)) {
      select.replaceChildren(...options);
    }
    select.value = sources.length === 1 ? sources[0].key : "";
  }
  select.disabled = capable.length === 0;
  const items = [...boards.values()].filter((board) => board.connected).map((board) => {
    const { text, bad } = clockText(board);
    const item = document.createElement("li");
    item.classList.toggle("bad", bad);
    item.append(Object.assign(document.createElement("span"), { textContent: board.displayName }), Object.assign(document.createElement("span"), { textContent: text }));
    return item;
  });
  if (sources.length > 1) {
    const warning = Object.assign(document.createElement("li"), { className: "bad", textContent: "More than one source: choose one again" });
    items.unshift(warning);
  }
  $("clock-boards").replaceChildren(...items);
}

// Shown at once (the 250 ms redraw would otherwise put the old role back until the board reports),
// and put back if the board refuses.
async function setClockRole(board, role) {
  const before = board.clock;
  board.clock = { ...before, role };
  try {
    await board.setClockRole(role);
  } catch (error) {
    board.clock = before;
    setStatus(`${board.displayName}: couldn't set its clock role (${error.message})`, { bad: true });
  }
}

const isRecordingBoard = (board) => isRecording(board) || ["recording", "reading", "erasing"].includes(board.log?.state);

// One board on its own is the source and pointer (clock-roles.js), once the boards have stopped
// arriving: a page reconnecting several would otherwise promote whichever came back first.
const CLOCK_SETTLE_MS = 3000;
const CLOCK_SETTLE_RECONNECTING_MS = 20000; // others are on their way back, or asleep
let clockNoneChosen = false;
let clockBoardKeys = "";
let clockBoardsChanged = 0;
let clockRolesBusy = false;

async function settleClockRoles() {
  const capable = [...boards.values()].filter((board) => board.connected && board.clock);
  const keys = capable.map((board) => board.key).join();
  const now = performance.now();
  if (keys !== clockBoardKeys) {
    clockBoardKeys = keys;
    clockBoardsChanged = now;
  }
  if (clockRolesBusy || now - clockBoardsChanged < (reconnecting.size ? CLOCK_SETTLE_RECONNECTING_MS : CLOCK_SETTLE_MS)) return;
  const changes = clockRoleChanges(capable, { isBusy: isRecordingBoard, noneChosen: clockNoneChosen });
  if (!changes.length) return;
  clockRolesBusy = true;
  // Listeners first, so there is never a moment with two sources broadcasting.
  for (const { board, role } of changes) await setClockRole(board, role);
  clockRolesBusy = false;
  const promoted = changes.find(({ role }) => role === "source")?.board;
  setStatus(promoted ? `${promoted.displayName} is on its own, so it's now the clock source and pointer` : `${changes[0].board.displayName} is now a listener: only one board can be the source`);
}

async function chooseClockSource(chosen) {
  clockNoneChosen = chosen === "";
  const capable = [...boards.values()].filter((board) => board.connected && board.clock);
  // Listeners first, so there is never a moment with two sources broadcasting.
  const order = [...capable.filter((board) => board.key !== chosen), ...capable.filter((board) => board.key === chosen)];
  for (const board of order) await setClockRole(board, board.key === chosen ? "source" : "listener");
}

$("clock-source").addEventListener("change", async () => {
  await chooseClockSource($("clock-source").value);
  $("clock-source").blur();
});

// ---- wake on motion (the selected board) ----------------------------------------------------
function renderMotionWake() {
  const board = selected;
  const wake = board?.connected ? board.motionWake : null;
  const toggle = $("motion-wake");
  toggle.disabled = wake === null;
  toggle.setAttribute("aria-checked", String(Boolean(wake)));
  toggle.title = wake === null
    ? board?.connected ? "This board's firmware can't wake on motion: update it" : "Connect a board to choose"
    : `Click to switch it ${wake ? "off" : "on"} for ${board.displayName} (saved on the board)`;
  $("motion-wake-status").textContent = wake
    ? "On: picking the board up wakes it, as a USER press does. Its IMU stays powered while it sleeps (a few µA)."
    : "Off: only a USER press wakes a sleeping board.";
}

// Shown at once and put back if the board refuses, so the redraw doesn't flip it back meanwhile.
$("motion-wake").addEventListener("click", async () => {
  const board = selected;
  if (!board?.connected || board.motionWake === null) return;
  const before = board.motionWake;
  board.motionWake = !before;
  renderMotionWake();
  try {
    await board.setMotionWake(!before);
  } catch (error) {
    board.motionWake = before;
    setStatus(`${board.displayName}: couldn't change wake on motion (${error.message})`, { bad: true });
  }
  renderMotionWake();
});

// ---- IMU calibration (the selected board; calibrate-view.js has the dialog) -------------------
function renderImuCalibration() {
  const board = selected;
  const cal = board?.connected ? board.imuCalibration : null;
  $("imu-cal-open").disabled = !cal;
  $("imu-cal-clear").disabled = !cal || isUncalibrated(cal);
  if (!board?.connected) $("imu-cal-status").textContent = "Connect a board to calibrate it.";
  else if (!cal) $("imu-cal-status").textContent = "This board's firmware can't: update it.";
  else $("imu-cal-status").textContent = describeCalibration(cal);
}

$("imu-cal-clear").addEventListener("click", async () => {
  const board = selected;
  if (!board?.connected || !confirm(`Clear ${board.displayName}'s IMU calibration? It goes back to the sensor's own readings.`)) return;
  try {
    await board.setImuCalibration(UNCALIBRATED);
    setStatus(`${board.displayName}: IMU calibration cleared`);
  } catch (error) {
    setStatus(`${board.displayName}: couldn't clear the calibration (${error.message})`, { bad: true });
  }
  renderImuCalibration();
});

// ---- thermometer calibration (the selected board) ---------------------------------------------
const formatDegrees = (celsius) => `${celsius.toFixed(1)} °C`;

function renderThermometer() {
  const board = selected;
  const offset = board?.connected ? board.temperatureOffsetC : null;
  const reading = board?.connected ? board.temperatureC : null;
  $("thermometer-reference").disabled = offset === null;
  $("thermometer-set").disabled = offset === null || reading === null;
  $("thermometer-clear").disabled = !offset;
  if (!board?.connected) $("thermometer-status").textContent = "Connect a board to calibrate it.";
  else if (offset === null) $("thermometer-status").textContent = "This board's firmware can't: update it.";
  else if (reading === null) $("thermometer-status").textContent = "Waiting for the board's temperature…";
  else if (!offset) $("thermometer-status").textContent = `Not calibrated: the sensor reads ${formatDegrees(reading)}.`;
  else {
    const sign = offset > 0 ? "+" : "−";
    $("thermometer-status").textContent = `Sensor ${formatDegrees(reading)} ${sign} ${Math.abs(offset).toFixed(2)}, shown as ${formatDegrees(reading + offset)}.`;
  }
}

async function setTemperatureOffset(board, offsetC) {
  try {
    await board.setTemperatureOffset(offsetC);
    setStatus(`${board.displayName}: temperature offset now ${board.temperatureOffsetC.toFixed(2)} °C`);
  } catch (error) {
    setStatus(`${board.displayName}: couldn't change the temperature offset (${error.message})`, { bad: true });
  }
  renderThermometer();
}

$("thermometer-set").addEventListener("click", () => {
  const board = selected;
  const entered = $("thermometer-reference").value.trim().replace(",", ".");
  const thermometerC = entered ? Number(entered) : NaN;
  if (!board?.connected || board.temperatureC === null) return;
  if (encodeTemperatureOffset(thermometerC - board.temperatureC) === null) {
    setStatus(`${board.displayName}: enter what the thermometer reads, within 30 °C of the sensor`, { bad: true });
    return;
  }
  setTemperatureOffset(board, thermometerC - board.temperatureC);
});
$("thermometer-clear").addEventListener("click", () => {
  if (selected?.connected) setTemperatureOffset(selected, 0);
});

// ---- firmware updates ---------------------------------------------------------------------
// The board side is MCUboot + MCUmgr (src/dfu/); dfu.js has the sequence. A board restarts into
// the new image, so the page reconnects to it and checks that it kept the image rather than
// rolling back. Jobs are kept by device id, since each reconnect makes a new Board.
const RECONNECT_DEADLINE_MS = 90000;
const CONNECT_ATTEMPT_MS = 20000;
const firmwareJobs = new Map();
let firmwareImage = null; // { name, bytes, image }

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The dialog: a drop zone (or file picker) for the image and a row per board to tick. Opening it
// ticks every board that can take the update. A .bin dropped anywhere on the page opens it too.
const fwChosen = new Set(); // device ids ticked
const fwRows = new Map(); // device id -> its <li> in the dialog, kept so a tick survives redraws

function openFirmwareDialog() {
  if (window.P4_CENTRAL_WORKSPACE && !document.documentElement.hasAttribute("data-central-firmware")) {
    document.dispatchEvent(new CustomEvent("p4-open-controller-updates", {bubbles: true, composed: true, detail: {deviceKey: selected ? `nrf:bluetooth:${selected.key}` : null}}));
    return;
  }
  fwChosen.clear();
  for (const board of boards.values()) if (board.connected && !updateBlocker(board)) fwChosen.add(board.key);
  renderFirmware();
  showFirmwareRoute(firmwareRoute());
  if (!$("fw-dialog").open) {
    if (document.documentElement.hasAttribute("data-central-firmware")) $("fw-dialog").show();
    else $("fw-dialog").showModal();
  }
}
$("fw-open").addEventListener("click", openFirmwareDialog);
$("fw-close").addEventListener("click", () => $("fw-dialog").close());
closeOnBackdropClick($("fw-dialog"));
closeOnBackdropClick($("cal-dialog"));
closeOnBackdropClick($("act-dialog"));
closeOnBackdropClick($("joy-dialog"));

// The dialog's Bluetooth / USB cable toggle.
const firmwareRoute = () => $("fw-route").querySelector("input:checked").value;

function showFirmwareRoute(route) {
  $("fw-bluetooth").hidden = route !== "bluetooth";
  $("fw-usb").hidden = route !== "usb";
  if (route === "usb") prepareUsbFlash();
}
$("fw-route").addEventListener("change", () => showFirmwareRoute(firmwareRoute()));

// A click outside a dialog closes it, as one outside the settings drawer closes that; the drawer
// stays open under it (its own handler leaves it alone while a dialog is open). Both ends of the
// click must be outside, so a text selection dragged out of the dialog doesn't close it.
function closeOnBackdropClick(dialog) {
  if (window.P4_CENTRAL_WORKSPACE && window.P4Dismiss) return;
  const outside = (event) => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  };
  let pressedOutside = null;
  dialog.addEventListener("pointerdown", (event) => (pressedOutside = event.isPrimary !== false && event.button === 0 && outside(event) ? event.pointerId : null));
  dialog.addEventListener("pointerup", (event) => {
    const pressed = pressedOutside; pressedOutside = null;
    if (dialog.open && pressed !== null && pressed === event.pointerId && outside(event)) dialog.close();
  });
  dialog.addEventListener("pointercancel", () => { pressedOutside = null; });
}

async function takeImageFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    firmwareImage = { name: file.name, bytes, image: parseMcubootImage(bytes) };
    setFirmwareStatus("");
  } catch (error) {
    firmwareImage = null;
    setFirmwareStatus(`${file.name}: ${error.message}`, { bad: true });
  }
  renderFirmware();
}
$("fw-file").addEventListener("change", () => {
  const file = $("fw-file").files[0];
  $("fw-file").value = "";
  if (file) takeImageFile(file);
});

// A file dragged over the page would otherwise make the browser open it in place of the page.
const draggingFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
window.addEventListener("dragover", (event) => draggingFiles(event) && event.preventDefault());
window.addEventListener("drop", (event) => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  $("fw-drop").classList.remove("over");
  $("usb-drop").classList.remove("over");
  if ($("fw-dialog").open && firmwareRoute() === "usb") {
    takeUsbFiles([...event.dataTransfer.files]);
    return;
  }
  // A recording (a session's folder, or its .csv and .json files) opens in Replay instead.
  if (!$("fw-dialog").open && openDroppedRecording(event.dataTransfer)) {
    showReplay(true);
    return;
  }
  const file = event.dataTransfer.files[0];
  if (!file) return;
  if (!$("fw-dialog").open) openFirmwareDialog();
  takeImageFile(file);
});
$("fw-drop").addEventListener("dragover", (event) => draggingFiles(event) && $("fw-drop").classList.add("over"));
$("fw-drop").addEventListener("dragleave", () => $("fw-drop").classList.remove("over"));

function setFirmwareStatus(text, { bad = false } = {}) {
  $("fw-status").textContent = text;
  $("fw-status").classList.toggle("bad-text", bad);
}

// Why `board` can't be updated right now, or null if it can.
function updateBlocker(board) {
  return controllerUpdateBlocker(board, {recording: isRecording(board), updating: !!firmwareJobs.get(board.key)?.active});
}

function firmwareRow(key) {
  let row = fwRows.get(key);
  if (row) return row;
  row = document.createElement("li");
  row.innerHTML = `<label><input type="checkbox"> <span class="name"></span></label><span class="state"></span>
    <div class="bar" role="progressbar" aria-label="Upload" aria-valuemin="0" aria-valuemax="100" hidden><i></i></div>`;
  row.querySelector("input").addEventListener("change", (event) => {
    if (event.target.checked) fwChosen.add(key);
    else fwChosen.delete(key);
    renderFirmware();
  });
  fwRows.set(key, row);
  $("fw-targets").append(row);
  return row;
}

function renderFirmware() {
  if (window.P4_CENTRAL_WORKSPACE) {
    const busy = usbFlashing || [...firmwareJobs.values()].some((job) => job.active);
    $("fw-route").querySelectorAll("input").forEach((input) => { input.disabled = busy; });
    if ($("central-fw-connect")) $("central-fw-connect").disabled = busy;
  }
  const image = firmwareImage?.image;
  $("fw-image").textContent = image ? `${firmwareImage.name} · v${image.versionText} · ${(firmwareImage.bytes.length / 1024).toFixed(0)} KB` : "No image chosen";

  // Connected boards, and boards away restarting into new firmware.
  const targets = new Map([...boards.values()].filter((board) => board.connected).map((board) => [board.key, board]));
  for (const key of firmwareJobs.keys()) if (!targets.has(key)) targets.set(key, null);
  for (const [key, row] of fwRows) {
    if (!targets.has(key)) {
      row.remove();
      fwRows.delete(key);
    }
  }
  let ready = 0;
  for (const [key, board] of targets) {
    const row = firmwareRow(key);
    const job = firmwareJobs.get(key);
    const blocker = board ? updateBlocker(board) : "updating";
    const input = row.querySelector("input");
    input.disabled = Boolean(blocker);
    input.checked = !blocker && fwChosen.has(key);
    if (input.checked) ready++;
    row.querySelector(".name").textContent = board ? `${board.displayName} · v${board.firmwareVersion || "?"}` : job.name;
    row.querySelector(".state").textContent = job?.text ?? blocker ?? "";
    row.classList.toggle("failed", Boolean(job?.bad));
    const bar = row.querySelector(".bar");
    bar.hidden = !job?.active;
    if (job?.active) {
      const percent = Math.round((job.stage === "uploading" ? job.progress : 1) * 100);
      bar.querySelector("i").style.width = `${percent}%`;
      bar.setAttribute("aria-valuenow", String(percent));
    }
  }
  $("fw-empty").hidden = targets.size > 0;
  $("fw-cancel").hidden = cancelableJobs().length === 0;
  $("fw-update").disabled = !image || ready === 0;
  $("fw-update").textContent = ready > 1 ? `Update ${ready} boards` : "Update";
  centralFirmware?.publish();
}

// Jobs still uploading: once a board is told to start the new image, it's past canceling.
function cancelableJobs() {
  return [...firmwareJobs.values()].filter((job) => job.active && job.stage === "uploading" && !job.cancel.signal.aborted);
}

function setJob(key, fields) {
  const job = Object.assign(firmwareJobs.get(key) ?? {}, fields);
  firmwareJobs.set(key, job);
  renderFirmware();
  return job;
}

// Tries to reconnect until the deadline: the board is gone for the reset, MCUboot's swap and boot.
async function reconnect(device, key) {
  const deadline = Date.now() + RECONNECT_DEADLINE_MS;
  let lastError = null;
  for (let attempt = 1; Date.now() < deadline; attempt++) {
    setJob(key, { text: attempt === 1 ? "reconnecting…" : `reconnecting (attempt ${attempt})…` });
    try {
      return await connectWithin(device, CONNECT_ATTEMPT_MS);
    } catch (error) {
      lastError = error;
      console.warn(`Reconnect attempt ${attempt} after the update failed:`, error);
      await sleepMs(RECONNECT_PAUSE_MS);
    }
  }
  const why = lastError ? ` (last try: ${lastError.name}: ${lastError.message})` : "";
  throw new Error(`the board didn't come back${why}: check it over USB (task monitor)`);
}

async function updateBoard(board) {
  const { name: imageName, bytes, image } = firmwareImage;
  const { device, key } = board;
  const name = board.displayName;
  const cancel = new AbortController();
  setJob(key, { name, version: image.versionText, active: true, bad: false, stage: "uploading", progress: 0, text: "starting…", cancel });
  try {
    const result = await board.updateFirmware(bytes, {
      signal: cancel.signal,
      onStage: (stage) => setJob(key, { stage, text: stage === "restarting" ? "restarting…" : "uploading 0%" }),
      onProgress: (progress) => setJob(key, { progress, text: `uploading ${Math.round(progress * 100)}%` }),
    });
    if (result.alreadyRunning) {
      setJob(key, { active: false, stage: "done", text: `already runs v${image.versionText}` });
      return;
    }
    // MCUboot is still swapping when the first attempt starts; the retries cover it.
    await sleepMs(3000);
    const fresh = await reconnect(device, key);
    setJob(key, { stage: "verifying", text: "checking…" });
    const verdict = await awaitConfirmation(() => fresh.verifyFirmware(image), {
      sleep: sleepMs,
      onWait: (left) => setJob(key, { stage: "verifying", text: `running its self-check (${left} s)…` }),
    });
    if (!verdict.ok) throw new Error(verdict.reason);
    setJob(key, { active: false, stage: "done", name: fresh.displayName, text: `✓ running v${image.versionText}` });
    setStatus(`${fresh.displayName} updated to v${image.versionText}`);
    notify(`${fresh.displayName} updated`, `Running v${image.versionText}.`, `${key}:firmware`);
    keepUpdatedFirmware({ name: imageName, bytes }).catch(() => {}); // the USB rescue images; not the update's business
    if (!selected) select(fresh);
  } catch (error) {
    if (cancel.signal.aborted && error.name === "AbortError") {
      setJob(key, { active: false, stage: "canceled", text: `canceled: still runs v${board.firmwareVersion || "?"}` });
      return "canceled";
    }
    setJob(key, { active: false, stage: "failed", bad: true, text: `failed: ${error.message}` });
    setStatus(`${name}: firmware update failed`, { bad: true });
    notify(`${name}: firmware update failed`, error.message, `${key}:firmware`);
    throw error;
  }
}

async function updateBoards(list) {
  setFirmwareStatus(`Keep ${list.length === 1 ? "the board" : "the boards"} close and this page open.`);
  const results = await Promise.allSettled(list.map(updateBoard));
  const failed = results.filter((result) => result.status === "rejected").length;
  const canceled = results.filter((result) => result.value === "canceled").length;
  const text = failed ? `${failed} of ${list.length} update${list.length === 1 ? "" : "s"} failed: see above.`
    : canceled === list.length ? "Canceled." : canceled ? `Done, ${canceled} canceled.` : "Done.";
  setFirmwareStatus(text, { bad: failed > 0 });
}

$("fw-cancel").addEventListener("click", () => {
  for (const job of cancelableJobs()) {
    job.cancel.abort();
    job.text = "canceling…";
  }
  renderFirmware();
});

$("fw-update").addEventListener("click", () => {
  const list = [...boards.values()].filter((board) => board.connected && fwChosen.has(board.key) && !updateBlocker(board));
  if (firmwareImage && list.length) updateBoards(list);
});

// ---- flashing over USB --------------------------------------------------------------------
// For a board with no firmware yet, or firmware too old for Bluetooth updates: the page drives
// the board's own USB programmer over WebUSB (swd.js) and writes MCUboot and the signed firmware
// as `task flash` does, on a chip it erases first (usbflash.js). One board at a time.
const usbImages = { bootloader: null, firmware: null };
let usbKeyCheck = null; // "match", "mismatch" or "unknown" once both images are in
let usbFlashing = false;
let usbFilesLoading = false, usbFileEpoch = 0;
const USB_STAGE_TEXT = { connecting: "connecting…", erasing: "erasing the chip…", writing: "writing", verifying: "checking", restarting: "restarting…" };

// The last pair that flashed a board is kept in this browser (storage.js, never the published
// page), and the dialog starts with it, so a board that needs rescuing doesn't wait on finding
// the files. A Bluetooth update that boots and confirms moves the kept firmware on to its
// version, if the kept MCUboot trusts its key, so the pair stays the current firmware.
const USB_IMAGES_KEY = "usb-images";
let keptUsbImages = null; // { bootloader, firmware, saved } or null

async function restoreUsbImages() {
  const kept = await kvGet(USB_IMAGES_KEY);
  if (!kept) return;
  try {
    keptUsbImages = {
      bootloader: readImageFile(kept.bootloader.name, kept.bootloader.bytes),
      firmware: readImageFile(kept.firmware.name, kept.firmware.bytes),
      saved: kept.saved,
    };
  } catch {
    keptUsbImages = null; // unreadable: as if none were kept
  }
}
const usbImagesRestored = restoreUsbImages();

async function keepUsbImages(bootloader, firmware) {
  keptUsbImages = { bootloader, firmware, saved: new Date().toISOString() };
  const stored = (image) => ({ name: image.name, bytes: image.bytes });
  await kvSet(USB_IMAGES_KEY, { bootloader: stored(bootloader), firmware: stored(firmware), saved: keptUsbImages.saved });
}

// After a Bluetooth update has confirmed: the kept firmware becomes that image.
async function keepUpdatedFirmware({ name, bytes }) {
  await usbImagesRestored;
  if (!keptUsbImages) return;
  const firmware = readImageFile(name, bytes);
  if ((await signingKeyCheck(keptUsbImages.bootloader, firmware)) !== "match") return;
  if (!usbFlashing && !usbFilesLoading && usbImages.firmware === keptUsbImages.firmware) usbImages.firmware = firmware;
  await keepUsbImages(keptUsbImages.bootloader, firmware);
  renderUsbFlash();
}

async function prepareUsbFlash() {
  const epoch = usbFileEpoch;
  await usbImagesRestored;
  if (usbFlashing || usbFilesLoading || epoch !== usbFileEpoch) return;
  if (keptUsbImages && !usbImages.bootloader && !usbImages.firmware) {
    const pair = { bootloader: keptUsbImages.bootloader, firmware: keptUsbImages.firmware };
    const check = await signingKeyCheck(pair.bootloader, pair.firmware);
    if (usbFlashing || usbFilesLoading || epoch !== usbFileEpoch) return;
    Object.assign(usbImages, pair); usbKeyCheck = check;
  }
  renderUsbFlash();
}
$("usb-file").addEventListener("change", () => {
  const files = [...$("usb-file").files];
  $("usb-file").value = "";
  takeUsbFiles(files);
});
$("usb-drop").addEventListener("dragover", (event) => draggingFiles(event) && $("usb-drop").classList.add("over"));
$("usb-drop").addEventListener("dragleave", () => $("usb-drop").classList.remove("over"));

function setUsbStatus(text, { bad = false } = {}) {
  $("usb-status").textContent = text;
  $("usb-status").classList.toggle("bad-text", bad);
}

// Each file is sorted by what it holds, so the two can come in either order, or together.
async function takeUsbFiles(files) {
  if (usbFlashing) return;
  const epoch = ++usbFileEpoch, next = {...usbImages};
  usbFilesLoading = true; renderUsbFlash(); setUsbStatus("Checking USB firmware files…");
  try {
    for (const file of files) {
      const picked = readImageFile(file.name, new Uint8Array(await file.arrayBuffer()));
      if (epoch !== usbFileEpoch || usbFlashing) return;
      next[picked.kind] = picked;
    }
    const check = next.bootloader && next.firmware ? await signingKeyCheck(next.bootloader, next.firmware) : null;
    if (epoch !== usbFileEpoch || usbFlashing) return;
    Object.assign(usbImages, next); usbKeyCheck = check;
    setUsbStatus("");
  } catch (error) {
    if (epoch === usbFileEpoch && !usbFlashing) setUsbStatus(error.message, { bad: true });
  } finally {
    if (epoch === usbFileEpoch) { usbFilesLoading = false; renderUsbFlash(); }
  }
}

function renderUsbFlash() {
  const { bootloader, firmware } = usbImages;
  const kb = (bytes) => `${(bytes.length / 1024).toFixed(0)} KB`;
  const kept = (image) => (image === keptUsbImages?.[image.kind] ? ` · kept in this browser ${keptUsbImages.saved.slice(0, 10)}` : "");
  $("usb-bootloader").textContent = `MCUboot: ${bootloader ? `${bootloader.name} · ${kb(bootloader.bytes)}${kept(bootloader)}` : "not chosen"}`;
  $("usb-firmware").textContent = `Firmware: ${firmware ? `${firmware.name} · v${firmware.image.versionText} · ${kb(firmware.bytes)}${kept(firmware)}` : "not chosen"}`;
  $("usb-key").hidden = !usbKeyCheck;
  $("usb-key").textContent = {
    match: "✓ Signed with the key this MCUboot trusts",
    mismatch: "This MCUboot won't boot this firmware: they're signed with different keys. Take both from the same build or release.",
    unknown: "Couldn't check the signing key: take both from the same build or release.",
  }[usbKeyCheck] ?? "";
  $("usb-key").classList.toggle("bad-text", usbKeyCheck === "mismatch");
  if (!navigator.usb) setUsbStatus("This browser has no WebUSB: use Chrome or Edge.", { bad: true });
  $("usb-file").disabled = usbFlashing || usbFilesLoading;
  $("usb-drop").setAttribute("aria-disabled", String(usbFlashing || usbFilesLoading));
  $("usb-flash").disabled = !navigator.usb || usbFlashing || usbFilesLoading || !bootloader || !firmware || usbKeyCheck === "mismatch";
  centralFirmware?.publish();
}

function showUsbProgress(stage, fraction) {
  const percent = Math.round(fraction * 100);
  const counted = stage === "writing" || stage === "verifying";
  setUsbStatus(counted ? `${USB_STAGE_TEXT[stage]} ${percent}%` : USB_STAGE_TEXT[stage]);
  $("usb-bar").hidden = false;
  $("usb-bar").querySelector("i").style.width = `${counted ? percent : stage === "restarting" ? 100 : 0}%`;
  $("usb-bar").setAttribute("aria-valuenow", String(counted ? percent : 0));
}

$("usb-flash").addEventListener("click", async () => {
  if (usbFlashing || usbFilesLoading || !usbImages.bootloader || !usbImages.firmware || usbKeyCheck === "mismatch") return;
  const pair = Object.freeze({bootloader: usbImages.bootloader, firmware: usbImages.firmware});
  usbFlashing = true;
  ++usbFileEpoch;
  renderUsbFlash();
  renderFirmware();
  $("usb-repair").hidden = true;
  let transport = null;
  let stage = "connecting";
  let picker = true;
  try {
    let device = centralFirmware?.selectedProbe();
    setUsbStatus(device ? "Connecting USB programmer…" : "Choose the controller’s USB programmer…");
    if (!device) device = await navigator.usb.requestDevice({ filters: [PROBE_FILTER] });
    picker = false;
    transport = await openProbe(device);
    const { boardId, wasLocked } = await flashOverUsb(new Nrf54lm20a(new Dap(transport)), pair, {
      onStage: (next) => showUsbProgress((stage = next), 0),
      onProgress: (fraction) => showUsbProgress(stage, fraction),
    });
    const name = `nrf-controller-${boardId}`;
    setUsbStatus(`✓ ${name}: v${pair.firmware.image.versionText} written and read back${wasLocked ? " (the erase unlocked it)" : ""}. Reconnect over Bluetooth to verify the running firmware.`);
    $("usb-repair").hidden = false;
    setStatus(`${name} flashed over USB: pair it over Bluetooth again. Until it has been unplugged (and any battery disconnected) once, it wakes straight back up from sleep`);
    await keepUsbImages(pair.bootloader, pair.firmware);
    renderUsbFlash();
  } catch (error) {
    if (picker && (error.name === "NotFoundError" || error.name === "AbortError")) setUsbStatus("USB connection cancelled. No firmware was written.");
    else setUsbStatus(`Failed: ${error.message}`, { bad: true });
  } finally {
    await transport?.close().catch(() => {});
    $("usb-bar").hidden = true;
    usbFlashing = false;
    renderUsbFlash();
    renderFirmware();
  }
});

// ---- latency ------------------------------------------------------------------------------
// The board measures (see src/latency/latency_probe.h) and notifies its results about once a
// second; the page only shows them. All results count from the last Reset.
function setLatencyStatus(text, { bad = false } = {}) {
  $("latency-status").textContent = text;
  $("latency-status").classList.toggle("bad-text", bad);
}

function renderLatency() {
  const report = selected?.latency;
  $("latency-reset").disabled = !selected?.connected;
  $("latency-copy").disabled = !report?.reports;
  const empty = !report || report.reports === 0;
  const { tiles, lines } = report ? describeLatency(report) : { tiles: [], lines: [] };
  [...$("latency-tiles").children].forEach((tile, i) => (tile.lastElementChild.textContent = empty ? "–" : tiles[i][1]));
  $("latency-lines").innerHTML = empty ? "" : lines.map((line) => `<li>${line}</li>`).join("");
  if (!selected) setLatencyStatus("Connect to measure.");
  else if (empty) setLatencyStatus("No mouse reports yet: pair the board as a mouse and move it.");
  else setLatencyStatus("");
}

$("latency-reset").addEventListener("click", async () => {
  try {
    await selected?.resetLatency();
  } catch (error) {
    setLatencyStatus(`Couldn't reset: ${error.message}`, { bad: true });
  }
});

$("latency-copy").addEventListener("click", async () => {
  const report = selected?.latency;
  if (!report) return;
  const row = resultRow(report, {
    date: new Date().toISOString().slice(0, 10),
    firmware: selected.firmwareVersion || "?",
    host: "(fill in)",
  });
  try {
    await navigator.clipboard.writeText(row);
    setLatencyStatus("Copied: paste it into the results table in docs/latency-bench-test.md.");
  } catch (error) {
    setLatencyStatus(`Couldn't copy: ${error.message}`, { bad: true });
  }
});

// ---- replay -------------------------------------------------------------------------------
// The Replay key swaps the live panels for a recorded session read back from its folder
// (replay-view.js). Boards stay connected and recordings carry on underneath.
initReplay({ getColors: () => colors });
initCalibrate({ getBoard: () => selected, drawPose, drawBoardPicture, setStatus });
initSpeech({ getBoard: () => selected, isRecording: () => recorder.active || !!window.P4AudioSources?.locked,
  getTranscriptIntent: window.P4_CENTRAL_WORKSPACE ? () => window.P4VoiceWorkspace?.transcriptIntent?.() : undefined,
  onTranscript: window.P4_CENTRAL_WORKSPACE ? (detail) => window.dispatchEvent(new CustomEvent("p4-transcript", {detail})) : undefined });
initActuators({ getBoard: () => selected });
initHaptics({ getBoard: () => selected, getBoards: () => boards.values() });
initJoystick({ getBoard: () => selected });
initIrLeds({ getBoard: () => selected, setStatus });
initWhatsNew({ getBoards: () => [...boards.values()], central: !!window.P4_CENTRAL_WORKSPACE });
function showReplay(show) {
  if (show) $("panel-dialog").close(); // a session dropped on the page opens Replay from over it
  $("replay").hidden = !show;
  mainEl.hidden = show;
  $("replay-key").setAttribute("aria-pressed", String(show));
  if (show) replayShown();
  else placeSeams();
}
$("replay-key").addEventListener("click", () => showReplay($("replay").hidden));

renderBoards();
renderMouse();
renderLatency();
showTappedBoard();
const centralLayout = initCentralLayout(document, window);
if (window.P4_CENTRAL_WORKSPACE) {
  const probes = new Map(), probeKeys = new WeakMap(); let nextProbe = 0, selectedProbeKey = "", inventory = "";
  const devices = () => {
    const snapshot = controllerUpdateDevices(boards.values(), firmwareJobs, probes, updateBlocker);
    if (usbFlashing) {
      const selected = snapshot.find((device) => device.key === selectedProbeKey);
      if (selected) { selected.updating = true; selected.available = false; selected.reason = "USB update in progress"; }
      else snapshot.push({key: "nrf:usb:active", kind: "controller", transport: "usb", connected: true, available: false,
        name: "Controller USB update", model: "XIAO nRF54LM20A", version: null, role: null, reason: "USB update in progress", updating: true});
    }
    return snapshot;
  };
  const publish = () => {
    const snapshot = devices(), next = JSON.stringify(snapshot);
    if (next === inventory) return;
    inventory = next;
    document.dispatchEvent(new CustomEvent("p4-controllerschange", {bubbles: true, composed: true}));
  };
  const refreshDevices = async () => {
    if (navigator.usb?.getDevices) {
      try {
        const found = matchingControllerProbes(await navigator.usb.getDevices(), PROBE_FILTER);
        probes.clear();
        for (const probe of found) {
          let key = probeKeys.get(probe);
          if (!key) { key = `nrf:usb:${probe.serialNumber || "granted"}:${++nextProbe}`; probeKeys.set(probe, key); }
          probes.set(key, probe);
        }
      } catch (_) { probes.clear(); }
    }
    publish(); return devices();
  };
  const selectDevice = (key) => {
    const device = devices().find((item) => item.key === key);
    if (!device) return false;
    fwChosen.clear(); selectedProbeKey = "";
    if (device.transport === "bluetooth") fwChosen.add(key.slice("nrf:bluetooth:".length));
    else selectedProbeKey = key;
    document.body.dataset.controllerTarget = "known";
    const radio = $("fw-route").querySelector(`input[value="${device.transport}"]`);
    radio.checked = true; showFirmwareRoute(device.transport); renderFirmware(); return true;
  };
  const inline = (on, {deviceKey, transport} = {}) => {
    const dialog = $("fw-dialog");
    if (dialog.open) dialog.close();
    document.documentElement.toggleAttribute("data-central-firmware", on);
    document.body.classList.toggle("central-firmware", on);
    if (!on) { delete document.body.dataset.controllerTarget; return; }
    document.body.dataset.controllerTarget = "manual";
    setSettingsOpen(false);
    const detected = deviceKey ? devices().find((device) => device.key === deviceKey) : null;
    if (detected) { selectDevice(deviceKey); transport = detected.transport; }
    else {
      fwChosen.clear(); selectedProbeKey = "";
      const available = devices().filter((device) => device.transport === "bluetooth" && device.available);
      if (!deviceKey && available.length === 1) fwChosen.add(available[0].key.slice("nrf:bluetooth:".length));
      if (deviceKey) setFirmwareStatus("The selected controller disconnected. Reconnect it or choose another device.", {bad: true});
    }
    if (transport === "usb" || transport === "bluetooth") {
      $("fw-route").querySelector(`input[value="${transport}"]`).checked = true;
      showFirmwareRoute(transport);
    } else showFirmwareRoute(firmwareRoute());
    renderFirmware(); dialog.show();
  };
  centralFirmware = {devices, publish, refreshDevices, selectDevice, inline, connect: addBoard,
    health: () => controllerHealth(boards.values()),
    openSpeech() { setSettingsOpen(false); centralLayout?.show("audio"); $("talk").scrollIntoView({block: "nearest"}); },
    speechDevices() {
      const state = speechState();
      return speechDevices(boards.values(), {recording: recorder.active, busy: ["starting", "listening", "loading", "transcribing"].includes(state.phase) || usbFlashing,
        busyReason: usbFlashing ? "Wait for the controller USB update" : null,
        updating: new Set([...firmwareJobs].filter(([, job]) => job.active).map(([key]) => key))});
    },
    async startSpeech(key) {
      const source = this.speechDevices().find((device) => device.key === key);
      return source?.available ? await startSpeech(boards.get(key)) : false;
    },
    audioSource(key) { return this.speechDevices().some((device) => device.key === key && device.available) ? boards.get(key) || null : null; },
    async startRelayedSpeech(source) {
      if (recorder.active || usbFlashing || flashBusy.upload || !source?.key?.startsWith("camera:") || !source.connected || !source.canStreamAudio ||
          typeof source.startAudioStream !== "function" || typeof source.stopAudioStream !== "function") return false;
      return await startSpeech(source);
    },
    async startComputerSpeech(source) {
      if (recorder.active || usbFlashing || flashBusy.upload || source?.key !== "computer:default" || source.sourceKind !== "computer" ||
          !source.connected || !source.canStreamAudio || typeof source.startAudioStream !== "function" ||
          typeof source.stopAudioStream !== "function") return false;
      return await startSpeech(source);
    },
    stopSpeech, speechState,
    selectedProbe() {
      if (!document.documentElement.hasAttribute("data-central-firmware") || !selectedProbeKey) return null;
      const probe = probes.get(selectedProbeKey);
      if (!probe) throw new Error("The selected controller programmer disconnected. Reconnect it and select it again.");
      return probe;
    },
  };
  window.P4CentralControllers = centralFirmware;
  $("central-fw-connect").hidden = false;
  $("central-fw-connect").addEventListener("click", addBoard);
  navigator.usb?.addEventListener?.("connect", refreshDevices);
  navigator.usb?.addEventListener?.("disconnect", refreshDevices);
  void refreshDevices(); publish();
}


profileEditor = bindProfileEditor($("hardware-profile"), {
  expanded: !!window.P4_CENTRAL_WORKSPACE,
  save: async (profile, key) => {
    const board = boards.get(key);
    if (!board?.connected || board !== selected) throw Error("The selected board changed; reopen its profile");
    return board.setHardwareProfile(profile);
  },
});
function selectedHealth() {
  const board = selected;
  return healthSummary({ connected: Boolean(board?.connected), health: board?.health,
    healthAgeMs: board?.healthReceivedMs === undefined ? null : performance.now() - board.healthReceivedMs,
    rateHz: board?.rateHz ?? null, expectedHz: board?.info?.imuRateHz, lost: board?.imuGaps ?? 0,
    clock: board?.clock, storage: recorder.storageError ? "error" : recorder.durable === false ? "memory" : null,
    paused: Boolean(board?.download || board?.audioStream) });
}
function renderDeviceHealth() {
  const summary = selectedHealth();
  $("device-health").textContent = summary.text;
  $("device-health").dataset.state = summary.state;
  $("export-diagnostics").disabled = !selected;
  $("storage-mode").disabled = !(selected?.connected && selected.chars?.power);
  const timing = timingSummary(selected?.connected ? selected.timing : null);
  $("timing-health").hidden = !timing;
  $("timing-health").textContent = timing?.text ?? "";
  $("timing-health").dataset.state = timing?.state ?? "";
  // Shown even where it doesn't apply, disabled, like Storage mode: the workspace lays Device health
  // out with every control in view (central-layout.js), no folds.
  const logged = Boolean(selected?.connected && selected.chars?.boardLog);
  if (!logged) boardLogWatching = false;
  $("board-log-watch").disabled = !logged;
  syncBoardLog();
  const crash = selected?.connected ? selected.crash : null;
  $("crash-report").hidden = !crash;
  $("crash-report").textContent = crashSummary(crash);
  $("crash-download").disabled = $("crash-clear").disabled = !crash?.present;
  profileEditor?.sync(selected?.hardwareProfile, selected?.key, Boolean(selected?.connected),
    wiringChoices(selected?.health?.role, selected?.hardwareProfile?.wiring));
}
// The board log (timing.js): the selected board's own log lines, live, while the panel is open.
function renderBoardLog() {
  const pre = $("board-log");
  const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4;
  pre.textContent = boardLog.lines.join("\n") + (boardLog.partial ? `\n${boardLog.partial}` : "");
  const empty = !boardLog.lines.length && !boardLog.partial;
  pre.hidden = empty && !boardLog.board;
  $("board-log-download").disabled = $("board-log-clear").disabled = empty;
  if (atEnd) pre.scrollTop = pre.scrollHeight;
}
function syncBoardLog() {
  const watch = $("board-log-watch");
  watch.setAttribute("aria-pressed", String(boardLogWatching));
  watch.textContent = boardLogWatching ? "Stop watching" : "Watch board log";
  const board = boardLogWatching && selected?.connected && selected.chars?.boardLog ? selected : null;
  if (boardLog.board && boardLog.board !== board) {
    boardLog.board.watchBoardLog(null).catch(() => {});
    boardLog.board = null;
    renderBoardLog();
  }
  if (!board || boardLog.board) return;
  boardLog = { board, lines: [], partial: "" };
  renderBoardLog();
  board.watchBoardLog((text) => {
    ({ lines: boardLog.lines, partial: boardLog.partial } = appendBoardLog(boardLog.lines, boardLog.partial, text));
    renderBoardLog();
  }).catch((error) => {
    boardLog.board = null;
    $("board-log").hidden = false;
    $("board-log").textContent = `${board.displayName}: ${error.message}.`;
  });
}
$("board-log-watch").addEventListener("click", () => {
  boardLogWatching = !boardLogWatching;
  syncBoardLog();
});
$("board-log-download").addEventListener("click", () => {
  const text = boardLog.lines.join("\n") + (boardLog.partial ? `\n${boardLog.partial}` : "") + "\n";
  const name = `board-log-${boardLog.board?.boardId ?? selected?.boardId ?? "board"}-${Date.now()}.txt`;
  download(new File([text], name, { type: "text/plain" })).catch(() => {});
});
$("board-log-clear").addEventListener("click", () => {
  boardLog.lines = [];
  boardLog.partial = "";
  renderBoardLog();
});

$("crash-download").addEventListener("click", async () => {
  const board = selected;
  if (!board?.connected) return;
  $("crash-download").disabled = true;
  try {
    const { bytes } = await board.downloadCrash((part) => ($("crash-report").textContent = `Reading the crash report… ${Math.round(part * 100)}%`));
    if (bytes) await download(new File([bytes], crashFileName(board.boardId), { type: "application/octet-stream" }));
    renderDeviceHealth();
  } catch (error) {
    $("crash-report").textContent = `${board.displayName}: ${error.message}.`;
  } finally {
    $("crash-download").disabled = !(selected?.connected && selected.crash?.present);
  }
});
$("storage-mode").addEventListener("click", () => {
  const board = selected;
  if (!board?.connected) return;
  if (!confirm(`Put ${board.displayName} into storage? It switches its own power off completely, using less than sleep, and only USB power wakes it: not USER, motion or a phone.`)) return;
  board.sleeping = true;
  board.store().then(() => setStatus(`${board.displayName} is in storage: plug in USB power to wake it`))
    .catch((error) => { board.sleeping = false; setStatus(`${board.displayName}: ${error.message}`, { bad: true }); });
});
$("crash-clear").addEventListener("click", () => {
  selected?.clearCrash().then(renderDeviceHealth).catch((error) => ($("crash-report").textContent = error.message));
});
$("export-diagnostics").addEventListener("click", () => {
  if (!selected) return;
  downloadDiagnostics(diagnostics({ boardId: selected.boardId, health: selected.health, profile: selected.hardwareProfile,
    summary: selectedHealth(), counters: { imuLost: selected.imuGaps, envelopeLost: selected.envelopeGaps, eventsLost: selected.eventGaps },
    clock: selected.clock, recording: { active: recorder.active, storageError: Boolean(recorder.storageError) } }));
});


let enduranceAbort = null;
$("endurance-stop").addEventListener("click", () => enduranceAbort?.abort());
$("endurance-start").addEventListener("click", async () => {
  let board = selected;
  if (!board?.connected || !board.control || recorder.active || board.download || firmwareJobs.get(board.key)?.active) {
    $("endurance-status").textContent = "Select an updated controller and stop recordings, uploads and firmware updates first."; return;
  }
  const device = board.device, key = board.key;
  const update = $("endurance-update").checked;
  if (update && !firmwareImage) { $("endurance-status").textContent = "Choose a signed image in Firmware first."; return; }
  const seconds = Number($("endurance-seconds").value);
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) { $("endurance-status").textContent = "Choose a test length from 5 to 3600 seconds."; return; }
  const testName = board.displayName;
  const chosenImage = firmwareImage;
  enduranceAbort = new AbortController();
  $("endurance-start").disabled = true; $("endurance-stop").disabled = false;
  const report = await runEndurance({
    snapshot: async () => {
      await board.refreshHealth();
      return { connected: board.connected, boardId: board.boardId, health: board.health,
        profile: board.hardwareProfile, healthAgeMs: performance.now() - (board.healthReceivedMs ?? -Infinity),
        rateHz: board.rateHz, expectedHz: board.info.imuRateHz, imuLost: board.imuGaps,
        envelopeLost: board.envelopeGaps, eventsLost: board.eventGaps };
    },
    click: () => board.actuatorCommand({ command: 2, id: 1, level: 10 }),
    stop: () => board.connected ? board.actuatorCommand({ command: 1 }) : Promise.resolve(),
    listen: fn => { const current = board, listener = event => fn(event.detail); current.addEventListener("control-result", listener); return () => current.removeEventListener("control-result", listener); },
    wait: (ms, signal) => new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); reject(Error("Test stopped")); };
      const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
      signal?.addEventListener("abort", stop, { once: true });
    }),
    reconnect: async () => {
      board.disconnect(); await sleepMs(500);
      board = await reconnect(device, key); select(board);
    },
    update: async signal => {
      const result = await board.updateFirmware(chosenImage.bytes, { signal });
      if (result.alreadyRunning) return "already-running";
      await sleepMs(3000);
      board = await reconnect(device, key); select(board);
      const verdict = await awaitConfirmation(() => board.verifyFirmware(chosenImage.image), { sleep: sleepMs });
      if (!verdict.ok) throw Error(verdict.reason);
    },
  }, { seconds, reconnect: $("endurance-reconnect").checked,
    update, signal: enduranceAbort.signal, progress: text => { $("endurance-status").textContent = `${testName}: ${text}`; } });
  downloadDiagnostics({ ...report, boardId: board.boardId });
  $("endurance-status").textContent = `${report.ok ? "Passed" : "Failed"}: ${report.error ?? "report downloaded"}. Unverified steps are listed in the report.`;
  $("endurance-start").disabled = false; $("endurance-stop").disabled = true; enduranceAbort = null;
});
