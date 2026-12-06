// A measured asymmetric planar IR target. Detection orders actual bright spots
// by their projective geometry; no source labels or camera poses enter matching.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./tracker-core.js'));
  else root.IRTargetCore = factory(root.TagCore);
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const pattern = [[-3,-2],[3,-2],[3,2],[-3,2],[-2.1,-1.25],[-.75,-1.05],[.55,-1.35],[1.95,-1.1],[-2.15,.05],[-.55,-.2],[.8,.15],[2.1,-.05],[-1.9,1.25],[-.8,.95],[.45,1.3],[1.8,1.05]];
  const finite = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  function layout(spacing) {
    const s = Number.isFinite(Number(spacing)) && Number(spacing) >= .003 && Number(spacing) <= .1 ? Number(spacing) : .015;
    return { format:'ir-led-target/1', spacing:s, points:pattern.map((p)=>[p[0]*s,p[1]*s,0]), center:[0,0,0] };
  }
  function hull(points) {
    const sorted = points.map((p,index)=>({p,index})).sort((a,b)=>a.p[0]-b.p[0]||a.p[1]-b.p[1]);
    const cross = (a,b,c)=>(b.p[0]-a.p[0])*(c.p[1]-a.p[1])-(b.p[1]-a.p[1])*(c.p[0]-a.p[0]);
    const half = (list)=>{const out=[];for(const p of list){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=0)out.pop();out.push(p);}return out;};
    return half(sorted).slice(0,-1).concat(half(sorted.slice().reverse()).slice(0,-1)).map((p)=>p.index);
  }
  function normalise(points) {
    const center=[0,1].map((k)=>points.reduce((s,p)=>s+p[k],0)/points.length), rms=Math.sqrt(points.reduce((s,p)=>s+distance(p,center)**2,0)/points.length);
    if (!(rms>1e-9)) return null;
    const scale=Math.SQRT2/rms,T=[scale,0,-scale*center[0],0,scale,-scale*center[1],0,0,1];
    return {points:points.map((p)=>[(p[0]-center[0])*scale,(p[1]-center[1])*scale]),T,inverse:[1/scale,0,center[0],0,1/scale,center[1],0,0,1]};
  }
  function homography(source,destination) {
    const a=normalise(source),b=normalise(destination);if(!a||!b)return null;
    const A=Array.from({length:8},()=>Array(8).fill(0)),rhs=Array(8).fill(0);
    a.points.forEach(([x,y],i)=>{const [u,v]=b.points[i];for(const [row,z] of [[[x,y,1,0,0,0,-u*x,-u*y],u],[[0,0,0,x,y,1,-v*x,-v*y],v]])for(let j=0;j<8;j++){rhs[j]+=row[j]*z;for(let k=0;k<8;k++)A[j][k]+=row[j]*row[k];}});
    const inv=C.minv(A);if(!inv)return null;
    const h=inv.map((row)=>row.reduce((s,v,i)=>s+v*rhs[i],0)).concat(1);
    const H=C.mul3(b.inverse,C.mul3(h,a.T));return H.every(Number.isFinite)?H:null;
  }
  function project(H,p) {const d=H[6]*p[0]+H[7]*p[1]+H[8];return Math.abs(d)>1e-10?[(H[0]*p[0]+H[1]*p[1]+H[2])/d,(H[3]*p[0]+H[4]*p[1]+H[5])/d]:null;}
  function assignment(H,points,gate) {
    const projected=pattern.map((p)=>project(H,p));if(projected.some((p)=>!p))return null;
    const used=new Set(),indices=[];let sum=0;
    for(const p of projected){const choices=points.map((q,index)=>({index,error:distance(p,q)})).sort((a,b)=>a.error-b.error);if(!choices.length||choices[0].error>gate||used.has(choices[0].index)||choices[1]?.error-choices[0].error<.6)return null;used.add(choices[0].index);indices.push(choices[0].index);sum+=choices[0].error**2;}
    return {indices,rms:Math.sqrt(sum/pattern.length)};
  }
  function poseOf(H,cam,spacing,objectPoints,imagePoints) {
    if(!cam||!(cam.fx>0&&cam.fy>0))return null;
    const column=(j)=>[(H[j]-cam.cx*H[6+j])/cam.fx,(H[3+j]-cam.cy*H[6+j])/cam.fy,H[6+j]];
    let a=column(0),b=column(1),t=column(2),scale=2/(C.norm(a)+C.norm(b));
    if(t[2]*scale<0)scale=-scale;
    a=a.map((v)=>v*scale);b=b.map((v)=>v*scale);t=t.map((v)=>v*scale*spacing);
    const an=C.norm(a);if(!(an>0&&t[2]>0))return null;a=a.map((v)=>v/an);
    const dot=a.reduce((s,v,i)=>s+v*b[i],0);b=b.map((v,i)=>v-dot*a[i]);const bn=C.norm(b);if(!(bn>1e-8))return null;b=b.map((v)=>v/bn);
    const c=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],R=[a[0],b[0],c[0],a[1],b[1],c[1],a[2],b[2],c[2]];
    const refined=C.refinePose(cam,objectPoints,imagePoints,{R,t});return refined&&Number.isFinite(refined.rms)?{R:refined.R,t:refined.t,rms:refined.rms}:null;
  }
  function match(input,cam,options) {
    const o=options||{},target=layout(o.spacing),raw=(input||[]).map((p)=>Array.isArray(p)?p:p?.p||p?.point).filter(finite);
    if(raw.length<16||raw.length>40)return null;
    const undistort=cam&&cam.fx>0&&cam.fy>0&&!cam.guess;
    const points=raw.map((p)=>{if(!undistort)return p;const q=C.undistort(cam,p[0],p[1]);return [q[0]*cam.fx+cam.cx,q[1]*cam.fy+cam.cy];});
    const outer=hull(points);if(outer.length!==4)return null;
    const size=Math.max(...points.map((p)=>p[0]))-Math.min(...points.map((p)=>p[0]));
    if(size<18)return null;
    const gate=Math.min(6,Math.max(1.75,size*.025)),candidates=[];
    for(const direction of [1,-1])for(let offset=0;offset<4;offset++){
      const quad=Array.from({length:4},(_,i)=>points[outer[(offset+direction*i+8)%4]]);
      let H=homography(pattern.slice(0,4),quad),picked=H&&assignment(H,points,gate);if(!picked)continue;
      for(let i=0;i<2;i++){const next=homography(pattern,picked.indices.map((j)=>points[j]));if(!next)break;H=next;picked=assignment(H,points,gate);if(!picked)break;}
      if(picked)candidates.push({...picked,H});
    }
    candidates.sort((a,b)=>a.rms-b.rms);const best=candidates[0];
    if(!best||best.rms>Math.min(2,Math.max(.7,size*.012))||(candidates[1]&&candidates[1].rms-best.rms<.35))return null;
    const ids=pattern.map((_,i)=>i),pts=best.indices.map((i)=>raw[i].slice()),pose=poseOf(best.H,cam,target.spacing,target.points,pts);
    const projected=project(best.H,[0,0]);
    // The target origin is a measured physical point. Project through the
    // distortion model when available, not the centroid of visible emitters.
    const center=pose?C.project(cam,pose.t):projected;
    return {ids,pts,center,rms:best.rms,pose,objectPoints:target.points,spacing:target.spacing,indices:best.indices.slice()};
  }
  return {layout,match};
});
