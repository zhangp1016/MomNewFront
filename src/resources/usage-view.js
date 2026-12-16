import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../surfaces.js';
import {actions,act,empty,form,input,option,tag,table} from '../engineering/ui.js';
import {hidden} from './forms.js';
import {byId} from '../engineering/documents.js';
import {availability,groups,usesOf} from './library.js';
import {consumedFor,kindsFor,liveRequirements,usableAssets,quantityFor} from './usage.js';

export function requirementForm(state,plan,op){
  const sections=kindsFor(op).map(type=>{
    const group=groups[type];
    const items=state.resources.filter(s=>s.type===type).map(spec=>{
      const old=op.requirements.find(r=>r.resourceId===spec.id);
      return `<div class="rs-choice"><label class="eng-inline"><input type="checkbox" name="need" value="${spec.id}"
        ${spec.disabled?'disabled':old?'checked':''}>${esc(spec.code+' · '+spec.name)} ${spec.disabled?tag('已停用','muted'):''}</label>
        <small>${esc(Object.values(spec.properties).join(' · '))}</small>
        ${spec.mode==='serial'?'':`<div class="rs-amount">
          <input name="qty-${spec.id}" aria-label="${esc(spec.name)}用量" type="number" step="any" min="0" value="${old?.quantity??1}">
          ${esc(spec.unit)}<select name="per-${spec.id}" aria-label="用量口径">${option('each','每件',old?.perPiece!==false?'each':'batch')}${option('batch','每批',old?.perPiece===false?'batch':'each')}</select></div>`}
        </div>`;
    });
    return `<fieldset class="rs-needs"><legend>${icon(group.icon)} ${group.name}</legend>${items.join('')||empty('请在资源库中建立规格。')}</fieldset>`;
  });
  return form('requirements',plan.id,hidden('operationId',op.operationId)+
    `<div class="eng-hint"><b>${esc(op.name)} · ${esc(op.machine)}</b> 勾选必需规格。下达不占用，实际领用在开工时确认。</div>`+sections.join(''),'确认资源要求');
}
export function requestedSpecs(state,fields,form){
  return new FormData(form).getAll('need').map(resourceId=>({resourceId,quantity:fields['qty-'+resourceId],perPiece:fields['per-'+resourceId]==='each'}));
}
export function routeResources(state,plan,op,canEdit){
  const rows=op.requirements.map(r=>[groups[r.type].name,esc(r.code+' · '+r.name),
    esc(r.quantity+' '+r.unit+(r.mode==='serial'?'':r.perPiece?' / 件':' / 批')),
    tag(byId(state.resources,r.resourceId)?.disabled?'已停用':r.type==='gauge'?'检验登记':'开工确认',byId(state.resources,r.resourceId)?.disabled?'danger':'info')]);
  return `<section class="rs-route"><div class="eng-inline"><b>资源与装夹</b>
    ${canEdit?act('eng-requirements',plan.id,'配置资源要求','ui-link','sliders',`data-operation="${op.operationId}"`):''}</div>
    ${rows.length?table(['分类','必需规格','用量','确认时机'],rows):'<small>未配置资源要求，沿用原开工流程。</small>'}</section>`;
}
export function planningStatus(rows,uses=[]){
  if(!rows?.length&&!uses.length)return '';
  const pending=rows.filter(r=>r.reason);
  return `<details class="eng-detail rs-ready" ${pending.length?'open':''}>
    <summary>资源准备与使用　${pending.length?tag(pending.length+' 项待处理','warn'):tag(uses.length?'已登记 '+uses.length+' 项':'下达不占用','info')}</summary>
    ${rows.map(r=>`<div class="rs-ready-row"><b>${esc(r.opName+' · '+r.code)}</b>
        <span>${esc(r.need+' '+r.unit)}</span>${r.holder&&r.reason?act('operator-order',r.holder,r.label):tag(r.label,r.reason?'warn':'muted')}</div>`).join('')}
    ${useList(uses)}</details>`;
}
function useList(uses){
  return uses.map(u=>`<div class="rs-ready-row"><b>${esc(u.code)}</b>
    <span>${esc(u.operator)} · ${esc(u.reason)} · ${esc(new Date(u.at).toLocaleString('zh-CN'))}</span>
    ${tag(u.consumed?u.quantity+' '+u.unit:u.endedAt?'已归还':'使用中',u.endedAt?'muted':'ok')}</div>`).join('')+
    (uses.filter(u=>u.type==='material').length>1?'<small>同批混用多批材料，追溯范围为整个生产批次。</small>':'');
}
export function lockedSetups(batch,operationId){
  if(!batch?.basis?.access?.read||!batch.lock)return '';
  const rows=(batch.lock.setups||[]).filter(s=>!operationId||s.operationId===operationId);
  return rows.map((s,i)=>{
    const attrs=`data-operation="${s.operationId}" data-setup="${s.setupId}" data-package="${batch.packageId}"`;
    return `<div class="eng-inline"><b>${rows.length>1?'装夹 '+(i+1):'装夹清单'}</b>
      ${act('eng-packet',batch.lock.planId,'CAM 编程','ui-link','',attrs+' data-purpose="cam"')}
      ${s.programId?act('eng-packet',batch.lock.planId,'仿真输入','ui-link','',attrs+' data-purpose="nc-simulation"'):''}</div>`;
  }).join('');
}
export function usagePanel(task,canWrite){
  const rows=task.op.requirements??[];
  if(!rows.length)return '';
  const uses=(task.batch.uses||[]).filter(u=>u.taskId===task.op.taskId);
  return `<section class="site-panel rs-task"><div class="eng-inline">${icon('layers')}<b>资源与装夹</b>
    ${canWrite&&task.group==='active'&&rows.some(r=>['fixture','tool'].includes(r.type)&&r.mode==='serial')?
      act('eng-exchange',task.op.taskId,'更换实物','ui-link','wrench'):''}</div>
    <p>${rows.map(r=>esc(r.code+' · '+r.name)).join('　')}</p>
    ${useList(uses)}${lockedSetups(task.batch,task.op.operationId)}
    ${task.group==='ready'?planningStatus(task.batch.readiness?.filter(r=>r.taskId===task.op.taskId)):''}
    ${rows.some(r=>r.type==='gauge')?'<small>在质量与异常中补录实测数据，按测量日期核对量具证书。</small>':''}</section>`;
}
export function useForm(ctx,task,actor,replace){
  const {op,batch}=task;
  const uses=usesOf(ctx.current);
  const sections=liveRequirements(op).map(r=>{
    const need=quantityFor(r,batch.quantity)-consumedFor(batch,op,r);
    if(need<=0)return '';
    const items=usableAssets(ctx.state,op,r);
    const current=uses.find(u=>u.taskId===op.taskId&&u.resourceId===r.resourceId&&!u.endedAt&&!u.consumed);
    let options='';
    if(r.mode==='serial'){
      let preferred=current?.assetId;
      const choices=items.map(a=>{
        const available=availability(ctx.state,a,uses);
        const own=a.id===current?.assetId;
        const disabled=available.tone!=='ok'&&!own;
        if(!preferred&&!disabled)preferred=a.id;
        return {a,disabled,label:[a.code,a.location,own?'使用中':available.label].join(' · ')};
      });
      options=`<label>实际实物<select required name="serial-${r.resourceId}">${option('','请选择')}
        ${choices.map(({a,label,disabled})=>option(a.id,label,preferred).replace('<option ',disabled?'<option disabled ':'<option ')).join('')}</select></label>`;
    }else{
      options=items.map(a=>{
        const available=availability(ctx.state,a,uses);
        return `<label class="rs-lot"><span>${esc(a.code)}　${tag(available.label,available.tone)}</span>
          <input type="number" name="lot-${a.id}" min="0" step="any" placeholder="领用量"
            ${available.tone==='ok'?'max="'+available.balance+'"':'disabled'}></label>`;
      }).join('');
    }
    return `<fieldset class="rs-needs"><legend>${esc(r.code+' · '+r.name+'　'+need+' '+r.unit)}</legend>
       ${options||empty('无匹配实物，请联系资源管理员。')}</fieldset>`;
  }).join('');
  return form(replace?'exchange':'acquire',op.taskId,hidden('actor',actor)+hidden('done',op.done)+hidden('state',op.state)+
    `<div class="eng-hint"><b>${esc(task.order.id)} · 批次 ${batch.number} · ${esc(op.name)}</b>
      ${esc(actor)} · ${esc(op.machine)}　${replace?'已领材料不重复扣减，保留前后实物记录。':'核对实际编号。材料可分多个批次领用，合计须符合本批用量。'}</div>`+
    sections+(replace?input('reason','替换原因','','required'):''),replace?'确认更换':'确认领用并开工');
}
export function pickedAssets(state,op,fields){
  return liveRequirements(op).flatMap(r=>usableAssets(state,op,r).flatMap(a=>{
    const key='lot-'+a.id;
    if(r.mode==='serial'?fields['serial-'+r.resourceId]!==a.id:!(fields[key]&&Number(fields[key])))return [];
    return [{resourceId:r.resourceId,assetId:a.id,quantity:r.mode==='serial'?1:Number(fields[key])}];
  }));
}
