// Run with task shot -- /robo-task/ --size 1280x650 --eval-file script/robo-task/layout-browser.js.
// The primary workbench must fit a small laptop viewport without hiding controls.
(async () => {
  'use strict';
  const $=id=>document.getElementById(id), check=(ok,message)=>{if(!ok)throw new Error(message);};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async(predicate,label)=>{const end=performance.now()+5000;while(!predicate()){if(performance.now()>end)throw new Error(label);await wait(25);}};
  await until(()=>window.RoboDemo,'The workbench did not start');
  const width=innerWidth,height=innerHeight,select=$('taskSelect'),tasks=[...select.options].map(o=>o.value);
  const within=(element,label)=>{
    const r=element.getBoundingClientRect();
    check(r.width>0&&r.height>0,label+' is visible');
    check(r.left>=-.5&&r.top>=-.5&&r.right<=width+.5&&r.bottom<=height+.5,label+' fits the viewport');
  };
  const layout=label=>{
    check(document.documentElement.scrollWidth<=width+1,label+' has no horizontal page scroll');
    check(document.documentElement.scrollHeight<=height+1,label+' has no vertical page scroll');
    for(const id of ['taskSelect','restart','pause','outside','eyes','resetView','fullscreen','interaction','status','leftHand','rightHand','opening','lower','lift','taskTitle','taskHint','goals','clock','planButton','helpButton','soundButton','devicesButton','leftForce','rightForce','cameraSummary'])within($(id),label+' #'+id);
    const scene=$('scene').getBoundingClientRect();check(scene.height>=250&&scene.width>=400,label+' leaves a useful physics scene');
    for(const selector of ['.workbench','.sidebar']){const el=document.querySelector(selector);check(el.scrollHeight<=el.clientHeight+1,label+' '+selector+' has no clipped overflow');}
  };
  check(width>=900,'Run the laptop regression at a width of at least 900 pixels');
  $('interaction').focus();window.dispatchEvent(new Event('focus'));
  for(const id of tasks){select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));await wait(80);layout(id);}
  for(const [id,controls]of [['helpDialog',['closeHelp','taskBrief','plan']],['devicesDialog',['closeDevices','leftConnect','rightConnect','cameraConnect','leftObject','rightObject','haptics','strength','sensitivity']]]){
    const dialog=$(id);dialog.showModal();await wait(30);within(dialog,id);
    check(dialog.scrollHeight<=dialog.clientHeight+1,id+' fits without an internal scrollbar');
    for(const control of controls)within($(control),id+' #'+control);
    dialog.close();
  }
  select.value=tasks[0];select.dispatchEvent(new Event('change',{bubbles:true}));
  return {viewport:[width,height],tasks,pageScroll:false,dialogsScroll:false};
})();
