// Actual rendered, non-spherical LED constellations through the ordinary worker/fusion pipeline.
(async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const until=async(fn,message,timeout=18000)=>{const end=performance.now()+timeout;while(!fn()){if(performance.now()>end){window.irRigidAcquisition={message,tracks:[...S.tracks],models:S.irLedTracker?.models(),cameras:S.cams.map(camera=>({key:camera.key,T:camera.T,cam:camera.cam,frame:camera.irFrame,raw:camera.irRaw}))};throw Error(message);}await sleep(40);}};
  document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());stop(true);setMode('track');
  const realCamera=navigator.mediaDevices.getUserMedia;navigator.mediaDevices.getUserMedia=async()=>{throw Error('Synthetic rigid fixture must not open a physical camera');};
  const extent=window.IR_RIGID_TEST_SPAN||.08,ledCount=window.IR_RIGID_TEST_LEDS||14;
  S.settings.irShape='rigid';S.settings.irDiameter=extent;S.settings.irLeds=ledCount;S.settings.irDemoImu=true;
  await listCameras();await setMarkerTracking('ir');await until(()=>S.ready,'IR worker becomes ready');$('irDemo').click();
  await until(()=>S.demo?.ir&&S.cams.length===3&&[0,1,2].every(id=>S.tracks.get(id)?.leds?.filter(led=>led.observed&&led.triangulated&&led.confirmed).length>=4&&S.tracks.get(id).links.some(link=>link.verified)),'three general LED shapes acquire independently confirmed rigid point tracks');
  const layout=IRCore.rigidLayout(ledCount,extent),radii=layout.map(point=>C.norm(point));
  assert(Math.max(...radii)-Math.min(...radii)>extent*.125,'rendered target is an arbitrary non-spherical constellation');
  const colors=new Map(),physicalToId=new Map(),idToPhysical=new Map();let measured=0,maxCenterError=0,frames=0;
  const end=performance.now()+2400;
  while(performance.now()<end){
    for(const [objectId,track] of S.tracks){
      const truth=S.demo.sceneAt(track.time-S.demo.startedAt-DEMO_LAG).find(body=>body.id===objectId);
      assert(track.pose.t.every(Number.isFinite)&&performance.now()/1000-track.time<.35,'each general rigid object remains finite and fresh');
      const error=C.norm(C.sub(track.pose.t,truth.t));maxCenterError=Math.max(maxCenterError,error);assert(error<.045,'general tracking uses the measured LED cloud without imposing a sphere radius');
      const emitters=layout.map(point=>C.add(truth.t,C.mulv(truth.R,point)));
      for(const led of track.leds||[]){
        const color=IRLedCore.color(led.id);assert(!colors.has(led.id)||colors.get(led.id)===color,'each internal LED track keeps its trace color');colors.set(led.id,color);
        if(!led.observed||!led.triangulated||!led.confirmed)continue;
        const nearest=emitters.map((point,index)=>({index,error:C.norm(C.sub(led.p,point))})).sort((a,b)=>a.error-b.error);
        if(nearest[0].error>=.012)window.irRigidFixtureFailure={objectId,led,nearest,track,truth,models:S.irLedTracker.models(),frames:S.cams.map(camera=>({key:camera.key,T:camera.T,cam:camera.cam,frame:camera.irFrame,raw:camera.irRaw}))};
        assert(nearest[0].error<.012,'independently confirmed rigid LED points correspond to the actual rendered emitters');
        if(nearest[0].error>.006||nearest[1].error-nearest[0].error<.003)continue;
        const physical=objectId+':'+nearest[0].index;
        assert(!physicalToId.has(physical)||physicalToId.get(physical)===led.id,'one physical rigid LED retains its internal track');
        assert(!idToPhysical.has(led.id)||idToPhysical.get(led.id)===physical,'a rigid LED track cannot jump to another emitter');
        physicalToId.set(physical,led.id);idToPhysical.set(led.id,physical);measured++;
      }
      const members=new Set((track.leds||[]).map(led=>led.id));
      assert((track.links||[]).every(link=>members.has(link.a)&&members.has(link.b)),'rigid links never connect separate objects');
    }
    frames++;await sleep(90);
  }
  assert(physicalToId.size>=12&&measured>40,'multiple measured LED traces exist on the arbitrary rigid shapes');
  $('irFocus').value='0';$('irFocus').dispatchEvent(new Event('change'));await sleep(120);
  let numericLabels=0;const fillText=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(text,...args){if(this.canvas===$('plot')&&/^\d+$/.test(String(text)))numericLabels++;return fillText.call(this,text,...args);};
  const probe=document.createElement('canvas').getContext('2d');probe.fillStyle=K.text2;const neutral=probe.fillStyle;probe.fillStyle=alpha(K.surface,.9);const surface=probe.fillStyle;
  const nodeColors=new Set(),node=irLEDNode;let nodeDraws=0;
  irLEDNode=(ctx,led,dpr)=>{nodeDraws++;const fill=ctx.fill,stroke=ctx.stroke;ctx.fill=function(...args){nodeColors.add(this.fillStyle);return fill.apply(this,args);};ctx.stroke=function(...args){if(this.strokeStyle!==surface)nodeColors.add(this.strokeStyle);return stroke.apply(this,args);};try{return node(ctx,led,dpr);}finally{ctx.fill=fill;ctx.stroke=stroke;}};
  try{draw3d();for(const camera of S.cams)drawIROverlay(camera);}finally{irLEDNode=node;CanvasRenderingContext2D.prototype.fillText=fillText;}
  assert(nodeDraws>=4&&nodeColors.size===1&&nodeColors.has(neutral),'observed and inferred LED nodes remain neutral; only their motion traces use categorical colors');
  assert(numericLabels===0,'general LED tracking renders no active numeric emitter IDs');
  $('irLedDetails').open=true;renderIRLedLegend();await sleep(180);renderIRLedLegend();
  assert($('irLedLegend').querySelectorAll('tr[data-object-id]').length===3&&!$('irLedLegend').querySelector('[data-led-id]'),'trace legend groups by object without individual ID labels');
  assert($('irLedLegend').querySelectorAll('[data-trace-id]').length>=12,'colored trace samples remain available without coloring the LEDs');
  assert(document.documentElement.scrollWidth<=innerWidth+1,'general marker controls fit the viewport');
  $('plot').scrollIntoView({block:'center'});navigator.mediaDevices.getUserMedia=realCamera;
  return{passed:true,shape:'rigid',extentMm:extent*1000,ledCount,physicalLEDs:physicalToId.size,measuredSamples:measured,frames,maxCenterErrorMm:+(maxCenterError*1000).toFixed(2),neutralNodeColors:nodeColors.size,numericLEDLabels:numericLabels};
})()
