import {document, window} from './central-context.js';
// A controller plugged in over USB, shaped like the BluetoothDevice a page already uses: the same
// three characteristics with the same bytes, so whatever decodes and limits them doesn't change.
// Only the trigger's status, its settings and contact frames go this way; the rest is Bluetooth's.
//
//   const [controller] = await permittedControllers();   // or await requestController(), from a click
//   const server = await controller.gatt.connect();      // then getPrimaryService(), as usual
//
// The firmware (src/usb_link/) puts them in a ring in RAM and probe-stream.js reads it through the
// board's debug interface: 1-3 ms each way, where Bluetooth takes ~8 and can't send between its
// connection events. It needs no pairing, as whoever has the board on their USB port can already read
// and write all of it. A board read this way can't sleep until it is unplugged.
//
// The bytes are TP/1 frames (src/teleop_wire.h); tests/fixtures/usb_controller.json holds both ends to
// them. robo-task has a copy of this file, probe-stream.js and swd.js (task publish-usb-link).
import { ProbeStream, STREAM_CLOCK_HZ } from "./probe-stream.js";
import { Dap, Nrf54lm20a, PROBE_FILTER, openProbe } from "./swd.js";

const uuid = (short) => `6f524c01-${short}-4a3c-9d21-1122334455aa`;
export const USB_SERVICE = uuid("0001");
const STATUS = uuid("000d");
const TRIGGER = uuid("0013");
const CONTACT = uuid("0014");

export const TP = { WATCH: 16, STATUS: 17, TRIGGER: 18, CONTACT: 19 };
const HEADER_BYTES = 14; // "TP", version, type, board, seq, stamp, pipe, length
const PAYLOAD_MAX = 64;
const FRAME_MAX = HEADER_BYTES + PAYLOAD_MAX + 4; // its CRC, and COBS's two

const WATCH_EVERY_MS = 300; // the board sends for a second after each
// A controller answers in well under 100 ms. Short, as a page that goes on to Bluetooth must ask for it
// within the five seconds Chrome gives a click.
const ANSWER_MS = 1000;

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc;
}

/** A frame for the board: COBS between two zeros. */
export function tpFrame(type, value = new Uint8Array(0), seq = 0) {
  if (value.length > PAYLOAD_MAX) throw new RangeError(`${value.length} bytes don't fit a frame`);
  const raw = new Uint8Array(HEADER_BYTES + value.length + 2);
  const view = new DataView(raw.buffer);
  raw.set([0x54, 0x50, 1, type]);
  view.setUint16(6, seq, true);
  raw[13] = value.length;
  raw.set(value, HEADER_BYTES);
  view.setUint16(raw.length - 2, crc16(raw.subarray(0, -2)), true);
  const out = [0];
  for (let at = 0; at <= raw.length; ) {
    let end = raw.indexOf(0, at);
    if (end < 0) end = raw.length;
    out.push(end - at + 1, ...raw.subarray(at, end));
    at = end + 1;
  }
  return Uint8Array.from([...out, 0]);
}

/** The frames in a stream of bytes. One that is cut short or damaged is counted and left out. */
export class TpParser {
  constructor() {
    this.bytes = [];
    this.bad = 0;
  }

  push(chunk) {
    const frames = [];
    for (const byte of chunk) {
      if (byte) {
        if (this.bytes.length <= FRAME_MAX) this.bytes.push(byte);
        continue;
      }
      if (this.bytes.length) {
        const frame = decode(this.bytes);
        if (frame) frames.push(frame);
        else this.bad++;
      }
      this.bytes = [];
    }
    return frames;
  }
}

function decode(cobs) {
  const raw = [];
  for (let at = 0; at < cobs.length; ) {
    const code = cobs[at];
    if (at + code > cobs.length) return null;
    raw.push(...cobs.slice(at + 1, at + code));
    at += code;
    if (at < cobs.length) raw.push(0);
  }
  const bytes = Uint8Array.from(raw);
  if (bytes.length < HEADER_BYTES + 2 || bytes[0] !== 0x54 || bytes[1] !== 0x50 || bytes[2] !== 1 || bytes.length !== HEADER_BYTES + bytes[13] + 2) return null;
  const view = new DataView(bytes.buffer);
  if (crc16(bytes.subarray(0, -2)) !== view.getUint16(bytes.length - 2, true)) return null;
  return { type: bytes[3], board: view.getUint16(4, true), seq: view.getUint16(6, true), stampUs: view.getUint32(8, true), value: bytes.slice(HEADER_BYTES, -2) };
}

class Characteristic extends EventTarget {
  constructor(write) {
    super();
    this.value = null;
    this.stampUs = 0; // when the board made the value, on its own clock (wraps)
    if (write) this.writeValueWithoutResponse = write;
  }

  take({ value, stampUs }) {
    this.value = new DataView(value.buffer);
    this.stampUs = stampUs;
    this.dispatchEvent(new Event("characteristicvaluechanged"));
  }

  async readValue() {
    return this.value;
  }

  async startNotifications() {
    return this; // they come for as long as it is connected
  }
}

export class UsbController extends EventTarget {
  /** `open` gives the probe's transport, as swd.js's openProbe does: the tests pass their own. */
  constructor(usbDevice, { open = () => openProbe(usbDevice), answerMs = ANSWER_MS } = {}) {
    super();
    this.id = `usb:${usbDevice.serialNumber ?? ""}`;
    this.name = "Controller on USB"; // its own name once it answers
    this.wired = true;
    // Frames don't wait for a connection event, so one may go with every frame a page draws.
    this.frameGapMs = 4;
    this.open = open;
    this.answerMs = answerMs;
    this.link = null;
    this.closed = Promise.resolve();
    const self = this;
    this.gatt = {
      get connected() {
        return !!self.link;
      },
      connect: () => this.connect(),
      disconnect: () => this.drop(),
    };
  }

  async connect() {
    if (this.link) return this.link.ready;
    const link = { seq: 0, parser: new TpParser(), characteristics: {} };
    this.link = link;
    link.ready = this.start(link);
    try {
      return await link.ready;
    } catch (error) {
      if (this.link === link) this.drop();
      throw error;
    }
  }

  async start(link) {
    await this.closed; // the last connection's, still letting go of the probe
    const probe = await this.open();
    const stream = new ProbeStream(new Nrf54lm20a(new Dap(probe, { clockHz: STREAM_CLOCK_HZ })));
    link.stream = stream;
    if (this.link !== link) stream.stop();
    const send = (type, value) => stream.send(tpFrame(type, value, link.seq++ & 0xffff));
    const status = new Characteristic();
    const trigger = new Characteristic();
    const contact = new Characteristic((bytes) => send(TP.CONTACT, bytes));
    const byType = { [TP.STATUS]: status, [TP.TRIGGER]: trigger };
    const byUuid = { [STATUS]: status, [TRIGGER]: trigger, [CONTACT]: contact };

    let why = "the board didn't answer over USB: its firmware may be older than this connection";
    const answered = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(why)), this.answerMs);
      link.settle = (error) => {
        clearTimeout(timer);
        error ? reject(error) : resolve();
      };
    });
    const onBytes = (bytes) => {
      for (const frame of link.parser.push(bytes)) {
        if (!byType[frame.type]) continue;
        this.name = `nrf-controller-${frame.board.toString(16).toUpperCase().padStart(4, "0")}`;
        byType[frame.type].take(frame);
        if (status.value && trigger.value) link.settle();
      }
    };
    // Asked again and again: the board stops sending a second after the last, and a board that
    // restarts is asked afresh. One that fails needs no word of its own, as the status then stops.
    const watch = () => stream.send(tpFrame(TP.WATCH)).catch(() => {});
    const onState = (state, reason) => {
      if (state === "streaming") watch();
      if (state === "no stream") link.settle(new Error("this controller's firmware has no USB connection: update it, or use Bluetooth"));
      if (state === "no answer") why = `the board isn't answering over USB (${reason})`;
    };
    const timer = setInterval(watch, WATCH_EVERY_MS);
    this.closed = stream.run({ onBytes, onState }).then(
      () => link.settle(new Error("disconnected")),
      (error) => link.settle(new Error(`USB stopped: ${error.message}`)),
    ).then(async () => {
      clearInterval(timer);
      await probe.close().catch(() => {}); // an unplugged device is closed already
      if (this.link === link) this.drop();
    });
    await answered;
    return {
      getPrimaryService: async (service) => {
        if (service !== USB_SERVICE) throw new DOMException("Not offered over USB.", "NotFoundError");
        return {
          getCharacteristic: async (id) => {
            if (!byUuid[id]) throw new DOMException("Not offered over USB.", "NotFoundError");
            return byUuid[id];
          },
        };
      },
    };
  }

  /** Ends the connection, whichever side did: like Bluetooth's, it is announced either way. */
  drop() {
    const { link } = this;
    if (!link) return;
    this.link = null;
    link.settle?.(new Error("disconnected"));
    link.stream?.stop();
    this.dispatchEvent(new Event("gattserverdisconnected"));
  }
}

const known = new WeakMap(); // one per USB device, so two hands can't open the same one
function controllerOn(usbDevice) {
  if (!known.has(usbDevice)) known.set(usbDevice, new UsbController(usbDevice));
  return known.get(usbDevice);
}

/** The controllers plugged in that this page was allowed to use before. No prompt. */
export async function permittedControllers(usb = navigator.usb) {
  const devices = await usb.getDevices();
  return devices.filter(({ vendorId, productId }) => vendorId === PROBE_FILTER.vendorId && productId === PROBE_FILTER.productId).map(controllerOn);
}

/** Asks which one to use, in the browser's own list. Only from a click. */
export async function requestController(usb = navigator.usb) {
  return controllerOn(await usb.requestDevice({ filters: [PROBE_FILTER] }));
}
