const test = require('node:test');
const assert = require('node:assert/strict');
const Feedback = require('../../robo-task/feedback-core.js');
const P = require('../../robo-task/physics-core.js');
const C = require('../../robo-task/geometry-core.js');
const Robot = require('../../robo-task/robot-core.js');
const Rope = require('../../robo-task/rope-core.js');
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], G = Robot.gripper(Robot.model());

function fixture() {
  const held = {id: 20, kind: 'ball'};
  return {time: 1, hands: {1: {gap: .04, target: 0, F: 8, grip: {body: held}}},
    contactState: {time: 1, hands: {1: {force: [0, 0, 2], contacts: [], grip: {slipping: false}}}, touches: []},
    record: {hands: {1: {force: [0, 0, 200], squeeze: 100}}, touches: [], events: []}, cables: [], cloths: []};
}
const hand = {kind: 'hand', side: 1, id: 2}, ball = {kind: 'ball', id: 20};

test('uses fixed-step load and actual loaded gap, independently of command and render average', () => {
  const W = fixture(), value = Feedback.sample(W, 1, {gapMax: .08}, 0);
  assert.equal(value.force, 8); assert.equal(value.opening, .5); assert.equal(value.touching, true);
  W.hands[1].target = .08; assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 1).opening, .5);
  W.hands[1].grip = null;
  W.contactState = {time: 1.01, hands: {1: {force: [0, 0, 0], contacts: [], grip: null}}, touches: []};
  W.time = 1.01;
  const released = Feedback.sample(W, 1, {gapMax: .08}, 16);
  assert.equal(released.force, 0); assert.equal(released.touching, false); assert.equal(released.slip, 0);
  assert.equal(W.record.hands[1].squeeze, 100, 'an earlier frame load remains irrelevant');
});

test('a squeeze wall requires opposed current pads or a current grip, not one outside collision', () => {
  const W = fixture(); W.hands[1].grip = null; W.contactState.hands[1].grip = null;
  W.contactState.hands[1].contacts = [{other: ball, pad: 1, f: [0, 4, 0]}];
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 0).touching, false);
  W.contactState.hands[1].contacts.push({other: ball, pad: -1, f: [0, -4, 0]});
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 1).touching, true);
  W.contactState.hands[1].contacts[1].other = {kind: 'cup', id: 30};
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 2).touching, false);
});

test('routes each fixed-substep impact once, retaining its force and rejecting old/unrelated events', () => {
  const W = fixture();
  W.record.events = [{type: 'impact', t: .99, force: 72, a: hand, b: ball},
    {type: 'impact', t: 1, force: 500, a: {kind: 'hand', side: -1}, b: {kind: 'table'}},
    {type: 'impact', t: .8, force: 900, a: hand, b: ball}];
  const first = Feedback.sample(W, 1, {gapMax: .08}, 0); assert.equal(first.impact, 72); assert.match(first.event, /^0.99\|/);
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 1).impact, 0);
  W.time = 1.02; W.record.events = [{type: 'impact', t: 1.01, force: 24, a: ball, b: {kind: 'table'}}];
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 20).impact, 24, 'a held prop transmits an impact');
  assert.equal(Feedback.sample(W, -1, {gapMax: .08}, 20).impact, 0);
});

test('adds only current per-hand rope reactions, preserving vector cancellation and release', () => {
  const W = fixture(); W.hands[1].grip = null; W.hands[1].F = 0;
  W.contactState.hands[1] = {force: [0, 0, 2], contacts: [], grip: null};
  const rope = {pins: new Map([['1', {i: 0}]]), reactions: {1: {force: [3, 0, 0], load: 3}, '-1': {force: [90, 0, 0], load: 90}}};
  W.cables.push(rope);
  const loaded = Feedback.sample(W, 'left', {gapMax: .08}, 0);
  assert.equal(loaded.touching, true); assert.ok(Math.abs(loaded.force - Math.sqrt(13)) < 1e-12);
  rope.reactions[1].force = [0, 0, -2]; assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 1).force, 0);
  rope.pins.clear(); W.contactState.hands[1].force = [0, 0, 0];
  const free = Feedback.sample(W, 1, {gapMax: .08}, 2); assert.equal(free.touching, false); assert.equal(free.force, 0);
});

test('slip and frozen physics cannot renew sustained feedback', () => {
  const W = fixture(); W.contactState.hands[1].grip.slipping = true;
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 0).slip, 1);
  const stale = Feedback.sample(W, 1, {gapMax: .08}, 101);
  assert.equal(stale.force, 0); assert.equal(stale.slip, 0); assert.equal(stale.touching, false);
  W.time += 1 / 240;
  assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 102).touching, true);
  Feedback.reset(W); assert.equal(Feedback.sample(W, 1, {gapMax: .08}, 200).touching, true);
});

test('a transient unpinned rope knock survives substeps once without adding a squeeze wall',()=>{
  const W=fixture();W.hands[1].grip=null;W.hands[1].F=0;W.contactState.hands[1]={force:[0,0,0],contacts:[],grip:null};
  const rope={pins:new Map(),reactions:{},contactReactions:{1:{force:[3,0,0],load:3}},contactEvents:[{type:'impact',t:.99,force:4,a:hand,b:{kind:'rope',id:'rope',mat:'fabric'}}]};
  W.cables.push(rope);
  const first=Feedback.sample(W,1,G,0);assert.equal(first.impact,4);assert.equal(first.touching,false);assert.equal(first.force,0,'current W.applyImpulse force is not duplicated from rope diagnostics');
  assert.equal(Feedback.sample(W,1,G,1).impact,0);assert.equal(Feedback.sample(W,-1,G,1).impact,0);
  W.time=1.2;assert.equal(Feedback.sample(W,1,G,20).impact,0,'old impact history expires even if retained by a stopped source');
});

test('a real simulated rope pinch/lift supplies feedback and opening clears it', () => {
  const table = {R: I, t: [0, 0, 0], size: [.5, .9], thick: .03};
  const rope = Rope.rope({key: 'rope'}, table), W = P.world({table, gripper: G}); W.cables.push(rope);
  for (let i = 0; i < 20; i++) W.step(1 / 60);
  const wrist = C.add(rope.nodes[0].p, [0, 0, .105]); let clock = 0;
  const advance = opening => {W.setRobot({hands: [{side: 1, pose: {R: I, t: wrist}, opening}]}); W.step(1 / 60); clock += 1000 / 60;};
  for (let i = 0; i < 30; i++) advance(i < 5 ? 1 : 0);
  for (let i = 0; i < 120; i++) {wrist[2] += .0006; advance(0);}
  assert.equal(rope.pins.has('1'), true);
  const load = Feedback.sample(W, 1, G, clock); assert.equal(load.touching, true); assert.ok(load.force > .01);
  assert.equal(load.opening, W.hands[1].gap / G.gapMax);
  for (let i = 0; i < 30; i++) advance(1);
  assert.equal(rope.pins.size, 0);
  const released = Feedback.sample(W, 1, G, clock); assert.equal(released.touching, false); assert.equal(released.force, 0); assert.equal(released.slip, 0);
});


test('shared rope response is counted once, cancels vectorially, and reports current material slip',()=>{
  const W=fixture();W.hands[1].grip=null;W.hands[1].F=0;
  W.contactState.hands[1]={force:[0,0,0],contacts:[],grip:null};
  const rope={pins:new Map([['1',{segment:0,u:.5}]]),reactions:{1:{force:[0,0,2],load:2,inHandState:true,slipSpeed:.075}}};
  W.cables.push(rope);
  let value=Feedback.sample(W,1,G,0);
  assert.equal(value.force,0,'equal opposite loads already cancel in the shared hand state');
  assert.equal(value.touching,true);assert.equal(value.slip,.5);
  W.contactState.hands[1].force=[0,0,2];value=Feedback.sample(W,1,G,1);
  assert.equal(value.force,2,'a current rope load enters the actuator only once');
  rope.pins.clear();rope.reactions={};W.contactState.hands[1].force=[0,0,0];
  value=Feedback.sample(W,1,G,2);assert.equal(value.force,0);assert.equal(value.slip,0);assert.equal(value.touching,false);
});
