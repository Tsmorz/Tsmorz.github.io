'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{execFileSync}=require('node:child_process');
const C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js'),Rope=require('../../robo-task/rope-core.js');
const I=[1,0,0,0,1,0,0,0,1],dt=P.H,scale=(v,s)=>v.map(x=>x*s),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'})),profile=data.levels.find(l=>l.id==='knot').ropes[0];

test('a fine cord striking a real open pad transfers its current wrench once without losing momentum',()=>{
  const G=Robot.gripper(Robot.model()),W=P.world({gripper:G,floor:-100});
  W.setRobot({hands:[{side:1,pose:{R:I,t:[0,0,1.105]},opening:1}]});W.step(dt);
  const pose=W.handPose(1),hand=W.hands[1],body=hand.body,pad=G.padShape(1,hand.carrierGap,hand.padCompression[1]);
  const at=p=>C.add(pose.t,C.mulv(pose.R,p)),y=pad.c[1]-pad.h[1]-profile.radius-.00005;
  const rope=Rope.rope({...profile,at:[0,0,0],points:[at([-.45,y,G.pad.c[2]]),at([.45,y,G.pad.c[2]])]}, {R:I,t:[0,0,0]});
  for(const node of rope.nodes)node.v=C.mulv(pose.R,[.03,.05,0]);
  const momentum=()=>rope.nodes.reduce((sum,n,i)=>C.add(sum,scale(n.v,rope.masses[i])),scale(body.v,body.m));
  const angular=()=>rope.nodes.reduce((sum,n,i)=>C.add(sum,cross(n.p,scale(n.v,rope.masses[i]))),C.add(C.mulv(body.Iw,body.w),cross(body.t,scale(body.v,body.m))));
  const before=momentum(),beforeAngular=angular(),bodyMomentum=scale(body.v,body.m),live=W.contactState.hands[1].force.slice();
  const gravity=rope.nodes.reduce((sum,n,i)=>C.add(sum,cross(n.p,[0,0,-rope.masses[i]*9.81*dt])),[0,0,0]);
  // Isolate this physical contact substep from arm tracking and the rigid
  // world's own gravity: the rope still applies its actual distributed weight.
  rope.step(dt,W);
  const reaction=rope.contactReactions[1];assert.ok(reaction&&reaction.load>.001,'the pad collision must generate a nonzero impulse');
  const localForce=C.mulv(C.tr3(pose.R),reaction.force);assert.ok(localForce[0]>1e-6&&localForce[1]>.001,'the real pad transfers both sliding friction and normal pressure');
  assert.equal(rope.pins.size,0,'an open pad collision never becomes an adhesive pinch');
  assert.ok(C.norm(C.sub(momentum(),C.add(before,[0,0,-profile.mass*9.81*dt])))<1e-10,'the rope and physical hand exchange equal opposite linear impulses');
  assert.ok(C.norm(C.sub(angular(),C.add(beforeAngular,gravity)))<1e-7,'the opposite reaction uses the same material witness');
  assert.ok(C.norm(C.sub(scale(C.sub(scale(body.v,body.m),bodyMomentum),1/dt),reaction.force))<1e-8,'the diagnostic wrench equals the impulse committed to the real hand');
  assert.ok(C.norm(C.sub(C.sub(W.contactState.hands[1].force,live),reaction.force))<1e-8,'current controller feedback receives that wrench exactly once');
  assert.ok(rope.diagnostics.maxStrain<.002,'a gentle pad collision must not leave a large local axial distortion');
});
