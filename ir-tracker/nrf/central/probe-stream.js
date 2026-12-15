import {document, window} from './central-context.js';
// The teleop image's stream over the board's debug interface instead of its serial port: the same
// bytes, ~3 ms after they were sent rather than ~24, because the USB bridge holds a serial packet back until the
// line has been quiet for 10 ms (docs/teleop.md, Freshness and time). The firmware writes each frame
// to a ring in RAM (src/probe_link.c, SEGGER's RTT layout) and this reads it over SWD; bytes
// sent to the board go the other way. A TP/1 parser for the serial port works on it unchanged.
//
//   const probe = await openProbe(device);              // from requestDevice({ filters: [PROBE_FILTER] })
//   const stream = new ProbeStream(new Nrf54lm20a(new Dap(probe, { clockHz: STREAM_CLOCK_HZ })));
//   stream.run({ onBytes, onState });                   // until stop(); rejects if the USB goes
//   await stream.send(frameBytes);
//
// Only swd.js touches WebUSB, so tests/dashboard/probe-stream.test.mjs runs this on a simulated
// probe. A board read this way can't sleep until it is unplugged (the teleop image never does). The
// controller image has a stream too, of other frames: usb-controller.js.
import { SwdError, memRead, memWrite } from "./swd.js";

export const STREAM_CLOCK_HZ = 2_000_000;

const RAM_START = 0x20000000;
const SEARCH_BYTES = 1024; // each image's prj.conf puts the control block in RAM's first 1 KB
const RTT_ID = "SEGGER RTT";
const CHANNEL = 1; // src/probe_link.c
const AUTOINC_WINDOW = 0x400;
// The control block: a 16-byte ID, the numbers of up and down channels, then a descriptor each.
const HEADER_BYTES = 24;
const DESCRIPTOR_BYTES = 24; // name, buffer, size, write offset, read offset, flags
const WRITE_OFFSET = 12;
const READ_OFFSET = 16;
// What fits one 64-byte reply beside the two offsets: 3 + 4 * (2 + 13).
const POLL_WORDS = 13;
// One reply of nothing but data, for a backlog, and how many the probe holds at once (DAP_Info 0xfe).
const BLOCK_WORDS = 15;
const IN_FLIGHT = 2;
const LARGEST_FRAME = 83; // TP_SERIAL_MAX
const RETRY_MS = 200;

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Where channel 1's two rings are, or null when the firmware has none. */
async function findRings(chip) {
  const start = await chip.read(RAM_START, SEARCH_BYTES);
  const view = new DataView(start.buffer, start.byteOffset, start.byteLength);
  const isBlock = (at) => [...RTT_ID].every((char, i) => start[at + i] === char.charCodeAt(0)) && start[at + RTT_ID.length] === 0;
  for (let at = 0; at + HEADER_BYTES <= SEARCH_BYTES; at += 4) {
    if (!isBlock(at)) continue;
    const [ups, downs] = [view.getUint32(at + 16, true), view.getUint32(at + 20, true)];
    if (ups <= CHANNEL || downs <= CHANNEL || ups > 16 || downs > 16) return null;
    const ring = async (index) => {
      const address = RAM_START + at + HEADER_BYTES + index * DESCRIPTOR_BYTES;
      const bytes = await chip.read(address, DESCRIPTOR_BYTES);
      const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { address, buffer: words.getUint32(4, true), size: words.getUint32(8, true), write: words.getUint32(WRITE_OFFSET, true), read: words.getUint32(READ_OFFSET, true) };
    };
    const [up, down] = [await ring(CHANNEL), await ring(ups + CHANNEL)];
    return up.size > LARGEST_FRAME && down.size > LARGEST_FRAME && down.buffer % 4 === 0 ? { up, down } : null;
  }
  return null;
}

export class ProbeStream {
  /** `chip` is swd.js's Nrf54lm20a, not attached yet. */
  constructor(chip, { sleep = sleepMs } = {}) {
    this.chip = chip;
    this.sleep = sleep;
    this.rings = null;
    this.outgoing = []; // { bytes, resolve, reject }, oldest first
    this.stopped = false;
    this.skipped = 0; // times it fell a whole ring behind and went on from the newest frame
    this.restarts = 0; // times the board started again under it
  }

  /** Attaches and goes to the newest frame. Doesn't stop or reset the board. */
  async open() {
    await this.chip.attach();
    if (this.chip.locked) throw new Error("the chip is locked: erase it first");
    this.rings = await findRings(this.chip);
    if (!this.rings) return false;
    this.sent = new Uint8Array(this.rings.down.size); // the board's copy, for the bytes around a write
    await this.goTo(this.rings.up.write);
    return true;
  }

  async goTo(offset) {
    this.tail = offset;
    this.shown = offset; // what the board's read offset says this has taken
    await this.chip.dap.memory(memWrite(this.rings.up.address + READ_OFFSET, [offset]));
  }

  /** The words one packet can read from the ring at `offset`: to its end, or to a 1 KB line. */
  span(offset, most) {
    const { up } = this.rings;
    const from = up.buffer + offset;
    const address = from - (from % 4);
    const words = Math.min(most, Math.ceil((up.buffer + up.size - address) / 4), (AUTOINC_WINDOW - (address % AUTOINC_WINDOW)) / 4);
    return { address, words, lead: from % 4, bytes: Math.min(4 * words - (from % 4), up.size - offset) };
  }

  /**
   * One USB round trip, and a second when more was waiting than it could hold (a receiver with two
   * controllers writes faster than one reads). It says how far the last one got, so the board can reuse that space, and takes
   * what has been written since. The board's offset is read before the data, so whatever it covers
   * is already there.
   */
  async poll() {
    const { up } = this.rings;
    const tail = this.tail;
    const { address, words, lead, bytes: room } = this.span(tail, POLL_WORDS);
    const [write, read, ...data] = await this.chip.dap.memory([
      ...memRead(up.address + WRITE_OFFSET, 2),
      ...memRead(address, words),
      ...memWrite(up.address + READ_OFFSET, [tail]),
    ]);
    if (write >= up.size) throw new SwdError("the board's stream isn't set up yet");
    if (read !== this.shown) {
      // Not what this wrote last: the board restarted, and the ring may still hold frames from before.
      this.restarts++;
      await this.goTo(write);
      return new Uint8Array(0);
    }
    this.shown = tail;
    const waiting = (write - tail + up.size) % up.size;
    if (waiting >= up.size - 1 - LARGEST_FRAME) {
      // Full, so frames were left out: what is in it is old. Motion is only worth having fresh.
      this.skipped++;
      await this.goTo(write);
      return new Uint8Array(0);
    }
    const taken = new Uint8Array(Uint32Array.from(data).buffer).subarray(lead, lead + Math.min(waiting, room));
    this.tail = (tail + taken.length) % up.size;
    return waiting - taken.length > 4 * POLL_WORDS ? this.catchUp(taken, waiting - taken.length) : taken;
  }

  /** `taken`, with as much of the `waiting` bytes after it as one more round trip brings. */
  async catchUp(taken, waiting) {
    const reads = [];
    let offset = this.tail;
    for (let left = waiting; left > 0 && reads.length < IN_FLIGHT; ) {
      const { address, words, lead, bytes } = this.span(offset, BLOCK_WORDS);
      const count = Math.min(bytes, left);
      reads.push(this.chip.dap.memory(memRead(address, words)).then((data) => new Uint8Array(Uint32Array.from(data).buffer).subarray(lead, lead + count)));
      offset = (offset + count) % this.rings.up.size;
      left -= count;
    }
    const chunks = [taken, ...(await Promise.all(reads))];
    this.tail = offset;
    const all = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    chunks.reduce((at, chunk) => (all.set(chunk, at), at + chunk.length), 0);
    return all;
  }

  /** Resolves once the bytes are in the board's RAM. Rejects if the link drops first: never sent late. */
  send(bytes) {
    if (this.stopped) return Promise.reject(new Error("the stream stopped"));
    return new Promise((resolve, reject) => this.outgoing.push({ bytes: Uint8Array.from(bytes), resolve, reject }));
  }

  /** Writes the oldest of what waits to be sent, if the board has room for it. */
  async flush() {
    const { down } = this.rings;
    const { bytes, resolve, reject } = this.outgoing[0];
    if (bytes.length >= down.size) {
      this.outgoing.shift();
      reject(new RangeError(`${bytes.length} bytes don't fit the board's ${down.size}-byte buffer`));
      return;
    }
    const [write, read] = await this.chip.dap.memory(memRead(down.address + WRITE_OFFSET, 2));
    if (write >= down.size || read >= down.size) throw new SwdError("the board's stream isn't set up yet");
    if (bytes.length > (read - write - 1 + down.size) % down.size) return; // it hasn't taken the last ones yet
    const words = new Map(); // word offset in the ring -> value, with the bytes around these kept
    const view = new DataView(this.sent.buffer);
    bytes.forEach((byte, i) => { this.sent[(write + i) % down.size] = byte; });
    for (let i = 0; i < bytes.length; i++) {
      const word = ((write + i) % down.size) & ~3;
      words.set(word, view.getUint32(word, true));
    }
    await this.chip.dap.memory([
      ...[...words].flatMap(([word, value]) => memWrite(down.buffer + word, [value])),
      ...memWrite(down.address + WRITE_OFFSET, [(write + bytes.length) % down.size]), // last: now they count
    ]);
    this.outgoing.shift();
    resolve();
  }

  /**
   * Streams until stop(). `onState` hears "streaming", "no answer" (the chip is restarting or
   * unpowered; it keeps trying) or "no stream" (firmware without one; it keeps looking), with why.
   * Rejects when the probe itself goes, e.g. unplugged.
   */
  async run({ onBytes, onState = () => {} }) {
    let state = null;
    const say = (next, why = "") => {
      if (next !== state) onState(next, why);
      state = next;
    };
    const dropOutgoing = (why) => this.outgoing.splice(0).forEach(({ reject }) => reject(new Error(why)));
    try {
      while (!this.stopped) {
        try {
          if (!this.rings && !(await this.open())) {
            say("no stream", "this firmware doesn't offer its stream over the debug interface");
            dropOutgoing("the board offers no stream");
            await this.sleep(RETRY_MS);
            continue;
          }
          say("streaming");
          if (this.outgoing.length) await this.flush();
          const bytes = await this.poll();
          if (bytes.length) onBytes(bytes);
        } catch (error) {
          if (!(error instanceof SwdError)) throw error;
          this.rings = null;
          say("no answer", error.message);
          dropOutgoing(error.message);
          await this.sleep(RETRY_MS);
        }
      }
    } finally {
      this.stopped = true;
      dropOutgoing("the stream stopped");
      await this.chip.detach();
    }
  }

  stop() {
    this.stopped = true;
  }
}
