'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Contact=require('../../robo-task/rope-contact.js'),C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),R=require('../../robo-task/robot-core.js'),Bodies=require('../../robo-task/rope-body.js');
const Rope=require('../../robo-task/rope-core.js');
const I=[1,0,0,0,1,0,0,0,1],dt=1/240,r=.005;
const add=C.add,sub=C.sub,scale=(p,s)=>p.map(v=>v*s),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function table(angle=0){const rotation=C.rodrigues([0,angle,0]);return {R:rotation,t:[0,0,-.015],h:[2,2,.015]};}
function pointSimulation({angle=0,speed=0,friction={static:.5,dynamic:.3},seconds=.5,step=dt}={}){
  const B=table(angle),normal=C.mulv(B.R,[0,0,1]),along=C.mulv(B.R,[1,0,0]),origin=add(B.t,C.mulv(B.R,[0,0,.015+r]));
  const node={p:origin.slice(),v:scale(along,speed)},solver=Contact.create({radius:r,table_friction:friction});let last;
  for(let i=0;i<Math.round(seconds/step);i++){
    const old=[node.p.slice()];node.v[2]-=9.81*step;node.p=add(node.p,scale(node.v,step));
    const frame=solver.begin([node],old,[2],step,{tableBox:B,floorZ:-10});for(let k=0;k<8;k++)frame.solve();last=frame.finish();node.v=scale(sub(node.p,old[0]),1/step);
  }
  return {node,normal,along,origin,last};
}
test('sliding friction decelerates at mu*g rather than a per-frame velocity multiplier',()=>{
  for(const step of [1/120,1/240]){
    const run=pointSimulation({speed:1,seconds:.2,step});
    assert.ok(Math.abs(dot(run.node.v,run.along)-(1-.3*9.81*.2))<.002);
    assert.ok(Math.abs(run.node.v[2])<1e-8);
    for(const c of run.last.contacts)assert.ok(c.frictionForce<=.5*c.force+1e-10);
  }
});
test('static friction holds below its incline limit and slips above it',()=>{
  const held=pointSimulation({angle:.3,seconds:.5});
  assert.ok(C.norm(sub(held.node.p,held.origin))<1e-8);assert.ok(C.norm(held.node.v)<1e-8);
  const sliding=pointSimulation({angle:.6,seconds:.2});
  const expected=(9.81*Math.sin(.6)-.3*9.81*Math.cos(.6))*.2;
  assert.ok(Math.abs(dot(sliding.node.v,sliding.along)-expected)<.003);
  assert.ok(sliding.last.contacts.some(c=>!c.stick));
});
test('friction disappears when the strand leaves its support',()=>{
  const node={p:[0,0,.3],v:[1,0,0]},old=[[0,0,.3]],solver=Contact.create({radius:r}),frame=solver.begin([node],old,[1],dt,{tableBox:table(),floorZ:-10});
  for(let i=0;i<8;i++)frame.solve();assert.equal(frame.finish().contacts.length,0);assert.deepEqual(node.p,old[0]);
});
test('spherical and capsule robot surfaces carry their material under axial spin',()=>{
  const before={type:'sphere',t:[0,0,0],r:.03,frameR:I},after={...before,frameR:C.rodrigues([0,0,.2])},hit={n:[1,0,0]};
  const moved=Rope.materialPoint(before,after,hit);
  assert.ok(Math.abs(moved.point[0]-.03*Math.cos(.2))<1e-12);assert.ok(Math.abs(moved.point[1]-.03*Math.sin(.2))<1e-12);
  assert.ok(C.norm(sub(moved.point,[.03,0,0]))>.005,'a spinning sphere has tangential material motion despite a stationary centre');
  const capsule={type:'capsule',a:[0,0,-.02],b:[0,0,.02],r:.01,frameR:I},turned={...capsule,frameR:after.frameR};
  const q=Rope.materialPoint(capsule,turned,{...hit,v:.5});
  assert.ok(Math.abs(q.point[1]-.01*Math.sin(.2))<1e-12);assert.ok(Math.abs(q.n[2])<1e-12);
});
test('a shallow rotating-finger crossing survives the bounded CCD search',()=>{
  const before={type:'box',t:[0,0,0],R:C.rodrigues([0,0,-1.3]),h:[.05,.001,.005]},after={...before,R:C.rodrigues([0,0,1.3])},a=[.05484,-.002,0],b=[.05484,.002,0];
  assert.ok(Rope.primitiveContact(before,a,b,r).distance>0&&Rope.primitiveContact(after,a,b,r).distance>0);
  assert.ok(Rope.primitiveContact({...before,R:I},a,b,r).distance<0,'the intermediate box orientation intersects the strand');
  const hit=Rope.sweepPrimitive(before,after,a,b,a,b,r);assert.ok(hit&&hit.time>0&&hit.time<1,'a shallow contact is retained instead of exhausting into a false no-hit');
});
test('a fast strand cannot cross the finite table between frames',()=>{
  const old=[[-.02,0,.05],[.02,0,.05]],nodes=old.map(p=>({p:[p[0],p[1],-.06]})),frame=Contact.create({radius:r}).begin(nodes,old,[1,1],dt,{tableBox:table(),floorZ:-10});
  for(let i=0;i<12;i++)frame.solve();frame.finish();assert.ok(nodes.every(n=>n.p[2]>=r-1e-7));
});
test('swept self contact retains the over/under ordering of crossing strands',()=>{
  const old=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[0,-.1,.03],[0,.1,.03]],nodes=old.map(p=>({p:p.slice()}));nodes[3].p[2]=nodes[4].p[2]=-.03;
  const frame=Contact.create({radius:r}).begin(nodes,old,Array(5).fill(1),dt,{floorZ:-10});for(let i=0;i<16;i++)frame.solve();const out=frame.finish();
  const q=Contact.closest(nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p);assert.ok(q.distance>=2*r-1e-6);assert.ok(q.p[2]<q.q[2]);assert.ok(out.selfContacts>0);
});
test('internal contact gradients conserve pair force and angular momentum with unequal masses',()=>{
  const old=[[-.1,0,0],[.1,0,0],[0,-.1,.008],[0,.1,.008]],inv=[1,2,3,4],ids=[0,1,2,3],weights=[.5,.5,-.5,-.5];
  for(const axis of [[0,0,1],[1,0,0],[0,1,0]]){
    const g=Contact.internalGradient(ids,weights,axis,old,inv),force=g.reduce(add,[0,0,0]),torque=g.reduce((s,x,i)=>add(s,cross(old[i],x)),[0,0,0]);
    assert.ok(C.norm(force)<1e-10);assert.ok(C.norm(torque)<1e-10);
    const raw=weights.map(w=>scale(axis,w)),work=raw.reduce((s,x,i)=>s+inv[i]*dot(x,g[i]),0),metric=g.reduce((s,x,i)=>s+inv[i]*dot(x,x),0);
    assert.ok(Math.abs(work-metric)<1e-10,'mass-metric projection retains the contact constraint derivative');
  }
});
test('self friction dissipates relative sliding without removing linear or angular momentum',()=>{
  const old=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[0,-.1,.009],[0,.1,.009]],inv=[1,2,1,3,4],velocities=[[.1,0,0],[.1,0,0],[0,0,0],[-.1,0,0],[-.1,0,0]],nodes=old.map((p,i)=>({p:add(p,scale(velocities[i],dt))}));
  // Contact pressure comes from a small controlled closing normal motion.
  nodes[3].p[2]-=.001;nodes[4].p[2]-=.001;
  const predicted=nodes.map(n=>n.p.slice()),beforeP=predicted.reduce((s,p,i)=>add(s,scale(sub(p,old[i]),1/(inv[i]*dt))),[0,0,0]),beforeL=predicted.reduce((s,p,i)=>add(s,scale(cross(old[i],sub(p,old[i])),1/(inv[i]*dt))),[0,0,0]);
  const frame=Contact.create({radius:r,self_friction:{static:.6,dynamic:.4}}).begin(nodes,old,inv,dt,{floorZ:-10});for(let k=0;k<12;k++)frame.solve();const out=frame.finish();
  const momentum=nodes.reduce((s,n,i)=>add(s,scale(sub(n.p,old[i]),1/(inv[i]*dt))),[0,0,0]),angular=nodes.reduce((s,n,i)=>add(s,scale(cross(old[i],sub(n.p,old[i])),1/(inv[i]*dt))),[0,0,0]);
  assert.ok(C.norm(sub(momentum,beforeP))<1e-9);assert.ok(C.norm(sub(angular,beforeL))<1e-9);
  assert.ok(out.contacts.some(c=>c.kind==='self'&&c.frictionForce>0));
  for(const c of out.contacts)assert.ok(Math.hypot(...c.tangentLambda)<=.6*c.normalLambda+1e-12);
});
test('strand friction dissipates sliding energy compared with a frictionless crossing',()=>{
  const old=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[0,-.1,.009],[0,.1,.009]],inv=[1,2,1,3,4],velocities=[[.1,0,0],[.1,0,0],[0,0,0],[-.1,0,0],[-.1,0,0]];
  const run=friction=>{
    const nodes=old.map((p,i)=>({p:add(p,scale(velocities[i],dt))}));nodes[3].p[2]-=.001;nodes[4].p[2]-=.001;
    const frame=Contact.create({radius:r,self_friction:friction}).begin(nodes,old,inv,dt,{floorZ:-10});for(let i=0;i<12;i++)frame.solve();
    const out=frame.finish(),energy=nodes.reduce((sum,n,i)=>sum+dot(sub(n.p,old[i]),sub(n.p,old[i]))/(2*inv[i]*dt*dt),0);
    return {energy,out};
  };
  const free=run(0),rough=run(.5);assert.ok(rough.energy<free.energy*.8);assert.ok(rough.out.contacts.some(c=>c.kind==='self'&&c.stick));
});
test('surface load and sliding resistance remain independent of strand resolution',()=>{
  for(const count of [25,49,73]){
    const mass=.06,nodes=Array.from({length:count},(_,i)=>({p:[-.45+.9*i/(count-1),0,r]})),old=nodes.map(n=>n.p.slice()),inv=nodes.map((_,i)=>1/(mass/(count-1)*(i===0||i===count-1?.5:1)));
    for(const n of nodes)n.p=add(n.p,[dt,0,-9.81*dt*dt]);
    const frame=Contact.create({radius:r,table_friction:{static:.5,dynamic:.3}}).begin(nodes,old,inv,dt,{tableBox:table(),floorZ:-10});for(let k=0;k<8;k++)frame.solve();const out=frame.finish();
    const normal=out.contacts.reduce((s,c)=>s+c.force,0),tangent=out.contacts.reduce((s,c)=>s+c.frictionForce,0);
    assert.ok(Math.abs(normal-mass*9.81)<1e-8);assert.ok(Math.abs(tangent-.3*mass*9.81)<1e-8);
  }
});
test('a finely sampled short straight tube supports its weight without repelling its own local material',()=>{
  for(const count of [25,49]){
    const length=.18,mass=.012,tableSpec={R:I,t:[0,0,0],size:[1,1],thick:.03},rope=Rope.rope({key:'short',length,mass,resolution:count,points:[[-length/2,0,r],[length/2,0,r]]},tableSpec),W=P.world({table:tableSpec,gripper:R.gripper(R.model()),floor:-10});
    W.cables.push(rope);for(let step=0;step<40;step++)W.step(dt);
    assert.ok(rope.diagnostics.maxStrain<1e-8,`${count} samples preserve a straight tube's rest material length`);
    assert.ok(Math.abs(rope.diagnostics.length-length)<1e-10);assert.equal(rope.selfContacts,0);
    assert.ok(rope.nodes.every(n=>Math.abs(n.p[2]-r)<1e-10));
    const support=rope.contactTouches.reduce((sum,c)=>sum+c.force,0);assert.ok(Math.abs(support-mass*9.81)<1e-9);
  }
});
test('material-neighbour exclusion preserves remote contacts and uses rest arclength rather than deformed distance',()=>{
  const old=[[-.03,0,0],[.03,0,0],[.06,.06,.06],[0,-.03,.009],[0,.03,.009]],nodes=old.map(p=>({p:p.slice()}));
  const frame=Contact.create({radius:r,rest_lengths:[.006,.03,.03,.006]}).begin(nodes,old,Array(5).fill(1),dt,{floorZ:-10});
  for(let k=0;k<12;k++)frame.solve();const out=frame.finish();
  assert.ok(out.contacts.some(c=>c.key==='self:0:3'),'distant material crossing still receives a finite-thickness constraint');
  assert.ok(Contact.closest(nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p).distance>=2*r-1e-6);
  const localOld=[[0,0,0],[.006,0,0],[.012,0,0],[.018,0,0]],local=[[0,0,0],[.06,0,0],[.03,-.03,.009],[.03,.03,.009]].map(p=>({p}));
  assert.ok(Contact.closest(local[0].p,local[1].p,local[2].p,local[3].p).distance<2*r);
  const localFrame=Contact.create({radius:r,rest_lengths:[.006,.006,.006]}).begin(local,localOld,Array(4).fill(1),dt,{floorZ:-10});localFrame.solve();
  assert.ok(!localFrame.rows.some(row=>row.kind==='self'),'stretch cannot change the material-neighbour rule');
});
test('a dynamic block receives the opposite aggregate contact impulse once',()=>{
  const G=R.gripper(R.model()),W=P.world({gripper:G,floor:-10}),body=W.add({kind:'block',mass:.1,pieces:[{type:'box',p:[0,0,0],h:[.025,.025,.025]}]},[0,0,0],I),old=[[-.02,0,.04],[.02,0,.04]],nodes=old.map(p=>({p:[p[0],0,.027]})),inv=[20,20],arena=Bodies.create(W,dt),frame=Contact.create({radius:r}).begin(nodes,old,inv,dt,W,arena);
  for(let i=0;i<12;i++)frame.solve();const out=frame.finish();const results=arena.commit();
  assert.ok(out.contacts.some(c=>c.b.id===body.id));assert.ok(results.has(body));
  const ropeImpulse=nodes.reduce((s,n,i)=>add(s,scale(sub(n.p,[old[i][0],0,.027]),1/(inv[i]*dt))),[0,0,0]);
  const bodyImpulse=scale(body.v,body.m);assert.ok(C.norm(add(ropeImpulse,bodyImpulse))<1e-8);
  assert.throws(()=>arena.commit(),/Repeated/);
});
test('a strand co-moving with a rigid support has no artificial sliding friction',()=>{
  const W=P.world({gripper:R.gripper(R.model()),floor:-10}),body=W.add({kind:'block',mass:.1,pieces:[{type:'box',p:[0,0,0],h:[.1,.1,.025]}]},[0,0,0],I);
  body.v=[1,0,0];
  const old=[[0,0,.03]],nodes=[{p:[dt,0,.0299]}],arena=Bodies.create(W,dt),frame=Contact.create({radius:r}).begin(nodes,old,[20],dt,W,arena);
  for(let i=0;i<12;i++)frame.solve();const out=frame.finish();arena.commit();
  assert.ok(out.contacts.some(c=>c.force>0),'normal compression remains supported');
  assert.ok(out.contacts.every(c=>c.frictionForce<1e-10),'friction uses rope motion relative to the moving support');
  assert.ok(Math.abs((nodes[0].p[0]-old[0][0])/dt-1)<1e-12);assert.ok(Math.abs(body.v[0]-1)<1e-12);
});
test('dynamic prop sliding transfers both linear and angular momentum without a spin sink',()=>{
  const G=R.gripper(R.model()),W=P.world({gripper:G,floor:-10}),body=W.add({kind:'block',mass:.1,pieces:[{type:'box',p:[0,0,0],h:[.025,.025,.025]}]},[0,0,0],I),old=[[-.02,0,.032],[.02,0,.032]],nodes=old.map(p=>({p:[p[0]+.001,0,.027]})),predicted=nodes.map(n=>n.p.slice()),inv=[20,20],arena=Bodies.create(W,dt);
  const beforeP=predicted.reduce((sum,p,i)=>add(sum,scale(sub(p,old[i]),1/(inv[i]*dt))),[0,0,0]),beforeL=predicted.reduce((sum,p,i)=>add(sum,scale(cross(old[i],sub(p,old[i])),1/(inv[i]*dt))),[0,0,0]);
  const frame=Contact.create({radius:r}).begin(nodes,old,inv,dt,W,arena);for(let i=0;i<12;i++)frame.solve();const contacts=frame.finish().contacts;arena.commit();
  const afterP=nodes.reduce((sum,n,i)=>add(sum,scale(sub(n.p,old[i]),1/(inv[i]*dt))),scale(body.v,body.m)),afterL=nodes.reduce((sum,n,i)=>add(sum,scale(cross(old[i],sub(n.p,old[i])),1/(inv[i]*dt))),add(cross(body.t,scale(body.v,body.m)),C.mulv(body.Iw,body.w)));
  assert.ok(C.norm(sub(beforeP,afterP))<1e-9);assert.ok(C.norm(sub(beforeL,afterL))<1e-9);assert.ok(contacts.some(c=>c.frictionForce>0));
  for(let i=0;i<nodes.length;i++)assert.ok(nodes[i].p[2]-arena.displacement(body,old[i])[2]>=.03-1e-5,'both material endpoints receive a supporting contact');
});
