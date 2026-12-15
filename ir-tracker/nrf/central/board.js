import {document, window} from './central-context.js';
import { decodeHealth, decodeProfile, encodeProfile, wiringChoices } from "./device-health.js";
import { TELEMETRY_HEALTH, TELEMETRY_PROFILE } from "./wire.js";
// One connected board: its Bluetooth connection, the streams it sends, what the page shows of
// them, and its share of a recording. app.js keeps one of these per board and renders whichever
// is selected. Fires "change" (something to redraw), "seen" (a checklist item was seen working)
// and "disconnected" events. Older firmware also sends clap and tap events, which are recorded as
// they come but not shown.
import { SmpClient, updateFirmware, verifyUpdate } from "./dfu.js";
import {
  DATA_CLOCK, DATA_ENVELOPE, DATA_EVENTS, DATA_IMU, DATA_INFO, DATA_SERVICE, DATA_SPECTRUM, AUDIO_COMMAND, AUDIO_SERVICE, AUDIO_STREAM,
  LOG_COMMAND, LOG_DATA, LOG_SERVICE, LOG_STATUS,
  TELEMETRY_BATTERY, TELEMETRY_CLOCK, TELEMETRY_IMU_RANGES, TELEMETRY_MOTION_WAKE, TELEMETRY_LATENCY, TELEMETRY_LED, TELEMETRY_MOUSE, TELEMETRY_POWER, TELEMETRY_TEMPERATURE_OFFSET, TELEMETRY_IMU_CALIBRATION,
  TELEMETRY_IMU_CALIBRATION_FULL, TELEMETRY_ACTUATORS, TELEMETRY_JOYSTICK, TELEMETRY_SERVICE, decodeActuatorStatus, encodeActuatorCommand, keyFromEvent,
  decodeJoystickTuning, encodeJoystickTuning, TELEMETRY_IR_LEDS, decodeIrLeds, encodeIrLeds, TELEMETRY_TRIGGER, decodeTriggerServo, encodeTriggerSettings, TELEMETRY_TRIGGER_RETURN, decodeTriggerReturn, encodeTriggerReturn, TELEMETRY_CONTACT, TELEMETRY_CRASH, TELEMETRY_TIMING, TELEMETRY_BOARD_LOG, CRASH_COMMANDS, decodeCrashStatus, encodeCrashRequest, crc32, decodeImuRanges, encodeImuRanges, temperatureFromEvent,
  decodeBattery, decodeBoardInfo, decodeEnvelopeBatch, decodeLedColor,
  decodeAudioChunk, decodeClockPair, decodeClockStatus, decodeEvent, decodeImuBatch, decodeMotionWake, decodeLatencyReport, decodeLogChunk, decodeLogStatus, decodeMouseSettings, decodeSpectrumBatch, decodeTemperatureOffset, decodeImuCalibration, encodeImuCalibration,
  decodeImuCalibrationFull, encodeImuCalibrationFull,
  encodeClockRole, encodeStreamStart, encodeStreamStop, encodeLatencyReset, encodeLedColor, encodeMotionWake, encodeTemperatureOffset, encodeLogErase, encodeLogRead, encodeLogStart, encodeLogStop,
  encodeMouseSettings, encodeSleep, encodeStorage, missedSince,
} from "./wire.js";
import { ControlClient } from "./control.js";
import { encodeContact } from "./haptic-contact.js";
import { readCrashDump } from "./crash.js";
import { decodeTiming } from "./timing.js";
import { TELEMETRY_CONTROL } from "./wire.js";
import { applyCalibration } from "./imu-calibration.js";
import { RateMeter } from "./rate-meter.js";
import { TimeUnwrapper, restartedSince } from "./recording.js";
import { SMP_CHARACTERISTIC, SMP_SERVICE } from "./smp.js";

export const TRACE_POINTS = 200;
// Traces show every 4th IMU sample: ~52 Hz, plenty for a 4 s view, and a quarter of the drawing.
export const DISPLAY_DECIMATION = 4;
export const ENVELOPE_SECONDS = 4;
const IDENTITY_QUAT = { w: 1, x: 0, y: 0, z: 0 };

const hostNow = () => performance.timeOrigin + performance.now();
// A notification's DataView, kept to be handled later.
const copyView = (view) => new DataView(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));

// How long connect() waits for an IMU batch to tell whether the board restarted (see `continuing`).
const CONTINUITY_WAIT_MS = 2000;

// Board labels are remembered per board ID in this browser, so "left wrist" stays "left wrist".
function savedLabel(boardId) {
  try {
    return localStorage.getItem(`label:${boardId}`) ?? "";
  } catch {
    return "";
  }
}

// A USER hold this long puts the board to sleep when it's let go (POWER_SLEEP_HOLD_MS in
// src/power/power.h; firmware-consistency test). The disconnect follows within moments.
export const SLEEP_HOLD_US = 5000 * 1000;
const HOLD_SLEEP_DISCONNECT_MS = 5000;

export class Board extends EventTarget {
  /**
   * `continueFrom`: this device's previous connection, when reconnecting. Its time unwrapping and
   * last sequence numbers carry over, so times stay continuous and the samples missed while it was
   * away count as lost. `recording`: a BoardRecording to add this board's data to from the first
   * notification (app.js owns recordings, so one outlives a dropped connection).
   *
   * Unless the board restarted while it was away: then its clock and counts began again. So when
   * continuing, every notification is held back until the first IMU batch shows which (the hold
   * ends within connect()); if it restarted, `restarted` is set, nothing carries on, and the held
   * data waits for app.js to give the connection a recording of its own with release().
   */
  constructor(device, { continueFrom = null, recording = null } = {}) {
    super();
    this.device = device;
    this.key = device.id;
    this.name = device.name ?? "nrf-controller";
    this.info = null;
    this.label = "";
    this.firmwareVersion = "";
    this.chars = {};
    this.services = {}; // the ones a later retry needs (retryActuators())
    this.writeChain = Promise.resolve();
    this.unwrap = continueFrom?.unwrap ?? new TimeUnwrapper();
    // The last IMU batch seen, { seq, hostMs }: unlike lastSeq, not forgotten over a pause.
    this.lastImu = continueFrom?.lastImu ?? null;
    this.restarted = false;
    // { recording } while it isn't yet known whether the board restarted; `held` meanwhile holds
    // [handler, view] for every notification, in the order they came.
    this.continuing = continueFrom && this.lastImu ? { recording } : null;
    this.held = this.continuing ? [] : null;
    this.decided = new Promise((resolve) => (this.onDecided = resolve));
    this.recording = this.continuing ? null : recording;
    this.log = null; // the on-board recorder's status, if this firmware has one
    this.battery = null;
    this.led = null; // the color the board's LED shows, if this firmware reports it
    this.download = null;
    this.canStreamAudio = false; // whether this firmware streams its microphone (startAudioStream())
    this.audioStream = null; // the audio stream running, if any
    this.smp = null; // the firmware update client, if this firmware can be updated over Bluetooth
    this.hasSpectrum = false; // whether this firmware sends the mic's spectrum
    this.spectrumWanted = false; // whether the page shows it (wantSpectrum())
    this.spectrumOn = false; // whether it is subscribed
    this.streamsReady = false; // connect() has finished its GATT operations
    this.imuRanges = null; // { gyroDps, accelG }, if this firmware lets them be chosen
    this.temperatureC = null; // the IMU's own reading, if this firmware reports it
    this.temperatureOffsetC = null; // what to add to it on this board, if this firmware keeps one
    // { accelOffsetG, accelGain, gyroGain, accelCross, gyroCross } (wire.js), if this firmware keeps
    // one; the cross-axis terms all zero where it can't keep them (imuCrossAxis false)
    this.imuCalibration = null;
    this.imuCrossAxis = false;
    // Called with every IMU sample, uncalibrated, while the Calibrate dialog measures this board.
    this.imuTap = null;
    this.motionWake = null; // whether moving the board wakes it from sleep, if this firmware can
    this.clock = null; // { role, state, sourceBoard } of the radio clock sync, if this firmware has it
    this.clockPairs = 0; // radio clock pairs received this connection
    this.actuators = null; // the actuators' and inputs' status (wire.js), if this firmware has them
    this.actuatorsWatched = false; // whether its status notifications are on (watchActuators())
    this.joystickTuning = null; // { deadzonePercent, slowGain, fastGain } (wire.js), if this firmware has the joystick mouse
    this.irLeds = null; // { on, levelPercent } (wire.js), if this firmware drives IR tracking LEDs
    this.triggerServo = null; // { settings, servo } (wire.js), if this firmware keeps trigger servo settings
    this.triggerReturn = null; // { pullMa } (wire.js), if this firmware springs the trigger back by itself
    this.crash = null; // { present, truncated, length, crc32 } (wire.js), if this firmware keeps crash reports
    // Each clock source's times wrap too, on its own clock: one unwrapper per source board.
    this.sourceUnwraps = continueFrom?.sourceUnwraps ?? new Map();
    this.seen = new Set();
    // [characteristic, handler] for every notification this connection listens to, removed on
    // disconnect: a reconnect makes a new Board, which mustn't share the old one's notifications.
    this.listeners = [];
    // Removed again on disconnect: a reconnect makes a new Board for the same device.
    this.handleGattDisconnect = () => this.onDisconnected();
    this.resetView();
    if (continueFrom) ({ lastSeq: this.lastSeq, lastWindow: this.lastWindow, lastEventSeq: this.lastEventSeq } = continueFrom);
  }

  resetView() {
    this.gyro = [];
    this.accel = [];
    this.quat = null;
    this.yawZero = IDENTITY_QUAT;
    this.atRest = false;
    this.userPressed = false;
    this.userPressHostMs = 0;
    this.userPressUs = null; // board time of the latest press
    this.holdReleased = null; // { heldUs, hostMs } of the latest release
    this.envelope = [];
    this.envelopeEndUs = null;
    this.spectrum = []; // the last ENVELOPE_SECONDS of { tUs, levels } frames, levels in dBFS per bin
    this.spectrumFrameUs = 0;
    this.lastSeq = null;
    this.lastWindow = null;
    this.lastEventSeq = null;
    this.imuGaps = 0;
    this.envelopeGaps = 0;
    this.eventGaps = 0;
    this.rateMeter = new RateMeter();
    this.rateHz = 0;
    this.goodRateSeconds = 0;
    this.mouse = null;
    this.latency = null;
  }

  get boardId() {
    return this.info?.boardId ?? "????";
  }

  get displayName() {
    return this.label || `nrf-controller-${this.boardId}`;
  }

  get connected() {
    return Boolean(this.device.gatt?.connected);
  }

  setLabel(label) {
    this.label = label.trim();
    try {
      if (this.label) localStorage.setItem(`label:${this.boardId}`, this.label);
      else localStorage.removeItem(`label:${this.boardId}`);
    } catch {
      /* storage blocked: the label lasts for this page load */
    }
    this.changed();
  }

  changed() {
    this.dispatchEvent(new Event("change"));
  }

  markSeen(id) {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.dispatchEvent(new CustomEvent("seen", { detail: id }));
  }

  // ---- connection -------------------------------------------------------------------------
  async connect(onStatus) {
    this.device.addEventListener("gattserverdisconnected", this.handleGattDisconnect);
    onStatus?.(`Connecting to ${this.name}…`);
    const server = await this.device.gatt.connect();

    const data = await server.getPrimaryService(DATA_SERVICE);
    // Reading the info first also triggers pairing, since every characteristic needs encryption.
    this.chars.info = await data.getCharacteristic(DATA_INFO);
    this.info = decodeBoardInfo(await this.chars.info.readValue());
    if (!this.info) throw new Error("this board's firmware speaks a different data format; flash the current build");
    this.name = `nrf-controller-${this.info.boardId}`;
    this.label = savedLabel(this.info.boardId);

    const subscribe = async (service, uuid, handler, { decides = false } = {}) => {
      const characteristic = await service.getCharacteristic(uuid);
      this.listen(characteristic, (event) => this.deliver(handler, event.target.value, decides));
      await characteristic.startNotifications();
      return characteristic;
    };
    this.chars.imu = await subscribe(data, DATA_IMU, (view) => this.onImu(view), { decides: true });
    this.chars.envelope = await subscribe(data, DATA_ENVELOPE, (view) => this.onEnvelope(view));
    this.chars.events = await subscribe(data, DATA_EVENTS, (view) => this.onEvent(view));
    await this.connectSpectrum(data);
    await this.connectClockPairs(data, subscribe);

    const control = await server.getPrimaryService(TELEMETRY_SERVICE);
    await this.connectLed(control, subscribe);
    this.chars.mouse = await subscribe(control, TELEMETRY_MOUSE, (view) => this.onMouse(view));
    this.onMouse(await this.chars.mouse.readValue());
    this.chars.latency = await subscribe(control, TELEMETRY_LATENCY, (view) => this.onLatency(view));
    this.onLatency(await this.chars.latency.readValue());
    await this.connectPower(control, subscribe);
    await this.connectImuRanges(control);
    await this.connectMotionWake(control);
    await this.connectTemperatureOffset(control);
    await this.connectImuCalibration(control);
    await this.connectClock(control, subscribe);
    await this.connectActuators(control);
    await this.connectControl(control, subscribe);
    await this.connectHealth(control);
    await this.connectJoystickTuning(control);
    await this.connectIrLeds(control);
    await this.connectTriggerServo(control);
    await this.connectTriggerReturn(control);
    await this.connectContact(control);
    await this.connectCrash(control);
    await this.connectTiming(control);

    await this.connectLog(server, subscribe);
    await this.connectAudio(server, subscribe);
    await this.connectSmp(server);

    try {
      const dis = await server.getPrimaryService("device_information");
      this.firmwareVersion = new TextDecoder().decode(await (await dis.getCharacteristic("firmware_revision_string")).readValue());
    } catch {
      this.firmwareVersion = "";
    }
    if (this.continuing) {
      await Promise.race([this.decided, new Promise((resolve) => setTimeout(resolve, CONTINUITY_WAIT_MS))]);
      // No IMU data to tell by: carry on, as a board that kept running would.
      if (this.continuing) this.release(this.continuing.recording);
    }
    this.streamsReady = true;
    await this.syncSpectrum();
    this.changed();
  }

  // ---- carrying on a recording ----------------------------------------------------------------
  // While held, a notification waits its turn; only the first IMU batch, which decides, goes on.
  deliver(handler, view, decides) {
    if (this.held && !(decides && this.continuing)) {
      this.held.push([handler, copyView(view)]);
      return;
    }
    handler(view);
  }

  /** Ends the hold: `recording` (or none) gets this connection's data, the held data first. */
  release(recording) {
    const held = this.held ?? [];
    this.held = null;
    this.continuing = null;
    this.recording = recording;
    this.onDecided();
    for (const [handler, view] of held) handler(view);
  }

  // The board restarted while away: its times and counts start again, as a new board's would.
  startOver() {
    this.restarted = true;
    this.continuing = null;
    this.unwrap = new TimeUnwrapper();
    this.lastSeq = this.lastWindow = this.lastEventSeq = null;
    this.onDecided();
  }

  // Firmware from before the spectrum view doesn't send it; the rest still works. Only subscribed
  // while the page shows it (wantSpectrum()).
  async connectSpectrum(data) {
    let characteristic;
    try {
      characteristic = await data.getCharacteristic(DATA_SPECTRUM);
    } catch {
      return;
    }
    this.listen(characteristic, (event) => this.deliver((view) => this.onSpectrum(view), event.target.value, false));
    this.chars.spectrum = characteristic;
    this.hasSpectrum = true;
  }

  /**
   * Starts or stops the mic spectrum. Only the board on screen needs it, and it is about a quarter
   * of the packets a board sends: with every board sending it, the live streams outgrew a Mac's link.
   */
  wantSpectrum(wanted) {
    if (this.spectrumWanted === wanted) return;
    this.spectrumWanted = wanted;
    if (!wanted) this.spectrum = [];
    if (this.streamsReady) this.syncSpectrum();
  }

  // Queued, as GATT operations can't overlap, and only once connect() is done with its own.
  syncSpectrum() {
    return this.queue(async () => {
      const characteristic = this.chars.spectrum;
      if (!characteristic || !this.connected || this.spectrumOn === this.spectrumWanted) return;
      if (this.spectrumWanted) await characteristic.startNotifications();
      else await characteristic.stopNotifications();
      this.spectrumOn = this.spectrumWanted;
    }).catch(() => {
      /* the link went meanwhile: a reconnect is a new Board */
    });
  }

  // Firmware from before the radio clock sync has none of the next three; the rest still works.
  async connectClockPairs(data, subscribe) {
    try {
      await subscribe(data, DATA_CLOCK, (view) => this.onClockPair(view));
    } catch {
      /* no clock pairs from this firmware */
    }
  }

  async connectClock(control, subscribe) {
    try {
      this.chars.clock = await subscribe(control, TELEMETRY_CLOCK, (view) => this.onClockStatus(view));
    } catch {
      return;
    }
    this.onClockStatus(await this.chars.clock.readValue());
  }

  async connectMotionWake(control) {
    try {
      this.chars.motionWake = await control.getCharacteristic(TELEMETRY_MOTION_WAKE);
    } catch {
      return;
    }
    this.motionWake = decodeMotionWake(await this.chars.motionWake.readValue());
  }

  async connectTemperatureOffset(control) {
    try {
      this.chars.temperatureOffset = await control.getCharacteristic(TELEMETRY_TEMPERATURE_OFFSET);
    } catch {
      return;
    }
    this.temperatureOffsetC = decodeTemperatureOffset(await this.chars.temperatureOffset.readValue());
  }

  async connectImuCalibration(control) {
    try {
      this.chars.imuCalibration = await control.getCharacteristic(TELEMETRY_IMU_CALIBRATION);
    } catch {
      return;
    }
    try {
      this.chars.imuCalibrationFull = await control.getCharacteristic(TELEMETRY_IMU_CALIBRATION_FULL);
    } catch {
      this.chars.imuCalibrationFull = null; // firmware from before 2026-12-06: no cross-axis terms
    }
    this.imuCrossAxis = Boolean(this.chars.imuCalibrationFull);
    this.imuCalibration = await this.readImuCalibration();
  }

  // The calibration as the board keeps it, the cross-axis terms zero where it can't keep them.
  async readImuCalibration() {
    if (this.chars.imuCalibrationFull) return decodeImuCalibrationFull(await this.chars.imuCalibrationFull.readValue());
    const cal = decodeImuCalibration(await this.chars.imuCalibration.readValue());
    return cal && { ...cal, accelCross: [0, 0, 0], gyroCross: [0, 0, 0] };
  }

  async connectHealth(control) {
    for (const [name, uuid] of [["health", TELEMETRY_HEALTH], ["profile", TELEMETRY_PROFILE]]) {
      try { this.chars[name] = await control.getCharacteristic(uuid); }
      catch { /* Older firmware can still stream and record. */ }
    }
    await this.refreshHealth();
    if (this.chars.profile) this.hardwareProfile = decodeProfile(await this.chars.profile.readValue());
  }
  async refreshHealth() {
    if (!this.connected || !this.chars.health) return;
    if (this.healthReading) return this.healthReading;
    this.healthReading = this.queue(() => this.chars.health.readValue()).then(view => {
      const report = decodeHealth(view);
      if (report) { this.health = report; this.healthReceivedMs = performance.now(); }
    }).finally(() => { this.healthReading = null; });
    return this.healthReading;
  }
  async setHardwareProfile(profile) {
    const bytes = encodeProfile(profile);
    if (!bytes || !this.chars.profile) throw Error("This firmware cannot save that hardware profile");
    const rewiring = profile.wiring !== this.hardwareProfile?.wiring;
    if (rewiring && !wiringChoices(this.health?.role, this.hardwareProfile?.wiring).includes(profile.wiring)) {
      throw Error("This board's firmware can't be wired that way");
    }
    try { await this.write(this.chars.profile, bytes); }
    catch (error) { throw rewiring ? Error("The board refused the wiring: update its firmware") : error; }
    for (let attempt = 0; attempt < 30; attempt++) {
      await this.refreshHealth();
      if (this.health?.profileError === 0) {
        const actual = decodeProfile(await this.queue(() => this.chars.profile.readValue()));
        if (JSON.stringify(actual) !== JSON.stringify(profile)) throw Error("Profile read-back differs: save was not confirmed");
        this.hardwareProfile = actual; this.changed(); return actual;
      }
      if (this.health?.profileError !== -115) throw Error(`Profile save failed (${this.health?.profileError})`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error("Profile save was not confirmed; reconnect and read it back");
  }

  async connectControl(control, subscribe) {
    let characteristic;
    try { characteristic = await control.getCharacteristic(TELEMETRY_CONTROL); }
    catch { return; }
    this.chars.control = characteristic;
    this.control = new ControlClient((bytes) => this.write(characteristic, bytes), {
      onResult: (report) => {
        this.lastControlResult = report;
        this.dispatchEvent(new CustomEvent("control-result", { detail: report }));
      },
    });
    this.listen(characteristic, (event) => this.control?.receive(event.target.value));
    await characteristic.startNotifications();
  }

  async connectActuators(control) {
    this.services.telemetry = control;
    this.actuatorsError = null;
    try {
      this.chars.actuators = await control.getCharacteristic(TELEMETRY_ACTUATORS);
    } catch (error) {
      // Firmware without actuators, or Chrome failing to look it up: kept, so the page can say
      // which and try again (retryActuators()) rather than call the board actuator-less.
      this.actuatorsError = error?.message ?? String(error);
      console.warn(`${this.displayName}: actuators characteristic: ${this.actuatorsError}`);
      return;
    }
    this.listen(this.chars.actuators, (event) => this.onActuators(event.target.value));
    this.actuatorsWatched = false;
    try {
      this.onActuators(await this.chars.actuators.readValue());
    } catch (error) {
      this.actuatorsError = error?.message ?? String(error);
      console.warn(`${this.displayName}: actuators status read: ${this.actuatorsError}`);
    }
  }

  /** Looks the actuators characteristic up again, after connectActuators() couldn't. */
  async retryActuators() {
    if (!this.connected || this.chars.actuators || !this.services.telemetry) return;
    await this.queue(() => this.connectActuators(this.services.telemetry));
    if (this.chars.actuators) this.dispatchEvent(new Event("actuators"));
  }

  /**
   * Reads the actuators' status again. One read that didn't decode (a handle Chrome kept from
   * before a firmware change) used to leave the board looking actuator-less, and its dialog dead,
   * for the rest of the session.
   */
  async refreshActuators() {
    if (!this.connected || !this.chars.actuators) return;
    this.onActuators(await this.queue(() => this.chars.actuators.readValue()));
  }

  onActuators(view) {
    const status = decodeActuatorStatus(view);
    if (!status) return;
    this.actuators = status;
    this.dispatchEvent(new Event("actuators"));
  }

  /** Whether this firmware drives the controller's actuators (the Actuators dialog). */
  get hasActuators() {
    return Boolean(this.chars.actuators); // the status itself may not have arrived yet
  }

  /**
   * Turns the actuators' 20 Hz status on or off. Only while the Actuators dialog is open: the link
   * carries the live streams too.
   */
  async watchActuators(on) {
    if (!this.hasActuators || this.actuatorsWatched === on || !this.connected) return;
    this.actuatorsWatched = on;
    await this.queue(() => (on ? this.chars.actuators.startNotifications() : this.chars.actuators.stopNotifications()));
  }

  async connectJoystickTuning(control) {
    try {
      this.chars.joystick = await control.getCharacteristic(TELEMETRY_JOYSTICK);
    } catch {
      return;
    }
    this.joystickTuning = decodeJoystickTuning(await this.chars.joystick.readValue());
  }

  async connectIrLeds(control) {
    try {
      this.chars.irLeds = await control.getCharacteristic(TELEMETRY_IR_LEDS);
    } catch {
      return;
    }
    this.irLeds = decodeIrLeds(await this.chars.irLeds.readValue());
  }

  async connectTriggerServo(control) {
    try {
      this.chars.trigger = await control.getCharacteristic(TELEMETRY_TRIGGER);
    } catch {
      return;
    }
    this.takeTriggerServo(await this.chars.trigger.readValue());
  }

  async connectTriggerReturn(control) {
    try {
      this.chars.triggerReturn = await control.getCharacteristic(TELEMETRY_TRIGGER_RETURN);
    } catch {
      return; // firmware whose trigger only moves when told to
    }
    this.triggerReturn = decodeTriggerReturn(await this.chars.triggerReturn.readValue());
  }

  takeTriggerServo(view) {
    const decoded = decodeTriggerServo(view);
    if (decoded) this.triggerServo = decoded;
    // What a read that didn't decode gave, so the card can say so rather than "update it".
    this.triggerServoUnreadable = decoded ? null : view.byteLength;
  }

  /** Reads the trigger servo's settings again (see refreshActuators()). */
  async refreshTriggerServo() {
    if (!this.connected || !this.chars.trigger) return;
    this.takeTriggerServo(await this.queue(() => this.chars.trigger.readValue()));
  }

  async connectContact(control) {
    try {
      this.chars.contact = await control.getCharacteristic(TELEMETRY_CONTACT);
    } catch {
      // firmware without contact frames
    }
  }

  /** Timing health and the board log (timing.js), if this firmware has them. */
  async connectTiming(control) {
    for (const [name, uuid] of [["timing", TELEMETRY_TIMING], ["boardLog", TELEMETRY_BOARD_LOG]]) {
      try { this.chars[name] = await control.getCharacteristic(uuid); }
      catch { /* firmware before 2026-12-12 */ }
    }
    if (this.chars.boardLog) {
      const decoder = new TextDecoder();
      this.listen(this.chars.boardLog, (event) => this.onBoardLog?.(decoder.decode(event.target.value)));
    }
    await this.refreshTiming();
  }
  async refreshTiming() {
    if (!this.connected || !this.chars.timing) return;
    if (this.timingReading) return this.timingReading;
    this.timingReading = this.queue(() => this.chars.timing.readValue())
      .then((view) => { this.timing = decodeTiming(view); })
      .finally(() => { this.timingReading = null; });
    return this.timingReading;
  }
  /** The board's log lines as text, to `onText`, until called with null. */
  async watchBoardLog(onText) {
    if (!this.chars.boardLog) throw new Error("this board's firmware has no board log: update it");
    this.onBoardLog = onText;
    if (!this.connected) return;
    await this.queue(() => (onText ? this.chars.boardLog.startNotifications() : this.chars.boardLog.stopNotifications()));
  }

  async connectCrash(control) {
    try {
      this.chars.crash = await control.getCharacteristic(TELEMETRY_CRASH);
    } catch {
      return; // firmware without crash reports
    }
    await this.write(this.chars.crash, encodeCrashRequest({ command: CRASH_COMMANDS.status }));
    this.crash = decodeCrashStatus(await this.queue(() => this.chars.crash.readValue()));
  }

  /** Reads the board's last crash report (crash.js): { status, bytes }, bytes null without one. */
  async downloadCrash(onProgress) {
    if (!this.chars.crash) throw new Error("this board's firmware doesn't keep crash reports: update it");
    const result = await readCrashDump({
      write: (bytes) => this.write(this.chars.crash, bytes),
      read: () => this.queue(() => this.chars.crash.readValue()),
    }, onProgress);
    this.crash = result.status;
    this.changed();
    return result;
  }

  /** Forgets the board's crash report. */
  async clearCrash() {
    if (!this.chars.crash) return;
    await this.write(this.chars.crash, encodeCrashRequest({ command: CRASH_COMMANDS.erase }));
    this.crash = decodeCrashStatus(await this.queue(() => this.chars.crash.readValue()));
    this.changed();
  }

  /** Whether this firmware takes contact frames (haptic-contact.js). */
  get hasContact() {
    return Boolean(this.chars.contact);
  }

  /**
   * Sends a contact frame without a response. One waiting behind other GATT operations is replaced
   * by a newer one rather than queued after it: only the latest matters.
   */
  sendContact(frame) {
    const bytes = encodeContact(frame);
    if (!this.chars.contact) throw new Error("this board's firmware can't take contact frames: update it");
    if (!bytes) throw new Error("the board won't take that frame");
    const waiting = this.contactWaiting;
    this.contactWaiting = bytes;
    if (waiting) return this.contactSending;
    this.contactSending = this.queue(() => {
      const next = this.contactWaiting;
      this.contactWaiting = null;
      return this.chars.contact.writeValueWithoutResponse(next);
    });
    return this.contactSending;
  }

  /** Reads the trigger servo's settings again, with what the board now knows of the servo. */
  async readTriggerServo() {
    if (!this.chars.trigger || !this.connected) return this.triggerServo;
    this.takeTriggerServo(await this.queue(() => this.chars.trigger.readValue()));
    this.changed();
    return this.triggerServo;
  }

  /** Saves the trigger servo's settings on the board (a servo in use takes them at once), then reads them back. */
  async setTriggerSettings(settings) {
    const bytes = encodeTriggerSettings(settings);
    if (!this.chars.trigger) throw new Error("this board's firmware can't keep trigger servo settings: update it");
    if (!bytes) throw new Error("the board won't take those settings");
    await this.write(this.chars.trigger, bytes);
    return this.readTriggerServo();
  }

  /**
   * Saves what pulls the trigger back to Open ({ pullMa }, 0 for none), then reads it back. The
   * board starts pulling at once, even after a Stop all.
   */
  async setTriggerReturn(wanted) {
    const bytes = encodeTriggerReturn(wanted);
    if (!this.chars.triggerReturn) throw new Error("this board's firmware can't spring the trigger back by itself: update it");
    if (!bytes) throw new Error("the board won't take that pull");
    await this.write(this.chars.triggerReturn, bytes);
    this.triggerReturn = decodeTriggerReturn(await this.queue(() => this.chars.triggerReturn.readValue()));
    this.changed();
    return this.triggerReturn;
  }

  /** Switches the IR tracking LEDs and saves the choice on the board, then reads it back. */
  async setIrLeds(settings) {
    const bytes = encodeIrLeds(settings);
    if (!this.chars.irLeds) throw new Error("this board's firmware has no tracking LEDs: update it");
    if (!bytes) throw new Error("the board won't take that level");
    await this.write(this.chars.irLeds, bytes);
    this.irLeds = decodeIrLeds(await this.queue(() => this.chars.irLeds.readValue()));
    this.changed();
    return this.irLeds;
  }

  /** Saves the joystick's curve on the board (used from its next report), then reads it back. */
  async setJoystickTuning(tuning) {
    const bytes = encodeJoystickTuning(tuning);
    if (!this.chars.joystick) throw new Error("this board's firmware has no joystick curve: update it");
    if (!bytes) throw new Error("the board won't take that curve");
    await this.write(this.chars.joystick, bytes);
    this.joystickTuning = decodeJoystickTuning(await this.queue(() => this.chars.joystick.readValue()));
    this.changed();
    return this.joystickTuning;
  }

  /** Sends a test command ({ command, id, level, value }, wire.js's ACTUATOR_COMMANDS). */
  actuatorCommand(command) {
    const bytes = encodeActuatorCommand(command);
    if (!this.hasActuators) throw new Error("this board's firmware has no actuators: update it");
    if (!bytes) throw new Error("the board won't take that");
    if (this.control) return this.control.send(command);
    return this.write(this.chars.actuators, bytes);
  }

  /**
   * Saves a calibration on the board (applied from its next sample on), then reads it back. Its
   * cross-axis terms need firmware from 2026-12-06 (imuCrossAxis); older firmware keeps the rest.
   */
  async setImuCalibration(calibration) {
    if (!this.chars.imuCalibration) throw new Error("this board's firmware can't keep a calibration: update it");
    const full = Boolean(this.chars.imuCalibrationFull);
    const bytes = full ? encodeImuCalibrationFull(calibration) : encodeImuCalibration(calibration);
    if (!bytes) throw new Error("that calibration is beyond what the board accepts");
    await this.write(full ? this.chars.imuCalibrationFull : this.chars.imuCalibration, bytes);
    this.imuCalibration = await this.queue(() => this.readImuCalibration());
    this.changed();
    return this.imuCalibration;
  }

  /** The IMU's temperature with this board's calibration, for showing; recordings keep the sensor's own. */
  get calibratedTemperatureC() {
    return this.temperatureC === null ? null : this.temperatureC + (this.temperatureOffsetC ?? 0);
  }

  onClockStatus(view) {
    const status = decodeClockStatus(view);
    if (status) this.clock = status;
    this.changed();
  }

  onClockPair(view) {
    const hostMs = hostNow();
    const pair = decodeClockPair(view);
    if (!pair) return;
    if (!this.sourceUnwraps.has(pair.sourceBoard)) this.sourceUnwraps.set(pair.sourceBoard, new TimeUnwrapper());
    const unwrapped = { ...pair, tUs: this.unwrap.unwrap(pair.tUs), sourceTUs: this.sourceUnwraps.get(pair.sourceBoard).unwrap(pair.sourceTUs) };
    this.recording?.addClockPair(unwrapped, hostMs);
    this.clockPairs++;
    this.markSeen("clock");
  }

  /** Makes this board the clock source ("source") or a listener ("listener"); saved on the board. */
  setClockRole(role) {
    const bytes = encodeClockRole(role);
    if (!bytes || !this.chars.clock) throw new Error("this board's firmware has no radio clock sync: update it");
    return this.write(this.chars.clock, bytes);
  }

  /** Sets whether moving the board wakes it from sleep (saved on the board), then reads it back. */
  async setTemperatureOffset(offsetC) {
    const bytes = encodeTemperatureOffset(offsetC);
    if (!bytes || !this.chars.temperatureOffset) throw new Error("this board can't take that offset");
    await this.write(this.chars.temperatureOffset, bytes);
    this.temperatureOffsetC = decodeTemperatureOffset(await this.queue(() => this.chars.temperatureOffset.readValue()));
    return this.temperatureOffsetC;
  }

  async setMotionWake(enabled) {
    if (!this.chars.motionWake) throw new Error("this board's firmware can't wake on motion: update it");
    await this.write(this.chars.motionWake, encodeMotionWake(enabled));
    this.motionWake = decodeMotionWake(await this.queue(() => this.chars.motionWake.readValue()));
    this.changed();
    return this.motionWake;
  }

  // Firmware from before on-board recording has no log service; the rest still works.
  async connectLog(server, subscribe) {
    let service;
    try {
      service = await server.getPrimaryService(LOG_SERVICE);
    } catch {
      return;
    }
    this.chars.logCommand = await service.getCharacteristic(LOG_COMMAND);
    this.chars.logStatus = await subscribe(service, LOG_STATUS, (view) => this.onLogStatus(view));
    await subscribe(service, LOG_DATA, (view) => this.onLogData(view));
    this.onLogStatus(await this.chars.logStatus.readValue());
  }

  // The microphone stream (Talk). Firmware from before it has no audio service, or no stream on
  // it yet; the rest still works.
  async connectAudio(server, subscribe) {
    try {
      const service = await server.getPrimaryService(AUDIO_SERVICE);
      this.chars.audioCommand = await service.getCharacteristic(AUDIO_COMMAND);
      await subscribe(service, AUDIO_STREAM, (view) => this.onAudioChunk(view));
    } catch {
      return;
    }
    this.canStreamAudio = true;
  }

  /**
   * Streams the board's microphone (ADPCM, ~8 KB/s) until stopAudioStream(); the live data
   * streams pause meanwhile. onChunk({ firstSample, samples }) gets each 20 ms chunk decoded;
   * firstSample counts from the stream's start, so a gap shows a lost chunk.
   */
  async startAudioStream(onChunk, decode) {
    if (!this.canStreamAudio) throw new Error("this board's firmware can't stream audio: update it");
    if (this.audioStream) throw new Error("already streaming");
    const streamId = Math.floor(Math.random() * 0x10000);
    this.audioStream = { streamId, onChunk, decode };
    try {
      await this.write(this.chars.audioCommand, encodeStreamStart(streamId));
    } catch (error) {
      this.audioStream = null;
      throw error;
    }
  }

  async stopAudioStream() {
    if (!this.audioStream) return;
    this.audioStream = null;
    try {
      if (this.connected) await this.write(this.chars.audioCommand, encodeStreamStop());
    } finally {
      // The board paused its live streams while it sent audio; don't count the pause as lost data.
      this.lastSeq = this.lastWindow = this.lastEventSeq = null;
      this.rateMeter.reset();
    }
  }

  onAudioChunk(view) {
    const chunk = decodeAudioChunk(view);
    const stream = this.audioStream;
    if (!chunk || chunk.streamId !== stream?.streamId) return;
    stream.onChunk({ firstSample: chunk.firstSample, samples: stream.decode(chunk.adpcm, chunk) });
  }

  // Firmware from before MCUboot can't be updated over Bluetooth; flash it over USB once.
  async connectSmp(server) {
    let characteristic;
    try {
      characteristic = await (await server.getPrimaryService(SMP_SERVICE)).getCharacteristic(SMP_CHARACTERISTIC);
    } catch {
      return;
    }
    this.smp = new SmpClient((bytes) => this.queue(() => characteristic.writeValueWithoutResponse(bytes)));
    this.listen(characteristic, (event) => {
      const view = event.target.value;
      this.smp.onNotification(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    });
    await characteristic.startNotifications();
  }

  /**
   * Uploads a signed image and resets the board into it (dfu.js); the board disconnects once this
   * resolves, unless it already runs the image (`alreadyRunning`). Resolves with the parsed image.
   * Aborting `signal` cancels it until the board is told to start the image.
   */
  async updateFirmware(bytes, { onStage, onProgress, signal } = {}) {
    if (!this.smp) throw new Error("this board's firmware can't be updated over Bluetooth: flash it over USB once (task flash)");
    try {
      return await updateFirmware(this.smp, bytes, { onStage, onProgress, signal });
    } finally {
      // The board pauses its live streams while an image arrives; don't count the pause as lost data.
      this.lastSeq = this.lastWindow = this.lastEventSeq = null;
      this.rateMeter.reset();
    }
  }

  /** After an update and reconnect: whether the board runs `image` and has confirmed it. */
  verifyFirmware(image) {
    if (!this.smp) return { ok: false, reason: "the board came back without the update service" };
    return verifyUpdate(this.smp, image);
  }

  // Firmware from before the LED reported its color can only be written to.
  async connectLed(control, subscribe) {
    try {
      this.chars.led = await subscribe(control, TELEMETRY_LED, (view) => this.onLed(view));
    } catch {
      this.chars.led = await control.getCharacteristic(TELEMETRY_LED);
      return;
    }
    this.onLed(await this.chars.led.readValue());
  }

  onLed(view) {
    const color = decodeLedColor(view);
    if (color) this.led = color;
    this.changed();
  }

  // Firmware from before battery and sleep support has neither; the rest still works.
  async connectPower(control, subscribe) {
    try {
      this.chars.battery = await subscribe(control, TELEMETRY_BATTERY, (view) => this.onBattery(view));
      this.chars.power = await control.getCharacteristic(TELEMETRY_POWER);
    } catch {
      return;
    }
    this.onBattery(await this.chars.battery.readValue());
  }

  // Firmware from before the ranges could be chosen runs at +/-2000 dps and +/-8 g, fixed.
  async connectImuRanges(control) {
    try {
      this.chars.imuRanges = await control.getCharacteristic(TELEMETRY_IMU_RANGES);
    } catch {
      return;
    }
    this.imuRanges = decodeImuRanges(await this.chars.imuRanges.readValue());
  }

  /**
   * Sets the IMU's full-scale ranges (saved on the board), then reads them back with the board
   * info, whose scales every IMU count is multiplied by from then on. The board refuses while it
   * records to flash or uploads; the caller keeps them unchanged during a live recording.
   */
  async setImuRanges(ranges) {
    const bytes = encodeImuRanges(ranges);
    if (!bytes || !this.chars.imuRanges) throw new Error("this board's firmware can't change its ranges");
    await this.write(this.chars.imuRanges, bytes);
    // The IMU switches between samples, a moment after the write is acknowledged.
    for (let attempt = 0; attempt < 5; attempt++) {
      this.imuRanges = decodeImuRanges(await this.queue(() => this.chars.imuRanges.readValue()));
      if (this.imuRanges?.gyroDps === ranges.gyroDps && this.imuRanges?.accelG === ranges.accelG) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await this.refreshInfo();
    this.changed();
    return this.imuRanges;
  }

  onBattery(view) {
    const battery = decodeBattery(view);
    if (battery) { this.battery = battery; this.batteryReceivedMs = performance.now(); }
    this.changed();
  }

  /**
   * Whether a disconnect at `hostMs` is the board going to sleep on a USER hold: released after
   * SLEEP_HOLD_US (power.h), just before. It sleeps on the release.
   */
  sleptOnHold(hostMs) {
    const release = this.holdReleased;
    return Boolean(release) && release.heldUs >= SLEEP_HOLD_US && hostMs - release.hostMs < HOLD_SLEEP_DISCONNECT_MS;
  }

  /** Puts the board to sleep; it disconnects at once, and wakes on a USER press. */
  sleep() {
    return this.write(this.chars.power, encodeSleep());
  }

  /** Storage: the board switches its own power off (ship mode) until USB power returns. */
  store() {
    return this.write(this.chars.power, encodeStorage());
  }

  disconnect() {
    if (this.connected) this.device.gatt.disconnect();
  }

  listen(characteristic, handler) {
    characteristic.addEventListener("characteristicvaluechanged", handler);
    this.listeners.push([characteristic, handler]);
  }

  onDisconnected() {
    this.control?.close();
    this.device.removeEventListener("gattserverdisconnected", this.handleGattDisconnect);
    for (const [characteristic, handler] of this.listeners) characteristic.removeEventListener("characteristicvaluechanged", handler);
    this.listeners = [];
    this.recording = null;
    this.download?.reject(new Error("disconnected"));
    this.audioStream?.onChunk(null); // tells the listener the stream ended
    this.audioStream = null;
    this.smp?.close(new Error("disconnected"));
    this.dispatchEvent(new Event("disconnected"));
  }

  // GATT operations can't overlap, so writes and reads are queued.
  queue(operation) {
    this.writeChain = this.writeChain.then(operation, operation);
    return this.writeChain;
  }

  write(characteristic, bytes) {
    return this.queue(() =>
      characteristic.writeValueWithResponse ? characteristic.writeValueWithResponse(bytes) : characteristic.writeValue(bytes));
  }

  /** Re-reads the board info, for its count of IMU samples dropped on the board. */
  async refreshInfo() {
    const info = decodeBoardInfo(await this.queue(() => this.chars.info.readValue()));
    if (info) this.info = info;
    return this.info;
  }

  // ---- streams ------------------------------------------------------------------------------
  onImu(view) {
    const hostMs = hostNow();
    const batch = decodeImuBatch(view);
    if (!batch || !this.info) return;
    if (this.continuing) {
      if (restartedSince({ seq: batch.firstSeq, hostMs }, this.lastImu, this.info.imuRateHz)) {
        this.startOver();
        this.held.push([(held) => this.onImu(held), copyView(view)]);
        return;
      }
      this.release(this.continuing.recording);
    }

    if (this.lastSeq !== null) this.imuGaps += missedSince(this.lastSeq, batch.firstSeq);
    const samples = batch.samples.map((s) => ({ ...s, tUs: this.unwrap.unwrap(s.tUs) }));
    if (!samples.length) return;
    this.lastSeq = samples[samples.length - 1].seq;
    this.lastImu = { seq: this.lastSeq, hostMs };
    this.rateMeter.add(samples.length);
    this.recording?.addImu(samples, batch.gyroBiasDps, hostMs);

    const [bx, by, bz] = batch.gyroBiasDps;
    const g = this.info.gyroDpsPerLsb;
    const a = this.info.accelGPerLsb;
    if (this.imuTap) {
      // A count at either end of its range means the reading clipped.
      const clipped = (raw) => raw >= 32767 || raw <= -32768;
      this.imuTap(samples.map((s) => ({
        seq: s.seq,
        tUs: s.tUs,
        gyroDps: s.gyroRaw.map((raw) => raw * g),
        accelG: s.accelRaw.map((raw) => raw * a),
        saturated: s.gyroRaw.some(clipped) || s.accelRaw.some(clipped),
      })));
    }
    for (const s of samples) {
      if (s.seq % DISPLAY_DECIMATION !== 0) continue;
      // Shown calibrated, as VQF sees them, with the bias removed (VQF's estimate is of the
      // calibrated gyro), as the old telemetry stream was; recorded raw.
      const shown = this.imuCalibration
        ? applyCalibration(this.imuCalibration, s.accelRaw.map((raw) => raw * a), s.gyroRaw.map((raw) => raw * g))
        : { accelG: s.accelRaw.map((raw) => raw * a), gyroDps: s.gyroRaw.map((raw) => raw * g) };
      push(this.gyro, [shown.gyroDps[0] - bx, shown.gyroDps[1] - by, shown.gyroDps[2] - bz]);
      push(this.accel, shown.accelG);
    }

    const last = samples[samples.length - 1];
    this.quat = last.quat;
    this.atRest = last.atRest;
    this.checkImu();
  }

  checkImu() {
    const g = this.gyro[this.gyro.length - 1];
    const a = this.accel[this.accel.length - 1];
    if (g) ["x", "y", "z"].forEach((axis, i) => Math.abs(g[i]) > 50 && this.markSeen(`gyro-${axis}`));
    if (a) {
      const norm = Math.hypot(...a);
      if (norm > 0.9 && norm < 1.1) this.markSeen("accel");
    }
    const { w, x, y, z } = this.quat;
    if (Math.abs(Math.hypot(w, x, y, z) - 1) < 0.01) this.markSeen("pose");
    if (this.atRest) this.markSeen("rest");
  }

  onEnvelope(view) {
    const hostMs = hostNow();
    const batch = decodeEnvelopeBatch(view);
    if (!batch || !this.info) return;

    if (this.lastWindow !== null) this.envelopeGaps += missedSince(this.lastWindow, batch.firstWindow);
    this.lastWindow = (batch.firstWindow + batch.peaks.length - 1) >>> 0;
    const tUs = this.unwrap.unwrap(batch.tUs);
    this.recording?.addEnvelope(batch.firstWindow, tUs, batch.peaks, hostMs);

    const windowUs = (1e6 * this.info.envelopeWindowSamples) / this.info.micRateHz;
    const keep = Math.round((ENVELOPE_SECONDS * 1e6) / windowUs);
    this.envelope.push(...batch.peaks);
    if (this.envelope.length > keep) this.envelope.splice(0, this.envelope.length - keep);
    this.envelopeEndUs = tUs + batch.peaks.length * windowUs;
    this.markSeen("mic");
  }

  onSpectrum(view) {
    const batch = decodeSpectrumBatch(view);
    if (!batch?.frames.length || !this.info) return;

    const tUs = this.unwrap.unwrap(batch.tUs);
    this.spectrumFrameUs = (1e6 * batch.frameSamples) / this.info.micRateHz;
    batch.frames.forEach((levels, i) => this.spectrum.push({ tUs: tUs + i * this.spectrumFrameUs, levels }));
    const oldest = this.spectrum.at(-1).tUs - ENVELOPE_SECONDS * 1e6;
    while (this.spectrum[0].tUs < oldest) this.spectrum.shift();
    this.markSeen("spectrum");
  }

  onEvent(view) {
    const hostMs = hostNow();
    const event = decodeEvent(view);
    if (!event) return;

    if (this.lastEventSeq !== null) this.eventGaps += missedSince(this.lastEventSeq, event.seq);
    this.lastEventSeq = event.seq;
    const unwrapped = { ...event, tUs: this.unwrap.unwrap(event.tUs) };
    this.recording?.addEvent(unwrapped, hostMs);

    if (event.type === "temperature") {
      this.temperatureC = temperatureFromEvent(event.peak);
    } else if (event.type === "key_press" || event.type === "key_release") {
      // The wired buttons; the joystick's press is push to talk (speech-view.js).
      const detail = { key: keyFromEvent(event.peak), pressed: event.type === "key_press" };
      this.dispatchEvent(new CustomEvent("key", { detail }));
    } else if (event.type === "press" || event.type === "release") {
      this.userPressed = event.type === "press";
      if (this.userPressed) {
        this.userPressHostMs = hostMs;
        this.userPressUs = unwrapped.tUs;
        this.markSeen("button");
        this.dispatchEvent(new Event("press"));
      } else if (this.userPressUs !== null) {
        this.holdReleased = { heldUs: unwrapped.tUs - this.userPressUs, hostMs };
      }
    }
    this.changed();
  }

  onMouse(view) {
    const settings = decodeMouseSettings(view);
    if (settings) this.mouse = settings;
    this.changed();
  }

  onLatency(view) {
    const report = decodeLatencyReport(view);
    if (!report) return;
    this.latency = report;
    if (report.reports > 0) this.markSeen("latency");
    this.changed();
  }

  // ---- on-board recording -------------------------------------------------------------------
  onLogStatus(view) {
    const status = decodeLogStatus(view);
    if (!status) return;
    this.log = status;
    const download = this.download;
    if (download) {
      if (status.state === "reading") download.sawReading = true;
      else if (download.sawReading || download.received === download.buffer.length) download.finish(status);
    }
    this.changed();
  }

  onLogData(view) {
    const chunk = decodeLogChunk(view);
    const download = this.download;
    const at = chunk && download ? chunk.offset - download.offset : -1;
    if (at < 0 || at + chunk.bytes.length > download.buffer.length) return;
    download.buffer.set(chunk.bytes, at);
    download.received += chunk.bytes.length;
    download.onProgress?.(download.received / download.buffer.length);
  }

  logStart(sessionTag, hostEpochMs) {
    return this.write(this.chars.logCommand, encodeLogStart(sessionTag, hostEpochMs));
  }

  logStop() {
    return this.write(this.chars.logCommand, encodeLogStop());
  }

  logErase() {
    return this.write(this.chars.logCommand, encodeLogErase());
  }

  /**
   * Reads `length` bytes of the log from `offset` and checks them against the board's CRC-32.
   * Resolves with the bytes. About 12 KB/s to a Mac (see docs/data-collection.md), so a full flash
   * takes ~11 minutes.
   */
  async logDownload(offset, length, onProgress) {
    if (!length) return new Uint8Array(0);
    const timeoutMs = 60000 + (length / 4000) * 1000;
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out reading the log")), timeoutMs);
      this.download = {
        offset, buffer: new Uint8Array(length), received: 0, sawReading: false, onProgress,
        finish: (status) => (clearTimeout(timer), resolve(status)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      };
    });
    try {
      await this.write(this.chars.logCommand, encodeLogRead(offset, length));
      const status = await done;
      const { buffer, received } = this.download;
      if (status.error) throw new Error(`the board reported error ${status.error}`);
      if (received !== length) throw new Error(`got ${received} of ${length} bytes`);
      if (crc32(buffer) !== status.read.crc32) throw new Error("checksum mismatch");
      return buffer;
    } finally {
      this.download = null;
      // The board pauses its live streams during an upload; don't count the pause as lost data.
      this.lastSeq = this.lastWindow = this.lastEventSeq = null;
      this.rateMeter.reset();
    }
  }

  /** Called once a second: updates the sample rate and the rate/loss checks. */
  tick() {
    this.rateHz = Math.round(this.rateMeter.tick(performance.now()));
    const expected = this.info?.imuRateHz ?? 208;
    this.goodRateSeconds = Math.abs(this.rateHz - expected) <= expected * 0.08 ? this.goodRateSeconds + 1 : 0;
    if (this.goodRateSeconds >= 2) this.markSeen("rate");
    if (this.goodRateSeconds >= 10 && this.imuGaps === 0) this.markSeen("loss");
  }

  // ---- controls -----------------------------------------------------------------------------
  async setLed(rgb) {
    await this.write(this.chars.led, encodeLedColor(rgb));
    this.markSeen("led");
  }

  setMouse(settings) {
    return this.write(this.chars.mouse, encodeMouseSettings(settings));
  }

  async resetLatency() {
    await this.write(this.chars.latency, encodeLatencyReset());
    this.onLatency(await this.queue(() => this.chars.latency.readValue()));
  }

  zeroYaw() {
    if (this.quat) this.yawZero = this.quat;
  }
}

function push(trace, point) {
  trace.push(point);
  if (trace.length > TRACE_POINTS) trace.shift();
}
