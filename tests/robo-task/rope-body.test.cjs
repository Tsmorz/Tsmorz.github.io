'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),R=require('../../robo-task/robot-core.js'),Bodies=require('../../robo-task/rope-body.js');
const I=[1,0,0,0,1,0,0,0,1],dt=P.H,near=(a,b)=>assert.ok(C.norm(C.sub(a,b))<1e-10);
test('all rope contacts share one virtual body motion and one committed impulse',()=>{
  const W=P.world({gripper:R.gripper(R.model()),floor:-100}),b=W.add({kind:'box',mass:.1,pieces:[{type:'box',p:[0,0,0],h:[.02,.02,.02]}]},[0,0,0],I);
  const arena=Bodies.create(W,dt),point=[0,.01,0],lambda=[.00001,0,0],before=b.t.slice();
  arena.add(b,lambda,point);const first=arena.displacement(b,point);arena.add(b,lambda,point);
  near(arena.displacement(b,point),first.map(v=>2*v));near(b.t,before);
  const result=arena.commit().get(b);near(result.impulse,lambda.map(v=>2*v/dt));
  near(b.t,C.add(before,lambda.map(v=>2*v*b.invM)));
  assert.throws(()=>arena.commit(),/Repeated/);assert.throws(()=>arena.add(b,lambda,point),/committed/);
});
test('fixed bodies absorb constraints without a false virtual response',()=>{
  const W=P.world({gripper:R.gripper(R.model()),floor:-100}),b=W.add({kind:'box',fixed:true,pieces:[{type:'box',p:[0,0,0],h:[.02,.02,.02]}]},[0,0,0],I),arena=Bodies.create(W,dt);
  arena.add(b,[1,2,3],[0,0,0]);near(arena.displacement(b,[0,0,0]),[0,0,0]);assert.equal(arena.mobility(b,[0,0,0],[1,0,0]),0);arena.commit();near(b.t,[0,0,0]);
});
test('hand haptics receive the same force as its once-committed rope wrench',()=>{
  const W=P.world({gripper:R.gripper(R.model()),floor:-100});W.setRobot({hands:[{side:1,pose:{R:I,t:[0,0,.2]},opening:1}]});W.step(dt);
  const body=W.hands[1].body,arena=Bodies.create(W,dt),lambda=[.000002,0,0],old=W.contactState.hands[1].force.slice();
  arena.add(body,lambda,body.t.slice());arena.commit();near(C.sub(W.contactState.hands[1].force,old),lambda.map(v=>v/(dt*dt)));
});
