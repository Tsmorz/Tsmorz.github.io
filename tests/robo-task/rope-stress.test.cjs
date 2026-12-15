'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Rope=require('../../robo-task/rope-core.js'),Contact=require('../../robo-task/rope-contact.js'),C=require('../../robo-task/geometry-core.js'),P=require('../../robo-task/physics-core.js'),Robot=require('../../robo-task/robot-core.js');
const I=[1,0,0,0,1,0,0,0,1],dt=1/240;
const scale=(p,s)=>p.map(v=>v*s),unit=p=>scale(p,1/C.norm(p)),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

// Equal material spacing avoids changing the local line density in the curved
// fixtures. Both are initially disjoint 10 mm tubes, released 18 cm above a table.
function sampledCurve(fn,N=49){
  const raw=Array.from({length:2001},(_,i)=>fn(i/2000)),arc=[0];
  for(let i=1;i<raw.length;i++)arc.push(arc.at(-1)+C.norm(C.sub(raw[i],raw[i-1])));
  const scale=.9/arc.at(-1),points=[];let segment=0;
  for(let i=0;i<N;i++){
    const distance=i/(N-1)*arc.at(-1);
    while(segment<raw.length-2&&arc[segment+1]<distance)segment++;
    const u=(distance-arc[segment])/(arc[segment+1]-arc[segment]);
    points.push(raw[segment].map((x,k)=>(x+(raw[segment+1][k]-x)*u)*scale));
  }
  const bottom=Math.min(...points.map(p=>p[2]));
  return points.map(p=>[p[0],p[1],p[2]-bottom+.18]);
}
function totalEnergy(rope){
  return rope.material.diagnostics(rope.nodes).totalEnergy+rope.nodes.reduce((sum,n,i)=>sum+rope.masses[i]*9.81*n.p[2],0);
}
const fixtures={
  'loose helical coil':t=>[Math.cos(t*2*Math.PI*1.35),Math.sin(t*2*Math.PI*1.35),.3*t],
  'open trefoil':u=>{const t=.25+u*(2*Math.PI-.5);return [(2+Math.cos(3*t))*Math.cos(2*t),(2+Math.cos(3*t))*Math.sin(2*t),Math.sin(3*t)];}
};
for(const [name,curve]of Object.entries(fixtures))test(`a dropped ${name} dissipates impact energy without strand or table crossings`,()=>{
  const table={R:I,t:[0,0,0],size:[2,2],thick:.03},rope=Rope.rope({key:'stress',points:sampledCurve(curve)},table),W=P.world({table,gripper:Robot.gripper(Robot.model())});
  W.cables.push(rope);
  for(let i=0;i<rope.nodes.length-1;i++)for(let j=i+2;j<rope.nodes.length-1;j++)assert.ok(Contact.closest(rope.nodes[i].p,rope.nodes[i+1].p,rope.nodes[j].p,rope.nodes[j+1].p).distance>=2*rope.radius,'release starts with disjoint tubes');
  const initialEnergy=totalEnergy(rope);let selfContact=false,minSeparation=Infinity,maxStrain=0;
  for(let frame=0;frame<360;frame++){
    const old=rope.nodes.map(n=>n.p.slice());W.step(dt);
    assert.ok(totalEnergy(rope)<=initialEnergy*1.001,'passive release must not create mechanical energy');
    assert.ok(rope.nodes.every(n=>n.p[2]>=rope.radius-1e-8),'the finite table remains a supporting surface');
    maxStrain=Math.max(maxStrain,rope.diagnostics.maxStrain);selfContact||=rope.selfContacts>0;
    for(let i=0;i<rope.nodes.length-1;i++)for(let j=i+2;j<rope.nodes.length-1;j++){
      const a=rope.nodes[i].p,b=rope.nodes[i+1].p,c=rope.nodes[j].p,d=rope.nodes[j+1].p,q=Contact.closest(a,b,c,d);
      minSeparation=Math.min(minSeparation,q.distance);
      if(q.distance<.04)assert.equal(Rope.crossing(old[i],old[i+1],old[j],old[j+1],a,b,c,d),null,'over/under order survives the whole fixed step');
    }
  }
  assert.ok(selfContact,'the fixture must exercise interacting strands');
  assert.ok(minSeparation>=.009,'default impact convergence keeps centreline overlap below 1 mm');
  assert.ok(maxStrain<.05,'contact projections must not leave excessive transient axial strain');
  assert.ok(totalEnergy(rope)<initialEnergy*.1,'the dropped cord settles through contact and internal damping');
});

test('two finite grippers draw a loose open trefoil into a loaded knot without crossing strands',()=>{
  const table={R:I,t:[0,0,0],size:[2,2],thick:.03},points=sampledCurve(fixtures['open trefoil']).map(p=>[p[0],p[1],p[2]+.06]),rope=Rope.rope({key:'cinch',points},table),W=P.world({table,gripper:Robot.gripper(Robot.model())});
  const hands=[{side:1,index:0,next:1},{side:-1,index:48,next:47}].map(h=>{
    const p=rope.nodes[h.index].p,tangent=C.sub(rope.nodes[h.next].p,p),x=unit([tangent[0],tangent[1],0]),z=[0,0,1],y=cross(z,x),R=[x[0],y[0],z[0],x[1],y[1],z[1],x[2],y[2],z[2]];
    const target=C.add(p,scale(unit(tangent),.005)),wrist=C.sub(target,C.mulv(R,[0,0,-.102]));
    return {...h,R,t:wrist,start:wrist.slice()};
  });
  function frame(){W.setRobot({hands:hands.map(h=>({side:h.side,pose:{R:h.R,t:h.t.slice()},opening:0}))});W.step(dt);}
  // Start with the loose cord between closed finite pads. The actual opposed
  // contact faces must acquire its material patches; no pin is inserted here.
  for(let i=0;i<120;i++)frame();W.cables.push(rope);
  const initialSpan=C.norm(C.sub(points[0],points.at(-1))),direction=unit(C.sub(points[0],points.at(-1)));let relaxedLoads,minSeparation=Infinity,maxStrain=0;
  for(let i=0;i<2400;i++){
    const draw=Math.min(.25,Math.max(0,i*dt-.5)*.035);
    hands[0].t=C.add(hands[0].start,scale(direction,draw));hands[1].t=C.add(hands[1].start,scale(direction,-draw));
    const old=rope.nodes.map(n=>n.p.slice());frame();
    assert.equal(rope.pins.size,2,'both finite pad footprints retain the cord');
    assert.ok(rope.pins.get('1').segment<2&&rope.pins.get('-1').segment>45,'the grippers retain their original end patches');
    assert.ok(Object.values(rope.reactions).every(r=>Number.isFinite(r.load)&&r.force.every(Number.isFinite)),'current loads remain finite');
    maxStrain=Math.max(maxStrain,rope.diagnostics.maxStrain);
    if(i===240)relaxedLoads=[rope.reactions[1].load,rope.reactions[-1].load];
    for(let a=0;a<48;a++)for(let b=a+2;b<48;b++){
      const p=rope.nodes[a].p,q=rope.nodes[a+1].p,r=rope.nodes[b].p,s=rope.nodes[b+1].p,distance=Contact.closest(p,q,r,s).distance;
      minSeparation=Math.min(minSeparation,distance);
      if(distance<.04)assert.equal(Rope.crossing(old[a],old[a+1],old[b],old[b+1],p,q,r,s),null,'end pulling must preserve over/under order through the fixed step');
    }
  }
  assert.ok(C.norm(C.sub(rope.nodes[0].p,rope.nodes.at(-1).p))>initialSpan+.48,'the actual cord ends follow the outward draw');
  assert.ok(rope.selfContacts>=4,'interlocking strand contacts persist after cinching');
  assert.ok(rope.reactions[1].load>relaxedLoads[0]+.05&&rope.reactions[-1].load>relaxedLoads[1]+.05,'both hands feel the growing cinch load');
  assert.ok(minSeparation>.009,'the 10 mm cord keeps less than 1 mm contact overlap');
  assert.ok(maxStrain<.03,'finite grip/contact splitting stays bounded while tightening');
});
