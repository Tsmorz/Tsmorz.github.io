import {document, window} from './central-context.js';
// Firmware updates over Bluetooth: an SMP client over the board's MCUmgr characteristic and the
// update sequence. No DOM or Web Bluetooth here: the client is handed a write function and fed
// notifications, so tests/dashboard/dfu.test.mjs runs it against a simulated board.
//
// The sequence: upload the image into MCUboot's second slot, mark it for a test boot, and reset.
// MCUboot swaps it in; the new firmware confirms itself once it is up (src/dfu/dfu.c), or the
// next reset swaps the old one back. After reconnecting, verifyUpdate() checks which one runs.
import {
  GROUP_IMAGE, GROUP_OS, IMAGE_STATE, IMAGE_UPLOAD, OP_READ, OP_WRITE, OS_MCUMGR_PARAMS, OS_RESET, SmpReassembler,
  decodeSmp, encodeSmp, fragments, parseMcubootImage, smpError, toHex, uploadBody, uploadChunkLength,
} from "./smp.js";

// One link-layer packet at the board's 251-byte data length (prj.conf). Needs an ATT MTU of at
// least 247, which every Web Bluetooth host negotiates with this board (macOS gets 498).
export const WRITE_BYTES = 244;
// If the board doesn't report its SMP buffer (MCUMGR_PARAMS): Zephyr's default.
const FALLBACK_FRAME_BYTES = 384;
const REPLY_TIMEOUT_MS = 5000;
// The first upload request opens the slot, which can take a while.
const FIRST_UPLOAD_TIMEOUT_MS = 15000;
const MAX_STALLED_REPLIES = 3;
// Upload requests in flight at once, so the next one is on its way while the board answers the
// last: 8.0 -> 11.8 KB/s to a Mac. The board has 4 SMP buffers (MCUMGR_TRANSPORT_NETBUF_COUNT).
export const PIPELINE_DEPTH = 3;

export class SmpClient {
  /** `write(bytes)` sends one ATT write (without response) and resolves once it is queued. */
  constructor(write) {
    this.write = write;
    this.seq = 0;
    this.waiting = new Map(); // by sequence number
    this.reassembler = new SmpReassembler();
    // Requests can overlap, but each one's writes must reach the board back to back.
    this.sending = Promise.resolve();
    this.closed = false;
  }

  /** Feed every notification from the SMP characteristic here. */
  onNotification(bytes) {
    for (const frame of this.reassembler.push(bytes)) {
      let reply;
      try {
        reply = decodeSmp(frame);
      } catch {
        continue;
      }
      const pending = this.waiting.get(reply.seq);
      if (!pending || reply.op !== pending.op || reply.group !== pending.group || reply.id !== pending.id) continue;
      this.settle(reply.seq);
      const error = smpError(reply.body);
      if (error) pending.reject(new Error(error));
      else pending.resolve(reply.body);
    }
  }

  settle(seq) {
    clearTimeout(this.waiting.get(seq)?.timer);
    this.waiting.delete(seq);
  }

  /** Sends one request and resolves with the reply body, or rejects with the board's error. */
  async request(op, group, id, body = {}, { timeoutMs = REPLY_TIMEOUT_MS } = {}) {
    if (this.closed) throw new Error("the board disconnected");
    if (this.waiting.size >= 256) throw new Error("too many SMP requests are waiting");
    while (this.waiting.has(this.seq)) this.seq = (this.seq + 1) & 0xff;
    const seq = this.seq;
    this.seq = (this.seq + 1) & 0xff;
    const frame = encodeSmp({ op, group, id, seq, body });
    let pending;
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(seq);
        this.reassembler.reset();
        reject(new Error("the board didn't answer"));
      }, timeoutMs);
      pending = { resolve, reject, timer, op: op + 1, group, id };
      this.waiting.set(seq, pending);
    });
    const sent = this.sending.then(async () => {
      for (const part of fragments(frame, WRITE_BYTES)) {
        if (this.closed || this.waiting.get(seq) !== pending) throw new Error("SMP request is no longer active");
        await this.write(part);
      }
    }).catch(error => {
      if (this.waiting.get(seq) === pending) this.settle(seq);
      throw error;
    });
    this.sending = sent.catch(() => {});
    // Observe both immediately: a timeout/disconnect must reach the caller even when a GATT
    // write never settles, and must never become an unhandled rejection while writing.
    return Promise.all([sent, reply]).then(([, body]) => body);
  }

  /** Fails every request still waiting, e.g. when the link drops. */
  close(error) {
    this.closed = true;
    for (const [seq, pending] of this.waiting) {
      this.settle(seq);
      pending.reject(error);
    }
    this.reassembler.reset();
  }

  async imageState() {
    return (await this.request(OP_READ, GROUP_IMAGE, IMAGE_STATE)).images ?? [];
  }
}

// An update keeps itself DFU_PROBATION_MS (src/dfu_policy.h) after the page reconnects; the page
// waits that out, with margin, before calling one that hasn't confirmed itself a failure.
export const DFU_PROBATION_MS = 20000;
export const CONFIRM_WAIT_MS = DFU_PROBATION_MS + 15000;
export const CONFIRM_POLL_MS = 2000;

/**
 * Asks `verify()` (a verifyUpdate() of the board) until the update is kept, fails, or
 * CONFIRM_WAIT_MS passes, with `onWait(seconds left)` while it is still on probation.
 */
export async function awaitConfirmation(verify, { sleep, onWait, waitMs = CONFIRM_WAIT_MS, pollMs = CONFIRM_POLL_MS } = {}) {
  let verdict = await verify();
  for (let waited = 0; verdict.pending && waited < waitMs; waited += pollMs) {
    onWait?.(Math.ceil((waitMs - waited) / 1000));
    await sleep(pollMs);
    verdict = await verify();
  }
  return verdict;
}

/**
 * Uploads `bytes` into the board's second slot, as large a piece per request as the board takes and
 * PIPELINE_DEPTH requests at a time, each starting where the one before should end. The first
 * carries the file's SHA-256: firmware with the image check hashes what it wrote and says whether it
 * matches with the last reply, and a mismatch throws (nothing is started). Resolves with `matched`:
 * true, or null from firmware that doesn't check (MCUboot still checks the image when it boots).
 * Aborting `signal` stops it after the replies already on their way; the board drops the partial
 * image when the next upload starts from the beginning.
 */
export async function uploadImage(client, bytes, onProgress, signal) {
  const sha = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  let frameLimit = FALLBACK_FRAME_BYTES;
  try {
    const params = await client.request(OP_READ, GROUP_OS, OS_MCUMGR_PARAMS);
    if (params.buf_size > 0) frameLimit = params.buf_size;
  } catch {
    /* older MCUmgr without the params command: keep the fallback */
  }

  const send = (start) => {
    const end = start + uploadChunkLength(frameLimit, bytes.length, start, sha);
    const reply = client.request(OP_WRITE, GROUP_IMAGE, IMAGE_UPLOAD, uploadBody(bytes.length, start, bytes.subarray(start, end), sha),
      { timeoutMs: start === 0 ? FIRST_UPLOAD_TIMEOUT_MS : REPLY_TIMEOUT_MS });
    reply.catch(() => {}); // awaited in turn below; this only stops an early failure going unhandled
    return { reply, end };
  };
  let matched = null; // what the last piece's reply says of the board's hash check
  const checked = (reply) => {
    if (!Number.isInteger(reply.off) || reply.off < 0 || reply.off > bytes.length) {
      throw new Error("the board sent an invalid upload offset");
    }
    if (reply.off === bytes.length && typeof reply.match === "boolean") matched = reply.match;
    return reply.off;
  };

  let acked = 0; // where the board says to continue
  let next = 0; // where the next request starts
  let stalled = 0;
  const inFlight = [];
  onProgress?.(0);
  while (acked < bytes.length) {
    signal?.throwIfAborted();
    // The first request goes alone: it opens the slot.
    while (inFlight.length < (acked === 0 ? 1 : PIPELINE_DEPTH) && next < bytes.length) {
      const request = send(next);
      inFlight.push(request);
      next = request.end;
    }
    const { reply, end } = inFlight.shift();
    let off = checked(await reply);
    signal?.throwIfAborted();
    if (off !== end) {
      // The board didn't take this piece whole (or rewound), so it refuses those sent after it.
      // Let them settle, then carry on from where its latest reply says.
      for (const result of await Promise.allSettled(inFlight.splice(0).map((request) => request.reply))) {
        if (result.status === "fulfilled") off = checked(result.value);
      }
      next = off;
    }
    stalled = off > acked ? 0 : stalled + 1;
    if (stalled >= MAX_STALLED_REPLIES) throw new Error("the upload isn't progressing");
    acked = off;
    onProgress?.(acked / bytes.length);
  }
  if (matched === false) {
    throw new Error("the board's copy of the image doesn't match what was sent (SHA-256): try again");
  }
  return { matched };
}

/**
 * Puts the image in `bytes` (zephyr.signed.bin) on the board and resets it into the new firmware.
 * `onStage` hears "uploading", "restarting". Resolves with the parsed image once the board has
 * taken the reset command; it then drops the connection. Resolves with `alreadyRunning` instead,
 * without resetting, if the board runs this image already. Aborting `signal` stops it, with an
 * AbortError, until the image is marked to start: after that the board would start it at its next
 * reset anyway, so the sequence goes on.
 */
export async function updateFirmware(client, bytes, { onStage, onProgress, signal } = {}) {
  const image = parseMcubootImage(bytes);
  const hash = toHex(image.hash);
  signal?.throwIfAborted();
  const slots = await client.imageState();
  if (slots.some((slot) => slot.active && toHex(slot.hash) === hash)) return { ...image, alreadyRunning: true };

  // An earlier attempt may have got the image across already.
  if (!slots.some((slot) => slot.slot === 1 && toHex(slot.hash) === hash)) {
    onStage?.("uploading");
    await uploadImage(client, bytes, onProgress, signal);
    const uploaded = (await client.imageState()).find((slot) => slot.slot === 1);
    if (toHex(uploaded?.hash) !== hash) throw new Error("the board doesn't hold the uploaded image (hash mismatch)");
  }

  signal?.throwIfAborted();
  onStage?.("restarting");
  await client.request(OP_WRITE, GROUP_IMAGE, IMAGE_STATE, { hash: image.hash, confirm: false });
  // The board resets ~250 ms after replying, so the link can drop before the reply arrives.
  await client.request(OP_WRITE, GROUP_OS, OS_RESET).catch(() => {});
  return { ...image, alreadyRunning: false };
}

/**
 * After the board comes back: whether it runs `image` and has confirmed it. A board that rolled
 * back runs its previous firmware, the new one swapped back into the second slot. One whose
 * bootloader refused the image (not signed with the key it trusts, or damaged) never ran it, and
 * MCUboot erased it from the second slot.
 */
export async function verifyUpdate(client, image) {
  const slots = await client.imageState();
  const running = slots.find((slot) => slot.active);
  if (!running) return { ok: false, reason: "the board didn't report its running firmware" };
  if (toHex(running.hash) !== toHex(image.hash)) {
    const waiting = slots.find((slot) => slot.slot === 1 && toHex(slot.hash) === toHex(image.hash));
    if (waiting?.pending) {
      return {
        ok: false,
        reason: `the board never restarted: it still runs v${running.version}, with the new firmware waiting. Press its RESET button to start it`,
      };
    }
    return {
      ok: false,
      reason: waiting
        ? `the board rolled back to v${running.version}: the new firmware didn't start properly`
        : `the board refused the image and kept v${running.version}: it isn't signed with the key this board's bootloader trusts (or it was damaged)`,
    };
  }
  if (!running.confirmed) return { ok: false, pending: true, reason: "the new firmware hasn't confirmed itself yet" };
  return { ok: true };
}
