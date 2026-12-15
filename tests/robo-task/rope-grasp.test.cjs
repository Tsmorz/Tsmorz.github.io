'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js'),Bodies=require('../../robo-task/rope-body.js'),Grasp=require('../../robo-task/rope-grasp.js'),Material=require('../../robo-task/rope-material.js');
const I=[1,0,0,0,1,0,0,0,1],G=Robot.gripper(Robot.model()),dt=P.H;
const add=C.add,sub=C.sub,scale=(a,s)=>a.map(v=>v*s),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function fixture(options={}){
  const W=P.world({gripper:G,floor:-100}),hands=options.hands||[{side:1,t:[0,0,.2]}],opening=options.opening??0;
  let R=options.R||I,translation=options.translation||[0,0,0];
  const at=p=>add(translation,C.mulv(R,p));
  const frame=(value=opening)=>{W.setRobot({hands:hands.map(h=>({side:h.side,pose:{R,t:at(h.t)},opening:value}))});W.step(1/60);};
  for(let i=0;i<30;i++)frame();
  const points=(options.points||[[-.03,0,.095],[.01,0,.095],[.05,0,.095]]).map(at),material=Material.create({length:options.length||.08,mass:options.mass||.06,EI:0,stretch_damping:1e-4,bend_damping:0},points);
  const grasp=Grasp.create(options.grasp),c={nodes:points.map(p=>({p:p.slice(),v:[0,0,0]})),radius:.005,length:material.length,restLength:material.length/(points.length-1),pins:new Map(),touched:new Set(),reactions:{}};
  c.step=(step,world)=>{
    const old=c.nodes.map(n=>n.p.slice());
    for(const n of c.nodes){if(options.gravity!==false)n.v=add(n.v,C.mulv(R,[0,0,-9.81*step]));n.p=add(n.p,scale(n.v,step));}
    material.begin(step);const arena=Bodies.create(world,step),solver=grasp.begin(c,world,step,material.invMass,old,arena);
    for(let i=0;i<12;i++){material.solve(c.nodes);solver.solve();}
    solver.finish();arena.commit();
    for(let i=0;i<c.nodes.length;i++)c.nodes[i].v=scale(sub(c.nodes[i].p,old[i]),1/step);
    material.damp(c.nodes);
  };
  W.cables.push(c);return {W,c,material,grasp,hands,frame,at};
}
function advance(f,n=60,opening){for(let i=0;i<n;i++)f.frame(opening);}

test('a finite pad grasp captures material between nodes and uses the common jaw equilibrium',()=>{
  const f=fixture({gravity:false});f.frame();
  const pin=f.c.pins.get('1');assert.ok(pin,'a rope cross-section in both pads is grasped');
  assert.equal(pin.segment,0);assert.ok(pin.u>.6&&pin.u<.9,'the captured material coordinate lies inside the segment');
  assert.ok(f.material.invMass.every(v=>v>0),'grasping never changes finite particle mass');
  assert.ok(Math.abs(f.W.hands[1].gap-.01)<1e-10);assert.ok(f.W.hands[1].F>0);
  assert.ok(f.W.hands[1].jawEquilibriumResidual<1e-8);assert.ok(f.c.touched.has(1));
  assert.equal(f.c.reactions[1].inHandState,true);assert.ok(f.c.reactions[1].normalForce>0);
  const hand=f.W.hands[1],pad=G.padShape(1,hand.carrierGap,hand.padCompression[1]);
  assert.ok(pad.c[1]-pad.h[1]<=hand.carrierGap/2+G.finger.c[1]-G.finger.h[1]+1e-12,'the rubber face cannot retreat through its metal backing');
  assert.ok(hand.F<=60&&hand.padCompression[1][1]>=-.001-1e-12,'bottoming rubber retains a finite carrier force and stroke');
});

test('a palm, outside pad or strand aligned through the closing direction cannot become a grasp',()=>{
  for(const points of [
    [[-.03,0,.155],[.01,0,.155],[.05,0,.155]],
    [[-.03,.025,.095],[.01,.025,.095],[.05,.025,.095]],
    [[0,-.04,.095],[0,0,.095],[0,.04,.095]],
  ]){
    const f=fixture({points,gravity:false});advance(f,2);assert.equal(f.c.pins.size,0);assert.deepEqual(f.c.reactions,{});
  }
});

test('a toe-face tangent witness can pinch while an outside or end-cap-only knock cannot',()=>{
  const edge=G.pad.c[2]-G.pad.h[2];
  for(const [offset,captured]of [[.001,true],[-.002,false]]){
    const z=.2+edge+offset,f=fixture({gravity:false,points:[[-.03,0,z],[.01,0,z],[.05,0,z]]});
    f.frame();assert.equal(f.c.pins.size,captured?1:0,'both opposed finite inner faces must contain the centreline tangent witness');
  }
  const f=fixture({gravity:false,length:.04,points:[[.02,0,.095],[.04,0,.095],[.06,0,.095]]});
  f.frame();assert.equal(f.c.pins.size,0,'a cross-section outside both face widths cannot latch');
});

test('strong pressure supports a finite hanging load while a light pinch slips within Coulomb capacity',()=>{
  const strong=fixture(),light=fixture({opening:.0099/G.gapMax});let slipped=false;
  for(let i=0;i<120;i++){
    strong.frame();light.frame();
    const reaction=light.c.reactions[1];
    if(reaction){slipped||=reaction.slipping;assert.ok(reaction.load<=2*light.grasp.muStatic*reaction.normalForce+1e-9);}
  }
  assert.equal(strong.c.pins.size,1);assert.ok(strong.c.nodes[1].p[2]>.09);
  assert.ok(Math.abs(strong.c.reactions[1].force[2]+.06*9.81)<.035,'the held rope returns its real weight');
  assert.ok(slipped);assert.equal(light.c.pins.size,0);assert.ok(light.c.nodes[1].p[2]<0);
});

test('slipping out of the physical pad footprint needs opening before another grasp',()=>{
  const f=fixture({gravity:false});f.frame();assert.equal(f.c.pins.size,1);
  for(const n of f.c.nodes)n.p[0]+=.08;f.frame();assert.equal(f.c.pins.size,0);
  for(const n of f.c.nodes)n.p[0]-=.08;advance(f,4);assert.equal(f.c.pins.size,0,'a closed empty hand cannot silently reattach');
  f.frame(1);advance(f,30,0);assert.equal(f.c.pins.size,1,'opening re-arms a real opposed-pad grasp');
  f.frame(1);assert.equal(f.c.pins.size,0);assert.deepEqual(f.c.reactions,{});
});

test('grasp traction and the one body commit conserve linear and angular momentum',()=>{
  for(const conditioned of [false,true]){
    const f=fixture({gravity:false}),c=f.c,W=f.W,body=W.hands[1].body;
    f.frame();assert.equal(c.pins.size,1);
    // Keep an existing material anchor while the rigid engine opens the next
    // actuator baseline, then prescribe a real relative tangential velocity.
    c.step=()=>{};W.step(dt);if(conditioned)c.material=f.material;f.material.begin(dt);
    const before=c.nodes.map(n=>n.p.slice()),velocity=[.12,0,.03];
    for(const n of c.nodes){n.v=velocity.slice();n.p=add(n.p,scale(n.v,dt));}
    const momentum=()=>c.nodes.reduce((p,n,i)=>add(p,scale(n.v,f.material.masses[i])),scale(body.v,body.m));
    const angular=()=>c.nodes.reduce((p,n,i)=>add(p,cross(n.p,scale(n.v,f.material.masses[i]))),add(C.mulv(body.Iw,body.w),cross(body.t,scale(body.v,body.m))));
    const p0=momentum(),l0=angular(),arena=Bodies.create(W,dt),solver=f.grasp.begin(c,W,dt,f.material.invMass,before,arena);
    for(let i=0;i<8;i++)solver.solve();solver.finish();
    assert.ok(c.reactions[1].load>.01,'the conservation check contains a nonzero traction impulse');
    assert.ok(C.norm(sub(momentum(),p0))<1e-12,'the frozen body does not move before commit');
    arena.commit();for(let i=0;i<c.nodes.length;i++)c.nodes[i].v=scale(sub(c.nodes[i].p,before[i]),1/dt);
    assert.ok(C.norm(sub(momentum(),p0))<1e-10);assert.ok(C.norm(sub(angular(),l0))<1e-10);
  }
});

test('a placed and rotated grasp has the same material response',()=>{
  const rotation=C.rodrigues([.3,-.4,.2]),plain=fixture(),placed=fixture({R:rotation,translation:[.4,-.2,.3]});
  advance(plain,60);advance(placed,60);
  assert.equal(placed.c.pins.size,plain.c.pins.size);
  for(let i=0;i<plain.c.nodes.length;i++)assert.ok(C.norm(sub(placed.c.nodes[i].p,placed.at(plain.c.nodes[i].p)))<1e-8);
  assert.ok(C.norm(sub(placed.c.reactions[1].force,C.mulv(rotation,plain.c.reactions[1].force)))<1e-7);
});

test('two hands have separate finite friction budgets and release independently under load',()=>{
  const points=Array.from({length:13},(_,i)=>[-.09+i*.015,0,.095]);
  const f=fixture({points,length:.18,hands:[{side:1,t:[-.06,0,.2]},{side:-1,t:[.06,0,.2]}],opening:.0095/G.gapMax});
  advance(f,90);assert.equal(f.c.pins.size,2);
  let slipping=false;
  for(let i=0;i<100;i++){
    f.hands[0].t[0]-=.0003;f.hands[1].t[0]+=.0003;f.frame();
    for(const reaction of Object.values(f.c.reactions)){slipping||=reaction.slipping;assert.ok(reaction.load<=2*f.grasp.muStatic*reaction.normalForce+1e-8);}
  }
  assert.ok(slipping||f.c.pins.size<2,'overloading cannot create infinite adhesive traction');
  advance(f,1,1);assert.equal(f.c.pins.size,0);assert.deepEqual(f.c.reactions,{});
});
