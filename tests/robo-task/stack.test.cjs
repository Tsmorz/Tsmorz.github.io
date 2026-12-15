'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),path=require('node:path');
const T=require('../../robo-task/task-core.js'),P=require('../../robo-task/physics-core.js'),R=require('../../robo-task/robot-core.js'),C=require('../../robo-task/geometry-core.js');
const data=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e','puts JSON.generate(YAML.load_file(ARGV[0]))',path.resolve(__dirname,'../../_data/robo_tasks.yml')],{encoding:'utf8'}));
const I=[1,0,0,0,1,0,0,0,1],G=R.gripper(R.model()),table={R:I,t:[0,0,0],size:[.5,.9],thick:.03},level=data.levels.find(l=>l.id==='sort');
function fixture(){return T.create(level,table,G);}
function place(g,key,at){const b=g.byKey.get(key);b.R=I.slice();b.q=P.qOf(I);b.t=C.sub(at,C.mulv(I,b.off));b.v=[0,0,0];b.w=[0,0,0];b.asleep=false;b.still=0;b.group=[];return b;}
function tower(g){for(const goal of level.goals)place(g,goal.object,goal.at);}
function run(g,n=90){for(let i=0;i<n;i++){g.world.step(1/60);T.update(g,1/60,true);}}

test('catalog removes pouring and offers an actual three-block tower',()=>{
  assert.deepEqual(data.levels.map(l=>l.id),['bowl','sort','tray','knot','squeeze']);
  assert.match(level.name,/Stack three blocks/);assert.equal(level.revision,4);
  assert.deepEqual(level.objects.map(o=>o.key),['a','b','c']);
  assert.deepEqual(level.goals.map(g=>g.type),['stack','stack','stack']);
  assert.deepEqual(level.goals.map(g=>g.target||null),[null,'a','b']);
  const g=fixture();run(g,90);assert.equal(g.complete,false);assert.deepEqual(g.steps,[false,false,false]);
});

test('the tower needs real loaded support contacts before it can count',()=>{
  const g=fixture();tower(g);
  T.update(g,1,true);assert.equal(g.complete,false);assert.deepEqual(g.steps,[false,false,false],'coordinates alone are insufficient');
  run(g,60);assert.equal(g.complete,true);assert.deepEqual(g.steps,[true,true,true]);
  assert.ok(g.world.bodies.every(b=>b.asleep),'resting contact groups retain the valid support chain after sleep');
  assert.ok(g.world.bodies.every(b=>C.norm(b.v)===0));
});

test('side-by-side blocks, hovering faces, or a missing lower support cannot finish stacking',()=>{
  const sideways=fixture();for(const [i,goal]of level.goals.entries())place(sideways,goal.object,[goal.at[0],(i-1)*.12,.025]);run(sideways);
  assert.equal(sideways.complete,false);assert.ok(!sideways.steps[1]&&!sideways.steps[2]);
  const hovering=fixture();tower(hovering);hovering.world.step(1/60);
  place(hovering,'c',[level.goals[2].at[0],0,.129]);T.update(hovering,1,true);
  assert.equal(hovering.steps[2],false);assert.equal(hovering.complete,false);
  const unsupported=fixture();tower(unsupported);unsupported.world.step(1/60);
  place(unsupported,'a',[-.1,.2,.025]);T.update(unsupported,1,true);
  assert.deepEqual(unsupported.steps,[false,false,false]);assert.equal(unsupported.complete,false);
});

test('holding a block or its support prevents stack completion',()=>{
  for(const key of ['a','b','c']){
    const g=fixture();tower(g);g.world.step(1/60);
    g.world.hands[1]={grip:{body:g.byKey.get(key)}};T.update(g,1,true);
    assert.equal(g.complete,false,key+' is still held');assert.equal(g.steps[level.goals.findIndex(r=>r.object===key)],false);
  }
});

test('sleeping support evidence cannot survive a moved face or restart',()=>{
  const g=fixture();tower(g);run(g,40);assert.ok(g.world.bodies.every(b=>b.asleep));
  const c=g.byKey.get('c');c.t[2]+=.004;T.update(g,1,true);assert.equal(g.complete,false);assert.equal(g.steps[2],false);
  g.reset();T.update(g,1,false);assert.deepEqual(g.steps,[false,false,false]);assert.equal(g.complete,false);
  assert.ok(g.world.bodies.every(b=>!b.group?.length));
});

test('stacking works in a translated, rotated table frame',()=>{
  const tableR=C.rodrigues([0,0,.7]),at=[.4,-.2,.3],g=T.create(level,{...table,R:tableR,t:at},G);
  for(const goal of level.goals){const b=g.byKey.get(goal.object);b.R=tableR.slice();b.q=P.qOf(tableR);b.t=C.sub(C.add(at,C.mulv(tableR,goal.at)),C.mulv(tableR,b.off));b.v=[0,0,0];b.w=[0,0,0];}
  run(g,60);assert.equal(g.complete,true);assert.deepEqual(g.steps,[true,true,true]);
});
