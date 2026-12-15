// Unilateral strand contacts with accumulated static/kinetic Coulomb friction.
// Position multipliers have units kg m; dividing by dt^2 gives contact force.
// No velocity multiplier is used: friction vanishes with the normal reaction.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./geometry-core.js'),require('./physics-core.js'));
  else root.RopeContact=factory(root.RoboMath,root.PhysicsCore);
})(globalThis,function(C,P){
  'use strict';
  const add=C.add,sub=C.sub,mv=C.mulv,len=C.norm,scale=(a,s)=>a.map(v=>v*s),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],mix=(a,b,t)=>add(a,scale(sub(b,a),t));
  const clamp=x=>Math.max(0,Math.min(1,x)),I=[1,0,0,0,1,0,0,0,1];
  function closest(a,b,c,d){
    const u=sub(b,a),v=sub(d,c),w=sub(a,c),A=dot(u,u),B=dot(u,v),D=dot(v,v),E=dot(u,w),F=dot(v,w),den=A*D-B*B;
    let s=A>1e-18?clamp(den>1e-18?(B*F-D*E)/den:-E/A):0;
    if(den<=1e-18&&A>1e-18&&D>1e-18){const c0=dot(sub(c,a),u)/A,d0=dot(sub(d,a),u)/A,lo=Math.max(0,Math.min(c0,d0)),hi=Math.min(1,Math.max(c0,d0));if(lo<=hi)s=(lo+hi)/2;}
    let t=D>1e-18?clamp((B*s+F)/D):0;
    s=A>1e-18?clamp((B*t-E)/A):0;t=D>1e-18?clamp((B*s+F)/D):0;
    const p=mix(a,b,s),q=mix(c,d,t),delta=sub(p,q);
    return {s,t,p,q,delta,distance:len(delta)};
  }
  function sweptSegments(a0,b0,c0,d0,a1,b1,c1,d1,separation){
    const speed=Math.max(len(sub(a1,a0)),len(sub(b1,b0)))+Math.max(len(sub(c1,c0)),len(sub(d1,d0)));
    let t=0,last=null;
    for(let i=0;i<64;i++){
      const q=closest(mix(a0,a1,t),mix(b0,b1,t),mix(c0,c1,t),mix(d0,d1,t));last={...q,time:t};
      if(q.distance<=separation+1e-7)return last;
      if(speed<1e-15)return null;t+=Math.max(1e-8,(q.distance-separation)*.9/speed);if(t>1)return null;
    }
    // Exhaustion does not certify free space. Retain the last checked witness.
    return {...last,limited:true};
  }
  function coefficients(value,fallback){
    if(Number.isFinite(value))return {static:Math.max(0,value),dynamic:Math.max(0,value)};
    const s=Number.isFinite(value?.static)?Math.max(0,value.static):fallback.static,k=Number.isFinite(value?.dynamic)?Math.max(0,value.dynamic):fallback.dynamic;
    return {static:s,dynamic:Math.min(s,k)};
  }
  const tangentFrame=n=>{const seed=Math.abs(n[0])<.8?[1,0,0]:[0,1,0],u=cross(n,seed),t1=scale(u,1/len(u));return [t1,cross(n,t1)];};
  function frictionProjection(candidate,K,cap){
    const length=Math.hypot(...candidate);if(length<=cap)return candidate;if(!(cap>0))return [0,0];
    const [aa,bb,ab]=K,bx=aa*candidate[0]+ab*candidate[1],by=ab*candidate[0]+bb*candidate[1];
    // The disk is Euclidean in force space, but mobility can be anisotropic.
    // A K-metric projection makes the dynamic impulse oppose the FINAL slip.
    const at=beta=>{const a=aa+beta,b=bb+beta,det=a*b-ab*ab;return [(b*bx-ab*by)/det,(a*by-ab*bx)/det];};
    let lo=0,hi=(aa+bb)*(length/cap-1),out=at(hi);
    for(let i=0;i<36;i++){const beta=(lo+hi)/2,q=at(beta);if(Math.hypot(...q)>cap)lo=beta;else{hi=beta;out=q;}}
    return out;
  }
  function invert3(A,b){
    const [a,c,d,e,f,g,h,i,j]=A,aa=f*j-g*i,bb=d*i-c*j,cc=c*g-d*f,det=a*aa+e*bb+h*cc;
    if(Math.abs(det)<1e-24){
      // Collinear strand witnesses have no inertia about their own axis. The
      // torque lies in the remaining range; a symmetric pseudoinverse handles it.
      const M=[A.slice(0,3),A.slice(3,6),A.slice(6,9)],V=[[1,0,0],[0,1,0],[0,0,1]];
      for(let iteration=0;iteration<12;iteration++){
        let p=0,q=1;for(const [i,j]of [[0,2],[1,2]])if(Math.abs(M[i][j])>Math.abs(M[p][q])){p=i;q=j;}
        if(Math.abs(M[p][q])<1e-20)break;
        const angle=.5*Math.atan2(2*M[p][q],M[q][q]-M[p][p]),s=Math.sin(angle),c=Math.cos(angle);
        for(let i=0;i<3;i++){const a=M[i][p],d=M[i][q];M[i][p]=c*a-s*d;M[i][q]=s*a+c*d;}
        for(let i=0;i<3;i++){const a=M[p][i],d=M[q][i];M[p][i]=c*a-s*d;M[q][i]=s*a+c*d;const x=V[i][p],y=V[i][q];V[i][p]=c*x-s*y;V[i][q]=s*x+c*y;}
      }
      const out=[0,0,0],limit=Math.max(...M.map((r,i)=>Math.abs(r[i])))*1e-12;
      for(let k=0;k<3;k++)if(M[k][k]>limit){const axis=V.map(r=>r[k]),weight=dot(axis,b)/M[k][k];for(let i=0;i<3;i++)out[i]+=axis[i]*weight;}
      return out;
    }
    return [(aa*b[0]+bb*b[1]+cc*b[2])/det,((g*h-e*j)*b[0]+(a*j-d*h)*b[1]+(d*e-a*g)*b[2])/det,((e*i-f*h)*b[0]+(c*h-a*i)*b[1]+(a*f-c*e)*b[2])/det];
  }
  // An unframed centreline has no separate spin inertia. Project contact
  // gradients off global rigid-motion modes, so its internal friction cannot
  // remove linear/angular momentum from a freely moving pair of strands.
  function internalGradient(ids,weights,axis,old,invMass=null){
    if(invMass&&ids.some(i=>invMass[i]===0))return weights.map(w=>scale(axis,w));
    const masses=ids.map(i=>invMass?1/invMass[i]:1),total=masses.reduce((a,b)=>a+b,0),points=ids.map(i=>old[i]),center=scale(points.reduce((sum,p,i)=>add(sum,scale(p,masses[i])),[0,0,0]),1/total),r=points.map(p=>sub(p,center));
    const gradients=weights.map(w=>scale(axis,w)),torque=gradients.reduce((s,g,i)=>add(s,cross(r[i],g)),[0,0,0]),M=Array(9).fill(0);
    for(let i=0;i<r.length;i++){const p=r[i],rr=dot(p,p);for(let a=0;a<3;a++)for(let b=0;b<3;b++)M[3*a+b]+=masses[i]*((a===b?rr:0)-p[a]*p[b]);}
    const omega=invert3(M,torque);return gradients.map((g,i)=>sub(g,scale(cross(omega,r[i]),masses[i])));
  }
  function shapeContact(shape,a,b,radius){
    if(shape.type==='box'){const q=P.boxCapsule(shape,a,b,radius);return {distance:q.dist,u:q.u,n:scale(q.n,-1),point:q.p};}
    if(shape.type==='sphere'){
      const q=closest(a,b,shape.t,shape.t),n=q.distance>1e-12?scale(q.delta,1/q.distance):[0,0,1];return {distance:q.distance-shape.r-radius,u:q.s,n,point:add(shape.t,scale(n,shape.r))};
    }
    // The signed distance of a convex capped cylinder along a segment is
    // minimized with a bounded 1-D search, including both endpoint witnesses.
    const at=u=>mix(a,b,u),local=p=>mv(C.tr3(shape.R),sub(p,shape.t)),piece={type:'cylinder',p:[0,0,0],r:shape.r,h:shape.h};
    const distance=u=>P.pieceDistance(local(at(u)),piece);let lo=0,hi=1;
    for(let i=0;i<24;i++){const u=(2*lo+hi)/3,v=(lo+2*hi)/3;if(distance(u)<distance(v))hi=v;else lo=u;}
    let u=(lo+hi)/2;for(const end of [0,1])if(distance(end)<distance(u))u=end;
    const p=at(u),q=local(p),radial=Math.hypot(q[0],q[1]),outsideR=radial-shape.r,outsideZ=Math.abs(q[2])-shape.h;
    let normal;if(outsideR>0&&outsideZ>0)normal=[q[0]/(radial||1)*outsideR,q[1]/(radial||1)*outsideR,Math.sign(q[2])*outsideZ];else normal=outsideR>outsideZ?[q[0]/(radial||1),q[1]/(radial||1),0]:[0,0,Math.sign(q[2])||1];
    normal=scale(normal,1/(len(normal)||1));const n=mv(shape.R,normal),d=distance(u);return {distance:d-radius,u,n,point:sub(p,scale(n,d))};
  }
  function sweepShape(shape,a0,b0,a1,b1,radius){
    const speed=Math.max(len(sub(a1,a0)),len(sub(b1,b0)));let t=0,last=null;
    for(let k=0;k<64;k++){
      const q=shapeContact(shape,mix(a0,a1,t),mix(b0,b1,t),radius);last={...q,time:t};if(q.distance<=1e-7)return last;
      if(speed<1e-15)return null;t+=Math.max(1e-8,q.distance*.9/speed);if(t>1)return null;
    }return {...last,limited:true};
  }
  function bounds(shape){
    const h=shape.type==='sphere'?[shape.r,shape.r,shape.r]:[0,1,2].map(k=>(shape.type==='cylinder'?[shape.r,shape.r,shape.h]:shape.h).reduce((s,v,j)=>s+Math.abs(shape.R[k*3+j])*v,0));
    return {lo:sub(shape.t,h),hi:add(shape.t,h)};
  }
  function create(spec={}){
    const radius=spec.radius??.005,normalCompliance=spec.normal_compliance??0,margin=spec.margin??Math.min(.002,radius*.25);
    if(!(Number.isFinite(radius)&&radius>0&&Number.isFinite(normalCompliance)&&normalCompliance>=0&&Number.isFinite(margin)&&margin>=0))throw Error('Invalid rope contact dimensions or compliance');
    const selfMu=coefficients(spec.self_friction??spec.friction,{static:.5,dynamic:.35}),surfaceMu=coefficients(spec.table_friction??spec.friction,{static:.45,dynamic:.3});
    const restLengths=spec.rest_lengths==null?null:Array.from(spec.rest_lengths);
    if(restLengths&&restLengths.some(length=>!(Number.isFinite(length)&&length>0)))throw Error('Invalid rope rest material lengths');
    const memory=new Map();let sequence=0,materialArc=null;
    function begin(nodes,old,invMass,dt,W={},arena=null,material=null){
      if(!(dt>0&&Number.isFinite(dt)))throw Error('Rope contact needs a positive timestep');
      if(!arena&&(W.bodies||[]).some(body=>!body.fixed))throw Error('Dynamic rope contacts require the shared rigid response');
      if(restLengths&&restLengths.length!==nodes.length-1)throw Error('Rope contact material lengths do not match its nodes');
      if(!materialArc||materialArc.length!==nodes.length){materialArc=new Float64Array(nodes.length);for(let i=1;i<nodes.length;i++)materialArc[i]=materialArc[i-1]+(restLengths?restLengths[i-1]:len(sub(old[i],old[i-1])));}
      let elastic=null,elasticVersion=0;
      const rows=[],keys=new Set(),byKey=new Map(),step=++sequence,forces=nodes.map(()=>[0,0,0]),alpha=normalCompliance/(dt*dt);let iteration=0;
      const shapes=[];
      if(W.tableBox)shapes.push({...W.tableBox,type:'box',key:'table',body:null,mat:'wood'});
      for(const body of W.bodies||[]){
        const pose=W.poseOf?W.poseOf(body):{R:body.R||I,t:body.t};
        if(body.kind==='ball')shapes.push({type:'sphere',t:body.t,r:P.BALL.r,key:'prop'+body.id,body,mat:body.mat});
        else for(const [i,piece]of (body.pieces||[]).entries())if(!piece.visual){const R=C.mul3(pose.R,piece.R||I),t=add(pose.t,mv(pose.R,piece.p));shapes.push({...piece,R,t,key:'prop'+body.id+':'+i,body,mat:body.mat});}
      }
      for(const shape of shapes)shape.bounds=bounds(shape);
      const addRow=row=>{if(keys.has(row.key))return;keys.add(row.key);row.lambdaN=0;row.lambdaT=[0,0];row.stick=true;row.slip=0;row.tangent=tangentFrame(row.n);
        // A centreline has no independent axial spin inertia. Transfer the
        // response at its common material witness, not at a second offset point
        // that would introduce an unrepresented friction couple.
        if(row.body){row.reactionPoint=row.ids.reduce((s,id,k)=>add(s,scale(old[id],row.weights[k])),[0,0,0]);
          const token=arena.response(row.body);row.prescribedMotion=scale(add(token.velocity,cross(token.angularVelocity,sub(row.reactionPoint,token.position))),dt);}
        if(row.kind==='surface'&&row.shape?.key==='table'&&row.ids.length===1){const n=mv(C.tr3(row.shape.R),row.n);let axis=0;for(let k=1;k<3;k++)if(Math.abs(n[k])>Math.abs(n[axis]))axis=k;if(Math.abs(n[axis])>1-1e-10)row.planeFace=2*axis+(n[axis]>0?1:0);}
        rows.push(row);byKey.set(row.key,row);};
      const selfLo=new Float64Array(3*(nodes.length-1)),selfHi=new Float64Array(selfLo.length);
      function selfRows(){
        const M=nodes.length-1,pad=2*radius+margin,sceneLo=[Infinity,Infinity,Infinity],sceneHi=[-Infinity,-Infinity,-Infinity];
        for(let i=0;i<M;i++)for(let k=0;k<3;k++){
          const lo=Math.min(nodes[i].p[k],nodes[i+1].p[k],old[i][k],old[i+1][k]),hi=Math.max(nodes[i].p[k],nodes[i+1].p[k],old[i][k],old[i+1][k]);
          selfLo[3*i+k]=lo;selfHi[3*i+k]=hi;sceneLo[k]=Math.min(sceneLo[k],lo);sceneHi[k]=Math.max(sceneHi[k],hi);
        }
        let axis=0;for(let k=1;k<3;k++)if(sceneHi[k]-sceneLo[k]>sceneHi[axis]-sceneLo[axis])axis=k;
        const order=Array.from({length:M},(_,i)=>i).sort((a,b)=>selfLo[3*a+axis]-selfLo[3*b+axis]||a-b),active=[],pairs=[];
        for(const current of order){
          let count=0;for(const prior of active)if(selfHi[3*prior+axis]+pad>=selfLo[3*current+axis])active[count++]=prior;active.length=count;
          for(const prior of active){
            const i=Math.min(prior,current),j=Math.max(prior,current);if(j<=i+1||materialArc[j]-materialArc[i+1]<2*radius-1e-10)continue;
            let overlaps=true;for(let k=0;k<3;k++)if(selfLo[3*i+k]>selfHi[3*j+k]+pad||selfLo[3*j+k]>selfHi[3*i+k]+pad){overlaps=false;break;}
            if(overlaps)pairs.push(i*M+j);
          }
          active.push(current);
        }
        // Broadphase discovery order must not change the nonlinear solve order.
        pairs.sort((a,b)=>a-b);
        for(const pair of pairs){
          const i=Math.floor(pair/M),j=pair%M,a=nodes[i].p,b=nodes[i+1].p,c=nodes[j].p,d=nodes[j+1].p;
          const key='self:'+i+':'+j;if(keys.has(key))continue;
          let q=closest(a,b,c,d),sweep=null;if(q.distance>2*radius+margin)sweep=sweptSegments(old[i],old[i+1],old[j],old[j+1],a,b,c,d,2*radius);
          if(q.distance>2*radius+margin&&!sweep)continue;
          if(sweep)q={...q,s:sweep.s,t:sweep.t};
          const cached=memory.get(key),valid=cached?.stick&&len(sub(mix(a,b,cached.u),mix(c,d,cached.v)))<=2*radius+2*margin,u=valid?cached.u:q.s,v=valid?cached.v:q.t;
          const previous=sub(mix(old[i],old[i+1],u),mix(old[j],old[j+1],v));
          let n=sweep?.distance>1e-12?scale(sweep.delta,1/sweep.distance):len(previous)>1e-12?scale(previous,1/len(previous)):q.distance>1e-12?scale(q.delta,1/q.distance):[0,0,1];
          if(dot(n,previous)<0)n=scale(n,-1);
          addRow({key,kind:'self',ids:[i,i+1,j,j+1],weights:[1-u,u,-(1-v),-v],u,v,n,separation:2*radius,mu:selfMu});
        }
      }
      function environmentWitness(shape,a,b,a0,b0){
        let q=shapeContact(shape,a,b,radius),hit=null;
        if(q.distance>margin)hit=sweepShape(shape,a0,b0,a,b,radius);
        else{
          // A deeply pushed point can be nearer the underside of a finite
          // tabletop while it is still inside it. The entering side, rather
          // than that final nearest face, owns the unilateral contact.
          const before=shapeContact(shape,a0,b0,radius);
          if(before.distance>=-1e-7&&dot(before.n,q.n)<.5)hit=sweepShape(shape,a0,b0,a,b,radius);
        }
        if(hit){const distance=dot(sub(mix(a,b,hit.u),hit.point),hit.n)-radius;if(q.distance>margin||distance<q.distance)q=hit;}
        return q.distance<=margin||hit?q:null;
      }
      function environmentRows(){
        for(const shape of shapes){
          const overlaps=(a,b,c=a,d=b)=>{for(let k=0;k<3;k++)if(Math.min(a[k],b[k],c[k],d[k])>shape.bounds.hi[k]+radius+margin||Math.max(a[k],b[k],c[k],d[k])<shape.bounds.lo[k]-radius-margin)return false;return true;};
          for(let i=0;i<nodes.length;i++){
            const key=shape.key+':node:'+i;if(keys.has(key)||!overlaps(nodes[i].p,old[i]))continue;
            const q=environmentWitness(shape,nodes[i].p,nodes[i].p,old[i],old[i]);if(!q)continue;
            addRow({key,kind:'surface',ids:[i],weights:[1],n:q.n,point:q.point,separation:radius,shape,body:shape.body,mu:surfaceMu});
          }
          for(let i=0;i<nodes.length-1;i++){
            const key=shape.key+':edge:'+i;if(keys.has(key))continue;
            const first=byKey.get(shape.key+':node:'+i),second=byKey.get(shape.key+':node:'+(i+1));
            // Endpoints on one supporting plane also keep the whole segment
            // outside a convex shape. This avoids repeating a capsule query
            // for every supported segment at every contact iteration.
            if(first&&second&&dot(first.n,second.n)>1-1e-10&&Math.abs(dot(sub(first.point,second.point),first.n))<1e-10)continue;
            if(!overlaps(nodes[i].p,nodes[i+1].p,old[i],old[i+1]))continue;
            const a=nodes[i].p,b=nodes[i+1].p,q=environmentWitness(shape,a,b,old[i],old[i+1]);if(!q)continue;
            if(q.u<=1e-6||q.u>=1-1e-6)continue; // Endpoint rows already own these witnesses.
            addRow({key,kind:'surface',ids:[i,i+1],weights:[1-q.u,q.u],n:q.n,point:q.point,separation:radius,shape,body:shape.body,mu:surfaceMu});
          }
        }
        // A plane witness at every node carries the proper lumped mass. Unlike
        // segment contacts it cannot leave a long straight supported span free.
        for(let i=0;i<nodes.length;i++){
          if(Number.isFinite(W.floorZ)&&Math.min(nodes[i].p[2],old[i][2])-radius<=W.floorZ+margin)addRow({key:'floor:'+i,kind:'surface',ids:[i],weights:[1],n:[0,0,1],point:[nodes[i].p[0],nodes[i].p[1],W.floorZ],separation:radius,mu:surfaceMu});
        }
      }
      const point=row=>row.ids.reduce((p,id,k)=>add(p,scale(nodes[id].p,row.weights[k])),[0,0,0]);
      function gradient(row,axis){return row.kind==='self'?internalGradient(row.ids,row.weights,axis,old,invMass):row.weights.map(w=>scale(axis,w));}
      const bodyShift=row=>row.body&&arena?arena.displacement(row.body,row.reactionPoint):[0,0,0];
      const mobility=(row,axis)=>row.body&&arena?arena.mobility(row.body,row.reactionPoint,axis):0;
      function apply(row,gradients,multiplier,axis,response=null){
        if(multiplier===0)return;
        if(response)response.apply(multiplier);
        for(let k=0;k<row.ids.length;k++){const id=row.ids[k],change=scale(gradients[k],multiplier);if(!response)nodes[id].p=add(nodes[id].p,scale(change,invMass[id]));forces[id]=add(forces[id],scale(change,1/(dt*dt)));}
        if(row.body&&arena)arena.add(row.body,scale(axis,-multiplier),row.reactionPoint);
      }
      function solveStaticNode(row){
        const id=row.ids[0],w=invMass[id];if(w+alpha<1e-18)return;
        const p=nodes[id].p,n=row.n,Cn=(p[0]-row.point[0])*n[0]+(p[1]-row.point[1])*n[1]+(p[2]-row.point[2])*n[2]-radius;
        const next=Math.max(0,row.lambdaN+(-Cn-alpha*row.lambdaN)/(w+alpha)),delta=next-row.lambdaN;row.lambdaN=next;
        if(Math.abs(delta)>1e-20)for(let k=0;k<3;k++){p[k]+=w*n[k]*delta;forces[id][k]+=n[k]*delta/(dt*dt);}
        if(w===0||row.lambdaN<=1e-18&&row.lambdaT[0]===0&&row.lambdaT[1]===0)return;
        const t=row.tangent,d0=p[0]-old[id][0],d1=p[1]-old[id][1],d2=p[2]-old[id][2],x=t[0][0]*d0+t[0][1]*d1+t[0][2]*d2,y=t[1][0]*d0+t[1][1]*d1+t[1][2]*d2;
        let a=row.lambdaT[0]-x/w,b=row.lambdaT[1]-y/w,L=Math.hypot(a,b);row.stick=L<=row.mu.static*row.lambdaN+1e-15;
        const cap=(row.stick?row.mu.static:row.mu.dynamic)*row.lambdaN;if(L>cap&&L>0){a*=cap/L;b*=cap/L;}
        const da=a-row.lambdaT[0],db=b-row.lambdaT[1];row.lambdaT[0]=a;row.lambdaT[1]=b;row.slip=Math.hypot(x,y)/dt;
        if(Math.abs(da)+Math.abs(db)>1e-20)for(let k=0;k<3;k++){const change=t[0][k]*da+t[1][k]*db;p[k]+=w*change;forces[id][k]+=change/(dt*dt);}
      }
      function solveRow(row,tangentOnly=false){
        const conditioned=elastic&&(row.kind==='surface'||elastic.gradientResponse);
        const relative=row.kind==='self'?point(row):sub(point(row),add(row.point,bodyShift(row))),normalGap=dot(relative,row.n)-row.separation;
        if(row.lambdaN===0&&row.lambdaT[0]===0&&row.lambdaT[1]===0&&normalGap>=0)return;
        if(!conditioned&&row.kind==='surface'&&row.ids.length===1&&(!row.body||row.body.fixed)){solveStaticNode(row);return;}
        if(conditioned&&row.elasticVersion!==elasticVersion){row.rn=null;row.rt=null;row.den=undefined;row.K=null;row.elasticVersion=elasticVersion;}
        if(conditioned&&!tangentOnly&&!row.rn){row.rn=row.kind==='self'?elastic.gradientResponse(row.ids,gradient(row,row.n)):elastic.response(row.ids,row.weights,row.n);row.den=undefined;}
        const gn=row.gn||(row.gn=gradient(row,row.n)),den=row.den??(row.den=(row.rn?row.rn.mobility:gn.reduce((v,g,k)=>v+invMass[row.ids[k]]*dot(g,g),0))+mobility(row,row.n));
        if(den+alpha<1e-18)return;
        if(!tangentOnly){const next=Math.max(0,row.lambdaN+(-normalGap-alpha*row.lambdaN)/(den+alpha)),delta=next-row.lambdaN;row.lambdaN=next;apply(row,gn,delta,row.n,row.rn);}
        if(row.lambdaN<=1e-18&&Math.hypot(...row.lambdaT)===0)return;
        const g=row.gt||(row.gt=row.tangent.map(axis=>gradient(row,axis))),motion=row.ids.map(id=>sub(nodes[id].p,old[id]));
        if(conditioned&&!row.rt)row.rt=row.tangent.map((axis,k)=>row.kind==='self'?elastic.gradientResponse(row.ids,g[k]):elastic.response(row.ids,row.weights,axis));
        const relativeMotion=g.map(gradients=>gradients.reduce((v,gi,k)=>v+dot(gi,motion[k]),0));
        if(row.body&&arena){const shift=add(bodyShift(row),row.prescribedMotion);for(let a=0;a<2;a++)relativeMotion[a]-=dot(shift,row.tangent[a]);}
        const K=(a,b)=>g[a].reduce((v,gi,k)=>v+(row.rt?dot(gi,row.rt[b].displacements[row.ids[k]]):invMass[row.ids[k]]*dot(gi,g[b][k])),0)+(row.body&&arena?(arena.crossMobility?arena.crossMobility(row.body,row.reactionPoint,row.tangent[a],row.reactionPoint,row.tangent[b]):a===b?mobility(row,row.tangent[a]):0):0);
        const matrix=row.K||(row.K=[K(0,0),K(1,1),K(0,1)]),[aa,bb,ab]=matrix,det=aa*bb-ab*ab;
        if(det<1e-24)return;
        const correction=[(-bb*relativeMotion[0]+ab*relativeMotion[1])/det,(ab*relativeMotion[0]-aa*relativeMotion[1])/det],candidate=row.lambdaT.map((v,k)=>v+correction[k]),L=Math.hypot(...candidate);
        row.stick=L<=row.mu.static*row.lambdaN+1e-15;
        const cap=(row.stick?row.mu.static:row.mu.dynamic)*row.lambdaN,nextT=frictionProjection(candidate,matrix,cap);
        for(let k=0;k<2;k++){const dl=nextT[k]-row.lambdaT[k];apply(row,g[k],dl,row.tangent[k],row.rt?.[k]);}row.lambdaT=nextT;
        row.slip=Math.hypot(...relativeMotion)/dt;
      }
      function planeContacts(){
        const groups=Array.from({length:6},()=>[]);for(const row of rows)if(row.planeFace!=null)groups[row.planeFace].push(row);
        let selected=groups[0];for(const group of groups)if(group.length>selected.length)selected=group;return selected;
      }
      function planeSupport(selected=planeContacts()){
        if(alpha!==0||!elastic?.displacementResponse)return null;
        const shape=shapes.find(shape=>shape.key==='table');if(!shape)return null;
        const candidates=selected;if(!candidates.length)return null;
        const n=candidates[0].n,plane=dot(candidates[0].point,n),state=new Map();
        const inverse=C.tr3(shape.R),localNormal=mv(inverse,n);let face=0;for(let k=1;k<3;k++)if(Math.abs(localNormal[k])>Math.abs(localNormal[face]))face=k;
        const origin=mv(inverse,shape.t),onFace=p=>{for(let k=0;k<3;k++)if(k!==face&&Math.abs(inverse[3*k]*p[0]+inverse[3*k+1]*p[1]+inverse[3*k+2]*p[2]-origin[k])>shape.h[k]+1e-10)return false;return true;};
        if(Math.abs(localNormal[face])<1-1e-10)return null;
        for(const row of candidates){
          if(dot(row.n,n)<1-1e-10||Math.abs(dot(row.point,n)-plane)>1e-10)continue;
          const id=row.ids[0];
          if(!row.staticTarget){row.staticTarget=add(old[id],scale(n,radius-dot(sub(old[id],row.point),n)));row.targetValid=onFace(row.staticTarget);}
          if(!onFace(nodes[id].p))continue;
          state.set(row,row.targetValid&&row.stick?'static':'normal');
        }
        for(let attempt=0;attempt<12&&state.size;attempt++){
          const ids=[],normals=new Map(),delta=nodes.map(()=>[0,0,0]);
          for(const [row,mode]of state){const id=row.ids[0];if(mode==='static'){ids.push(id);delta[id]=sub(row.staticTarget,nodes[id].p);}else{normals.set(id,n);delta[id]=scale(n,radius-dot(sub(nodes[id].p,row.point),n));}}
          const response=elastic.displacementResponse(delta,ids,normals),trial=new Map();let changed=false;
          for(const [row,mode]of state){
            const id=row.ids[0],f=response.impulses[id],a=row.tangent[0],b=row.tangent[1],x=f[0]+row.n[0]*row.lambdaN+a[0]*row.lambdaT[0]+b[0]*row.lambdaT[1],y=f[1]+row.n[1]*row.lambdaN+a[1]*row.lambdaT[0]+b[1]*row.lambdaT[1],z=f[2]+row.n[2]*row.lambdaN+a[2]*row.lambdaT[0]+b[2]*row.lambdaT[1],normal=x*row.n[0]+y*row.n[1]+z*row.n[2],tangent=[x*a[0]+y*a[1]+z*a[2],x*b[0]+y*b[1]+z*b[2]];
            if(normal<0){
              // A separating point cannot pull against its support. Release its
              // previous incremental wrench through the same elastic operator.
              const axes=[row.n,...row.tangent],amounts=[row.lambdaN,...row.lambdaT];
              for(let a=0;a<3;a++)if(amounts[a])apply(row,gradient(row,axes[a]),-amounts[a],axes[a],elastic.response(row.ids,row.weights,axes[a]));
              row.lambdaN=0;row.lambdaT=[0,0];state.delete(row);changed=true;continue;
            }
            if(mode==='static'&&Math.hypot(...tangent)>row.mu.static*normal+1e-16){state.set(row,'normal');changed=true;continue;}
            trial.set(row,{normal,tangent});
          }
          if(changed)continue;
          const positions=nodes.map((node,id)=>add(node.p,response.displacements[id]));let clear=true;
          for(let id=0;id<nodes.length-1;id++)if(dot(positions[id],n)<plane+radius-1e-10||dot(positions[id+1],n)<plane+radius-1e-10){
            const before=shapeContact(shape,nodes[id].p,nodes[id+1].p,radius).distance,after=shapeContact(shape,positions[id],positions[id+1],radius).distance;
            if(after<Math.min(0,before)-1e-10){clear=false;break;}
          }
          if(!clear)return null;
          response.apply();const sticking=new Set(),normalOnly=new Set();
          for(const [row,mode]of state){
            const value=trial.get(row),id=row.ids[0];row.lambdaN=value.normal;row.lambdaT=value.tangent;row.stick=mode==='static';row.slip=0;
            (mode==='static'?sticking:normalOnly).add(row);forces[id]=add(forces[id],scale(response.impulses[id],1/(dt*dt)));
          }
          return {sticking,normalOnly};
        }
        return null;
      }
      function solve(){
        if(iteration++%4===0)selfRows();
        if(material?.freezeResponse&&rows.some(row=>row.kind==='self')){elastic=material.freezeResponse(nodes,invMass,dt);elasticVersion++;}
        for(const row of rows)if(row.kind==='self')solveRow(row);
        if(material?.freezeResponse){elastic=material.freezeResponse(nodes,invMass,dt);elasticVersion++;}
        // Other constraints and newly discovered strand pairs can enter a
        // support late in the iteration. Refresh after their corrections and
        // always solve finite surfaces last, keeping their actual multipliers.
        environmentRows();
        const plane=new Set(elastic?planeContacts():[]);
        for(const row of rows)if(row.kind==='surface'){
          if(plane.has(row)){if(!row.stick)solveRow(row,true);}
          else solveRow(row);
        }
        environmentRows();
        let finalSupport=planeSupport();
        if(!finalSupport&&plane.size){for(const row of plane)solveRow(row);finalSupport=planeSupport();}
        // Tangential reactions change coupled normal loads. Recover those loads
        // jointly, then repeat only when their actual Coulomb disks changed.
        for(let pass=0;pass<4&&finalSupport;pass++){
          let corrected=false;for(const row of finalSupport.normalOnly)if(Math.hypot(...row.lambdaT)>row.mu.static*row.lambdaN+1e-14){solveRow(row,true);corrected=true;}
          if(!corrected)break;finalSupport=planeSupport();
        }
        // Retain hard support after nonlocal elastic friction moved another
        // witness. This is a solved unilateral normal multiplier, with its
        // recorded reaction, rather than a geometric/render height override.
        if(elastic&&alpha===0)for(const row of rows)if(row.kind==='surface'&&(!row.body||row.body.fixed)&&!finalSupport?.sticking.has(row)&&!finalSupport?.normalOnly.has(row)){
          const p=row.ids.length===1?nodes[row.ids[0]].p:point(row),Cn=(p[0]-row.point[0])*row.n[0]+(p[1]-row.point[1])*row.n[1]+(p[2]-row.point[2])*row.n[2]-row.separation;if(Cn>=-1e-12)continue;
          const g=gradient(row,row.n),den=g.reduce((s,v,k)=>s+invMass[row.ids[k]]*dot(v,v),0);if(den<=0)continue;
          const delta=-Cn/den;row.lambdaN+=delta;apply(row,g,delta,row.n);
        }
      }
      function finish(){
        for(const row of rows)if(row.kind==='self'&&row.lambdaN>0)memory.set(row.key,{u:row.u,v:row.v,stick:row.stick,step});
        for(const [key,value]of memory)if(value.step!==step)memory.delete(key);
        const contacts=rows.filter(row=>row.lambdaN>1e-15).map(row=>({key:row.key,kind:row.kind,normal:row.n.slice(),normalLambda:row.lambdaN,tangentLambda:row.lambdaT.slice(),force:row.lambdaN/(dt*dt),frictionForce:Math.hypot(...row.lambdaT)/(dt*dt),stick:row.stick,slip:row.stick?0:row.slip,p:row.kind==='self'?scale(add(mix(nodes[row.ids[0]].p,nodes[row.ids[1]].p,row.u),mix(nodes[row.ids[2]].p,nodes[row.ids[3]].p,row.v)),.5):row.point,a:{kind:'rope',id:spec.key||'rope',mat:'fabric'},b:{kind:row.kind==='self'?'rope':row.body?.kind||'table',id:row.body?.id,mat:row.body?.mat||'wood'},roll:0}));
        return {contacts,forces,selfContacts:contacts.filter(c=>c.kind==='self').length};
      }
      return {solve,finish,rows};
    }
    return {begin,reset(){memory.clear();sequence=0;materialArc=null;}};
  }
  return {create,closest,sweptSegments,internalGradient,shapeContact,frictionProjection};
});
