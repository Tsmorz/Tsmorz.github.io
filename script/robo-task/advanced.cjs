// Real gripper manipulation, deformable loads and the exact finite TacHammer wire protocol.
module.exports=async function({check}){
  const path=require('path'),root=path.resolve(__dirname,'../..'),{execFileSync}=require('child_process');
  const C=require(root+'/robo-task/geometry-core'),R=require(root+'/robo-task/robot-core'),P=require(root+'/robo-task/physics-core'),T=require(root+'/robo-task/task-core'),Cable=require(root+'/robo-task/cable-core'),GL=require(root+'/robo-task/robot-gl');
  const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',root+'/_data/robo_tasks.yml'])),I=[1,0,0,0,1,0,0,0,1],G=R.gripper(R.model()),table={R:I,t:[0,0,0],size:[.5,.9],thick:.03};
  const g=T.create(require('./connector-fixture.json'),table,G),W=g.world,plug=g.byKey.get('plug'),wire=W.cables[0];
  const socket=g.byKey.get('port'),portAt=W.poseOf(socket).t;
  let orient=I,wrist=C.add(W.poseOf(plug).t,[-.012,0,.0925]),opening=1;
  const frame=()=>{W.setRobot({hands:[{side:1,pose:{R:orient,t:wrist},opening}]});W.step(1/60);T.update(g,1/60,true);};
  const run=n=>{for(let i=0;i<n;i++)frame();};
  const move=(to,n=120)=>{const from=wrist.slice();for(let i=1;i<=n;i++){wrist=from.map((v,k)=>v+(to[k]-v)*i/n);frame();}};
  run(30);check(!g.complete&&!g.steps[0]&&wire.nodes.every(n=>n.p.every(Number.isFinite)),'USB task starts finite without awarding itself');
  opening=0;run(60);check(W.hands[1].grip?.body===plug,'real pads pinch the plug housing on its cradle');
  move([wrist[0],wrist[1],wrist[2]+.16]);
  const stretch=Math.max(...wire.edges.filter(e=>e.compliance<1e-6).map(e=>C.norm(C.sub(wire.nodes[e.a].p,wire.nodes[e.b].p))/e.rest));
  check(W.poseOf(plug).t[2]>.20&&wire.tension>.02&&stretch<1.1,'lifting the gripped plug deforms its cable, transmits a load and keeps stretch bounded');
  const patch=wire.nodes[16].p.slice();let second=C.add(patch,[0,0,.105]);
  for(let i=0;i<30;i++){W.setRobot({hands:[{side:1,pose:{R:orient,t:wrist},opening},{side:-1,pose:{R:I,t:second},opening:i<10?1:0}]});W.step(1/60);}
  check(wire.pins.has('-1'),'the second physical gripper can pinch a patch of the flexible cable');
  for(let i=0;i<30;i++){second=C.add(second,[0,0,.001]);W.setRobot({hands:[{side:1,pose:{R:orient,t:wrist},opening},{side:-1,pose:{R:I,t:second},opening:0}]});W.step(1/60);}
  check(wire.reactions[-1]?.load>0&&wire.touched.has(-1),'supporting cable slack transmits a reaction to its own hand');run(20);
  const mesh=GL.cableMesh(wire);check(mesh.pos.every(Number.isFinite)&&mesh.nrm.every(Number.isFinite)&&mesh.idx.every(i=>i*3<mesh.pos.length),'the rendered tube follows the physical cable nodes');
  const offset=C.sub(wrist,W.poseOf(plug).t);move(C.add(C.add(portAt,[-.038,0,0]),offset));
  // A user-like feedback controller adjusts only the wrist target and angle. No prop pose, grip or goal is set.
  const track=(to,n)=>{for(let i=0;i<n;i++){
    const pp=W.poseOf(plug),err=C.sub(to,pp.t),angle=P.rotvec(C.tr3(pp.R)),delta=C.rodrigues(angle.map(v=>v*.15));
    wrist=C.add(C.add(pp.t,C.mulv(delta,C.sub(wrist,pp.t))),err.map(v=>Math.max(-.0002,Math.min(.0002,v*.15))));orient=C.mul3(delta,orient);frame();
  }};
  track(C.add(portAt,[-.031,0,0]),180);check(plug.insertion.aligned&&!plug.insertion.seated&&T.guidance(g).state==='usb_insert','physical axis alignment prompts slow insertion');
  track(C.add(portAt,[-.020,0,0]),650);
  check(plug.insertion.seated&&!g.complete&&T.guidance(g).state==='usb_release','the physical detent seats but a held connector cannot finish');
  const contacts=Cable.sleeveContacts(W,plug,g.byKey.get('port'));
  check(contacts.length>0&&contacts.every(c=>Number.isFinite(c.dist)),'continuous sleeve contacts cover the thin metal shell between surface samples');
  opening=1;run(150);
  check(g.complete&&g.steps[0]&&plug.insertion.seated&&!W.hands[1].grip&&W.capped===0,'a genuinely grasped, inserted and released USB-C plug stays seated and settles');
  const seatedPose=W.poseOf(plug),port=g.byKey.get('port'),saved={R:plug.R,q:plug.q,t:plug.t};
  // Geometry/objective boundary checks are separate from the manipulation playthrough above.
  for(const rotation of [R.Rz(Math.PI/2),R.Rx(Math.PI/2)]){
    plug.R=rotation;plug.q=P.qOf(rotation);plug.t=C.sub(seatedPose.t,C.mulv(rotation,plug.off));
    check(!Cable.insertion(W,plug,port).seated,'a quarter-turn or sideways plug cannot count as seated');
  }
  Object.assign(plug,saved);g.reset();
  check(!g.complete&&wire.pins.size===0&&wire.nodes.every(n=>n.v.every(v=>v===0))&&!plug.externalImpulse,'restart clears the cable, results and pending reaction impulses');
};
