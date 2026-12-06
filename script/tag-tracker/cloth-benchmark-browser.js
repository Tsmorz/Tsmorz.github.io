// Same isolated shirt-drop specimen as cloth-mechanics.cjs: compare CPU physics across Node/Chrome.
// task shot -- /tag-tracker/ --diagnostics --eval-file script/tag-tracker/cloth-benchmark-browser.js --wait 0
// Rendering is measured separately by script/shot; no physical camera, folding or task state changes.
(()=>{
  const I=[1,0,0,0,1,0,0,0,1],table={R:I,t:[0,0,0],size:[.5,.9]},dt=1/240;
  const c=ClothCore.shirt({key:'shirt',width:.28,height:.4,body_span:.22,at:[0,0,.03],resolution:13,iterations:4,panels:2,areal_density:.18,thickness:.0006,warp_stiffness:600,weft_stiffness:250,shear_stiffness:25,bend_warp:1.2e-5,bend_weft:8e-6,air_drag:0},table);
  const W={hands:{},bodies:[],cloths:[c],gravity:[0,0,-9.81],floorZ:-10,robotLinks:[],respawns:0,tableBox:{t:[0,0,-.02],R:I,h:[.25,.45,.02]}};
  const started=performance.now();for(let i=0;i<180;i++)c.step(dt,W);const elapsedMs=performance.now()-started;
  const finite=c.nodes.every(n=>[...n.p,...n.v].every(Number.isFinite));if(!finite||c.restTime<=.4)throw new Error('CPU shirt-drop benchmark did not settle');
  return {physics:'CPU JavaScript',fixedSubsteps:180,simulatedSeconds:180*dt,nodes:c.nodes.length,totalMs:elapsedMs,physicsMsPer60HzFrame:elapsedMs/45,finite};
})()
