import {setupIds,referencesChanged} from '../resources/setups.js';
import {readiness} from '../resources/usage.js';
import {usesOf} from '../resources/library.js';
import {changeHold,pendingDrawing} from './changes.js';
import {byId,documentFor,originalFor,conflictStatus,ensure,audit} from './documents.js';
import {eligible,packageStatus} from './approval.js';
import {releaseItemBatch,planItemBatches} from '../workflow.js';
import {assignment} from '../data.js';
import {summarizeItems} from '../order-items.js';
import {identifyOrder} from '../product-identity.js';

export function customerDrawings(state,productId,customer){
  const links=state.relations.filter(r=>r.productId===productId&&r.customer===customer);
  return state.revisions.map(r=>documentFor(state,r.id)).filter(r=>r?.kind==='drawing'&&
    r.productId===productId&&links.some(l=>l.id===r.scope)&&conflictStatus(state,r.id)!=='未选用');
}
export function requestedDrawing(state,productId,customer,drawingId){
  const ref=customerDrawings(state,productId,customer).find(d=>d.id===drawingId);
  if(!drawingId)return {customer,drawingId:null,revision:1};
  ensure(ref,'请核对客户、产品和指定图版。');
  const link=byId(state.relations,ref.scope);
  return {customer,drawingId,relationId:ref.scope,drawing:ref.version,drawingNo:link.drawingNo,partNo:link.partNo,revision:1};
}
export function candidates(state,productId,requirement,machines){
  if(!requirement?.drawingId)return [];
  return state.packages.filter(p=>p.productId===productId&&p.customer===requirement.customer&&
    p.relationId===requirement.relationId&&p.drawingId===requirement.drawingId&&eligible(state,p)&&
    p.operations.every(op=>machines.some(m=>m.id===op.machine&&m.kind===op.kind))).toReversed();
}
export function proposal(state,item,batch,machines){
  const requirement=batch?.requirement??item.requirement;
  const blocker=changeHold(state,item,batch);
  if(blocker)return {requirement,choices:[],selected:null,reason:blocker};
  const choices=candidates(state,item.productId,requirement,machines);
  const expected=batch?batch.proposedPackageId:item.proposedPackageId;
  const selected=expected?byId(choices,expected):choices.length===1?choices[0]:null;
  const reason=!requirement?.drawingId?'待确认客户图版':expected&&!selected?'原建议已失效，请重新确认':
    !choices.length?'暂无匹配的已发布资料或工位':!selected?'多套方案可用，请指定':'';
  return {requirement,choices,selected,reason};
}

export function proposeItem(state,item,requirement,packageId,machines){
  ensure(!item.changes?.length,'客户已指定分批要求，请逐批确认方案。');
  ensure(!item.batches?.some(b=>b.released),'已有批次下达，不能改写明细原始要求。');
  const options=candidates(state,item.productId,requirement,machines);
  const pkg=packageId?byId(options,packageId):options.length===1?options[0]:null;
  ensure(!packageId||pkg,'所选方案已变化，请重新确认。');
  return {...item,requirement,proposedPackageId:pkg?.id||null,
    processVersion:pkg?.route,processVersionId:pkg?.manifest.find(r=>r.kind==='route')?.revisionId,
    operations:[],files:[],batches:(item.batches??[]).map(b=>({...b,requirement,proposedPackageId:pkg?.id||null}))};
}

export function splitItem(item,text){
  ensure(!item.changes?.length,'已确认换版范围，不能重新拆分批次。');
  const split=planItemBatches(item,text);
  if(!item.requirement)return split;
  return {...split,batches:split.batches.map(b=>({...b,requirement:item.requirement,proposedPackageId:item.proposedPackageId}))};
}

function packageOperations(pkg){
  return pkg.operations.map(op=>{
    const program=pkg.manifest.find(d=>d.operationId===op.operationId&&d.kind==='program');
    return {...structuredClone(op),...(program?{program:{name:program.name,version:program.version,revisionId:program.revisionId}}:{})};
  });
}

export function dispatchBatch(state,item,batchId,expected,current,machines,person){
  const batch=byId(item.batches,batchId);
  ensure(batch&&!batch.released,'该批次已下达或已变化。');
  const {selected:pkg,reason,requirement}=proposal(state,item,batch,machines);
  ensure(pkg,reason+'。');
  ensure(expected===pkg.id,'候选方案已变化，请先核对本批次资料。');
  const prepared={...item,processVersionId:pkg.id,operations:packageOperations(pkg)};
  const released=byId(releaseItemBatch(prepared,batchId,current).batches,batchId);
  const locked={...released,requirement:structuredClone(requirement),packageId:pkg.id,
    lock:{...audit(person,'orders.plan'),code:pkg.code,drawing:pkg.drawing,route:pkg.route,
      planId:pkg.planId,setups:structuredClone(pkg.setups||[]),revisionIds:pkg.manifest.map(d=>d.revisionId)}};
  return {...item,batches:item.batches.map(b=>b===batch?locked:b)};
}

export function checkLocked(state,batch,productId){
  if(!batch.packageId)return batch.lock||batch.requirement&&batch.released?'缺少批次锁定依据':'';
  const p=byId(state.packages,batch.packageId);
  if(!p||p.productId!==productId||batch.requirement?.drawingId!==p.drawingId||
    batch.requirement?.customer!==p.customer||!batch.lock?.revisionIds||
    p.manifest.length!==batch.lock.revisionIds.length||p.manifest.some(row=>!batch.lock.revisionIds.includes(row.revisionId)))
    return '已锁资料包缺失或与本批不匹配';
  if(p.manifest.some(row=>{
    const ref=documentFor(state,row.revisionId);
    return !ref||ref.fileId!==row.fileId||ref.sha256!==row.sha256||ref.version!==row.version;
  }))return '受控原件不可用，请联系技术人员';
  if(batch.operations.length!==p.operations.length||batch.operations.some((op,i)=>op.operationId!==p.operations[i].operationId||
    op.machine!==p.operations[i].machine||!op.taskId||
    JSON.stringify(setupIds(op))!==JSON.stringify(setupIds(p.operations[i]))||
    JSON.stringify(op.requirements)!==JSON.stringify(p.operations[i].requirements)))return '工序与锁定清单不一致';
  for(const op of p.operations)for(const id of setupIds(op)){
    const issue=referencesChanged(state,p,op,byId(state.setups,id));
    if(issue)return issue;
  }
  if(packageStatus(state,p.id)==='已禁用')return '资料紧急禁用，待技术处置';
  return '';
}

// View-only projection. Never persist file bytes or the computed proposal on
// the order. An unresolved controlled reference cannot inherit item defaults.
export function projectBatch(state,item,batch,access,machines){
  if(!batch.released)return {...batch,proposal:proposal(state,item,batch,machines)};
  const reason=checkLocked(state,batch,item.productId)||changeHold(state,item,batch);
  const pkg=byId(state.packages,batch.packageId);
  const files=!reason&&access.read&&pkg?pkg.manifest.map(r=>({...originalFor(state,r.revisionId),
    operationId:r.operationId,download:access.download})):[];
  const operations=batch.operations.map(op=>{
    const program=files.find(f=>f.operationId===op.operationId&&f.kind==='program');
    return {...op,program:program?{name:program.name,version:program.version,revisionId:program.revisionId}:undefined};
  });
  return {...batch,operations,technicalHold:reason,
    basis:{packageId:batch.packageId,code:batch.lock?.code,drawing:batch.lock?.drawing,route:batch.lock?.route,
      files,access,reason:reason||(!access.read?'无原件查看权限':'')}};
}
function queueHint(batch,orders){
  const next=batch.operations.find(op=>op.state==='待安排');
  if(!next)return batch;
  const {order,operation}=assignment(next.machine,orders);
  if(order&&operation?.state!=='已完成'&&operation.batchId!==batch.id)
    return {...batch,waitingFor:next.machine+' 工位占用 · 排在 '+order.id+' 之后'};
  return batch;
}
export function projectOrders(orders,state,catalog,access,machines){
  const queue=orders.map(o=>o.items&&!o.operations?summarizeItems(o):o);
  const uses=usesOf(orders);
  return queue.map(source=>{
    const order=identifyOrder(source,catalog);
    if(!order.items?.some(i=>i.requirement||i.batches.some(b=>b.packageId||b.lock)))return order;
    const items=order.items.map(item=>{
      if(!item.requirement&&!item.batches.some(b=>b.packageId||b.lock))return item;
      const info=proposal(state,item,null,machines);
      const batches=item.batches.map(b=>{
        const batch=queueHint(projectBatch(state,item,b,access,machines),queue);
        const operations=batch.released?batch.operations:batch.proposal?.selected?.operations||[];
        return {...batch,readiness:readiness(state,operations,batch.quantity,uses,batch)};
      });
      const choices=new Set(batches.map(b=>b.lock?.code??b.proposal?.selected?.code).filter(Boolean));
      const locked=batches.find(b=>b.lock);
      const pkg=info.selected;
      const pending=pendingDrawing(state,item);
      const held=item.changes?.at(-1)?.actions.some(a=>a.decision==='hold');
      return {...item,batches,readiness:readiness(state,pkg?.operations??[],item.quantity,uses),proposal:info,changePending:pending?.id??(held?item.changes.at(-1).drawingId:null),
        incoming:pending?.version??(held?item.changes.at(-1).drawing:null),operations:pkg?packageOperations(pkg):[],files:[],
        processVersionId:pkg?.id??locked?.packageId,
        processVersion:choices.size>1?'分批用版':locked?.lock.route??pkg?.route};
    });
    return summarizeItems({...order,items});
  });
}

export function basisFor(item,batch,operation){
  if(!batch?.packageId&&!batch?.lock&&!item?.requirement){
    return {legacy:true,route:item?.processVersion,files:item?.files,description:'历史快照'};
  }
  const basis=batch?.basis;
  if(!basis||basis.packageId!==batch.packageId)return {files:[],reason:'锁定资料不可用',description:'依据缺失'};
  const files=basis.files.filter(file=>!operation||!file.operationId||file.operationId===operation.operationId);
  return {...basis,files,description:[basis.code,basis.drawing&&basis.drawing+' 图',basis.route].filter(Boolean).join(' · ')};
}
