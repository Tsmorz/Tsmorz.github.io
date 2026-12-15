// Finite rubber-pad traction on a barycentric rope segment. SI units; no DOM.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./geometry-core.js'),require('./rope-body.js'));
  else root.RopeGrasp=factory(root.RoboMath,root.RopeBodies);
})(globalThis,function(C,Bodies){
  'use strict';
  const add=C.add,sub=C.sub,mv=C.mulv,scale=(a,s)=>a.map(v=>v*s),norm=C.norm,dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const mix=(a,b,u)=>add(scale(a,1-u),scale(b,u));
  const finite=(v,fallback)=>Number.isFinite(v)?v:fallback;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const column=(R,i)=>[R[i],R[3+i],R[6+i]];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  function create(options={}){
    const muStatic=Math.max(0,finite(options.muStatic,.75)),muDynamic=Math.min(muStatic,Math.max(0,finite(options.muDynamic,.55)));
    // Two rubber faces supply a combined 5 kN/m tangential shear spring.
    const compliance=Math.max(0,finite(options.compliance,2e-4)),contactSlop=Math.max(0,finite(options.contactSlop,.0004));
    const history=new WeakMap();
    function reset(c){history.delete(c);c.pins.clear();c.reactions={};}
    function begin(c,W,dt,invMass,old=c.nodes.map(n=>n.p.slice()),sharedArena){
      if(!(dt>0&&Number.isFinite(dt))||!(Array.isArray(invMass)||ArrayBuffer.isView(invMass))||invMass.length!==c.nodes.length)throw Error('Invalid rope grasp step');
      const arena=sharedArena||Bodies.create(W,dt),ownsArena=!sharedArena,rows=[],diameter=2*c.radius;
      let state=history.get(c);
      if(!state||state.nodes!==c.nodes){state={nodes:c.nodes,blocked:new Set()};history.set(c,state);}
      c.reactions={};
      const release=(side,blocked=false)=>{c.pins.delete(side);if(blocked)state.blocked.add(side);};
      const bodyPose=side=>W.handPose(side);
      function pads(h){
        const gap=h.carrierGap??h.gap,plus=W.gripper.padShape(1,gap,h.padCompression?.[1]||[0,0,0]),minus=W.gripper.padShape(-1,gap,h.padCompression?.[-1]||[0,0,0]);
        // Opposed inner-face tangent points share the centreline's X/Z. A
        // round cross-section may overhang the pad toe without losing those
        // physical face contacts, especially when picking cord off a table.
        return {x0:Math.max(plus.c[0]-plus.h[0],minus.c[0]-minus.h[0]),x1:Math.min(plus.c[0]+plus.h[0],minus.c[0]+minus.h[0]),
          z0:Math.max(plus.c[2]-plus.h[2],minus.c[2]-minus.h[2]),z1:Math.min(plus.c[2]+plus.h[2],minus.c[2]+minus.h[2]),
          centerX:(plus.c[0]+minus.c[0])/2,centerZ:(plus.c[2]+minus.c[2])/2,
          left:minus.c[1]+minus.h[1],right:plus.c[1]-plus.h[1]};
      }
      function candidate(side,h,preferred){
        const pose=bodyPose(side),Rt=C.tr3(pose.R),box=pads(h);
        if(box.x0>box.x1||box.z0>box.z1)return null;
        const local=p=>mv(Rt,sub(p,pose.t));let best=null;
        for(let segment=0;segment<c.nodes.length-1;segment++){
          // Two hands cannot claim the same material patch, but a long strand
          // remains independently graspable at another physical location.
          const rest=finite(c.restLength,finite(c.length,.9)/(c.nodes.length-1));
          if([...c.pins].some(([other,p])=>other!==side&&Math.abs((p.segment+p.u)-(segment+.5))*rest<2*c.radius))continue;
          if(preferred&&Math.abs(segment+.5-preferred.segment-preferred.u)*rest>.05)continue;
          const a=local(c.nodes[segment].p),b=local(c.nodes[segment+1].p),delta=sub(b,a),length=norm(delta);
          if(length<1e-10||Math.abs(delta[1])/length>.8)continue;
          let lo=0,hi=1;
          for(const [axis,min,max]of [[0,box.x0,box.x1],[2,box.z0,box.z1]]){
            if(Math.abs(delta[axis])<1e-12){if(a[axis]<min||a[axis]>max){lo=1;hi=0;break;}}
            else{const u=(min-a[axis])/delta[axis],v=(max-a[axis])/delta[axis];lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));}
          }
          if(lo>hi)continue;
          const target=[box.centerX,(box.left+box.right)/2,box.centerZ];
          const denominator=dot(delta,delta),u=clamp(dot(sub(target,a),delta)/denominator,lo,hi),point=mix(a,b,u);
          // Both loaded inner faces must meet this cross-section. A palm or
          // outside/end-cap-only contact never supplies an adhesive grasp.
          if(box.right-(point[1]+c.radius)>contactSlop||point[1]-c.radius-box.left>contactSlop)continue;
          const score=(point[0]-target[0])**2+(point[2]-target[2])**2+(point[1]-target[1])**2+(preferred?Math.abs(segment+u-preferred.segment-preferred.u)*1e-9:0);
          if(!best||score<best.score)best={segment,u,local:point,score};
        }
        return best;
      }
      for(const side of [...c.pins.keys()])if(!W.hands[side])release(side);
      for(const [rawSide,h]of Object.entries(W.hands)){
        const side=String(rawSide),opening=h.target>=diameter;
        if(opening){if(h.target>=diameter+contactSlop)state.blocked.delete(side);release(side);continue;}
        if(h.grip||state.blocked.has(side)){release(side);continue;}
        const pose=bodyPose(side),existing=c.pins.get(side),found=candidate(side,h,existing);
        if(!found){if(existing)release(side,true);continue;}
        if(existing&&!existing.slipping){
          const box=pads(h),p=mv(C.tr3(pose.R),sub(mix(c.nodes[existing.segment].p,c.nodes[existing.segment+1].p,existing.u),pose.t));
          if(p[0]<box.x0-contactSlop||p[0]>box.x1+contactSlop||p[2]<box.z0-contactSlop||p[2]>box.z1+contactSlop
            ||box.right-(p[1]+c.radius)>contactSlop||p[1]-c.radius-box.left>contactSlop){release(side,true);continue;}
        }
        if(h.gap>diameter+contactSlop)continue;
        const base=!h._jawCommitted&&W.jawActuator?.(side);
        if(!base){if(existing)release(side);continue;}
        // Rubber can compress only as far as the metal behind its inner face.
        // After it bottoms out, the backing carries the extra squeeze; letting
        // the face retreat through the metal would eject a correctly held cord.
        const G=W.gripper,face=G.pad.c[1]-G.pad.h[1],backing=G.finger.c[1]-G.finger.h[1];
        const stroke=Math.max(0,Math.min(backing-face,2*G.pad.h[1]-1e-9));
        const elasticPressure=Math.max(0,(diameter-base.driveGap)/(base.compliance+2/base.padStiffness));
        const compression=Math.min(stroke,elasticPressure/base.padStiffness);
        const carrierGap=diameter-2*compression;
        const pressure=Math.min(base.maxForce,Math.max(0,(carrierGap-base.driveGap)/base.compliance));
        if(!(pressure>0)){release(side);continue;}
        // A wide strand can exceed carrier travel; let the ordinary contacts
        // resolve it rather than inventing a jaw geometry outside its limits.
        if(carrierGap<base.minGap||carrierGap>base.maxGap){release(side);continue;}
        W.applyJawActuator(side,base,{carrierGap,padCompression:{'1':[0,-compression,0],'-1':[0,compression,0]},load:pressure,pressure:{'1':pressure,'-1':pressure}});
        let pin=existing;
        if(!pin){pin={...found,slipping:false};c.pins.set(side,pin);c.touched.add(+side);}
        else if(pin.slipping){Object.assign(pin,found);}
        // Sticking retains the material coordinate and hand-local elastic
        // reference. Sliding tracks the strand as it feeds between the pads.
        const ids=[pin.segment,pin.segment+1],weights=[1-pin.u,pin.u],point=ids.reduce((p,id,k)=>add(p,scale(c.nodes[id].p,weights[k])),[0,0,0]);
        const oldPoint=ids.reduce((p,id,k)=>add(p,scale(old[id],weights[k])),[0,0,0]);
        const token=arena.response(h.body),arm=sub(oldPoint,token.position),surfaceVelocity=add(token.velocity,cross(token.angularVelocity,arm));
        const goal=pin.slipping?add(oldPoint,scale(surfaceVelocity,dt)):add(pose.t,mv(pose.R,pin.local));
        rows.push({side,h,pin,ids,weights,point:oldPoint,goal,axes:[column(pose.R,0),column(pose.R,2)],pressure,lambda:[0,0],wasSliding:pin.slipping,slipSpeed:0,cap:2*pressure*muStatic});
      }
      function solve(){
        for(const row of rows){
          const {ids,weights,axes,h,point,pin}=row;
          const p=ids.reduce((v,id,k)=>add(v,scale(c.nodes[id].p,weights[k])),[0,0,0]);
          const target=add(row.goal,arena.displacement(h.body,point)),error=sub(p,target),C0=dot(error,axes[0]),C1=dot(error,axes[1]);
          const conditioned=c.material?.response?axes.map(axis=>c.material.response(c.nodes,invMass,dt,ids,weights,axis)):null;
          const w=ids.reduce((sum,id,k)=>sum+invMass[id]*weights[k]**2,0),alpha=compliance/(dt*dt);
          const mobility=(i,j)=>conditioned?ids.reduce((sum,id,k)=>sum+weights[k]*dot(axes[i],conditioned[j].displacements[id]),0):(i===j?w:0);
          const a=mobility(0,0)+arena.crossMobility(h.body,point,axes[0],point,axes[0])+alpha;
          const d=mobility(1,1)+arena.crossMobility(h.body,point,axes[1],point,axes[1])+alpha;
          const b=(mobility(0,1)+mobility(1,0))/2+arena.crossMobility(h.body,point,axes[0],point,axes[1]),det=a*d-b*b;
          if(!(det>1e-16))continue;
          const r0=-C0-alpha*row.lambda[0],r1=-C1-alpha*row.lambda[1];
          let next=[row.lambda[0]+(d*r0-b*r1)/det,row.lambda[1]+(a*r1-b*r0)/det];
          const length=Math.hypot(...next),staticLimit=2*muStatic*row.pressure*dt*dt;
          const velocity=Math.hypot(C0,C1)/dt;
          const dynamic=row.wasSliding&&velocity>.002||length>staticLimit;
          if(dynamic){const cap=2*muDynamic*row.pressure*dt*dt;if(length>cap)next=next.map(v=>v*cap/length);}
          pin.slipping=dynamic;row.slipSpeed=dynamic?Math.hypot(C0,C1)/dt:0;
          const delta=next.map((v,k)=>v-row.lambda[k]),lambda=add(scale(axes[0],delta[0]),scale(axes[1],delta[1]));
          row.lambda=next;
          if(conditioned){conditioned[0].apply(delta[0]);conditioned[1].apply(delta[1]);}
          else for(let k=0;k<2;k++)c.nodes[ids[k]].p=add(c.nodes[ids[k]].p,scale(lambda,invMass[ids[k]]*weights[k]));
          arena.add(h.body,scale(lambda,-1),point);
        }
      }
      function finish(){
        for(const row of rows){
          const force=scale(add(scale(row.axes[0],row.lambda[0]),scale(row.axes[1],row.lambda[1])),-1/(dt*dt));
          const point=row.ids.reduce((p,id,k)=>add(p,scale(c.nodes[id].p,row.weights[k])),[0,0,0]);
          c.reactions[row.side]={force,load:norm(force),at:point,normalForce:row.pressure,slipping:row.pin.slipping,slipSpeed:row.slipSpeed,inHandState:true};
          row.pin.normalForce=row.pressure;row.pin.force=norm(force);row.pin.slipSpeed=row.slipSpeed;
          if(row.wasSliding&&!row.pin.slipping){
            const pose=bodyPose(row.side),frozen=sub(point,arena.displacement(row.h.body,point));
            row.pin.local=mv(C.tr3(pose.R),sub(frozen,pose.t));
          }
        }
        if(ownsArena)arena.commit();
        return c.reactions;
      }
      return {solve,finish,rows,arena};
    }
    return {begin,reset,muStatic,muDynamic,compliance};
  }
  return {create};
});
