// Exercise the actual IR calibration acquisition and asynchronous save contract.
module.exports=function({check}){
  const fs=require('fs'),vm=require('vm'),path=require('path'),C=require('../../tag-tracker/tracker-core'),IR=require('../../tag-tracker/ir-core'),Target=require('../../tag-tracker/ir-target-core'),Q=require('../../tag-tracker/ir-calibration-core');
  const elements=new Map(),writes=[],messages=[];let resets=0;
  const $=id=>{if(!elements.has(id))elements.set(id,{value:'',dataset:{},innerHTML:'',textContent:'',hidden:false,parentElement:{hidden:false}});return elements.get(id);};
  const cam={...C.guessIntrinsics(1280,720,70),guess:false},I=[1,0,0,0,1,0,0,0,1],cams=[0,1].map(i=>({key:'cam-'+i,n:i+1,label:'device-'+i,session:10+i,cam:{...cam},T:{R:I,t:[i*.3,0,0]}}));
  const S={settings:{marker:'ir',irShape:'rigid',irDiameter:.08},irCalTarget:'lens',markerEpoch:4,cams,calibs:{},worker:{postMessage:m=>messages.push(m)}};
  const context={S,C,window:{IRCore:IR,IRTargetCore:Target,IRCalibrationCore:Q},Map,Set,Number,Math,Date,Blob,$,store:{get:()=>({}),set:(...args)=>writes.push(args)},TASK_DATA:{marker_tracking:{calibration:{errors:{}}}},escapeHtml:String,camName:c=>c.label,resetTracks(){resets++;S.markerEpoch++;},robotReset(){},renderRig(){},layoutTiles(){},renderCalib(){},updateCam(){},placeCams(){},download(){},invalidateIRLedLayout(){},drawIRCalibrationCoverage(){}};
  vm.createContext(context);vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../../tag-tracker/app-ir-calibration.js'),'utf8'),context);
  const state=S.irCalibration;state.cameraKey=cams[0].key;state.collecting=true;state.keys=cams.map(c=>c.key);$('irTargetSpacing').value=15;
  const layout=Target.layout(.015);
  function frame(camera,time,x,y){
    const z=.75+.4*(.5+.5*Math.sin(time));
    const pose={R:C.rodrigues([.2+.35*Math.sin(time),.4*Math.cos(time),.06]),t:[(x-cam.cx)/cam.fx*z,(y-cam.cy)/cam.fy*z,z]},points=layout.points.map(p=>C.project(cam,C.add(C.mulv(pose.R,p),pose.t)));
    return{time,seq:Math.round(time*1000),w:cam.w,h:cam.h,blobs:points.map((p,index)=>({p,index})),spheres:[]};
  }
  for(let i=0;i<48;i++)context.noteIRCalibrationFrame(cams[0],frame(cams[0],1+i*.25,80+(i%8)*160,60+Math.floor(i/8)*120));
  const views=state.lensViews.get(cams[0].key)||[];
  check(views.length>=12&&views.every(v=>v.ids.length===16&&v.pts.length===16),'IR lens collection matches a measured general LED target in true image coordinates across varied captured views');
  const coverage=context.irCoverage(cams[0]);check(coverage.fraction>.5&&coverage.edgeFraction===1&&cams[0].irCoverage.counts.length===48,'IR lens painting computes broad eight-by-six image coverage including all four edges');
  const central=views.slice(0,12).map(v=>{const center=[0,1].map(j=>v.pts.reduce((sum,p)=>sum+p[j],0)/v.pts.length);return{...v,pts:v.pts.map(p=>[p[0]-center[0]+640,p[1]-center[1]+360])};});
  state.lensViews.set(cams[0].key,central);check(!context.irLensReady(cams[0])&&!context.solveIRLens()&&messages.length===0,'many centre-only target views cannot claim a completed full-image lens calibration');state.lensViews.set(cams[0].key,views);
  const before=views.length;context.noteIRCalibrationFrame(cams[1],frame(cams[1],6,640,360));
  check((state.lensViews.get(cams[1].key)||[]).length===0&&views.length===before,'IR lens capture paints and solves only the selected physical camera');
  context.noteIRCalibrationFrame(cams[0],{time:6,seq:6000,w:1280,h:720,blobs:[{p:[100,100]}],spheres:[]});
  check(views.length===before,'unstructured bright points cannot paint accepted lens calibration coverage or become labelled target views');
  context.solveIRLens();const request=messages.at(-1);
  check(request?.type==='calibrateIR'&&request.views.length>=12&&request.views.every(v=>v.objectPoints.length===16)&&request.session===10&&request.key===cams[0].key&&request.epoch===4,'IR lens solve sends actual measured XYZ/image correspondences with camera session, request and calibration epoch');
  const calibration={...cam,rms:.2,views:views.length,validation:{rmsPx:.24,viewCount:3},sd:{fx:1,fy:1}};
  context.onIRLensCalibrated({...request,requestId:request.requestId-1,calib:calibration});
  check(!S.calibs[cams[0].label]&&state.solving,'overtaken IR lens solve replies cannot save into the current calibration request');
  const oldSession=cams[0].session;cams[0].session++;context.onIRLensCalibrated({...request,calib:calibration});
  check(!S.calibs[cams[0].label],'an IR solve from a replaced camera session cannot overwrite lens calibration');cams[0].session=oldSession;
  context.onIRLensCalibrated({...request,calib:calibration});
  check(S.calibs[cams[0].label]?.source==='ir-target'&&state.results.get(cams[0].key).validation.rmsPx===.24&&!state.solving&&resets===1&&writes.some(w=>w[0]==='calibs'),'current IR lens results save measured error and held-out validation under the device label and invalidate tracking geometry');
  check($('irCalMetrics').innerHTML.includes('lens_validation')||$('irCalMetrics').innerHTML.includes('0.240'),'IR lens error and held-out validation reach the visible metrics panel');
  const saved=S.calibs[cams[0].label];context.onIRLensCalibrated({...request,calib:{...calibration,fx:NaN}});check(S.calibs[cams[0].label]===saved,'late or invalid IR lens results cannot mutate a previously saved lens model');
  state.collecting=true;cams[0].session++;context.noteIRCalibrationFrame(cams[0],frame(cams[0],20,640,360));
  check(!state.collecting&&!state.lensViews.has(cams[0].key)&&state.pairs.size===0&&state.frames.size===1,'camera restart or image-size changes discard incompatible IR captures and stop painting before mixed-session calibration');
  S.irCalTarget='stereo';state.results.set('stereo',{fits:[{camera:2,quality:{epipolarRmsPx:.1,reprojectionRmsPx:.08,sampleCount:24},validation:{heldOut:false}}]});context.renderIRCalibrationMetrics();
  check($('irCalMetrics').innerHTML.includes('stereo_fit')&&!$('irCalMetrics').innerHTML.includes('stereo_validation'),'stereo fit-only residuals cannot be labelled as held-out validation accuracy');
  state.results.get('stereo').fits[0].validation={heldOut:true,epipolarRmsPx:.12,reprojectionRmsPx:.09,sampleCount:12};context.renderIRCalibrationMetrics();
  check($('irCalMetrics').innerHTML.includes('stereo_validation'),'independent stereo validation is labelled separately once withheld capture predictions are available');
};
if(require.main===module){let n=0;module.exports({check:(ok,message)=>{console.log((ok?'ok ':'FAIL ')+message);if(!ok)n++;}});process.exitCode=n?1:0;}
