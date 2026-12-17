import {audit,byId,ensure,required,uid} from '../engineering/documents.js';
import {assetsOf,availability,calibrationAt,configOf,onHand,usesOf} from './library.js';

export const kindsFor=op=>op.kind==='qc'?['gauge']:['machine','fixture','tool','material'];
export const liveRequirements=op=>(op?.requirements??[]).filter(r=>r.type!=='gauge');
export const quantityFor=(r,quantity)=>r.mode==='serial'?1:+(r.quantity*(r.perPiece?quantity:1)).toFixed(6);
const signature=spec=>JSON.stringify([spec.code,spec.name,spec.mode,spec.unit,spec.properties]);
export function configureResources(state,op,requested){
  const selected=new Set();
  op.requirements=requested.map(row=>{
    const spec=byId(state.resources,row.resourceId);
    ensure(spec&&!spec.disabled&&kindsFor(op).includes(spec.type),'工序与规格不适配或规格已停用。');
    ensure(!selected.has(spec.id),'同一规格请合并填写。');
    selected.add(spec.id);
    const quantity=spec.mode==='serial'?1:Number(row.quantity);
    ensure(Number.isFinite(quantity)&&quantity>0&&quantity<=1e8&&quantity>=0.000001,'每件或每批用量必须大于零。');
    return {resourceId:spec.id,type:spec.type,mode:spec.mode,unit:spec.unit,code:spec.code,name:spec.name,
      quantity,perPiece:spec.mode!=='serial'&&!!row.perPiece,signature:signature(spec)};
  });
  op.reviewRequirements=false;
  const issues=specIssues(state,op);
  ensure(!issues.length,issues[0]);
}
export function specIssues(state,op){
  const issues=[];
  if(op.reviewRequirements)issues.push('引用的资源要求待复核');
  const seen=new Set();
  for(const r of op.requirements??[]){
    const spec=byId(state.resources,r.resourceId);
    if(!spec||spec.disabled)issues.push(r.code+' 规格缺失或停用');
    else if(!kindsFor(op).includes(spec.type)||signature(spec)!==r.signature)issues.push(r.code+' 规格变化，需复核');
    else if(r.type==='machine'&&!assetsOf(state,spec.id).some(a=>a.station===op.machine))issues.push(r.code+' 与指定工位不匹配');
    else if(seen.has(spec.type)&&['machine','material','gauge'].includes(spec.type))issues.push('设备、材料和量具各指定一种规格');
    seen.add(r.type);
  }
  return issues;
}
export function usableAssets(state,op,r){
  return assetsOf(state,r.resourceId).filter(a=>r.type!=='machine'||a.station===op.machine);
}
export function consumedFor(batch,op,r){
  return (batch.uses||[]).filter(u=>u.taskId===op.taskId&&u.resourceId===r.resourceId&&u.consumed)
    .reduce((sum,u)=>sum+u.quantity,0);
}
export function readiness(state,operations,quantity,uses,batch={}){
  return operations.flatMap(op=>{
    if(!op.requirements?.length||op.state==='已完成')return [];
    const problems=specIssues(state,op);
    return op.requirements.map(r=>{
      const assets=usableAssets(state,op,r);
      const need=quantityFor(r,quantity);
      const own=uses.filter(u=>u.taskId===op.taskId&&u.resourceId===r.resourceId&&!u.consumed&&!u.endedAt);
      const remaining=need-consumedFor(batch,op,r);
      const list=assets.map(a=>availability(state,a,uses));
      const total=list.reduce((sum,s)=>sum+(s.tone==='ok'?s.balance??1:0),0);
      const holder=list.find(s=>s.active)?.active;
      const shortage=total+1e-6<remaining;
      const reason=problems[0]||(own.length?'':!assets.length?'未登记实物或批次':
        shortage?list.some(s=>s.label==='数量待确认')?'库存待确认':holder?'占用 · '+holder.orderId:
          list.find(s=>s.tone==='warn')?.label||'可用量不足':'');
      const label=reason||own[0]?.code||(remaining<=0?'已领用':r.type==='material'?'开工时选批':r.type==='gauge'?'检验时登记':'可用');
      return {...r,taskId:op.taskId,opName:op.name,need,label,reason,holder:holder?.orderId};
    });
  });
}

function startUse(state,op,r,asset,quantity,person,actor,reason){
  const config=configOf(state,asset.id);
  return {id:uid('use'),taskId:op.taskId,operationId:op.operationId,resourceId:r.resourceId,assetId:asset.id,code:asset.code,
    type:r.type,station:asset.station,quantity,unit:r.unit,consumed:r.mode!=='serial',
    source:asset.source,certificate:asset.certificate,configId:config?.id,configVersion:config?.version,
    setupId:op.setupId||null,setupIds:op.setupIds||[],spec:r.code,...audit(person,'tasks.report'),operator:actor,reason};
}
export function acquire(state,orders,batch,op,rows,person,actor,reason=''){
  const requirements=liveRequirements(op);
  const issues=specIssues(state,op);
  ensure(!issues.length,issues[0]);
  if(!requirements.length)return batch;
  ensure(Array.isArray(rows),'开工前请确认实际使用的实物与材料批次。');
  const uses=usesOf(orders);
  const added=[];
  const seen=new Set();
  const own=batch.uses||[];
  for(const r of requirements){
    const need=+(quantityFor(r,batch.quantity)-consumedFor(batch,op,r)).toFixed(6);
    const selected=rows.filter(row=>row.resourceId===r.resourceId);
    if(!need&&!selected.length)continue;
    ensure(selected.length>0,r.code+' 请选择实物或填写批次用量。');
    let total=0;
    for(const row of selected){
      const asset=byId(usableAssets(state,op,r),row.assetId);
      ensure(asset&&!asset.disabled&&!seen.has(asset.id),r.code+' 实物不可用、重复或与工位不匹配。');
      seen.add(asset.id);
      const amount=r.mode==='serial'?1:Number(row.quantity);
      ensure(Number.isFinite(amount)&&amount>0,'用量必须大于零。');
      if(r.mode==='serial'){
        const conflict=uses.find(u=>u.assetId===asset.id&&!u.endedAt&&!u.consumed&&u.taskId!==op.taskId);
        ensure(!conflict,asset.code+' 已被 '+conflict?.orderId+' 占用，请改选同规格实物或等待归还。');
        if(own.some(u=>u.taskId===op.taskId&&u.assetId===asset.id&&!u.endedAt)){
          total+=amount;continue;
        }
      }else{
        const left=onHand(asset,uses);
        ensure(left!==null,asset.code+' 库存待确认。');
        ensure(left>=amount,asset.code+' 可用 '+left+' '+r.unit+'，本次用量不足。');
      }
      total+=amount;
      added.push(startUse(state,op,r,asset,amount,person,actor,reason||'开工领用'));
    }
    ensure(+total.toFixed(6)===need,r.code+' 本次应领 '+need+' '+r.unit+'，已选 '+total+'。');
  }
  ensure(rows.every(v=>requirements.some(r=>r.resourceId===v.resourceId)),'存在工艺未指定的资源。');
  if(reason)ensure(added.length>0,'请选择要替换的同规格实物。');
  const previous=own.map(u=>u.taskId===op.taskId&&!u.consumed&&!u.endedAt&&!seen.has(u.assetId)?
    {...u,endedAt:new Date().toISOString(),returnedBy:actor,returnReason:reason}:u);
  return {...batch,uses:[...previous,...added]};
}
export function exchange(state,orders,batch,op,rows,person,actor,note){
  ensure(op.state==='执行中'&&op.operator===actor,'仅执行人可变更正在使用的资源。');
  return acquire(state,orders,batch,op,rows,person,actor,required(note,'替换原因'));
}
export function releaseResources(batch,op,actor){
  if(!batch.uses?.length||op.state==='执行中')return batch;
  const endedAt=new Date().toISOString();
  return {...batch,uses:batch.uses.map(u=>u.taskId===op.taskId&&!u.endedAt&&!u.consumed?
    {...u,endedAt,returnedBy:actor,returnReason:op.state==='待流转'?'等待上道工序':'工序结束'}:u)};
}

export function gaugeChoices(state){
  return state.assets.flatMap(a=>{
    const spec=byId(state.resources,a.resourceId);
    return spec?.type==='gauge'?[{id:a.id,resourceId:spec.id,code:a.code,name:spec.name,disabled:spec.disabled||a.disabled}]:[];
  });
}
export function gaugeEvidence(state,op,details){
  const expected=op?.requirements?.find(r=>r.type==='gauge');
  const measurements=details.measurements.map(row=>{
    const assetId=row.gaugeId||details.gaugeId;
    if(!assetId&&!expected)return row;
    const asset=byId(state.assets,assetId);
    const spec=asset&&byId(state.resources,asset.resourceId);
    const {record,reason}=calibrationAt(state,assetId,details.date);
    const problem=!asset||spec?.type!=='gauge'?'未登记有效量具':
      expected&&expected.resourceId!==asset.resourceId?'量具规格不符':reason;
    return {...row,gauge:{assetId,code:asset?.code||'量具未登记',resourceId:asset?.resourceId,
      measuredAt:details.date,calibrationId:record?.id,certificate:record?.certificate,from:record?.from,to:record?.to,reason:problem}};
  });
  ensure(!expected||measurements.length,'此工序要求量具追溯，请至少填写一行实测数据。');
  return {...details,measurements};
}
