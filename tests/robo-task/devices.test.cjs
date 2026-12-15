const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../../robo-task/device-core.js');
const Devices = require('../../robo-task/device-link.js');
const view = bytes => new DataView(Uint8Array.from(bytes).buffer);
const flush = () => new Promise(resolve => setImmediate(resolve));

function status(length = 38, state = 1, travel = 16384) {
  const v = new DataView(new ArrayBuffer(length)); v.setUint8(0, 2); v.setUint8(1, 3);
  if (length >= 27) {
    v.setUint8(15, 5); v.setUint16(16, 1190, true); v.setInt16(18, -4030, true);
    v.setInt16(20, -42, true); v.setUint8(22, 50); v.setUint8(23, 28);
    v.setUint8(24, state); v.setUint16(25, travel, true);
  }
  return v;
}
function settings(hand = 1, open = 4050, closed = 300) {
  const v = new DataView(new ArrayBuffer(17)); v.setUint8(0, 2);
  v.setUint16(2, 900, true); v.setUint16(4, 400, true); v.setUint16(6, 400, true);
  v.setUint8(8, hand); v.setUint16(9, open, true); v.setUint16(11, closed, true); v.setUint8(13, 1);
  return v;
}
class Events {
  constructor() {this.handlers = new Map();}
  addEventListener(type, fn) {if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn);}
  removeEventListener(type, fn) {this.handlers.get(type)?.delete(fn);}
  emit(type, target = this) {for (const fn of this.handlers.get(type) || []) fn({target});}
}
function fixture(hand = 1, usb = null) {
  let time = 0, pending;
  const statusCharacteristic = new Events(), writes = [], inputs = [], changes = [], win = new Events(), doc = new Events();
  Object.assign(doc, {hidden: false, hasFocus: () => true});
  Object.assign(statusCharacteristic, {value: status(), startNotifications: async () => {}, readValue: async () => statusCharacteristic.value});
  const contact = {writeValueWithoutResponse(bytes) {writes.push(Uint8Array.from(bytes)); return pending || Promise.resolve();}};
  const service = {async getCharacteristic(id) {
    if (id === Core.UUID.status) return statusCharacteristic;
    if (id === Core.UUID.trigger) return {readValue: async () => settings(hand)};
    if (id === Core.UUID.contact) return contact;
    throw new Error('Unknown characteristic');
  }};
  const device = new Events();
  Object.assign(device, {id: 'controller-1', name: 'nrf-controller-1BDE', gatt: {connect: async () => ({getPrimaryService: async () => service}), disconnect() {device.emit('gattserverdisconnected');}}});
  const bluetooth = {requestDevice: async () => device};
  const devices = Devices.create({bluetooth, usb, window: win, document: doc, now: () => time,
    onStatus: (...args) => changes.push(args), onInput: (...args) => inputs.push(args)});
  return {devices, writes, contact, device, bluetooth, statusCharacteristic, inputs, changes, win, doc,
    at(value) {time = value;}, hold() {pending = new Promise(resolve => {this.finish = () => {pending = null; resolve();};});},
    refresh(value = status()) {statusCharacteristic.value = value; statusCharacteristic.emit('characteristicvaluechanged');}};
}
const sample = {touching: true, force: 8, opening: .6, slip: .3};

test('HC/1 encoding matches the firmware fixture byte for byte', () => {
  const f = {hand: 2, touching: true, seq: 7, position: 0x8000, stiffness: 800, damping: 300, force: 600,
    tapHz: 180, tapDecayMs: 12, tapGain: 200, vibrationHz: 230, vibration: 40, event: 3, eventStrength: 150, holdMs: 150};
  assert.equal(Buffer.from(Core.encodeContact(f)).toString('hex'), '01020107008020032c015802b4000cc8e60028039696');
  for (const [key, value] of [['hand', 0], ['seq', 256], ['force', 1001], ['position', -1], ['tapHz', 19], ['holdMs', 251], ['touching', 1], ['vibrationHz', 501]]) assert.equal(Core.encodeContact({...f, [key]: value}), null);
  const bounded = Core.frame('left', {force: 1e20, opening: -5, slip: 100}, 256, 257, 1e10);
  assert.ok(Core.encodeContact(bounded)); assert.equal(bounded.seq, 0); assert.equal(bounded.event, 1);
  assert.equal(bounded.position, 65535); assert.equal(bounded.force, 1000);
});

test('reads legacy/current status without reading absent fields; trigger travel is current only', () => {
  for (const length of [15, 27, 38]) {
    const s = Core.decodeStatus(status(length)); assert.ok(s); assert.equal(s.tachammerReady, true);
    if (length === 15) {assert.equal(s.trigger, null); assert.equal(Core.opening(s), null);}
    else {assert.equal(s.trigger.position, -4030); assert.equal(s.trigger.currentMa, -42); assert.equal(s.trigger.voltage, 5); assert.ok(Math.abs(Core.opening(s) - .75) < .001);}
  }
  for (const state of [0, 3, 4]) assert.equal(Core.opening(Core.decodeStatus(status(38, state))), null);
  assert.equal(Core.decodeStatus(status(22)), null); assert.equal(Core.decodeStatus(view([])), null);
  assert.equal(Core.decodeTrigger(settings()).travelSet, true);
  assert.equal(Core.decodeTrigger(settings(1, 0, 20)).travelSet, false);
});

test('connects each hand without writing controller settings and publishes trigger input', async () => {
  const f = fixture(); const connected = await f.devices.connect('left');
  assert.equal(connected.state, 'live'); assert.equal(connected.handMatch, true); assert.equal(connected.travelSet, true);
  assert.equal(connected.feedback, 'contact'); assert.equal(f.writes.length, 0);
  assert.equal(f.inputs[0][0], 'left'); assert.ok(f.inputs[0][1].opening > .74);
  f.devices.update('left', sample, 0); f.devices.tick(0); await flush();
  assert.equal(f.writes.length, 1); assert.equal(f.writes[0][1], 1); assert.equal(f.writes[0][2], 1);
  f.refresh(status(38, 2, 65535)); assert.equal(f.inputs.at(-1)[1].opening, 0);
});

test('refuses another configured hand and duplicate board binding', async () => {
  const mismatch = fixture(2); const s = await mismatch.devices.connect('left');
  assert.equal(s.handMatch, false); assert.equal(s.feedback, 'unavailable'); assert.match(s.error, /other hand/);
  assert.equal(s.opening, null); assert.equal(mismatch.inputs.at(-1)[1].opening, null);
  mismatch.devices.update('left', sample, 0); mismatch.devices.tick(0); assert.equal(mismatch.writes.length, 0);
  const f = fixture(); await f.devices.connect('left'); await f.devices.connect('right');
  assert.equal(f.devices.snapshot('left').state, 'live'); assert.equal(f.devices.snapshot('right').state, 'error');
  assert.match(f.devices.snapshot('right').error, /already connected/);
});

// A controller on USB, as usb-controller.js shapes one: Bluetooth's calls, and `wired`.
function plugged(hand = 1, name = 'nrf-controller-1BDE', broken = '') {
  const f = fixture(hand), device = f.device;
  Object.assign(device, {id: 'usb:' + name, name, wired: true, frameGapMs: 4, connects: 0});
  const open = device.gatt.connect;
  device.gatt.connect = async () => {device.connects++; if (broken) throw new Error(broken); return open();};
  return {device, writes: f.writes, unplug: () => device.emit('gattserverdisconnected')};
}
const usbWith = (...boards) => ({asked: 0, async permitted() {return boards.map(b => b.device);}, async request() {this.asked++; return boards[0].device;}});

test('Connect uses the plugged-in controller for that hand, and asks for Bluetooth only without one', async () => {
  const right = plugged(2, 'nrf-controller-D892'), left = plugged(1);
  let asked = 0;
  const f = fixture(1, usbWith(right, left)), chooser = f.bluetooth.requestDevice;
  f.bluetooth.requestDevice = () => {asked++; return chooser();};
  const s = await f.devices.connect('left');
  assert.deepEqual([s.state, s.name, s.wired, asked], ['live', 'nrf-controller-1BDE', true, 0]);
  assert.equal((await f.devices.connect('right')).name, 'nrf-controller-D892'); assert.equal(asked, 0);
  // With every frame drawn: no connection event to wait for, and still never two at once.
  for (const at of [0, 8, 16]) {f.at(at); f.devices.update('left', sample, at); f.devices.tick(at); await flush();}
  assert.equal(left.writes.length, 3); assert.equal(f.writes.length, 0);

  const elsewhere = fixture(1, usbWith(plugged(2)));
  assert.equal((await elsewhere.devices.connect('left')).wired, false, 'the other hand\'s board is left alone');
  const old = fixture(1, usbWith(plugged(1, 'nrf-controller-1BDE', 'update its firmware')));
  assert.equal((await old.devices.connect('left')).wired, false);
  old.devices.disconnect('left'); old.bluetooth.requestDevice = async () => {throw Object.assign(new Error('cancelled'), {name: 'NotFoundError'});};
  assert.match((await old.devices.connect('left')).error, /update its firmware/, 'a closed chooser still says what USB answered');
});

test('both hands pressed at once never share one unassigned board', async () => {
  const f = fixture(0, usbWith(plugged(0)));
  const [left, right] = await Promise.all([f.devices.connect('left'), f.devices.connect('right')]);
  assert.deepEqual([left.wired, right.wired, left.state, right.state], [true, false, 'live', 'live']);
});

test('Use USB asks for a board and reports what is wrong with it', async () => {
  const usb = usbWith(plugged(1)), f = fixture(1, usb);
  assert.equal((await f.devices.connect('left', 'usb')).wired, true); assert.equal(usb.asked, 1);
  const broken = fixture(1, usbWith(plugged(1, 'nrf-controller-1BDE', 'another program has it')));
  const s = await broken.devices.connect('left', 'usb');
  assert.deepEqual([s.state, s.wired], ['error', false]); assert.match(s.error, /another program/);
  assert.match((await fixture().devices.connect('left', 'usb')).error, /Chrome or Edge/);
  const mismatch = fixture(1, usbWith(plugged(2)));
  assert.match((await mismatch.devices.connect('left', 'usb')).error, /other hand/);
});

test('unplugged, it goes on over Bluetooth if that was used here, and says so if not', async () => {
  const board = plugged(1), f = fixture(1, usbWith(board));
  await f.devices.connect('left'); board.unplug();
  assert.equal(f.devices.snapshot('left').state, 'idle');
  assert.match(f.devices.snapshot('left').error, /Connect again to use Bluetooth/);

  const usb = {permitted: async () => [], request: async () => board.device};
  const g = fixture(1, usb);
  assert.equal((await g.devices.connect('left')).wired, false);
  assert.equal((await g.devices.connect('left', 'usb')).wired, true);
  board.unplug(); await flush(); await flush();
  assert.deepEqual([g.devices.snapshot('left').state, g.devices.snapshot('left').wired], ['live', false]);
  // Its own Disconnect means it: no coming back over Bluetooth.
  await g.devices.connect('left', 'usb'); g.devices.disconnect('left'); await flush(); await flush();
  assert.equal(g.devices.snapshot('left').state, 'idle');
});

test('silent or malformed telemetry expires reported opening and sends an input release', async () => {
  const f = fixture(); await f.devices.connect('left');
  assert.equal(f.devices.snapshot('left').fresh, true); assert.equal(f.devices.snapshot('left').statusAt, 0);
  f.at(400); f.refresh(view([2, 1]));
  assert.equal(f.devices.snapshot('left').statusAt, 0);
  f.at(501); assert.equal(f.devices.snapshot('left').fresh, false); assert.equal(f.devices.snapshot('left').opening, null);
  f.devices.tick(501); assert.equal(f.inputs.at(-1)[1].opening, null); assert.equal(f.inputs.at(-1)[1].fresh, false);
  assert.equal(f.changes.at(-1)[1].fresh, false);
  f.at(600); f.refresh(); assert.equal(f.devices.snapshot('left').fresh, true); assert.ok(f.inputs.at(-1)[1].opening > .74);
  const invalid = fixture(); invalid.statusCharacteristic.value = view([2, 1]);
  const result = await invalid.devices.connect('left');
  assert.equal(result.state, 'error'); assert.equal(result.fresh, false); assert.equal(result.feedback, 'unavailable');
  assert.match(result.error, /unsupported status/);
});

test('contact support stays distinct from reported servo, Drake and renderer readiness', async () => {
  const f = fixture(); await f.devices.connect('left');
  const ready = f.devices.snapshot('left');
  assert.equal(ready.feedback, 'contact'); assert.equal(ready.triggerReady, true); assert.equal(ready.drakeReady, true);
  assert.equal(ready.haptics.state, 1);
  const missing = status(38, 3); missing.setUint8(15, 1); missing.setUint8(1, 0);
  f.at(50); f.refresh(missing);
  const unavailable = f.devices.snapshot('left');
  assert.equal(unavailable.feedback, 'contact', 'the characteristic exists even with no working actuator');
  assert.equal(unavailable.triggerReady, false); assert.equal(unavailable.drakeReady, false);
  assert.equal(unavailable.haptics.state, 3); assert.equal(unavailable.opening, null);
  f.at(551);
  const stale = f.devices.snapshot('left');
  assert.equal(stale.haptics, null); assert.equal(stale.triggerReady, false); assert.equal(stale.drakeReady, false);
});

test('an unassigned controller can bind either hand, and a disconnected board can switch hands', async () => {
  const f = fixture(0); assert.equal((await f.devices.connect('left')).handMatch, true);
  f.device.emit('gattserverdisconnected'); assert.equal(f.devices.snapshot('left').fresh, false);
  assert.equal((await f.devices.connect('right')).handMatch, true);
  f.devices.disconnect('left'); assert.equal(f.devices.snapshot('right').state, 'live');
  f.devices.update('right', sample, 0); f.devices.tick(0); await flush();
  assert.equal(f.writes.at(-1)[1], 2);
});

test('writes at most 50 Hz, drops busy transient events, and never queues old physics', async () => {
  const f = fixture(); await f.devices.connect('left');
  f.devices.update('left', sample, 0); f.devices.tick(0); await flush();
  f.at(10); f.devices.update('left', {...sample, force: 20, impact: 200, event: 'dropped'}, 10); f.devices.tick(10);
  f.at(20); f.devices.update('left', {...sample, force: 2}, 20); f.devices.tick(20); await flush();
  assert.equal(f.writes.length, 2); assert.equal(f.writes[1][20], 0); assert.equal(new DataView(f.writes[1].buffer).getUint16(10, true), 100);
  f.hold(); f.at(40); f.devices.update('left', sample, 40); f.devices.tick(40);
  f.at(60); f.devices.update('left', {...sample, impact: 200, event: 'busy'}, 60); f.devices.tick(60);
  assert.equal(f.writes.length, 3); f.finish(); await flush();
  f.at(80); f.devices.update('left', sample, 80); f.devices.tick(80); await flush();
  assert.equal(f.writes.length, 4); assert.equal(f.writes[3][20], 0);
  f.at(100); f.devices.update('left', {...sample, impact: 200, event: 'fresh'}, 100); f.devices.tick(100); await flush();
  assert.equal(f.writes[4][19], 1); assert.ok(f.writes[4][20] > 0);
});

test('a status that arrives after the frame began does not let go of the trigger', async () => {
  // An animation frame's timestamp is when it began; a status may be handled between that and its callback.
  const f = fixture(); await f.devices.connect('left'); let frame = 0;
  for (; frame < 200; frame += 20) {
    f.at(frame + 3); f.refresh();
    f.devices.update('left', sample, frame); f.devices.tick(frame); await flush();
  }
  assert.equal(f.writes.length, 10); assert.ok(f.writes.every(bytes => bytes[2] === 1), 'the wall never drops out');
});

test('stale source, reset, blur, hidden tab and disconnect end feedback with finite expiry', async () => {
  for (const reason of ['source', 'status', 'stop', 'blur', 'hidden', 'disconnect']) {
    const f = fixture(); await f.devices.connect('left');
    f.devices.update('left', sample, 0); f.devices.tick(0); await flush();
    f.at(reason === 'source' ? 101 : reason === 'status' ? 501 : 30);
    if (reason === 'stop') f.devices.stop();
    if (reason === 'blur') f.win.emit('blur');
    if (reason === 'hidden') {f.doc.hidden = true; f.doc.emit('visibilitychange');}
    if (reason === 'disconnect') f.devices.disconnect('left');
    if (reason === 'status') f.devices.update('left', sample, 501);
    f.devices.tick(reason === 'source' ? 101 : reason === 'status' ? 501 : 30); await flush();
    assert.equal(f.writes.at(-1)[2], 0, reason); assert.equal(f.writes.at(-1)[18], 0, reason);
    assert.equal(f.writes.at(-1)[21], 100, reason);
    const count = f.writes.length; f.devices.tick(1000); assert.equal(f.writes.length, count, reason);
    if (['blur', 'hidden'].includes(reason)) {f.devices.update('left', sample, 40); f.devices.tick(40); assert.equal(f.writes.length, count, reason);}
  }
});

test('busy stop relies on bounded hold and releases on the next available tick', async () => {
  const f = fixture(); await f.devices.connect('left'); f.hold();
  f.devices.update('left', sample, 0); f.devices.tick(0); f.at(30); f.devices.stop();
  assert.equal(f.writes.length, 1); assert.equal(f.writes[0][21], 100);
  f.finish(); await flush(); f.devices.tick(30); await flush();
  assert.equal(f.writes.length, 2); assert.equal(f.writes[1][2], 0);
});

test('write failure is visible and disables further contact writes', async () => {
  const f = fixture(); await f.devices.connect('left');
  f.contact.writeValueWithoutResponse = () => Promise.reject(new Error('GATT busy'));
  f.devices.update('left', sample, 0); f.devices.tick(0); await flush();
  assert.equal(f.devices.snapshot('left').feedback, 'unavailable'); assert.match(f.devices.snapshot('left').error, /GATT busy/);
});
