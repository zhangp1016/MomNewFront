import {audit,byId,ensure,required,uid,conflictStatus,documentFor} from './documents.js';
import {packageStatus} from './approval.js';
import {recordEvent} from './routes.js';
import {requireGrant} from '../services/access.js';

export function latestDrawing(state,relationId){
  if(!relationId)return;
  return state.revisions.findLast(rev=>{
    const doc=byId(state.documents,rev.documentId);
    return doc?.kind==='drawing'&&doc.scope===relationId&&conflictStatus(state,rev.id)!=='未选用';
  });
}

export function pendingDrawing(state,item){
  const req=item.requirement;
  const latest=latestDrawing(state,req?.relationId);
  if(!latest)return;
  if(conflictStatus(state,latest.id)==='同版异文')return latest;
  const confirmed=item.changes?.at(-1)?.drawingId??req.drawingId;
  if(latest.id!==confirmed)return latest;
}

export function changeImpacts(orders,productId,relationId,packageId){
  return orders.flatMap(order=>(order.items??[]).filter(i=>i.productId===productId&&
    (!relationId||i.requirement?.relationId===relationId)).flatMap(item=>{
      const batches=item.batches.length?item.batches:[{number:'待安排',quantity:item.quantity,good:0,proposedPackageId:item.proposedPackageId}];
      return batches.filter(b=>!packageId||[b.packageId,b.proposedPackageId,b.proposal?.selected?.id].includes(packageId)).map(b=>{
        const shipped=(order.deliveries??[]).flatMap(d=>d.allocations??[]).filter(a=>a.batchId===b.id).reduce((n,a)=>n+a.quantity,0);
        return {orderId:order.id,customerNumber:order.customerNumber,itemId:item.id,batchId:b.id,number:b.number,
          quantity:b.quantity,good:b.good,shipped,packageId:b.packageId??b.proposedPackageId,
          drawing:b.lock?.drawing??b.requirement?.drawing??item.requirement?.drawing,
          label:!b.released?'未下达':shipped===b.quantity?'已交付':b.good===b.quantity?'待交付':
            b.hold?'待判定':b.operations?.some(o=>o.done>0||o.state==='执行中')?'在制':'已下达'};
      });
    }));
}

// Keep the original order request and every dispatched package unchanged.
// Only named, undispatched batches receive a new requirement revision.
export function confirmImpact(state,item,{drawingId,choices,evidence,note},person){
  requireGrant(person,'changes.manage');
  const previous=item.changes?.at(-1);
  const drawing=pendingDrawing(state,item)??(previous?.actions.some(row=>row.decision==='hold')?byId(state.revisions,previous.drawingId):null);
  ensure(drawing&&drawing.id===drawingId,'客户要求已变化，请重新核对本次影响。');
  const ref=documentFor(state,drawingId);
  ensure(ref&&ref.productId===item.productId&&ref.scope===item.requirement.relationId&&
    conflictStatus(state,drawingId)!=='同版异文','请先核对客户图纸及同版原件。');
  required(evidence,'客户确认单号或书面依据');
  required(note,'适用范围与处置说明');
  ensure(item.batches.length,'请先安排批次数量。');
  const actions=[];
  const id=uid('CHG');
  const batches=item.batches.map(b=>{
    const decision=choices[b.id];
    ensure(['keep','change','hold'].includes(decision),'请逐批确认适用范围。');
    ensure(!b.released||decision!=='change','已下达批次不能直接换版。');
    actions.push({batchId:b.id,number:b.number,decision,quantity:b.quantity,from:b.requirement.drawing,packageId:b.packageId});
    if(decision!=='change')return b;
    return {...b,proposedPackageId:null,requirement:{...b.requirement,drawingId,drawing:drawing.version,
      revision:(b.requirement.revision??1)+1,changeId:id}};
  });
  const change={id,drawingId,drawing:drawing.version,evidence:evidence.trim(),note:note.trim(),actions,...audit(person,'changes.manage')};
  return {...item,batches,changes:[...(item.changes??[]),change]};
}

export function changeHold(state,item,batch){
  if(pendingDrawing(state,item))return '新图适用范围待确认';
  const decision=item.changes?.at(-1)?.actions.find(r=>r.batchId===batch?.id);
  return decision?.decision==='hold'?'技术暂停 · 等待客户处置':'';
}
export function packageControl(state,id,disable,note,person,orders){
  requireGrant(person,'versions.publish');
  const pkg=byId(state.packages,id);
  ensure(pkg,'资料包不存在。');
  ensure((packageStatus(state,id)==='已禁用')!==disable,'已经处理，请刷新状态。');
  const impacts=changeImpacts(orders,pkg.productId,pkg.relationId,id);
  recordEvent(state,person,disable?'禁用':'解除禁用',{packageId:id,productId:pkg.productId,
    planId:pkg.planId,note:required(note,disable?'禁用原因及通知安排':'核实结果与恢复依据'),impacts});
  return impacts;
}
