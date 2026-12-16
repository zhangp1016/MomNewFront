import {inspectionReports,inspectionPending} from '../inspection-records.js';
import {deliveryStatus} from '../order-fulfillment.js';

export const kinds={trace:'交付追溯',review:'实测复核',hold:'报工待判定',fault:'工序异常'};
const orderOf=Object.keys(kinds);

// Do not depend on current station occupancy. A released resource can have many open cases.
export function qualityTasks(orders){
  const tasks=[];
  for(const order of orders){
    function add(kind,item,batch,op,quantity,detail,report,index){
      const key=[kind,order.id,item?.id,batch?.id,index].join(':');
      tasks.push({kind,key,order:order.id,customer:order.customer,name:item?.name??order.name,
        item:item?.id,batch:batch?.id,number:batch?.number,step:op?.name,machine:report?.machine??op?.machine,
        owner:report?.operator??op?.operator,quantity,detail,index,
        time:report?.time??op?.startedAt,at:report?.recordedAt,readOnly:!item});
    }
    if(!order.items&&order.hold){
      const op=order.operations.find(o=>o.state==='待判定');
      add('hold',null,null,op,order.hold,'预置终检记录，仅供查看',order.reports?.at(-1));
    }
    for(const line of deliveryStatus(order)){
      const item=line.item;
      for(const {batch,sources,frozen,unknown,trace} of line.batches){
        if(!batch.released)continue;
        const final=batch.operations.at(-1);
        if(sources.length){
          const report=batch.reports[sources[0].index];
          add(trace?'trace':'review',item,batch,final,frozen,
            trace?'已有关联交付，需核实影响范围':unknown?'范围未明，整批暂缓放行':'按单件编号冻结',report);
        }
        if(batch.hold){
          for(const {report,index,pending} of inspectionReports(batch)){
            if(pending>0)add('hold',item,batch,final,pending,'终检记录 '+(index+1),report,index);
          }
          const previous=inspectionPending(batch,-1);
          if(previous)add('hold',item,batch,final,previous,'历史待判定',null,-1);
        }
      }
    }
    order.operations.forEach((op,index)=>{
      if(op.state!=='异常')return;
      const item=order.items?.find(i=>i.id===op.itemId);
      add('fault',item,item?.batches.find(b=>b.id===op.batchId),op,null,op.note||'工序异常待核对',null,index);
    });
  }
  return tasks.sort((a,b)=>orderOf.indexOf(a.kind)-orderOf.indexOf(b.kind)||
    (a.at??Infinity)-(b.at??Infinity)||a.order.localeCompare(b.order));
}
