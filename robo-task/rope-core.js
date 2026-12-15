// A free elastic rope for the prototype workbench. SI units; no DOM.
// Segment contact and swept crossing checks preserve strand separation. The
// staged knot objective observes loop/thread/cinch motions; it is not a general
// knot invariant or a topology certificate for arbitrary tangled ropes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geometry-core.js'), require('./physics-core.js'), require('./rope-material.js'), require('./rope-contact.js'), require('./rope-grasp.js'), require('./rope-body.js'));
  else root.RopeCore = factory(root.RoboMath, root.PhysicsCore, root.RopeMaterial, root.RopeContact, root.RopeGrasp, root.RopeBodies);
})(typeof self !== 'undefined' ? self : this, function (C, P, Material, Contact, Grasp, Bodies) {
  'use strict';
  const add=C.add,sub=C.sub,len=C.norm,mv=C.mulv,scale=(a,s)=>a.map(v=>v*s),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],clamp=x=>Math.max(0,Math.min(1,x));
  const mix=(a,b,t)=>add(a,scale(sub(b,a),t));
  function closest(a,b,c,d){
    const u=sub(b,a),v=sub(d,c),w=sub(a,c),A=dot(u,u),B=dot(u,v),D=dot(v,v),E=dot(u,w),F=dot(v,w),den=A*D-B*B;
    let s=A>1e-15?clamp(den>1e-15?(B*F-D*E)/den:-E/A):0;
    if(den<=1e-15&&A>1e-15&&D>1e-15){const c0=dot(sub(c,a),u)/A,d0=dot(sub(d,a),u)/A,lo=Math.max(0,Math.min(c0,d0)),hi=Math.min(1,Math.max(c0,d0));if(lo<=hi)s=(lo+hi)/2;}
    let t=D>1e-15?clamp((B*s+F)/D):0;
    s=A>1e-15?clamp((B*t-E)/A):0;t=D>1e-15?clamp((B*s+F)/D):0;
    const p=mix(a,b,s),q=mix(c,d,t),delta=sub(p,q);
    return {s,t,p,q,delta,distance:len(delta)};
  }
  function overlap(a,b,c,d,pad){
    return [0,1,2].every(k=>Math.min(a[k],b[k])<=Math.max(c[k],d[k])+pad&&Math.min(c[k],d[k])<=Math.max(a[k],b[k])+pad);
  }
  // Detect segment intersections during linear motion, not only at the two
  // endpoint configurations. Coplanarity is cubic; subdivision brackets ordinary
  // step crossings and bisection resolves the instant before projection.
  function crossing(oldA,oldB,oldC,oldD,a,b,c,d){
    const at=t=>[mix(oldA,a,t),mix(oldB,b,t),mix(oldC,c,t),mix(oldD,d,t)];
    const volume=ps=>dot(sub(ps[2],ps[0]),cross(sub(ps[1],ps[0]),sub(ps[3],ps[2])));
    let previous=at(0),v0=volume(previous);
    for(let k=1;k<=4;k++){
      const current=at(k/4),v1=volume(current);
      if(v0*v1<=0&&!(Math.abs(v0)<1e-15&&Math.abs(v1)<1e-15)){
        let lo=(k-1)/4,hi=k/4;
        if(Math.abs(v0)<1e-15)hi=lo;else if(Math.abs(v1)<1e-15)lo=hi;
        for(let j=0;j<20&&hi>lo;j++){const mid=(lo+hi)/2,vm=volume(at(mid));if(vm*v0>0)lo=mid;else hi=mid;}
        const ps=at((lo+hi)/2),hit=closest(...ps);
        if(hit.distance<1e-6&&hit.s>1e-5&&hit.s<1-1e-5&&hit.t>1e-5&&hit.t<1-1e-5){
          let n=cross(sub(ps[1],ps[0]),sub(ps[3],ps[2])),L=len(n);if(L<1e-12)return null;n=scale(n,1/L);
          const before=sub(mix(oldA,oldB,hit.s),mix(oldC,oldD,hit.t));if(dot(n,before)<0)n=scale(n,-1);
          return {s:hit.s,t:hit.t,n};
        }
      }
      previous=current;v0=v1;
    }
    return null;
  }
  function selfContact(nodes,old,weights,radius){
    let contacts=0;const sep=2*radius;
    for(let i=0;i<nodes.length-1;i++)for(let j=i+2;j<nodes.length-1;j++){
      const a=nodes[i].p,b=nodes[i+1].p,c=nodes[j].p,d=nodes[j+1].p;
      const aa=[a,b,old[i],old[i+1]],bb=[c,d,old[j],old[j+1]];
      if(![0,1,2].every(k=>Math.min(...aa.map(p=>p[k]))<=Math.max(...bb.map(p=>p[k]))+sep&&Math.min(...bb.map(p=>p[k]))<=Math.max(...aa.map(p=>p[k]))+sep))continue;
      let q=closest(a,b,c,d),n,depth;
      if(q.distance<sep){
        const before=sub(mix(old[i],old[i+1],q.s),mix(old[j],old[j+1],q.t));
        n=q.distance>1e-10?scale(q.delta,1/q.distance):len(before)>1e-10?scale(before,1/len(before)):null;
        if(!n){n=cross(sub(b,a),sub(d,c));const L=len(n);if(L<1e-10)continue;n=scale(n,1/L);}
        if(dot(n,before)<-1e-8)n=scale(n,-1);depth=sep-dot(q.delta,n);
      }else{
        const hit=crossing(old[i],old[i+1],old[j],old[j+1],a,b,c,d);if(!hit)continue;
        q=hit;n=hit.n;depth=sep-dot(sub(mix(a,b,q.s),mix(c,d,q.t)),n);
      }
      if(depth<=0)continue;
      const ids=[i,i+1,j,j+1],g=[1-q.s,q.s,-(1-q.t),-q.t],den=ids.reduce((s,id,k)=>s+weights[id]*g[k]*g[k],0);if(den<1e-12)continue;
      ids.forEach((id,k)=>{nodes[id].p=add(nodes[id].p,scale(n,depth*weights[id]*g[k]/den));});contacts++;
    }
    return contacts;
  }
  // Robot grippers are separate dynamic bodies in W.hands, not W.bodies.
  // Use their actual palm, metal, linkage and deformed pad geometry, including
  // segment witnesses so a thin finger cannot pass between adjacent rope nodes.
  function handColliders(W){
    const out=[],G=W.gripper,put=(key,side,body,shape)=>out.push({...shape,key:side+':'+key,side,body,frameR:body?.R?.slice()});
    for(const [side,h]of Object.entries(W.hands)){
      const pose=W.handPose(side),at=p=>add(pose.t,mv(pose.R,p)),gap=h.carrierGap??h.gap;
      put('wrist',side,h.body,{type:'sphere',t:at([0,0,-.012]),r:.03});
      if(G.body.type==='cylinder'){
        const r=Math.min(G.body.r,G.body.h[2]),ring=G.body.r-r;
        put('palm',side,h.body,{type:'sphere',t:at(G.body.c),r});
        for(let i=0;i<8;i++){const a=i*Math.PI/4;put('palm'+i,side,h.body,{type:'sphere',t:at(add(G.body.c,[ring*Math.cos(a),ring*Math.sin(a),0])),r});}
      }else put('palm',side,h.body,{type:'box',t:at(G.body.c),R:pose.R,h:G.body.h});
      for(const jaw of [1,-1]){
        put('finger'+jaw,side,h.body,{type:'box',t:at([G.finger.c[0],jaw*(gap/2+G.finger.c[1]),G.finger.c[2]]),R:pose.R,h:G.finger.h});
        const pad=G.padShape(jaw,gap,h.padCompression?.[jaw]||[0,0,0]);
        put('pad'+jaw,side,h.body,{type:'box',t:at(pad.c),R:pose.R,h:pad.h,jaw});
      }
      for(const jaw of G.linkage(gap)){
        jaw.segments.forEach((s,i)=>put('link'+jaw.side+':'+i,side,h.body,{type:'capsule',a:at(s.a),b:at(s.b),r:s.r}));
        jaw.joints.forEach((s,i)=>put('joint'+jaw.side+':'+i,side,h.body,{type:'sphere',t:at(s.p),r:s.r}));
      }
    }
    for(const link of W.robotLinks||[]){const side=String(parseInt(link.id,10));put('arm'+link.id,side,null,{type:'capsule',a:link.a,b:link.b,r:link.r});}
    return out;
  }
  function primitiveBounds(s){
    if(s.type==='capsule')return {lo:s.a.map((v,k)=>Math.min(v,s.b[k])-s.r),hi:s.a.map((v,k)=>Math.max(v,s.b[k])+s.r)};
    const h=s.type==='sphere'?[s.r,s.r,s.r]:[0,1,2].map(k=>s.h.reduce((v,x,j)=>v+Math.abs(s.R[k*3+j])*x,0));
    return {lo:sub(s.t,h),hi:add(s.t,h)};
  }
  function primitiveContact(s,a,b,radius){
    if(s.type==='box'){const q=P.boxCapsule(s,a,b,radius);return {distance:q.dist,u:q.u,n:scale(q.n,-1),point:q.p};}
    const q=closest(a,b,s.type==='sphere'?s.t:s.a,s.type==='sphere'?s.t:s.b),L=q.distance;
    const n=L>1e-10?scale(q.delta,1/L):[0,0,1];
    return {distance:L-radius-s.r,u:q.s,v:q.t,n,point:add(q.q,scale(n,s.r))};
  }
  function interpolatePrimitive(a,b,t){
    const rotation=(A,B)=>{const q0=C.quatOf(A),q1=C.quatOf(B);if(dot(q0,q1)<0)for(let k=0;k<4;k++)q1[k]*=-1;const q=q0.map((v,k)=>v+(q1[k]-v)*t),L=Math.hypot(...q);return P.rOf(q.map(v=>v/L));};
    const frameR=a.frameR&&b.frameR?rotation(a.frameR,b.frameR):b.frameR;
    if(b.type==='capsule')return {...b,a:mix(a.a,b.a,t),b:mix(a.b,b.b,t),r:a.r+(b.r-a.r)*t,frameR};
    if(b.type==='sphere')return {...b,t:mix(a.t,b.t,t),r:a.r+(b.r-a.r)*t,frameR};
    return {...b,t:mix(a.t,b.t,t),h:mix(a.h,b.h,t),R:rotation(a.R,b.R),frameR};
  }
  function materialPoint(hit,now,q){
    const materialNormal=hit.frameR&&now.frameR?mv(now.frameR,mv(C.tr3(hit.frameR),q.n)):q.n;
    if(now.type==='sphere')return {point:add(now.t,scale(materialNormal,now.r)),n:materialNormal};
    if(now.type==='capsule'){
      const axis=sub(now.b,now.a),L=len(axis),normal=L>1e-12?sub(materialNormal,scale(axis,dot(materialNormal,axis)/(L*L))):materialNormal,n=len(normal)>1e-10?scale(normal,1/len(normal)):materialNormal;
      return {point:add(mix(now.a,now.b,q.v),scale(n,now.r)),n};
    }
    const local=mv(C.tr3(hit.R),sub(q.point,hit.t)),n=mv(now.R,mv(C.tr3(hit.R),q.n));
    return {point:add(now.t,mv(now.R,local.map((v,k)=>v*now.h[k]/hit.h[k]))),n};
  }
  // Conservative advancement uses a bound on relative translation, rotation,
  // shape change and both rope endpoints, so endpoint-only overlap is not CCD.
  function sweepPrimitive(old,now,a0,b0,a1,b1,radius){
    let motion=Math.max(len(sub(a1,a0)),len(sub(b1,b0)));
    if(now.type==='capsule')motion+=Math.max(len(sub(now.a,old.a)),len(sub(now.b,old.b)))+Math.abs(now.r-old.r);
    else{motion+=len(sub(now.t,old.t));if(now.type==='box')motion+=2*C.angleOf(C.mul3(now.R,C.tr3(old.R)))*len(now.h)+len(sub(now.h,old.h));else motion+=Math.abs(now.r-old.r);}
    let t=0,last=null;
    for(let i=0;i<64;i++){
      const shape=interpolatePrimitive(old,now,t),q=primitiveContact(shape,mix(a0,a1,t),mix(b0,b1,t),radius);
      last={shape,q,time:t};
      if(q.distance<=1e-6)return {shape,q,time:t};
      if(motion<1e-12)return null;t+=Math.max(1e-7,q.distance*.9/motion);if(t>1)return null;
    }
    // The budget bounds work; exhaustion does not certify an unobstructed
    // sweep. Keep its last conservative witness for the contact-side test.
    return {...last,limited:true};
  }
  function robotContacts(c,old,inv,W,dt,previous,arena){
    const shapes=handColliders(W),pairs=[],now=W.contactState?.time??W.time+dt;
    const segmentLo=new Float64Array(3*(c.nodes.length-1)),segmentHi=new Float64Array(segmentLo.length);
    for(const shape of shapes)shape.seen=new Uint8Array(c.nodes.length-1);
    c.contactReactions={};c.contactTouches=[];c.contactEvents=c.contactEvents.filter(e=>now>=e.t&&now-e.t<=.1);
    function virtual(shape){
      if(!shape.body)return shape;
      const shift=p=>add(p,arena.displacement(shape.body,p));
      const frameR=shape.frameR?C.mul3(C.rodrigues(arena.rotation(shape.body)),shape.frameR):undefined;
      if(shape.type==='capsule')return {...shape,a:shift(shape.a),b:shift(shape.b),frameR};
      if(shape.type==='sphere')return {...shape,t:shift(shape.t),frameR};
      return {...shape,t:shift(shape.t),R:C.mul3(C.rodrigues(arena.rotation(shape.body)),shape.R)};
    }
    function candidates(geometry){
      const pad=c.radius+c.restLength;
      // These bounds are identical for every collider in this discovery pass.
      for(let i=0;i<c.nodes.length-1;i++){const a=c.nodes[i].p,b=c.nodes[i+1].p;for(let k=0;k<3;k++){segmentLo[3*i+k]=Math.min(a[k],b[k],old[i][k],old[i+1][k]);segmentHi[3*i+k]=Math.max(a[k],b[k],old[i][k],old[i+1][k]);}}
      for(const shape of shapes){
        const before=previous.get(shape.key)||shape,current=geometry(shape),A=primitiveBounds(before),B=primitiveBounds(current),lo=A.lo.map((v,k)=>Math.min(v,B.lo[k])),hi=A.hi.map((v,k)=>Math.max(v,B.hi[k]));
        // A rotating box can extend beyond both endpoint AABBs. Its swept
        // bounding sphere encloses every intermediate orientation and size.
        if(shape.type==='box'){const bound=Math.max(len(before.h),len(current.h));for(let k=0;k<3;k++){lo[k]=Math.min(before.t[k],current.t[k])-bound;hi[k]=Math.max(before.t[k],current.t[k])+bound;}}
        for(let i=0;i<c.nodes.length-1;i++){
          if(shape.seen[i])continue;
          let overlaps=true;for(let k=0;k<3;k++)if(segmentLo[3*i+k]>hi[k]+pad||segmentHi[3*i+k]<lo[k]-pad){overlaps=false;break;}if(!overlaps)continue;
          const a=c.nodes[i].p,b=c.nodes[i+1].p;
          pairs.push({i,shape,before,hit:sweepPrimitive(before,current,old[i],old[i+1],a,b,c.radius),lambdaN:0,lambdaT:[0,0],point:null,speed:0,slip:0});shape.seen[i]=1;
        }
      }
    }
    const tangentFrame=n=>{const axis=Math.abs(n[0])<.8?[1,0,0]:[0,1,0],t=cross(n,axis),u=scale(t,1/len(t));return [u,cross(n,u)];};
    const alpha=(c.contactCompliance??1e-6)/(dt*dt);let iteration=0;
    return {
      solve(){
        // Candidate geometry is shared inside this iteration; active rows use
        // the live arena displacement and their frozen, exact mobility below.
        const geometryCache=new Map(),geometry=shape=>{if(!geometryCache.has(shape))geometryCache.set(shape,virtual(shape));return geometryCache.get(shape);};
        // All loaded metal/pad rows share this outer iteration's axial
        // response. Local endpoint projections otherwise stretch a fine cord
        // before the material solve can transmit the impulse along it.
        let elastic=null;const response=(row,axis)=>{if(!c.material?.freezeResponse)return null;if(!elastic)elastic=c.material.freezeResponse(c.nodes,inv,dt);return elastic.response([row.i,row.i+1],row.weights,axis);};
        if(iteration++%4===0)candidates(geometry);
        for(const row of pairs){
          const {i,shape,before,hit}=row;
          if(!row.n){
            const current=geometry(shape);
            const a=c.nodes[i].p,b=c.nodes[i+1].p;
            let q=primitiveContact(current,a,b,c.radius),distance=q.distance;
            if(hit){const surface=materialPoint(hit.shape,current,hit.q),d=dot(sub(mix(a,b,hit.q.u),surface.point),surface.n)-c.radius;if(d<Math.min(0,distance)){q={...hit.q,...surface};distance=d;}}
            if(distance>0)continue;
            const base=materialPoint(current,shape,q);
            row.u=q.u;row.n=base.n;row.axes=tangentFrame(row.n);
            row.reference=base.point;row.oldSurface=materialPoint(shape,before,{...q,...base}).point;
            // No independent axial spin lives on the centreline. Use one
            // common material witness for both opposite impulses, preserving
            // their linear/angular momentum instead of losing a friction couple.
            row.point=mix(old[i],old[i+1],q.u);
            row.weights=[1-row.u,row.u];row.den=inv[i]*row.weights[0]**2+inv[i+1]*row.weights[1]**2;
          }
          // Freeze this substep's contact Jacobian. Multipliers and their
          // reactions then describe the same impulses through every iteration.
          const weights=row.weights,n=row.n,reference=row.point;
          const displacement=shape.body?arena.displacement(shape.body,reference):[0,0,0],surface=add(row.reference,displacement);
          let p=mix(c.nodes[i].p,c.nodes[i+1].p,row.u);
          const distance=dot(sub(p,surface),n)-c.radius;
          if(distance>=0&&row.lambdaN===0&&row.lambdaT[0]===0&&row.lambdaT[1]===0)continue;
          const normalResponse=response(row,n),normalDen=(normalResponse?.mobility??row.den)+(shape.body?arena.mobility(shape.body,reference,n):0)+alpha;
          const next=Math.max(0,row.lambdaN+(-distance-alpha*row.lambdaN)/normalDen),delta=next-row.lambdaN;row.lambdaN=next;
          const normal=scale(n,delta);
          if(normalResponse)normalResponse.apply(delta);else for(let k=0;k<2;k++)c.nodes[i+k].p=add(c.nodes[i+k].p,scale(normal,inv[i+k]*weights[k]));
          if(shape.body)arena.add(shape.body,scale(normal,-1),reference);
          const relative=sub(sub(p,mix(old[i],old[i+1],row.u)),sub(surface,row.oldSurface));
          row.speed=Math.max(row.speed,-dot(relative,n)/dt);
          // One closed hand has one actuator squeeze/friction budget. Rubber
          // elsewhere along that same occupied pad cannot add another budget.
          const gripped=shape.jaw&&c.pins.has(shape.side);
          const axes=row.axes;
          if(gripped&&row.lambdaT[0]===0&&row.lambdaT[1]===0){row.slip=0;continue;}
          if(row.lambdaN===0&&row.lambdaT[0]===0&&row.lambdaT[1]===0)continue;
          const tangentResponses=axes.map(axis=>response(row,axis)),K=(a,b)=>weights.reduce((sum,w,k)=>sum+w*(tangentResponses[b]?dot(axes[a],tangentResponses[b].displacements[i+k]):inv[i+k]*w*dot(axes[a],axes[b])),0)+(shape.body?arena.crossMobility(shape.body,reference,axes[a],reference,axes[b]):0),matrix=[K(0,0),K(1,1),K(0,1)];
          p=mix(c.nodes[i].p,c.nodes[i+1].p,row.u);
          const finalSurface=add(row.reference,shape.body?arena.displacement(shape.body,reference):[0,0,0]);
          const motion=sub(sub(p,mix(old[i],old[i+1],row.u)),sub(finalSurface,row.oldSurface)),r=axes.map(t=>dot(motion,t));
          const [aa,bb,ab]=matrix,det=aa*bb-ab*ab;if(det<1e-20)continue;
          let nextT=[row.lambdaT[0]+(-bb*r[0]+ab*r[1])/det,row.lambdaT[1]+(ab*r[0]-aa*r[1])/det];
          const size=Math.hypot(...nextT),muStatic=shape.jaw ? c.padFriction?.static??.75 : .35,muDynamic=shape.jaw ? c.padFriction?.dynamic??.55 : .25;
          const sliding=size>muStatic*row.lambdaN,cap=gripped?0:(sliding?muDynamic:muStatic)*row.lambdaN;
          nextT=Contact.frictionProjection(nextT,matrix,cap);
          const increments=nextT.map((value,k)=>value-row.lambdaT[k]),tangent=add(scale(axes[0],increments[0]),scale(axes[1],increments[1]));row.lambdaT=nextT;row.slip=sliding&&!gripped?Math.hypot(...r)/dt:0;
          if(tangentResponses[0]){for(let k=0;k<2;k++)tangentResponses[k].apply(increments[k]);}else for(let k=0;k<2;k++)c.nodes[i+k].p=add(c.nodes[i+k].p,scale(tangent,inv[i+k]*weights[k]));
          if(shape.body)arena.add(shape.body,scale(tangent,-1),reference);
        }
      },
      commit(){
        const hands=new Map();
        for(const row of pairs)if(row.point&&row.lambdaN>0){
          const impulse=scale(add(scale(row.n,row.lambdaN),row.axes?add(scale(row.axes[0],row.lambdaT[0]),scale(row.axes[1],row.lambdaT[1])):[0,0,0]),-1/dt);
          const side=row.shape.side,entry=hands.get(side)||{force:[0,0,0],normal:0,speed:0,slip:0,strongest:row};
          entry.force=add(entry.force,scale(impulse,1/dt));entry.normal+=row.lambdaN/(dt*dt);entry.speed=Math.max(entry.speed,row.speed);entry.slip=Math.max(entry.slip,row.slip);
          if(row.lambdaN>entry.strongest.lambdaN)entry.strongest=row;hands.set(side,entry);
        }
        for(const [side,entry]of hands){
          const row=entry.strongest;c.contactReactions[side]={force:entry.force,load:len(entry.force),inHandState:!!row.shape.body};
          const a={kind:row.shape.body?'hand':'arm',id:row.shape.body?.id??row.shape.key,side:+side,mat:row.shape.jaw?'rubber':'aluminium'},b={kind:'rope',id:c.key,mat:'fabric'},p=row.point.slice();
          c.contactTouches.push({a,b,force:entry.normal,slip:entry.slip,roll:0,p});
          if(entry.speed>.005&&(c.lastContact.get(side)==null||now-c.lastContact.get(side)>.06))c.contactEvents.push({type:'impact',t:now,force:entry.normal,impulse:entry.normal*dt,speed:entry.speed,p,a,b});
          c.lastContact.set(side,now);
        }
        for(const [key,t]of c.lastContact)if(now-t>1)c.lastContact.delete(key);
        // The next sweep must start after this step's shared rigid response,
        // at the same time level as the corrected rope node positions.
        previous.clear();for(const shape of handColliders(W))previous.set(shape.key,shape);
      },
    };
  }
  function loopGeometry(points,i,j,radius){
    const ps=points.slice(i,j+1);if(ps.length<7)return null;
    const center=scale(ps.reduce((s,p)=>add(s,p),[0,0,0]),1/ps.length);
    let normal=[0,0,0];for(let k=0;k<ps.length;k++)normal=add(normal,cross(sub(ps[k],center),sub(ps[(k+1)%ps.length],center)));
    const area=len(normal)/2;if(area<radius*radius*12)return null;normal=scale(normal,1/(2*area));
    const edge=sub(ps[1],ps[0]),u=sub(edge,scale(normal,dot(edge,normal))),U=scale(u,1/(len(u)||1)),V=cross(normal,U),project=p=>[dot(sub(p,center),U),dot(sub(p,center),V)];
    const polygon=ps.map(project),perimeter=ps.slice(1).reduce((s,p,k)=>s+len(sub(p,ps[k])),0)+len(sub(ps[0],ps.at(-1)));
    return {i,j,center,normal,polygon,perimeter,project};
  }
  function insideLoop(loop,p,clearance=0){
    const q=loop.project(p),poly=loop.polygon;let inside=false,nearest=Infinity;
    for(let k=0,l=poly.length-1;k<poly.length;l=k++){
      const a=poly[l],b=poly[k],dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy,t=den?clamp(((q[0]-a[0])*dx+(q[1]-a[1])*dy)/den):0;
      nearest=Math.min(nearest,Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy));
      if((a[1]>q[1])!==(b[1]>q[1])&&q[0]<(b[0]-a[0])*(q[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    return inside&&nearest>=clearance;
  }
  function observeKnot(rope,old,dt){
    const ps=rope.nodes.map(n=>n.p),state=rope.knot,r=rope.radius,N=ps.length;
    if(!state.loop){
      let best=null;
      for(let i=4;i<N-12;i++)for(let j=i+8;j<N-4;j++){
        if(len(sub(ps[i],ps[j]))>r*3.4)continue;const loop=loopGeometry(ps,i,j,r);
        if(loop&&loop.perimeter>.16&&(!best||loop.perimeter>best.perimeter))best=loop;
      }
      if(best){
        const same=state.candidate&&Math.abs(best.i-state.candidate.i)<3&&Math.abs(best.j-state.candidate.j)<3;
        state.loopTime=same?state.loopTime+dt:0;state.candidate=best;
        if(state.loopTime>=.08){state.loop={i:best.i,j:best.j};state.stage='thread';}
      }else{state.candidate=null;state.loopTime=0;}
      return;
    }
    const {i,j}=state.loop,loop=loopGeometry(ps,i,j,r),oldLoop=loopGeometry(old,i,j,r);
    if(!loop||!oldLoop||len(sub(ps[i],ps[j]))>r*6){state.loop=null;state.thread=null;state.stage='loop';state.tightTime=0;state.cinched=false;state.complete=false;return;}
    for(const end of [0,N-1]){
      const a=dot(sub(old[end],oldLoop.center),oldLoop.normal),b=dot(sub(ps[end],loop.center),loop.normal);
      if(a*b>0||Math.abs(a-b)<1e-7)continue;
      const p=mix(old[end],ps[end],Math.abs(a)/(Math.abs(a)+Math.abs(b)));
      if(!insideLoop(loop,p,2*r))continue;
      const direction=Math.sign(b-a);
      if(!state.thread&&rope.touched.size===2){state.thread={end,direction,perimeter:loop.perimeter};state.stage='cinch';}
      else if(state.thread&&(state.thread.end!==end||state.thread.direction!==direction)){state.thread=null;state.stage='thread';state.tightTime=0;state.cinched=false;state.complete=false;}
    }
    if(!state.thread)return;
    const shortened=loop.perimeter<state.thread.perimeter*.75,spread=len(sub(ps[0],ps.at(-1)))>.12,pulling=Object.values(rope.reactions).filter(x=>x.load>.08).length===2;
    state.tightTime=shortened&&spread&&pulling?state.tightTime+dt:0;
    if(state.tightTime>=.3){state.cinched=true;state.stage='release';}
    if(state.cinched&&!rope.pins.size&&rope.nodes.every(n=>len(n.v)<.08)){state.complete=true;state.stage='done';}
  }
  function rope(spec,table){
    const N=Math.max(25,Math.min(129,spec.resolution||49)),radius=spec.radius||.005,mass=spec.mass||.06,pins=new Map(),previous=new Map(),at=p=>add(table.t,mv(table.R,add(p,spec.at||[0,0,0])));
    // A broad S leaves both ends on the near half of the work surface.
    let seed=spec.points?.map(p=>at(p));
    if(!seed){const raw=Array.from({length:257},(_,i)=>{const t=i/256;return [.13*Math.sin(2*Math.PI*t),((spec.length||.9)*.58)*(t-.5),radius+.001];});const ds=[0];for(let i=1;i<raw.length;i++)ds.push(ds.at(-1)+len(sub(raw[i],raw[i-1])));const factor=(spec.length||.9)/ds.at(-1);for(const p of raw){p[0]*=factor;p[1]*=factor;}for(let i=0;i<ds.length;i++)ds[i]*=factor;seed=Array.from({length:N},(_,i)=>{const s=ds.at(-1)*i/(N-1);let k=0;while(k<ds.length-2&&ds[k+1]<s)k++;return at(mix(raw[k],raw[k+1],(s-ds[k])/(ds[k+1]-ds[k])));});}
    const initial=Array.from({length:N},(_,i)=>{const f=i*(seed.length-1)/(N-1),j=Math.min(seed.length-2,Math.floor(f));return mix(seed[j],seed[j+1],f-j);});
    const material=Material.create({...spec,length:spec.length||.9,mass},initial),weights=Array.from(material.invMass),contacts=Contact.create({...spec,radius,rest_lengths:material.restLengths}),grasp=Grasp.create(spec.grip||{});
    const c={kind:'rope',key:spec.key,label:spec.label,color:spec.color||'#6459d3',radius,boot:false,bend:1,pins,nodes:[],reactions:{},touched:new Set(),tension:0,selfContacts:0,restLength:material.length/(N-1),masses:Array.from(material.masses),material,padFriction:{static:grasp.muStatic,dynamic:grasp.muDynamic},contactCompliance:spec.contact_compliance??1e-6};
    c.reset=()=>{c.nodes=initial.map(p=>({p:p.slice(),v:[0,0,0]}));pins.clear();previous.clear();grasp.reset(c);contacts.reset();c.touched.clear();c.reactions={};c.contactReactions={};c.contactTouches=[];c.contactEvents=[];c.lastContact=new Map();c.tension=0;c.knot={stage:'loop',loop:null,candidate:null,loopTime:0,thread:null,tightTime:0,cinched:false,complete:false};};c.reset();
    c.step=(dt,W)=>{
      if(!(dt>0&&dt<=1/60))return;
      const old=c.nodes.map(n=>n.p.slice()),inv=weights.slice(),arena=Bodies.create(W,dt);
      material.begin(dt);
      const grip=grasp.begin(c,W,dt,inv,old,arena);
      c.nodes.forEach(n=>{n.v[2]-=9.81*dt;n.p=add(n.p,scale(n.v,dt));});
      const surface=contacts.begin(c.nodes,old,inv,dt,W,arena,material),robot=robotContacts(c,old,inv,W,dt,previous,arena);
      const iterations=Math.max(8,Math.min(80,spec.iterations||16));
      for(let it=0;it<iterations;it++){material.solve(c.nodes,inv,dt);robot.solve();grip.solve();surface.solve();}
      const environment=surface.finish();grip.finish();arena.commit();robot.commit();
      // Pad traction and its unilateral normal contacts share one physical
      // hand load. Objective evidence uses their vector sum; the shared arena
      // has already delivered that force once to the body and feedback state.
      for(const [side,reaction]of Object.entries(c.reactions)){
        reaction.force=add(reaction.force,c.contactReactions[side]?.force||[0,0,0]);
        reaction.load=len(reaction.force);
      }
      c.contactTouches.push(...environment.contacts.filter(contact=>contact.kind!=='self'));
      c.selfContacts=environment.selfContacts;c.tension=Math.max(0,...Object.values(c.reactions).map(r=>r.load));
      c.nodes.forEach((n,i)=>{n.v=scale(sub(n.p,old[i]),1/dt);});material.damp(c.nodes,inv,dt);
      c.diagnostics=material.diagnostics(c.nodes);
      if(c.nodes.some(n=>![...n.p,...n.v].every(Number.isFinite)))throw Error('Nonfinite rope state');
      observeKnot(c,old,dt);
    };
    return c;
  }
  return {rope,closest,crossing,selfContact,loopGeometry,insideLoop,observeKnot,handColliders,primitiveContact,sweepPrimitive,materialPoint};
});
