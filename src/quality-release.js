// Inspection details supplement the physical count. Never rewrite a report or a shipment
// when a later measurement calls the original result into question.
function evidence(details){
  const rows=(details?.measurements??[]).filter(row=>row.result==='不合格'||row.result==='待判定'||row.gauge?.reason);
  if(!rows.length)return [];
  return [{revision:details.revision??0,inspector:details.inspector,date:details.date,rows}];
}

export function openFindings(report){
  // Old saved records only have details. A correction cannot silently clear an open case.
  return report.openFindings??evidence(report.details);
}

export function retainFindings(report,details){
  const pending=openFindings(report);
  const [added]=evidence(details);
  if(!added)return pending;
  // Editing the document number or other fields must not reopen reviewed measurements.
  // Keep earlier evidence while adding only changed or newly reported failures.
  const key=row=>JSON.stringify([row.serial?.trim(),row.item,row.requirement,row.actual,row.result,row.gauge?.reason,row.gauge?.calibrationId,row.gauge?.assetId]);
  const previous=evidence(report.details).flatMap(entry=>entry.rows);
  const known=new Set([...previous,...pending.flatMap(entry=>entry.rows)].map(key));
  const rows=added.rows.filter(row=>!known.has(key(row)));
  return rows.length?[...pending,{...added,rows}]:pending;
}

export function batchRelease(batch){
  const sources=(batch.reports??[]).flatMap((report,index)=>{
    const entries=openFindings(report);
    return entries.length?[{index,reportId:report.id,revision:report.details?.revision??0,entries}]:[];
  });
  const serials=new Set();
  let unknown=false;
  for(const {entries} of sources)for(const entry of entries)for(const row of entry.rows){
    const serial=row.serial?.trim();
    if(serial)serials.add(serial);else unknown=true;
  }
  const frozen=unknown?batch.good:Math.min(batch.good,serials.size);
  return {sources,serials:[...serials],unknown,frozen,released:batch.good-frozen,
    scope:sources.map(s=>s.index+'.'+s.entries.at(-1).revision).join('-'),
    revision:sources.map(s=>s.index+'.'+s.revision).join('-')};
}

// New shipments carry batch allocations. Old item-only records remain unassigned;
// never invent their provenance, or count them a second time.
export function releaseLine(order,item){
  const entries=(order.deliveries??[]).filter(row=>row.itemId===item.id);
  const shipped=order.deliveredOn&&!order.deliveries?.length?item.quantity:
    entries.reduce((n,row)=>n+row.quantity,0);
  const allocated=new Map();
  for(const entry of entries)for(const {batchId,quantity} of entry.allocations??[]){
    allocated.set(batchId,(allocated.get(batchId)??0)+quantity);
  }
  const batches=(item.batches??[]).map(batch=>({
    batch,...batchRelease(batch),shipped:allocated.get(batch.id)??0
  }));
  const unassigned=Math.max(0,shipped-batches.reduce((n,b)=>n+b.shipped,0));
  let frozen=0,available=0,technical=0;
  for(const b of batches){
    frozen+=b.frozen;
    // Shipping the unaffected pieces after a freeze does not make the original
    // finding retroactive. Only earlier or unallocated shipments need tracing.
    b.trace=!!b.sources.length&&(unassigned>0||entries.some(d=>d.allocations?.some(a=>
      a.batchId===b.batch.id&&a.reviewScope!==b.scope)));
    const balance=Math.max(0,b.released-b.shipped);
    b.technicalHold=b.batch.technicalHold||((b.batch.lock||b.batch.packageId)&&!b.batch.basis?'待核对锁定资料':'');
    if(b.technicalHold)technical+=balance;
    b.available=b.technicalHold?0:balance;
    available+=b.available;
  }
  const good=batches.length?batches.reduce((n,b)=>n+b.batch.good,0):item.good;
  if(!batches.length)available=good;
  return {item,shipped,unassigned,batches,frozen,technical,good,released:good-frozen,
    available:Math.max(0,available-unassigned)};
}

export function qualitySummary(order){
  let frozen=0,reviews=0,trace=0;
  for(const item of order.items??[]){
    const line=releaseLine(order,item);
    frozen+=line.frozen;
    reviews+=line.batches.filter(b=>b.sources.length).length;
    trace+=line.batches.filter(b=>b.trace).length;
  }
  return {frozen,reviews,trace,pending:(order.hold??0)+frozen};
}

export function reviewQuality(order,itemId,batchId,command){
  const item=order.items?.find(i=>i.id===itemId);
  const line=item&&releaseLine(order,item);
  const state=line?.batches.find(b=>b.batch.id===batchId);
  if(!state?.sources.length||state.revision!==command.revision)throw new Error('复核内容已变化，请重新读取。');
  const {batch,sources,trace,frozen,shipped}=state;
  const {decision,time}=command;
  const actor=command.actor?.trim(),reason=command.reason?.trim(),followUp=command.followUp?.trim();
  if(!actor||!reason||!['release','recheck'].includes(decision))throw new Error('请选择处理方式并填写复核人和处理依据。');
  if(trace&&!followUp)throw new Error('已有相关交付，请先记录追溯结果。');
  const quantity=decision==='recheck'?command.quantity:0;
  if(decision==='recheck'&&(!Number.isSafeInteger(quantity)||quantity<1||quantity>frozen||
    quantity>batch.good-shipped||quantity>line.good-line.shipped)){
    throw new Error('返工复检数量不能超过冻结且未交付的件数。');
  }
  const id=crypto.randomUUID();
  const review={id,actor,reason,decision,time,quantity,followUp,frozen,shipped,
    unassigned:line.unassigned,sources,recordedAt:Date.now()};
  const reports=batch.reports.map((report,index)=>sources.some(s=>s.index===index)?
    {...report,openFindings:[],lastReviewId:id}:report);
  const next={...batch,reports,qualityReviews:[...(batch.qualityReviews??[]),review]};
  if(quantity){
    const final=batch.operations.at(-1);
    if(!final||final.done<quantity)throw new Error('末道工序数量不足，请核对报工记录。');
    next.operations=[...batch.operations.slice(0,-1),{...final,done:final.done-quantity,
      state:['待判定','已完成','待流转'].includes(final.state)?'待安排':final.state}];
    next.good-=quantity;
    next.rechecks=[...(batch.rechecks??[]),{report:sources.length===1?sources[0].index:-1,reviewId:id,quantity}];
  }
  return next;
}
