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
    reports=[...reports,{id:crypto.randomUUID(),taskId:op.taskId,quantity,hold:final?held:undefined,time,recordedAt,operation:op.name,
      machine:op.machine,operator:execution?.actor,inspection:final,available:final?available:undefined,reinspection:reinspection?.sources}];
  }else{
    if(state!=='待安排'&&state!=='待领') throw new Error('当前工序无法开工。');
    if(!availableAt(batch,index)) throw new Error('上道工序暂未流转可加工数量。');
    if(stationBusy(op.machine,index)) throw new Error(op.machine+' 已被其他任务占用。');
    target.state=execution||state==='待领'?'执行中':'待领';
    if(execution){
      target.operator=execution.actor;
      target.startedBy??=execution.actor;
      target.startedAt??=execution.time;
    }
  }
  return {...batch,operations,good,hold,reports,rechecks};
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

export function deliveryRecord(order,{itemId,quantity,date,reference}){
  const line=deliveryStatus(order).find(row=>row.item.id===itemId);
  if(!line||!Number.isSafeInteger(quantity)||quantity<1||quantity>line.available){
    throw new Error('交付数量须为正整数，且不能超过该产品已放行、尚未交付的数量。');
  }
  const day=dateIndex(date);
  if(day===null||day>localDay()) throw new Error('请输入有效的实际交付日期，日期不能晚于今天。');
  let remaining=quantity;
  const allocations=[];
  for(const {batch,available,scope} of line.batches){
    if(!remaining)break;
    const count=Math.min(remaining,available);
    if(count)allocations.push({batchId:batch.id,number:batch.number,quantity:count,...(scope?{reviewScope:scope}:{})});
    remaining-=count;
  }
  const deliveries=[...(order.deliveries??[]),{id:crypto.randomUUID(),itemId,product:line.item.name,
    quantity,date,reference,allocations,recordedAt:Date.now()}];
  const complete=deliveryStatus({...order,deliveries}).every(row=>row.shipped===row.item.quantity);
  return {deliveries,deliveredOn:complete?deliveries.map(entry=>entry.date).sort().at(-1):null};
}
