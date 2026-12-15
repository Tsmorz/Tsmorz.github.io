import {document, window} from './central-context.js';
// The last crash's core dump, as a board keeps it (src/crash/crash_dump.c): read out in pieces,
// checked against the CRC the board sealed it with, and saved for `task coredump` to decode against
// that firmware's ELF. Pure (the board's reads and writes are passed in), so
// tests/dashboard/crash.test.mjs runs it in Node.
import { CRASH_COMMANDS, crc32, decodeCrashChunk, decodeCrashStatus, encodeCrashRequest } from "./wire.js";

/**
 * Reads the whole dump: `write(bytes)` sends a request, `read()` resolves with the reply's DataView.
 * Resolves with { status, bytes }, or { status, bytes: null } if the board holds none. Throws if a
 * piece doesn't come back where asked, or the whole doesn't match the board's CRC.
 */
export async function readCrashDump({ write, read }, onProgress) {
  await write(encodeCrashRequest({ command: CRASH_COMMANDS.status }));
  const status = decodeCrashStatus(await read());
  if (!status) throw new Error("the board's crash status didn't make sense");
  if (!status.present) return { status, bytes: null };
  const bytes = new Uint8Array(status.length);
  let offset = 0;
  while (offset < status.length) {
    await write(encodeCrashRequest({ command: CRASH_COMMANDS.read, offset }));
    const chunk = decodeCrashChunk(await read());
    if (!chunk || chunk.offset !== offset || chunk.bytes.length === 0 || offset + chunk.bytes.length > status.length) {
      throw new Error(`the crash report's piece at ${offset} didn't come back`);
    }
    bytes.set(chunk.bytes, offset);
    offset += chunk.bytes.length;
    onProgress?.(offset / status.length);
  }
  await write(encodeCrashRequest({ command: CRASH_COMMANDS.status }));
  if (crc32(bytes) !== status.crc32) throw new Error("the crash report arrived damaged (CRC): try again");
  return { status, bytes };
}

/** One line on a board's crash status, for its health panel. */
export function crashSummary(status) {
  if (!status) return "";
  if (!status.present) return "No crash recorded.";
  const size = status.length >= 1024 ? `${(status.length / 1024).toFixed(1)} KB` : `${status.length} B`;
  return `This board crashed: a ${size} core dump${status.truncated ? " (cut short)" : ""} is waiting. Download it and run task coredump FILE=… on the firmware it ran.`;
}

/** A file name for a board's crash report. */
export const crashFileName = (boardId, when = new Date()) =>
  `crash-${boardId ?? "board"}-${when.toISOString().replaceAll(":", "").replace(/\..+/, "")}.bin`;
