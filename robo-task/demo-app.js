// robo-task: one physics scene, explicit hardware connections, and no camera detector.
(() => {
  'use strict';
  const $ = id => document.getElementById(id), C = RoboMath, R = RobotCore, P = PhysicsCore;
  const text = JSON.parse($('demoData').textContent), catalog = JSON.parse($('taskData').textContent);
  const I = [1,0,0,0,1,0,0,0,1], m = R.model({}), G = R.gripper(m), chest = {R:I,t:[0,0,0]};
  const ready = catalog.ready.joints.map(x => x * Math.PI / 180), canvas = $('interaction'), ctx = canvas.getContext('2d');
  const names = {1:'left','-1':'right'}, sides = {left:1,right:-1};
  const view = {yaw:1.15,pitch:.65,dist:1.7,target:[.32,0,-.12]}, keys = new Set(), hands = new Map();
  const eyeLook={yaw:0,pitch:0};
  let game, gl, last = performance.now(), paintAt = 0, selected = 1, eyeView = false, paused = false, moved = false, pointer = null;
  let cameraSignature = '', cameraState = null, fatal = false, hasFocus = document.hasFocus();
  const modalOpen=()=>!!document.querySelector('dialog[open]');
  const notice = message => {$('status').textContent = message;};
  let savedSound=true;
  try{savedSound=JSON.parse(localStorage.getItem('robo-task:sound')??'true')!==false;}catch(_){/* Use the default when browser storage is unavailable. */}
  const audio=RoboSound.create({enabled:savedSound,pan(point){
    const {o,r}=orbit(),p=o.project(point);return p?Math.max(-.8,Math.min(.8,(p[0]/r.width*2-1)*.8)):0;
  }});
  function paintSound(){
    $('soundButton').setAttribute('aria-pressed',String(audio.enabled));
    $('soundButton').disabled=!audio.available;
    $('soundButton').title=audio.error|| (audio.available?text.sound_title:text.sound_unavailable);
  }
  function toggleSound(){
    audio.setEnabled(!audio.enabled);audio.resume();paintSound();
    try{localStorage.setItem('robo-task:sound',JSON.stringify(audio.enabled));}catch(_){/* Sound also works without persistent browser storage. */}
  }
  for(const event of ['pointerdown','keydown'])document.addEventListener(event,()=>audio.resume(),{capture:true});
  function choose(side) {
    selected = side;
    $('leftHand').setAttribute('aria-pressed',String(side===1)); $('rightHand').setAttribute('aria-pressed',String(side===-1));
    $('opening').value = Math.round((hands.get(side)?.open ?? 1)*100);
  }
  function hardwareStatus(hand, state) {
    const live = state.state==='live', label = state.error || (live ? (state.fresh ? state.name+(state.wired?' · '+text.usb:'') : text.stale) : state.state==='connecting' ? text.connecting : text.no_device);
    $(hand+'State').textContent = label; $(hand+'State').classList.toggle('live',live&&state.fresh&&!state.error);
    $(hand+'Connection').textContent = label; $(hand+'Connection').classList.toggle('error',!!state.error);
    $(hand+'Connect').disabled = $(hand+'Usb').disabled = state.state==='connecting'; $(hand+'Disconnect').disabled = !live;
    let feedback=text.feedback_off;
    if(live&&state.fresh&&state.feedback==='contact'&&$('haptics').checked){
      feedback=state.haptics?.state===4?text.feedback_busy:!state.travelSet?text.feedback_travel:
        state.triggerReady&&state.drakeReady?text.feedback:state.triggerReady?text.feedback_servo:state.drakeReady?text.feedback_drake:text.feedback_waiting;
    }
    $(hand+'Feedback').textContent=feedback;
  }
  // Loaded only where a browser has USB; the module is nrf-controller's (see AGENTS.md).
  const usbModule = () => import('./usb-controller.js?v=f81d5765');
  const usb = navigator.usb ? {permitted:async()=>(await navigator.usb.getDevices()).length?(await usbModule()).permittedControllers():[],
    request:async()=>(await usbModule()).requestController()} : null;
  const devices = RoboDevices.create({usb,onStatus:hardwareStatus,onInput(hand,input) {
    const h = hands.get(sides[hand]);
    if (h && input.opening!==null && !paused && !document.hidden && !pointer && !modalOpen()) {
      h.open=input.opening; if(h.side===selected)$('opening').value=Math.round(h.open*100);
    }
  }});
  function showCamera(state) {
    cameraState = state;
    const current = Object.values(state.hands).some(h=>h.active), centered = Object.values(state.hands).some(h=>h.centered);
    const label = state.error || (!state.connected ? text.camera_off : current ? text.camera_live : centered ? text.camera_stale : text.camera_center);
    $('cameraStatus').textContent=label; $('cameraStatus').classList.toggle('error',!!state.error);
    $('cameraSummary').textContent=label; $('cameraSummary').classList.toggle('live',current);
    $('cameraDisconnect').disabled=!state.connected; $('recenter').disabled=!state.connected||!state.objects.some(o=>o.fresh);
    const signature=JSON.stringify([state.objects.map(o=>[o.id,o.label]),Object.values(state.hands).map(h=>h.id)]);
    if(signature!==cameraSignature){
      cameraSignature=signature;
      for(const hand of ['left','right']){
        const select=$(hand+'Object'), mapped=state.hands[hand].id;
        select.replaceChildren(new Option(text.camera_none,''));
        for(const object of state.objects)select.add(new Option(object.label,object.id));
        if(mapped&&!state.objects.some(o=>o.id===mapped))select.add(new Option(mapped,mapped));
        select.value=mapped;
      }
    }
  }
  const ir = RoboIR.create({onChange:showCamera});
  function robotState() {
    const links=[],arms=[];
    for(const h of hands.values()){
      const k=R.fk(m,h.side,h.q);
      links.push({id:h.side+'u',a:k.shoulder,b:k.elbow,r:.04},{id:h.side+'f',a:k.elbow,b:k.wrist,r:.032});
      arms.push({side:h.side,pose:{R:k.R,t:k.wrist},opening:h.open});
    }
    return {links,hands:arms};
  }
  function cancelPointer() {
    const id=pointer?.id;pointer=null;
    if(id!=null&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  function restart() {
    devices.stop();audio.reset();keys.clear();cancelPointer();hands.clear();moved=false;
    for(const side of [1,-1]){
      const k=R.fk(m,side,ready);
      hands.set(side,{side,q:ready.slice(),slew:{q:ready.slice(),v:Array(7).fill(0)},target:{R:k.R.slice(),t:k.wrist.slice()},open:1,previous:null,source:'mouse',base:null});
    }
    // Same physical table and standing height as the robot's ready pose.
    const k=R.fk(m,1,ready), clearance=G.halfWidth(G.gapMax)+.045;
    const table={R:I,t:[k.wrist[0]-.03+.25,0,k.wrist[2]-clearance],size:[.5,.9],thick:.03};
    const level=catalog.levels.find(l=>l.id===$('taskSelect').value)||catalog.levels[0];
    game=TaskCore.create(level,table,G);game.world.initialize(robotState());
    // Rebase fresh IR hands onto this ready pose; old world targets never survive a task reset.
    ir.recenter(); rebaseIR(); choose(selected);last=performance.now();
    $('taskTitle').textContent=level.name; $('taskBrief').textContent=level.brief;
    $('plan').replaceChildren(...(level.guide?.plan||[]).map(line=>{const el=document.createElement('li');el.textContent=line;return el;}));
    $('goals').replaceChildren(...level.goals.map(goal=>{const el=document.createElement('li');el.textContent=goal.label;return el;}));
    notice(paused?text.paused:text.ready);paintTask();
  }
  function rebaseIR() {
    for(const h of hands.values())h.base={R:h.target.R.slice(),t:h.target.t.slice()};
  }
  function applyIR(now) {
    const state=ir.snapshot(now);showCamera(state);
    let active=false;
    for(const [hand,sample] of Object.entries(state.hands)){
      const h=hands.get(sides[hand]);
      if(!sample.active||!h.base||h.source==='mouse-takeover')continue;
      const scale=+$('sensitivity').value;
      h.target={t:C.add(h.base.t,sample.t.map(v=>v*scale)),R:C.mul3(sample.R,h.base.R)};h.source='ir';active=true;
      if(C.norm(sample.t)>.002)moved=true;
    }
    $('inputMode').textContent=active?text.input_ir:text.input_mouse;
  }
  function solveHands(dt) {
    for(const h of hands.values()){
      const solution=R.handIK(m,h.side,h.target,h.previous||{q:h.q},{prefer:false});
      h.previous={q:solution.q,elbow:solution.elbow,psi:solution.psi,wristInput:solution.wristInput,positionPending:solution.positionPending,positionGoal:solution.positionGoal};
      h.slew=R.slew(h.slew,solution.q,dt);h.q=h.slew.q.slice();
    }
  }
  function renderArms() {
    return [...hands.values()].map(h=>{
      const ph=game.world.handPose(h.side),state=game.world.hands[h.side];
      let q=h.q;
      if(ph){const k=R.fk(m,h.side,q);q=R.handIK(m,h.side,ph,{q,elbow:k.elbow},{prefer:false,swing:.5*Math.PI/180}).q;}
      return {side:h.side,q,open:h.open,jaw:state?.gap??G.gapMax,jawState:state?{carrierGap:state.carrierGap??state.gap,padCompression:state.padCompression}:null,hot:pointer?.side===h.side?2:0,live:true};
    });
  }
  function props() {
    const W=game.world,T=W.table,compounds=Object.fromEntries(W.bodies.filter(b=>b.pieces).map(b=>[b.key,b.drawn||b.pieces]));
    const bodies=W.bodies.map(b=>({...W.poseOf(b),key:b.key,kind:b.kind,color:b.color,scale:b.soft?.scale}));
    // Goal outlines belong to the same table frame as the physical objectives.
    for(const [i,goal] of game.level.goals.entries())if(goal.at&&(goal.type==='place'||goal.type==='stack'&&!goal.target)){
      const key='goal'+i,x=goal.tolerance?.[0]||.03,y=goal.tolerance?.[1]||.03;
      bodies.push({key,kind:'outline',R:T.R,t:C.add(T.t,C.mulv(T.R,[goal.at[0],goal.at[1],.001])),color:game.byKey.get(goal.object)?.color});
      compounds[key]=[-1,1].flatMap(s=>[{type:'box',p:[s*x,0,0],h:[.001,y,.0005]},{type:'box',p:[0,s*y,0],h:[x,.001,.0005]}]);
    }
    return {dims:{table:{size:T.size,thick:.03,legs:.72},ball:{r:P.BALL.r},cup:P.CUP,compounds},table:T,bodies,shadows:[],cloths:W.cloths,cables:W.cables};
  }
  function orbit() {
    const r=canvas.getBoundingClientRect();
    const o=eyeView?RoboView.eyes(TaskCore.headCamera(chest,m,-40,r.width,r.height),eyeLook.yaw,eyeLook.pitch,r.width,r.height,[chest.R[2],chest.R[5],chest.R[8]]):C.orbit({...view,fov:45,w:r.width,h:r.height});
    o.fov=o.fov||45;return {o,r};
  }
  function point(side) {
    const p=game.world.handPose(side)||hands.get(side).target;
    return C.add(p.t,C.mulv(p.R,[0,0,G.finger.c[2]]));
  }
  function hit(e) {
    const {o,r}=orbit(),x=e.clientX-r.left,y=e.clientY-r.top;let best=null;
    for(const h of hands.values()){
      const p=point(h.side),s=o.project(p);if(!s)continue;
      const distance=Math.hypot(s[0]-x,s[1]-y);
      if(distance<36&&(!best||distance<best.distance))best={side:h.side,p,distance};
    }return best;
  }
  function ray(o,r,e,p,n) {
    const f=r.height/2/Math.tan(o.fov*Math.PI/360),x=e.clientX-r.left-r.width/2,y=r.height/2-(e.clientY-r.top);
    const d=C.add(o.fwd,C.add(o.right.map(v=>v*x/f),o.up.map(v=>v*y/f))),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),den=dot(d,n);
    if(Math.abs(den)<1e-6)return null;const t=dot(C.sub(p,o.eye),n)/den;return t>0?C.add(o.eye,d.map(v=>v*t)):null;
  }
  function mouseTake(side) {
    const h=hands.get(side),p=game.world.handPose(side)||h.target;
    if(h.source!=='mouse-takeover')h.target={R:p.R.slice(),t:p.t.slice()};
    h.source='mouse-takeover';moved=true;choose(side);return h;
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||paused)return;canvas.focus();const pick=hit(e),{o,r}=orbit();
    if(pick){const h=mouseTake(pick.side),axes=[[1,0,0],[0,1,0],[0,0,1]];
      axes.sort((a,b)=>Math.abs(b.reduce((s,v,i)=>s+v*o.fwd[i],0))-Math.abs(a.reduce((s,v,i)=>s+v*o.fwd[i],0)));
      const at=ray(o,r,e,pick.p,axes[0]);if(!at)return;
      pointer={id:e.pointerId,side:h.side,n:axes[0],at};
    }else pointer={id:e.pointerId,x:e.clientX,y:e.clientY};
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove',e=>{
    if(!pointer||pointer.id!==e.pointerId)return;
    if(pointer.side){const h=hands.get(pointer.side),{o,r}=orbit(),p=C.add(h.target.t,C.mulv(h.target.R,[0,0,G.finger.c[2]])),at=ray(o,r,e,p,pointer.n);if(!at)return;
      let want=C.add(p,C.sub(at,pointer.at).map(v=>v*+$('sensitivity').value));pointer.at=at;
      const physical=game.world.handPose(h.side),rec=game.world.record;
      if(physical&&rec)want=C.add(want,P.holdBack(rec.hands[h.side],point(h.side),want,undefined,pointer.n));
      const wrist=C.sub(want,C.mulv(h.target.R,[0,0,G.finger.c[2]]));h.target.t=R.inReach(m,h.side,wrist,pointer.n);
    }else{
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
      if(eyeView){eyeLook.yaw-=dx*.006;eyeLook.pitch=Math.min(125*Math.PI/180,Math.max(-45*Math.PI/180,eyeLook.pitch-dy*.006));}
      else{view.yaw-=dx*.006;view.pitch=Math.min(1.4,Math.max(-.1,view.pitch+dy*.006));}
      pointer.x=e.clientX;pointer.y=e.clientY;
    }
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,cancelPointer);
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();const p=hit(e);
    if(p){const h=mouseTake(p.side);h.open=Math.min(1,Math.max(0,h.open-e.deltaY*.002));choose(p.side);}
    else if(!eyeView)view.dist=Math.min(3,Math.max(.5,view.dist*Math.exp(e.deltaY*.001)));
  },{passive:false});
  function moveSelected(delta) {
    const h=mouseTake(selected);h.target.t=R.inReach(m,selected,C.add(h.target.t,delta));
  }
  function keyboard(dt) {
    const speed=.15*dt*+$('sensitivity').value,delta=[0,0,0];
    if(keys.has('ArrowUp'))delta[0]+=speed;if(keys.has('ArrowDown'))delta[0]-=speed;
    if(keys.has('ArrowLeft'))delta[1]+=speed;if(keys.has('ArrowRight'))delta[1]-=speed;
    if(keys.has('w'))delta[2]+=speed;if(keys.has('s'))delta[2]-=speed;
    if(C.norm(delta))moveSelected(delta);
    const turn=[(keys.has('q')?1:0)-(keys.has('e')?1:0),(keys.has('a')?1:0)-(keys.has('d')?1:0),(keys.has('z')?1:0)-(keys.has('x')?1:0)];
    if(C.norm(turn)){const h=mouseTake(selected);h.target.R=C.mul3(C.rodrigues(turn.map(v=>v*dt)),h.target.R);}
  }
  canvas.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    const key=e.key.length===1?e.key.toLowerCase():e.key;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','s','q','e','a','d','z','x',' ','t','m'].includes(key))e.preventDefault();else return;
    if(key===' '&&!e.repeat){const h=mouseTake(selected);h.open=h.open>.5?0:1;choose(selected);}
    else if(key==='t'&&!e.repeat)restart();else if(key==='m'&&!e.repeat)toggleSound();else keys.add(key);
  });
  window.addEventListener('keyup',e=>keys.delete(e.key.length===1?e.key.toLowerCase():e.key));
  function quiet() {
    keys.clear();cancelPointer();devices.stop();audio.stop();last=performance.now();
    for(const hand of ['left','right']){$(hand+'Load').textContent='0.0 N';$(hand+'Force').value=0;}
  }
  window.addEventListener('blur',()=>{hasFocus=false;quiet();});window.addEventListener('focus',()=>{hasFocus=true;last=performance.now();});
  document.addEventListener('visibilitychange',quiet);
  function paintTask() {
    const guide=TaskCore.guidance(game),stage=game.level.guide?.stages?.[guide.state]||catalog.guidance?.stages?.[guide.state];
    let hint=stage?.text||stage?.body||game.level.hint;
    if(typeof stage==='string')hint=stage;
    const label=key=>game.byKey.get(key)?.label||key||'';
    hint=hint.replace(/\{(object|target|next|held)\}/g,(_,key)=>label(guide[key]));
    if(game.complete)hint=text.complete;
    $('taskHint').textContent=hint;
    [...$('goals').children].forEach((el,i)=>el.classList.toggle('done',!!game.steps[i]));
    const time=game.elapsed;$('clock').textContent=`${Math.floor(time/60)}:${String(Math.floor(time%60)).padStart(2,'0')}`;
    if(paused)notice(text.paused);else if(game.complete)notice(text.complete);else if(TaskCore.fallen(game))notice(text.fallen);else notice(text.ready);
  }
  function outline(o,w,h,arms) {
    ctx.clearRect(0,0,w,h);const style=getComputedStyle(document.documentElement);ctx.strokeStyle=style.getPropertyValue('--muted');ctx.lineWidth=2;
    const line=(a,b)=>{a=o.project(a);b=o.project(b);if(!a||!b)return;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();};
    const T=game.world.table,at=p=>C.add(T.t,C.mulv(T.R,p)),corners=[[-.25,-.45,0],[.25,-.45,0],[.25,.45,0],[-.25,.45,0]];
    corners.forEach((p,i)=>line(at(p),at(corners[(i+1)%4])));
    for(const arm of arms){const k=R.fk(m,arm.side,arm.q);line(k.shoulder,k.elbow);line(k.elbow,k.wrist);line(k.wrist,point(arm.side));}
    for(const b of game.world.bodies){const p=o.project(b.t);if(!p)continue;ctx.fillStyle=b.color||style.getPropertyValue('--accent');ctx.beginPath();ctx.arc(p[0],p[1],Math.max(4,Math.min(25,(b.bound||.02)*h/p[2])),0,2*Math.PI);ctx.fill();}
    for(const rope of game.world.cables)for(let i=1;i<rope.nodes.length;i++)line(rope.nodes[i-1].p,rope.nodes[i].p);
  }
  function draw() {
    const {o,r}=orbit(),dpr=Math.min(2,devicePixelRatio||1),w=r.width,h=r.height;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const arms=renderArms(),style=getComputedStyle(document.documentElement);
    if(gl&&!gl.lost)gl.draw({w,h,dpr,cam:o,fov:o.fov,chest,m,arms,body:true,fadeBody:0,theme:{accent:style.getPropertyValue('--accent').trim(),warn:style.getPropertyValue('--warn').trim(),bg:style.getPropertyValue('--scene').trim(),dark:style.colorScheme==='dark'},game:true,props:props(),eyes:eyeView,headTilt:-40,locomotion:{floor:game.world.floorZ,phase:0,speed:0,distance:0}});
    else outline(o,w,h,arms);
    for(const side of [1,-1]){const p=o.project(point(side)),el=$(names[side]+'Label');el.hidden=!p;if(p){el.style.left=p[0]+'px';el.style.top=p[1]+'px';}}
    const labels=$('propLabels');
    if(labels){
      const entries=[];
      if(game.level.goals.some(goal=>goal.type==='stack')){
        for(const b of game.world.bodies)if(b.label)entries.push({key:b.key,text:b.label,at:C.add(game.world.poseOf(b).t,[0,0,.055])});
        const base=game.level.goals.find(goal=>goal.type==='stack'&&!goal.target);
        if(base?.at)entries.push({key:'stack-target',text:base.destination,at:C.add(game.world.table.t,C.mulv(game.world.table.R,[base.at[0],base.at[1],.004])),target:true});
      }
      const wanted=new Set(entries.map(entry=>entry.key));
      for(const child of [...labels.children])if(!wanted.has(child.dataset.key))child.remove();
      for(const entry of entries){
        let label=[...labels.children].find(child=>child.dataset.key===entry.key);
        if(!label){label=document.createElement('span');label.dataset.key=entry.key;labels.append(label);}
        label.className='prop-label'+(entry.target?' target':'');label.textContent=entry.text;
        const p=o.project(entry.at);label.hidden=!p;if(p){label.style.left=p[0]+'px';label.style.top=p[1]+'px';}
      }
    }
  }
  function frame(now) {
    if(fatal)return;
    try{
      const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;
      const active=!paused&&!document.hidden&&hasFocus&&!modalOpen();
      if(active){
        applyIR(now);keyboard(dt);solveHands(dt);const W=game.world,prior=W.time;W.setRobot(robotState());W.step(dt);
        TaskCore.update(game,W.time-prior,moved);moved=false;
        audio.update(W,now);
        for(const side of [1,-1]){
          const sample=RoboFeedback.sample(W,side,G,now),hand=names[side];
          $(hand+'Load').textContent=sample.force.toFixed(1)+' N';$(hand+'Force').value=sample.force;
          const mapped=cameraState?.hands[hand];
          if($('haptics').checked&&(!mapped?.id||mapped.active||hands.get(side).source==='mouse-takeover'))devices.update(hand,sample,now);
          else devices.update(hand,{force:0,opening:1,touching:false},now);
        }
      }else{devices.stop();audio.stop();}
      devices.tick(now);draw();
      if(now-paintAt>150){paintTask();paintSound();paintAt=now;}
      requestAnimationFrame(frame);
    }catch(error){fatal=true;devices.stop();audio.stop();notice(text.fatal+' '+error.message);console.error(error);}
  }
  $('taskSelect').onchange=restart;$('restart').onclick=restart;
  $('soundButton').onclick=toggleSound;
  $('pause').onclick=()=>{paused=!paused;quiet();$('pause').textContent=paused?text.resume:text.pause;};
  $('leftHand').onclick=()=>choose(1);$('rightHand').onclick=()=>choose(-1);
  $('opening').oninput=()=>{const opening=+$('opening').value/100;mouseTake(selected).open=opening;choose(selected);};
  $('lift').onclick=()=>moveSelected([0,0,.02]);$('lower').onclick=()=>moveSelected([0,0,-.02]);
  function setView(eyes){cancelPointer();eyeView=eyes;$('outside').setAttribute('aria-pressed',String(!eyes));$('eyes').setAttribute('aria-pressed',String(eyes));}
  $('outside').onclick=()=>setView(false);$('eyes').onclick=()=>setView(true);
  $('resetView').onclick=()=>{Object.assign(view,{yaw:1.15,pitch:.65,dist:1.7,target:[.32,0,-.12]});Object.assign(eyeLook,{yaw:0,pitch:0});setView(eyeView);};
  $('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('scene').requestFullscreen();}catch(e){notice(e.message);}};
  $('themeButton').onclick=()=>{const dark=getComputedStyle(document.documentElement).colorScheme==='dark';document.documentElement.dataset.theme=dark?'light':'dark';};
  $('devicesButton').onclick=()=>{quiet();$('devicesDialog').showModal();};$('closeDevices').onclick=()=>$('devicesDialog').close();
  $('devicesDialog').addEventListener('close',()=>{quiet();canvas.focus();});
  const helpDialog=$('helpDialog');
  if(helpDialog){
    for(const id of ['helpButton','planButton'])$(id).onclick=()=>{quiet();helpDialog.showModal();};
    $('closeHelp').onclick=()=>helpDialog.close();
    helpDialog.addEventListener('close',()=>{quiet();canvas.focus();});
  }
  for(const hand of ['left','right']){
    $(hand+'Connect').onclick=()=>devices.connect(hand);$(hand+'Usb').hidden=!usb;$(hand+'Usb').onclick=()=>devices.connect(hand,'usb');$(hand+'Disconnect').onclick=()=>devices.disconnect(hand);
    $(hand+'Object').onchange=()=>{
      devices.stop();ir.setMapping(hand,$(hand+'Object').value);
      const h=hands.get(sides[hand]);h.source='mouse';h.base={R:h.target.R.slice(),t:h.target.t.slice()};
    };
  }
  $('cameraConnect').onclick=async()=>{try{await ir.connect('');}catch(e){$('cameraStatus').textContent=e.message;}};
  $('cameraDisconnect').onclick=()=>{devices.stop();ir.disconnect();};
  $('recenter').onclick=()=>{devices.stop();ir.recenter();rebaseIR();for(const h of hands.values())h.source='mouse';};
  const strength=()=>{devices.setStrength($('haptics').checked?+$('strength').value/100:0);$('strengthValue').textContent=$('strength').value+'%';for(const hand of ['left','right'])hardwareStatus(hand,devices.snapshot(hand));};
  $('strength').oninput=strength;$('haptics').onchange=()=>{devices.stop();strength();};
  $('sensitivity').oninput=()=>{
    $('sensitivityValue').textContent=$('sensitivity').value+'×';
    ir.recenter();rebaseIR();
  };
  try{
    gl=RobotGL.create($('sceneGL'));$('sceneNote').textContent=gl?'':text.render_error;
    strength();paintSound();restart();requestAnimationFrame(frame);
    // Read-only hooks make protocol/browser integration checks exercise the running scene.
    window.RoboDemo={get game(){return game;},get hands(){return hands;},devices,ir,audio,restart,orbit,point};
  }catch(error){devices.stop();audio.stop();notice(text.fatal+' '+error.message);console.error(error);}
})();
