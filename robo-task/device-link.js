// The controllers: over USB when one is plugged in that this page may use, otherwise Bluetooth. Both
// offer the same characteristics (usb-controller.js). Latest physics state only; no command queue.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./device-core.js'));
  else root.RoboDevices = factory(root.RoboDeviceCore);
})(globalThis, function (Core) {
  'use strict';
  function create(options = {}) {
    const bluetooth = options.bluetooth || globalThis.navigator?.bluetooth;
    // {permitted(): the plugged-in controllers this page may use, request(): asks for one}, or null.
    const usb = options.usb || null;
    const now = options.now || (() => performance.now());
    const win = options.window || globalThis.window, doc = options.document || globalThis.document;
    const entries = new Map(), statusCallback = options.onStatus || (() => {}), inputCallback = options.onInput || (() => {});
    const claimed = new Set(); // ids a hand is connecting to, before its entry says so
    let suspended = false, strength = 1;
    function entry(hand) {
      const key = Core.handKey(hand);
      if (!key) throw new Error('Choose a left or right controller.');
      if (!entries.has(key)) entries.set(key, {hand: key, state: 'idle', name: '', error: '', seq: 0, event: 0,
        generation: 0, statusAt: -Infinity, lastWrite: -Infinity, busy: false, sample: null, released: true});
      return entries.get(key);
    }
    const active = () => !suspended && !doc?.hidden && (!doc?.hasFocus || doc.hasFocus());
    // `at` may be an animation frame's start, a little before a status that came in while it waited to run: fresh, not stale.
    const fresh = (e, at = now()) => e.state === 'live' && Number.isFinite(e.statusAt) && at - e.statusAt <= 500;
    const boundOpening = e => fresh(e) && e.handMatch && e.settings?.travelSet ? Core.opening(e.status) : null;
    function snapshot(hand) {
      const e = entry(hand);
      return {hand: e.hand, state: e.state, name: e.name, wired: !!e.device?.wired, error: e.error, trigger: e.status?.trigger || null,
        fresh: fresh(e), statusAt: e.statusAt, opening: boundOpening(e), feedback: e.contact ? 'contact' : 'unavailable', handMatch: e.handMatch ?? false,
        drakeReady: fresh(e) && !!e.status?.tachammerReady,
        triggerReady: fresh(e) && [2, 3, 4, 5].includes(e.status?.trigger?.state) && [1190, 1200].includes(e.status?.trigger?.model),
        haptics: fresh(e) && e.status?.haptics ? {...e.status.haptics} : null,
        travelSet: !!e.settings?.travelSet, busy: e.busy, lastSentAt: e.lastWrite};
    }
    const changed = e => {const current = snapshot(e.hand); e.wasFresh = current.fresh; statusCallback(e.hand, current);};
    function readStatus(e, value) {
      const status = Core.decodeStatus(value);
      if (!status) return;
      e.status = status; e.statusAt = now();
      inputCallback(e.hand, {opening: boundOpening(e), trigger: status.trigger, keys: status.keys, fresh: fresh(e)}, e.statusAt);
      changed(e);
    }
    function send(e, sample, at, impact = 0) {
      if (e.busy || !e.contact || e.state !== 'live' || !e.handMatch) return false;
      if (impact > 0) e.event = (e.event + 1) & 255;
      const bytes = Core.encodeContact(Core.frame(e.hand, sample, e.seq++, e.event, impact, strength));
      const generation = e.generation, characteristic = e.contact;
      e.lastWrite = at; e.busy = true;
      try {
        const writing = characteristic.writeValueWithoutResponse(bytes);
        Promise.resolve(writing).catch(error => {
          if (e.generation === generation) {e.error = error.message || String(error); e.contact = null; changed(e);}
        }).finally(() => {if (e.generation === generation) e.busy = false;});
      } catch (error) {
        e.busy = false; e.error = error.message || String(error); e.contact = null; changed(e);
      }
      return true;
    }
    function release(e, at) {
      e.sample = null; e.impactPending = 0; e.impactToken = null;
      if (!e.released && at - e.lastWrite >= 20 && send(e, null, at)) e.released = true;
    }
    function stop() {for (const e of entries.values()) release(e, now());}
    function disconnect(hand) {
      const e = entry(hand);
      release(e, now()); e.generation++; e.statusCharacteristic?.removeEventListener?.('characteristicvaluechanged', e.listener);
      e.device?.gatt?.disconnect();
      Object.assign(e, {state: 'idle', contact: null, status: null, settings: null, statusAt: -Infinity,
        device: null, busy: false, sample: null, released: true, handMatch: false, error: ''}); changed(e);
    }
    const usedElsewhere = (e, id) => claimed.has(id)
      || [...entries.values()].some(other => other !== e && other.device?.id === id && ['live', 'connecting'].includes(other.state));
    // A plugged-in controller for this hand: one set to the other hand, or running firmware without
    // a USB connection, is left alone. `why` says what the last one answered, if none would do.
    async function pluggedIn(e) {
      let why = '';
      for (const device of usb ? await usb.permitted() : []) {
        if (e.device?.id === device.id && e.state === 'live') return {device};
        if (usedElsewhere(e, device.id)) continue;
        claimed.add(device.id);
        try {
          const service = await (await device.gatt.connect()).getPrimaryService(Core.UUID.service);
          const trigger = Core.decodeTrigger(await (await service.getCharacteristic(Core.UUID.trigger)).readValue());
          if (trigger && [0, Core.handId(e.hand)].includes(trigger.hand)) return {device};
          why = (device.name || 'The plugged-in controller') + ' is set to the other hand.';
        } catch (error) {why = error.message || String(error);}
        claimed.delete(device.id); device.gatt.disconnect();
      }
      return {device: null, why};
    }
    // `via` 'usb' asks for a plugged-in controller, which this page may then use unasked.
    async function connect(hand, via) {
      const e = entry(hand);
      let device = null, usbWhy = '';
      try {
        if (via === 'usb') {
          if (!usb) throw new Error('Use Chrome or Edge on a secure page or localhost to connect by USB.');
          device = await usb.request();
        } else {
          ({device, why: usbWhy = ''} = await pluggedIn(e));
          if (!device) {
            if (!bluetooth?.requestDevice) throw new Error('Use Chrome or Edge with Bluetooth on a secure page or localhost.');
            device = await bluetooth.requestDevice({filters: [{namePrefix: 'nrf-controller-'}], optionalServices: [Core.UUID.service]});
          }
        }
      } catch (error) {
        // A chooser closed without choosing is no error, but what USB said is worth having.
        const closed = error.name === 'NotFoundError', message = closed ? usbWhy : error.message || String(error);
        if (message && e.state !== 'live') {e.state = 'error'; e.error = message; changed(e);}
        return snapshot(hand);
      }
      try {return await attach(e, device);} finally {claimed.delete(device.id);}
    }
    async function attach(e, device) {
      const hand = e.hand;
      let generation = null;
      try {
        for (const other of entries.values()) if (other !== e && other.device?.id === device.id && ['live', 'connecting'].includes(other.state)) throw new Error('This controller is already connected to the other hand.');
        if (e.device?.id === device.id && e.state === 'live') return snapshot(hand);
        disconnect(hand); generation = e.generation;
        if (!device.wired) e.wireless = device;
        Object.assign(e, {device, name: device.name || 'nRF controller', state: 'connecting', error: ''}); changed(e);
        const server = await device.gatt.connect();
        if (e.generation !== generation) return snapshot(hand);
        e.name = device.name || e.name; // one on USB says who it is once it answers
        const service = await server.getPrimaryService(Core.UUID.service);
        if (e.generation !== generation) return snapshot(hand);
        const statusCharacteristic = await service.getCharacteristic(Core.UUID.status);
        if (e.generation !== generation) return snapshot(hand);
        e.statusCharacteristic = statusCharacteristic;
        e.listener = event => {if (e.generation === generation) readStatus(e, event.target.value);};
        statusCharacteristic.addEventListener('characteristicvaluechanged', e.listener);
        device.addEventListener('gattserverdisconnected', () => {
          if (e.generation !== generation) return;
          const wireless = device.wired && e.wireless?.name === e.name ? e.wireless : null;
          e.generation++; Object.assign(e, {state: 'idle', contact: null, sample: null, busy: false,
            device: null, settings: null, handMatch: false, status: null, statusAt: -Infinity, released: true,
            error: device.wired && !wireless ? 'USB ended. Connect again to use Bluetooth.' : ''}); changed(e);
          if (wireless) attach(e, wireless); // unplugged: on over Bluetooth, if it was chosen here before
        }, {once: true});
        // The hand is read, never silently rewritten. The saved travel/gains remain the
        // controller's responsibility and can be set in the controller dashboard.
        try {
          const settingsCharacteristic = await service.getCharacteristic(Core.UUID.trigger);
          const settingsValue = await settingsCharacteristic.readValue();
          if (e.generation !== generation) return snapshot(hand);
          e.settings = Core.decodeTrigger(settingsValue);
          if (!e.settings) throw new Error('The controller returned invalid trigger settings.');
          e.handMatch = e.settings.hand === 0 || e.settings.hand === Core.handId(hand);
          if (!e.handMatch) throw new Error('This controller is configured for the other hand. Change its Hand in the controller dashboard.');
          const contact = await service.getCharacteristic(Core.UUID.contact);
          if (e.generation !== generation) return snapshot(hand);
          e.contact = contact;
          if (!e.contact.writeValueWithoutResponse) throw new Error('Contact feedback needs newer controller firmware.');
        } catch (error) {
          if (e.generation !== generation) return snapshot(hand);
          e.contact = null; e.error = error.message || String(error);
        }
        await statusCharacteristic.startNotifications();
        if (e.generation !== generation) return snapshot(hand);
        const initial = await statusCharacteristic.readValue();
        if (e.generation !== generation) return snapshot(hand);
        if (!Core.decodeStatus(initial)) throw new Error('The controller returned an unsupported status format. Update its firmware.');
        e.state = 'live'; readStatus(e, initial);
      } catch (error) {
        if (generation !== null && e.generation !== generation) return snapshot(hand);
        if (generation !== null) {disconnect(hand); e.state = 'error';}
        else if (e.state !== 'live') e.state = 'error';
        e.error = error.message || String(error); changed(e);
      }
      return snapshot(hand);
    }
    function update(hand, sample, at = now()) {
      const e = entry(hand);
      if (!active() || !Number.isFinite(at)) {release(e, now()); return;}
      e.sample = {...sample}; e.sampleAt = at;
      const token = sample?.event ?? ((sample?.impact || 0) > 0 ? 'impact' : null);
      if (token !== null && token !== e.impactToken) e.impactPending = Math.max(0, sample.impact || 0);
      e.impactToken = token;
    }
    function tick(at = now()) {
      for (const e of entries.values()) {
        if (fresh(e, at) !== !!e.wasFresh) {
          if (!fresh(e, at)) inputCallback(e.hand, {opening: null, trigger: null, keys: 0, fresh: false}, at);
          changed(e);
        }
        const impact = e.impactPending || 0; e.impactPending = 0;
        if (!active() || !e.sample || at < e.sampleAt || at - e.sampleAt > 100 || !fresh(e, at)) {release(e, at); continue;}
        if (at - e.lastWrite < (e.device?.frameGapMs ?? 20) || e.busy) continue;
        if (send(e, e.sample, at, impact)) e.released = false;
      }
    }
    const blur = () => {suspended = true; stop();};
    win?.addEventListener?.('blur', blur);
    win?.addEventListener?.('focus', () => {suspended = false;});
    doc?.addEventListener?.('visibilitychange', () => {if (doc.hidden) blur(); else suspended = false;});
    win?.addEventListener?.('pagehide', () => {stop(); for (const e of entries.values()) disconnect(e.hand);});
    return {connect, disconnect, update, tick, stop, snapshot,
      setStrength(value) {strength = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;}};
  }
  return {create};
});
