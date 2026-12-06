// IR target acquisition, lens validation, stereo placement and rigid layout profiles.
'use strict';
const IR_CAL={collecting:false,pairs:new Map(),frames:new Map(),streams:new Map(),keys:[],learning:null,lensViews:new Map(),coverageViews:new Map(),results:new Map(),stage:'lens',cameraKey:null,spacing:.015,request:0,solving:null};
S.irCalibration=IR_CAL;S.irLayouts=store.get('ir-layouts',{});
function irCalibrationText(key,values={}){let text=TASK_DATA.marker_tracking.calibration[key]||key;for(const[k,v]of Object.entries(values))text=text.replaceAll('{'+k+'}',String(v));return text;}
function irCalibrationStage(){return S.irCalTarget==='lens'?'lens':'stereo';}
function irCalibrationCamera(){return S.cams.find(c=>c.key===IR_CAL.cameraKey)||S.cams[0]||null;}
function irLensReady(c){if(!c)return false;const cov=irCoverage(c);return cov.viewCount>=12&&cov.fraction>=.7&&cov.edgeFraction===1&&cov.imageDiversity.scaleRatio>=1.15&&cov.viewDiversity.maxRotationDegrees>=15;}
function irCoverage(c){
  const views=irCalibrationStage()==='lens'?(IR_CAL.lensViews.get(c.key)||[]):(IR_CAL.coverageViews.get(c.key)||[]);
  const stamp=irCalibrationStage()+':'+views.length+':'+(views.at(-1)?.time??'')+':'+c.cam.w+':'+c.cam.h;
  const cached=c.irCoverageCache,coverage=cached?.stamp===stamp?cached.value:window.IRCalibrationCore.coverage(views,c.cam.w,c.cam.h,{cols:8,rows:6});
  c.irCoverageCache={stamp,value:coverage};
  const index=coverage.cells.findIndex(n=>!n);
  c.irCoverage={...coverage,counts:coverage.cells,target:index<0?null:{col:index%8,row:Math.floor(index/8)},stage:irCalibrationStage(),points:c.irCalTarget?.pts||[]};return coverage;
}
function renderIRCalibration(){
  if(!$('irCalibrationPanel'))return;
  const stage=irCalibrationStage(),lens=stage==='lens',selected=irCalibrationCamera();if(selected)IR_CAL.cameraKey=selected.key;
  IR_CAL.stage=stage;$('irCalibrationPanel').hidden=S.settings.marker!=='ir';$('calibCard').dataset.irTarget=S.irCalTarget||'lens';
  const keys=S.cams.map(c=>c.key).join('|');
  if($('irCalCam').dataset.keys!==keys){$('irCalCam').dataset.keys=keys;$('irCalCam').innerHTML=S.cams.map(c=>`<option value="${escapeHtml(c.key)}">${escapeHtml(camName(c))}</option>`).join('');}
  $('irCalCam').value=selected?.key||'';$('irCalCam').disabled=!lens||IR_CAL.collecting||!!IR_CAL.solving;
  $('irTargetControls').hidden=S.irCalTarget==='spheres'||S.irCalTarget==='board';$('irTargetHelp').hidden=S.irCalTarget==='spheres'||S.irCalTarget==='board';
  const board=S.irCalTarget==='board';$('irBaselines').hidden=lens||board;$('irCalStart').parentElement.hidden=board;$('irCoverageCards').hidden=board;$('irCalMetrics').hidden=board;
  if($('irBaselines').dataset.keys!==keys){$('irBaselines').dataset.keys=keys;$('irBaselines').innerHTML=S.cams.slice(1).map(c=>`<label class="field">${escapeHtml(irCalibrationText('baseline',{camera:c.n}))} <input id="irBaseline${c.n}" class="input sm num" type="number" min="30" max="10000" step="1" ${S.demo?`value="${Math.round(C.norm(C.sub(DEMO.cams[c.demo].t,DEMO.cams[S.cams[0].demo].t))*1000)}"`:''}> mm</label>`).join('');}
  const counts=S.cams.slice(1).map(c=>(IR_CAL.pairs.get(c.key)||[]).length),count=lens?(IR_CAL.lensViews.get(selected?.key)||[]).length:counts.length?Math.min(...counts):0;
  $('irCalCount').textContent=irCalibrationText(lens?'lens_count':'count',{count:Number.isFinite(count)?count:0});
  $('irCalStart').disabled=S.cams.length<(lens?1:2)||IR_CAL.collecting||!!IR_CAL.solving;
  $('irCalSolve').disabled=!!IR_CAL.solving||S.cams.length<(lens?1:2)||(lens?!irLensReady(selected):count<24);
  $('irCalSolve').textContent=irCalibrationText(IR_CAL.solving?'solving':lens?'solve_lens':'solve');
  $('irCalStart').textContent=irCalibrationText(lens?'start_lens':'start');$('irCalStop').disabled=!IR_CAL.collecting;
  const cards=S.cams.map(c=>{const cov=irCoverage(c);return`<div class="ir-coverage-card"><strong>${escapeHtml(camName(c))}</strong><div class="ir-coverage-grid" aria-label="${escapeHtml(irCalibrationText('coverage',{percent:Math.round(cov.fraction*100)}))}">${cov.cells.map(n=>`<i class="${n?'on':''}"></i>`).join('')}</div><div>${escapeHtml(irCalibrationText('coverage',{percent:Math.round(cov.fraction*100)}))}</div><div class="hint">${escapeHtml(irCalibrationText('coverage_edges',{count:Object.values(cov.edges).filter(Boolean).length}))}</div><div class="hint">${escapeHtml(irCalibrationText('diversity',{scale:cov.imageDiversity.scaleRatio?.toFixed(1)||'—',tilt:cov.viewDiversity.maxTiltDegrees?.toFixed(0)||'—'}))}</div></div>`;}).join('');
  if($('irCoverageCards').innerHTML!==cards)$('irCoverageCards').innerHTML=cards;
  renderIRCalibrationMetrics();
  if(lens&&IR_CAL.collecting)$('irCalStatus').textContent=irCalibrationText(irLensReady(selected)?'lens_ready':'painting_lens');
}
function renderIRCalibrationMetrics(){
  const stage=irCalibrationStage(),result=IR_CAL.results.get(stage==='lens'?irCalibrationCamera()?.key:'stereo');
  if(!result){const pending=irCalibrationText('metrics_pending');if($('irCalMetrics').textContent!==pending)$('irCalMetrics').textContent=pending;return;}
  const fmt=x=>Number.isFinite(x)?x.toFixed(3):'—';let lines=[];
  if(stage==='lens'){
    lines.push(irCalibrationText('lens_fit',{rms:fmt(result.rms),count:result.views}));
    const validation=result.validation;
    lines.push(validation&&Number.isFinite(validation.rmsPx)?irCalibrationText('lens_validation',{rms:fmt(validation.rmsPx),count:validation.viewCount??validation.views??validation.count??validation.validationCount??0}):irCalibrationText('validation_pending'));
    if(result.sd)lines.push(irCalibrationText('lens_uncertainty',{fx:fmt(result.sd.fx),fy:fmt(result.sd.fy)}));
  }else for(const fit of result.fits){
    const q=fit.validation?.heldOut?fit.validation:fit.quality;
    lines.push(irCalibrationText(fit.validation?.heldOut?'stereo_validation':'stereo_fit',{camera:fit.camera,rms:fmt(q?.epipolarRmsPx),reprojection:fmt(q?.reprojectionRmsPx),count:q?.sampleCount||0}));
    if(q?.parallaxDegrees)lines.push(irCalibrationText('stereo_sensitivity',{angle:fmt(q.parallaxDegrees.median),depth:fmt(Number.isFinite(q.depthSigmaPerPixel?.median)?q.depthSigmaPerPixel.median*1000:NaN)}));
    if(!fit.validation?.heldOut)lines.push(irCalibrationText('validation_pending'));
  }
  const markup=lines.map(line=>`<p>${escapeHtml(line)}</p>`).join('');if($('irCalMetrics').innerHTML!==markup)$('irCalMetrics').innerHTML=markup;
}
function noteIRCalibrationFrame(c,m){
  const stream=c.session+':'+m.w+':'+m.h,previous=IR_CAL.streams.get(c.key);
  IR_CAL.streams.set(c.key,stream);
  if(previous&&previous!==stream){IR_CAL.collecting=false;IR_CAL.solving=null;IR_CAL.frames.clear();IR_CAL.pairs.clear();IR_CAL.coverageViews.clear();IR_CAL.lensViews.delete(c.key);IR_CAL.results.delete(c.key);IR_CAL.results.delete('stereo');$('irCalStatus').textContent=irCalibrationText('changed');renderIRCalibration();}
  const stage=irCalibrationStage(),legacy=S.irCalTarget==='spheres';
  const target=legacy?(m.spheres?.length===1?{center:m.spheres[0].center.slice(),pts:m.spheres[0].points}:null):window.IRTargetCore.match(m.blobs||[],c.cam,{spacing:IR_CAL.spacing});
  c.irCalTarget=target;c.last={...m,tags:[]};
  const history=IR_CAL.frames.get(c.key)?.history||[];
  if(target&&(!history.length||m.time>history.at(-1).time)){history.push({time:m.time,center:target.center.slice()});while(history.length>30)history.shift();}
  IR_CAL.frames.set(c.key,{...m,cam:c.cam,history,target});
  c.irFrame={time:m.time,seq:m.seq,tracks:[]};
  if(IR_CAL.collecting&&target){
    if(stage==='lens'&&c.key===IR_CAL.cameraKey){
      const views=IR_CAL.lensViews.get(c.key)||[],sig=C.viewSignature(target.pts,m.w,m.h),last=views.at(-1);
      const novel=!views.some(v=>C.signatureDistance(v.sig,sig)<.055);
      if((!last||m.time-last.time>=.16)&&novel&&views.length<180){views.push({ids:target.ids.slice(),pts:target.pts.map(p=>p.slice()),pose:target.pose,time:m.time,w:m.w,h:m.h,sig});IR_CAL.lensViews.set(c.key,views);renderIRCalibration();}
    }else if(stage==='stereo'){
      const first=S.cams[0],a=IR_CAL.frames.get(first?.key);
      if(a?.target)for(const other of S.cams.slice(1)){
        const b=IR_CAL.frames.get(other.key);if(!b?.target)continue;
        const p=window.IRCalibrationCore.alignSamples(a.history,b.history,{delay:.04,maxGap:.12});if(!p)continue;
        const pairs=IR_CAL.pairs.get(other.key)||[],last=pairs.at(-1);
        if(last&&(p.time-last.time<.07||Math.hypot(p.a[0]-last.a[0],p.a[1]-last.a[1])<4))continue;
        if(pairs.length<300)pairs.push(p);IR_CAL.pairs.set(other.key,pairs);
        for(const[cam,frame]of[[first,a],[other,b]]){const views=IR_CAL.coverageViews.get(cam.key)||[];if(!views.length||views.at(-1).seq!==frame.seq){views.push({pts:frame.target.pts,pose:frame.target.pose,time:frame.time,seq:frame.seq});if(views.length>300)views.shift();IR_CAL.coverageViews.set(cam.key,views);}}
        renderIRCalibration();
      }
    }
  }
  irCoverage(c);if(typeof drawIRCalibrationCoverage==='function')drawIRCalibrationCoverage(c);
}
function startIRCalibration(){
  IR_CAL.collecting=true;IR_CAL.stage=irCalibrationStage();IR_CAL.spacing=Number($('irTargetSpacing').value)/1000||.015;IR_CAL.frames.clear();IR_CAL.keys=S.cams.map(c=>c.key);IR_CAL.cameraKey=irCalibrationCamera()?.key;
  if(IR_CAL.stage==='lens'){IR_CAL.lensViews.set(IR_CAL.cameraKey,[]);IR_CAL.results.delete(IR_CAL.cameraKey);}else{IR_CAL.pairs.clear();IR_CAL.coverageViews.clear();IR_CAL.results.delete('stereo');}
  resetTracks();$('irCalStatus').textContent=irCalibrationText(IR_CAL.stage==='lens'?'painting_lens':'sweeping');renderIRCalibration();
}
function solveIRCalibration(){
  if(IR_CAL.keys.join('|')!==S.cams.map(c=>c.key).join('|')){$('irCalStatus').textContent=irCalibrationText('changed');return false;}
  if(irCalibrationStage()==='lens')return solveIRLens();
  const first=S.cams[0],poses=[{R:[1,0,0,0,1,0,0,0,1],t:[0,0,0]}],perCam=[{rms:0}],fits=[];
  for(const c of S.cams.slice(1)){
    const baseline=Number($('irBaseline'+c.n).value)/1000,fit=window.IRCalibrationCore.calibrateSweep(IR_CAL.pairs.get(c.key)||[],first.cam,c.cam,{baseline});
    if(fit.error){$('irCalStatus').textContent=TASK_DATA.marker_tracking.calibration.errors[fit.code]||irCalibrationText('failed');return false;}
    poses.push(fit.T);perCam.push({rms:fit.rms});fits.push({...fit,camera:c.n});
  }
  IR_CAL.collecting=false;IR_CAL.results.set('stereo',{fits});
  S.rig={keys:S.cams.map(c=>c.key),labels:S.cams.map(camName),poses,perCam,rms:Math.max(...fits.map(f=>f.rms)),views:Math.min(...fits.map(f=>f.inliers)),source:S.irCalTarget==='spheres'?'ir-spheres':'ir-target',target:S.irCalTarget,intrinsicsGuess:fits.some(f=>f.intrinsicsGuess),validation:fits.map(f=>f.validation),date:new Date().toISOString()};
  S.rigFresh=S.rig;store.set('rig',S.rig);placeCams();resetTracks();robotReset();renderRig();layoutTiles();renderIRCalibration();
  $('irCalStatus').textContent=irCalibrationText(S.rig.intrinsicsGuess?'solved_guess':'solved',{rms:S.rig.rms.toFixed(2)});return true;
}
function solveIRLens(){
  const c=irCalibrationCamera();if(!c)return false;
  const captures=IR_CAL.lensViews.get(c.key)||[],prepared=window.IRCalibrationCore.lensViews(window.IRTargetCore.layout(IR_CAL.spacing),captures,c.cam.w,c.cam.h);
  if(prepared.error||prepared.views.length<12||!irLensReady(c)){$('irCalStatus').textContent=irCalibrationText('lens_more');return false;}
  IR_CAL.collecting=false;const requestId=++IR_CAL.request;
  IR_CAL.solving={requestId,key:c.key,session:c.session,epoch:S.markerEpoch,w:c.cam.w,h:c.cam.h};
  S.worker.postMessage({type:'calibrateIR',...IR_CAL.solving,views:prepared.views,initialCam:c.cam});$('irCalStatus').textContent=irCalibrationText('solving');renderIRCalibration();return true;
}
function irLensReplyCurrent(m){const p=IR_CAL.solving,c=S.cams.find(v=>v.key===m.key);return !!(p&&c&&m.requestId===p.requestId&&m.key===p.key&&m.session===c.session&&m.session===p.session&&m.epoch===p.epoch&&m.epoch===S.markerEpoch&&c.cam.w===p.w&&c.cam.h===p.h&&S.settings.marker==='ir');}
function onIRLensCalibrated(m){
  if(!irLensReplyCurrent(m))return;IR_CAL.solving=null;const c=S.cams.find(v=>v.key===m.key),value=m.calib,error=C.checkCalibration(value);
  if(error||!Number.isFinite(value.rms)){$('irCalStatus').textContent=irCalibrationText('lens_failed');renderIRCalibration();return;}
  value.date=new Date().toISOString();value.camera=c.label;value.source='ir-target';S.calibs[c.label]=value;store.set('calibs',S.calibs);IR_CAL.results.set(c.key,value);
  resetTracks();S.cams.forEach(updateCam);renderCalib();renderIRCalibration();$('irCalStatus').textContent=irCalibrationText('lens_saved');
}
function onIRLensError(m){if(!irLensReplyCurrent(m))return;IR_CAL.solving=null;renderIRCalibration();$('irCalStatus').textContent=irCalibrationText('lens_failed');}
function irLayoutFor(id){const value=S.irLayouts[id];if(!value)return null;const checked=window.IRCore.validateLayout(value);return checked.layout||null;}
function learnIRLayout(id,track,time){
  const learning=IR_CAL.learning;if(!learning||learning.id!==id||!track.orientation||!track.ledPoints?.length)return;
  const inv=C.tr3(track.orientation.R),radius=S.settings.irDiameter/2;
  for(const point of track.ledPoints){const local=C.mulv(inv,C.sub(point,track.pose.t));if(S.settings.irShape!=='rigid'&&Math.abs(C.norm(local)-radius)>radius*.2)continue;
    const near=learning.points.find(p=>C.norm(C.sub(p,local))<.003);if(near)for(let i=0;i<3;i++)near[i]=.85*near[i]+.15*local[i];else if(learning.points.length<16)learning.points.push(local);
  }
  learning.samples++;$('irLayoutStatus').textContent=irCalibrationText('layout_progress',{count:learning.points.length,samples:learning.samples});
}
function initIRCalibration(){
  $('irCalStart').onclick=startIRCalibration;$('irCalSolve').onclick=solveIRCalibration;$('irCalStop').onclick=()=>{IR_CAL.collecting=false;renderIRCalibration();};
  $('irCalTarget').value=S.irCalTarget||'lens';
  $('irCalTarget').onchange=()=>{S.irCalTarget=$('irCalTarget').value;IR_CAL.collecting=false;IR_CAL.frames.clear();IR_CAL.solving=null;resetTracks();renderIRCalibration();};
  $('irCalCam').onchange=()=>{IR_CAL.cameraKey=$('irCalCam').value;IR_CAL.collecting=false;renderIRCalibration();};
  $('irTargetSpacing').onchange=()=>{IR_CAL.spacing=Math.max(.005,Math.min(.08,Number($('irTargetSpacing').value)/1000||.015));IR_CAL.collecting=false;IR_CAL.lensViews.clear();IR_CAL.coverageViews.clear();IR_CAL.pairs.clear();IR_CAL.results.clear();renderIRCalibration();};
  $('irTargetDownload').onclick=()=>download(new Blob([JSON.stringify(window.IRTargetCore.layout(IR_CAL.spacing),null,2)],{type:'application/json'}),'ir-led-calibration-target.json');
  $('irLayoutFile').onchange=async()=>{const file=$('irLayoutFile').files[0];if(!file)return;try{if(file.size>20000)throw Error();const checked=window.IRCore.validateLayout(JSON.parse(await file.text()));if(!checked.layout)throw Error();S.irLayouts[$('irLayoutMarker').value]=checked.layout;store.set('ir-layouts',S.irLayouts);invalidateIRLedLayout($('irLayoutMarker').value);$('irLayoutStatus').textContent=irCalibrationText('layout_loaded');}catch(_){$('irLayoutStatus').textContent=irCalibrationText('layout_invalid');}finally{$('irLayoutFile').value='';}};
  $('irLayoutLearn').onclick=()=>{IR_CAL.learning={id:Number($('irLayoutMarker').value),points:[],samples:0};$('irLayoutStatus').textContent=irCalibrationText('layout_learning');};
  $('irLayoutSave').onclick=()=>{const l=IR_CAL.learning;if(!l)return;const profile=S.settings.irShape==='rigid'?{format:'ir-led-layout/2',points:l.points,origin:[0,0,0]}:{format:'ir-led-layout/1',diameter:S.settings.irDiameter,points:l.points};const checked=window.IRCore.validateLayout(profile);if(!checked.layout){$('irLayoutStatus').textContent=irCalibrationText('layout_invalid');return;}S.irLayouts[l.id]=checked.layout;store.set('ir-layouts',S.irLayouts);invalidateIRLedLayout(l.id);IR_CAL.learning=null;$('irLayoutStatus').textContent=irCalibrationText('layout_loaded');};
  $('irLayoutExport').onclick=()=>{const layout=irLayoutFor($('irLayoutMarker').value);if(!layout){$('irLayoutStatus').textContent=irCalibrationText('layout_invalid');return;}download(new Blob([JSON.stringify(layout,null,2)],{type:'application/json'}),'ir-led-layout-'+$('irLayoutMarker').value+'.json');};
  $('irLayoutClear').onclick=()=>{delete S.irLayouts[$('irLayoutMarker').value];IR_CAL.learning=null;store.set('ir-layouts',S.irLayouts);invalidateIRLedLayout($('irLayoutMarker').value);$('irLayoutStatus').textContent=irCalibrationText('layout_cleared');};
  renderIRCalibration();
}
