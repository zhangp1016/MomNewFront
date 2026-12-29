import {bar,group,hint,link,lookup,row,tag} from './ui.js';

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
    return {code:spec.code,resourceId:spec.id,name:spec.name,short,required:requested,unit:spec.unit,bulk:bulk(spec),
      occupied:!bulk(spec)&&spec.active&&matching.some(a=>a.state==='inUse'),
      issued,available,gap,label,expired};
  });
}
// The requirement on a dispatched task is already extended to the lot size.
// Count the quantity in hand plus what this station can still draw, without reserving it.
export function readinessNote(d,t){
  if(!t.requirements?.length||!d.resources||!['ready','queued','running'].includes(t.state)||t.technicalHold)return '';
  const gaps=preparation(d,t).filter(r=>r.resourceId&&(r.short||r.expired));
  const material=gaps.filter(r=>r.bulk);
  const busy=gaps.filter(r=>r.occupied&&!r.expired);
  const other=gaps.length-material.length-busy.length;
  const m=material[0];
  return [m&&(material.length===1?(m.name.includes('毛坯')?'毛坯 ':'材料 ')+(m.required-m.short)+'/'+m.required:
    material.length+' 种材料不足'),busy.length&&busy.length+' 种器具占用',other&&other+' 种器具待核对'].filter(Boolean).join(' · ');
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
    row('需用 / 已备',r.required+' / '+(r.issued||0)+' '+(r.unit||''))+
    (r.resourceId&&r.gap?row('当前可领',Math.min(r.gap,r.available)+' '+r.unit):'')+
    (r.short&&r.resourceId?row('缺口',r.short+' '+r.unit):'')+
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
