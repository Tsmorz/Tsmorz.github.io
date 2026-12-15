// Run with task shot -- /robo-task/ --size 1280x650 --eval-file script/robo-task/rope-grip-browser.js.
// Real published scene, finite grippers and reachable rope-end pinches; no fixed nodes.
(async()=>{
  'use strict';
  const $=id=>document.getElementById(id),check=(ok,message)=>{if(!ok)throw Error(message);};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;!window.RoboDemo&&i<100;i++)await wait(25);
  const D=window.RoboDemo;check(D,'The running workbench is available');
  $('taskSelect').value='knot';$('taskSelect').dispatchEvent(new Event('change',{bubbles:true}));
  $('interaction').focus();window.dispatchEvent(new Event('focus'));await wait(100);
  if($('pause').textContent.trim()==='Pause')$('pause').click();
  const W=D.game.world,rope=W.cables[0],C=RoboMath,R=RobotCore,model=R.model({});
  const hands=[{side:-1,node:0},{side:1,node:rope.nodes.length-1}].map(h=>{
    // Close across the strand, rather than asking the jaws to drag a diagonal
    // end into alignment against the table's stronger static friction.
    const near=h.node===0?1:rope.nodes.length-2,tangent=C.sub(rope.nodes[near].p,rope.nodes[h.node].p);
    let yaw=Math.atan2(tangent[1],tangent[0]);
    if(yaw>Math.PI/2)yaw-=Math.PI;if(yaw< -Math.PI/2)yaw+=Math.PI;
    const rotation=C.mul3(R.Rz(yaw),R.Ry(-Math.PI/4));
    const target={R:rotation,t:C.add(rope.nodes[h.node].p,C.mulv(rotation,[0,0,.115]))};target.t[2]+=.07;
    let ik={q:D.hands.get(h.side).q.slice()};
    for(let i=0;i<100;i++)ik=R.handIK(model,h.side,target,ik,{prefer:false,swing:Infinity});
    return {...h,target,ik,slew:{q:D.hands.get(h.side).q.slice(),v:Array(7).fill(0)}};
  });
  let maxPoseError=0;
  const frame=opening=>{
    const arms=[],links=[];
    for(const h of hands){
      h.ik=R.handIK(model,h.side,h.target,h.ik,{prefer:false,swing:Infinity});
      h.slew=R.slew(h.slew,h.ik.q,1/60);
      check(h.slew.q.every((v,i)=>v>=R.JOINTS[i].lo-1e-9&&v<=R.JOINTS[i].hi+1e-9),'The complete approach stays inside all seven physical joint stops');
      const k=R.fk(model,h.side,h.slew.q),shown=D.hands.get(h.side);
      Object.assign(shown,{q:h.slew.q.slice(),slew:h.slew,target:h.target,previous:h.ik,open:opening});
      arms.push({side:h.side,pose:{R:k.R,t:k.wrist},opening});
      links.push({id:h.side+'u',a:k.shoulder,b:k.elbow,r:.04},{id:h.side+'f',a:k.elbow,b:k.wrist,r:.032});
      maxPoseError=Math.max(maxPoseError,C.norm(C.sub(R.inReach(model,h.side,h.target.t),h.target.t)));
    }
    W.setRobot({hands:arms,links});W.step(1/60);
  };
  for(let i=0;i<80;i++)frame(1);
  for(let i=0;i<70;i++){for(const h of hands)h.target.t[2]-=.001;frame(1);}
  for(let i=0;i<20;i++)frame(1);
  check(maxPoseError<1e-8,'Both matching hand approaches remain inside arm reach');
  for(let i=0;i<35;i++)frame(0);
  check(rope.pins.size===2,'Actual opposed pads acquire two different end patches');
  let peakLoad=0;
  for(let i=0;i<120;i++){
    for(const h of hands)h.target.t[2]+=.0006;frame(0);
    check(rope.pins.size===2,'Both finite pinches retain the cord during a slow lift');
    for(const h of hands){
      const sample=RoboFeedback.sample(W,h.side,W.gripper,W.time*1000);
      check(sample.touching&&sample.opening>0,'Current loaded rope gap reaches the controller feedback path');
      peakLoad=Math.max(peakLoad,rope.reactions[h.side].load);
    }
  }
  const lifted=hands.map(h=>rope.nodes[h.node].p[2]-W.table.t[2]);
  check(lifted.every(z=>z>.05),'The reachable hands actually lift both rope ends above the table');
  check(peakLoad>.01,'The hands receive the current rope reaction');
  frame(1);check(rope.pins.size===0,'Opening both hands releases both material patches');
  for(let i=0;i<40;i++)frame(1);
  check(rope.nodes.every(n=>[...n.p,...n.v].every(Number.isFinite)&&n.p[2]>=W.table.t[2]+rope.radius-1e-7),'The released cord falls onto its real table support');
  for(const h of hands)check(!RoboFeedback.sample(W,h.side,W.gripper,W.time*1000).touching,'Release clears the controller squeeze wall');
  await wait(50);
  return {jointLegalApproach:true,armCollisions:true,twoFiniteGrips:true,liftedMm:lifted.map(z=>Math.round(z*1000)),peakRopeLoadN:Math.round(peakLoad*1000)/1000,release:true};
})();
