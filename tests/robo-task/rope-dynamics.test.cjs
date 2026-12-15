'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Rope=require('../../robo-task/rope-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js');
const I=[1,0,0,0,1,0,0,0,1],G=Robot.gripper(Robot.model()),H=P.H;
const table={R:I,t:[0,0,0],size:[4,4],thick:.03};
const norm=v=>Math.hypot(...v),difference=(a,b)=>a.map((v,k)=>v-b[k]);
function fixture(spec={}){
  const rope=Rope.rope({key:'rope',length:.6,resolution:25,points:[[-.3,0,.005],[.3,0,.005]],...spec},table),W=P.world({table,gripper:G,floor:-100});
  W.cables.push(rope);return {rope,W};
}
function mean(rope,key){const mass=rope.masses.reduce((a,b)=>a+b,0);return rope.nodes.reduce((sum,n,i)=>sum.map((v,k)=>v+n[key][k]*rope.masses[i]/mass),[0,0,0]);}
function advance(W,n){for(let i=0;i<n;i++)W.step(H);}

test('the complete free rope preserves horizontal momentum and follows gravity above the old speed cap',()=>{
  const {rope,W}=fixture({points:[[-.3,0,10],[.3,0,10]]}),velocity=[3.2,-.4,-5];
  rope.nodes.forEach(n=>{n.v=velocity.slice();});
  const start=mean(rope,'p'),steps=240,time=steps*H;
  advance(W,steps);
  const expectedVelocity=[velocity[0],velocity[1],velocity[2]-9.81*time];
  const expectedPosition=start.map((v,k)=>v+velocity[k]*time+(k===2?-9.81*H*H*steps*(steps+1)/2:0));
  assert.ok(norm(difference(mean(rope,'v'),expectedVelocity))<1e-8,'internal damping cannot damp rigid translation');
  assert.ok(norm(difference(mean(rope,'p'),expectedPosition))<1e-8,'the COM follows the fixed-step semi-implicit ballistic trajectory');
  assert.ok(rope.nodes.every(n=>norm(n.v)>14),'there is no arbitrary two-metre/second rope speed clamp');
  assert.equal(rope.pins.size,0);assert.equal(rope.contactTouches.length,0);
  assert.ok(rope.diagnostics.maxStrain<1e-9);
});

test('a settled full cord transfers its complete weight to the table and keeps its material length',()=>{
  const {rope,W}=fixture({length:.9,resolution:49,points:undefined});advance(W,240);
  const support=rope.contactTouches.filter(x=>x.b.kind==='table').reduce((s,x)=>s+x.force,0);
  assert.ok(Math.abs(support-.06*9.81)<1e-8,`support ${support} must carry the 60 g cord`);
  assert.ok(rope.nodes.every(n=>Math.abs(n.p[2]-rope.radius)<1e-8));
  assert.ok(Math.abs(rope.diagnostics.length-.9)<.0001);
  assert.ok(rope.diagnostics.maxStrain<.001);
  assert.ok(rope.diagnostics.kineticEnergy<1e-12);
  assert.equal(rope.pins.size,0);assert.deepEqual(rope.reactions,{});
});

test('table friction equals mu times supported weight and stops motion without ambient drag',()=>{
  const initialSpeed=.4,mu=.3;
  for(const mass of [.03,.06]){
    const f=fixture({mass,table_friction:{static:.45,dynamic:mu}}),free=fixture({mass,table_friction:0});
    for(const c of [f.rope,free.rope])c.nodes.forEach(n=>{n.v=[initialSpeed,0,0];});
    advance(f.W,20);advance(free.W,20);
    assert.ok(Math.abs(mean(f.rope,'v')[0]-(initialSpeed-mu*9.81*20*H))<1e-8);
    const force=f.rope.contactTouches.reduce((s,x)=>s+x.frictionForce,0);
    assert.ok(Math.abs(force-mu*mass*9.81)<1e-8,`kinetic force ${force} must scale with normal load`);
    assert.ok(Math.abs(mean(free.rope,'v')[0]-initialSpeed)<1e-9);
    advance(f.W,40);advance(free.W,40);
    assert.ok(norm(mean(f.rope,'v'))<1e-8);assert.ok(Math.abs(mean(free.rope,'v')[0]-initialSpeed)<1e-9);
    // Discrete Coulomb stop distance: positions use the velocity after each
    // friction impulse. The final static impulse consumes the remainder.
    const slidingSteps=Math.floor(initialSpeed/(mu*9.81*H));
    const expected=H*(slidingSteps*initialSpeed-mu*9.81*H*slidingSteps*(slidingSteps+1)/2);
    assert.ok(Math.abs(mean(f.rope,'p')[0]-expected)<1e-8);
    assert.ok(Math.abs(mean(free.rope,'p')[0]-initialSpeed*60*H)<1e-9);
  }
});

test('two actual grippers lift a finite elastic cord, share its weight, then release it to fall',()=>{
  const {rope,W}=fixture({resolution:49}),wrists=[[-.27,0,.12],[.27,0,.12]];
  function frame(opening){W.setRobot({hands:wrists.map((t,i)=>({side:i?-1:1,pose:{R:I,t},opening}))});for(let i=0;i<4;i++)W.step(H);}
  for(let i=0;i<35;i++)frame(i<5?1:0);
  assert.equal(rope.pins.size,2,'each hand captures a different material patch');
  const materialCoordinates=[...rope.pins.values()].map(p=>p.segment+p.u);
  assert.ok(Math.abs(materialCoordinates[0]-materialCoordinates[1])>35);
  for(let i=0;i<150;i++){for(const wrist of wrists)wrist[2]+=.001;frame(0);}
  for(let i=0;i<90;i++)frame(0);
  assert.equal(rope.pins.size,2);assert.equal(rope.touched.size,2);
  assert.ok(Math.min(...rope.nodes.map(n=>n.p[2]))>.1,'the whole hanging span is clear of the support');
  assert.ok(rope.diagnostics.maxStrain<.005,'the tension stretches finite EA rather than stretching without limit');
  const force=[1,-1].map(side=>W.contactState.hands[side].force).reduce((a,b)=>a.map((v,k)=>v+b[k]),[0,0,0]);
  assert.ok(norm(difference(force,[0,0,-.06*9.81]))<.0001,'opposing horizontal tension cancels and the hands share the weight');
  for(const [side,pin]of rope.pins){
    assert.ok(pin.force<=2*.75*pin.normalForce+1e-8,'each patch has its own finite Coulomb traction budget');
    assert.ok(W.hands[side].F<=60);assert.ok(W.hands[side].jawEquilibriumResidual<1e-8);
  }
  const heldHeight=mean(rope,'p')[2];frame(1);
  assert.equal(rope.pins.size,0);assert.deepEqual(rope.reactions,{});
  for(let i=0;i<15;i++)frame(1);
  assert.ok(heldHeight-mean(rope,'p')[2]>.08,'opening causes a real gravity-driven drop');
  for(let i=0;i<25;i++)frame(1);
  assert.deepEqual(rope.reactions,{});assert.deepEqual(rope.contactReactions,{});
  assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-8));
});

test('outward hand motion feeds rope through a finite pinch instead of granting adhesive traction',()=>{
  const {rope,W}=fixture({length:.36,resolution:25,points:[[-.18,0,.3],[.18,0,.3]]}),wrists=[[-.12,0,.405],[.12,0,.405]];
  function frame(){W.setRobot({hands:wrists.map((t,i)=>({side:i?-1:1,pose:{R:I,t},opening:.009/G.gapMax}))});for(let i=0;i<4;i++)W.step(H);}
  // Close the hands first so introduction of a suspended cord does not amount
  // to a moving-pad collision before there is an opposed physical pinch.
  W.cables.length=0;for(let i=0;i<30;i++)frame();W.cables.push(rope);
  for(let i=0;i<60;i++)frame();assert.equal(rope.pins.size,2);
  const original=new Map([...rope.pins].map(([side,p])=>[side,p.segment+p.u]));let slipped=false,fed=false;
  for(let i=0;i<25;i++){
    wrists[0][0]-=.0003;wrists[1][0]+=.0003;frame();
    for(const [side,p]of rope.pins){
      assert.ok(Math.abs(p.normalForce-2)<1e-8,'the finite squeeze comes from the actual jaw spring');
      assert.ok(p.force<=2*.75*p.normalForce+1e-8,'one hand cannot borrow extra traction from separate pad rows');
      slipped||=p.slipping;fed||=Math.abs(p.segment+p.u-original.get(side))>.25;
    }
  }
  assert.ok(slipped,'pulling harder than the pad friction initiates slip');
  assert.ok(fed||rope.pins.size<2,'sliding changes the captured material rather than stretching an adhesive pin');
});
