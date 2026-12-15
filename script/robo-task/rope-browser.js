// Run with task shot -- /robo-task/ --size 1280x650 --eval-file script/robo-task/rope-browser.js.
// Reproduce an open, horizontal palm nudging the real task rope on its table.
(async()=>{
  'use strict';
  const $=id=>document.getElementById(id),check=(ok,message)=>{if(!ok)throw Error(message);};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;!window.RoboDemo&&i<100;i++)await wait(25);
  const D=window.RoboDemo;check(D,'The running workbench is available');
  $('taskSelect').value='knot';$('taskSelect').dispatchEvent(new Event('change',{bubbles:true}));
  $('interaction').focus();window.dispatchEvent(new Event('focus'));await wait(100);
  if($('pause').textContent.trim()==='Pause')$('pause').click();
  const W=D.game.world,rope=W.cables[0],C=RoboMath,R=RobotCore,model=R.model({}),rotation=R.fk(model,1,R.HOME).R;
  const center=rope.nodes[Math.round((rope.nodes.length-1)*40/48)].p.slice(),wrist=[center[0]-.045,center[1]-.08,W.table.t[2]+.0375];
  const reachable=R.inReach(model,1,wrist);check(C.norm(C.sub(reachable,wrist))<1e-8,'The palm contact starts within the robot arm reach');
  const before=rope.nodes.map(n=>n.p.slice());let force=0,events=0;
  for(let i=0;i<80;i++){
    wrist[1]+=.0016;
    W.setRobot({hands:[{side:1,pose:{R:rotation,t:wrist.slice()},opening:1}]});W.step(1/60);
    force=Math.max(force,C.norm(W.contactState.hands[1].force));events=Math.max(events,rope.contactEvents.length);
    check(rope.pins.size===0,'An open palm never grabs the rope');
    check(rope.nodes.every(n=>n.p[2]>=W.table.t[2]+rope.radius-1e-7),'The supported rope cannot pass through the table');
  }
  const displacement=Math.max(...rope.nodes.map((n,i)=>C.norm(C.sub(n.p,before[i]))));
  check(displacement>.005,'The rope moves when the gripper strikes it');check(force>.001,'The gripper receives a contact reaction');
  check(events>0,'The contact supplies an impact for sound and Drake feedback');
  await wait(50);
  return {ropeMoves:true,displacementMm:Math.round(displacement*1000),peakForceN:Math.round(force*100)/100,openPalm:true,tableSupport:true};
})();
