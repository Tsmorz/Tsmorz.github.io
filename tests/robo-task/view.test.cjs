'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../../robo-task/geometry-core.js'),R=require('../../robo-task/robot-core.js'),Task=require('../../robo-task/task-core.js'),View=require('../../robo-task/view-core.js');
const I=[1,0,0,0,1,0,0,0,1],w=1000,h=500,m=R.model({}),chest={R:I,t:[.1,.2,.3]};
const base=Task.headCamera(chest,m,-40,w,h),near=(a,b)=>assert.ok(C.norm(C.sub(a,b))<1e-10);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
test('neutral robot-eye look preserves the camera position, basis and projected gripper',()=>{
  const camera=View.eyes(base,0,0,w,h),p=R.place(chest,R.fk(m,1,R.HOME).wrist);
  near(camera.eye,base.eye);near(camera.fwd,base.fwd);near(camera.up,base.up);near(camera.right,base.right);near(camera.project(p),base.project(p));
});
test('eye yaw looks around in place and preserves a proper orthonormal camera',()=>{
  const camera=View.eyes(base,Math.PI/2,0,w,h);near(camera.eye,base.eye);
  assert.ok(Math.abs(camera.fwd[0])<1e-10&&camera.fwd[1]>.7);
  for(const a of [camera.fwd,camera.up,camera.right])assert.ok(Math.abs(C.norm(a)-1)<1e-10);
  assert.ok(Math.abs(dot(camera.fwd,camera.right))+Math.abs(dot(camera.up,camera.right))+Math.abs(dot(camera.fwd,camera.up))<1e-10);
  const target=C.add(camera.eye,camera.fwd);near(camera.project(target),[w/2,h/2,1]);
  assert.equal(camera.project(C.sub(camera.eye,camera.fwd)),null);
});
test('eye pitch stays away from pole singularities and full yaw turns remain continuous',()=>{
  for(const pitch of [-100,100]){
    const camera=View.eyes(base,.8,pitch,w,h);
    assert.ok(camera.fwd.every(Number.isFinite)&&camera.up.every(Number.isFinite));
    assert.ok(Math.abs(Math.asin(camera.fwd[2]))<=View.LIMIT+1e-10);near(camera.eye,base.eye);
  }
  near(View.eyes(base,.4,0,w,h).fwd,View.eyes(base,.4+6*Math.PI,0,w,h).fwd);
});
test('robot-eye rotation follows the chest up axis in a placed robot frame',()=>{
  const rotation=C.rodrigues([.4,-.2,.3]),placed={R:rotation,t:[0,0,0]},camera=Task.headCamera(placed,m,-40,w,h);
  const turned=View.eyes(camera,.7,.2,w,h,C.mulv(rotation,[0,0,1]));
  near(turned.fwd,C.mulv(rotation,View.eyes(Task.headCamera({R:I,t:[0,0,0]},m,-40,w,h),.7,.2,w,h).fwd));
  near(turned.eye,camera.eye);
});
