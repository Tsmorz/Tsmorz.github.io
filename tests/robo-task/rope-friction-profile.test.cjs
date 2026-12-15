'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{execFileSync}=require('node:child_process');
const Task=require('../../robo-task/task-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js'),C=require('../../robo-task/geometry-core.js');
const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'}));
const published=data.levels.find(l=>l.id==='knot'),I=[1,0,0,0,1,0,0,0,1],G=Robot.gripper(Robot.model()),dt=P.H;
const table={R:I,t:[0,0,0],size:[2,2],thick:.03};
function fixture(legacy=false,geometry={}){
  const level=JSON.parse(JSON.stringify(published)),profile=level.ropes[0];Object.assign(profile,geometry);
  if(legacy){profile.table_friction={static:.45,dynamic:.3};profile.self_friction={static:.5,dynamic:.35};profile.grip={...profile.grip,muStatic:.75,muDynamic:.55};}
  const game=Task.create(level,table,G);return {game,W:game.world,rope:game.byKey.get(profile.key)};
}
function mean(rope,key){const mass=rope.masses.reduce((a,b)=>a+b,0);return rope.nodes.reduce((sum,n,i)=>sum.map((v,k)=>v+rope.masses[i]*n[key][k]/mass),[0,0,0]);}
function advance(W,n){for(let i=0;i<n;i++)W.step(dt);}

test('the published cord slides a shorter distance than the previous profile under the same shove',()=>{
  const results=[false,true].map(legacy=>{
    const f=fixture(legacy);advance(f.W,120);const start=mean(f.rope,'p');
    for(const n of f.rope.nodes)n.v=[.4,0,0];advance(f.W,72);
    assert.ok(C.norm(mean(f.rope,'v'))<.001,'contact friction reduces both COM speeds below 1 mm/s');
    assert.ok(f.rope.nodes.every(n=>n.p[2]>=f.rope.radius-1e-8));
    assert.ok(Math.abs(f.rope.diagnostics.length-.9)<.001,'extra friction must not glue or stretch the cord');
    return mean(f.rope,'p')[0]-start[0];
  });
  assert.ok(results[0]>.005,'the higher-friction rope still responds to a shove');
  assert.ok(results[0]<results[1]*.65,`the same shove travels ${results[0]} m versus ${results[1]} m previously`);
});

function hanging(legacy=false){
  const f=fixture(legacy,{at:[0,0,0],points:[[-.45,0,1],[.45,0,1]]}),opening=.0098/G.gapMax;
  const aim=value=>f.W.setRobot({hands:[{side:1,pose:{R:I,t:[0,0,1.105]},opening:value}]});
  f.W.cables.length=0;for(let i=0;i<120;i++){aim(opening);f.W.step(dt);}f.W.cables.push(f.rope);
  function step(weight=1,value=opening){
    // Apply the same slowly introduced body force to every material mass. This
    // isolates traction from a dropped cord's initial catch/impact transient.
    for(const n of f.rope.nodes)n.v[2]+=9.81*(1-weight)*dt;
    aim(value);f.W.step(dt);
  }
  function load(){for(let i=0;i<600;i++)step(Math.min(1,i/240));}
  return {...f,step,load};
}

test('the published weak pinch carries a load that previously slipped, with finite overload and opening release',()=>{
  const current=hanging(),previous=hanging(true);current.load();previous.load();
  assert.equal(current.rope.pins.size,1,'the new pad traction supports the 60 g cord');
  assert.equal(previous.rope.pins.size,0,'the identical weak pinch previously fed out under that weight');
  assert.ok(mean(current.rope,'p')[2]>mean(previous.rope,'p')[2]+.1,'better holding changes the physical outcome');
  const height=mean(current.rope,'p')[2];current.step(1,1);
  assert.equal(current.rope.pins.size,0);assert.deepEqual(current.rope.reactions,{});
  for(let i=0;i<60;i++)current.step(1,1);
  assert.ok(mean(current.rope,'p')[2]<height-.05,'opening still lets gravity drop the rope');
  const overloaded=hanging();overloaded.load();let slipped=false;
  for(let i=0;i<120;i++){overloaded.step(2);slipped||=[...overloaded.rope.pins.values()].some(p=>p.slipping);}
  assert.ok(slipped,'a doubled load overcomes the stronger finite pinch');
  assert.equal(overloaded.rope.pins.size,0,'higher friction does not become an adhesive pin');
  assert.deepEqual(overloaded.rope.reactions,{});
});

test('closed end pinches can press and drag the published cord on its finite table, then lift and release',()=>{
  const bench={R:I,t:[.43,0,-.2855],size:[.5,.9],thick:.03},game=Task.create(JSON.parse(JSON.stringify(published)),bench,G),W=game.world,rope=W.cables[0];
  W.initialize({hands:[-1,1].map(side=>({side,pose:Robot.fk(Robot.model(),side,Robot.HOME),opening:1}))});
  const model=Robot.model(),hands=[{side:-1,node:0},{side:1,node:rope.nodes.length-1}].map(h=>{
    const near=h.node===0?1:rope.nodes.length-2,tangent=C.sub(rope.nodes[near].p,rope.nodes[h.node].p);let yaw=Math.atan2(tangent[1],tangent[0]);
    if(yaw>Math.PI/2)yaw-=Math.PI;if(yaw< -Math.PI/2)yaw+=Math.PI;
    const rotation=C.mul3(Robot.Rz(yaw),Robot.Ry(-Math.PI/3)),target={R:rotation,t:C.add(rope.nodes[h.node].p,C.mulv(rotation,[0,0,.115]))};target.t[2]+=.07;
    let ik={q:Robot.HOME.slice()};for(let i=0;i<100;i++)ik=Robot.handIK(model,h.side,target,ik,{prefer:false,swing:Infinity});
    return {...h,target,ik,slew:{q:Robot.HOME.slice(),v:Array(7).fill(0)}};
  });
  let peakHandLoad=0,peakRopeLoad=0,peakStrain=0;
  function frame(opening,held=false){
    const arms=[],links=[];
    for(const h of hands){
      h.ik=Robot.handIK(model,h.side,h.target,h.ik,{prefer:false,swing:Infinity});h.slew=Robot.slew(h.slew,h.ik.q,1/60);
      assert.ok(h.slew.q.every((v,i)=>v>=Robot.JOINTS[i].lo-1e-9&&v<=Robot.JOINTS[i].hi+1e-9));
      const k=Robot.fk(model,h.side,h.slew.q);arms.push({side:h.side,pose:k,opening});links.push({id:h.side+'u',a:k.shoulder,b:k.elbow,r:.04},{id:h.side+'f',a:k.elbow,b:k.wrist,r:.032});
    }
    W.setRobot({hands:arms,links});
    for(let substep=0;substep<4;substep++){
      W.step(dt);
      for(let i=0;i<rope.nodes.length;i++){
        assert.ok(rope.nodes[i].p[2]>=bench.t[2]+rope.radius-1e-8,'a pinching hand cannot push a supported cord node below the tabletop');
        if(i)assert.ok(P.boxCapsule(W.tableBox,rope.nodes[i-1].p,rope.nodes[i].p,rope.radius).dist>=-1e-8,'the whole finite-radius segment stays outside the table OBB');
      }
      if(held){
        peakStrain=Math.max(peakStrain,rope.diagnostics.maxStrain);
        assert.equal(rope.pins.size,2,'both opposed finite pad patches remain held during table contact');
        for(const h of hands){
          const reaction=rope.reactions[h.side],pin=rope.pins.get(String(h.side)),hand=W.hands[h.side],force=W.contactState.hands[h.side].force;
          assert.ok(reaction.force.every(Number.isFinite)&&Number.isFinite(reaction.load)&&force.every(Number.isFinite));
          assert.ok(pin.force<=2*published.ropes[0].grip.muStatic*pin.normalForce+1e-7,'table support does not grant extra adhesive grip traction');
          assert.ok(hand.F<=P.GRIP.force&&hand.carrierGap>=0&&hand.jawEquilibriumResidual<1e-6,'the jaw retains its finite shared spring budget');
          peakHandLoad=Math.max(peakHandLoad,C.norm(force));peakRopeLoad=Math.max(peakRopeLoad,reaction.load);
        }
      }
    }
  }
  for(let i=0;i<80;i++)frame(1);
  for(let i=0;i<70;i++){for(const h of hands)h.target.t[2]-=.001;frame(1);}
  for(let i=0;i<20;i++)frame(1);for(let i=0;i<35;i++)frame(0);
  assert.equal(rope.pins.size,2,'both matching hands acquire actual opposed pad contacts before pressing');
  for(let i=0;i<30;i++){for(const h of hands)h.target.t[2]-=.0002;frame(0,true);}
  const before=hands.map(h=>W.handPose(h.side).t.slice());
  for(let i=0;i<60;i++){for(const h of hands)h.target.t[0]+=.0005;frame(0,true);}
  assert.ok(hands.every((h,i)=>W.handPose(h.side).t[0]>before[i][0]+.005),'the actual grippers slide along the table rather than only changing their targets');
  for(let i=0;i<130;i++){for(const h of hands)h.target.t[2]+=.0006;frame(0,true);}
  assert.ok(hands.every(h=>rope.nodes[h.node].p[2]>bench.t[2]+.05),'both cord ends lift after being pressed and dragged');
  assert.ok(peakHandLoad>1&&peakRopeLoad>.02,'the fixture exercises current table and strand reactions');
  assert.ok(peakStrain<.03,'slow gripped table manipulation must not leave excessive local axial stretch');
  frame(1);assert.equal(rope.pins.size,0);assert.deepEqual(rope.reactions,{});
  for(let i=0;i<40;i++)frame(1);
  assert.deepEqual(rope.reactions,{});assert.deepEqual(rope.contactReactions,{});
});
