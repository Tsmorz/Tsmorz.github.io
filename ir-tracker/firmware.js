(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Firmware = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const MAX_BYTES = 32 * 1024 * 1024;
  const CHIPS = {18: 'p4', 13: 'c6', 23: 'c5'};
  const PROJECT = 'p4-ir-tracker';
  const le16 = (b, p) => b[p] | b[p + 1] << 8;
  const le32 = (b, p) => (b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24) >>> 0;
  const hex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  function fail(message) { throw new Error(message); }
  function ascii(b, at, size, field) {
    const bytes = b.subarray(at, at + size), end = bytes.indexOf(0);
    if (bytes.length !== size || end < 0 || bytes.subarray(0, end).some((v) => v < 32 || v > 126)) fail(`The firmware ${field} is invalid.`);
    return String.fromCharCode(...bytes.subarray(0, end));
  }
  async function sha256(bytes, crypto = globalThis.crypto) {
    if (!crypto?.subtle) fail('Firmware verification needs HTTPS or localhost.');
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  }
  // RFC 1321 MD5 is used only for the ESP partition table and ROM readback.
  // ESP image integrity is checked independently with its appended SHA-256.
  function md5(bytes) {
    const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
    padded.set(bytes); padded[bytes.length] = 128;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, (bytes.length * 8) >>> 0, true);
    view.setUint32(padded.length - 4, Math.floor(bytes.length / 0x20000000), true);
    const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const constants = Array.from({length: 64}, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
    const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (let at = 0; at < padded.length; at += 64) {
      let [a, b, c, d] = state;
      for (let i = 0; i < 64; ++i) {
        const round = i >>> 4;
        const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
        const index = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
        const sum = (a + f + constants[i] + view.getUint32(at + 4 * index, true)) >>> 0;
        const shift = shifts[4 * round + i % 4];
        const next = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
        a = d; d = c; c = b; b = next;
      }
      state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
      state[2] = (state[2] + c) >>> 0; state[3] = (state[3] + d) >>> 0;
    }
    const result = new Uint8Array(16), out = new DataView(result.buffer);
    state.forEach((v, i) => out.setUint32(i * 4, v, true));
    return hex(result);
  }
  async function imageAt(bytes, start, {application = true, exact = true, crypto} = {}) {
    if (start + 24 > bytes.length || bytes[start] !== 0xe9) fail('Choose an ESP-IDF .bin image for this project.');
    const count = bytes[start + 1], chip = CHIPS[le16(bytes, start + 12)];
    if (!chip || count < 1 || count > 16) fail('The firmware targets an unsupported chip or has an invalid image header.');
    if (bytes[start + 23] !== 1) fail('The firmware has no appended SHA-256. Use a release or a current project build.');
    let at = start + 24, checksum = 0xef, firstSize = 0;
    for (let i = 0; i < count; ++i) {
      if (at + 8 > bytes.length) fail('The firmware file is cut short.');
      const length = le32(bytes, at + 4); at += 8;
      if (!length || length > bytes.length - at) fail('The firmware segment is cut short or invalid.');
      if (!i) firstSize = length;
      for (let p = at; p < at + length; ++p) checksum ^= bytes[p];
      at += length;
    }
    const checksumAt = start + ((at - start) | 15), end = checksumAt + 33;
    if (end > bytes.length) fail('The firmware checksum or SHA-256 is cut short.');
    if (bytes.subarray(at, checksumAt).some((v) => v !== 0) || bytes[checksumAt] !== checksum) fail('The firmware file is damaged (checksum).');
    if (exact && end !== bytes.length) fail('The application has extra data. Choose the app .bin, or a supported factory image.');
    const calculated = await sha256(bytes.subarray(start, checksumAt + 1), crypto);
    if (hex(calculated) !== hex(bytes.subarray(checksumAt + 1, end))) fail('The firmware file is damaged (SHA-256).');
    let project = '', version = '', radio = null;
    if (application) {
      const desc = start + 32;
      if (firstSize < 256 || le32(bytes, desc) !== 0xabcd5432) fail('This is not an ESP-IDF application image.');
      project = ascii(bytes, desc + 48, 32, 'project'); version = ascii(bytes, desc + 16, 32, 'version');
      if (!version) fail('The firmware version is missing.');
      if (chip === 'p4') {
        if (project !== PROJECT) fail('Choose P4 IR Tracker firmware, rather than another P4 application.');
        const variant = desc + 256;
        if (firstSize < 288 || le32(bytes, variant) !== 0x56524950 || le16(bytes, variant + 4) !== 1 || ascii(bytes, variant + 8, 16, 'variant') !== PROJECT) fail('This P4 image has no supported C5/C6 board marker. Use a current project build.');
        radio = CHIPS[le16(bytes, variant + 6)];
        if (radio !== 'c5' && radio !== 'c6') fail('The P4 image has an unsupported radio variant.');
      } else {
        if (project !== 'network_adapter') fail('Choose the ESP-Hosted radio image for this project.');
        radio = chip;
      }
    }
    return {chip, radio, project, version, end};
  }
  function partitionTable(bytes) {
    const start = 0x8000, entries = [];
    let at = start, digest = false;
    for (; at + 32 <= Math.min(bytes.length, start + 0x1000); at += 32) {
      const magic = le16(bytes, at);
      if (magic === 0xffff) break;
      if (magic === 0xebeb) {
        if (bytes.subarray(at + 2, at + 16).some((v) => v !== 255) || md5(bytes.subarray(start, at)) !== hex(bytes.subarray(at + 16, at + 32))) fail('The factory partition table is damaged.');
        digest = true; break;
      }
      if (magic !== 0x50aa) fail('The factory partition table is invalid.');
      entries.push({type: bytes[at + 2], subtype: bytes[at + 3], offset: le32(bytes, at + 4), size: le32(bytes, at + 8), name: ascii(bytes, at + 12, 16, 'partition name'), flags: le32(bytes, at + 28)});
    }
    const expected = [[1, 2, 0x9000, 0x6000, 'nvs'], [1, 0, 0xf000, 0x2000, 'otadata'], [0, 0x10, 0x20000, 0x700000, 'app0'], [0, 0x11, 0x720000, 0x700000, 'app1'], [1, 3, 0xe20000, 0x10000, 'coredump']];
    if (!digest || entries.length !== expected.length || entries.some((entry, i) => JSON.stringify([entry.type, entry.subtype, entry.offset, entry.size, entry.name]) !== JSON.stringify(expected[i]) || entry.flags !== 0)) fail('This factory image has a different flash layout. Choose a P4 IR Tracker factory release.');
    return entries;
  }
  async function inspect(input, {crypto} = {}) {
    if (!(input instanceof Uint8Array) || input.length < 24 || input.length > MAX_BYTES) fail('Choose one .bin firmware file, up to 32 MB.');
    // Keep an owned copy: a caller cannot change the approved bytes by retaining
    // the original File/ArrayBuffer while an update is in progress.
    const bytes = input.slice();
    let details, kind, writeAddress;
    if (bytes[0] === 0xe9) {
      details = await imageAt(bytes, 0, {crypto}); kind = 'application'; writeAddress = null;
    } else {
      if (bytes.length <= 0x20000 || bytes.subarray(0, 0x2000).some((v) => v !== 255)) fail('This is not a supported P4 factory image.');
      const boot = await imageAt(bytes, 0x2000, {application: false, exact: false, crypto});
      if (boot.chip !== 'p4' || boot.end > 0x8000) fail('The factory bootloader is not for this P4 layout.');
      partitionTable(bytes);
      details = await imageAt(bytes, 0x20000, {exact: false, crypto});
      if (details.chip !== 'p4' || details.end - 0x20000 > 0x700000 || bytes.subarray(details.end).some((v) => v !== 255)) fail('The factory application does not fit the P4 layout.');
      kind = 'factory'; writeAddress = 0;
    }
    const digest = hex(await sha256(bytes, crypto));
    const {end, ...identity} = details;
    return {kind, ...identity, size: bytes.length, writeAddress, bytes, sha256: digest};
  }
  return {MAX_BYTES, inspect, sha256, md5};
});
