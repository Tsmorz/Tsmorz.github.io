// Camera-independent IR identity continuity. Uncoded, indistinguishable markers are
// never silently re-labelled after an ambiguous crossing or an unbounded absence.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./tracker-core.js'),require('./ir-core.js'));else root.IRTrackingCore=factory(root.TagCore,root.IRCore);})(typeof self!=='undefined'?self:this,function(C,IR){
  'use strict';
  const I=[1,0,0,0,1,0,0,0,1];
  class Tracks{
    constructor(ids,options){this.options={maxGap:2,ambiguity:.25,...options};this.reset(ids);}
    reset(ids){this.ids=ids||[0,1];this.records=new Map();this.acquired=false;}
    correct(id,t,time,velocity,sigma){const r=this.records.get(id);if(!r||time<r.time)return;Object.assign(r,{t:t.slice(),time,velocity:velocity?.slice()||[0,0,0],sigma:Math.max(.008,sigma||.04)});}
    assign(camera,candidates,time,{anchor=false}={}){
      if(!camera.T)return{tracks:[],ambiguous:[],lost:this.ids.slice()};
      const all=(candidates||[]).slice(0,8),pose=camera.T;
      if(!this.acquired){
        if(!anchor||all.length!==this.ids.length)return{tracks:[],ambiguous:[],lost:this.ids.slice()};
        const initial=IR.associate(all,null,{ids:this.ids,time});if(initial.ambiguous)return{tracks:[],ambiguous:this.ids.slice(),lost:[]};
        if(initial.tracks.length!==this.ids.length)return{tracks:[],ambiguous:[],lost:this.ids.slice()};
        for(const q of initial.tracks)this.records.set(q.id,{id:q.id,t:C.compose(pose,{R:I,t:q.t}).t,time,velocity:[0,0,0],sigma:q.sigma||.2,observations:new Map()});
        this.acquired=true;
      }
      const inv=C.inverse(pose),records=[...this.records.values()],choices=records.map(r=>{
        const dt=time-r.time;if(dt<-.05||dt>this.options.maxGap)return[];
        const predicted=C.add(r.t,r.velocity.map(v=>v*Math.max(0,Math.min(.5,dt)))),local=C.compose(inv,{R:I,t:predicted}).t,center=C.project(camera.cam,local);
        if(!center)return[];
        const sigma=Math.max(.025,r.sigma)+Math.max(0,dt)*.12,gate=Math.min(180,Math.max(22,camera.cam.fx*sigma/Math.max(.1,local[2])*2));
        return all.map((q,index)=>{
          if(q.recovered&&q.objectId!==r.id)return null;
          const distance=Math.hypot(q.center[0]-center[0],q.center[1]-center[1]);if(distance>gate)return null;
          let score=distance/gate-(q.recovered&&q.objectId===r.id?.6:0);
          const references=[...r.observations.values()].filter(o=>o.key!==camera.key&&Math.abs(o.time-time)<=.05);
          if(references.length){
            let best=null;
            for(const o of references){const fit=IR.triangulate([{center:o.q.center,cam:o.cam,T:o.T,time:o.time},{center:q.center,cam:camera.cam,T:pose,time}],{time,velocity:r.velocity});if(fit&&(!best||fit.rms<best.rms))best=fit;}
            if(!best)return null;
            const error=C.norm(C.sub(best.t,predicted));if(error>Math.max(.15,sigma*4))return null;
            score+=best.rms/6+error/(Math.max(.05,sigma)*4);
          }
          return{index,score};
        }).filter(Boolean).sort((a,b)=>a.score-b.score);
      });
      const hypotheses=[];
      function search(k,used,assignment,cost){if(k===records.length){hypotheses.push({assignment:assignment.slice(),cost});return;}search(k+1,used,assignment.concat(-1),cost+1.8);for(const q of choices[k])if(!used.has(q.index)){used.add(q.index);search(k+1,used,assignment.concat(q.index),cost+q.score);used.delete(q.index);}}
      search(0,new Set(),[],0);hypotheses.sort((a,b)=>a.cost-b.cost);const best=hypotheses[0],ambiguous=new Set();
      for(const alternative of hypotheses.slice(1)){if(alternative.cost-best.cost>=this.options.ambiguity)break;alternative.assignment.forEach((v,i)=>{if(v!==best.assignment[i])ambiguous.add(records[i].id);});}
      // Merged/overlapping envelopes cannot assign either involved identity.
      best.assignment.forEach((a,i)=>{if(a<0)return;best.assignment.forEach((b,j)=>{if(i>=j||b<0)return;const x=all[a],y=all[b];if(!(x.recovered&&y.recovered&&x.objectId!==y.objectId)&&Math.hypot(x.center[0]-y.center[0],x.center[1]-y.center[1])<.8*((x.radius||5)+(y.radius||5))){ambiguous.add(records[i].id);ambiguous.add(records[j].id);}});});
      const tracks=[],lost=[];
      records.forEach((r,i)=>{const index=best.assignment[i];if(index<0||ambiguous.has(r.id)){lost.push(r.id);return;}const q={...all[index],id:r.id,time};tracks.push(q);r.observations.set(camera.key,{key:camera.key,cam:camera.cam,T:pose,q,time});});
      return{tracks,ambiguous:[...ambiguous],lost};
    }
  }
  return{Tracks};
});
