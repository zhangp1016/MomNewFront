import {lockedSetups} from '../resources/usage-view.js';
import {planningStatus} from '../resources/usage-view.js';
import {changeNotice} from './change-view.js';
import {escapeHtml as esc} from '../components/html.js';
import {readProduct} from '../product-identity.js';
import {act,actions,form,option,tag,dateTime} from './ui.js';
import {byId,documentTypes,conflictStatus} from './documents.js';
import {basisFor,customerDrawings,candidates,requestedDrawing,proposeItem,proposal} from './batches.js';

const drawLabel=(state,d)=>[d.number,d.version,d.originalVersion?'':'客户未标版',byId(state.relations,d.scope)?.partNo,
  conflictStatus(state,d.id)].filter(Boolean).join(' · ');
const packageText=p=>[p.code,p.title,p.route,p.operations.map(o=>o.machine).join(' → ')].join(' · ');
const drawOptions=(state,drawings,target)=>option('','待确认图版')+drawings.toReversed().map(d=>option(d.id,drawLabel(state,d),target)).join('');

// The controlled order editor requests a drawing. It does not expose a list
// of unrelated legacy versions once a managed customer requirement exists.
export function syncRequirements(editor,{state,catalog,machines},existing){
  const customer=editor.elements.customer.value.trim();
  for(const row of editor.querySelectorAll('.order-item-fields')){
    const legacy=row.querySelector('[name=itemVersion]');
    const control=row.querySelector('.eng-order-requirement');
    const selected=row.querySelector('[name=drawingId]')?.value;
    const selectedPackage=row.querySelector('[name=proposalId]')?.value;
    const saved=existing?.items?.find(item=>item.id===row.dataset.itemId);
    control?.remove();
    legacy.disabled=false;
    legacy.closest('label').hidden=false;
    let product;
    try{product=readProduct(row.querySelector('[name=product]').value,catalog);}catch{continue;}
    const {productId}=product;
    if(!state.relations.some(link=>link.productId===productId)&&!saved?.requirement)continue;
    if(saved?.processVersionId&&!saved.requirement&&productId===saved.productId)continue;
    legacy.disabled=true;
    legacy.closest('label').hidden=true;
    const drawings=customerDrawings(state,productId,customer);
    const id=selected??saved?.requirement?.drawingId??row.dataset.reorderDrawing;
    const drawing=byId(drawings,id)??(!id&&drawings.length===1?drawings[0]:null);
    const req=requestedDrawing(state,productId,customer,drawing?.id);
    const pkgs=candidates(state,productId,req,machines);
    const selectedId=selectedPackage??saved?.proposedPackageId;
    const pick=byId(pkgs,selectedId)??(pkgs.length===1?pkgs[0]:null);
    const plans=pkgs.length>1?`<label>指定工艺方案<select name="proposalId">${option('','待确认方案') }${pkgs.map(p=>option(p.id,packageText(p),pick?.id)).join('')}</select></label>`:
      `<input type="hidden" name="proposalId" value="${esc(pick?.id)}"><small>${pick?'建议 '+esc(packageText(pick)):
        !drawings.length?'该客户尚无可用来图，可先登记':'可先登记，待技术资料发布后下达'}</small>`;
    row.insertAdjacentHTML('beforeend',`<div class="eng-order-requirement">
      <label>客户图号与版次<select name="drawingId">${drawOptions(state,drawings,drawing?.id)}</select></label>${plans}</div>`);
  }
}
export function controlledFields(state,item,row,customer,machines,old){
  const select=row.querySelector('[name=drawingId]');
  if(!select)return;
  const req=requestedDrawing(state,item.productId,customer,select.value);
  const previous=old?.quantity===item.quantity&&old.requirement?.drawingId===req.drawingId?old.batches:[];
  return proposeItem(state,{...item,batches:previous},req,row.querySelector('[name=proposalId]').value,machines);
}

export function choiceForm(state,order,item,batch,machines,drawingId){
  const drawings=customerDrawings(state,item.productId,order.customer);
  const req=batch?.requirement??item.requirement;
  const id=drawingId??req?.drawingId??(drawings.length===1?drawings[0].id:'');
  const options=candidates(state,item.productId,requestedDrawing(state,item.productId,order.customer,id),machines);
  const selected=batch?.proposedPackageId??item.proposedPackageId;
  const previous=byId(state.packages,selected);
  return form('choose-package',order.id,`<input type="hidden" name="itemId" value="${esc(item.id)}">
    <input type="hidden" name="batchId" value="${esc(batch?.id)}">
    <b>${esc(item.name)} · ${esc(order.customer)} ${batch?' · 批次 '+batch.number:''}</b>
    ${previous?`<div class="eng-hint">原建议　${esc(packageText(previous))}</div>`:''}
    <label>客户要求<select name="drawingId" required ${batch||req?.drawingId?'disabled':''}>${drawOptions(state,drawings,id)}</select></label>
    <label>适用方案<select name="packageId" required>${options.length===1?'':option('','请选择')}
      ${options.map(p=>option(p.id,packageText(p),options.length===1?options[0].id:selected)).join('')}</select></label>
    <div class="eng-hint">${options.length?options.map(p=>`<div><b>${esc(p.code)} · ${esc(p.title)}</b>　${esc(p.scope)}</div>`).join(''):'请先补齐来图、技术审批或工位配置。'}</div>
    <small>保存建议后，下达时再次校验并固定批次用版。</small>`,'确认建议');
}

function basisFiles(item,batch){
  const {files,reason,access}=basisFor(item,batch);
  if(reason)return tag(reason,'danger')+lockedSetups(batch);
  return `<details class="eng-detail"><summary>本批资料 · ${files.length} 项</summary>
    ${files.map(f=>`<div class="eng-hint"><div><b>${esc(documentTypes[f.kind])} · ${esc(f.version)}</b><small>${esc(f.name)}</small></div>
      ${actions(act('eng-preview',f.revisionId,'预览'),access.download?act('eng-download',f.revisionId,'下载'):'')}</div>`).join('')}
    ${lockedSetups(batch)}
    <small>下达记录　${esc(batch.lock?.actor)} · ${dateTime(batch.lock?.at)}</small></details>`;
}
export function basisLabel(item,batch){
  if(batch.released)return basisFor(item,batch).description;
  const p=batch.proposal?.selected;
  return p?[p.code,p.drawing+' 图',p.route].join(' · '):batch.proposal?.reason||'待确认';
}
export function managedLine(order,item,view,editor){
  const draft=order.lifecycle==='草稿';
  const planned=item.batches;
  const sent=planned.some(b=>b.released);
  const pkg=item.proposal?.selected;
  const req=item.requirement;
  const attrs=`data-order="${esc(order.id)}" data-item-ref="${esc(item.id)}"`;
  const select=batch=>act('eng-choose',batch?.id,'确认方案','ui-secondary','',attrs);
  const dispatch=(p,batch)=>act(batch?'release-batch':'release-whole',batch?.id??item.id,batch?'下达批次':'整批下达',
    'ui-primary','',`data-expected="${esc(p.id)}"`);
  const label=[req?.drawingNo,req?.drawing].filter(Boolean).join(' · ')||'待指定';
  const planning=view!=='technical'&&!draft;
  return `<section class="order-item-panel eng-managed" data-item="${esc(item.id)}">
    <header><strong>${esc(item.name)}</strong>${tag(item.processVersion??'待准备')}</header>
    <small>原始要求　${esc(label)}　·　${item.quantity} 件</small>
    ${changeNotice(order,item)}
    ${!sent&&!item.changePending?`<div class="eng-hint"><div><b>${pkg?'建议 '+esc(packageText(pkg)):esc(item.proposal?.reason)}</b>
      <small>${esc(pkg?.scope||'补齐技术资料后再下达')}</small></div>${!draft?select():''}
      ${!pkg?act('order-product',item.productId,'查看产品档案'):''}</div>`:''}
    ${!planned.length?planningStatus(item.readiness):''}
    ${planning&&!sent&&!item.changes?.length?editor:''}
    ${planning&&!planned.length&&pkg?actions(dispatch(pkg)):''}
    <div class="eng-batches">${planned.map(batch=>{
      const p=batch.proposal?.selected;
      const active=batch.operations.find(o=>o.state!=='已完成');
      return `<article class="eng-batch">
        <div><b>批次 ${batch.number} · ${batch.quantity} 件</b>
          ${tag(batch.released?'已锁定':p?'建议方案':'待确认',batch.released?'ok':p?'info':'warn')}
          <strong>${esc(basisLabel(item,batch))}</strong></div>
        ${batch.released?`<small>合格 ${batch.good} / ${batch.quantity} 件 · ${esc(active?active.name+' · '+active.state:'工序完成')}</small>
          <div class="work-steps">${batch.operations.map(op=>`<span>${esc(op.name)} · ${esc(op.machine)} · ${op.done} / ${batch.quantity}</span>`).join('')}</div>
          ${batch.waitingFor?tag(batch.waitingFor,'warn'):''}${basisFiles(item,batch)}`:
          `<small>${esc([batch.requirement?.drawingNo,batch.requirement?.drawing,p?.operations.map(o=>o.machine).join(' → ')].filter(Boolean).join(' · '))}</small>
            ${planning&&!item.changePending?actions(select(batch),p?dispatch(p,batch):''):''}`}
        ${planningStatus(batch.readiness,batch.uses)}
      </article>`;
    }).join('')}</div>
    <p class="fulfillment-error" role="alert"></p></section>`;
}
