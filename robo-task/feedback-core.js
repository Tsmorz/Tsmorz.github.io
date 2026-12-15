// Robot contact -> HC/1 input. Sustained loads use the latest fixed physics step;
// render-frame averages are used only for their discrete, timestamped impacts.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoboFeedback = api;
})(globalThis, function () {
  'use strict';
  const histories = new WeakMap(), H = 1 / 240;
  const finite = value => Number.isFinite(value) ? value : 0;
  const positive = value => Math.max(0, finite(value));
  const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite) ? value : [0, 0, 0];
  const norm = value => Math.hypot(...vector(value));
  const clamp01 = value => Math.min(1, Math.max(0, finite(value)));
  const pinned = (object, side) => !object.pins || object.pins.has(side) || object.pins.has(String(side)) || object.pins.has(+side);
  const objectKey = object => object ? [object.kind, object.id ?? object.link ?? object.side ?? ''].join(':') : '';
  const sideNumber = side => side === 'left' ? 1 : side === 'right' ? -1 : +side;

  // Where the pads would meet a sample (a prop with `feel`) lying between them now, as its width across the jaws (m), or
  // null. The controller is told before they get there, so its wall is in place however fast the trigger comes.
  function between(W, side, G, body) {
    const hand = W.handPose?.(side), h = W.hands[side], box = body.pieces?.[0];
    if (!hand || !G?.pad || !box?.h) return null;
    const pose = W.poseOf(body), size = body.soft?.h || box.h, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const column = (R, i) => [R[i], R[i + 3], R[i + 6]], axes = [0, 1, 2].map(i => column(pose.R, i)), along = column(hand.R, 1);
    const reach = [Infinity, -Infinity];
    // Over the pads' faces, not only their middles: they may meet a corner first.
    for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      const pad = [G.pad.c[0] + x * G.pad.h[0], 0, G.pad.c[2] + z * G.pad.h[2]];
      const from = [0, 1, 2].map(i => hand.t[i] + dot(hand.R.slice(3 * i, 3 * i + 3), pad) - pose.t[i]);
      let near = -Infinity, far = Infinity;
      axes.forEach((axis, i) => {
        const at = dot(axis, from), rate = dot(axis, along);
        if (Math.abs(rate) < 1e-9) {if (Math.abs(at) > size[i]) far = -Infinity; return;}
        const a = (-size[i] - at) / rate, b = (size[i] - at) / rate;
        near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
      });
      if (near < far) {reach[0] = Math.min(reach[0], near); reach[1] = Math.max(reach[1], far);}
    }
    const inside = h.gap / 2 + .002;
    return reach[0] < reach[1] && reach[0] > -inside && reach[1] < inside ? reach[1] - reach[0] : null;
  }
  // The sample this hand holds or is about to: where its surface is, uncompressed, and how it feels (HC/1 per mille).
  function sampleAhead(W, side, G, gapMax) {
    const grip = W.hands[side].grip;
    if (grip) { // its box's own width: measured again each frame, the wall would shake as a held sample rocks
      const box = grip.body.feel && grip.body.pieces?.[0], size = box && (grip.body.soft?.h || box.h);
      if (!size) return null;
      const R = W.poseOf(grip.body).R, along = [1, 4, 7].map(i => W.handPose(side).R[i]);
      const facing = [0, 1, 2].map(i => Math.abs(R[i] * along[0] + R[i + 3] * along[1] + R[i + 6] * along[2]));
      return {opening: clamp01(2 * size[facing.indexOf(Math.max(...facing))] / gapMax), ...grip.body.feel};
    }
    let widest = null, width = 0; // of two one above the other, the jaws meet the wider first
    for (const body of W.bodies || []) {
      const across = body.feel ? between(W, side, G, body) : null;
      if (across > width) {widest = body; width = across;}
    }
    return widest && {opening: clamp01(width / gapMax), ...widest.feel};
  }

  function sample(W, side, gripper, now) {
    side = sideNumber(side);
    const h = W?.hands?.[side], gapMax = gripper?.gapMax || W?.gripper?.gapMax;
    const opening = h && gapMax > 0 && Number.isFinite(h.gap) ? clamp01(h.gap / gapMax) : 1;
    const empty = {force: 0, impact: 0, event: null, slip: 0, opening, touching: false};
    if (!W || !h || !Number.isFinite(now)) return empty;
    let history = histories.get(W);
    if (!history) {history = new Map(); histories.set(W, history);}
    let state = history.get(side);
    if (!state || W.time < state.worldTime) {
      state = {worldTime: W.time, step: W.contactState, stepAt: now, eventTime: -Infinity};
      history.set(side, state);
    }
    if (W.time !== state.worldTime || W.contactState !== state.step) {
      state.worldTime = W.time; state.step = W.contactState; state.stepAt = now;
    }
    // Repainting a paused world must not keep a physical wall alive forever.
    if (now < state.stepAt || now - state.stepAt > 100) return empty;
    const live = W.contactState?.hands?.[side];
    const contacts = live?.contacts || [], held = h.grip?.body;
    const opposed = new Map();
    for (const contact of contacts) {
      if (![1, -1].includes(+contact.pad) || norm(contact.f) <= 1e-8) continue;
      const key = objectKey(contact.other), pads = opposed.get(key) || new Set();
      pads.add(+contact.pad); opposed.set(key, pads);
    }
    let forceVector = vector(live?.force).slice(), fallbackLoad = 0, deformableGrip = false;
    for (const object of [...(W.cables || []), ...(W.cloths || [])]) {
      // Cable force through a held rigid plug is already in its grip joint. Only
      // a direct, current strand/fabric pinch adds a separate wrist reaction.
      const reaction = object.reactions?.[side];
      if (!reaction || !pinned(object, side)) continue;
      deformableGrip = true;
      if (Array.isArray(reaction.force)) {
        if (!reaction.inHandState) forceVector = forceVector.map((v, i) => v + vector(reaction.force)[i]);
      } else fallbackLoad = Math.max(fallbackLoad, positive(reaction.load));
    }
    const touching = !!live && (!!live.grip && !!held || [...opposed.values()].some(pads => pads.size === 2)) || deformableGrip;
    const squeeze = touching ? Math.max(positive(h.F), positive(h.fabricForce)) : 0;
    const force = Math.max(norm(forceVector), fallbackLoad, squeeze);
    let slip = touching && live?.grip?.slipping ? 1 : 0;
    for(const object of W.cables||[])if(pinned(object,side))slip=Math.max(slip,clamp01(positive(object.reactions?.[side]?.slipSpeed)/.15));
    for (const contact of contacts) if (touching) slip = Math.max(slip, clamp01(positive(contact.slip) / .15));
    let impact = 0, event = null, newest = state.eventTime;
    // The controller knocks by itself as the trigger meets a sample, so the pads' own touch isn't sent as a second one.
    const felt = new Set((W.bodies || []).filter(body => body.feel).map(body => body.id));
    const ownPad = object => object?.kind === 'hand' && +object.side === side && object.part === 'pad';
    const metSample = record => ownPad(record.a) && felt.has(record.b?.id) || ownPad(record.b) && felt.has(record.a?.id);
    const involves = object => object && (['hand','arm'].includes(object.kind) && +object.side === side || held && object.id === held.id && object.kind !== 'hand');
    // Rope impacts may happen and separate inside one render frame. Their short
    // physical event history survives substeps; ordinary loads still come only
    // from the latest step's hand force, already counted by W.applyImpulse.
    const events=[...(W.record?.events||[]),...(W.cables||[]).flatMap(c=>c.contactEvents||[])];
    for (const record of events) {
      if (record.type !== 'impact' || !Number.isFinite(record.t) || record.t <= state.eventTime
        || Number.isFinite(W.time) && (record.t > W.time + 1e-8 || W.time - record.t > .1)
        || metSample(record) || !(involves(record.a) || involves(record.b))) continue;
      newest = Math.max(newest, record.t);
      const load = Number.isFinite(record.force) ? positive(record.force) : positive(record.impulse) / H;
      if (load > impact) {impact = load; event = [record.t, objectKey(record.a), objectKey(record.b)].join('|');}
    }
    state.eventTime = newest;
    const object = sampleAhead(W, side, gripper, gapMax);
    return {force, impact, event, slip, opening, touching, ...(object ? {object} : {})};
  }
  return {sample, reset(W) {if (W) histories.delete(W);}};
});
