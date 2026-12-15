'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{execFileSync}=require('node:child_process');
const Rope=require('../../robo-task/rope-core.js'),Material=require('../../robo-task/rope-material.js'),Contact=require('../../robo-task/rope-contact.js'),C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js');
const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'})),profile=data.levels.find(l=>l.id==='knot').ropes[0];
const I=[1,0,0,0,1,0,0,0,1],dt=1/240,table={R:I,t:[0,0,0],size:[2,2],thick:.03},G=Robot.gripper(Robot.model()),scale=(p,s)=>p.map(v=>v*s);
function materialStep(nodes,m,inv,step,gravity=true){
  const old=nodes.map(n=>n.p.slice());m.begin(step);
  for(let i=0;i<nodes.length;i++)if(inv[i]){if(gravity)nodes[i].v[2]-=9.81*step;nodes[i].p=C.add(nodes[i].p,scale(nodes[i].v,step));}
  for(let i=0;i<4;i++)m.solve(nodes,inv,step);
  nodes.forEach((n,i)=>{n.v=inv[i]?scale(C.sub(n.p,old[i]),1/step):[0,0,0];});m.damp(nodes,inv,step);
}
test('the finer published cord retains SI mass, rest length and analytic axial compliance',()=>{
  assert.ok(profile.resolution>=97,'the published cord has at least 96 physical segments');
  for(const N of [49,97,129])for(const step of [1/120,1/240]){
    const points=Array.from({length:N},(_,i)=>[0,0,-.9*i/(N-1)]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({...profile,EI:0,bending_stiffness:0,stretch_damping:.002},points),inv=Array.from(m.invMass);inv[0]=0;
    assert.ok(Math.abs(m.masses.reduce((a,b)=>a+b,0)-.06)<1e-14);assert.ok(Math.abs(m.restLengths.reduce((a,b)=>a+b,0)-.9)<1e-14);
    assert.ok(Math.abs(m.masses[1]-2*m.masses[0])<1e-14);assert.ok(Math.abs(m.masses[N-2]-2*m.masses[N-1])<1e-14);
    for(let i=0;i<2/step;i++)materialStep(nodes,m,inv,step);
    const expected=.06*9.81*.9/(2*500),extension=-nodes.at(-1).p[2]-.9;
    assert.ok(Math.abs(extension-expected)<1e-8,`N=${N}, dt=${step}: extension ${extension} vs ${expected}`);
    assert.ok(Math.abs(m.forces(nodes,step)[0][2]+(.06-m.masses[0])*9.81)<1e-6,'the support force retains the same distributed weight');
  }
});
test('97-particle catenary sag retains the same bending material and gravity response',()=>{
  const L=.9,span=.6;let lo=.05,hi=2;for(let i=0;i<60;i++){const a=(lo+hi)/2;if(2*a*Math.sinh(span/(2*a))>L)lo=a;else hi=a;}
  const a=(lo+hi)/2,sag=a*(Math.cosh(span/(2*a))-1),values=[];
  for(const step of [1/120,1/240]){
    const N=97,points=Array.from({length:N},(_,i)=>{const s=L*(i/(N-1)-.5),x=a*Math.asinh(s/a);return [x,0,.5+a*(Math.cosh(x/a)-Math.cosh(span/(2*a)))];}),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create(profile,points),inv=Array.from(m.invMass);inv[0]=inv[N-1]=0;
    assert.equal(m.EA,500);assert.equal(m.EI,2e-5);
    for(let i=0;i<3/step;i++)materialStep(nodes,m,inv,step);
    const actual=.5-nodes[(N-1)/2].p[2];values.push(actual);
    assert.ok(Math.abs(actual-sag)<.001,`dt=${step}: sag ${actual} vs ${sag}`);assert.ok(m.diagnostics(nodes).maxStrain<.002);
  }
  assert.ok(Math.max(...values)-Math.min(...values)<.0006);
});
test('one frozen axial contact sweep remains reciprocal and agrees with the physical material response',()=>{
  const N=97,points=Array.from({length:N},(_,i)=>{const t=i/(N-1);return [.9*t,.02*Math.sin(t*5),.03*Math.sin(t*3)];}),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create(profile,points);m.begin(dt);
  const frozen=m.freezeResponse(nodes,m.invMass,dt),a=frozen.response([30,31],[.3,.7],[1,0,0]),b=frozen.response([56,57],[.6,.4],[0,0,1]),reference=m.response(nodes,m.invMass,dt,[30,31],[.3,.7],[1,0,0]);
  for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(a.displacements[i],reference.displacements[i]))<1e-10,'factoring once retains the same physical axial operator');
  const ab=.3*b.displacements[30][0]+.7*b.displacements[31][0],ba=.6*a.displacements[56][2]+.4*a.displacements[57][2];
  assert.ok(Math.abs(ab-ba)<1e-10);assert.ok(a.mobility>=0&&b.mobility>=0&&a.mobility*b.mobility-ab*ab>=-1e-10);
  const momentum=a.displacements.reduce((sum,d,i)=>C.add(sum,scale(d,m.masses[i])),[0,0,0]);assert.ok(C.norm(C.sub(momentum,[1,0,0]))<1e-10);
  const torque=(p,f)=>[p[1]*f[2]-p[2]*f[1],p[2]*f[0]-p[0]*f[2],p[0]*f[1]-p[1]*f[0]],angular=a.displacements.reduce((sum,d,i)=>C.add(sum,torque(points[i],scale(d,m.masses[i]))),[0,0,0]),external=C.add(torque(points[30],[.3,0,0]),torque(points[31],[.7,0,0]));
  assert.ok(C.norm(C.sub(angular,external))<1e-10);
  // Neither another material factorization nor moving the live nodes may
  // change a contact operator already being shared by this sweep's rows.
  const cached=a.displacements.map(p=>p.slice());nodes[45].p[2]+=.01;m.response(nodes,m.invMass,dt,[45],[1],[0,1,0]);
  const repeated=frozen.response([30,31],[.3,.7],[1,0,0]);for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(repeated.displacements[i],cached[i]))<1e-10);
});
test('a frozen table impulse updates elastic multipliers and retains the same linearized work',()=>{
  const N=97,points=Array.from({length:N},(_,i)=>[.9*i/(N-1),0,0]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({...profile,bending_stiffness:0},points);m.begin(dt);
  const response=m.freezeResponse(nodes,m.invMass,dt).response([50],[1],[1,0,0]),amount=1e-6;response.apply(amount);const applied=nodes.map(n=>n.p.slice());m.solve(nodes,m.invMass,dt);
  for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(nodes[i].p,applied[i]))<1e-12,'the next stretch solve retains the coupled contact equilibrium');
  let inertia=0,elastic=0;for(let i=0;i<N;i++){const d=C.sub(nodes[i].p,points[i]);inertia+=m.masses[i]*(d[0]*d[0]+d[1]*d[1]+d[2]*d[2]);}
  for(let i=0;i<N-1;i++){const extension=C.norm(C.sub(nodes[i+1].p,nodes[i].p))-m.restLengths[i];elastic+=m.EA/m.restLengths[i]*extension*extension;assert.ok(Math.abs(extension+m.restLengths[i]/(m.EA*dt*dt)*amount*response.stretchLambdaDelta[i])<1e-12);}
  assert.ok(Math.abs(inertia+dt*dt*elastic-amount*amount*response.mobility)<1e-12);
});
test('an exactly transverse frozen response has no axial impulse or hidden whole-cord motion',()=>{
  const N=97,points=Array.from({length:N},(_,i)=>[.9*i/(N-1),0,0]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create(profile,points);m.begin(dt);
  const response=m.freezeResponse(nodes,m.invMass,dt).response([50],[1],[0,0,1]),amount=1e-8;assert.ok(response.stretchLambdaDelta.every(value=>value===0));assert.equal(response.mobility,m.invMass[50]);response.apply(amount);
  for(let i=0;i<N;i++)assert.deepEqual(nodes[i].p,i===50?[points[i][0],0,amount*m.invMass[i]]:points[i]);
});
test('a sticking contact block is the reciprocal inverse of the frozen axial mobility',()=>{
  const N=97,points=Array.from({length:N},(_,i)=>[i*.009375,.015*Math.sin(i*.05),.01*Math.cos(i*.07)]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create(profile,points);m.begin(dt);
  const frozen=m.freezeResponse(nodes,m.invMass,dt),response=frozen.response([28,29],[.3,.7],[1,0,0]),amount=1e-6,delta=Array.from(response.displacements,p=>scale(p,amount)),inverse=frozen.displacementResponse(delta);
  for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(inverse.impulses[i],[i===28?.3*amount:i===29?.7*amount:0,0,0]))<1e-12,'the block impulse is the inverse physical mass/stiffness response');
  const work=inverse.impulses.reduce((sum,f,i)=>sum+f.reduce((value,v,a)=>value+v*delta[i][a],0),0);assert.ok(work>=0);assert.ok(Math.abs(work-amount*amount*response.mobility)<1e-12);
  const momentum=delta.reduce((sum,p,i)=>C.add(sum,scale(p,m.masses[i])),[0,0,0]),external=inverse.impulses.reduce(C.add,[0,0,0]);assert.ok(C.norm(C.sub(momentum,external))<1e-12);
  const saved=delta.map(p=>p.slice());delta[28][0]=42;inverse.apply();for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(nodes[i].p,C.add(points[i],saved[i])))<1e-12,'a stored feasible block owns an immutable displacement');
});
function denseSolve(matrix,rhs){
  const A=matrix.map((row,i)=>[...row,rhs[i]]),N=rhs.length;
  for(let k=0;k<N;k++){
    let pivot=k;for(let i=k+1;i<N;i++)if(Math.abs(A[i][k])>Math.abs(A[pivot][k]))pivot=i;[A[k],A[pivot]]=[A[pivot],A[k]];
    const divisor=A[k][k];assert.ok(Math.abs(divisor)>1e-15);for(let j=k;j<=N;j++)A[k][j]/=divisor;
    for(let i=0;i<N;i++)if(i!==k){const factor=A[i][k];for(let j=k;j<=N;j++)A[i][j]-=factor*A[k][j];}
  }
  return A.map(row=>row[N]);
}
test('partial sticking contact agrees with an independent dense Dirichlet solve and preserves force, torque and work',()=>{
  const N=9,points=Array.from({length:N},(_,i)=>[i*.04,.015*Math.sin(i*.4),.01*Math.cos(i*.5)]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({mass:.06,EA:500,EI:0},points),D=3*N,B=Array.from({length:D},(_,i)=>Array.from({length:D},(_,j)=>i===j?m.masses[Math.floor(i/3)]:0));m.begin(dt);
  for(let i=0;i<N-1;i++){
    const d=C.sub(points[i+1],points[i]),t=scale(d,1/C.norm(d)),k=m.EA/m.restLengths[i]*dt*dt;
    for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let u=0;u<3;u++)for(let v=0;v<3;v++)B[3*(i+a)+u][3*(i+b)+v]+=k*(a===b?1:-1)*t[u]*t[v];
  }
  const ids=[1,4,7],delta=Array.from({length:N},()=>[0,0,0]);delta[1]=[1e-5,-2e-5,3e-5];delta[4]=[-1e-5,3e-5,1e-5];delta[7]=[2e-5,-1e-5,-2e-5];
  const boundary=Array.from({length:D},(_,i)=>i).filter(i=>ids.includes(Math.floor(i/3))),free=Array.from({length:D},(_,i)=>i).filter(i=>!ids.includes(Math.floor(i/3))),flat=delta.flat(),solution=denseSolve(free.map(i=>free.map(j=>B[i][j])),free.map(i=>-boundary.reduce((sum,j)=>sum+B[i][j]*flat[j],0)));
  free.forEach((id,i)=>{flat[id]=solution[i];});const response=m.freezeResponse(nodes,m.invMass,dt).displacementResponse(delta,ids),actual=response.displacements.flat(),external=response.impulses.flat();
  for(let i=0;i<D;i++){assert.ok(Math.abs(actual[i]-flat[i])<1e-12);assert.ok(Math.abs(external[i]-B[i].reduce((sum,value,j)=>sum+value*flat[j],0))<1e-12);}
  for(let i=0;i<N;i++)if(!ids.includes(i))assert.deepEqual(response.impulses[i],[0,0,0],'free nodes receive only internal elastic impulses');
  const momentum=response.displacements.reduce((sum,p,i)=>C.add(sum,scale(p,m.masses[i])),[0,0,0]),force=response.impulses.reduce(C.add,[0,0,0]);assert.ok(C.norm(C.sub(momentum,force))<1e-12);
  const cross=(p,f)=>[p[1]*f[2]-p[2]*f[1],p[2]*f[0]-p[0]*f[2],p[0]*f[1]-p[1]*f[0]],angular=response.displacements.reduce((sum,p,i)=>C.add(sum,cross(points[i],scale(p,m.masses[i]))),[0,0,0]),torque=response.impulses.reduce((sum,f,i)=>C.add(sum,cross(points[i],f)),[0,0,0]);assert.ok(C.norm(C.sub(angular,torque))<1e-12);
  const work=actual.reduce((sum,value,i)=>sum+value*external[i],0),quadratic=flat.reduce((sum,value,i)=>sum+value*B[i].reduce((s,k,j)=>s+k*flat[j],0),0);assert.ok(work>=0);assert.ok(Math.abs(work-quadratic)<1e-12);
  const other=Array.from({length:N},()=>[0,0,0]);other[1]=[-2e-5,1e-5,0];other[4]=[3e-5,0,-1e-5];other[7]=[1e-5,2e-5,1e-5];
  const second=m.freezeResponse(nodes,m.invMass,dt).displacementResponse(other,ids),ab=response.displacements.reduce((sum,p,i)=>sum+p.reduce((value,v,a)=>value+v*second.impulses[i][a],0),0),ba=second.displacements.reduce((sum,p,i)=>sum+p.reduce((value,v,a)=>value+v*response.impulses[i][a],0),0);assert.ok(Math.abs(ab-ba)<1e-12,'the condensed boundary force operator stays reciprocal');
});
test('a partial axial contact block retains its prescribed points and the material equilibrium',()=>{
  const N=97,points=Array.from({length:N},(_,i)=>[.9*i/(N-1),0,0]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({...profile,bending_stiffness:0},points),delta=points.map(()=>[0,0,0]);m.begin(dt);delta[24][0]=-1e-5;delta[72][0]=1e-5;
  const response=m.freezeResponse(nodes,m.invMass,dt).displacementResponse(delta,[24,72]);assert.deepEqual(response.displacements[24],delta[24]);assert.deepEqual(response.displacements[72],delta[72]);
  assert.ok(response.displacements.some((p,i)=>![24,72].includes(i)&&C.norm(p)>1e-8),'free material responds to the finite contact load');
  response.apply();const before=nodes.map(n=>n.p.slice());m.solve(nodes,m.invMass,dt);for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(nodes[i].p,before[i]))<1e-12);
});
test('mixed sticking and sliding-normal material constraints agree with an independent dense projected KKT system',()=>{
  const N=7,D=3*N,points=Array.from({length:N},(_,i)=>[i*.05,.015*Math.sin(i*.5),.01*Math.cos(i*.6)]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({mass:.06,EA:500,EI:0},points),B=Array.from({length:D},(_,i)=>Array.from({length:D},(_,j)=>i===j?m.masses[Math.floor(i/3)]:0));m.begin(dt);
  for(let i=0;i<N-1;i++){const d=C.sub(points[i+1],points[i]),t=scale(d,1/C.norm(d)),k=m.EA/m.restLengths[i]*dt*dt;for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let u=0;u<3;u++)for(let v=0;v<3;v++)B[3*(i+a)+u][3*(i+b)+v]+=k*(a===b?1:-1)*t[u]*t[v];}
  const fixed=[1,5],normal=scale([.2,.3,.9],1/Math.hypot(.2,.3,.9)),normalMap=new Map([[2,[0,0,1]],[4,normal]]),delta=points.map(()=>[0,0,0]);delta[1]=[1e-5,-2e-5,0];delta[5]=[-1e-5,1e-5,2e-5];delta[2]=[0,0,1e-5];delta[4]=scale(normal,-2e-5);
  const A=[],targets=[];for(const id of fixed)for(let a=0;a<3;a++){const row=Array(D).fill(0);row[3*id+a]=1;A.push(row);targets.push(delta[id][a]);}for(const [id,n]of normalMap){const row=Array(D).fill(0);for(let a=0;a<3;a++)row[3*id+a]=n[a];A.push(row);targets.push(n.reduce((sum,value,a)=>sum+value*delta[id][a],0));}
  const KKT=Array.from({length:D+A.length},(_,i)=>Array.from({length:D+A.length},(_,j)=>i<D?(j<D?B[i][j]:-A[j-D][i]):j<D?A[i-D][j]:0)),expected=denseSolve(KKT,[...Array(D).fill(0),...targets]),frozen=m.freezeResponse(nodes,m.invMass,dt),response=frozen.displacementResponse(delta,fixed,normalMap),actual=response.displacements.flat(),external=response.impulses.flat();
  for(let i=0;i<D;i++){assert.ok(Math.abs(actual[i]-expected[i])<1e-12);assert.ok(Math.abs(external[i]-B[i].reduce((sum,value,j)=>sum+value*expected[j],0))<1e-12);}
  for(const [id,n]of normalMap){const force=response.impulses[id],amount=force.reduce((sum,value,a)=>sum+value*n[a],0);assert.ok(C.norm(C.sub(force,scale(n,amount)))<1e-12,'normal-only constraints generate no hidden tangential reaction');assert.ok(Math.abs(response.displacements[id].reduce((sum,value,a)=>sum+value*n[a],0)-delta[id].reduce((sum,value,a)=>sum+value*n[a],0))<1e-12);}
  for(let i=0;i<N;i++)if(!fixed.includes(i)&&!normalMap.has(i))assert.deepEqual(response.impulses[i],[0,0,0]);
  const cross=(p,f)=>[p[1]*f[2]-p[2]*f[1],p[2]*f[0]-p[0]*f[2],p[0]*f[1]-p[1]*f[0]],momentum=response.displacements.reduce((sum,p,i)=>C.add(sum,scale(p,m.masses[i])),[0,0,0]),force=response.impulses.reduce(C.add,[0,0,0]),angular=response.displacements.reduce((sum,p,i)=>C.add(sum,cross(points[i],scale(p,m.masses[i]))),[0,0,0]),torque=response.impulses.reduce((sum,f,i)=>C.add(sum,cross(points[i],f)),[0,0,0]);assert.ok(C.norm(C.sub(momentum,force))<1e-12);assert.ok(C.norm(C.sub(angular,torque))<1e-12);
  const work=actual.reduce((sum,value,i)=>sum+value*external[i],0),quadratic=actual.reduce((sum,value,i)=>sum+value*B[i].reduce((s,k,j)=>s+k*actual[j],0),0);assert.ok(work>=0);assert.ok(Math.abs(work-quadratic)<1e-12);
  const other=delta.map(p=>p.map(value=>value*-.7));other[1][0]+=1e-5;const second=frozen.displacementResponse(other,fixed,normalMap),ab=response.displacements.reduce((sum,p,i)=>sum+p.reduce((value,v,a)=>value+v*second.impulses[i][a],0),0),ba=second.displacements.reduce((sum,p,i)=>sum+p.reduce((value,v,a)=>value+v*response.impulses[i][a],0),0);assert.ok(Math.abs(ab-ba)<1e-12,'the mixed boundary response stays reciprocal');
});
test('a frozen arbitrary vector gradient matches the dense physical operator and preserves force, torque and work',()=>{
  const N=8,D=3*N,points=Array.from({length:N},(_,i)=>[i*.04,.02*Math.sin(i*.4),.01*Math.cos(i*.5)]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({mass:.06,EA:500,EI:0},points),B=Array.from({length:D},(_,i)=>Array.from({length:D},(_,j)=>i===j?m.masses[Math.floor(i/3)]:0));m.begin(dt);
  for(let i=0;i<N-1;i++){const d=C.sub(points[i+1],points[i]),t=scale(d,1/C.norm(d)),k=m.EA/m.restLengths[i]*dt*dt;for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let u=0;u<3;u++)for(let v=0;v<3;v++)B[3*(i+a)+u][3*(i+b)+v]+=k*(a===b?1:-1)*t[u]*t[v];}
  const ids=[1,6,3,6],vectors=[[.3,-.2,.1],[-.4,.1,.2],[.2,.3,-.4],[.1,-.2,.3]],force=points.map(()=>[0,0,0]);ids.forEach((id,k)=>{force[id]=C.add(force[id],vectors[k]);});
  const response=m.freezeResponse(nodes,m.invMass,dt).gradientResponse(ids,vectors),expected=denseSolve(B,force.flat()),actual=Array.from(response.displacements,p=>p.slice()).flat();for(let i=0;i<D;i++)assert.ok(Math.abs(actual[i]-expected[i])<1e-10);
  const work=force.flat().reduce((sum,value,i)=>sum+value*actual[i],0),quadratic=actual.reduce((sum,value,i)=>sum+value*B[i].reduce((s,k,j)=>s+k*actual[j],0),0);assert.ok(work>=0);assert.ok(Math.abs(work-response.mobility)<1e-10);assert.ok(Math.abs(work-quadratic)<1e-10);
  const cross=(p,f)=>[p[1]*f[2]-p[2]*f[1],p[2]*f[0]-p[0]*f[2],p[0]*f[1]-p[1]*f[0]],momentum=response.displacements.reduce((sum,p,i)=>C.add(sum,scale(p,m.masses[i])),[0,0,0]),angular=response.displacements.reduce((sum,p,i)=>C.add(sum,cross(points[i],scale(p,m.masses[i]))),[0,0,0]),externalP=force.reduce(C.add,[0,0,0]),externalL=force.reduce((sum,f,i)=>C.add(sum,cross(points[i],f)),[0,0,0]);assert.ok(C.norm(C.sub(momentum,externalP))<1e-10);assert.ok(C.norm(C.sub(angular,externalL))<1e-10);
  const rotation=C.rodrigues([.4,-.2,.7]),offset=[.2,.3,-.1],rotatedPoints=points.map(p=>C.add(C.mulv(rotation,p),offset)),rotatedNodes=rotatedPoints.map(p=>({p:p.slice(),v:[0,0,0]})),other=Material.create({mass:.06,EA:500,EI:0},rotatedPoints);other.begin(dt);const rotated=other.freezeResponse(rotatedNodes,other.invMass,dt).gradientResponse(ids,vectors.map(v=>C.mulv(rotation,v)));
  for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(rotated.displacements[i],C.mulv(rotation,response.displacements[i])))<1e-10);assert.ok(Math.abs(rotated.mobility-response.mobility)<1e-10);
  const amount=1e-6;response.apply(amount);for(let i=0;i<N;i++)assert.ok(C.norm(C.sub(nodes[i].p,C.add(points[i],scale(response.displacements[i],amount))))<1e-12);
});
test('the finer ready cord rests on the table without repelling connected tube neighbours',()=>{
  const rope=Rope.rope({...profile,at:[0,0,0]},table),W=P.world({table,gripper:G});W.cables.push(rope);
  assert.equal(rope.nodes.length,profile.resolution);
  for(let i=0;i<180;i++){
    W.step(dt);assert.equal(rope.selfContacts,0,'short connected material intervals are not independent colliding strands');
    assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-8));
  }
  assert.ok(Math.abs(rope.diagnostics.length-.9)<.001);assert.ok(rope.diagnostics.maxStrain<.002);
  const support=rope.contactTouches.filter(c=>c.kind==='surface').reduce((sum,c)=>sum+c.force,0);
  assert.ok(Math.abs(support-.06*9.81)<1e-6,`table supports ${support} N`);
});

function sampledCurve(fn,N){
  const raw=Array.from({length:4001},(_,i)=>fn(i/4000)),arc=[0];for(let i=1;i<raw.length;i++)arc.push(arc.at(-1)+C.norm(C.sub(raw[i],raw[i-1])));
  const points=[];let segment=0;
  for(let i=0;i<N;i++){const distance=i/(N-1)*arc.at(-1);while(segment<raw.length-2&&arc[segment+1]<distance)segment++;const u=(distance-arc[segment])/(arc[segment+1]-arc[segment]);points.push(raw[segment].map((x,k)=>x+(raw[segment+1][k]-x)*u));}
  const length=points.slice(1).reduce((sum,p,i)=>sum+C.norm(C.sub(p,points[i])),0),scaled=points.map(p=>scale(p,.9/length)),bottom=Math.min(...scaled.map(p=>p[2]));return scaled.map(p=>[p[0],p[1],p[2]-bottom+.18]);
}
const curves={coil:t=>[Math.cos(t*2*Math.PI*1.35),Math.sin(t*2*Math.PI*1.35),.3*t],trefoil:u=>{const t=.25+u*(2*Math.PI-.5);return [(2+Math.cos(3*t))*Math.cos(2*t),(2+Math.cos(3*t))*Math.sin(2*t),Math.sin(3*t)];}};
const energy=rope=>rope.material.diagnostics(rope.nodes).totalEnergy+rope.nodes.reduce((sum,n,i)=>sum+rope.masses[i]*9.81*n.p[2],0);
for(const [name,curve]of Object.entries(curves))test(`the finer strong-friction ${name} drop remains passive and cannot cross its support or strands`,()=>{
  const rope=Rope.rope({...profile,at:[0,0,0],points:sampledCurve(curve,profile.resolution)},table),W=P.world({table,gripper:G});W.cables.push(rope);
  const arc=[0];for(const length of rope.material.restLengths)arc.push(arc.at(-1)+length);
  const initial=energy(rope);let peak=initial,maxStrain=0,minSeparation=Infinity,contacts=0;
  for(let frame=0;frame<360;frame++){
    const old=rope.nodes.map(n=>n.p.slice());W.step(dt);peak=Math.max(peak,energy(rope));maxStrain=Math.max(maxStrain,rope.diagnostics.maxStrain);contacts=Math.max(contacts,rope.selfContacts);
    assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-8),'all fine segments remain above the table');
    for(let i=0;i<rope.nodes.length-1;i++)for(let j=i+2;j<rope.nodes.length-1;j++){
      if(arc[j]-arc[i+1]<2*rope.radius-1e-10)continue;
      const a=rope.nodes[i].p,b=rope.nodes[i+1].p,c=rope.nodes[j].p,d=rope.nodes[j+1].p,distance=Contact.closest(a,b,c,d).distance;minSeparation=Math.min(minSeparation,distance);
      if(distance<.04)assert.equal(Rope.crossing(old[i],old[i+1],old[j],old[j+1],a,b,c,d),null,'over/under order survives each fixed step');
    }
  }
  assert.ok(contacts>0,'the fixture exercises strand contacts');assert.ok(peak<=initial*1.001,`passive drop energy ${peak} exceeds initial ${initial}`);
  assert.ok(maxStrain<.05,`transient axial strain ${maxStrain} exceeds the existing impact envelope`);assert.ok(minSeparation>=.009,'the 10 mm tube overlap remains below 1 mm');
  assert.ok(energy(rope)<initial*.1,'the finer cord settles through physical contact/internal dissipation');
});
test('the configured finer cord cinches between two finite grippers without excessive stretch or strand crossings',()=>{
  const points=sampledCurve(curves.trefoil,profile.resolution).map(p=>[p[0],p[1],p[2]+.06]),rope=Rope.rope({...profile,at:[0,0,0],points},table),W=P.world({table,gripper:G}),N=rope.nodes.length,unit=p=>scale(p,1/C.norm(p));
  const hands=[{side:1,index:0,next:1},{side:-1,index:N-1,next:N-2}].map(h=>{
    const p=rope.nodes[h.index].p,tangent=C.sub(rope.nodes[h.next].p,p),x=unit([tangent[0],tangent[1],0]),R=[x[0],-x[1],0,x[1],x[0],0,0,0,1],wrist=C.sub(C.add(p,scale(unit(tangent),.005)),C.mulv(R,[0,0,-.102]));return {...h,R,t:wrist,start:wrist.slice()};
  });
  const frame=()=>{W.setRobot({hands:hands.map(h=>({side:h.side,pose:{R:h.R,t:h.t.slice()},opening:0}))});W.step(dt);};
  for(let i=0;i<120;i++)frame();W.cables.push(rope);
  const arc=[0];for(const length of rope.material.restLengths)arc.push(arc.at(-1)+length);
  const initialSpan=C.norm(C.sub(points[0],points.at(-1))),direction=unit(C.sub(points[0],points.at(-1)));let relaxedLoads,minSeparation=Infinity,maxStrain=0;
  for(let i=0;i<2400;i++){
    const draw=Math.min(.25,Math.max(0,i*dt-.5)*.035);hands[0].t=C.add(hands[0].start,scale(direction,draw));hands[1].t=C.add(hands[1].start,scale(direction,-draw));
    const old=rope.nodes.map(n=>n.p.slice());frame();assert.equal(rope.pins.size,2,'both physical pad footprints retain the original cord ends');
    for(const side of ['1','-1']){
      const pin=rope.pins.get(side),s=arc[pin.segment]+pin.u*rope.material.restLengths[pin.segment];assert.ok(side==='1'?s<.03:arc.at(-1)-s<.03,'finite contact retains an end material patch');
      assert.ok(Number.isFinite(rope.reactions[side].load)&&rope.reactions[side].force.every(Number.isFinite),'current feedback forces stay finite');
    }
    assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-8),'the loaded finer knot cannot pass through its table support');
    maxStrain=Math.max(maxStrain,rope.diagnostics.maxStrain);assert.ok(maxStrain<.03,`cinch transient strain ${maxStrain} at frame ${i} exceeds the existing 3% envelope`);if(i===240)relaxedLoads=[rope.reactions[1].load,rope.reactions[-1].load];
    const bounds=Array.from({length:N-1},(_,a)=>({lo:[0,1,2].map(k=>Math.min(old[a][k],old[a+1][k],rope.nodes[a].p[k],rope.nodes[a+1].p[k])),hi:[0,1,2].map(k=>Math.max(old[a][k],old[a+1][k],rope.nodes[a].p[k],rope.nodes[a+1].p[k]))}));
    for(let a=0;a<N-1;a++)for(let b=a+2;b<N-1;b++){
      if(arc[b]-arc[a+1]<2*rope.radius-1e-10)continue;
      const p=rope.nodes[a].p,q=rope.nodes[a+1].p,r=rope.nodes[b].p,s=rope.nodes[b+1].p;minSeparation=Math.min(minSeparation,Contact.closest(p,q,r,s).distance);
      if([0,1,2].every(k=>bounds[a].lo[k]<=bounds[b].hi[k]&&bounds[b].lo[k]<=bounds[a].hi[k]))assert.equal(Rope.crossing(old[a],old[a+1],old[b],old[b+1],p,q,r,s),null,'over/under order survives the complete fixed step');
    }
    assert.ok(minSeparation>.009,`strand separation ${minSeparation} at frame ${i} leaves more than 1 mm overlap`);
  }
  assert.ok(C.norm(C.sub(rope.nodes[0].p,rope.nodes.at(-1).p))>initialSpan+.48);assert.ok(rope.selfContacts>=4,'interlocking strand contacts persist');
  assert.ok(rope.reactions[1].load>relaxedLoads[0]+.05&&rope.reactions[-1].load>relaxedLoads[1]+.05,'both hands feel the growing cinch load');
  assert.ok(minSeparation>.009,`strand separation ${minSeparation} leaves more than 1 mm overlap`);assert.ok(maxStrain<.03,`cinch transient strain ${maxStrain} exceeds the existing 3% envelope`);
});
