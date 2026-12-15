// Look around from a fixed robot-eye position. Camera motion never changes robot targets.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./geometry-core.js'));
  else root.RoboView=factory(root.RoboMath);
})(globalThis,function(C){
  'use strict';
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),scale=(a,s)=>a.map(v=>v*s);
  const unit=a=>scale(a,1/C.norm(a)),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const LIMIT=85*Math.PI/180;
  function eyes(base,yaw,pitch,w,h,upAxis=[0,0,1]){
    const vertical=unit(upAxis),initial=Math.asin(Math.max(-1,Math.min(1,dot(base.fwd,vertical))));
    const flat=unit(C.sub(base.fwd,scale(vertical,dot(base.fwd,vertical))));
    const heading=C.mulv(C.rodrigues(scale(vertical,Number.isFinite(yaw)?yaw:0)),flat);
    const angle=Math.max(-LIMIT,Math.min(LIMIT,initial+(Number.isFinite(pitch)?pitch:0)));
    const fwd=C.add(scale(heading,Math.cos(angle)),scale(vertical,Math.sin(angle)));
    const right=unit(cross(heading,vertical)),up=unit(cross(right,fwd)),eye=base.eye.slice();
    const f=h/2/Math.tan(base.fov*Math.PI/360);
    return {...base,eye,fwd,right,up,project(point){
      const d=C.sub(point,eye),z=dot(d,fwd);if(z<.001)return null;
      return [w/2+f*dot(d,right)/z,h/2-f*dot(d,up)/z,z];
    }};
  }
  return {eyes,LIMIT};
});
