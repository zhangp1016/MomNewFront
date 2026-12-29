import {canAt,canInArea,areaName} from './areas.js';
import {firstPending} from './first-article.js';
import {factoryTotals} from './overview.js';
import {stateOf} from './station-data.js';
import {claimable,indexFlow,pendingTransfer} from './transfers.js';
import {lookup,match} from './ui.js';

export function taskDefault(d){
  const roles=d.factory?.roles||[];
  return roles.length===1?({operator:'work',quality:'inspect'})[roles[0]]||'':'';
}

// A scene selection is not an access grant. Start with stations returned by
// the server, intersect the account's station list and the local area grants.
function readable({p,can,d},station){
  return !!station&&(!p.stationIds||p.stationIds.includes(station.id))&&
    canInArea({can,d},station.areaId,'tasks.read');
}
export function taskScope(ctx){
  const {d}=ctx;
  const stations=(d.stations||[]).filter(st=>readable(ctx,st));
  const taskStations=new Map(stations.map(st=>[st.id,st]));
  const tasks=(d.tasks||[]).filter(t=>taskStations.has(t.stationId)&&taskStations.get(t.stationId).areaId===t.areaId);
  const ids=new Set(tasks.map(t=>t.id));
  const transfers=(d.transfers||[]).filter(x=>ids.has(x.sourceTaskId)||ids.has(x.targetTaskId));
  const data=indexFlow({...d,stations,tasks,transfers});
  return {...ctx,d:data,taskStations,wip:ctx.s.filter==='wip'?factoryTotals(data).wipIds:null};
}

// Each operation has one display status. Responsibility and the right to
// claim a task are independent of its position in the production process.
export function taskStage(d,t){
  const state=stateOf(t);
  if(state==='completed'||state==='blocked')return state;
  const handoff=pendingTransfer(d,t.id);
  if(handoff)return handoff.state==='discrepancy'?'discrepancy':'transfer';
  if(state==='running'&&firstPending(t))return 'first';
  return state;
}
export function mayInspect(ctx,t,stage=taskStage(ctx.d,t)){
  return ['first','pendingInspection'].includes(stage)&&
    lookup(ctx.d.stations,t.stationId)?.active!==false&&canAt(ctx,t.stationId,'quality.decide');
}

export function taskMatches(ctx,t,wip=ctx.wip){
  const {s,d,p,taskStations}=ctx,station=taskStations?taskStations.get(t.stationId):lookup(d.stations,t.stationId);
  if(!station||(!taskStations&&!readable(ctx,station))||station.areaId!==t.areaId||
    s.taskStation&&t.stationId!==s.taskStation||s.areaFilter&&t.areaId!==s.areaFilter)return false;
  if(s.q&&!match(s.q,t.name,t.orderNo,t.product,t.stationCode,t.batchNo,t.operator,areaName(d,t.areaId)))return false;
  const stage=taskStage(d,t);
  switch(s.filter){
    case 'all':return true;
    case 'work':return stage!=='completed'&&t.operatorId===p.id;
    case 'claimable':return claimable(ctx,t);
    case 'inspect':return mayInspect(ctx,t,stage);
    case 'issues':return stage==='blocked'||stage==='discrepancy';
    case 'starting':return stage==='ready'||stage==='queued';
    case 'wip':return stage!=='completed'&&(wip??factoryTotals(d).wipIds).has(t.batchId);
    // Preserve the combined metric when coming from the plant overview.
    case 'attention':return ['blocked','first','pendingInspection'].includes(stage);
    default:return s.filter?stage===s.filter:stage!=='completed';
  }
}

export function taskFilters({d,s,can}){
  const main=[['','未完成']];
  if(can('tasks.report')||can('quality.decide'))main.push(['work','我负责'],['claimable','可领取']);
  if(can('quality.decide'))main.push(['inspect','待检验']);
  main.push(['issues','暂停/异常']);
  const more=[['running','执行中'],['starting','待开工']];
  if(d.factory?.multi||d.transfers?.length)more.push(['transfer','待交接']);
  more.push(['waiting','待流转'],['completed','已完成'],['all','全部任务']);
  if(s.filter==='attention')more.unshift(['attention','暂停与待检']);
  if(s.filter==='wip')more.unshift(['wip','在制批次']);
  return {main,more};
}
