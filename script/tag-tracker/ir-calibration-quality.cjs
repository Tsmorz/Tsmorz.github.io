module.exports=function({check}){
  const C=require('../../tag-tracker/tracker-core'),Q=require('../../tag-tracker/ir-calibration-core'),Target=require('../../tag-tracker/ir-target-core');
  const cam={...C.guessIntrinsics(1280,720,70),guess:false},I=[1,0,0,0,1,0,0,0,1],T={R:C.rodrigues([.03,-.15,.02]),t:[.4,.03,.05]},inverse=C.inverse(T);
  const points=Array.from({length:80},(_,i)=>[.35*Math.sin(i*.37),.2*Math.cos(i*.51),1.5+.4*Math.sin(i*.27)]),pairs=points.map(p=>({a:C.project(cam,p),b:C.project(cam,C.compose(inverse,{R:I,t:p}).t)}));
  const good=Q.stereoQuality(pairs,cam,cam,T),bad=Q.stereoQuality(pairs.map((p,i)=>({a:p.a,b:[p.b[0]+Math.sin(i*1.7),p.b[1]+Math.cos(i*1.3)]})),cam,cam,T);
  check(good.validCount===80&&good.epipolarRmsPx<1e-6&&good.reprojectionRmsPx<1e-6&&bad.epipolarRmsPx>.3,'stereo accuracy metrics measure actual independent epipolar/reprojection residuals and increase with pixel error');
  const scaled=Q.stereoQuality(pairs,cam,cam,{...T,t:T.t.map(v=>v*2)});
  check(scaled.epipolarRmsPx<1e-6&&Math.abs(scaled.depthSigmaPerPixel.median/good.depthSigmaPerPixel.median-2)<1e-5,'low stereo pixel residual does not certify metric scale: depth sensitivity still depends on the measured baseline');
  const center=Q.coverage(Array.from({length:50},()=>({center:[640,360]})),1280,720,{cols:8,rows:6}),screen=Q.coverage(Array.from({length:48},(_,i)=>({pts:[[(i%8+.5)*160,(Math.floor(i/8)+.5)*120]]})),1280,720,{cols:8,rows:6});
  check(center.fraction===1/48&&center.edgeFraction===0&&screen.fraction===1&&screen.edgeFraction===1&&screen.quadrants.every(v=>v>0),'painting coverage distinguishes repeated centre samples from the whole image including all four edges and quadrants');
  const coverage=Q.coverage([{pts:[[30,30]],pose:{R:I,t:[0,0,.6]}},{pts:[[1200,650]],pose:{R:C.rodrigues([.4,-.3,0]),t:[.1,0,1.2]}}],1280,720,{cols:8,rows:6});
  check(coverage.depth.ratio===2&&coverage.viewDiversity.maxTiltDegrees>20&&coverage.viewDiversity.maxRotationDegrees>20,'calibration acquisition reports target distance and tilt diversity separately from pixel fit accuracy');
  const target=Target.layout(),views=Array.from({length:10},(_,i)=>({ids:target.points.map((_,j)=>15-j),pts:target.points.map((_,j)=>[200+j*9,150+i*8]),time:i})),before=JSON.stringify(views),split=Q.splitViews(views),prepared=Q.lensViews(target,views,1280,720);
  check(split.train.length===8&&split.validation.length===2&&split.validationIndices.join() ==='4,9'&&JSON.stringify(views)===before,'validation holds out complete deterministic captures without mutating neighbouring LED measurements');
  check(prepared.views.length===10&&prepared.planar&&prepared.views[0].objectPoints[0].join()===target.points[15].join()&&prepared.views[0].imagePoints[0].join()===views[0].pts[0].join(),'lens capture preparation follows measured target IDs rather than image-array order');
  check(Q.lensViews({points:Array.from({length:8},(_,i)=>[i*.01,0,0])},views,1280,720).error,'lens calibration rejects collinear targets that cannot determine a lens model');
  const pose={R:C.rodrigues([.2,.3,.1]),t:[.1,.05,.7]},lensCaptures=[{objectPoints:target.points,imagePoints:target.points.map(p=>C.project(cam,C.add(C.mulv(pose.R,p),pose.t)))}];
  const exactLens=Q.lensQuality(lensCaptures,cam,[pose]),incorrectLens=Q.lensQuality(lensCaptures,{...cam,fx:cam.fx+25},[pose]);
  check(exactLens.rmsPx===0&&exactLens.sampleCount===16&&incorrectLens.rmsPx>1&&Number.isFinite(incorrectLens.rmsPx),'lens validation reports finite two-dimensional pixel errors and distinguishes a wrong focal calibration');
};
if(require.main===module){let failed=0;module.exports({check(ok,s){console.log((ok?'ok ':'FAIL ')+s);if(!ok)failed++;}});process.exitCode=failed?1:0;}
