import {bar,btn,esc,hint,link,listOptions,tag} from './ui.js';
import {areaName} from './areas.js';
import {stateOf,workBucket,workStatus} from './station-data.js';
export {stateOf};

const defaults={walls:true,fixtures:true,markings:true,route:true,animation:true,density:'auto',quality:'auto'};
const displayChoices={
  density:[['auto','自动'],['pin','编号'],['detailed','详细'],['off','隐藏']],
  quality:[['auto','自动'],['high','高画质'],['performance','流畅']]
};
const controls={walls:'墙体',fixtures:'辅助设施',markings:'地面标线',route:'批次路线',animation:'动态效果'};
export function optionsFor(p,areaId){
  const storage=['minimom.scene',p.workshop.id,p.id,areaId||'factory'].join('.');
  const current={...defaults};
  try{
    const saved=JSON.parse(localStorage.getItem(storage)||'{}');
    for(const [key,value] of Object.entries(saved)){
      if(Object.hasOwn(displayChoices,key)&&displayChoices[key].some(([k])=>k===value)||Object.hasOwn(controls,key)&&typeof value==='boolean')current[key]=value;
    }
  }catch{/* Browser storage is optional. */}
  return {current,save(next){
    if(next)current[next.dataset.layer]=next.type==='checkbox'?next.checked:next.value;
    else Object.assign(current,defaults);
    try{localStorage.setItem(storage,JSON.stringify(current));return true;}catch{return false;}
  }};
}
export function displayPanel(prefs){
  return `<div class="fx-visibility glass" role="group" aria-label="车间显示设置">
    <div class="fx-pair"><b>显示设置</b>${btn('display-settings','收起','','chevron','ui-link')}</div>
    ${Object.entries(displayChoices).map(([key,choices])=>`<label>${key==='density'?'工位标签':'渲染画质'}
      <select data-layer="${key}">${listOptions(choices,prefs[key])}</select></label>`).join('')}
    ${Object.entries(controls).map(([key,label])=>`<label>${label}<input type="checkbox" data-layer="${key}" ${prefs[key]?'checked':''}></label>`).join('')}
    ${link('reset-display','恢复默认显示')}</div>`;
}
export const filterMatch=(d,station,key)=>!key||(d.tasks||[]).some(t=>t.stationId===station.id&&workBucket(t)===key);
export function stats(tasks,stations,key){
  const options=[['','工位'],['running','执行中'],['blocked','暂停'],['pendingInspection','待判定']];
  return options.map(([state,title])=>{
    const count=state?tasks?.filter(t=>workBucket(t)===state).length??'—':stations.length;
    return `<button data-do="shop-filter" data-id="${state}" ${state&&!tasks?'disabled':''}
      aria-pressed="${key===state&&Boolean(state)}" title="${state?'筛选'+title+'工序':'查看所有工位'}">
      <strong>${count}</strong><span>${title}</span></button>`;
  }).join('');
}
export function routeFor(d,batchId,items){
  if(!batchId)return null;
  const placed=new Set(items.filter(i=>i.placed!==false).map(i=>i.id||i.stationId));
  const jobs=(d.tasks||[]).filter(t=>t.batchId===batchId).sort((a,b)=>a.step-b.step);
  if(!jobs.length)return null;
  const steps=[];
  // Keep gaps in a partial route. Connecting two non-adjacent steps suggests a false path.
  for(const t of jobs){
    if(steps.length&&steps.at(-1).task.step+1!==t.step)steps.push({placed:false});
    steps.push({machine:t.stationId,placed:placed.has(t.stationId),task:t,
      tone:({completed:'done',running:'active',blocked:'alert',pendingInspection:'alert'})[workBucket(t)]||'next'});
  }
  return {steps,ids:[...new Set(steps.filter(s=>s.placed).map(s=>s.machine))]};
}
export function routePanel({d,s,prefs=studioView},info){
  const t=info.task;
  if(!t)return '';
  const layout=d.layouts?.find(x=>x.areaId===info.station.areaId);
  const visible=routeFor(d,t.batchId,layout?.stations||[]);
  if(!visible)return '';
  const enabled=s.routeBatch===t.batchId;
  const crossings=(d.transfers||[]).filter(x=>x.batchId===t.batchId);
  const placed=visible.steps.filter(step=>step.task);
  const partial=placed.length<t.stepCount||crossings.some(x=>!x.targetTaskId||!x.sourceTaskId);
  const rows=placed.map(({task,placed})=>{
    const remote=task.areaId&&task.areaId!==info.station.areaId;
    const label=task.step+' · '+task.name+' / '+(remote?areaName(d,task.areaId)+' · ':'')+task.stationCode;
    const current=task.id===t.id;
    return `<div class="fx-pair" data-current="${current}">${current?`<b>${esc(label)}</b>`:
      btn('route-step',label,task.stationId,'','ui-link',task.id)}${tag(remote||placed?workStatus(task):'待摆放',remote||placed?'neutral':'warn')}</div>`;
  }).join('');
  return `<details class="fx-batch-route" ${enabled?'open':''}><summary>批次工艺路线 · ${placed.length} 道</summary>`+
    rows+(partial?hint('仅显示已授权工序，路线在同一车间内连线。'):'')+
    crossings.map(move=>link('open-transfer',move.sourceArea+' → '+move.targetArea,move.id)).join('')+
    (!s.plan&&visible.ids.length>1&&prefs.route?bar(link('route-toggle',enabled?'收起路线':'在车间显示路线',t.batchId)):'')+
    (!prefs.route?hint('可在显示设置中启用批次路线。'):'')+'</details>';
}
export function applyDisplay(scene,current){
  scene.setWalls(current.walls);
  for(const key of ['fixtures','markings','route'])scene.setLayer(key,current[key]);
  scene.setQuality(current.quality);
  scene.setDensity(current.density);
  scene.setAnimation(current.animation);
}
export const studioView={...defaults,quality:'auto'};
