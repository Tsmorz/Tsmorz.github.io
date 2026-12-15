'use strict';
// The samples to squeeze: what the scene does, and what the controller is told.
const test=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),path=require('node:path');
const T=require('../../robo-task/task-core.js'),P=require('../../robo-task/physics-core.js'),R=require('../../robo-task/robot-core.js'),C=require('../../robo-task/geometry-core.js');
const Feedback=require('../../robo-task/feedback-core.js'),Device=require('../../robo-task/device-core.js');
const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'}));
const I=[1,0,0,0,1,0,0,0,1],m=R.model(),G=R.gripper(m),ready=data.ready.joints.map(v=>v*Math.PI/180),home=R.fk(m,1,ready);
const table={R:I,t:[home.wrist[0]-.03+.25,0,home.wrist[2]-(G.halfWidth(G.gapMax)+.045)],size:[.5,.9],thick:.03}; // as demo-app.js
const level=data.levels.find(l=>l.id==='squeeze');

// The page's loop without the page: both grippers at their starting pose, moved only up and down.
function scene(){
  const g=T.create(level,table,G),W=g.world,hands=Object.fromEntries([1,-1].map(side=>{const k=R.fk(m,side,ready);return [side,{side,pose:{R:k.R,t:k.wrist.slice()},opening:1}];}));
  let now=0;
  W.initialize({hands:Object.values(hands)});
  const run=(n,each)=>{for(let i=0;i<n;i++){each?.(i);W.setRobot({hands:Object.values(hands)});W.step(1/60);now+=1000/60;T.update(g,1/60,false);}};
  return {g,W,hands,run,lower:mm=>run(Math.abs(mm),()=>{for(const h of Object.values(hands))h.pose.t[2]-=Math.sign(mm)/1000;}),
    sample:side=>Feedback.sample(W,side,G,now),frame:side=>Device.frame(side===1?'left':'right',Feedback.sample(W,side,G,now),0)};
}

test('both open grippers start around foam, and the controller already knows where it is',()=>{
  const s=scene();s.run(20);
  for(const side of [1,-1]){
    const sample=s.sample(side),frame=s.frame(side);
    assert.equal(sample.touching,false);assert.equal(sample.force,0);assert.equal(s.W.hands[side].grip,null);
    assert.ok(Math.abs(sample.object.opening-.056/G.gapMax)<.002);
    assert.equal(frame.touching,true);assert.equal(frame.stiffness,120);assert.ok(Math.abs(frame.position/65535-(1-.056/G.gapMax))<.002);
    assert.ok(Device.encodeContact(frame),'the board takes the frame');
  }
});

test('foam gives way as the jaws close, pushes back harder, and springs back to its size',()=>{
  const s=scene(),foam=s.g.byKey.get('foam'),loads=[],gaps=[];
  for(const opening of [.55,.4,.3]){s.hands[1].opening=opening;s.run(40);loads.push(s.W.hands[1].F);gaps.push(s.W.hands[1].gap);}
  assert.equal(s.W.hands[1].grip.body,foam);
  assert.ok(gaps[0]>gaps[1]&&gaps[1]>gaps[2]&&gaps[2]<.034,'the jaws keep closing: '+gaps);
  assert.ok(loads[0]>.5&&loads[1]>loads[0]&&loads[2]>loads[1],'the load grows: '+loads);
  assert.ok(Math.abs(foam.soft.scale[1]-gaps[2]/.056)<.02&&foam.soft.scale[0]===1&&foam.soft.scale[2]===1,'only across the jaws');
  s.hands[1].opening=0;s.run(60);
  assert.ok(Math.abs(s.W.hands[1].gap-.3*.056)<.001,'it ends at its limit, not flat');
  s.hands[1].opening=1;s.run(60);
  assert.equal(s.W.hands[1].grip,null);assert.deepEqual(foam.soft.scale,[1,1,1]);
  const at=s.g.local(s.W.poseOf(foam).t);assert.ok(C.norm(C.sub(at,level.objects.find(o=>o.key==='foam').at))<.004,'still on the large block: '+at);
});

test('the wall stays where the foam starts while it is pressed, so it cannot run away from the finger',()=>{
  const s=scene(),first=s.frame(1).position;
  for(const opening of [.6,.45,.3,.1,.5,1]){s.hands[1].opening=opening;s.run(25,()=>{
    const frame=s.frame(1);assert.equal(frame.touching,true);assert.ok(Math.abs(frame.position-first)<(s.W.hands[1].grip?2:200),opening+': '+frame.position);assert.equal(frame.stiffness,120);
  });}
});

test('the large block stops the jaws early and stays put however hard the trigger is pressed',()=>{
  const s=scene();s.lower(70);s.run(20);
  let frame=s.frame(1);
  assert.equal(frame.stiffness,850);assert.equal(frame.touching,true);
  assert.ok(Math.abs(frame.position/65535-.2)<.01,'a fifth of the travel: '+frame.position/65535);
  // Shut in one go: the wall the board holds must not have moved by the time the jaws arrive.
  s.hands[1].opening=0;const before=frame.position;
  s.run(60,()=>{const now=s.frame(1);assert.equal(now.touching,true);assert.ok(Math.abs(now.position-before)<200);});
  assert.ok(Math.abs(s.W.hands[1].gap-.068)<.0006);assert.equal(s.W.hands[1].grip.body.key,'large');assert.ok(s.W.hands[1].F>50);
});

test('a foam squeeze and a hard squeeze each count once, on either side; holding short of them does not',()=>{
  const s=scene();
  s.hands[1].opening=.58;s.run(40);assert.deepEqual(s.g.steps,[false,false]);assert.equal(T.guidance(s.g).state,'squeeze_soft');
  s.hands[1].opening=.25;s.run(40);assert.deepEqual(s.g.steps,[true,false]);assert.equal(T.guidance(s.g).state,'squeeze_hard');
  s.hands[1].opening=1;s.run(40);s.lower(70);
  s.hands[-1].opening=.5;s.run(20);assert.deepEqual(s.g.steps,[true,true]);assert.equal(s.g.complete,false);
  assert.equal(T.guidance(s.g).state,'squeeze_hard','not back to the foam while it settles');
  s.run(60);assert.deepEqual(s.g.steps,[true,true],'the right gripper\'s block counts too');
  assert.equal(s.g.complete,true);
  s.g.reset();assert.equal(s.g.squeezed.size,0);assert.deepEqual(s.g.byKey.get('foam').soft.scale,[1,1,1]);
});

test('an object leaving the jaws ends the wall, and only the other hand\'s sample is felt there',()=>{
  const s=scene();s.lower(-90);s.run(10);
  assert.equal(s.sample(1).object,undefined);assert.equal(s.frame(1).touching,false);assert.equal(s.frame(1).stiffness,0);
  const t=scene();t.hands[1].opening=.1;t.hands[1].pose.t[2]+=.09;t.run(1);t.run(40);t.hands[1].pose.t[2]-=.09;
  // Closed above the foam and brought down on it: it is under the jaws, not between them.
  t.run(1);assert.equal(t.sample(1).object,undefined);
});

test('the pads\' own touch is left to the board; a held sample knocking the table still reaches the hand',()=>{
  const s=scene();s.run(5);
  const foam=s.g.byKey.get('foam'),pad={kind:'hand',side:1,part:'pad',id:90},body={kind:'sample',id:foam.id},t=s.W.time;
  s.W.record={...s.W.record,events:[{type:'impact',t:t-.001,force:40,a:pad,b:body}]};
  assert.equal(s.sample(1).impact,0);
  s.hands[1].opening=.3;s.run(40);assert.equal(s.W.hands[1].grip.body,foam);
  s.W.record={...s.W.record,events:[{type:'impact',t:s.W.time-.001,force:40,a:body,b:{kind:'table'}}]};
  assert.equal(s.sample(1).impact,40);
});

test('strength scales how hard an object pushes, not where it is or how springy',()=>{
  const object={opening:.8,stiffness:850,damping:250,force:1000,tapHz:140,tapDecayMs:18,tapGain:220},full=Device.frame('left',{object},1,0,0,1),half=Device.frame('left',{object},1,0,0,.5);
  assert.equal(full.force,1000);assert.equal(half.force,500);assert.equal(half.tapGain,110);assert.equal(half.position,full.position);assert.equal(half.stiffness,850);
  assert.equal(full.tapDecayMs,18);
});

test('a soft prop is one plain box with a sensible spring',()=>{
  const W=P.world({table,gripper:G}),box=[{type:'box',p:[0,0,0],h:[.02,.02,.02]}];
  assert.throws(()=>W.add({pieces:[...box,...box],soft:{stiffness:300,limit:.5}},[0,0,.1]),/one box/);
  assert.throws(()=>W.add({pieces:box,soft:{stiffness:0,limit:.5}},[0,0,.1]),/stiffness/);
  assert.throws(()=>W.add({pieces:box,soft:{stiffness:300,limit:1}},[0,0,.1]),/limit/);
});
