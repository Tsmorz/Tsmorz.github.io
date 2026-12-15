'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Core = require('../../robo-task/ir-core.js'), Link = require('../../robo-task/ir-link.js');
const ID = '0102030405060708', OTHER = '1112131415161718';
const pose = (extra = {}) => ({object_id: ID, enabled: true, state: 'tracking', quality: 'optical', seq: 10, t_us: 1000000, optical_age_us: 0, pos_mm: [100, 200, 300], quat: [1, 0, 0, 0], ...extra});
const packet = (p = pose(), extra = {}) => ({seq: p.seq, t_us: p.t_us, objects: [p], ...extra});
const close = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-10, `${a} differs from ${b}`));
function centered() { const c = Core.create(); c.setMapping('left', ID); c.ingest(packet(), 0); assert.equal(c.recenter(0), 1); return c; }
test('P4 millimetres and rotations become relative proper robot-frame poses', () => {
  const c = centered(), s = Math.SQRT1_2;
  c.ingest(packet(pose({seq: 11, t_us: 1020000, pos_mm: [110, 220, 330], quat: [s, 0, 0, s]})), 20);
  const p = c.snapshot(20).hands.left;
  assert.equal(p.active, true); close(p.t, [-.03, .01, -.02]);
  // +90 around camera Z is +90 around robot -X.
  close(p.R, [1, 0, 0, 0, 0, 1, 0, -1, 0]);
  close(Core.BASIS, [0, 0, -1, 1, 0, 0, 0, -1, 0]);
});
test('neutral is explicit, never persisted or shared between hands', () => {
  const c = Core.create(); c.setMapping('left', ID); c.ingest(packet(), 0);
  assert.equal(c.snapshot(0).hands.left.active, false);
  c.recenter(0); assert.equal(c.snapshot(0).hands.left.active, true);
  c.setMapping('right', ID); assert.equal(c.snapshot(0).hands.left.active, false);
  assert.equal(c.snapshot(0).hands.right.active, false);
  c.recenter(0); assert.equal(c.snapshot(0).hands.right.active, true);
  c.setMapping('right', OTHER); assert.equal(c.snapshot(0).hands.right.active, false);
});
test('stalled packets never renew freshness; source reboot clears neutral', () => {
  const c = centered(); c.ingest(packet(), 99);
  assert.equal(c.snapshot(101).hands.left.active, false);
  c.ingest(packet(pose({seq: 2, t_us: 2000})), 105);
  assert.equal(c.snapshot(105).hands.left.centered, false);
  c.ingest(packet(pose({seq: 3, t_us: 3000})), 106);
  assert.equal(c.snapshot(106).hands.left.active, false);
});
test('transport, optical age and pose lag share one freshness budget without resetting neutral', () => {
  for (const [transit, optical, lag] of [[150, 0, 0], [30, 80000, 0], [30, 0, 80000], [20, 40000, 50000]]) {
    const c = centered(), p = pose({seq: 11, t_us: 1020000, optical_age_us: optical});
    const value = packet(p, {t_us: p.t_us + lag}), before = JSON.stringify(value);
    c.ingest(value, 200, transit);
    assert.equal(c.snapshot(200).hands.left.active, false, `${transit}/${optical}/${lag}`);
    assert.equal(c.snapshot(200).hands.left.centered, true, 'a transport gap preserves explicit neutral');
    assert.equal(c.snapshot(200).objects.length, 0); assert.equal(JSON.stringify(value), before, 'wire fields are not rewritten');
  }
  for (const invalid of [-1, NaN, Infinity]) {
    const c = centered(); c.ingest(packet(pose({seq: 11, t_us: 1020000})), 20, invalid);
    assert.equal(c.snapshot(20).objects.length, 0);
  }
  const c = centered();
  c.ingest(packet(pose({seq: 11, t_us: 1020000, optical_age_us: 60000}), {t_us: 1040000}), 200, 10);
  assert.equal(c.snapshot(200).hands.left.active, true, 'a fast response still passes');
  assert.equal(c.snapshot(210).hands.left.active, true, 'only 10 ms of its budget remains');
  assert.equal(c.snapshot(211).hands.left.active, false, 'receipt does not grant another full freshness window');
});
test('invalid, uncertain, predicted and stale optical estimates cannot command a hand', () => {
  for (const bad of [
    {identity_ambiguous: true}, {ambiguous: true}, {conflicted: true}, {enabled: false},
    {size_assumed: true}, {quality: 'predicted'}, {quality: 'lost'}, {state: 'searching'},
    {pos_mm: [NaN, 0, 0]}, {pos_mm: [0, 0, Infinity]}, {quat: [2, 0, 0, 0]},
    {optical_age_us: null}, {optical_age_us: 100001}, {object_id: '0000000000000000'},
  ]) {
    const c = centered(); c.ingest(packet(pose({seq: 11, t_us: 1020000, ...bad})), 20);
    assert.equal(c.snapshot(20).hands.left.active, false, JSON.stringify(bad));
  }
});
test('duplicate identities and future pose epochs are rejected', () => {
  const c = centered(), p = pose({seq: 11, t_us: 1020000});
  c.ingest(packet(p, {objects: [p, {...p}]}), 20);
  assert.equal(c.snapshot(20).objects.length, 0);
  c.ingest(packet(pose({seq: 12, t_us: 2000000}), {t_us: 1040000}), 40);
  assert.equal(c.snapshot(40).objects.length, 0);
});
test('32-bit source sequence wrap stays fresh without erasing neutral', () => {
  const c = Core.create(); c.setMapping('left', ID);
  c.ingest(packet(pose({seq: 0xffffffff})), 0); c.recenter(0);
  c.ingest(packet(pose({seq: 0, t_us: 1020000})), 20);
  assert.equal(c.snapshot(20).hands.left.active, true);
});
test('remote or insecure cross-origin camera connections fail before any fetch', async () => {
  let requests = 0;
  const c = Link.create({pageURL: 'https://tsmorz.github.io/robo-task/', fetch: async () => { requests++; }});
  await assert.rejects(c.connect('http://192.168.1.3'), /local camera bridge/);
  await assert.rejects(c.connect('http://127.0.0.1:8772'), /local camera bridge/);
  assert.equal(requests, 0);
});
test('bridge polling is sequential and disconnect aborts pending requests', async () => {
  let signal, calls = 0;
  const c = Link.create({pageURL: 'http://127.0.0.1:8772/robo-task/', fetch: async (url, options) => {
    calls++;
    if (url.endsWith('identity')) return {ok: true, json: async () => ({id: 'p4-camera'})};
    signal = options.signal;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'}))));
  }});
  const ready = c.connect();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2); c.disconnect(); await ready;
  assert.equal(signal.aborted, true); assert.equal(c.snapshot().connected, false);
});
test('bridge measures complete response latency before accepting camera poses', async () => {
  for (const [delay, optical, accepted] of [[150, 0, false], [30, 80000, false], [10, 20000, true]]) {
    let clock = 0, nextTimer = 0;
    const c = Link.create({pageURL: 'http://127.0.0.1:8772/robo-task/', now: () => clock,
      setTimeout: () => ++nextTimer, clearTimeout: () => {}, fetch: async url => ({ok: true, json: async () => {
        if (url.endsWith('identity')) return {id: 'p4-camera'};
        clock += delay; return packet(pose({optical_age_us: optical}));
      }})});
    c.setMapping('left', ID); await c.connect();
    assert.equal(c.recenter(), accepted ? 1 : 0, `${delay} ms response / ${optical} us optical age`);
    assert.equal(c.snapshot().hands.left.active, accepted);
    c.disconnect();
  }
});
