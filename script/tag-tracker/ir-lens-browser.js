// Isolated actual OpenCV worker test. Can run on the buildless /serial-plotter/
// while tag-tracker's Jekyll UI is being edited; no hardware is opened.
(async()=>{
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const script=(src)=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.head.appendChild(s);});
  if(!window.TagCore)await script('/tag-tracker/tracker-core.js');
  if(!window.IRTargetCore)await script('/tag-tracker/ir-target-core.js');
  const core=window.TagCore,target=window.IRTargetCore.layout(.015),worker=new Worker('/tag-tracker/worker.js?v=ir-lens-worker-check');
  const events=[],send=(message)=>new Promise((resolve,reject)=>{const deadline=setTimeout(()=>{worker.removeEventListener('message',receive);reject(Error('IR lens worker timeout'));},60000);
    const receive=({data})=>{events.push(data.type);if(data.type==='error'){clearTimeout(deadline);worker.removeEventListener('message',receive);reject(Error(data.text));}if(data.type===(message.type==='init'?'ready':'calibratedIR')){clearTimeout(deadline);worker.removeEventListener('message',receive);resolve(data);}};worker.addEventListener('message',receive);worker.postMessage(message);});
  try{
    await send({type:'init',family:'APRILTAG_36h11',quality:'fast'});
    const cam={w:1280,h:720,fx:950,fy:930,cx:632.5,cy:365.5,dist:[-.12,.03,.001,-.001,0]},views=[];
    for(let row=0;row<5;row++)for(let col=0;col<6;col++){
      const i=row*6+col,z=.55+.35*(i%4)/3,px=(.1+.16*col)*cam.w,py=(.12+.19*row)*cam.h;
      const pose={R:core.rodrigues([.38*Math.sin(i*.9),.5*Math.cos(i*.7),.15*Math.sin(i*.31)]),t:[(px-cam.cx)/cam.fx*z,(py-cam.cy)/cam.fy*z,z]};
      const imagePoints=target.points.map(p=>core.project(cam,core.add(core.mulv(pose.R,p),pose.t)));
      assert(imagePoints.every(p=>p[0]>=0&&p[0]<cam.w&&p[1]>=0&&p[1]<cam.h),'the whole measured target is visible in every calibration view');
      views.push({objectPoints:target.points.map(p=>p.slice()),imagePoints});
    }
    const identity={requestId:'lens-actual-worker',key:'synthetic-ir-camera',session:27,epoch:9};
    const message=await send({type:'calibrateIR',...identity,views,w:cam.w,h:cam.h,initialCam:core.guessIntrinsics(cam.w,cam.h,70)}),result=message.calib;
    assert(Object.entries(identity).every(([key,value])=>message[key]===value),'IR lens calibration replies retain request, camera session and optical epoch');
    assert(result&&result.source==='ir-led-target'&&result.rms<.001,'the actual OpenCV backend calibrates the measured IR target');
    for(const key of ['fx','fy','cx','cy'])assert(Math.abs(result[key]-cam[key])<.05,`IR lens ${key} is recovered from independently projected views`);
    assert(result.dist.every((v,i)=>Math.abs(v-cam.dist[i])<.0001),'IR lens radial and tangential distortion are recovered');
    assert(result.validation.heldOut&&result.validation.trainCount===24&&result.validation.validationCount===6&&result.validation.sampleCount===96&&result.validation.rmsPx<.001,'validation predicts six complete withheld poses with a fixed training-only lens');
    return {passed:true,views:result.views,rmsPx:result.rms,validation:result.validation,fxError:result.fx-cam.fx,fyError:result.fy-cam.fy};
  }finally{worker.terminate();}
})()
