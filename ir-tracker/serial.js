(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4Serial = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const PREFIX = '@P4IR ', MAX_REQUEST = 1024, MAX_REPLY = 16384;
  const encoder = new TextEncoder();
  const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const idOk = (v) => Number.isInteger(v) && v > 0 && v <= 0xffffffff;
  const credentials = new WeakMap();
  let credentialGeneration = 0;
  function identity(value) {
    if (!object(value) || typeof value.device_id !== 'string' || !/^[0-9a-f]{12}$/.test(value.device_id) || /^0{12}$/.test(value.device_id)) throw new Error('The device did not provide a valid camera identity.');
    return {device_id: value.device_id, name: typeof value.name === 'string' ? value.name.slice(0, 64) : '', host: typeof value.host === 'string' ? value.host.slice(0, 80) : ''};
  }
  function hello(value) {
    if (!object(value) || value.protocol !== 'p4ir.serial' || value.version !== 1 || typeof value.auth_required !== 'boolean' || typeof value.authenticated !== 'boolean' || !Array.isArray(value.capabilities)) throw new Error('This device needs firmware with P4 IR serial dashboard support (version 1).');
    return {...value, identity: identity(value.identity), capabilities: value.capabilities.filter((v) => typeof v === 'string')};
  }
  class LineDecoder {
    constructor(receive, invalid = () => {}) { this.receive = receive; this.invalid = invalid; this.line = ''; this.dropping = false; this.decoder = new TextDecoder(); }
    push(bytes) {
      const text = typeof bytes === 'string' ? bytes : this.decoder.decode(bytes, {stream: true});
      for (const char of text) {
        if (char === '\n') {
          const line = this.line.endsWith('\r') ? this.line.slice(0, -1) : this.line;
          if (!this.dropping && line.startsWith(PREFIX)) {
            try {
              const v = JSON.parse(line.slice(PREFIX.length));
              if (!object(v) || v.v !== 1 || !idOk(v.id) || typeof v.ok !== 'boolean' || (v.ok ? !object(v.data) : typeof v.error !== 'string')) throw new Error('Invalid serial reply');
              this.receive(v);
            } catch (_) { this.invalid('An invalid serial reply was ignored.'); }
          }
          this.line = ''; this.dropping = false;
        } else if (!this.dropping) {
          if (this.line.length >= MAX_REPLY) { this.line = ''; this.dropping = true; this.invalid('An oversized serial line was ignored.'); }
          else this.line += char;
        }
      }
    }
  }
  class Transport {
    constructor({timeoutMs = 5000, startupTimeoutMs = 1500, onDisconnect = () => {}, onProtocolError = () => {}} = {}) {
      this.timeoutMs = timeoutMs; this.startupTimeoutMs = startupTimeoutMs; this.onDisconnect = onDisconnect; this.onProtocolError = onProtocolError;
      this.port = null; this.reader = null; this.writer = null; this.pending = null; this.connected = false; this.sequence = 0; this.epoch = 0; this.queue = Promise.resolve(); this.closing = null;
    }
    async open(port) {
      if (this.port || this.connected) throw new Error('This serial connection is already open.');
      if (this.closing) await this.closing;
      this.closing = null; this.readTask = null; this.queue = Promise.resolve();
      this.port = port;
      try {
        await port.open({baudRate: 115200, bufferSize: 32768});
        // Keep the console bridge out of the flash/reset state where supported.
        if (port.setSignals) await port.setSignals({dataTerminalReady: false, requestToSend: false});
        if (!port.readable || !port.writable) throw new Error('The serial device did not open a data channel.');
        this.reader = port.readable.getReader(); this.writer = port.writable.getWriter(); this.connected = true; this.epoch++;
        const decoder = new LineDecoder((reply) => this.receive(reply), this.onProtocolError);
        this.readTask = this.readLoop(decoder, this.reader);
      } catch (error) { await this.close(error); throw error; }
      return this;
    }
    async readLoop(decoder, reader) {
      let reason = new Error('The camera disconnected. WiFi returns when its session expires.');
      try {
        while (this.connected) { const {value, done} = await reader.read(); if (done) break; if (value) decoder.push(value); }
      } catch (error) { reason = error; }
      finally { try { reader.releaseLock(); } catch (_) {} if (this.reader === reader) this.reader = null; }
      if (this.connected) void this.close(reason);
    }
    receive(reply) {
      const p = this.pending;
      if (!p || reply.id !== p.id) return;
      this.pending = null; clearTimeout(p.timer);
      if (reply.ok) p.resolve(reply.data);
      else { const error = new Error(reply.error.slice(0, 300)); error.device = true; p.reject(error); }
    }
    request(op, args = {}, {startup = false} = {}) {
      const epoch = this.epoch;
      const run = () => {
        if (!this.connected || epoch !== this.epoch) throw new Error('Connect the camera again before sending a command.');
        return this.send(op, args, startup && op === 'hello');
      };
      const result = this.queue.then(run, run); this.queue = result.catch(() => {}); return result;
    }
    async send(op, args, startup = false) {
      if (typeof op !== 'string' || !/^[a-z_]{1,24}$/.test(op) || !object(args)) throw new Error('Invalid camera command.');
      const id = this.sequence = this.sequence >= 0xffffffff ? 1 : this.sequence + 1;
      const bytes = encoder.encode(PREFIX + JSON.stringify({v: 1, id, op, args}) + '\n');
      if (bytes.length > MAX_REQUEST) throw new Error('The camera command is too large.');
      let pending;
      const response = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending !== pending) return;
          this.pending = null;
          const error = new Error('The camera did not answer. Check its firmware and reconnect.'); error.timeout = true; reject(error);
          // A console bridge can restart the board on open. Only the public
          // greeting may retry while firmware is still installing its RX path.
          if (!startup) void this.close(new Error('Serial reply timed out.'));
        }, startup ? this.startupTimeoutMs : this.timeoutMs);
        pending = {id, resolve, reject, timer}; this.pending = pending;
      });
      // Disconnection can reject while a slow OS write is still pending.
      // Attach immediately; the returned promise still reports the failure.
      response.catch(() => {});
      try { await this.writer.write(bytes); }
      catch (error) { if (this.pending === pending) { this.pending = null; clearTimeout(pending.timer); pending.reject(error); } void this.close(error); }
      return response;
    }
    close(reason = null) {
      if (this.closing) return this.closing;
      const port = this.port, reader = this.reader, writer = this.writer, wasOpen = this.connected;
      this.connected = false; this.epoch++; this.port = null; this.writer = null;
      if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(reason || new Error('The serial connection was closed.')); this.pending = null; }
      if (wasOpen) this.onDisconnect(reason);
      this.closing = (async () => {
        if (reader) { try { await reader.cancel(); } catch (_) {} }
        if (this.readTask) { try { await this.readTask; } catch (_) {} }
        if (writer) { try { writer.releaseLock(); } catch (_) {} }
        if (port) { try { await port.close(); } catch (_) {} }
      })();
      return this.closing;
    }
  }
  class Camera {
    constructor({transport, changed = () => {}, now = () => Date.now(), pollMs = 1200} = {}) {
      this.changed = changed; this.now = now; this.pollMs = pollMs;
      this.transport = transport || new Transport();
      this.transport.onDisconnect = (error) => this.lost(error);
      this.state = {phase: 'disconnected', identity: null, authenticated: false, authRequired: true, capabilities: [], status: null, settings: null, microphone: null, objects: [], poses: [], tags: {}, seenAt: 0, message: '', busy: false, priority: false};
      this.epoch = 0; this.pollTimer = null; this.heartbeatTimer = null; this.expectedId = ''; this.loopRunning = false; this.nextObjects = 0; this.nextMicrophone = 0; this.tagIndex = 0; this.updating = false; this.audioStreaming = false;
    }
    emit() { this.changed(this.state); }
    canEdit() { return this.transport.connected && this.state.phase === 'connected' && this.state.authenticated && !!this.state.status && this.now() - this.state.seenAt < 6000 && !this.state.busy; }
    supported(op) { return this.state.capabilities.includes(op); }
    revoke(message) {
      credentials.delete(this);
      clearTimeout(this.heartbeatTimer); this.heartbeatTimer = null; this.nextObjects = 0; this.nextMicrophone = 0; this.tagIndex = 0;
      Object.assign(this.state, {authenticated: false, priority: false, settings: null, microphone: null, objects: [], poses: [], tags: {}, message}); this.emit();
    }
    async command(op, args = {}, options) {
      const epoch = this.epoch;
      try { return await this.transport.request(op, args, options); }
      catch (error) {
        if (epoch === this.epoch && error.device && /^(Authenticate with this camera's password first|Set a camera password over WiFi first)/.test(error.message)) {
          this.revoke('Your camera sign-in expired. Enter its password again.');
        }
        throw error;
      }
    }
    async greeting(epoch) {
      for (let attempt = 0; attempt < 12; attempt++) {
        try { return hello(await this.command('hello', {}, {startup: true})); }
        catch (error) {
          if (!error.timeout || epoch !== this.epoch || !this.transport.connected) throw error;
          if (attempt === 11) throw new Error('No serial dashboard reply. Check the camera firmware and reconnect after it finishes booting.');
          this.state.message = 'Waiting for the camera to finish starting…'; this.emit();
        }
      }
    }
    async connect(port, expectedId = '') {
      credentials.delete(this);
      this.state.microphone = null; this.nextMicrophone = 0;
      const epoch = ++this.epoch; this.expectedId = expectedId; this.state.phase = 'connecting'; this.state.message = 'Checking camera identity…'; this.emit();
      try {
        await this.transport.open(port);
        const data = await this.greeting(epoch);
        if (epoch !== this.epoch) return;
        if (expectedId && data.identity.device_id !== expectedId) throw new Error('A different camera is connected to this port. Disconnect and add it as a new camera.');
        this.expectedId = data.identity.device_id; this.state.identity = data.identity; this.state.capabilities = data.capabilities;
        this.state.authRequired = data.auth_required; this.state.authenticated = data.authenticated;
        this.state.phase = 'connected'; this.state.message = !data.auth_required ? 'Set a camera password over WiFi first, then reconnect here.' : !data.authenticated ? 'Enter this camera’s password to use its controls.' : ''; this.emit();
        await this.refresh(epoch); this.schedule(epoch);
      } catch (error) { if (epoch === this.epoch) { this.state.message = error.message; await this.transport.close(); this.lost(error); } throw error; }
    }
    lost(error) {
      credentials.delete(this);
      this.audioStreaming = false;
      ++this.epoch; clearTimeout(this.pollTimer); clearTimeout(this.heartbeatTimer); this.pollTimer = this.heartbeatTimer = null;
      Object.assign(this.state, {phase: 'disconnected', authenticated: false, priority: false, busy: false, status: null, settings: null, microphone: null, objects: [], poses: [], tags: {}, seenAt: 0, message: error?.message || 'Disconnected. WiFi returns when the camera’s session expires.'}); this.emit();
    }
    async signIn(token) {
      if (!this.transport.connected || this.state.busy) throw new Error('Connect the camera first.');
      if (typeof token !== 'string' || !token || encoder.encode(token).length > 64 || /[\x00-\x1f\x7f]/.test(token)) throw new Error('Enter a password of at most 64 bytes, without control characters.');
      credentials.delete(this);
      this.state.busy = true; this.emit(); const epoch = this.epoch;
      try {
        const data = await this.command('auth', {token});
        if (epoch !== this.epoch) return;
        if (data.authenticated !== true) throw new Error('The camera did not confirm sign-in.');
        this.state.authenticated = true; this.state.message = ''; await this.refresh(epoch);
        if (epoch === this.epoch && this.state.authenticated && !this.state.message && this.transport.connected && this.state.identity?.device_id === this.expectedId && this.state.status && this.now() - this.state.seenAt >= 0 && this.now() - this.state.seenAt < 6000)
          credentials.set(this, {token, epoch, id: this.expectedId, transport: this.transport, generation: ++credentialGeneration});
      } catch (error) { if (epoch === this.epoch) this.revoke(error.message); throw error; }
      finally { if (epoch === this.epoch) { this.state.busy = false; this.emit(); } }
    }
    networkAccess() {
      const grant = credentials.get(this), camera = this;
      const valid = () => {
        if (!grant || credentials.get(camera) !== grant) return false;
        const current = camera.epoch === grant.epoch && camera.transport === grant.transport && camera.transport.connected &&
          camera.state.phase === 'connected' && camera.state.authenticated && !camera.updating && camera.expectedId === grant.id && camera.state.identity?.device_id === grant.id &&
          !!camera.state.status && camera.now() - camera.state.seenAt >= 0 && camera.now() - camera.state.seenAt < 6000;
        if (!current) credentials.delete(camera);
        return current;
      };
      if (!valid()) return null;
      return Object.freeze({id: grant.id, name: this.state.identity.name, host: `http://p4-ir-${grant.id}.local`, epoch: grant.epoch, generation: grant.generation, valid,
        revoke() { if (credentials.get(camera) === grant) credentials.delete(camera); },
        async unlock(session, current = () => true) {
          if (!valid() || !current()) throw new Error('The USB camera sign-in expired. Unlock the camera again.');
          await session.identify(true);
          if (!valid() || !current() || session.identity?.device_id !== grant.id || session.ownerId !== grant.id) throw new Error('The network address does not match the connected USB camera.');
          try {
            await session.signIn(grant.token, {id: grant.id, valid: () => valid() && current()});
            if (!valid() || !current()) throw new Error('The USB camera connection changed while unlocking.');
          } catch (error) { if (current() && credentials.get(camera) === grant) credentials.delete(camera); throw error; }
        }});
    }
    schedule(epoch) { clearTimeout(this.pollTimer); if (!this.updating && this.transport.connected && epoch === this.epoch) this.pollTimer = setTimeout(async () => { await this.refresh(epoch); this.schedule(epoch); }, this.pollMs); }
    async refresh(epoch = this.epoch) {
      if (!this.transport.connected || this.loopRunning || this.updating) return;
      this.loopRunning = true;
      try {
        const status = await this.command('status');
        if (epoch !== this.epoch || this.updating) return;
        const current = identity(status.identity);
        if (current.device_id !== this.expectedId) throw new Error('Camera identity changed. Reconnect before continuing.');
        if (!object(status.camera) || !object(status.wifi) || !object(status.session)) throw new Error('The camera status is incomplete.');
        if (this.state.status && Number(status.uptime_s) < Number(this.state.status.uptime_s)) throw new Error('The camera restarted. Reconnect to start a new session.');
        this.state.identity = current; this.state.status = status; this.state.seenAt = this.now();
        if (this.state.authenticated) {
          if (!this.state.settings && this.supported('settings')) { const data = await this.command('settings'); if (epoch !== this.epoch) return; this.state.settings = data; }
          if (!this.audioStreaming && this.now() >= this.nextMicrophone && this.supported('microphone')) {
            const data = await this.command('microphone'); if (epoch !== this.epoch) return;
            if (!object(data) || data.camera_id !== this.expectedId || data.source_id !== 'native') throw new Error('The microphone did not identify this camera.');
            this.state.microphone = data; this.nextMicrophone = this.now() + 5000;
          }
          if (this.now() >= this.nextObjects && this.supported('objects')) { const data = await this.command('objects'); if (epoch !== this.epoch) return; this.state.objects = Array.isArray(data.objects) ? data.objects.slice(0, 4) : []; this.nextObjects = this.now() + 10000; }
          if (!this.audioStreaming && this.supported('poses')) { const data = await this.command('poses'); if (epoch !== this.epoch) return; this.state.poses = Array.isArray(data.objects) ? data.objects.slice(0, 4) : []; }
          const tags = this.state.objects.filter((v) => v.enrolled && /^[0-9a-fA-F]{16}$/.test(v.object_id));
          if (!this.audioStreaming && tags.length && this.supported('tag')) { const tag = tags[this.tagIndex++ % tags.length]; const data = await this.command('tag', {object_id: tag.object_id}); if (epoch !== this.epoch) return; this.state.tags[tag.object_id] = {...data, seenAt: this.now()}; }
        }
        this.state.message = !this.state.authRequired ? 'Set a camera password over WiFi first, then reconnect here.' : !this.state.authenticated ? 'Enter this camera’s password to use its controls.' : ''; this.emit();
      } catch (error) { if (epoch === this.epoch) { credentials.delete(this); this.state.message = error.message; this.emit(); if (!error.device) await this.transport.close(error); } }
      finally { this.loopRunning = false; }
    }
    async set(name, value) {
      if (!this.canEdit() || !this.supported('set')) throw new Error('Wait for a fresh signed-in camera connection.');
      const setting = this.state.settings?.settings?.find((s) => s.name === name);
      if (!setting || !Number.isInteger(value) || value < setting.min || value > setting.max) throw new Error('Choose a value within the camera’s range.');
      this.state.busy = true; this.emit(); const epoch = this.epoch;
      try { await this.command('set', {name, value}); if (epoch !== this.epoch) return; this.state.settings = await this.command('settings'); if (epoch === this.epoch) this.state.message = 'Applied. Waiting for the camera to finish saving.'; }
      finally { if (epoch === this.epoch) { this.state.busy = false; this.emit(); } }
    }
    async wifi(off) {
      if (!this.canEdit() || !this.supported('wifi')) throw new Error('Wait for a fresh signed-in camera connection.');
      const epoch = this.epoch; this.state.busy = true; this.emit();
      try {
        await this.command('wifi', {off: !!off});
        if (epoch !== this.epoch) return;
        this.state.priority = !!off;
        clearTimeout(this.heartbeatTimer);
        if (off) this.heartbeat(epoch);
        this.state.message = off ? 'Waiting for the camera to confirm WiFi is off.' : 'Waiting for WiFi to resume.';
      } finally { if (epoch === this.epoch) { this.state.busy = false; this.emit(); await this.refresh(epoch); } }
    }
    heartbeat(epoch) {
      if (!this.state.priority || !this.transport.connected || epoch !== this.epoch) return;
      this.heartbeatTimer = setTimeout(async () => {
        if (!this.state.priority || epoch !== this.epoch) return;
        try { await this.command('keepalive'); }
        catch (error) { if (epoch === this.epoch) { this.state.priority = false; this.state.message = 'The tracking session was interrupted. WiFi will return automatically.'; this.emit(); } return; }
        this.heartbeat(epoch);
      }, 1000);
    }
    async pauseForUpdate() {
      if (!this.canEdit() || this.updating) throw new Error('Wait for a fresh signed-in camera connection.');
      if (this.state.priority || this.state.status?.wifi?.off || this.state.status?.wifi?.requested || ['starting', 'restoring'].includes(this.state.status?.session?.state)) throw new Error('Turn off IMU priority and wait for WiFi to resume before updating.');
      credentials.delete(this);
      this.updating = true; this.state.busy = true; clearTimeout(this.pollTimer); clearTimeout(this.heartbeatTimer); this.emit();
      const deadline = Date.now() + 7000;
      while (this.loopRunning && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      if (this.loopRunning || !this.transport.connected || !this.state.authenticated) { this.resumeAfterUpdate(); throw new Error('Camera connection changed before the update. Connect again.'); }
    }
    resumeAfterUpdate() {
      this.updating = false; this.state.busy = false; this.emit(); this.schedule(this.epoch);
    }
    async disconnect() {
      credentials.delete(this);
      ++this.epoch; clearTimeout(this.pollTimer); clearTimeout(this.heartbeatTimer); this.state.priority = false; this.state.phase = 'disconnecting'; this.state.busy = true; this.emit();
      if (this.transport.connected && this.state.authenticated && this.supported('wifi')) { try { await this.command('wifi', {off: false}); } catch (_) {} }
      await this.transport.close();
      if (this.state.phase !== 'disconnected') this.lost();
    }
  }
  return {PREFIX, MAX_REQUEST, MAX_REPLY, LineDecoder, Transport, Camera, identity, hello};
});
