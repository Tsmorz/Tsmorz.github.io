// Actual rendered IR acquisition: target labels and poses are inferred from
// pixels. The existing lens is only an initial guess; measured baselines set
// stereo scale. No target pose or emitter-source IDs are injected into fitting.
(async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),assert=(ok,message)=>{if(!ok)throw Error(message);};
  const until=async(predicate,message,timeout=25000)=>{const end=performance.now()+timeout;while(!predicate()){if(performance.now()>end)throw Error(message);await sleep(50);}};
  document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());stop(true);setMode('track');
  const getUserMedia=navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia=async()=>{throw Error('The IR calibration fixture must never open a physical camera');};
  await listCameras();await setMarkerTracking('ir');await until(()=>S.ready,'IR detection workers become ready');$('irDemo').click();
  await until(()=>S.demo?.ir&&S.cams.length===3,'the rendered IR camera demo starts');
  S.demo.calibrationSpeed=2;setMode('calib');$('irCalTarget').value='lens';$('irCalTarget').dispatchEvent(new Event('change'));
  IR_CAL.cameraKey=S.cams[0].key;renderIRCalibration();$('irCalStart').click();
  const camera=S.cams[0],key=camera.key;
  await until(()=>(IR_CAL.lensViews.get(key)||[]).length>=24&&irCoverage(camera).fraction>=.8,'lens target paints at least80% of its image with distinct measured views',30000);
  const before=irCoverage(camera),views=IR_CAL.lensViews.get(key).length;
  assert(before.edgeFraction===1&&before.quadrants.every(n=>n>0),'lens painting reaches all four edges and quadrants');
  assert(camera.irCoverage.stage==='lens'&&camera.irCoverage.counts.length===48&&document.querySelectorAll('.ir-coverage-grid .on').length>=38,'coverage guidance uses the accepted true-camera observations');
  IR_CAL.collecting=false;renderIRCalibration();const evidence=JSON.stringify(IR_CAL.lensViews.get(key)),coverage=JSON.stringify(camera.irCoverage.counts);
  $('mirrorBtn').click();drawIRCalibrationCoverage(camera);
  assert(JSON.stringify(IR_CAL.lensViews.get(key))===evidence&&JSON.stringify(camera.irCoverage.counts)===coverage,'display mirroring cannot mutate lens calibration measurements or coverage');$('mirrorBtn').click();
  $('irCalSolve').click();await until(()=>IR_CAL.results.has(key)&&!IR_CAL.solving,'the IR lens solve returns and persists its camera profile',45000);
  const lens=IR_CAL.results.get(key);
  assert(lens.views>=24&&Number.isFinite(lens.rms)&&lens.validation?.heldOut&&lens.validation.validationCount>=4&&Number.isFinite(lens.validation.rmsPx),'lens fit and withheld-view accuracy are computed from real detected target pixels');
  assert(S.calibs[camera.label]&&$('irCalMetrics').textContent.includes('px')&&!$('irCalMetrics').textContent.includes('NaN'),'computed lens accuracy and saved calibration are visible');
  $('irCalTarget').value='stereo';$('irCalTarget').dispatchEvent(new Event('change'));$('irCalStart').click();
  await until(()=>S.cams.slice(1).every(c=>(IR_CAL.pairs.get(c.key)||[]).length>=40),'stereo painting collects independently timestamp-aligned observations in every camera',35000);
  // Include a full changing-depth path, rather than accepting a planar instant.
  await sleep(5000);const paired=S.cams.slice(1).map(c=>(IR_CAL.pairs.get(c.key)||[]).length),coverageStereo=S.cams.map(c=>irCoverage(c));
  $('irCalSolve').click();
  assert(IR_CAL.results.has('stereo')&&S.rig?.source==='ir-target','stereometric calibration solves from measured target-centre trajectories');
  const stereo=IR_CAL.results.get('stereo');
  assert(stereo.fits.every(f=>f.validation?.heldOut&&f.validation.sampleCount>0&&Number.isFinite(f.validation.epipolarRmsPx)&&Number.isFinite(f.validation.reprojectionRmsPx)),'stereo accuracy reports held-out epipolar and reprojection errors');
  assert(coverageStereo.every(c=>c.fraction>.2&&c.quadrants.filter(Boolean).length>=3),'stereo guidance records broad image coverage for every camera');
  const selector=$('irCalTarget').getBoundingClientRect();
  assert($('irCalMetrics').textContent.includes('px')&&document.documentElement.scrollWidth<=innerWidth+1&&selector.right<=innerWidth+1&&selector.left>=0,'accuracy metrics and the full calibration-stage selector remain inside the viewport');
  navigator.mediaDevices.getUserMedia=getUserMedia;$('irCalibrationPanel').scrollIntoView({block:'start'});
  return{passed:true,lensViews:views,lensCoverage:before.fraction,lensRmsPx:lens.rms,lensValidationRmsPx:lens.validation.rmsPx,stereoPairs:paired,stereoCoverage:coverageStereo.map(c=>c.fraction),stereoValidation:stereo.fits.map(f=>({camera:f.camera,epipolarRmsPx:f.validation.epipolarRmsPx,reprojectionRmsPx:f.validation.reprojectionRmsPx,count:f.validation.sampleCount}))};
})()
