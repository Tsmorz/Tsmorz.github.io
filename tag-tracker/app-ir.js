// IR rigid-object acquisition and timestamped IMU/optical fusion. Content lives in tag_tasks.yml.
'use strict';
function irRotationPrior(id,time,orientation) {
  if(!orientation)return null;
  const f=S.settings.pose==='filtered'?S.filters.get(id):null;
  if(f?.x&&f.irImuSource===orientation.source+':'+orientation.epoch&&Math.abs(time-f.x.time)<.15)return C.mul3(C.rodrigues(f.x.w.map(v=>v*(time-f.x.time))),f.x.R);
  return orientation.R;
}
function prepareIRImuFilter(f,orientation) {
  if(!orientation)return;
  const source=orientation.source+':'+orientation.epoch;
  if(f.irImuSource&&f.irImuSource!==source){f.reset('imu-source-change');f.irImuLast=null;f.irImuLastKey=null;f.irImuRateKey=null;}
  f.irImuSource=source;
}
function updateIRImuFilter(f,time,orientation) {
  if(!orientation)return {accepted:false,reason:'unavailable'};
  const key=IRPoseCore.observationKey(orientation);
  const direct=IRPoseCore.angularRate(orientation,time),rateKey=IRPoseCore.rateObservationKey(orientation,direct),sameOrientation=f.irImuLastKey===key;
  if(sameOrientation&&(!direct||f.irImuRateKey===rateKey))return {accepted:false,reason:'reused',derivedRate:!direct,rateSource:direct?.source||'quaternion-increment',rateFrame:direct?.bodyW?'controller':'camera-1'};
  let result,seed=null,rate=null;
  if(!f.irImuLast)seed=f.updateOrientation(time,orientation.R,5*Math.PI/180,{channel:'imuOrientation',gate:40});
  if(direct){
    if(f.irImuRateKey!==rateKey){
      // VQF's already bias-corrected gyro is the only ongoing IMU observation
      // when available. Quaternion gravity corrections are not angular motion.
      const w=direct.bodyW?C.mulv(f.pose().R,direct.bodyW):direct.w;
      const axisSigma=direct.bodyW?C.norm(w)*Math.sqrt(Math.max(...[6,7,8].map(i=>Math.max(0,f.x.P[i][i])))):0;
      result=f.updateRate(time,w,Math.hypot(direct.sigma,Math.abs(direct.time-time)*3,axisSigma),{gate:40});
      f.irImuRateKey=rateKey;
    }
  }else if(f.irImuLast&&!sameOrientation){
    rate=IRPoseCore.increment(f.irImuLast,orientation);
    // A nearest IMU sample can lie just after the optical capture. Its rate is
    // applied at that capture time, with extra lag uncertainty, so a camera
    // measurement never gets silently relabelled as a future position.
    if(rate)result=f.updateRate(time,rate.w,rate.sigma*(1+Math.abs(rate.time-time)/rate.dt),{gate:40});
  }
  // Never assimilate another interpolation of this same physical bracket. A
  // gap seeds the next difference; it is not an invented zero-rate observation.
  if(!sameOrientation){f.irImuLastKey=key;f.irImuLast={...orientation,R:orientation.R.slice(),sampleTimes:orientation.sampleTimes?.slice()};}
  return {accepted:!!(result&&!result.rejected||seed&&!seed.rejected),reason:result?.rejected?'gate-rejected':result||seed?'observed':direct?'reused':'gap',derivedRate:!direct,rateSource:direct?.source||'quaternion-increment',rateFrame:direct?.bodyW?'controller':'camera-1'};
}
function irTags() {
  const count = S.demo || S.settings.irControllers === 3 ? 3 : 2;
  return TASK_DATA.marker_tracking.names.slice(0, count).map((name, id) => ({ id, name, size: S.settings.irDiameter, slot: id }));
}
function resetIRAcquisition() {
  S.markerEpoch++; S.irUsed = new Map();
  const ids = S.demo || S.settings.irControllers === 3 ? [0,2,1] : [0,1];
  S.irTracks = new window.IRTrackingCore.Tracks(ids);
  if(S.irLedTracker)S.irLedTracker.reset();
  else S.irLedTracker=new window.IRLedCore.LedTracker();
  for (const c of S.cams) { c.irAssigned=null; c.irBlocked=false; c.irFrame=null; c.irRaw=null; }
  if (typeof resetIRView === 'function') resetIRView();
  if (typeof renderIRLedLegend === 'function') renderIRLedLegend();
}
function irObjectCandidates(c,m) {
  const ordinary=m.spheres||[];
  if(!c.T||!m.blobs?.length||!S.irLedTracker)return ordinary;
  const models=S.irLedTracker.models().filter(model=>m.time-model.lastSeen>=-.05&&m.time-model.lastSeen<=.5).map(model=>{
    const track=S.tracks.get(model.objectId),dt=Math.max(0,Math.min(.15,m.time-model.time)),orientation=typeof irPoseAt==='function'?irPoseAt(model.objectId,m.time):null;
    const aligned=orientation&&model.orientationAligned&&model.orientationKey===orientation.source+':'+orientation.epoch;
    return {...model,pose:{R:aligned?C.mul3(irRotationPrior(model.objectId,m.time,orientation),model.orientationOffset):model.pose.R,t:C.add(model.pose.t,(track?.v||[0,0,0]).map(v=>v*dt))}};
  });
  if(!models.length)return ordinary;
  const recovered=window.IRLedCore.recoverObjects(m.blobs,c.cam,c.T,models,{maxPx:5,minVisible:4,time:m.time,diameter:S.settings.irDiameter,shape:S.settings.irShape,extent:S.settings.irDiameter});
  const used=new Set(recovered.objects.flatMap(q=>q.leds.map(led=>led.index)));
  const claims=ordinary.map(q=>recovered.objects.filter(object=>object.leds.some(led=>q.pointIndices?.includes(led.index))));
  // A component can belong to just one rigid body. A merged envelope containing
  // a recovered body is replaced, never submitted as a second object candidate.
  const remaining=ordinary.filter(q=>!(q.pointIndices||[]).some(index=>used.has(index)));
  return recovered.objects.map(q=>{
    const full=ordinary.find((candidate,index)=>claims[index].length===1&&claims[index][0]===q&&q.leds.every(led=>candidate.pointIndices?.includes(led.index)));
    // A separated envelope claimed by one model can expose previously hidden
    // LEDs. Keep these observations for rigid-model growth; do not invent IDs.
    const candidate=full?{...full,objectId:q.objectId,recovered:true}:q,pointIndices=full?full.pointIndices:q.leds.map(led=>led.index);
    return {...candidate,centerMeasured:!!full,pointIndices,memberships:q.leds.map(led=>({...led,rawIndex:led.index,index:pointIndices.indexOf(led.index),observed:true})),leds:[]};
  }).concat(remaining);
}
function updateIRLeds(objectId,track,fit,sightings,time) {
  if(!S.irLedTracker)S.irLedTracker=new window.IRLedCore.LedTracker();
  const orientationKey=track.orientation?track.orientation.source+':'+track.orientation.epoch:null;
  const result=S.irLedTracker.update({objectId,time,pose:track.pose,shape:S.settings.irShape,extent:S.settings.irDiameter,diameter:S.settings.irDiameter,velocity:track.v,orientationMeasured:!!track.orientation,orientationKey,ledPoints:fit?.ledPoints||[],correspondences:fit?.correspondences||[],sightings,layout:track.orientation?irLayoutFor(objectId):null,layoutMatches:fit?.layoutMatches||[],modelMatches:fit?.modelMatches||[]});
  track.leds=result.leds;track.links=result.links;track.ledLinks=result.links;
  track.ledRigidFit=result.rigidFit;track.ledAmbiguous=result.ambiguous;track.ledReason=result.reason;
  // Projected memberships propose object groups. Publish pixel identities only
  // after the current joint fit validates them; a failed fit must not leave the
  // proposal's colours on unrelated nearby spots.
  for(const sighting of sightings){
    const camera=S.cams.find(v=>v.key===sighting.key);
    if(camera?.irFrame?.seq!==sighting.seq)continue;
    const q=camera.irFrame.tracks.find(v=>v.id===objectId);if(q)q.leds=[];
  }
  for(const view of result.views){
    const camera=S.cams.find(v=>v.key===view.cameraKey),sighting=sightings.find(v=>v.key===view.cameraKey);
    if(!camera?.irFrame||!sighting||camera.irFrame.seq!==sighting.seq)continue;
    const q=camera.irFrame.tracks.find(v=>v.id===objectId);if(!q)continue;
    q.leds=view.points.map(led=>({...led,rawIndex:q.pointIndices?.[led.index],point:led.point||q.points[led.index],observed:led.observed!==false}));
  }
  return result;
}
function invalidateIRLedLayout(objectId) {
  S.irLedTracker?.forget(Number(objectId));
  const track=S.tracks.get(Number(objectId));if(track){track.leds=[];track.links=[];track.ledLinks=[];}
  for(const c of S.cams)for(const q of c.irFrame?.tracks||[])if(q.id===Number(objectId))q.leds=[];
  if(typeof resetIRView==='function')resetIRView();
  if(typeof renderIRLedLegend==='function')renderIRLedLegend();
}
function paintIRTracking() {
  const ir = S.settings.marker === 'ir', text = TASK_DATA.marker_tracking;
  document.body.dataset.marker = S.settings.marker;
  document.querySelectorAll('button[data-marker]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.marker === S.settings.marker)));
  $('irSettings').hidden = !ir; $('irExportHelp').hidden = !ir;
  $('irFocusField').hidden = !ir;
  if(!ir)S.irFocus=null;
  if(S.irFocus!==null&&S.irFocus!==undefined&&S.irFocus>=irTags().length)S.irFocus=null;
  $('irFocus').value=String(S.irFocus??'all');
  if (typeof renderIRCapture === 'function') renderIRCapture();
  $('irDiameter').value = Math.round(S.settings.irDiameter * 1000);
  if($('irShape'))$('irShape').value=S.settings.irShape;
  $('irDiameter').min=30;$('irDiameter').max=S.settings.irShape==='rigid'?150:50;
  $('irLeds').min=S.settings.irShape==='rigid'?4:12;
  if($('irSizeLabel'))$('irSizeLabel').textContent=S.settings.irShape==='rigid'?text.extent:text.diameter;
  $('irLeds').value = S.settings.irLeds; $('irThreshold').value = S.settings.irThreshold;
  $('irControllers').value = S.demo ? 3 : S.settings.irControllers; $('irControllers').disabled = !!S.demo;
  if (ir) {
    $('empty').querySelector('h3').textContent = text.empty_title;
    $('empty').querySelector('p').textContent = text.empty_text;
    $('irStatus').textContent = text.waiting;

  }
}
async function setMarkerTracking(marker) {
  if (S.settings.marker === marker) return;
  const demo = !!S.demo;
  S.settings.marker = marker; S.settings.frame = 'camera';
  store.set('settings', S.settings);
  resetTracks(); S.seen.clear(); S.tare.clear(); clearOverlays(); robotReset();
  paintIRTracking(); renderTags(); refreshFrameSel(); refreshTplotSel(); paintRobotBtns();
  if (demo || cameraStarting) await start();
  else if (!S.running && marker === 'april') showEmpty(TASK_DATA.marker_tracking.april_empty_title, TASK_DATA.marker_tracking.april_empty_text);
}
function initIRTracking() {
  paintIRTracking();
  document.querySelectorAll('button[data-marker]').forEach((b) => { b.onclick = () => setMarkerTracking(b.dataset.marker); });
  for (const [id, key, scale] of [['irDiameter', 'irDiameter', 1000], ['irLeds', 'irLeds', 1], ['irThreshold', 'irThreshold', 1], ['irControllers', 'irControllers', 1]]) {
    $(id).onchange = () => {
      S.settings[key] = Number($(id).value) / scale; S.settings = C.clampSettings(S.settings);
      store.set('settings', S.settings); resetTracks(); S.seen.clear(); robotReset();
      paintIRTracking(); refreshFrameSel(); refreshTplotSel();
    };
  }
  $('irShape').onchange=()=>{S.settings.irShape=$('irShape').value;S.settings=C.clampSettings(S.settings);store.set('settings',S.settings);resetTracks();S.seen.clear();robotReset();paintIRTracking();};
  $('irAcquire').onclick = () => { resetTracks(); S.seen.clear(); robotReset(); $('irStatus').textContent = TASK_DATA.marker_tracking.waiting; };
  $('irDemo').disabled = !S.ready;
  $('irDemo').onclick = async () => { setMode('track'); document.querySelector('[data-show3d=tags]').click(); await listCameras(); $('camSel').value = 'demo'; await start(); };
  $('irCalOpen').onclick = () => { setMode('calib'); renderIRCalibration(); };
  $('irShapes').onclick = () => { setMode('track'); document.querySelector('[data-show3d=tags]').click(); fitView(); };
  $('irFocus').onchange=()=>{S.irFocus=$('irFocus').value==='all'?null:Number($('irFocus').value);document.querySelector('[data-show3d=tags]').click();fitView();};
  $('irDemoImu').onchange = () => { S.settings.irDemoImu=$('irDemoImu').checked; if(!S.settings.irDemoImu)irResetPoseSource(); store.set('settings',S.settings); };
  $('irDemoImu').checked = S.settings.irDemoImu !== false;
  $('irVQFBleConnect').onclick = async () => { await addBoard(); $('irCaptureStatus').textContent=$('boardMsg').textContent; renderIRCapture(true); };
  $('irVQFSerialConnect').onclick = async () => { await addSerialBoard(); $('irCaptureStatus').textContent=$('boardMsg').textContent; renderIRCapture(true); };
  $('irCaptureConnect').onclick = async () => { await addCaptureBoard(); $('irCaptureStatus').textContent=$('ctlConnectionStatus').textContent; renderIRCapture(true); };
}
function onIRSpheres(c,m) {
  tickStats(c,m.ms);
  if(S.mode==='calib') { if(S.irCalTarget!=='board')noteIRCalibrationFrame(c,m); return; }
  if(S.mode!=='track')return;
  const rigid=S.settings.irShape==='rigid';
  const ids=irTags().length===3?[0,2,1]:[0,1];
  if(!S.irTracks||S.irTracks.ids.join(',')!==ids.join(','))S.irTracks=new window.IRTrackingCore.Tracks(ids);
  const assigned=S.irTracks.assign(c,irObjectCandidates(c,m),m.time,{anchor:c===S.cams[0]});
  c.irAssigned=assigned.tracks;c.irBlocked=assigned.ambiguous.length>0;
  c.irFrame={time:m.time,seq:m.seq,tracks:assigned.tracks};c.irRaw={blobs:m.blobs||[],time:m.time,seq:m.seq,epoch:m.epoch,session:m.session};c.last={...m,tags:[]};
  c.local=new Map(assigned.tracks.map(q=>[q.id,{R:window.IRCore.NEUTRAL,t:q.t}]));
  const wall=performance.now()/1000;
  for(const q of assigned.tracks){
    if(!c.T)continue;
    const last=S.tracks.get(q.id);if(last&&m.time<last.time)continue;
    const sightings=S.cams.filter(v=>v.T&&v.irFrame&&Math.abs(v.irFrame.time-m.time)<=.05).map(v=>{
      const found=v.irFrame.tracks.find(z=>z.id===q.id);if(!found)return null;
      const paired=typeof irPoseAt==='function'?irPoseAt(q.id,v.irFrame.time):null;
      return {center:found.center,centerMeasured:found.centerMeasured!==false,points:found.points,pointIndices:found.pointIndices,leds:found.leds,cam:v.cam,T:v.T,time:v.irFrame.time,seq:v.irFrame.seq,key:v.key,camera:v.n,modelR:irRotationPrior(q.id,v.irFrame.time,paired)};
    }).filter(Boolean);
    let calibrated=sightings.filter(v=>!v.cam.guess||S.demo||S.rig?.source?.startsWith('ir-'));
    const velocity=last?.depthMeasured?S.vel.get(q.id)?.v:undefined,orientation=typeof irPoseAt==='function'?irPoseAt(q.id,m.time):null;
    const stereo=S.settings.pose==='raw'&&!rigid?null:window.IRCore.triangulate(calibrated.filter(v=>v.centerMeasured),{diameter:S.settings.irDiameter,time:m.time,velocity});
    const placed=S.cams.filter(v=>v.T&&(!v.cam.guess||S.demo||S.rig?.source?.startsWith('ir-')));
    if(S.settings.pose==='filtered'&&!last&&!stereo&&placed.length>1&&m.time-(S.irTracks.records.get(q.id)?.time??m.time)<.15)continue;
    const acquisition=S.irTracks.records.get(q.id);if(acquisition&&acquisition.seedTime===undefined)acquisition.seedTime=acquisition.time;
    if(rigid&&!last&&stereo)S.irTracks.correct(q.id,stereo.t,m.time,velocity,Math.max(.008,stereo.sigma));
    if(rigid&&!last&&placed.length>=3&&calibrated.length<3&&m.time-(acquisition?.seedTime??m.time)<.15)continue;
    const initial=stereo?.t||C.compose(c.T,{R:window.IRCore.NEUTRAL,t:q.t}).t;
    let layout=irLayoutFor(q.id),modelR=irRotationPrior(q.id,m.time,orientation),learnedLayout=false,layoutIds;
    const model=S.irLedTracker?.models().find(v=>v.objectId===q.id&&v.leds.length>=4&&(rigid||v.rigid&&m.time-v.lastSeen<=.5));
    if(layout&&orientation&&model){
      if(model.orientationAligned&&model.orientationKey===orientation.source+':'+orientation.epoch){
        modelR=C.mul3(modelR,model.orientationOffset);
        calibrated=calibrated.map(v=>({...v,modelR:v.modelR?C.mul3(v.modelR,model.orientationOffset):modelR}));
      }else{layout=null;modelR=null;}
    }
    if(!(layout&&orientation)&&model){
      const checked=window.IRCore.validateLayout(rigid?{format:'ir-led-layout/2',origin:[0,0,0],points:model.leds.map(led=>led.local)}:{format:'ir-led-layout/1',diameter:S.settings.irDiameter,points:model.leds.map(led=>led.local)});
      if(checked.layout){
        layout=checked.layout;layoutIds=model.leds.map(led=>led.id);learnedLayout=true;
        const rotationAt=time=>{
          const imu=typeof irPoseAt==='function'?irPoseAt(q.id,time):null;
          return imu&&model.orientationAligned&&model.orientationKey===imu.source+':'+imu.epoch?C.mul3(irRotationPrior(q.id,time,imu),model.orientationOffset):model.pose.R;
        };
        modelR=rotationAt(m.time);calibrated=calibrated.map(v=>({...v,modelR:rotationAt(v.time)}));
      }
    }
    // A visible subset's envelope moves as LEDs disappear. A recent metric
    // centre is a fit prior only, never another triangulated observation.
    const fitPrior=last?.depthMeasured&&m.time-last.time<.15?C.add(last.raw.t,(velocity||[0,0,0]).map(v=>v*Math.max(0,m.time-last.time))):initial;
    const fit=rigid?window.IRCore.refineRigid(calibrated,{extent:S.settings.irDiameter,prior:fitPrior,time:m.time,velocity,layout,modelR,learnedLayout,layoutIds,orientationMeasured:S.settings.pose==='filtered'?false:!!orientation,allowPixelRegistration:!model||model.rigid}):S.settings.pose==='raw'?null:window.IRCore.refineSphere(calibrated,{diameter:S.settings.irDiameter,prior:fitPrior,time:m.time,velocity,layout,modelR,learnedLayout,layoutIds});
    const opticalRotation=S.settings.pose==='filtered'?IRPoseCore.markerOrientation({shape:S.settings.irShape,layout,model,orientation,fit,sightings:calibrated,time:m.time,extent:S.settings.irDiameter}):null;
    // An arbitrary unknown shape's apparent width supplies no measured range.
    // Wait for calibrated intersecting rays, or a fitted measured LED layout.
    if(rigid&&!last&&!fit&&!stereo)continue;
    // Once an arbitrary template establishes an origin, do not silently switch
    // that reference to a different visible-subset centroid during occlusion.
    if(rigid&&model&&!fit)continue;
    const raw={R:window.IRCore.NEUTRAL.slice(),t:opticalRotation?.observed?opticalRotation.t:fit?.t||stereo?.t||initial};
    let bearingOnly=false,bearingRay=null;
    if(S.settings.pose==='filtered'&&last&&!fit&&!stereo){
      const dt=Math.max(0,Math.min(.1,m.time-last.time)),predicted=C.add(last.pose.t,(last.v||[0,0,0]).map(v=>v*dt)),local=C.compose(C.inverse(c.T),{R:window.IRCore.NEUTRAL,t:predicted}).t,ray=window.IRCore.bearing(c.cam,q.center);
      const depth=ray&&local.reduce((sum,v,i)=>sum+v*ray[i],0);
      if(depth>.05){raw.t=C.compose(c.T,{R:window.IRCore.NEUTRAL,t:ray.map(v=>v*depth)}).t;bearingOnly=true;bearingRay=C.mulv(c.T.R,ray);}
    }
    // The uncertainty floor includes sparse-layout/model error, even when the
    // internal filter posterior shrinks from many observations.
    const sigma=Math.max(fit?.sigma||stereo?.sigma||q.sigma,.008,S.rig?.source?.startsWith('ir-')?S.settings.irDiameter*.35:0),cov=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>i===j?(i<3?sigma*sigma:1):0));
    if(bearingOnly){
      const lateral=Math.max(.008,S.rig?.source?.startsWith('ir-')?S.settings.irDiameter*.35:0),depth=Math.max(.05,q.sigma);
      for(let i=0;i<3;i++)for(let j=0;j<3;j++)cov[i][j]=(i===j?lateral*lateral:0)+(depth*depth-lateral*lateral)*bearingRay[i]*bearingRay[j];
    }
    let p={...raw,cov},filterHealth=null,fusion=null,outputOrientation=orientation;
    if(S.settings.pose==='filtered'){
      const evidence=fit||stereo?calibrated:sightings.filter(v=>v.key===c.key),used=S.irUsed?.get(q.id)||new Map();
      if(evidence.some(v=>(used.get(v.key)||0)>=v.seq))continue;
      if(!S.irUsed)S.irUsed=new Map();for(const v of evidence)used.set(v.key,v.seq);S.irUsed.set(q.id,used);
      if((fit||stereo)&&last&&!last.depthMeasured){S.filters.delete(q.id);S.fused.delete(q.id);S.vel.delete(q.id);}
      let f=S.filters.get(q.id);if(!f){f=new C.PoseFilter(C.MOTION[S.settings.motion]);S.filters.set(q.id,f);}
      prepareIRImuFilter(f,orientation);
      let position;
      if(bearingOnly){
        // A centre pixel is a two-dimensional bearing observation: it supplies
        // no new range measurement. Keep the existing metric depth prediction.
        const z=C.compose(C.inverse(c.T),{R:window.IRCore.NEUTRAL,t:raw.t}).t[2],pixelSigma=Math.max(.5,c.modelPx||.25,Math.max(.008,S.rig?.source?.startsWith('ir-')?S.settings.irDiameter*.35:0)*c.cam.fx/Math.max(.1,z));
        position=f.updateCorners(m.time,[C.sighting(c.cam,c.T,[[0,0,0]],[q.center],pixelSigma,0)],null);
      }else position=f.updatePosition(m.time,{...p,R:orientation?.R||window.IRCore.NEUTRAL,cov:opticalRotation?.observed?cov.map(row=>row.map(v=>v*2)):cov});
      if(position?.restarted){f.irImuLast=null;f.irImuLastKey=null;f.irImuRateKey=null;}
      p=position?.pose;
      if(p){
        const imu=updateIRImuFilter(f,m.time,orientation);
        const optical=opticalRotation?.observed?f.updateOrientation(m.time,opticalRotation.R,opticalRotation.cov,{channel:'markerOrientation',gate:25}):null;
        p=f.pose();
        fusion={mode:orientation?(optical&&!optical.rejected?'imu-optical':'imu-position'):'optical-position',estimator:!orientation?'optical-position-ekf':imu.derivedRate?'imu-increments-optical-ekf':'gyro-optical-ekf',opticalOrientationObserved:!!optical&&!optical.rejected,opticalOrientationReason:optical?.rejected?'gate-rejected':opticalRotation?.reason||'unavailable',imuSource:orientation?.source||null,imuEpoch:orientation?.epoch??null,imuRateDerived:!!imu.derivedRate,imuRateSource:imu.rateSource||null,imuRateFrame:imu.rateFrame||null,imuAccepted:imu.accepted,imuReason:imu.reason,simulated:!!orientation?.simulated};
        outputOrientation=orientation?{...orientation,R:p.R.slice(),q:C.quatOf(p.R),filtered:true}:null;
      }
      const diagnostics=f.diagnostics(m.time,{trace:false});
      filterHealth={...diagnostics,frame:'camera-1',clock:'performance',timeOrigin:Number.isFinite(performance.timeOrigin)?performance.timeOrigin/1000:null,fusion:{...(fusion||last?.fusion||{}),opticalOrientationTime:diagnostics.channels.markerOrientation?.lastAcceptedTime??null}};
      if(!p&&last){last.filterHealth=filterHealth;last.fusion={...last.fusion,opticalOrientationReason:'position-rejected'};}
    }
    if(!p)continue;
    if(S.settings.pose!=='filtered'||!outputOrientation)p.R=orientation?.R?.slice()||window.IRCore.NEUTRAL.slice();
    if((fit||stereo)&&last&&!last.depthMeasured){S.vel.delete(q.id);S.fused.delete(q.id);}
    trackVelocity(q.id,m.time,p);
    const views=fit?.views||stereo?.views||1;
    const outputCov=S.settings.pose==='filtered'&&p.cov?p.cov.map((row,i)=>row.map((v,j)=>v+(i===j&&i<3?Math.max(.008,S.rig?.source?.startsWith('ir-')?S.settings.irDiameter*.35:0)**2:0))):cov;
    const track={time:m.time,wall,pose:p,raw,rms:fit?.rms??stereo?.rms??NaN,fitUnit:fit?.method==='led-sphere'?'m':'px',cov:outputCov,depthMeasured:!!(fit||stereo||last?.depthMeasured),v:p.v||S.vel.get(q.id)?.v,size:q.size,cams:fit||stereo?calibrated.map(v=>v.camera):[c.n],views,positionOnly:!outputOrientation,orientation:outputOrientation,orientationSource:outputOrientation?.source||null,filterHealth,fusion,approximate:true,shape:S.settings.irShape,originEstimated:!!fit?.originEstimated,method:fit?.method||(stereo?'stereo-envelope':bearingOnly?'bearing':'envelope'),ledPoints:fit?.ledPoints||[]};
    updateIRLeds(q.id,track,fit,calibrated,m.time);
    S.tracks.set(q.id,track);S.fused.set(q.id,{pose:p,time:m.time});S.seen.set(q.id,{time:m.time,wall});
    S.irTracks.correct(q.id,p.t,m.time,track.v,sigma);
    S.hist.push(q.id,m.time,{...shown(p,null),orientation:outputOrientation,orientationSource:track.orientationSource,positionSource:track.method,positionViews:track.views,positionDepthMeasured:!!(fit||stereo),filterHealth,fusion});
    if(S.settings.compare)S.rawHist.push(q.id,m.time,shown(raw,null));
    learnIRLayout(q.id,track,m.time);
  }
  const fresh=[...S.tracks.values()].filter(t=>wall-t.wall<.25),maxViews=Math.max(0,...fresh.map(t=>t.views));
  $('irStatus').textContent=assigned.ambiguous.length?TASK_DATA.marker_tracking.uncertain:!fresh.length?TASK_DATA.marker_tracking.waiting:fresh.length<ids.length?TASK_DATA.marker_tracking.partial.replace('{active}',fresh.length).replace('{total}',ids.length):maxViews>1?TASK_DATA.marker_tracking.stereo.replace('{count}',maxViews):fresh.some(t=>t.method==='bearing')?TASK_DATA.marker_tracking.bearing:TASK_DATA.marker_tracking.mono;
  if(typeof renderIRLedLegend==='function')renderIRLedLegend();
  streamTick(m.time);recTick(m.time);drawIROverlay(c);
}
function drawIROverlay(c) { if(typeof drawIRView==='function')drawIRView(c); else clearOverlay(c); }

let irCapturePainted='';
function renderIRCapture(force=false){
  const text=TASK_DATA.marker_tracking.capture,boards=(S.boards||[]).filter(b=>b.transport==='capture'||!b.sim);
  const key=b=>(b.transport==='capture'?'capture':b.transport||'ble')+':'+b.id;
  const state=b=>b.transport==='capture'?captureControlState(b):text.vqf_status[typeof irVQFBoardStatus==='function'?irVQFBoardStatus(b).state:'waiting']||text.vqf_status.waiting;
  const signature=JSON.stringify(boards.map(b=>[key(b),b.name,b.state,b.hapticSide,b.track,b.use,state(b)]));
  if(!force&&signature===irCapturePainted)return;irCapturePainted=signature;
  $('irCaptureBoards').innerHTML=boards.length?boards.map(b=>{
    const capture=b.transport==='capture',transport=capture?text.capture_transport:b.transport==='esb'?text.vqf_transport_esb:b.transport==='serial'?text.vqf_transport_serial:text.vqf_transport_ble;
    const options=capture?[[-1,TASK_DATA.marker_tracking.names[0]],[1,TASK_DATA.marker_tracking.names[1]]]:TASK_DATA.marker_tracking.names.map((name,id)=>[id,name]);
    return `<div class="ir-imu-row" data-ir-board="${escapeHtml(key(b))}" data-ir-transport="${capture?'capture':'vqf'}"><div class="row"><strong>${escapeHtml(b.name)}</strong><span class="hint">${escapeHtml(transport)}</span></div><div class="row"><label class="field">${escapeHtml(text.hand)} <select class="select sm" data-ir-hand><option value="off">${escapeHtml(text.unassigned)}</option>${options.map(([value,label])=>`<option value="${value}">${escapeHtml(label)}</option>`).join('')}</select></label>${capture?'':`<label class="field"><input type="checkbox" data-ir-use> ${escapeHtml(text.use)}</label>`}<button class="btn sm outline" data-ir-zero>${escapeHtml(TASK_DATA.link.capture_zero)}</button></div><p class="hint" data-ir-state role="status">${escapeHtml(state(b))}</p></div>`;
  }).join(''):`<p class="hint">${escapeHtml(text.empty)}</p>`;
  $('irCaptureBoards').querySelectorAll('[data-ir-board]').forEach(row=>{
    const b=boards.find(b=>key(b)===row.dataset.irBoard),capture=b.transport==='capture',select=row.querySelector('[data-ir-hand]'),zero=row.querySelector('[data-ir-zero]');
    select.value=capture?['-1','1'].includes(String(b.hapticSide))?String(b.hapticSide):'off':Number.isInteger(b.track)&&b.track>=0&&b.track<=2?String(b.track):'off';
    zero.disabled=b.state!=='live'||select.value==='off'||!capture&&!b.use;
    select.onchange=()=>{
      if(capture){stopCaptureOrientation(b);b.hapticSide=select.value;}
      else{stopIRVQFOrientation(b);b.track=select.value==='off'?null:Number(select.value);b.use=b.track!==null;}
      boardStore.save(b);renderBoards();renderIRCapture(true);
    };
    const use=row.querySelector('[data-ir-use]');
    if(use){use.checked=!!b.use;use.onchange=()=>{stopIRVQFOrientation(b);b.use=use.checked;boardStore.save(b);renderBoards();renderIRCapture(true);};}
    zero.onclick=()=>{
      if(capture){zeroCaptureOrientation(b);$('irCaptureStatus').textContent=$('ctlConnectionStatus').textContent;}
      else{const ready=zeroIRVQFOrientation(b,b.track);$('irCaptureStatus').textContent=ready?text.vqf_neutral_set.replace('{object}',TASK_DATA.marker_tracking.names[b.track]):text.vqf_neutral_help;}
      renderIRCapture(true);
    };
  });
}
