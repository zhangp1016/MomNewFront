import {liveRequirements,releaseResources,quantityFor} from './resources/usage.js';
import { releaseLine } from './quality-release.js';
import { consumeRechecks, inspectionPending } from './inspection-records.js';
import { dateIndex, localDay } from './order-timeline.js';

const stationStates=new Set(['待领','执行中','异常']);
export function occupiesStation(op){
  return stationStates.has(op?.state)||op?.state==='待判定'&&!op.batchId;
}

export function availableAt(batch,index){
  const upstream=index?batch.operations[index-1].done:batch.quantity;
  return Math.max(0,upstream-batch.operations[index].done);
}

export function updateBatchTask(batch,index,state,done,stationBusy,entry,execution){
  if(batch.technicalHold)throw new Error(batch.technicalHold);
  const op=batch.operations[index];
  if(!batch.released||!op||op.state!==state||op.done!==done){
    throw new Error('工序状态或数量已变化，请重新查看现场任务。');
  }
  const operations=batch.operations.map(value=>({...value}));
  const target=operations[index];
  const final=index===operations.length-1;
  let {good,hold=0,reports=[],rechecks=[]}=batch;
  if(entry){
    const {quantity,held,time,recordedAt}=entry;
    if(state!=='执行中') throw new Error('请先确认开工。');
    const available=availableAt(batch,index);
    if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>available){
      throw new Error('报工数量须为正整数，且不能超过当前可加工数。');
    }
    if(!Number.isSafeInteger(held)||held<0||held>quantity||(!final&&held)){
      throw new Error('待判定数量须在本次报工数量内，仅末道工序可登记。');
    }
    target.done+=quantity;
    if(final){hold+=held;good+=quantity-held;}
    const next=operations[index+1];
    if(next?.state==='待流转'&&target.done>next.done) next.state='待安排';
    if(target.done===batch.quantity) target.state=final&&hold?'待判定':'已完成';
    else if(!availableAt({...batch,operations},index)) target.state='待流转';
    const reinspection=final?consumeRechecks(rechecks,quantity):null;
    if(reinspection) rechecks=reinspection.pending;
    reports=[...reports,{id:crypto.randomUUID(),taskId:op.taskId,...(batch.packageId?{packageId:batch.packageId,operationId:op.operationId}:{}),quantity,hold:final?held:undefined,time,recordedAt,operation:op.name,
      machine:op.machine,operator:execution?.actor,inspection:final,available:final?available:undefined,reinspection:reinspection?.sources}];
  }else{
    if(state!=='待安排'&&state!=='待领') throw new Error('当前工序无法开工。');
    for(const r of liveRequirements(op)){
      const used=(batch.uses??[]).filter(u=>u.taskId===op.taskId&&u.resourceId===r.resourceId&&!u.endedAt);
      const sum=used.reduce((total,u)=>total+u.quantity,0);
      if(+sum.toFixed(6)!==quantityFor(r,batch.quantity))throw new Error(r.code+' 尚未核对领用。');
    }
    if(!availableAt(batch,index)) throw new Error('上道工序暂未流转可加工数量。');
    if(stationBusy(op.machine,index)) throw new Error(op.machine+' 已被其他任务占用。');
    target.state=execution||state==='待领'?'执行中':'待领';
    if(execution){
      target.operator=execution.actor;
      target.startedBy??=execution.actor;
      target.startedAt??=execution.time;
    }
  }
  return releaseResources({...batch,operations,good,hold,reports,rechecks},target,execution?.actor);
}

export function resolveInspection(batch,quantity,decision,{report=-1,reason='',time='',actor}={}){
  if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>inspectionPending(batch,report)){
    throw new Error('处理数量须为正整数，且不能超过当前待判定数。');
  }
  if(!['accept','recheck'].includes(decision)) throw new Error('请选择处理方式。');
  const operations=batch.operations.map(op=>({...op}));
  const final=operations.at(-1);
  const hold=batch.hold-quantity;
  let good=batch.good;
  if(decision==='accept'){
    good+=quantity;
    if(final.done===batch.quantity&&!hold) final.state='已完成';
  }else{
    final.done-=quantity;
    if(['待判定','待流转'].includes(final.state)) final.state='待安排';
  }
  const dispositions=[...(batch.dispositions??[]),{id:crypto.randomUUID(),report,reportId:batch.reports?.[report]?.id,quantity,decision,reason,time,...(actor?{actor}:{})}];
  const rechecks=decision==='recheck'?[...(batch.rechecks??[]),{report,quantity}]:batch.rechecks;
  return {...batch,operations,hold,good,dispositions,rechecks};
}

export function deliveryStatus(order){
  return (order.items??[order]).map(item=>releaseLine(order,item));
}

export function deliveryGroups(line){
  const groups=new Map();
  for(const {batch,available,technicalHold,shipped,frozen} of line.batches){
    const id=batch.requirement?.drawingId;
    if(!batch.released||!id)continue;
    const row=groups.get(id)??{id,drawing:batch.lock?.drawing,drawingNo:batch.requirement.drawingNo,
      available:0,shipped:0,frozen:0,batches:[],technical:0};
    row.available+=available;
    row.shipped+=shipped;
    row.frozen+=frozen;
    if(technicalHold)row.technical+=Math.max(0,batch.good-shipped-frozen);
    row.batches.push(batch.number);
    groups.set(id,row);
  }
  return [...groups.values()];
}

// Keep only evidence identifiers and values effective when the shipment was recorded.
function traceAtDelivery(batch){
  const gauges=new Map();
  const inspections=(batch.reports??[]).filter(r=>r.inspection);
  for(const report of inspections)for(const row of report.details?.measurements??[]){
    const g=row.gauge;
    if(g)gauges.set([g.assetId,g.certificate,g.measuredAt].join('/'),{
      code:g.code,resourceId:g.resourceId,certificate:g.certificate,measuredAt:g.measuredAt,reason:g.reason
    });
  }
  return {inspectionIds:inspections.map(r=>r.id).filter(Boolean),gauges:[...gauges.values()],
    useIds:(batch.uses??[]).map(u=>u.id)};
}
export function deliveryRecord(order,{itemId,quantity,date,reference,drawingId}){
  const line=deliveryStatus(order).find(row=>row.item.id===itemId);
  const groups=line?deliveryGroups(line):[];
  const group=drawingId?groups.find(g=>g.id===drawingId):groups.length===1?groups[0]:null;
  if((drawingId||groups.length)&&!group)throw new Error('请指定本次发货图版。');
  if(group&&line.unassigned)throw new Error('历史交付尚未分配批次，请先确认数量归属。');
  if(group&&quantity>group.available)throw new Error(group.drawing+' 图可交付 '+group.available+' 件，缺 '+(quantity-group.available)+' 件，不得跨版补足。');
  if(!line||!Number.isSafeInteger(quantity)||quantity<1||quantity>line.available){
    throw new Error('交付数量须为正整数，且不能超过该产品已放行、尚未交付的数量。');
  }
  const day=dateIndex(date);
  if(day===null||day>localDay()) throw new Error('请输入有效的实际交付日期，日期不能晚于今天。');
  let remaining=quantity;
  const allocations=[];
  for(const {batch,available,scope} of line.batches){
    if(!remaining)break;
    if(group&&batch.requirement?.drawingId!==group.id)continue;
    const count=Math.min(remaining,available);
    if(count)allocations.push({batchId:batch.id,number:batch.number,quantity:count,
      ...(group?{drawingId:group.id,drawing:group.drawing,packageId:batch.packageId,packageCode:batch.lock.code,
        changeId:batch.requirement.changeId??line.item.changes?.at(-1)?.id,
        ...traceAtDelivery(batch)}:{}),...(scope?{reviewScope:scope}:{})});
    remaining-=count;
  }
  if(group&&remaining)throw new Error('指定图版余量已变化，请重新核对。');
  const deliveries=[...(order.deliveries??[]),{id:crypto.randomUUID(),itemId,product:line.item.name,
    quantity,date,reference,allocations,...(group?{drawingId:group.id,drawing:group.drawing}:{}),recordedAt:Date.now()}];
  const complete=deliveryStatus({...order,deliveries}).every(row=>row.shipped===row.item.quantity);
  return {deliveries,deliveredOn:complete?deliveries.map(entry=>entry.date).sort().at(-1):null};
}
