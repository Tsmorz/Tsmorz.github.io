// Run with task shot -- /robo-task/ --eval-file script/robo-task/demo-browser.js.
// This drives the running page. Hardware fixtures stay in this temporary tab;
// no Bluetooth picker, board, camera or credentials are used.
(async () => {
  'use strict';
  const $=id=>document.getElementById(id), check=(ok,message)=>{if(!ok)throw new Error(message);};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async (predicate,label,ms=5000)=>{const end=performance.now()+ms;while(!predicate()){if(performance.now()>end)throw new Error(label);await wait(25);}};
  await until(()=>window.RoboDemo,'The physics app did not start');
  const D=window.RoboDemo, report=[], select=$('taskSelect'), expected=['bowl','sort','tray','knot','squeeze'];
  check(JSON.stringify([...select.options].map(o=>o.value))===JSON.stringify(expected),'Only the prototype tasks are selectable');
  check(!document.querySelector('[data-tab="calibrate"]')&&!document.querySelector('video'),'The retired tracking UI is absent');
  $('devicesDialog').close();$('interaction').focus();window.dispatchEvent(new Event('focus'));
  if(D.audio.available){
    const enabled=D.audio.enabled;
    $('soundButton').click();check(D.audio.enabled!==enabled,'Sound toggle changes the live audio player');
    check($('soundButton').getAttribute('aria-pressed')===String(D.audio.enabled),'Sound toggle reports its actual state');
    $('soundButton').click();check(D.audio.enabled===enabled,'Sound toggle restores contact audio');
    report.push('contact sound toggle');
  }
  for(const id of expected){
    select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));
    const g=D.game,start=g.world.time;
    await until(()=>g.world.time>start+1/60,id+' physics is not advancing');
    check(g.level.id===id&&!g.complete,id+' starts as a fresh task');
    check(g.world.bodies.every(b=>[...b.t,...b.v,...b.R].every(Number.isFinite)),id+' has finite rigid bodies');
    check(g.world.cloths.length===0,id+' does not include retired folding props');
    check($('taskTitle').textContent===g.level.name&&$('taskBrief').textContent===g.level.brief,id+' shows its data-driven brief');
    if(id==='knot')check(g.world.cables[0]?.kind==='rope'&&g.world.cables[0].nodes.length===97,'Knot task renders its finer 96-segment rope');
    $('restart').click();
    check(D.game!==g&&D.game.elapsed===0&&!D.game.complete&&D.game.world.cables.every(c=>c.pins.size===0),'Restart clears '+id+' progress and grips');
    check([...D.hands.values()].every(h=>h.open===1&&h.source==='mouse'),'Restart clears hand takeover for '+id);
    report.push(id);
  }
  select.value='bowl';select.dispatchEvent(new Event('change',{bubbles:true}));
  await wait(60);
  const canvas=$('interaction'),project=side=>{const {o,r}=D.orbit(),p=o.project(D.point(side));check(p,'Gripper is visible');return {x:r.left+p[0],y:r.top+p[1]};};
  const dispatch=(type,p,extra={})=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:73,pointerType:'mouse',button:0,buttons:type==='pointerup'?0:1,clientX:p.x,clientY:p.y,...extra}));
  // Synthetic DOM pointer events have no native active pointer. Stub capture only
  // while dispatching, so handlers still exercise their real hit/drag geometry.
  const capture=canvas.setPointerCapture,hasCapture=canvas.hasPointerCapture,release=canvas.releasePointerCapture;
  let captured=false;
  canvas.setPointerCapture=()=>{captured=true;};canvas.hasPointerCapture=()=>captured;canvas.releasePointerCapture=()=>{captured=false;};
  try{
    const p=project(1),before=D.hands.get(1).target.t.slice();
    dispatch('pointerdown',p);for(let i=1;i<=5;i++)dispatch('pointermove',{x:p.x-3*i,y:p.y+2*i});dispatch('pointerup',{x:p.x-15,y:p.y+10});
    check(D.hands.get(1).source==='mouse-takeover','Pointer picks the gripper');
    check(RoboMath.norm(RoboMath.sub(D.hands.get(1).target.t,before))>.001,'Dragging moves the gripper target');
  }finally{canvas.setPointerCapture=capture;canvas.hasPointerCapture=hasCapture;canvas.releasePointerCapture=release;}
  $('opening').value='35';$('opening').dispatchEvent(new Event('input',{bubbles:true}));check(Math.abs(D.hands.get(1).open-.35)<1e-8,'Opening slider controls the selected gripper');
  const p=project(1);canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:p.x,clientY:p.y,deltaY:50}));
  check(D.hands.get(1).open<.35,'Scrolling on the gripper closes its jaws');
  const z=D.hands.get(1).target.t[2];$('lift').click();check(D.hands.get(1).target.t[2]>z,'Lift control moves the selected gripper upward');
  const pitchBefore=D.hands.get(1).target.R.slice(),positionBefore=D.hands.get(1).target.t.slice();
  canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'a',bubbles:true,cancelable:true}));await wait(100);
  window.dispatchEvent(new KeyboardEvent('keyup',{key:'a',bubbles:true}));
  check(RoboMath.norm(RoboMath.so3Log(RoboMath.mul3(D.hands.get(1).target.R,RoboMath.tr3(pitchBefore))))>.02,'Wrist pitch is available for reaching a rope on the table');
  check(RoboMath.norm(RoboMath.sub(positionBefore,D.hands.get(1).target.t))<1e-10,'Pitching a wrist preserves its position target');
  report.push('pointer and jaw controls');
  $('restart').click();await wait(60);

  $('eyes').click();
  check($('eyes').getAttribute('aria-pressed')==='true'&&$('outside').getAttribute('aria-pressed')==='false','View toggle selects Robot eyes exclusively');
  const firstLook=D.orbit().o,targets=[...D.hands.values()].map(hand=>hand.target.t.slice());
  captured=false;canvas.setPointerCapture=()=>{captured=true;};canvas.hasPointerCapture=()=>captured;canvas.releasePointerCapture=()=>{captured=false;};
  try{
    const r=canvas.getBoundingClientRect(),p={x:r.right-12,y:r.top+12};
    dispatch('pointerdown',p);dispatch('pointermove',{x:p.x-30,y:p.y+15});dispatch('pointerup',{x:p.x-30,y:p.y+15});
    const turned=D.orbit().o;
    check(RoboMath.norm(RoboMath.sub(firstLook.fwd,turned.fwd))>.05,'Background drag looks around in Robot eyes');
    check(RoboMath.norm(RoboMath.sub(firstLook.eye,turned.eye))<1e-10,'Eye look rotates at the robot head without orbiting');
    check([...D.hands.values()].every((hand,i)=>RoboMath.norm(RoboMath.sub(hand.target.t,targets[i]))<1e-10),'Looking around does not command either gripper');
    const grip=project(1),before=D.hands.get(1).target.t.slice();
    dispatch('pointerdown',grip);dispatch('pointermove',{x:grip.x+9,y:grip.y-6});dispatch('pointerup',{x:grip.x+9,y:grip.y-6});
    check(RoboMath.norm(RoboMath.sub(before,D.hands.get(1).target.t))>.0005,'Gripper dragging uses the rotated eye view');
  }finally{canvas.setPointerCapture=capture;canvas.hasPointerCapture=hasCapture;canvas.releasePointerCapture=release;}
  $('resetView').click();
  check($('eyes').getAttribute('aria-pressed')==='true','Reset view preserves Robot eyes selection');
  check(RoboMath.norm(RoboMath.sub(firstLook.fwd,D.orbit().o.fwd))<1e-10,'Reset view restores the forward eye direction');
  $('outside').click();
  check($('outside').getAttribute('aria-pressed')==='true'&&$('eyes').getAttribute('aria-pressed')==='false','View toggle returns to Outside');
  $('helpButton').click();const helpTime=D.game.world.time;await wait(80);
  check($('helpDialog').open&&D.game.world.time===helpTime,'Help fits in its dialog and pauses the simulation');
  $('closeHelp').click();
  report.push('eye free-look, view toggle and Help');
  $('restart').click();await wait(60);

  const realFetch=window.fetch,objectId='0102030405060708';let sequence=0,shift=0,freeze=false,lastPacket;
  window.fetch=async (input,options)=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);
    if(url.pathname==='/api/camera/identity')return {ok:true,json:async()=>({id:'p4-ir-browser-fixture'})};
    if(url.pathname==='/api/camera/poses'){
      if(!freeze||!lastPacket){const seq=++sequence,t_us=1000000+seq*25000;lastPacket={seq,t_us,objects:[{object_id:objectId,label:'Fixture hand',enabled:true,state:'tracking',quality:'optical',seq,t_us,optical_age_us:0,pos_mm:[100,200,300-shift],quat:[1,0,0,0]}]};}
      return {ok:true,json:async()=>lastPacket};
    }
    return realFetch(input,options);
  };
  try{
    await D.ir.connect('');
    $('leftObject').value=objectId;$('leftObject').dispatchEvent(new Event('change',{bubbles:true}));$('recenter').click();
    const before=D.hands.get(1).target.t.slice();shift=25;
    await until(()=>D.hands.get(1).source==='ir'&&D.hands.get(1).target.t[0]>before[0]+.015,'IR camera pose did not reach the running robot');
    check(Math.abs(D.hands.get(1).target.t[1]-before[1])<.001,'IR camera basis preserves the unmoved lateral axis');
    freeze=true;await until(()=>!D.ir.snapshot().hands.left.active,'Repeated camera frames incorrectly renew freshness');
    const held=D.hands.get(1).target.t.slice();await wait(80);
    check(RoboMath.norm(RoboMath.sub(D.hands.get(1).target.t,held))<.00001,'Stale IR data holds the robot target');
    report.push('IR pose, neutral and freshness');
  }finally{D.ir.disconnect();window.fetch=realFetch;}
  $('restart').click();await wait(40);

  if(navigator.bluetooth){
    const request=navigator.bluetooth.requestDevice,Core=RoboDeviceCore,writes=[];
    const status=new EventTarget();let travel=16384;
    function statusValue(){const v=new DataView(new ArrayBuffer(38));v.setUint8(0,2);v.setUint8(1,3);v.setUint8(15,5);v.setUint16(16,1190,true);v.setUint8(24,1);v.setUint16(25,travel,true);return v;}
    Object.assign(status,{value:statusValue(),startNotifications:async()=>{},readValue:async()=>status.value});
    const settings=new DataView(new ArrayBuffer(17));settings.setUint8(0,2);settings.setUint16(2,900,true);settings.setUint16(4,400,true);settings.setUint16(6,400,true);settings.setUint8(8,1);settings.setUint16(9,4050,true);settings.setUint16(11,300,true);settings.setUint8(13,1);
    const service={getCharacteristic:async id=>{if(id===Core.UUID.status)return status;if(id===Core.UUID.trigger)return {readValue:async()=>settings};if(id===Core.UUID.contact)return {writeValueWithoutResponse:async bytes=>writes.push([...bytes])};throw new Error('Unexpected fixture characteristic');}};
    const device=new EventTarget();Object.assign(device,{id:'robo-browser-fixture',name:'nrf-controller-browser-fixture',gatt:{connect:async()=>({getPrimaryService:async()=>service}),disconnect:()=>device.dispatchEvent(new Event('gattserverdisconnected'))}});
    navigator.bluetooth.requestDevice=async()=>device;
    try{
      await D.devices.connect('left');
      check(D.devices.snapshot('left').state==='live','The controller fixture connects');
      check(Math.abs(D.hands.get(1).open-.75)<.002,'Real status decoding drives the gripper opening');
      travel=49151;status.value=statusValue();status.dispatchEvent(new Event('characteristicvaluechanged'));
      check(Math.abs(D.hands.get(1).open-.25)<.002,'Trigger notifications reach the running gripper');
      await until(()=>writes.length>0,'The running scene does not return HC/1 frames');
      check(writes.every(b=>b.length===22&&b[0]===1&&b[1]===1),'Feedback uses per-hand HC/1 contact frames');
      report.push('BLE trigger and HC/1 return path');
    }finally{D.devices.disconnect('left');navigator.bluetooth.requestDevice=request;}
  }else report.push('BLE fixture skipped: browser API unavailable');
  $('restart').click();$('resetView').click();
  check(!$('status').textContent.includes('undefined'),'The page has no missing user-facing text');
  return {passed:report,tasks:expected,hardware:'fixtures only'};
})();
