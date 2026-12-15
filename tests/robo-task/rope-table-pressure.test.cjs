'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../robo-task/geometry-core.js'),Contact=require('../../robo-task/rope-contact.js'),Rope=require('../../robo-task/rope-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js');
const Material=require('../../robo-task/rope-material.js');
const I=[1,0,0,0,1,0,0,0,1],dt=1/240,r=.005;
const add=C.add,sub=C.sub,scale=(p,s)=>p.map(x=>x*s),dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0),world=(B,p)=>add(B.t,C.mulv(B.R,p)),local=(B,p)=>C.mulv(C.tr3(B.R),sub(p,B.t));
function slab(rotation=I){return {R:rotation,t:[0,0,-.015],h:[.3,.3,.015]};}
function contactFrame(B,old,predicted,extra={}){const nodes=predicted.map(p=>({p:p.slice()})),solver=Contact.create({radius:r,table_friction:{static:.8,dynamic:.6},...extra}),frame=solver.begin(nodes,old,Array(nodes.length).fill(nodes.length/.06),dt,{tableBox:B,floorZ:-1});return {nodes,frame};}

test('swept interval broadphase retains the brute-force segment contact set and order',()=>{
  let seed=127;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  for(const moving of [false,true]){
    const count=moving?25:97,old=Array.from({length:count},()=>[(random()-.5)*.25,(random()-.5)*.1,(random()-.5)*.1]),predicted=old.map(p=>moving?add(p,[(random()-.5)*.1,(random()-.5)*.1,(random()-.5)*.1]):p.slice()),expected=[];
    for(let i=0;i<count-1;i++)for(let j=i+2;j<count-1;j++){
      const q=Contact.closest(predicted[i],predicted[i+1],predicted[j],predicted[j+1]);
      if(q.distance<=2*r+.00125||Contact.sweptSegments(old[i],old[i+1],old[j],old[j+1],predicted[i],predicted[i+1],predicted[j],predicted[j+1],2*r))expected.push(`self:${i}:${j}`);
    }
    const nodes=predicted.map(p=>({p})),frame=Contact.create({radius:r,rest_lengths:Array(count-1).fill(.1)}).begin(nodes,old,Array(count).fill(0),dt,{});frame.solve();
    assert.deepEqual(frame.rows.filter(row=>row.kind==='self').map(row=>row.key),expected);
  }
});

test('anisotropic surface friction opposes final slip and obeys the circular Coulomb bound',()=>{
  const K=[8,1,.6],trial=[2,2],cap=.5,result=Contact.frictionProjection(trial,K,cap),delta=sub(result,trial),slip=[K[0]*delta[0]+K[2]*delta[1],K[2]*delta[0]+K[1]*delta[1]];
  assert.ok(Math.abs(Math.hypot(...result)-cap)<1e-9);assert.ok(dot(result,slip)<0);
  assert.ok(Math.abs(result[0]*slip[1]-result[1]*slip[0])<1e-8,'kinetic friction is antiparallel to the solved surface slip');
});
test('elastic-conditioned strand friction retains paired contact force and angular balance',()=>{
  const old=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[0,-.1,.009],[0,.1,.009]],nodes=old.map((p,i)=>({p:add(p,[i<2?.1*dt:i>2?-.1*dt:0,0,i>2?-.001:0]),v:[0,0,0]})),material=Material.create({mass:.006},old),inv=Array.from(material.invMass);
  material.begin(dt);const frame=Contact.create({radius:r,self_friction:{static:.85,dynamic:.65},rest_lengths:material.restLengths}).begin(nodes,old,inv,dt,{floorZ:-10},null,material);
  for(let i=0;i<8;i++){material.solve(nodes,inv,dt);frame.solve();}const out=frame.finish();
  assert.ok(out.contacts.some(c=>c.kind==='self'&&c.frictionForce>0));
  const force=out.forces.reduce(add,[0,0,0]),torque=out.forces.reduce((sum,f,i)=>add(sum,[old[i][1]*f[2]-old[i][2]*f[1],old[i][2]*f[0]-old[i][0]*f[2],old[i][0]*f[1]-old[i][1]*f[0]]),[0,0,0]);
  assert.ok(C.norm(force)<1e-8);assert.ok(C.norm(torque)<1e-8);
  for(const c of out.contacts)assert.ok(c.frictionForce<=.85*c.force+1e-8);
});
test('a finite arm knocks a fine cord axially without local stretch from contact splitting',()=>{
  const G=Robot.gripper(Robot.model()),rope=Rope.rope({key:'arm',length:.6,mass:.06,resolution:97,iterations:8,points:[[-.3,0,.3],[.3,0,.3]]},{R:I,t:[0,0,0]}),W={hands:{},bodies:[],robotLinks:[],gripper:G,floorZ:-100,time:0};let strain=0,load=0;
  for(let step=0;step<100;step++){
    const x=-.34+Math.min(step,60)*.001,z=rope.nodes[0].p[2];W.robotLinks=[{id:'1fore',a:[x,-.03,z],b:[x,.03,z],r:.015}];
    rope.step(dt,W);W.time+=dt;strain=Math.max(strain,rope.diagnostics.maxStrain);load=Math.max(load,rope.contactReactions[1]?.load||0);
  }
  assert.ok(load>.1,'the actual finite arm capsule transfers a loaded impulse');assert.ok(rope.nodes[0].p[0]>-.25);
  assert.ok(strain<.02,`the physical EA response bounds axial contact strain at ${strain}`);assert.equal(rope.pins.size,0);
});
test('conditioned robot contact conserves the opposing wrench and publishes the live force once',()=>{
  const G=Robot.gripper(Robot.model()),rope=Rope.rope({key:'hand',length:.6,mass:.06,resolution:97,iterations:8,points:[[-.3,0,.3],[.3,0,.3]]},{R:I,t:[0,0,0]}),W=P.world({gripper:G,floor:-100});
  W.resetRobot({hands:[{side:1,pose:{R:I,t:[-.342,0,.345]},opening:1}],links:[]});W.contactState={time:dt,hands:{1:{force:[0,0,0],contacts:[],grip:null}}};rope.step(dt,W);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],body=W.hands[1].body,ropeMomentum=rope.nodes.reduce((sum,node,id)=>add(sum,scale(node.v,rope.masses[id])),[0,0,0]),momentum=add(ropeMomentum,scale(body.v,body.m)),angular=add(add(C.mulv(body.Iw,body.w),cross(body.t,scale(body.v,body.m))),rope.nodes.reduce((sum,node,id)=>add(sum,cross(node.p,scale(node.v,rope.masses[id]))),[0,0,0]));
  assert.ok(C.norm(sub(momentum,[0,0,-.06*9.81*dt]))<1e-10,'gravity is the only external linear impulse');
  assert.ok(C.norm(angular)<1e-7,'the common material witness preserves paired world angular impulse');
  assert.ok(rope.contactReactions[1].load>.1&&rope.contactReactions[1].inHandState);
  assert.ok(C.norm(sub(W.contactState.hands[1].force,rope.contactReactions[1].force))<1e-10,'the force bank enters current feedback exactly once');
});
test('free rubber-pad contact shares the validated material coefficients of its finite pinch',()=>{
  const table={R:I,t:[0,0,0]},defaults=Rope.rope({},table),strong=Rope.rope({grip:{muStatic:1.1,muDynamic:.85}},table),bounded=Rope.rope({grip:{muStatic:.4,muDynamic:.8}},table);
  assert.deepEqual(defaults.padFriction,{static:.75,dynamic:.55});assert.deepEqual(strong.padFriction,{static:1.1,dynamic:.85});assert.deepEqual(bounded.padFriction,{static:.4,dynamic:.4});
});

test('strong pressure retains the entering tabletop face even inside its lower half',()=>{
  const B=slab(),old=[[0,0,r]],{nodes,frame}=contactFrame(B,old,[[0,0,-.023]]);
  for(let i=0;i<8;i++)frame.solve();const out=frame.finish();
  assert.ok(nodes[0].p[2]>=r-1e-10,'the cord exits on its original top side');
  const support=out.contacts.filter(c=>c.b.kind==='table');assert.ok(support.length&&support.every(c=>c.normal[2]>.999));
  assert.ok(Math.abs(support.reduce((s,c)=>s+c.force,0)-.06*(r+.023)/(dt*dt))<1e-8,'support comes from accumulated normal multipliers');
});
test('new support contacts are discovered after a late final-iteration correction',()=>{
  const B=slab(),old=[[0,0,.05]],{nodes,frame}=contactFrame(B,old,old);
  for(let i=0;i<3;i++)frame.solve();nodes[0].p[2]=-.02;frame.solve();
  assert.ok(nodes[0].p[2]>=r-1e-10,'every contact iteration discovers new tabletop overlap');
  assert.ok(frame.finish().contacts.some(c=>c.force>0&&c.normal[2]>.999));
});
test('late-discovered stacked-strand contacts cannot push an earlier support through the table',()=>{
  const B=slab(),old=[[-.05,0,r],[.05,0,r],[.4,.4,.4],[0,-.05,.08],[0,.05,.08]],{nodes,frame}=contactFrame(B,old,old,{self_friction:{static:.85,dynamic:.65}});
  for(let i=0;i<4;i++)frame.solve();nodes[3].p[2]=nodes[4].p[2]=r+.001;
  frame.solve();const out=frame.finish();
  assert.ok(out.selfContacts>0,'the upper strand introduced a late self-contact row');
  assert.ok(nodes.slice(0,2).every(n=>n.p[2]>=r-1e-10),'table rows follow new strand rows regardless of insertion order');
});
test('97 samples resist diagonal pressure against a rotated finite tabletop without a world-Z clamp',()=>{
  const B=slab(C.rodrigues([.18,.4,.23])),count=97,old=Array.from({length:count},(_,i)=>world(B,[-.2+.4*i/(count-1),0,B.h[2]+r])),normal=C.mulv(B.R,[0,0,1]),along=C.mulv(B.R,[1,0,0]);
  const predicted=old.map(p=>add(p,add(scale(normal,-.028),scale(along,.003)))),{nodes,frame}=contactFrame(B,old,predicted,{rest_lengths:Array(count-1).fill(.4/(count-1))});
  for(let i=0;i<8;i++)frame.solve();const out=frame.finish();
  assert.ok(nodes.every(n=>local(B,n.p)[2]>=B.h[2]+r-1e-9));
  assert.ok(out.contacts.some(c=>dot(c.normal,normal)>.999&&c.force>0));
  assert.ok(nodes.some(n=>n.p[2]<r),'support follows the tilted surface rather than a global height');
  for(const c of out.contacts)assert.ok(c.frictionForce<=.8*c.force+1e-9);
});
test('a strand approaching the tabletop underside stays underneath it',()=>{
  const B=slab(),old=[[0,0,-.045]],{nodes,frame}=contactFrame(B,old,[[0,0,-.01]]);
  for(let i=0;i<8;i++)frame.solve();const out=frame.finish();
  assert.ok(nodes[0].p[2]<=-.03-r+1e-9);assert.ok(out.contacts.every(c=>c.normal[2]<-.999));
});
test('a strand slides off the finite table edge and falls below its former top',()=>{
  const B=slab(),solver=Contact.create({radius:r,table_friction:0}),node={p:[.28,0,r],v:[.8,0,0]};let left=false;
  for(let step=0;step<100;step++){
    const old=[node.p.slice()];node.v[2]-=9.81*dt;node.p=add(node.p,scale(node.v,dt));
    const frame=solver.begin([node],old,[1],dt,{tableBox:B,floorZ:-1});for(let i=0;i<8;i++)frame.solve();frame.finish();node.v=scale(sub(node.p,old[0]),1/dt);
    if(node.p[0]>B.h[0]+r)left=true;
  }
  assert.ok(left&&node.p[0]>.5);assert.ok(node.p[2]<-.2,'no infinite support plane remains after leaving the tabletop');
});
test('a fast open gripper cannot press a 97-node cord through its tabletop',()=>{
  const table={R:I,t:[0,0,0],size:[1,1],thick:.03},G=Robot.gripper(Robot.model()),rope=Rope.rope({key:'rope',length:.6,resolution:97,iterations:8,points:[[-.3,0,r],[.3,0,r]],table_friction:{static:.8,dynamic:.6},self_friction:{static:.85,dynamic:.65}},table),W=P.world({table,gripper:G,floor:-1});W.cables.push(rope);
  let load=0,minimum=Infinity;
  for(let step=0;step<100;step++){
    const z=step<10?.18:Math.max(.025,.18-(step-10)*.012),x=.012*Math.sin(step*.12);
    W.setRobot({hands:[{side:1,pose:{R:I,t:[x,-.052,z]},opening:1}]});W.step(dt);
    minimum=Math.min(minimum,...rope.nodes.map(n=>n.p[2]));load=Math.max(load,rope.contactReactions[1]?.load||0);
    for(let i=0;i<rope.nodes.length-1;i++)assert.ok(Contact.shapeContact({...W.tableBox,type:'box'},rope.nodes[i].p,rope.nodes[i+1].p,r).distance>=-2e-6,'the entire finite segment stays outside the actual tabletop after every fixed step');
  }
  assert.ok(load>.001,'the rendered finite finger actually contacted the cord');
  assert.ok(minimum>=r-1e-8,`forceful pressure left cord centre at ${minimum}`);assert.equal(rope.pins.size,0);
  assert.ok(rope.nodes.every(n=>n.p.every(Number.isFinite)&&n.v.every(Number.isFinite)));
});
