// Capture raw IMU controls relative wrist rotation; its native commands return TacHammer cues.
'use strict';
// One rotation history per optical controller. Samples use the same performance
// clock as camera capture; source/epoch remain attached through pairing/export.
const irPoseBuffers = new Map();
function irResetPoseSource(id) { if (id === undefined) irPoseBuffers.clear(); else irPoseBuffers.delete(id); }
function irPushPoseSample(id, sample) {
  if (![0, 1, 2].includes(id)) return false;
  let buffer = irPoseBuffers.get(id);
  if (!buffer) { buffer = new IRPoseCore.Buffer(); irPoseBuffers.set(id, buffer); }
  return buffer.push({ ready: true, centered: true, receivedAt: performance.now() / 1000, ...sample });
}
function feedIRPoseSample(id, sample) { return irPushPoseSample(id, sample); }
// VQF boards retain their own buffers: an uncentered/stale board must not erase
// another controller's source, and the raw capture protocol remains separate.
function resetIRVQFStream(b, reason = 'stream-reset') {
  const recenter = !!b.irVQFNeutral || !!b.irVQFNeedsNeutral;
  b.irVQFEpoch = (b.irVQFEpoch || 0) + 1; b.irVQFClock = b.clock;
  b.irVQFNeutral = null; b.irVQFNeedsNeutral = recenter; b.irVQFReason = reason;
  b.irVQFLastSample = null; b.irVQFLastSeq = null; b.irVQFLastDeviceTime = null;
  b.irVQFBuffer?.clear();
}
function stopIRVQFOrientation(b) {
  if (!b) return;
  b.irVQFNeutral = null; b.irVQFNeedsNeutral = false; b.irVQFReason = 'cleared'; b.irVQFBuffer?.clear();
}
function irVQFBoardStatus(b) {
  const now = performance.now() / 1000, sample = b?.irVQFLastSample, neutral = b?.irVQFNeutral;
  const state = !b || ![0, 1, 2].includes(b.track) ? 'unassigned' : !b.use ? 'disabled' : b.state !== 'live' || !sample ? 'waiting'
    : b.irVQFNeedsNeutral || neutral && (neutral.epoch !== b.irVQFEpoch || neutral.id !== b.track || neutral.frame !== S.settings.frame) ? 'recenter'
    : now < sample.receivedAt || now - sample.receivedAt >= .1 ? 'stale' : !neutral ? 'neutral' : 'live';
  return { state, epoch: b?.irVQFEpoch ?? null, reason: b?.irVQFReason || null };
}
function rememberIRVQFBatch(b, samples) {
  if (!b || b.transport === 'capture' || b.sim || !samples?.length) return;
  if (b.irVQFClock !== b.clock || b.irVQFEpoch === undefined) resetIRVQFStream(b, 'clock-reset');
  for (const input of samples) {
    const n = Array.isArray(input.q) && input.q.length === 4 ? Math.hypot(...input.q) : NaN;
    if (!(n > .98 && n < 1.02) || !input.q.every(Number.isFinite) || !Array.isArray(input.w) || input.w.length !== 3 || !input.w.every(Number.isFinite) || input.gyroSaturated || !Number.isFinite(input.t) || !Number.isFinite(input.receivedAt) || !Number.isFinite(input.deviceTime) || !Number.isInteger(input.seq)) {
      resetIRVQFStream(b, 'invalid-sample'); continue;
    }
    if (b.irVQFLastSeq !== null) {
      const step = (input.seq - b.irVQFLastSeq) >>> 0, elapsed = (input.deviceTime - b.irVQFLastDeviceTime) / 1e6;
      if (step === 0 && elapsed === 0) continue;
      // A forward transport gap does not reset the VQF running on the board.
      // Buffer pairing rejects the unobserved interval; a continuous clock can
      // resume using its explicit neutral once fresh samples arrive again.
      if (step === 0 || step > 0x80000000 || elapsed <= 0) resetIRVQFStream(b, 'sensor-discontinuity');
    }
    const sample = { ...input, q: input.q.map(v => v / n), epoch: b.irVQFEpoch };
    b.irVQFLastSample = sample; b.irVQFLastSeq = input.seq; b.irVQFLastDeviceTime = input.deviceTime;
    rememberIRVQFPose(b, sample);
  }
}
function rememberIRVQFPose(b, sample) {
  const neutral = b.irVQFNeutral;
  if (S.settings.marker !== 'ir' || S.demo?.ir || !sample || b.state !== 'live' || !b.use || !neutral || neutral.id !== b.track || neutral.frame !== S.settings.frame || neutral.epoch !== sample.epoch) return;
  const R = IRPoseCore.captureRotation({ ready: true, q: sample.q, epoch: sample.epoch }, neutral);
  if (!R) return;
  const Q = C.rotOfQuat(sample.q), A = C.mul3(C.tr3(C.CAM_TO_VIEW), C.mul3(neutral.basis, C.tr3(C.rotOfQuat(neutral.q))));
  const w = C.mulv(C.mul3(A, Q), sample.w), bodyW = C.mulv(C.mul3(C.tr3(neutral.R), neutral.basis), sample.w);
  if (!b.irVQFBuffer) b.irVQFBuffer = new IRPoseCore.Buffer();
  b.irVQFBuffer.push({ ready: true, centered: true, R, time: sample.t, receivedAt: sample.receivedAt, source: 'vqf-imu:' + b.id, epoch: sample.epoch + ':' + neutral.generation, simulated: false, sync: 'device-clock-fit', rate: { w, bodyW, sigma: .03, time: sample.t, source: 'vqf-bias-corrected-gyro' } });
}
function zeroIRVQFOrientation(b, id = b?.track) {
  const sample = b?.irVQFLastSample, now = performance.now() / 1000;
  if (!b || b.transport === 'capture' || b.sim || b.state !== 'live' || !b.use || ![0, 1, 2].includes(id) || b.track !== id || !sample || sample.epoch !== b.irVQFEpoch || now < sample.receivedAt || now - sample.receivedAt >= .1 || !irCaptureActive()) return false;
  const sc = RB.scene, side = id === 0 ? -1 : 1, arm = id === 2 ? null : sc?.arms?.find(a => a.side === side);
  const basis = sc?.chest?.R || [1, 0, 0, 0, 1, 0, 0, 0, 1], R = id === 2 ? basis : sc && arm ? C.mul3(basis, RCORE.fk(sc.m, side, robotReady()).R) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  b.irVQFGeneration = (b.irVQFGeneration || 0) + 1;
  b.irVQFNeutral = { q: sample.q.slice(), R: R.slice(), basis: C.mul3(basis, CaptureOrientation.SENSOR_TO_ROBOT), epoch: sample.epoch, id, frame: S.settings.frame, generation: b.irVQFGeneration };
  b.irVQFNeedsNeutral = false; b.irVQFReason = null; b.irVQFBuffer?.clear();
  for (const other of S.boards) if (other !== b) {
    if (other.irVQFNeutral?.id === id) stopIRVQFOrientation(other);
    if (other.transport === 'capture' && (Number(other.hapticSide) === -1 ? 0 : Number(other.hapticSide) === 1 ? 1 : null) === id) other.captureControl?.clear();
  }
  irResetPoseSource(id); rememberIRVQFPose(b, sample); return true;
}
function irVQFPoseAt(id, opticalTime) {
  for (const b of S.boards || []) {
    if (b.transport === 'capture' || b.sim || b.track !== id || !b.irVQFNeutral || irVQFBoardStatus(b).state !== 'live') continue;
    const sample = b.irVQFLastSample, neutral = b.irVQFNeutral;
    return b.irVQFBuffer?.at(opticalTime, performance.now() / 1000, { source: 'vqf-imu:' + b.id, epoch: sample.epoch + ':' + neutral.generation }) || null;
  }
  return null;
}
function irCaptureActive() {
  return S.mode === 'track' && (S.tab === 'track' || S.tab === 'tasks') && !document.hidden && document.hasFocus() &&
    !$('setupDlg').open && !$('settingsDlg').open && !$('controlsDlg')?.open && !V.rec && !V.boardTake && !V.opening;
}
function rememberIRCapturePose(b, sample) {
  if (S.settings.marker !== 'ir' || S.demo?.ir || b?.transport !== 'capture') return;
  const side = Number(b.hapticSide), id = side === -1 ? 0 : side === 1 ? 1 : null, control = b.captureControl, neutral = control?.neutral;
  if (id === null) return;
  if (b.state !== 'live' || !neutral || neutral.side !== side || neutral.frame !== S.settings.frame || neutral.epoch !== sample?.epoch || control.recenterRequired || !sample?.ready) { irResetPoseSource(id); return; }
  if (b.irPoseNeutral !== neutral) { b.irPoseNeutral = neutral; b.irPoseGeneration = (b.irPoseGeneration || 0) + 1; b.irPoseKey = null; irResetPoseSource(id); }
  const epoch = sample.epoch + ':' + b.irPoseGeneration, key = epoch + ':' + sample.seq + ':' + sample.at;
  if (b.irPoseKey === key) return;
  const R = IRPoseCore.captureRotation(sample, neutral);
  if (!R) { irResetPoseSource(id); return; }
  let time = sample.at / 1000, sync = 'receipt-clock';
  if (Number.isSafeInteger(sample.t_us) && sample.t_us >= 0) {
    if (b.irPoseSensorEpoch !== sample.epoch || !b.irPoseClock) { b.irPoseSensorEpoch = sample.epoch; b.irPoseClock = new C.BoardClock(); }
    const device = b.irPoseClock.unwrap(sample.t_us); b.irPoseClock.add(device, sample.at / 1000);
    time = b.irPoseClock.toHost(device); sync = 'device-clock-fit';
  }
  if (irPushPoseSample(id, { R, time, receivedAt: sample.at / 1000, epoch, source: 'capture-imu:' + b.id, simulated: false, sync })) b.irPoseKey = key;
}
function irPoseAt(id, opticalTime) {
  if (S.settings.marker !== 'ir') return null;
  const now = performance.now() / 1000;
  if (S.demo?.ir) {
    const buffer = irPoseBuffers.get(id), result = buffer?.at(opticalTime, now);
    return result?.simulated ? result : null;
  }
  if (!irCaptureActive() || ![0, 1, 2].includes(id)) return null;
  const vqf = irVQFPoseAt(id, opticalTime);
  if (vqf) return vqf;
  if (id === 2) return null;
  const side = id === 0 ? -1 : 1;
  const b = S.boards.find((board) => board.transport === 'capture' && board.state === 'live' && Number(board.hapticSide) === side &&
    board.captureControl?.neutral?.side === side && board.captureControl.neutral.epoch === board.motion?.epoch && !board.captureControl.recenterRequired && CaptureOrientation.fresh(board.motion, now * 1000));
  if (!b) return null;
  rememberIRCapturePose(b, b.motion);
  return irPoseBuffers.get(id)?.at(opticalTime, now, { source: 'capture-imu:' + b.id, epoch: b.motion.epoch + ':' + b.irPoseGeneration }) || null;
}
async function addCaptureBoard(){
  const note=text=>{$('ctlConnectionStatus').textContent=text;};
  if(!navigator.serial){note(TASK_DATA.link.unsupported);return;}
  let port;try{port=await navigator.serial.requestPort({filters:[{usbVendorId:0x2886,usbProductId:0x0068}]});}catch(e){if(e.name!=='NotFoundError')note(e.message);return;}
  let link,b;
  try{
    const {CaptureLink}=await import('../haptography/task-link.js?v=decb1e02');
    const orientation=new CaptureOrientation.Estimator();
    link=new CaptureLink(port,current=>{
      if(!b)return;
      b.act={tachammerReady:current.ready};b.actT=current.lastPacket;b.actOk=true;
      b.motion=orientation.snapshot;b.n=orientation.samples;b.lost=current.decoder.lost;
      b.state='live';b.lastSerial=current.lastPacket;
    });
    link.onImu=(batch,info,at)=>{const sample=orientation.feed(batch,info,at);if(b){b.motion=sample;rememberIRCapturePose(b,sample);}};
    note(TASK_DATA.link.capture_waiting);await link.open();if(link.closed)throw new Error(TASK_DATA.link.closed);
    const id=link.info.board_id.toString(16).toUpperCase().padStart(4,'0');
    const previous=S.boards.find(q=>q.id===id&&!q.sim);
    if(previous){voiceBoardGone(previous);previous.closing=true;previous.device?.gatt?.disconnect();if(previous.serialLink?.detach)previous.serialLink.detach(id);S.boards=S.boards.filter(q=>q!==previous);}
    b=newBoard(id,'nrf-capture-'+id,{transport:'capture',serialLink:link,state:'live',use:false,track:null,hapticRateHz:25,
      motion:orientation.snapshot,n:orientation.samples,captureControl:new CaptureOrientation.Control()});
    b.act={tachammerReady:link.ready};b.actT=link.lastPacket;b.actOk=true;
    b.hapticCharacteristic={transient:true,get busy(){return link.busy;},writeValueWithResponse:bytes=>link.command(bytes),stopHaptics:()=>link.stopTacHammer()};
    SERIAL_LINKS.add(link);
    link.onClose=error=>{SERIAL_LINKS.delete(link);b.state=error?'error':'lost';b.err=error?.message||TASK_DATA.link.capture_lost;b.hapticCharacteristic=null;b.captureControl.paused=true;note(b.err);renderBoards();};
    note(TASK_DATA.link.capture_ready);renderBoards();paintControllerPanel(true);
  }catch(e){note(e.message);if(link)await link.close().catch(()=>{});}
}
function captureControlState(b){
  const text=TASK_DATA.link;
  if(b.state!=='live')return text.capture_lost;
  if(b.captureControl?.neutral)return b.captureControl.recenterRequired?text.capture_paused:b.captureControl.paused?text.capture_suspended:text.capture_on;
  if(!b.motion||performance.now()-b.motion.at>=500)return text.capture_waiting_imu;
  if(!b.motion.ready)return text.capture_calibrating.replace('{seconds}',(b.motion.calibrationS||0).toFixed(1));
  return b.state==='live'&&CaptureOrientation.fresh(b.motion,performance.now())?text.capture_neutral:text.capture_still;
}
function zeroCaptureOrientation(b){
  const side=Number(b?.hapticSide),sc=RB.scene,a=sc?.arms.find(a=>a.side===side),note=$('ctlConnectionStatus'),ir=S.settings.marker==='ir';
  if(!b||b.transport!=='capture'||b.state!=='live'||![1,-1].includes(side)||(!ir&&(!a||!gameView()))||ir&&!irCaptureActive()||document.hidden||!document.hasFocus()){
    note.textContent=TASK_DATA.link.capture_neutral_help;return;
  }
  const basis=sc?.chest.R||[1,0,0,0,1,0,0,0,1],R=sc&&a?C.mul3(basis,RCORE.fk(sc.m,side,robotReady()).R):[1,0,0,0,1,0,0,0,1];
  if(!b.captureControl.zero(b.motion,R,side,S.settings.frame,performance.now(),basis)){note.textContent=TASK_DATA.link.capture_still;return;}
  rememberIRCapturePose(b,b.motion);
  const drive=TB.drive.get(side);if(drive)drive.R=R.slice();
  // Explicit neutral also starts a new wrist branch. Retaining an unwrapped request
  // from a full turn past a stop would keep a canonical rotation pinned at that stop.
  for(const [key,prev] of RB.prev)if(prev.side===side||key==='drive'+side||key==='capture'+side)delete prev.wristInput;
  for(const other of S.boards)if(other!==b&&other.captureControl?.neutral?.side===side)other.captureControl.clear();
  if(ir)for(const other of S.boards)if(other.irVQFNeutral?.id===(side===-1?0:1))stopIRVQFOrientation(other);
  note.textContent=TASK_DATA.link.capture_on;paintControllerPanel(true);
}
function stopCaptureOrientation(b){
  const control=b.captureControl,d=TB.drive.get(control?.neutral?.side);
  if(d&&control.last)d.R=control.last.slice();
  control?.clear();const side=Number(b.hapticSide);if(side===1||side===-1)irResetPoseSource(side===-1?0:1);paintControllerPanel(true);
}
function captureHandRotation(side,now,chest=RB.scene?.chest,m=RB.scene?.m){
  const active=gameView()&&!document.hidden&&document.hasFocus()&&!$('setupDlg').open&&!$('settingsDlg').open&&!$('controlsDlg')?.open&&!V.rec&&!V.boardTake&&!V.opening;
  for(const b of S.boards){
    const control=b.captureControl;
    if(b.transport!=='capture'||!control?.neutral||control.neutral.side!==side)continue;
    if(control.needsTaskPose&&chest&&m){
      const R=C.mul3(chest.R,RCORE.fk(m,side,robotReady()).R);
      if(!active||!control.retarget(b.motion,R,side,S.settings.frame,now,chest.R)){
        control.last=R.slice();
        control.rotation(b.motion,side,S.settings.frame,now,active&&b.state==='live');
        return R;
      }
    }
    return control.rotation(b.motion,side,S.settings.frame,now,active&&b.state==='live');
  }
  return null;
}
function clearCaptureOrientations(){for(const b of S.boards){b.captureControl?.clear();stopIRVQFOrientation(b);}irResetPoseSource();}
// A task restart has a new ready hand pose, but the live sensor's calibration is still valid.
function rebaseCaptureOrientations(){for(const b of S.boards)if(b.captureControl?.neutral)b.captureControl.needsTaskPose=true;}
// Hold while away; Control resumes the same neutral when fresh samples and focus return.
function pauseCaptureOrientations(){for(const b of S.boards)if(b.captureControl?.neutral)b.captureControl.paused=true;}
window.addEventListener('blur',pauseCaptureOrientations);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseCaptureOrientations();});
$('ctlCapture').onclick=addCaptureBoard;
