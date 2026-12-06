// Demo targets genuinely cover image edges and vary pose; no source pose enters calibration.
module.exports=function({check}){
 const fs=require('fs'),vm=require('vm'),C=require('../../tag-tracker/tracker-core'),Q=require('../../tag-tracker/ir-calibration-core'),Target=require('../../tag-tracker/ir-target-core');
 const I=[1,0,0,0,1,0,0,0,1],cam=C.guessIntrinsics(1280,720,70),centre=[0,.05,1.35];
 const DEMO={intr:cam,cams:[{R:I,t:[0,0,0]},C.lookAt([-.8,-.25,.45],centre),C.lookAt([.75,-.4,.55],centre)]};
 const source=fs.readFileSync(require('path').join(__dirname,'../../tag-tracker/app-demo.js'),'utf8'),context={C,DEMO,window:{IRTargetCore:Target}};
 vm.createContext(context);vm.runInContext(source.slice(source.indexOf('function irDemoCalibrationTarget('),source.indexOf('async function startIrDemo(')),context);
 for(let cameraIndex=0;cameraIndex<3;cameraIndex++){
  const views=[];let allInside=true;
  for(let t=0;t<15.6;t+=.08){
   const target=context.irDemoCalibrationTarget(t,'lens',cameraIndex,.015),pose=C.compose(C.inverse(DEMO.cams[cameraIndex]),target.pose);
   const pts=target.layout.points.map(p=>C.project(cam,C.add(C.mulv(pose.R,p),pose.t)));
   allInside&&=pts.every(p=>p&&p[0]>1&&p[0]<cam.w-2&&p[1]>1&&p[1]<cam.h-2);views.push({pts,pose});
  }
  const coverage=Q.coverage(views,cam.w,cam.h,{cols:8,rows:6});
  check(allInside&&coverage.fraction>=.9&&coverage.quadrants.every(n=>n>0)&&Object.values(coverage.edges).every(n=>n>0),`IR lens painting reaches every image region and all four edges while keeping the complete measured LED target visible in camera${cameraIndex+1}`);
  check(coverage.depth.max/coverage.depth.min>1.4&&coverage.viewDiversity.maxTiltDegrees>30,'IR lens painting varies target depth and tilt instead of repeating one flat central pose');
 }
 const paired=[[],[]];
 for(let t=0;t<24;t+=.1){
  const target=context.irDemoCalibrationTarget(t,'stereo',0,.015),centers=DEMO.cams.map(T=>C.project(cam,C.compose(C.inverse(T),target.pose).t));
  const visible=DEMO.cams.map(T=>target.layout.points.every(p=>{const uv=C.project(cam,C.compose(C.inverse(T),{R:I,t:C.add(target.pose.t,C.mulv(target.pose.R,p))}).t);return uv&&uv[0]>1&&uv[0]<cam.w-2&&uv[1]>1&&uv[1]<cam.h-2;}));
  for(let i=1;i<3;i++)if(visible[0]&&visible[i])paired[i-1].push({a:centers[0],b:centers[i]});
 }
 check(paired.every(pairs=>pairs.length>=40),'IR stereo painting provides many actual simultaneous overlapping camera views instead of assuming off-screen points were captured');
 for(let i=1;i<3;i++){
  const quality=Q.stereoQuality(paired[i-1],cam,cam,DEMO.cams[i]);
  check(quality.validCount>=40&&quality.epipolarRmsPx<1e-6&&quality.reprojectionRmsPx<1e-6,'IR stereo painting keeps the same physical target reference point across independent camera images');
 }
};
if(require.main===module){let failures=0;module.exports({check(ok,message){console.log((ok?' ok ':' FAIL ')+message);if(!ok)failures++;}});process.exitCode=failures?1:0;}
