'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Material=require('../../robo-task/rope-material.js'),C=require('../../robo-task/geometry-core.js');
const add=C.add,sub=C.sub,scale=(p,s)=>p.map(v=>v*s),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dt=1/240;
function fixture(){
  const points=[[0,0,0],[.08,.01,.02],[.13,.07,.01],[.22,.08,-.03],[.27,.13,.01],[.33,.16,.03],[.41,.15,.02]],nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({mass:.06,EA:500,EI:0},points);
  m.begin(dt);return {nodes,m};
}
const applied=(count,ids,barys,axis)=>Array.from({length:count},(_,i)=>scale(axis,ids.reduce((sum,id,k)=>sum+(id===i?barys[k]:0),0)));
const work=(forces,displacements)=>forces.reduce((sum,f,i)=>sum+dot(f,displacements[i]),0);
function solveDense(matrix,rhs){
  const A=matrix.map((row,i)=>[...row,rhs[i]]),N=rhs.length;
  for(let k=0;k<N;k++){
    let pivot=k;for(let i=k+1;i<N;i++)if(Math.abs(A[i][k])>Math.abs(A[pivot][k]))pivot=i;
    [A[k],A[pivot]]=[A[pivot],A[k]];
    const divisor=A[k][k];assert.ok(Math.abs(divisor)>1e-15);
    for(let j=k;j<=N;j++)A[k][j]/=divisor;
    for(let i=0;i<N;i++)if(i!==k){const factor=A[i][k];for(let j=k;j<=N;j++)A[i][j]-=factor*A[k][j];}
  }
  return A.map(row=>row[N]);
}
test('conditioned mobility matches the independent mass plus physical axial-stiffness matrix',()=>{
  const {nodes,m}=fixture(),N=nodes.length,D=3*N,ids=[2,3],barys=[.35,.65],axis=[0,0,1],force=applied(N,ids,barys,axis),A=Array.from({length:D},(_,i)=>Array.from({length:D},(_,j)=>i===j?m.masses[Math.floor(i/3)]:0));
  for(let i=0;i<N-1;i++){
    const delta=sub(nodes[i+1].p,nodes[i].p),n=scale(delta,1/C.norm(delta)),k=m.EA/m.restLengths[i]*dt*dt;
    for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let u=0;u<3;u++)for(let v=0;v<3;v++)A[3*(i+a)+u][3*(i+b)+v]+=k*(a===b?1:-1)*n[u]*n[v];
  }
  const expected=solveDense(A,force.flat()),response=m.response(nodes,m.invMass,dt,ids,barys,axis);
  response.displacements.flat().forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-10));
  assert.ok(Math.abs(response.mobility-work(force,response.displacements))<1e-10);
});
test('conditioned material mobility is reciprocal and positive and preserves force and torque',()=>{
  const {nodes,m}=fixture(),N=nodes.length,idsA=[0,1],barysA=[.2,.8],axisA=[1,0,0],idsB=[4,5],barysB=[.6,.4],axisB=[0,1,0],forceA=applied(N,idsA,barysA,axisA),forceB=applied(N,idsB,barysB,axisB);
  const a=m.response(nodes,m.invMass,dt,idsA,barysA,axisA),b=m.response(nodes,m.invMass,dt,idsB,barysB,axisB);
  assert.ok(Math.abs(work(forceA,b.displacements)-work(forceB,a.displacements))<1e-10);
  for(const [response,force]of [[a,forceA],[b,forceB]]){
    assert.ok(response.mobility>=0);
    const freeMobility=force.reduce((sum,f,i)=>sum+m.invMass[i]*dot(f,f),0);assert.ok(response.mobility<=freeMobility+1e-10);
    const momentum=response.displacements.reduce((sum,d,i)=>add(sum,scale(d,m.masses[i])),[0,0,0]),angular=response.displacements.reduce((sum,d,i)=>add(sum,cross(nodes[i].p,scale(d,m.masses[i]))),[0,0,0]);
    const externalP=force.reduce(add,[0,0,0]),externalL=force.reduce((sum,f,i)=>add(sum,cross(nodes[i].p,f)),[0,0,0]);
    assert.ok(C.norm(sub(momentum,externalP))<1e-10);assert.ok(C.norm(sub(angular,externalL))<1e-10);
  }
  // The full two-contact matrix must remain positive, including cross terms.
  assert.ok(a.mobility*b.mobility-work(forceA,b.displacements)**2>=-1e-10);
});
test('conditioned response and its stored application rotate and translate with the cord',()=>{
  const a=fixture(),rotation=C.rodrigues([.6,-.3,.8]),offset=[.2,-.4,.7],points=a.nodes.map(n=>add(C.mulv(rotation,n.p),offset)),b={nodes:points.map(p=>({p:p.slice(),v:[0,0,0]})),m:Material.create({mass:.06,EA:500,EI:0},points)};b.m.begin(dt);
  const ids=[2,3],barys=[.35,.65],axis=[0,0,1],ra=a.m.response(a.nodes,a.m.invMass,dt,ids,barys,axis),rb=b.m.response(b.nodes,b.m.invMass,dt,ids,barys,C.mulv(rotation,axis));
  assert.ok(Math.abs(ra.mobility-rb.mobility)<1e-10);
  for(let i=0;i<a.nodes.length;i++)assert.ok(C.norm(sub(C.mulv(rotation,ra.displacements[i]),rb.displacements[i]))<1e-10);
  // A second response must not overwrite the first one's stored scratch data.
  a.m.response(a.nodes,a.m.invMass,dt,[4,5],[.5,.5],[1,0,0]);
  ra.apply(1e-5);rb.apply(1e-5);
  for(let i=0;i<a.nodes.length;i++)assert.ok(C.norm(sub(add(C.mulv(rotation,a.nodes[i].p),offset),b.nodes[i].p))<1e-10);
});
test('applying an axial response updates elastic multipliers and retains EA without extra iterations',()=>{
  const N=17,L=.9,points=Array.from({length:N},(_,i)=>[L*i/(N-1),0,0]),nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),m=Material.create({length:L,mass:.06,EA:500,EI:0},points),inv=Array.from(m.invMass);inv[0]=0;m.begin(dt);
  const response=m.response(nodes,inv,dt,[N-1],[1],[1,0,0]),amount=1e-5;
  response.apply(amount);const before=nodes.map(n=>n.p.slice());m.solve(nodes,inv,dt);
  for(let i=0;i<N;i++)assert.ok(C.norm(sub(nodes[i].p,before[i]))<1e-12,'the next stretch solve must retain the conditioned equilibrium');
  let elastic=0,inertial=0;
  for(let i=0;i<N;i++)inertial+=m.masses[i]*dot(sub(nodes[i].p,points[i]),sub(nodes[i].p,points[i]));
  for(let i=0;i<N-1;i++){
    const extension=C.norm(sub(nodes[i+1].p,nodes[i].p))-m.restLengths[i],alpha=m.restLengths[i]/(m.EA*dt*dt);
    assert.ok(Math.abs(extension+alpha*response.stretchLambdaDelta[i]*amount)<1e-12);
    elastic+=m.EA/m.restLengths[i]*extension*extension;
  }
  assert.ok(Math.abs(inertial+dt*dt*elastic-amount*amount*response.mobility)<1e-12,'the response has the mass and physical elastic work predicted by its mobility');
});
