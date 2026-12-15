'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Material=require('../../robo-task/rope-material.js'),C=require('../../robo-task/geometry-core.js');
const length=v=>Math.hypot(...v),difference=(a,b)=>a.map((v,i)=>v-b[i]);
function fixture(points,spec={}){
  const nodes=points.map(p=>({p:p.slice(),v:[0,0,0]})),material=Material.create(spec,points);
  return {nodes,material,inv:Array.from(material.invMass)};
}
function step(f,dt,force=()=>[0,0,0],iterations=4){
  const {nodes,material,inv}=f,old=nodes.map(n=>n.p.slice());
  for(let i=0;i<nodes.length;i++)if(inv[i]){
    const F=force(i,nodes[i]);
    for(let k=0;k<3;k++){nodes[i].v[k]+=F[k]*inv[i]*dt;nodes[i].p[k]+=nodes[i].v[k]*dt;}
  }
  material.begin(dt);for(let i=0;i<iterations;i++)material.solve(nodes,inv,dt);
  for(let i=0;i<nodes.length;i++)for(let k=0;k<3;k++)nodes[i].v[k]=inv[i]?(nodes[i].p[k]-old[i][k])/dt:0;
  material.damp(nodes,inv,dt);
}
const straight=(N,L,vertical=false)=>Array.from({length:N},(_,i)=>vertical?[0,0,-L*i/(N-1)]:[L*i/(N-1),0,0]);
const momentum=f=>f.nodes.reduce((p,n,i)=>p.map((v,k)=>v+f.material.masses[i]*n.v[k]),[0,0,0]);
const angular=f=>f.nodes.reduce((p,n,i)=>{const a=n.p,b=n.v,m=f.material.masses[i];return [p[0]+m*(a[1]*b[2]-a[2]*b[1]),p[1]+m*(a[2]*b[0]-a[0]*b[2]),p[2]+m*(a[0]*b[1]-a[1]*b[0])];},[0,0,0]);

test('SI material parameters preserve total rest length and Voronoi-lumped mass across meshes',()=>{
  for(const N of [25,49,73]){
    const {material:m}=fixture(straight(N,.9),{length:.9,mass:.06,axial_stiffness:500,bending_stiffness:2e-5});
    assert.ok(Math.abs(m.masses.reduce((a,b)=>a+b,0)-.06)<1e-14);
    assert.ok(Math.abs(m.restLengths.reduce((a,b)=>a+b,0)-.9)<1e-14);
    assert.ok(Math.abs(m.masses[1]-2*m.masses[0])<1e-14);
    assert.ok(Math.abs(m.masses[N-2]-2*m.masses[N-1])<1e-14);
    assert.equal(m.EA,500);assert.equal(m.EI,2e-5);
  }
  assert.throws(()=>Material.create({},[[0,0,0],[0,0,0],[1,0,0]]),/zero-length/);
});

test('hanging self-weight extension matches EA analytically without mesh or timestep retuning',()=>{
  const L=.9,mass=.06,EA=500,expected=mass*9.81*L/(2*EA),results=[];
  for(const N of [25,49,73])for(const dt of [1/120,1/240]){
    const f=fixture(straight(N,L,true),{length:L,mass,EA,EI:0,stretch_damping:.002});f.inv[0]=0;
    for(let s=0;s<2/dt;s++)step(f,dt,i=>[0,0,-f.material.masses[i]*9.81]);
    const extension=-f.nodes.at(-1).p[2]-L;results.push(extension);
    assert.ok(Math.abs(extension-expected)<1e-8,`N=${N}, dt=${dt}: extension ${extension} vs ${expected}`);
    const support=f.material.forces(f.nodes,dt)[0];
    assert.ok(Math.abs(support[2]+(mass-f.material.masses[0])*9.81)<1e-6,'the fixed endpoint receives the supported distributed weight');
  }
  assert.ok(Math.max(...results)-Math.min(...results)<1e-8);
});

test('the bending stiffness matches a weak-load discrete cantilever across mesh and timestep',()=>{
  const L=.1,EI=2e-5,F=2e-5;
  for(const N of [25,49,73])for(const dt of [1/120,1/240]){
    const f=fixture(straight(N,L),{length:L,mass:1/150,EA:500,EI,bend_damping:.2,stretch_damping:.002});f.inv[0]=f.inv[1]=0;
    for(let s=0;s<3/dt;s++)step(f,dt,i=>[0,0,i===N-1?-F:0],12);
    const n=N-1,h=L/n,expected=F/EI*h*h*h*(n-1)*n*(2*n-1)/6,deflection=-f.nodes.at(-1).p[2];
    assert.ok(Math.abs(deflection-expected)/expected<.06,`N=${N}, dt=${dt}: deflection ${deflection} vs ${expected}`);
    assert.ok(f.material.diagnostics(f.nodes).maxStrain<1e-6);
  }
});

test('a freely suspended cord follows the catenary rather than a remembered seed curve',()=>{
  const L=.9,span=.6;let lo=.05,hi=2;
  for(let i=0;i<60;i++){const a=(lo+hi)/2;if(2*a*Math.sinh(span/(2*a))>L)lo=a;else hi=a;}
  const a=(lo+hi)/2,sag=a*(Math.cosh(span/(2*a))-1),results=[];
  for(const N of [25,49,73])for(const dt of [1/120,1/240]){
    const points=Array.from({length:N},(_,i)=>{const s=L*(i/(N-1)-.5),x=a*Math.asinh(s/a);return [x,0,.5+a*(Math.cosh(x/a)-Math.cosh(span/(2*a)))];});
    const f=fixture(points,{length:L,mass:.06});f.inv[0]=f.inv[N-1]=0;
    for(let s=0;s<3/dt;s++)step(f,dt,i=>[0,0,-f.material.masses[i]*9.81]);
    const actual=.5-f.nodes[(N-1)/2].p[2];results.push(actual);
    assert.ok(Math.abs(actual-sag)<.001,`N=${N}, dt=${dt}: sag ${actual} vs ${sag}`);
    assert.ok(f.material.diagnostics(f.nodes).maxStrain<.002);
  }
  assert.ok(Math.max(...results)-Math.min(...results)<.0006);
});

test('bending and axial solves rotate and translate with the cord',()=>{
  const points=Array.from({length:9},(_,i)=>[i*.025,.012*Math.sin(i*.4),.01*Math.cos(i*.5)]),rotation=C.rodrigues([.6,-.3,.8]),offset=[.2,-.4,.7];
  const a=fixture(points,{mass:.02,EA:300,EI:.0002}),b=fixture(points.map(p=>C.add(C.mulv(rotation,p),offset)),{mass:.02,EA:300,EI:.0002});
  a.material.begin(1/240);b.material.begin(1/240);
  for(let i=0;i<5;i++){a.material.solve(a.nodes,a.inv,1/240);b.material.solve(b.nodes,b.inv,1/240);}
  for(let i=0;i<points.length;i++)assert.ok(length(difference(C.add(C.mulv(rotation,a.nodes[i].p),offset),b.nodes[i].p))<1e-10);
});

test('internal damping is passive and preserves free linear and angular momentum',()=>{
  const f=fixture(Array.from({length:13},(_,i)=>[.02*i,.03*Math.sin(i*.5),.02*Math.cos(i*.4)]),{mass:.04,EA:500,EI:2e-5});
  f.nodes.forEach((n,i)=>{n.v=[.2+Math.sin(i*.7),-.1+.5*Math.cos(i*.4),.3*Math.sin(i*.3)];});
  const before=f.material.diagnostics(f.nodes).kineticEnergy,P=momentum(f),L=angular(f),points=f.nodes.map(n=>n.p.slice());
  f.material.begin(1/240);f.material.damp(f.nodes,f.inv,1/240);
  assert.ok(f.material.diagnostics(f.nodes).kineticEnergy<before*.99);
  assert.ok(length(difference(momentum(f),P))<1e-10);assert.ok(length(difference(angular(f),L))<1e-10);
  assert.deepEqual(f.nodes.map(n=>n.p),points);
});

test('releasing a large U bend cannot inject energy or remove centre-of-mass motion',()=>{
  for(const N of [25,49,73]){
    const L=.9,points=Array.from({length:N},(_,i)=>{const a=i/(N-1)*Math.PI;return [L/Math.PI*Math.cos(a),L/Math.PI*Math.sin(a),0];}),f=fixture(points,{length:L,mass:.06});
    f.nodes.forEach(n=>{n.v=[.3,-.2,.1];});const before=f.material.diagnostics(f.nodes).totalEnergy,P=momentum(f);let maximum=0;
    for(let s=0;s<240;s++){step(f,1/240);maximum=Math.max(maximum,f.material.diagnostics(f.nodes).totalEnergy);}
    assert.ok(maximum<=before*1.001);assert.ok(f.material.diagnostics(f.nodes).totalEnergy<before);
    assert.ok(length(difference(momentum(f),P))<1e-10);assert.ok(f.material.diagnostics(f.nodes).maxStrain<.005);
  }
});

test('a nearly doubled-back kink relaxes without a singular force or artificial speed cap',()=>{
  const f=fixture([[0,0,0],[.02,0,0],[0,.00001,0]],{length:.04,mass:.001,EA:500,EI:2e-5}),energy=f.material.diagnostics(f.nodes).totalEnergy;
  let maximum=0;
  for(let s=0;s<240;s++){step(f,1/240,undefined,8);maximum=Math.max(maximum,f.material.diagnostics(f.nodes).totalEnergy);}
  const after=f.material.diagnostics(f.nodes);
  assert.ok(maximum<=energy*1.001);assert.ok(after.elasticEnergy<energy*.01);assert.ok(after.maxStrain<.001);
  assert.ok(f.nodes.every(n=>[...n.p,...n.v].every(Number.isFinite)));
});
