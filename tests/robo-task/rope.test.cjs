'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Rope=require('../../robo-task/rope-core.js'),C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js'),Task=require('../../robo-task/task-core.js');
const I=[1,0,0,0,1,0,0,0,1],table={R:I,t:[0,0,0],size:[.5,.9],thick:.03},G=Robot.gripper(Robot.model());
const distance=(a,b)=>C.norm(C.sub(a,b));
function fixture(){const rope=Rope.rope({key:'rope'},table),W=P.world({table,gripper:G});W.cables.push(rope);return {rope,W};}
function advance(W,n=60){for(let i=0;i<n;i++)W.step(1/60);}

test('an open moving gripper pushes an unpinned strand and receives its contact reaction',()=>{
  const {rope,W}=fixture(),control=fixture();advance(W,20);advance(control.W,20);
  const point=rope.nodes[24].p.slice(),wrist=[point[0]-.08,point[1]-.052,.125];
  const Feedback=require('../../robo-task/feedback-core.js');let reaction=0,impact=0;
  for(let i=0;i<80;i++){
    wrist[0]+=.0016;
    W.setRobot({hands:[{side:1,pose:{R:I,t:wrist.slice()},opening:1}]});W.step(1/60);control.W.step(1/60);
    reaction=Math.max(reaction,C.norm(W.contactState?.hands[1]?.force||[0,0,0]));
    const feedback=Feedback.sample(W,1,G,i*1000/60);impact=Math.max(impact,feedback.impact);assert.equal(feedback.touching,false,'a bump is not an adhesive pinch wall');
  }
  const displacement=Math.max(...rope.nodes.map((n,i)=>distance(n.p,control.rope.nodes[i].p)));
  assert.ok(displacement>.005,'the open finger must move the strand it sweeps across');
  assert.ok(reaction>.001,'the physical gripper receives the opposite collision impulse');
  assert.ok(impact>0,'a transient strand knock reaches the Drake feedback path');
  assert.equal(rope.pins.size,0,'an open gripper must never create a rope grasp');
  W.setRobot({hands:[]});advance(W,12);
  assert.deepEqual(rope.contactReactions,{});assert.ok(rope.contactTouches.every(t=>![t.a,t.b].some(x=>x.kind==='hand')),'only environmental support contacts remain');assert.deepEqual(rope.contactEvents,[]);
  assert.ok(rope.nodes.every(n=>n.p.every(Number.isFinite)&&n.v.every(Number.isFinite)));
});

test('open jaws leave a real gap while finite pads and palms collide with whole rope segments',()=>{
  const {W}=fixture(),wrist=[0,0,.2];W.setRobot({hands:[{side:1,pose:{R:I,t:wrist},opening:1}]});W.step(P.H);
  const shapes=Rope.handColliders(W),pose=W.handPose(1),point=C.add(pose.t,C.mulv(pose.R,[0,0,G.finger.c[2]])),a=C.add(point,[-.004,0,0]),b=C.add(point,[.004,0,0]);
  assert.ok(shapes.every(s=>Rope.primitiveContact(s,a,b,.005).distance>0),'an open jaw gap has no invisible solid or adhesive bridge');
  const pad=shapes.find(s=>s.jaw===1),left=C.add(pad.t,[-.04,0,0]),right=C.add(pad.t,[.04,0,0]);
  assert.ok(Rope.primitiveContact(pad,left,right,.005).distance<0,'a segment contacts a thin pad even when both endpoint nodes are outside');
  const palm=shapes.find(s=>s.key==='1:palm');assert.ok(Rope.primitiveContact(palm,C.add(palm.t,[-.05,0,0]),C.add(palm.t,[.05,0,0]),.005).distance<0);
});

test('the horizontal ready-pose palm also nudges rope resting on the table',()=>{
  const {rope,W}=fixture(),control=fixture();advance(W,20);advance(control.W,20);
  const point=rope.nodes[24].p.slice(),R=Robot.fk(Robot.model(),1,Robot.HOME).R,wrist=[point[0]-.045,point[1]-.08,.0375];
  let reaction=0;
  for(let i=0;i<80;i++){
    wrist[1]+=.0016;W.setRobot({hands:[{side:1,pose:{R,t:wrist.slice()},opening:1}]});W.step(1/60);control.W.step(1/60);
    reaction=Math.max(reaction,C.norm(W.contactState.hands[1].force));
    assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-7),'a palm cannot push the strand through its table support');
  }
  assert.ok(Math.max(...rope.nodes.map((n,i)=>distance(n.p,control.rope.nodes[i].p)))>.005,'the rendered ready-pose palm displaces a strand');
  assert.ok(reaction>.001);assert.equal(rope.pins.size,0);
});

test('swept finger contact detects a complete crossing between endpoint configurations',()=>{
  const before={type:'box',t:[-.04,0,0],R:I,h:[.002,.02,.02]},after={...before,t:[.04,0,0]},a=[0,-.015,0],b=[0,.015,0];
  assert.ok(Rope.primitiveContact(before,a,b,.005).distance>0);assert.ok(Rope.primitiveContact(after,a,b,.005).distance>0);
  const hit=Rope.sweepPrimitive(before,after,a,b,a,b,.005);
  assert.ok(hit&&hit.time>0&&hit.time<1,'sweeping cannot silently teleport a finger through a strand');
  assert.ok(hit.q.n[0]>.99,'the entering side is retained for the final contact projection');
});

test('free rope settles on the work surface without stretch drift or a self-awarded knot',()=>{
  const {rope,W}=fixture();advance(W);
  assert.ok(rope.nodes.every(n=>n.p.every(Number.isFinite)&&n.p[2]>=rope.radius-1e-7));
  const length=rope.nodes.slice(1).reduce((s,n,i)=>s+distance(n.p,rope.nodes[i].p),0);
  assert.ok(Math.abs(length-.9)<.02);
  assert.ok(rope.nodes.every(n=>Math.abs(n.p[0])<.25&&Math.abs(n.p[1])<.45));
  assert.equal(rope.pins.size,0);assert.equal(rope.knot.complete,false);assert.equal(rope.knot.stage,'loop');
});

test('actual gripper pinches, lifts and releases a free rope with a per-hand load',()=>{
  const {rope,W}=fixture();advance(W,20);
  const wrist=C.add(rope.nodes[0].p,[0,0,.105]);
  const frame=(opening)=>{W.setRobot({hands:[{side:1,pose:{R:I,t:wrist},opening}]});W.step(1/60);};
  for(let i=0;i<30;i++)frame(i<5?1:0);
  assert.equal(rope.pins.has('1'),true);
  assert.ok(Math.abs(W.hands[1].gap-2*rope.radius)<1e-9,'loaded faces stop at the physical strand diameter');
  assert.ok(W.hands[1].carrierGap<W.hands[1].gap&&W.hands[1].F>0,'carrier spring and rubber carry the strand squeeze');
  assert.ok(W.hands[1].jawEquilibriumResidual<1e-6,'rope contact uses the shared jaw equilibrium');
  const feedback=require('../../robo-task/feedback-core.js').sample(W,1,G,1000);
  assert.ok(feedback.opening>0&&feedback.touching,'HC/1 feedback sees the actual nonzero loaded gap');
  for(let i=0;i<120;i++){wrist[2]+=.0006;frame(0);}
  assert.ok(rope.nodes[0].p[2]>.04);assert.ok(rope.reactions[1].load>.01);assert.ok(rope.touched.has(1));
  assert.equal(rope.reactions[-1],undefined);
  frame(1);assert.equal(rope.pins.size,0);
  rope.reset();assert.equal(rope.touched.size,0);assert.equal(rope.knot.complete,false);assert.equal(rope.nodes[0].v[2],0);
});

test('segment contact prevents a strand sweeping through another between frames',()=>{
  const old=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[0,-.1,.03],[0,.1,.03]];
  const nodes=old.map(p=>({p:p.slice()}));nodes[3].p[2]=nodes[4].p[2]=-.03;
  assert.ok(Rope.crossing(old[0],old[1],old[3],old[4],nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p));
  const contacts=Rope.selfContact(nodes,old,Array(5).fill(1),.005);
  const q=Rope.closest(nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p);
  assert.ok(contacts>0);assert.ok(q.distance>=.00999);
  assert.ok(q.p[2]<q.q[2],'the old over/under ordering survives the swept crossing');
});

test('parallel nearby strands separate without creating a false intersection',()=>{
  const nodes=[[-.1,0,0],[.1,0,0],[.3,.3,.3],[-.1,.003,0],[.1,.003,0]].map(p=>({p})),old=nodes.map(n=>n.p.slice());
  Rope.selfContact(nodes,old,Array(5).fill(1),.005);
  const q=Rope.closest(nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p);
  assert.ok(q.distance>=.00999);assert.equal(Rope.crossing(old[0],old[1],old[3],old[4],nodes[0].p,nodes[1].p,nodes[3].p,nodes[4].p),null);
});

function loopFixture(){
  const {rope}=fixture();
  const ps=Array.from({length:49},(_,i)=>i<6?[.06*i/6,0,-.04]:i<=34?[.06*Math.cos((i-6)*2*Math.PI/28),.06*Math.sin((i-6)*2*Math.PI/28),.03]:[.06+(i-34)*.014,0,.03]);
  rope.nodes=ps.map(p=>({p:p.slice(),v:[0,0,0]}));return rope;
}
function observe(rope,n=30){for(let i=0;i<n;i++)Rope.observeKnot(rope,rope.nodes.map(n=>n.p.slice()),1/240);}

test('a static loop or crossed strands cannot count as a tied knot',()=>{
  const rope=loopFixture();rope.touched.add(1);rope.touched.add(-1);observe(rope);
  assert.equal(rope.knot.stage,'thread');assert.equal(rope.knot.complete,false);assert.equal(rope.knot.thread,null);
  rope.reactions={1:{load:1},'-1':{load:1}};observe(rope,240);
  assert.equal(rope.knot.cinched,false);assert.equal(rope.knot.complete,false);
});

test('threading is an observed endpoint crossing inside the loop, then requires tightening',()=>{
  const rope=loopFixture();rope.touched.add(1);rope.touched.add(-1);observe(rope);
  const old=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,.08];Rope.observeKnot(rope,old,1/240);
  assert.equal(rope.knot.stage,'cinch');assert.equal(rope.knot.complete,false);
  const previous=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,-.04];Rope.observeKnot(rope,previous,1/240);
  assert.equal(rope.knot.thread,null,'withdrawing the threaded end cancels the thread');
  assert.equal(rope.knot.complete,false);
});

test('the staged objective requires a threaded loop to shrink under both hands before release',()=>{
  const rope=loopFixture();rope.touched.add(1);rope.touched.add(-1);observe(rope);
  const old=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,.08];Rope.observeKnot(rope,old,1/240);
  assert.equal(rope.knot.stage,'cinch');
  const {i,j}=rope.knot.loop;for(let k=i;k<=j;k++){rope.nodes[k].p[0]*=.6;rope.nodes[k].p[1]*=.6;}
  rope.pins.set('1',{i:0});rope.pins.set('-1',{i:48});
  rope.reactions={1:{load:.2},'-1':{load:.2}};observe(rope,80);
  assert.equal(rope.knot.stage,'release');assert.equal(rope.knot.complete,false);
  rope.pins.clear();observe(rope,1);assert.equal(rope.knot.complete,true);
});

test('an endpoint crossing outside the loop is rejected',()=>{
  const rope=loopFixture();rope.touched.add(1);rope.touched.add(-1);observe(rope);
  const old=rope.nodes.map(n=>n.p.slice());old[0]=[.2,0,-.04];rope.nodes[0].p=[.2,0,.08];Rope.observeKnot(rope,old,1/240);
  assert.equal(rope.knot.thread,null);assert.equal(rope.knot.complete,false);
});

test('knot task registers the physical rope and restart clears all objective evidence',()=>{
  const level={id:'knot',par:120,objects:[],ropes:[{key:'rope'}],goals:[{type:'knot',object:'rope'}]},g=Task.create(level,table,G),rope=g.byKey.get('rope');
  assert.equal(g.world.cables[0],rope);Task.update(g,1,true);assert.equal(g.steps[0],false);assert.equal(Task.guidance(g).state,'knot_loop');
  rope.knot.complete=true;Task.update(g,1,true);assert.equal(g.complete,true);
  g.reset();assert.equal(g.complete,false);assert.equal(rope.knot.complete,false);assert.equal(rope.pins.size,0);
});


test('lost loop and withdrawn thread revoke any prior tightening evidence',()=>{
  const rope=loopFixture();rope.touched.add(1);rope.touched.add(-1);observe(rope);
  let old=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,.08];Rope.observeKnot(rope,old,1/240);
  rope.knot.cinched=true;
  old=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,-.04];Rope.observeKnot(rope,old,1/240);
  assert.equal(rope.knot.cinched,false);assert.equal(rope.knot.complete,false);
  old=rope.nodes.map(n=>n.p.slice());rope.nodes[0].p=[0,0,.08];Rope.observeKnot(rope,old,1/240);rope.knot.cinched=true;
  rope.nodes[rope.knot.loop.j].p[0]+=.05;observe(rope,1);
  assert.equal(rope.knot.loop,null);assert.equal(rope.knot.cinched,false);assert.equal(rope.knot.complete,false);
});

test('published knot data replaces folding and has renderable rope and live guidance',()=>{
  const {execFileSync}=require('node:child_process'),path=require('node:path'),GL=require('../../robo-task/robot-gl.js');
  const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'}));
  assert.deepEqual(data.levels.map(l=>l.id),['bowl','sort','tray','knot','squeeze']);
  const level=data.levels.find(l=>l.id==='knot'),g=Task.create(level,table,G),rope=g.byKey.get('rope');
  const model=Robot.model(),ready=Robot.fk(model,1,data.ready.joints),demoTable={...table,t:[ready.wrist[0]-.03+.25,0,ready.wrist[2]-G.halfWidth(G.gapMax)-.045]},demo=Task.create(level,demoTable,G);
  for(const [side,index]of [[-1,0],[1,demo.world.cables[0].nodes.length-1]]){
    const wrist=C.add(demo.world.cables[0].nodes[index].p,[0,0,.105]);
    assert.ok(distance(Robot.inReach(model,side,wrist),wrist)<1e-8,'the matching arm can reach its published rope-end approach position');
  }

  g.world.initialize({hands:[]});advance(g.world,30);Task.update(g,1/60,false);
  assert.equal(g.complete,false);assert.equal(g.steps[0],false);assert.equal(g.world.cloths.length,0);
  const guide=Task.guidance(g);assert.ok(level.guide.stages[guide.state].title);
  const mesh=GL.cableMesh(rope);assert.ok(mesh.pos.every(Number.isFinite));assert.ok(mesh.nrm.every(Number.isFinite));assert.ok(mesh.idx.every(i=>i*3<mesh.pos.length));
  assert.ok(rope.reactions&&Object.keys(rope.reactions).length===0);
});


test('rope display stays on the finite-radius collision centreline at tight bends',()=>{
  const GL=require('../../robo-task/robot-gl.js'),nodes=[[0,0,.005],[.02,0,.005],[.02,.02,.005],[.04,.02,.025]].map(p=>({p}));
  const rope={kind:'rope',nodes,radius:.005,bend:1,boot:false},before=JSON.stringify(rope),mesh=GL.cableMesh(rope),rings=mesh.pos.length/36;
  for(let i=0;i<rings;i++){
    const center=[0,0,0];for(let j=0;j<12;j++)for(let axis=0;axis<3;axis++)center[axis]+=mesh.pos[i*36+j*3+axis]/12;
    const distance=Math.min(...nodes.slice(1).map((n,k)=>Rope.closest(center,center,nodes[k].p,n.p).distance));
    assert.ok(distance<1e-8,'render smoothing cannot cut across the physical contact path');
    for(let j=0;j<12;j++)assert.ok(Math.abs(C.norm(C.sub(Array.from(mesh.pos.slice(i*36+j*3,i*36+j*3+3)),center))-.005)<1e-8);
  }
  assert.equal(JSON.stringify(rope),before,'rendering does not move the physical rope');
});
