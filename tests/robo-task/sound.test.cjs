'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Link=require('../../robo-task/sound-link.js'),Sound=require('../../robo-task/sound.js');
const a={kind:'block',id:1,mat:'wood'},b={kind:'table',mat:'wood'},p=[0,0,0];
const impact=(t=.01,extra={})=>({type:'impact',a,b,t,speed:1.2,impulse:.1,force:24,p,...extra});
const touch={a,b,force:2,slip:.2,roll:.3,p};
const fixture=()=>{
  let at=0;const calls=[];
  const engine=Object.fromEntries(['set','play','stop','reset','resume'].map(method=>[method,(...args)=>calls.push({method,args})]));
  const player=Link.create({engine,now:()=>at}),W={time:0,record:null,cables:[]};
  return {player,W,calls,at:value=>{at=value;},step(time,events=[],touches=[]){W.time=time;W.record={time,events,touches};return player.update(W);},plays:()=>calls.filter(c=>c.method==='play')};
};

test('audio is explicit and each physics record plays once, never once per repaint',()=>{
  const f=fixture();f.player.update(f.W);f.step(.01,[impact(.01)]);assert.equal(f.plays().length,0);
  f.player.setEnabled(true);f.step(.02,[impact(.02)]);assert.equal(f.plays().length,1);
  const played=f.plays()[0].args[0];assert.equal(played.events.length,1);
  f.player.update(f.W);f.player.update(f.W);assert.equal(f.plays().length,1);
  f.step(.03,[impact(.02)]);assert.equal(f.plays()[1].args[0].events.length,0,'held event history is consumed once');
});

test('rope substep impacts survive later separation and share the material sound player',()=>{
  const f=fixture();f.player.setEnabled(true);f.player.update(f.W);
  const rope={kind:'rope',id:'rope',mat:'fabric'},hand={kind:'hand',id:8,side:1,mat:'rubber'};
  f.W.cables=[{contactEvents:[impact(.004,{a:hand,b:rope})],contactTouches:[]}];
  f.step(.016,[],[]);assert.equal(f.plays()[0].args[0].events[0].b.mat,'fabric');
  f.W.cables[0].contactTouches=[{a:hand,b:rope,force:.5,slip:.1,roll:0,p}];
  f.step(.032);assert.equal(f.plays()[1].args[0].events.length,0);assert.equal(f.plays()[1].args[0].touches.length,1);
  f.W.cables[0].contactTouches=[];f.step(.048);assert.equal(f.plays()[2].args[0].touches.length,0);
  assert.ok(Sound.SOUNDS.fabric.gain<Sound.SOUNDS.wood.gain,'soft strands do not ring like hard blocks');
});

test('pause, blur or modal stop is immediate and does not replay the old contact on return',()=>{
  const f=fixture();f.player.setEnabled(true);f.player.update(f.W);f.step(.016,[impact(.01)],[touch]);
  f.player.stop();const resets=f.calls.filter(c=>c.method==='reset').length;
  f.player.stop();f.player.stop();assert.equal(f.calls.filter(c=>c.method==='reset').length,resets,'repeated blocked frames do not rebuild an audio graph');
  f.player.update(f.W);assert.equal(f.plays().length,1);
  f.step(.032,[impact(.01)]);assert.equal(f.plays().at(-1).args[0].events.length,0);
  assert.equal(f.player.enabled,true,'stop preserves the sound preference');
});

test('frozen physics expires loops and new task clocks cannot replay the preceding world',()=>{
  const f=fixture();f.player.setEnabled(true);f.player.update(f.W);f.step(.016,[impact(.01)],[touch]);
  f.at(101);f.player.update(f.W);assert.equal(f.calls.at(-1).method,'reset');
  f.player.reset();assert.equal(f.player.enabled,true);
  f.W.time=0;f.W.record={time:0,events:[impact(-.01)],touches:[]};f.player.update(f.W);
  f.step(.016,[impact(.01)]);assert.equal(f.plays().at(-1).args[0].events.length,1,'fresh events in a reset clock re-arm');
});

test('disabled audio discards impacts and unavailable or failed audio does not stop physics',()=>{
  const f=fixture();f.player.update(f.W);f.step(.016,[impact(.01)]);f.player.setEnabled(true);f.step(.032,[impact(.01)]);
  assert.equal(f.plays().at(-1).args[0].events.length,0);
  f.player.setEnabled(false);assert.equal(f.player.enabled,false);assert.equal(f.calls.at(-1).method,'reset');
  const missing=Link.create({engine:null,enabled:true});assert.equal(missing.available,false);assert.equal(missing.enabled,false);assert.doesNotThrow(()=>missing.update(f.W));
  const failure=Link.create({engine:{set(){},play(){throw Error('audio device unavailable');},reset(){},resume(){}},enabled:true});
  failure.update({time:0});assert.doesNotThrow(()=>failure.update({time:1}));
  const W={time:0};failure.update(W);W.time=.02;failure.update(W);
  assert.equal(failure.available,false);assert.match(failure.error,/audio device unavailable/);
});

test('the restored path schedules real procedural impact and friction nodes after a gesture',()=>{
  const contexts=[],param=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},setTargetAtTime(){}});
  const node=()=>({connections:[],connect(dst){this.connections.push(dst);},disconnect(){this.connections=[];}});
  class AudioContext{
    constructor(){this.currentTime=20;this.sampleRate=8000;this.state='suspended';this.destination=node();this.sources=[];this.resumes=0;contexts.push(this);}
    resume(){this.resumes++;this.state='running';return Promise.resolve();}
    createBuffer(channels,length){return {getChannelData:()=>new Float32Array(length)};}
    createGain(){return {...node(),gain:param()};}
    createDynamicsCompressor(){return {...node(),...Object.fromEntries(['threshold','knee','ratio','attack','release'].map(k=>[k,param()]))};}
    createStereoPanner(){return {...node(),pan:param()};}
    createBiquadFilter(){return {...node(),frequency:param(),Q:param()};}
    source(){const s={...node(),frequency:param(),stops:[],start(at){this.started=at;},stop(at){this.stops.push(at);}};this.sources.push(s);return s;}
    createOscillator(){return this.source();}createBufferSource(){return this.source();}
  }
  const original=global.window;
  try{
    global.window={AudioContext};const player=Link.create(),W={time:0,record:null,cables:[]};player.update(W);assert.equal(contexts.length,0);
    player.setEnabled(true);player.resume();const ctx=contexts[0];assert.ok(ctx.resumes>0);
    W.time=.016;W.record={time:.016,events:[impact(.01)],touches:[touch]};player.update(W);
    assert.ok(ctx.sources.some(s=>s.loop),'sliding and rolling create continuing friction');
    assert.ok(ctx.sources.some(s=>!s.loop&&Number.isFinite(s.started)),'an impact schedules real oscillators/noise');
    const sources=ctx.sources.slice();player.stop();assert.ok(sources.every(s=>s.stops.at(-1)===ctx.currentTime&&s.connections.length===0),'all audible impact and loop nodes stop immediately');
  }finally{if(original===undefined)delete global.window;else global.window=original;}
});
