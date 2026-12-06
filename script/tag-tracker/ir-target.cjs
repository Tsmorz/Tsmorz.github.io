// Measured target geometry is a verification oracle only. Matching gets pixels.
module.exports=function({check}){
  const C=require('../../tag-tracker/tracker-core'),T=require('../../tag-tracker/ir-target-core');
  const cam={...C.guessIntrinsics(1280,720,70),dist:[-.11,.025,.001,-.002,0],guess:false},target=T.layout(.015);
  check(target.points.length===16&&target.points.every(p=>p[2]===0)&&target.spacing===.015,'IR lens target contains sixteen measured metric planar LEDs with an explicit physical origin');
  let scenes=0,maxError=0,correct=true,centerError=0;
  for(const rotation of [[0,0,0],[.4,-.3,.8],[-.5,.2,-1.2],[.3,.45,2.4]])for(const offset of [[-.25,-.12,.8],[.27,.14,.9],[.01,.02,.55]]){
    const R=C.rodrigues(rotation),truth=target.points.map(p=>C.project(cam,C.add(C.mulv(R,p),offset))),raw=truth.map((p,i)=>({p:[p[0]+.08*Math.sin(i*2.1),p[1]+.08*Math.cos(i*1.3)]})).reverse(),copy=JSON.stringify(raw);
    const m=T.match(raw,cam,{spacing:.015});
    if(!m){correct=false;continue;}
    scenes++;correct&&=JSON.stringify(raw)===copy&&new Set(m.indices).size===16;
    for(let i=0;i<16;i++)maxError=Math.max(maxError,Math.hypot(m.pts[i][0]-truth[i][0],m.pts[i][1]-truth[i][1]));
    const expected=C.project(cam,offset);centerError=Math.max(centerError,Math.hypot(m.center[0]-expected[0],m.center[1]-expected[1]));
  }
  check(correct&&scenes===12&&maxError<.12&&centerError<.12,'IR target resolves actual emitter indices through distortion, tilt, image rotation and array permutation without source labels');
  let unknownLens=0;
  for(let row=0;row<4;row++)for(let col=0;col<6;col++){
    const z=.65,offset=[((.12+.15*col)*cam.w-cam.cx)/cam.fx*z,((.15+.23*row)*cam.h-cam.cy)/cam.fy*z,z],rotation=C.rodrigues([.3*Math.sin(row+col),.4*Math.cos(row-col),.2]);
    const pixels=target.points.map(p=>C.project(cam,C.add(C.mulv(rotation,p),offset))).reverse();
    const match=T.match(pixels,{...cam,guess:true,dist:[0,0,0,0,0]});
    if(match&&match.ids.every((id)=>Math.hypot(match.pts[id][0]-pixels[15-id][0],match.pts[id][1]-pixels[15-id][1])<1e-9))unknownLens++;
  }
  check(unknownLens===24,'IR target ordering remains identifiable across the whole distorted image before the lens itself is calibrated');
  const R=C.rodrigues([.3,-.2,.6]),position=[.08,.04,.75],pixels=target.points.map(p=>C.project(cam,C.add(C.mulv(R,p),position)));
  const measured=T.match(pixels,cam,{spacing:.015});
  check(measured&&C.norm(C.sub(measured.pose.t,position))<1e-6&&C.angleOf(C.mul3(measured.pose.R,C.tr3(R)))<1e-6,'IR target pose and physical origin come from measured projective correspondences, not a visible-point centroid');
  check(T.match(pixels.slice(0,15),cam)===null&&T.match(Array(16).fill([20,30]),cam)===null,'IR lens matching refuses missing emitters and degenerate bright pools');
  const mirrored=pixels.map(p=>[1280-p[0],p[1]]),reflection=T.match(mirrored,cam);
  check(!reflection||reflection.rms<.5,'target image reflection is handled only by an explicitly fitted projective correspondence');
};
if(require.main===module){let failed=0;module.exports({check(ok,s){console.log((ok?'ok ':'FAIL ')+s);if(!ok)failed++;}});process.exitCode=failed?1:0;}
