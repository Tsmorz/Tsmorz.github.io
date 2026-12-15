// Isotropic rope centreline in SI units. EA is axial stiffness (N), EI is
// bending stiffness (N m²); damping values are Kelvin–Voigt retardation times (s).
// XPBD multipliers follow Macklin et al., https://mmacklin.com/xpbd.pdf.
// Turning-angle energy converges to the isotropic rod curvature energy as the
// segment length decreases. It has no preferred world axis or remembered S shape.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.RopeMaterial=factory();
})(globalThis,function(){
  'use strict';
  const positive=(value,fallback)=>Number.isFinite(value)&&value>0?value:fallback;
  const nonnegative=(value,fallback)=>Number.isFinite(value)&&value>=0?value:fallback;
  const point=node=>node.p||node;
  function geometry(nodes,i,g){
    const a=point(nodes[i]),b=point(nodes[i+1]),c=point(nodes[i+2]);
    const x0=b[0]-a[0],x1=b[1]-a[1],x2=b[2]-a[2],y0=c[0]-b[0],y1=c[1]-b[1],y2=c[2]-b[2];
    const l0=Math.hypot(x0,x1,x2),l1=Math.hypot(y0,y1,y2);
    if(l0<1e-12||l1<1e-12){g.fill(0);return 0;}
    const a0=x0/l0,a1=x1/l0,a2=x2/l0,b0=y0/l1,b1=y1/l1,b2=y2/l1;
    const cos=Math.max(-1,Math.min(1,a0*b0+a1*b1+a2*b2));
    const s0=a1*b2-a2*b1,s1=a2*b0-a0*b2,s2=a0*b1-a1*b0,sin=Math.hypot(s0,s1,s2),angle=Math.atan2(sin,cos);
    // At a perfectly straight or exactly doubled-back collinear configuration,
    // the angle has no distinguished bend plane. Do not invent a world axis.
    if(sin<1e-10){g.fill(0);return angle;}
    const u0=(b0-cos*a0)/(l0*sin),u1=(b1-cos*a1)/(l0*sin),u2=(b2-cos*a2)/(l0*sin);
    const v0=-(a0-cos*b0)/(l1*sin),v1=-(a1-cos*b1)/(l1*sin),v2=-(a2-cos*b2)/(l1*sin);
    g[0]=u0;g[1]=u1;g[2]=u2;g[3]=-u0-v0;g[4]=-u1-v1;g[5]=-u2-v2;g[6]=v0;g[7]=v1;g[8]=v2;
    return angle;
  }
  function create(spec={},initialPoints){
    if(!Array.isArray(initialPoints)||initialPoints.length<3||initialPoints.some(p=>!Array.isArray(point(p))||point(p).length!==3||!point(p).every(Number.isFinite)))throw Error('Rope material needs at least three finite centreline points.');
    const N=initialPoints.length,M=N-1,raw=new Float64Array(M);let arc=0;
    for(let i=0;i<M;i++){const a=point(initialPoints[i]),b=point(initialPoints[i+1]);raw[i]=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);if(raw[i]<1e-9)throw Error('Rope material has a zero-length rest segment.');arc+=raw[i];}
    const length=positive(spec.length,arc),totalMass=positive(spec.mass,positive(spec.linear_density,1/15)*length),EA=positive(spec.axial_stiffness??spec.EA,500),EI=nonnegative(spec.bending_stiffness??spec.EI,2e-5);
    const stretchDamping=nonnegative(spec.stretch_damping,1e-4),bendDamping=nonnegative(spec.bend_damping,.002);
    const restLengths=Float64Array.from(raw,x=>x*length/arc),masses=new Float64Array(N),invMass=new Float64Array(N),bendRest=new Float64Array(N-2);
    for(let i=0;i<M;i++){const mass=totalMass*restLengths[i]/length/2;masses[i]+=mass;masses[i+1]+=mass;}
    for(let i=0;i<N;i++)invMass[i]=1/masses[i];
    for(let i=0;i<N-2;i++)bendRest[i]=(restLengths[i]+restLengths[i+1])/2;
    const B=N-2,D=3*B,BW=8,bendLambda=new Float64Array(D),bendValue=new Float64Array(D),jacobian=new Float64Array(27*B),band=new Float64Array(D*(BW+1)),bendRhs=new Float64Array(D),bendSolution=new Float64Array(D),correction=new Float64Array(3*N);
    const stretchLambda=new Float64Array(M),tangent=new Float64Array(3*M),diagonal=new Float64Array(M),off=new Float64Array(M-1),rhs=new Float64Array(M),solution=new Float64Array(M),g=new Float64Array(9),dampingImpulse=new Float64Array(3*N);
    const angleJacobian=new Float64Array(9*B),angleBand=new Float64Array(3*B),angleRhs=new Float64Array(B),angleSolution=new Float64Array(B);
    let step=0;
    function begin(dt){
      if(!(Number.isFinite(dt)&&dt>0))throw Error('Rope material needs a positive timestep.');
      step=dt;stretchLambda.fill(0);bendLambda.fill(0);dampingImpulse.fill(0);
    }
    function directions(nodes){
      for(let i=0;i<M;i++){
        const a=point(nodes[i]),b=point(nodes[i+1]),x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],L=Math.hypot(x,y,z),k=3*i;
        tangent[k]=L>1e-12?x/L:0;tangent[k+1]=L>1e-12?y/L:0;tangent[k+2]=L>1e-12?z/L:0;rhs[i]=L;
      }
    }
    function factorSolve(){
      // The exact scalar stretch-chain Jacobian is tridiagonal. Solving this
      // block avoids turning a long stiff cord into a soft spring at low iteration counts.
      for(let i=1;i<M;i++){const q=off[i-1]/diagonal[i-1];diagonal[i]-=q*off[i-1];rhs[i]-=q*rhs[i-1];}
      solution[M-1]=rhs[M-1]/diagonal[M-1];
      for(let i=M-2;i>=0;i--)solution[i]=(rhs[i]-off[i]*solution[i+1])/diagonal[i];
    }
    function chain(nodes,weights,dt,velocity){
      directions(nodes);
      for(let i=0;i<M;i++){
        const alpha=velocity?restLengths[i]/(EA*stretchDamping*dt):restLengths[i]/(EA*dt*dt),k=3*i;
        diagonal[i]=weights[i]+weights[i+1]+alpha;
        if(velocity){const a=nodes[i].v,b=nodes[i+1].v;rhs[i]=-((b[0]-a[0])*tangent[k]+(b[1]-a[1])*tangent[k+1]+(b[2]-a[2])*tangent[k+2]);}
        else rhs[i]=-(rhs[i]-restLengths[i]+alpha*stretchLambda[i]);
        if(i<M-1){const j=k+3;off[i]=-weights[i+1]*(tangent[k]*tangent[j]+tangent[k+1]*tangent[j+1]+tangent[k+2]*tangent[j+2]);}
      }
      factorSolve();
      for(let i=0;i<M;i++){
        const amount=solution[i],a=velocity?nodes[i].v:point(nodes[i]),b=velocity?nodes[i+1].v:point(nodes[i+1]),k=3*i;
        if(!velocity)stretchLambda[i]+=amount;
        for(let axis=0;axis<3;axis++){
          const impulse=tangent[k+axis]*amount;a[axis]-=weights[i]*impulse;b[axis]+=weights[i+1]*impulse;
          if(velocity){dampingImpulse[3*i+axis]-=impulse;dampingImpulse[3*(i+1)+axis]+=impulse;}
        }
      }
    }
    function bendGeometry(nodes){
      for(let i=0;i<B;i++){
        const p=point(nodes[i]),q=point(nodes[i+1]),r=point(nodes[i+2]),a=[q[0]-p[0],q[1]-p[1],q[2]-p[2]],b=[r[0]-q[0],r[1]-q[1],r[2]-q[2]];
        const l0=Math.hypot(...a),l1=Math.hypot(...b),offset=27*i;
        if(l0<1e-12||l1<1e-12){bendValue.fill(0,3*i,3*i+3);jacobian.fill(0,offset,offset+27);continue;}
        for(let k=0;k<3;k++){a[k]/=l0;b[k]/=l1;}
        const d=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],length=Math.min(2,Math.hypot(...d)),angle=2*Math.atan2(length,Math.sqrt(Math.max(0,4-length*length)));
        // k=(t1-t0)*theta/|t1-t0| has norm theta, including a smooth
        // nonzero Jacobian at a straight centreline. A vector multiplier keeps
        // its bend direction when the curve passes through straight.
        const factor=length<1e-5?1+length*length/24:angle/length;
        const derivative=length<1e-5?1/12+length*length*3/160:1/(length*length*Math.sqrt(Math.max(1e-12,1-length*length/4)))-angle/(length*length*length);
        const ad=a[0]*d[0]+a[1]*d[1]+a[2]*d[2],bd=b[0]*d[0]+b[1]*d[1]+b[2]*d[2];
        for(let row=0;row<3;row++){
          bendValue[3*i+row]=factor*d[row];
          for(let axis=0;axis<3;axis++){
            const first=(factor*((row===axis?1:0)-a[row]*a[axis])+derivative*d[row]*(d[axis]-ad*a[axis]))/l0;
            const last=(factor*((row===axis?1:0)-b[row]*b[axis])+derivative*d[row]*(d[axis]-bd*b[axis]))/l1;
            jacobian[offset+row*3+axis]=first;jacobian[offset+9+row*3+axis]=-first-last;jacobian[offset+18+row*3+axis]=last;
          }
        }
      }
    }
    function bendFactorSolve(){
      const stride=BW+1;
      for(let i=0;i<D;i++)for(let j=Math.max(0,i-BW);j<=i;j++){
        let value=band[i*stride+i-j];
        for(let k=Math.max(0,i-BW);k<j;k++)value-=band[i*stride+i-k]*band[j*stride+j-k];
        if(i===j){if(!(value>0))throw Error('The rope bending system is not positive definite.');band[i*stride]=Math.sqrt(value);}
        else band[i*stride+i-j]=value/band[j*stride];
      }
      for(let i=0;i<D;i++){let value=bendRhs[i];for(let j=Math.max(0,i-BW);j<i;j++)value-=band[i*stride+i-j]*bendSolution[j];bendSolution[i]=value/band[i*stride];}
      for(let i=D-1;i>=0;i--){let value=bendSolution[i];for(let j=i+1;j<Math.min(D,i+BW+1);j++)value-=band[j*stride+j-i]*bendSolution[j];bendSolution[i]=value/band[i*stride];}
    }
    function bends(nodes,weights,dt){
      if(EI===0)return;
      bendGeometry(nodes);band.fill(0);
      for(let i=0;i<B;i++){
        const alpha=bendRest[i]/(EI*dt*dt);
        for(let row=0;row<3;row++){
          const gi=3*i+row;
          bendRhs[gi]=-bendValue[gi]-alpha*bendLambda[gi];
          for(let j=Math.max(0,i-2);j<=i;j++)for(let col=0;col<3;col++){
            const gj=3*j+col;if(gj>gi)continue;let entry=0;
            for(let n=i;n<=Math.min(i+2,j+2);n++)for(let axis=0;axis<3;axis++)entry+=weights[n]*jacobian[27*i+9*(n-i)+3*row+axis]*jacobian[27*j+9*(n-j)+3*col+axis];
            if(gi===gj)entry+=alpha;band[gi*(BW+1)+gi-gj]=entry;
          }
        }
      }
      bendFactorSolve();correction.fill(0);
      for(let i=0;i<B;i++)for(let row=0;row<3;row++){
        const value=bendSolution[3*i+row];bendLambda[3*i+row]+=value;
        for(let n=0;n<3;n++)for(let axis=0;axis<3;axis++)correction[3*(i+n)+axis]+=jacobian[27*i+9*n+3*row+axis]*value;
      }
      for(let i=0;i<N;i++)for(let axis=0;axis<3;axis++){
        point(nodes[i])[axis]+=weights[i]*correction[3*i+axis];
      }
    }
    function solve(nodes,weights=invMass,dt=step){
      if(dt!==step||!(step>0))throw Error('Begin the rope material substep before solving it.');
      chain(nodes,weights,dt,false);bends(nodes,weights,dt);
    }
    // Condense the axial block before a contact/grasp impulse is applied. A
    // local impulse then moves the whole elastic chain rather than violating
    // a stiff neighbour and waiting many outer iterations to communicate it.
    // This is the symmetric positive operator
    // M^-1 - M^-1 J^T (J M^-1 J^T + alpha)^-1 J M^-1.
    function response(nodes,weights=invMass,dt=step,ids,barys,axis){
      if(dt!==step||!(step>0))throw Error('Begin the rope material substep before requesting its response.');
      if(!Array.isArray(ids)||ids.length===0||!barys||barys.length!==ids.length||!axis||axis.length!==3||!axis.every(Number.isFinite)
        ||ids.some((id,k)=>!Number.isInteger(id)||id<0||id>=N||!Number.isFinite(barys[k])))throw Error('Invalid rope response gradient.');
      const displacements=Array.from({length:N},()=>[0,0,0]);
      for(let k=0;k<ids.length;k++)for(let a=0;a<3;a++)displacements[ids[k]][a]+=weights[ids[k]]*barys[k]*axis[a];
      directions(nodes);
      for(let i=0;i<M;i++){
        const k=3*i,alpha=restLengths[i]/(EA*dt*dt),a=displacements[i],b=displacements[i+1];
        diagonal[i]=weights[i]+weights[i+1]+alpha;
        rhs[i]=-((b[0]-a[0])*tangent[k]+(b[1]-a[1])*tangent[k+1]+(b[2]-a[2])*tangent[k+2]);
        if(i<M-1){const j=k+3;off[i]=-weights[i+1]*(tangent[k]*tangent[j]+tangent[k+1]*tangent[j+1]+tangent[k+2]*tangent[j+2]);}
      }
      factorSolve();const stretchLambdaDelta=Float64Array.from(solution);
      for(let i=0;i<M;i++)for(let axis=0;axis<3;axis++){
        const value=tangent[3*i+axis]*stretchLambdaDelta[i];displacements[i][axis]-=weights[i]*value;displacements[i+1][axis]+=weights[i+1]*value;
      }
      const mobility=ids.reduce((sum,id,k)=>sum+barys[k]*axis.reduce((s,v,a)=>s+v*displacements[id][a],0),0);
      return {mobility,displacements,stretchLambdaDelta,apply(amount){
        if(!Number.isFinite(amount))throw Error('Invalid rope response multiplier.');
        for(let i=0;i<N;i++)for(let axis=0;axis<3;axis++)point(nodes[i])[axis]+=amount*displacements[i][axis];
        for(let i=0;i<M;i++)stretchLambda[i]+=amount*stretchLambdaDelta[i];
      }};
    }
    // One immutable axial linearization for a whole contact sweep. Every row
    // sees the same reciprocal mobility; refactor after geometry changes,
    // rather than changing the Jacobian between rows of one contact system.
    function freezeResponse(nodes,weights=invMass,dt=step){
      if(dt!==step||!(step>0))throw Error('Begin the rope material substep before freezing its response.');
      const w=Float64Array.from(weights),t=new Float64Array(3*M),d=new Float64Array(M),o=new Float64Array(M-1),lower=new Float64Array(M);
      if(w.length!==N||w.some(value=>!Number.isFinite(value)||value<0))throw Error('Invalid rope response inverse masses.');
      directions(nodes);t.set(tangent);
      for(let i=0;i<M;i++){
        d[i]=w[i]+w[i+1]+restLengths[i]/(EA*dt*dt);
        if(i<M-1){const k=3*i;o[i]=-w[i+1]*(t[k]*t[k+3]+t[k+1]*t[k+4]+t[k+2]*t[k+5]);}
      }
      for(let i=1;i<M;i++){lower[i]=o[i-1]/d[i-1];d[i]-=lower[i]*o[i-1];}
      function frozen(ids,barys,axis){
        if(!Array.isArray(ids)||ids.length===0||!barys||barys.length!==ids.length||!axis||axis.length!==3||!axis.every(Number.isFinite)
          ||ids.some((id,k)=>!Number.isInteger(id)||id<0||id>=N||!Number.isFinite(barys[k])))throw Error('Invalid rope response gradient.');
        return gradientResponse(ids,Array.from(barys,value=>Array.from(axis,x=>value*x)));
      }
      function gradientResponse(ids,gradients){
        if(!Array.isArray(ids)||ids.length===0||!Array.isArray(gradients)||gradients.length!==ids.length||ids.some(id=>!Number.isInteger(id)||id<0||id>=N)
          ||gradients.some(v=>!v||v.length!==3||!Array.from(v).every(Number.isFinite)))throw Error('Invalid rope vector gradient.');
        const indices=ids.slice(),vectors=gradients.map(v=>Array.from(v)),ordered=indices.every((id,k)=>k===0||id>indices[k-1]),lambda=new Float64Array(M),zero=[0,0,0];
        // The free impulse has sparse support. Build -J M^-1 f directly,
        // avoiding a 3N free-displacement array for every contact direction.
        for(let k=0;k<indices.length;k++){
          const id=indices[k],v=vectors[k];
          if(id<M)lambda[id]+=w[id]*(v[0]*t[3*id]+v[1]*t[3*id+1]+v[2]*t[3*id+2]);
          if(id>0)lambda[id-1]-=w[id]*(v[0]*t[3*(id-1)]+v[1]*t[3*(id-1)+1]+v[2]*t[3*(id-1)+2]);
        }
        const coupled=lambda.some(value=>value!==0);
        if(coupled){
          for(let i=1;i<M;i++)lambda[i]-=lower[i]*lambda[i-1];
          lambda[M-1]/=d[M-1];
          for(let i=M-2;i>=0;i--)lambda[i]=(lambda[i]-o[i]*lambda[i+1])/d[i];
        }
        const force=id=>{const value=[0,0,0];for(let k=0;k<indices.length;k++)if(indices[k]===id)for(let a=0;a<3;a++)value[a]+=vectors[k][a];return value;};
        function displacement(id){
          const value=force(id),result=[0,0,0];
          for(let a=0;a<3;a++)result[a]=w[id]*(value[a]+(id>0?t[3*(id-1)+a]*lambda[id-1]:0)-(id<M?t[3*id+a]*lambda[id]:0));
          return result;
        }
        // Contact mobility needs only its one/two witness nodes. Materialize
        // other vectors lazily for diagnostics, instead of allocating N tiny
        // arrays for every normal and friction row on every outer iteration.
        const index=key=>typeof key==='string'&&key!==''&&Number.isInteger(Number(key))&&Number(key)>=0&&Number(key)<N;
        const displacements=new Proxy(Array(N),{
          get(target,key,receiver){if(index(key)&&!Object.hasOwn(target,key))target[key]=displacement(Number(key));return Reflect.get(target,key,receiver);},
          has(target,key){return index(key)||Reflect.has(target,key);}
        });
        const mobility=indices.reduce((sum,id,k)=>sum+vectors[k].reduce((value,v,a)=>value+v*displacements[id][a],0),0);
        return {mobility,displacements,stretchLambdaDelta:lambda,apply(amount){
          if(!Number.isFinite(amount))throw Error('Invalid rope response multiplier.');
          if(amount===0)return;
          // A transverse impulse on a planar/straight strand has exactly zero
          // axial RHS. Its physical response is already local; no whole-chain
          // correction or multiplier update exists to perform.
          if(!coupled){for(let k=0;k<indices.length;k++)for(let a=0;a<3;a++)point(nodes[indices[k]])[a]+=amount*w[indices[k]]*vectors[k][a];return;}
          let cursor=0;
          for(let i=0;i<N;i++){
            const value=ordered?(indices[cursor]===i?vectors[cursor++]:zero):force(i),p=point(nodes[i]);
            for(let a=0;a<3;a++)p[a]+=amount*w[i]*(value[a]+(i>0?t[3*(i-1)+a]*lambda[i-1]:0)-(i<M?t[3*i+a]*lambda[i]:0));
          }
          for(let i=0;i<M;i++)stretchLambda[i]+=amount*lambda[i];
        }};
      }
      function displacementResponse(delta,constrainedIds,normalMap=new Map()){
        if(!Array.isArray(delta)||delta.length!==N||delta.some(p=>!p||p.length!==3||!Array.from(p).every(Number.isFinite)))throw Error('Invalid rope response displacement.');
        if(constrainedIds!==undefined&&(!Array.isArray(constrainedIds)||constrainedIds.some(id=>!Number.isInteger(id)||id<0||id>=N)))throw Error('Invalid rope constrained points.');
        if(!(normalMap instanceof Map))throw Error('Invalid rope normal constraints.');
        const fixed=new Uint8Array(N);if(constrainedIds===undefined)fixed.fill(1);else for(const id of constrainedIds)fixed[id]=1;
        const normals=Array(N).fill(null),change=delta.map(p=>Array.from(p)),lambda=new Float64Array(M),impulses=change.map(()=>[0,0,0]);
        for(const [id,normal]of normalMap){
          if(!Number.isInteger(id)||id<0||id>=N||!normal||normal.length!==3||!Array.from(normal).every(Number.isFinite)||Math.abs(Math.hypot(...normal)-1)>1e-8)throw Error('Invalid rope normal constraint.');
          const length=Math.hypot(...normal);normals[id]=Array.from(normal,value=>value/length);
        }
        for(let i=0;i<N;i++)if(!fixed[i]){
          if(!normals[i]){if(change[i].some(value=>value!==0))throw Error('Only constrained points may prescribe a displacement.');}
          else{const n=normals[i],along=change[i].reduce((sum,value,a)=>sum+value*n[a],0);if(Math.hypot(...change[i].map((value,a)=>value-along*n[a]))>1e-12)throw Error('A normal constraint cannot prescribe tangential displacement.');}
        }
        if(change.some((p,i)=>w[i]===0&&p.some(value=>value!==0)))throw Error('A fixed material point cannot be displaced.');
        // A pre-existing immovable point is another prescribed zero displacement.
        for(let i=0;i<N;i++)if(w[i]===0)fixed[i]=1;
        const diag=new Float64Array(M),upper=new Float64Array(M-1);
        const projectedDot=(id,a,b)=>{
          if(fixed[id])return 0;let value=0,an=0,bn=0;const n=normals[id];
          if(n)for(let k=0;k<3;k++){an+=t[3*a+k]*n[k];bn+=t[3*b+k]*n[k];}
          for(let k=0;k<3;k++)value+=(t[3*a+k]-(n?n[k]*an:0))*(t[3*b+k]-(n?n[k]*bn:0));
          return w[id]*value;
        };
        // Eliminate prescribed contact displacements through the same dual
        // tridiagonal chain: (J M_free^-1 J^T+alpha) lambda = -J dx_contact.
        // This is the exact partial Dirichlet solve of the frozen axial model,
        // including w(I-n n^T) tangential freedom at normal-only contacts.
        for(let i=0;i<M;i++){
          let stretch=0;for(let a=0;a<3;a++)stretch+=(change[i+1][a]-change[i][a])*t[3*i+a];
          lambda[i]=-stretch;diag[i]=projectedDot(i,i,i)+projectedDot(i+1,i,i)+restLengths[i]/(EA*dt*dt);
          if(i<M-1)upper[i]=-projectedDot(i+1,i,i+1);
        }
        for(let i=1;i<M;i++){const value=upper[i-1]/diag[i-1];diag[i]-=value*upper[i-1];lambda[i]-=value*lambda[i-1];}
        lambda[M-1]/=diag[M-1];for(let i=M-2;i>=0;i--)lambda[i]=(lambda[i]-upper[i]*lambda[i+1])/diag[i];
        for(let i=0;i<N;i++){
          const internal=[0,0,0];for(let a=0;a<3;a++)internal[a]=(i>0?t[3*(i-1)+a]*lambda[i-1]:0)-(i<M?t[3*i+a]*lambda[i]:0);
          if(fixed[i]){for(let a=0;a<3;a++)impulses[i][a]=(w[i]>0?change[i][a]/w[i]:0)-internal[a];continue;}
          const n=normals[i],normal=n?internal.reduce((sum,value,a)=>sum+value*n[a],0):0;
          if(n){const prescribed=change[i].reduce((sum,value,a)=>sum+value*n[a],0)/w[i];for(let a=0;a<3;a++)impulses[i][a]=n[a]*(prescribed-normal);}
          for(let a=0;a<3;a++)change[i][a]+=w[i]*(internal[a]-(n?normal*n[a]:0));
        }
        // f=M dx-J^T lambda. Unconstrained particles carry no external force;
        // their displacement is entirely the internal elastic response above.
        return {impulses,displacements:change,stretchLambdaDelta:lambda,apply(amount=1){
          if(!Number.isFinite(amount))throw Error('Invalid rope response multiplier.');
          if(amount===0)return;
          for(let i=0;i<N;i++)for(let a=0;a<3;a++)point(nodes[i])[a]+=amount*change[i][a];
          for(let i=0;i<M;i++)stretchLambda[i]+=amount*lambda[i];
        }};
      }
      return {response:frozen,gradientResponse,displacementResponse};
    }
    function damp(nodes,weights=invMass,dt=step){
      if(dt!==step||!(step>0))throw Error('Begin the rope material substep before damping it.');
      if(stretchDamping>0)chain(nodes,weights,dt,true);
      if(bendDamping>0&&EI>0){
        // Turning-angle viscosity is objective: a rigid rotation of a bent
        // cord changes its world-space curvature vector but not its angle.
        for(let i=0;i<B;i++){geometry(nodes,i,g);angleJacobian.set(g,9*i);}
        angleBand.fill(0);
        for(let i=0;i<B;i++){
          let rate=0;for(let n=0;n<3;n++)for(let axis=0;axis<3;axis++)rate+=angleJacobian[9*i+3*n+axis]*nodes[i+n].v[axis];angleRhs[i]=-rate;
          for(let j=Math.max(0,i-2);j<=i;j++){
            let value=0;for(let n=i;n<=Math.min(i+2,j+2);n++)for(let axis=0;axis<3;axis++)value+=weights[n]*angleJacobian[9*i+3*(n-i)+axis]*angleJacobian[9*j+3*(n-j)+axis];
            if(i===j)value+=bendRest[i]/(EI*bendDamping*dt);angleBand[3*i+i-j]=value;
          }
        }
        for(let i=0;i<B;i++)for(let j=Math.max(0,i-2);j<=i;j++){
          let value=angleBand[3*i+i-j];for(let k=Math.max(0,i-2);k<j;k++)value-=angleBand[3*i+i-k]*angleBand[3*j+j-k];
          angleBand[3*i+i-j]=i===j?Math.sqrt(value):value/angleBand[3*j];
        }
        for(let i=0;i<B;i++){let value=angleRhs[i];for(let j=Math.max(0,i-2);j<i;j++)value-=angleBand[3*i+i-j]*angleSolution[j];angleSolution[i]=value/angleBand[3*i];}
        for(let i=B-1;i>=0;i--){let value=angleSolution[i];for(let j=i+1;j<Math.min(B,i+3);j++)value-=angleBand[3*j+j-i]*angleSolution[j];angleSolution[i]=value/angleBand[3*i];}
        correction.fill(0);
        for(let i=0;i<B;i++)for(let n=0;n<3;n++)for(let axis=0;axis<3;axis++)correction[3*(i+n)+axis]+=angleJacobian[9*i+3*n+axis]*angleSolution[i];
        for(let i=0;i<N;i++)for(let axis=0;axis<3;axis++){const value=correction[3*i+axis];nodes[i].v[axis]+=weights[i]*value;dampingImpulse[3*i+axis]+=value;}
      }
    }
    function forces(nodes,dt=step){
      const out=Array.from({length:N},(_,i)=>[0,1,2].map(axis=>dampingImpulse[3*i+axis]/dt));
      directions(nodes);
      for(let i=0;i<M;i++)for(let axis=0;axis<3;axis++){const f=tangent[3*i+axis]*stretchLambda[i]/(dt*dt);out[i][axis]-=f;out[i+1][axis]+=f;}
      bendGeometry(nodes);for(let i=0;i<B;i++)for(let n=0;n<3;n++)for(let axis=0;axis<3;axis++)for(let row=0;row<3;row++)out[i+n][axis]+=jacobian[27*i+9*n+3*row+axis]*bendLambda[3*i+row]/(dt*dt);
      return out;
    }
    function diagnostics(nodes){
      let actualLength=0,stretchEnergy=0,bendEnergy=0,maxStrain=0,kineticEnergy=0,minSegment=Infinity;
      for(let i=0;i<M;i++){const a=point(nodes[i]),b=point(nodes[i+1]),L=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]),error=L-restLengths[i];actualLength+=L;minSegment=Math.min(minSegment,L);stretchEnergy+=EA*error*error/(2*restLengths[i]);maxStrain=Math.max(maxStrain,Math.abs(error/restLengths[i]));}
      for(let i=0;i<N-2;i++){const angle=geometry(nodes,i,g);bendEnergy+=EI*angle*angle/(2*bendRest[i]);}
      for(let i=0;i<N;i++)if(nodes[i].v){const v=nodes[i].v;kineticEnergy+=masses[i]*(v[0]*v[0]+v[1]*v[1]+v[2]*v[2])/2;}
      return {length:actualLength,maxStrain,minSegment,stretchEnergy,bendEnergy,kineticEnergy,elasticEnergy:stretchEnergy+bendEnergy,totalEnergy:stretchEnergy+bendEnergy+kineticEnergy};
    }
    return {masses,invMass,restLengths,totalMass,length,EA,EI,stretchDamping,bendDamping,begin,solve,response,freezeResponse,damp,forces,diagnostics};
  }
  return {create,geometry};
});
