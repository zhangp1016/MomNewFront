import {signalOf,currentSample} from './measurements.js';
import {lookup} from './ui.js';
import {displayModel,stationPose,vacantStation} from './floor-plan.js';
import {manualStation} from './type-data.js';
import {firstLabel,firstPending} from './first-article.js';
import {taskStates} from '../services/contracts.js';

// A model describes appearance. Only an active resource asset identifies a physical machine.
export function machines(d){
  return (d.resources||[]).filter(r=>r.type==='machine').flatMap(spec=>
    spec.assets.filter(a=>a.active).map(asset=>({spec,asset})));
}

export function binding(d,stationId){
  return stationId&&machines(d).find(m=>m.asset.stationId===stationId)||{};
}

const priority={running:0,blocked:1,pendingInspection:2,ready:3,queued:4,waiting:5};
// A technical hold suspends active work without rewriting the stored execution history.
export const stateOf=t=>t?.technicalHold&&t.state!=='completed'?'blocked':t?.state;
// The workspace returns task records in descending revision order.
export const pauseReason=t=>t?.technicalHold&&t?.state!=='completed'?'批次处于技术暂停，需确认换版影响。':t?.state==='blocked'?t.records?.find(r=>r.kind==='block')?.note:'';
// Station occupation still uses the stored state. Display totals use one exclusive bucket.
export const workBucket=t=>stateOf(t)==='running'&&firstPending(t)?'pendingInspection':stateOf(t);
export const workStatus=t=>t?.technicalHold&&t?.state!=='completed'?'技术暂停':t?.state==='blocked'?'已暂停':
  t?.state==='running'&&firstLabel(t)||taskStates[t?.state];
export function stationWork(d,id){
  return (d.tasks||[]).filter(t=>t.stationId===id&&t.state!=='completed')
    .sort((a,b)=>(priority[a.state]??9)-(priority[b.state]??9));
}

// Workspaces expose the hold count on authorized order lines, not the header.
function relatedOrder(d,id){
  const order=lookup(d.orders,id);
  if(!order||order.hold!=null||!order.items?.length||!order.items.every(row=>Number.isInteger(row.hold)))return order;
  return {...order,hold:order.items.reduce((sum,row)=>sum+row.hold,0)};
}

const lastActivity=task=>task.records?.[0]?.at||'';

// The whole order can legitimately be absent from a workshop projection.
// Never join by display number, nor derive customer or order totals from task data.
export function stationInfo({d,can},station,taskId){
  const work=can('tasks.read')?stationWork(d,station.id):[];
  const past=can('tasks.read')?(d.tasks||[]).filter(t=>t.stationId===station.id&&t.state==='completed')
    .sort((a,b)=>lastActivity(b).localeCompare(lastActivity(a))):[];
  // Without work in progress the last completed operation is labelled as history.
  const requested=taskId&&(lookup(work,taskId)||lookup(past,taskId));
  const missing=!!taskId&&!requested;
  const task=requested||work[0]||past[0];
  const occupied=work.find(t=>['running','blocked'].includes(t.state)&&t!==task);
  const transfer=task&&d.transfers?.find(x=>x.targetTaskId===task.id&&x.state!=='received');
  const allowed=!!task&&can('orders.detail');
  const order=allowed&&relatedOrder(d,task.orderId);
  const pose=stationPose(d,station);
  const vacant=vacantStation(d,station,pose);
  const model=pose&&!vacant&&station.type!=='manual'?displayModel(d,pose):undefined;
  const {asset,spec}=!vacant&&can('resources.read')?binding(d,station.id):{};
  const manual=manualStation(station);
  const stage=transfer&&!task.technicalHold?({pending:'待转出',transit:'待接收',discrepancy:'数量差异'})[transfer.state]:
    workStatus(task);
  const issues=work.filter(t=>['blocked','pendingInspection'].includes(workBucket(t)));
  const observations=vacant||manual?undefined:signalOf(d,station.id);
  const channel=vacant||manual?undefined:d.channels?.find(c=>c.stationId===station.id);
  return {station,manual,vacant,asset,spec,pose,model,work,past,task,order,stage,transfer,issues,missing,occupied,
    observations,channel,statistics:d.statistics,sample:vacant||manual?undefined:currentSample(d,station)};
}
