(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./firmware.js') : root.P4Firmware);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Flasher = api;
})(typeof globalThis === 'object' ? globalThis : this, function (firmware) {
  'use strict';
  const chipNames = {18: 'p4', 13: 'c6', 23: 'c5'};
  function aborted() { const error = new Error('Serial flashing was cancelled. A partial factory write may need recovery.'); error.name = 'AbortError'; return error; }
  class Session {
    constructor({serial = globalThis.navigator?.serial, loadLibrary = () => import('./vendor/esptool-0.7.1.js'), onLog = () => {}} = {}) {
      this.serial = serial; this.loadLibrary = loadLibrary; this.onLog = onLog;
      this.state = 'disconnected'; this.identity = null; this.epoch = 0;
      this.transport = null; this.loader = null; this.closeTask = null;
    }
    current(epoch) { if (epoch !== this.epoch) throw aborted(); }
    log(message) { this.onLog(String(message).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').slice(0, 500)); }
    async connect() {
      if (!this.serial?.requestPort) throw new Error('Serial flashing needs desktop Chrome or Edge on HTTPS or localhost.');
      if (this.state !== 'disconnected' || this.closeTask || this.transport) throw new Error('Disconnect the current flasher before opening another port.');
      this.state = 'connecting'; this.identity = null;
      const epoch = ++this.epoch;
      let ownedTransport = null;
      try {
        // Request the picker before the first await so Chrome retains the click
        // activation. Only this board's CH343 bridge is offered, never UVC.
        const port = await this.serial.requestPort({filters: [{usbVendorId: 0x1a86, usbProductId: 0x55d3}]});
        this.current(epoch);
        if (port.readable || port.writable) throw new Error('This port is already open. Disconnect its camera controls or serial monitor first.');
        const library = await this.loadLibrary(); this.current(epoch);
        // Upstream 0.7.1 releases its writer only after a successful OS write.
        // Ensure unplug/write failures cannot strand a lock and hang cleanup.
        class ReliableTransport extends library.Transport {
          async write(data) {
            if (!this.device.writable) throw new Error('The USB serial device disconnected.');
            const writer = this.device.writable.getWriter();
            this.activeWriter = writer;
            try { await writer.write(this.slipWriter(data)); }
            finally { this.activeWriter = null; writer.releaseLock(); }
          }
          async disconnect() {
            if (this.activeWriter) { try { await this.activeWriter.abort(); } catch (_) {} }
            await super.disconnect();
          }
        }
        const transport = new ReliableTransport(port, false);
        ownedTransport = transport;
        this.transport = transport;
        const terminal = {clean() {}, write: (line) => this.log(line), writeLine: (line) => this.log(line)};
        // Staying at ROM baud avoids reopening a CH343 port and resetting the
        // P4 between chip detection and writing. The flasher compresses data.
        const loader = new library.ESPLoader({transport, baudrate: 115200, romBaudrate: 115200, terminal, debugLogging: false});
        this.loader = loader;
        const description = await loader.main('default_reset'); this.current(epoch);
        const chip = chipNames[loader.chip?.IMAGE_CHIP_ID];
        if (!chip) throw new Error('The selected port is not a supported P4, C5 or C6 chip.');
        if (loader.secureDownloadMode) throw new Error('This chip uses secure download mode. Use its dedicated signed/encrypted update procedure.');
        const security = loader.securityInfoCache;
        const cryptCount = security?.flashCryptCnt || 0;
        const flashEncrypted = (cryptCount.toString(2).match(/1/g) || []).length % 2 !== 0;
        if (security?.parsedFlags?.SECURE_BOOT_EN || flashEncrypted) throw new Error('This chip uses secure boot or flash encryption. Use its dedicated signed/encrypted update procedure.');
        this.identity = {chip, description: String(description)};
        this.state = 'connected';
        return {...this.identity};
      } catch (error) {
        try { if (ownedTransport && this.transport === ownedTransport) await this.closeTransport(); } catch (_) {}
        if (epoch === this.epoch) this.state = 'disconnected';
        throw epoch === this.epoch ? error : aborted();
      }
    }
    async write(image, {radio, onProgress = () => {}} = {}) {
      if (this.state !== 'connected' || !this.loader) throw new Error('Connect and identify the P4 serial port first.');
      const epoch = this.epoch;
      const ownedTransport = this.transport;
      this.state = 'validating';
      try {
        // Recheck the approved bytes at the point of use; metadata, filenames
        // and a prior UI check cannot authorize a different flash operation.
        const verified = await firmware.inspect(image?.bytes); this.current(epoch);
        if (verified.sha256 !== image.sha256) throw new Error('The selected firmware changed after review. Choose the file again.');
        if (verified.kind !== 'factory' || verified.chip !== 'p4') throw new Error('ROM recovery needs the P4 factory .bin. Application and radio images use the running camera update connection.');
        if (this.identity.chip !== verified.chip) throw new Error(`The port is ${this.identity.chip.toUpperCase()}, but the factory image is P4. No flash was written.`);
        if (!['c5', 'c6'].includes(radio) || radio !== verified.radio) throw new Error('Choose the board’s actual C5/C6 radio variant and its matching P4 factory image.');
        this.state = 'writing';
        await this.loader.writeFlash({fileArray: [{data: verified.bytes, address: 0}], flashSize: 'detect', flashMode: 'keep', flashFreq: 'keep', eraseAll: false, compress: true,
          calculateMD5Hash: firmware.md5,
          reportProgress: (_file, written, total) => {
            this.current(epoch);
            const fraction = total > 0 ? Math.max(0, Math.min(1, written / total)) : 0;
            onProgress({phase: 'writing', written: Math.floor(fraction * verified.size), total: verified.size, percent: Math.floor(fraction * 100)});
          }});
        this.current(epoch);
        // writeFlash compares the flash MD5 with calculateMD5Hash before it
        // resolves. Reboot only after that readback verification succeeds.
        onProgress({phase: 'verified', written: verified.size, total: verified.size, percent: 100});
        let restartError = null;
        try { await this.loader.after('hard_reset'); } catch (error) { restartError = error.message || String(error); }
        this.current(epoch);
        return {verified: true, restartRequested: !restartError, restartError, chip: verified.chip, radio: verified.radio, version: verified.version};
      } catch (error) {
        throw epoch === this.epoch ? error : aborted();
      } finally {
        try { if (this.transport === ownedTransport) await this.closeTransport(); } finally { if (epoch === this.epoch) this.state = 'disconnected'; }
      }
    }
    async closeTransport() {
      if (this.closeTask) return this.closeTask;
      const transport = this.transport;
      if (!transport) { this.loader = null; return; }
      // The official transport starts at baudrate 0 and changes it only after
      // open() succeeds. Never close or wait on another owner's open port.
      if (transport.baudrate === 0) { this.transport = null; this.loader = null; return; }
      let closed = false;
      this.closeTask = Promise.resolve().then(() => transport.disconnect());
      try { await this.closeTask; closed = true; }
      finally { this.closeTask = null; if (closed) { this.transport = null; this.loader = null; } }
    }
    async disconnect() {
      ++this.epoch;
      try { await this.closeTransport(); }
      finally { this.state = 'disconnected'; this.identity = null; }
    }
    async cancel() { await this.disconnect(); }
  }
  return {Session};
});
