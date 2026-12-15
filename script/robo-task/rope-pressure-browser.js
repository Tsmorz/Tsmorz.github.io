// Forceful open-palm/table contact in the published rope task.
// task shot -- /robo-task/ --size 1280x650 --eval-file script/robo-task/rope-pressure-browser.js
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
  check(rope.nodes.length===97,'The published cord has 96 physical segments');
  const center=rope.nodes[Math.round((rope.nodes.length-1)*40/48)].p.slice(),wrist=[center[0]-.045,center[1]-.08,W.table.t[2]+.0375];
  check(C.norm(C.sub(R.inReach(model,1,wrist),wrist))<1e-8,'The open palm starts within arm reach');
  let clearance=Infinity,peakForce=0;
  function frame(){
    // Deliberately drive beyond the top support to stress the finite-mass
    // collision response; no node is pinned or moved by the test.
    W.setRobot({hands:[{side:1,pose:{R:rotation,t:wrist.slice()},opening:1}]});W.step(1/60);
    check(rope.pins.size===0,'An open palm has no adhesive grasp');
    check(rope.nodes.every(n=>[...n.p,...n.v].every(Number.isFinite)),'The pressed cord remains finite');
    for(const node of rope.nodes){
      const p=C.mulv(C.tr3(W.table.R),C.sub(node.p,W.table.t));
      if(Math.abs(p[0])<W.table.size[0]/2-rope.radius&&Math.abs(p[1])<W.table.size[1]/2-rope.radius)
        check(p[2]>=rope.radius-2e-6,'A strand pushed from above stays on the entering side of the slab');
    }

    for(let i=0;i<rope.nodes.length-1;i++){
      const q=PhysicsCore.boxCapsule(W.tableBox,rope.nodes[i].p,rope.nodes[i+1].p,rope.radius);
      clearance=Math.min(clearance,q.dist);
      check(q.dist>=-2e-6,'No finite-radius rope segment can be forced into the tabletop');
    }
    peakForce=Math.max(peakForce,C.norm(W.contactState.hands[1].force));
  }
  for(let i=0;i<80;i++){wrist[1]+=.0016;frame();}
  for(let i=0;i<90;i++){
    wrist[2]=W.table.t[2]+.0375-.04*Math.min(1,i/30);
    wrist[1]=center[1]+.025+.02*Math.sin(i*.1);frame();
  }
  wrist[2]=W.table.t[2]+.15;for(let i=0;i<45;i++)frame();
  check(peakForce>.01,'The pushing gripper receives a real reaction');
  await wait(50);
  return {segments:rope.nodes.length-1,openPalm:true,tablePenetration:false,minClearanceMicrometres:Math.round(clearance*1e6),peakForceN:Math.round(peakForce*100)/100};
})();
