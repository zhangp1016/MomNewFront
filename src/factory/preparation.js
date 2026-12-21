import {pageOf} from './list-pages.js';
import {bar,esc,group,hint,link,lookup,row,tag} from './ui.js';
import {firstPending,firstTag} from './adjustments.js';
import {taskStates} from '../services/contracts.js';
import {areaName} from './areas.js';
import {claimable,pendingTransfer,waitingFor} from './transfers.js';

export const bulk=r=>r?.type==='material'||r?.consumable;
export const localAsset=(a,t)=>(!a.stationId||a.stationId===t.stationId)&&(!a.areaId||a.areaId===t.areaId);
const sum=(rows,key)=>rows.reduce((n,a)=>n+a[key],0);
export function preparation(d,task,quantity=1,stock=null){
  return task.requirements.map(req=>{
    const spec=lookup(d.resources,req.resourceId);
    const requested=req.quantity*(req.perPiece?quantity:1);
    if(!spec)return {code:req.code,required:requested,short:requested,label:'规格不可见，请核对工位范围'};
    const held=(task.uses||[]).filter(u=>u.resourceId===spec.id&&(bulk(spec)||!u.endedAt));
    const matching=spec.assets.filter(a=>a.active&&localAsset(a,task));
    const expired=held.some(u=>matching.some(a=>a.code===u.assetCode&&a.state==='unconfirmed'));
    const issued=expired?0:sum(held,'quantity');
    const gap=Math.max(0,requested-issued);
    let available=0;
    // Spend the estimate locally first so a shared lot isn't counted for two operations.
    for(const a of [...matching].sort((a,b)=>Number(!!b.areaId)-Number(!!a.areaId))){
      const n=stock?.get(a.id)??a.available;
      if(stock&&bulk(spec))stock.set(a.id,n-Math.min(n,Math.max(0,gap-available)));
      available+=n;
    }
    const short=Math.max(0,gap-available);
    let label=!gap?'已备齐':!short?'可领用':!spec.active?'规格已停用':
      matching.some(a=>a.state==='unconfirmed')?'量具未校准或已逾期':
      matching.some(a=>a.state==='inUse')?'器具被占用':bulk(spec)?'库存不足':'无可用实物';
    if(expired)label='已领量具校准失效，请归还或换用';
    return {code:spec.code,resourceId:spec.id,name:spec.name,short,required:requested,unit:spec.unit,
      issued,available,gap,label,expired};
  });
}
export function reportLimit(d,t){
  const issued=preparation(d,t);
  const limit=t.requirements.reduce((total,req,index)=>{
    const n=issued[index].issued||0;
    if(!req.perPiece)return n<req.quantity?0:total;
    return Math.min(total,Math.floor(n/(req.quantity/t.quantity)));
  },t.quantity);
  return Math.max(0,Math.min(limit,t.firstArticle==='pending'?1:t.quantity)-t.done);
}
export function prepRows(d,t){
  return preparation(d,t).map(r=>group(r.code,r.name||'资源核对',tag(r.label,r.short||r.expired?'danger':r.gap?'info':'ok'),
    row('需用 / 已备',r.required+' / '+(r.issued||0)+' '+(r.unit||''))+(r.short?row('缺口',r.short+' '+(r.unit||'')):'')+
    (r.resourceId?bar(link('open-resource','查看规格',r.resourceId)):'')
  )).join('');
}
export function batchReadiness(d,versionId,quantity,entryId){
  const version=lookup(d.versions,versionId);
  if(!version||!Number.isInteger(quantity)||quantity<=0)return hint('请先选择工艺并填写有效数量。');
  const balances=new Map();
  const start=entryId?Math.max(0,version.operations.findIndex(s=>s.id===entryId)):0;
  const rows=version.operations.slice(start).flatMap(step=>{
    const station=lookup(d.stations,step.stationId);
    return preparation(d,{...step,areaId:station?.areaId},quantity,balances).map(r=>
      group(step.name+' · '+r.code,station?.code||'未配置',tag(r.label,r.short?'warn':'ok'),
        row('本批需要',r.required+' '+(r.unit||''))+(r.short?row('缺口',r.short+' '+(r.unit||'')):'')));
  });
  return rows.length?hint('按当前可见库存估算，不预占。实际数量以领用为准。')+rows.join(''):hint('当前工艺没有登记资源需求。');
}
export function fieldCards(ctx,visible,head=''){
  const {d,p}=ctx;
  const buckets=[['mine','我的作业'],['issue','暂停与待判'],['ready','可领取'],['next','等待与协作'],['done','已完成']];
  const key=t=>t.state==='completed'?'done':firstPending(t)||t.technicalHold||['blocked','pendingInspection'].includes(t.state)?'issue':
    t.operatorId===p.id&&t.state==='running'?'mine':claimable(ctx,t)?t.operatorId===p.id?'mine':'ready':'next';
  const groups=new Map(buckets.map(([id])=>[id,[]]));
  for(const t of visible)groups.get(key(t)).push(t);
  const page=pageOf(ctx,[...groups.values()].flat(),t=>t.id,{layout:'lanes'});
  const content='<div class="fx-field-board">'+buckets.map(([id,label])=>{
    const rows=groups.get(id);
    if(!rows.length)return '';
    return `<section data-stage="${id}"><h2>${label} ${tag(rows.length)}</h2>
      <div class="lp-track" tabindex="0" aria-label="${label}">${page.lane(id,rows,t=>{
      const lacks=t.state!=='completed'&&preparation(d,t).find(r=>r.short||r.expired);
      const wait=waitingFor(d,t);
      return `<button data-do="select" data-id="${esc(t.id)}" aria-pressed="${ctx.s.id===t.id}" class="fx-task-card">
      <span class="fx-pair"><b>${esc(t.stationCode+' · '+t.name)}</b>${firstTag(t)||tag(t.technicalHold&&t.state!=='completed'?'技术暂停':pendingTransfer(d,t.id)?'待交接':taskStates[t.state],id==='issue'?'danger':'info')}</span>
      <strong>${esc(t.product)}</strong><span>${esc(t.orderNo+' · '+t.batchNo)}</span>
      <span class="fx-pair"><span>${esc([areaName(d,t.areaId),t.operator].filter(Boolean).join(' · '))}</span><b>${t.done} / ${t.quantity} 件</b></span>
      <progress max="${t.quantity}" value="${t.done}" aria-label="工序进度"></progress>
      ${wait?'<span>'+esc(wait)+'</span>':''}
      ${id==='mine'&&t.state==='running'?'<span>当前可报 '+reportLimit(d,t)+' 件</span>':''}
      ${lacks?tag(lacks.code+' · '+lacks.label,'warn'):''}</button>`;
    })}</div></section>`;
  }).join('')+(!visible.length?hint('暂无符合条件的现场任务。'):'')+'</div>';
  return page.wrap(head,content);
}
