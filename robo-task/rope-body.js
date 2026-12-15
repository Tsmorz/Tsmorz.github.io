// One rigid-body response shared by all rope constraints in a fixed step.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./geometry-core.js'));
  else root.RopeBodies=factory(root.RoboMath);
})(globalThis,function(C){
  'use strict';
  const add=C.add,sub=C.sub,mv=C.mulv,scale=(a,s)=>a.map(v=>v*s),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const vector=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
  function create(W,dt){
    if(!(dt>0&&Number.isFinite(dt)))throw Error('Invalid rope response timestep');
    const states=new Map();let committed=false;
    function state(body){
      if(!body)return null;
      if(!states.has(body)){
        if(committed)throw Error('Rope response already committed');
        const token=W.deformableResponse(body,dt);
        states.set(body,{token,lambda:[0,0,0],moment:[0,0,0]});
      }
      return states.get(body);
    }
    function response(body){const s=state(body);return s?{...s.token,invM:s.token.inverseMass}:null;}
    function displacement(body,point){
      const s=state(body);if(!s||s.token.fixed)return [0,0,0];
      return add(scale(s.lambda,s.token.inverseMass),cross(mv(s.token.inverseInertia,s.moment),sub(point,s.token.position)));
    }
    function crossMobility(body,p,a,q,b){
      const s=state(body);if(!s||s.token.fixed)return 0;
      return s.token.inverseMass*dot(a,b)+dot(cross(sub(p,s.token.position),a),mv(s.token.inverseInertia,cross(sub(q,s.token.position),b)));
    }
    function mobility(body,point,axis){return crossMobility(body,point,axis,point,axis);}
    function rotation(body){const s=state(body);return !s||s.token.fixed?[0,0,0]:mv(s.token.inverseInertia,s.moment);}
    function apply(body,lambda,point){
      if(committed)throw Error('Rope response already committed');
      if(!vector(lambda)||!vector(point))throw Error('Invalid rope position impulse');
      const s=state(body);if(!s||s.token.fixed)return;
      s.lambda=add(s.lambda,lambda);s.moment=add(s.moment,cross(sub(point,s.token.position),lambda));
    }
    function commit(){
      if(committed)throw Error('Repeated rope response commit');
      committed=true;const results=new Map();
      for(const [body,s]of states){
        if(s.token.fixed)continue;
        const force=scale(s.lambda,1/(dt*dt)),torque=scale(s.moment,1/(dt*dt));
        const result=W.applyDeformableResponse(s.token,{force,torque});
        // The rigid engine collects contacts before the rope solve. This same
        // fixed-step force feeds haptics, while the arena owns the body commit.
        const live=body.kind==='hand'&&W.contactState?.hands?.[body.side];
        if(live)live.force=add(live.force,force);
        results.set(body,{force,torque,...result});
      }
      return results;
    }
    return {response,displacement,mobility,crossMobility,rotation,add:apply,commit};
  }
  return {create};
});
