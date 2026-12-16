import {managedLine} from './engineering/batch-view.js';
import { escapeHtml as esc, itemVersionOptions, renderFiles, batchSummary } from './workflow.js';
import { itemPhase } from './order-items.js';
import { dutyOwner } from './shop-duty.js';

export function dutyNotice(item){
  const missing=new Set((item.operations??[]).map(op=>op.machine).filter(id=>id&&!dutyOwner(id)));
  return missing.size?`<p class="duty-notice">${esc([...missing].join('、'))} 暂无演示负责人，请在车间布局的设备属性中分配，方便现场人员领取任务。</p>`:'';
}

// The live summary belongs to the same draft as the input, including across partial redraws.
export function batchEditor(item,button,allowWhole=false){
  const portions=item.batches.map(batch=>batch.quantity).join(',');
  const {hint,ok}=batchSummary(portions,item.quantity);
  return `<div class="order-line-controls batch-editor">
    <label>批次数量<input data-item-plan data-total="${item.quantity}" placeholder="例如 60,40" value="${portions}"></label>
    ${button('保存批次','plan-item',esc(item.id))}
    ${allowWhole&&!item.batches.length?button('整批下达','release-whole',esc(item.id)):''}
    <output class="batch-hint" data-valid="${portions?ok:''}" aria-live="polite">${hint}</output>
  </div>`;
}

export function renderOrderItems(order,versions,{button,badge,progress,orderLabel},view='all'){
  const planning=view!=='technical';
  const draft=order.lifecycle==='草稿';
  const canEdit=!order.items.some(item=>item.batches.some(batch=>batch.released));
  return `<div class="order-items-heading"><h3>产品明细 · ${order.items.length} 项</h3>
    ${canEdit?button(draft?'编辑并登记':'编辑订单','edit-order',order.id):''}</div>
    <p id="workflow-error" role="alert"></p>
    <div class="order-item-panels">${order.items.map(item=>{
      if(item.requirement||item.proposal)return managedLine(order,item,view,batchEditor(item,button));
      const released=item.batches.some(batch=>batch.released);
      const phase={prepare:'待技术准备',arrange:'生产安排',production:'生产执行',complete:'已完工'}[itemPhase(item)];
      return `<section class="order-item-panel" data-item="${esc(item.id)}">
        <header><strong>${esc(item.name)}</strong>${badge(phase)}</header>
        <p class="muted">${orderLabel(item)}合格 · ${item.processVersion?esc(item.processVersion):'工艺待关联'}</p>
        ${progress(item)}${dutyNotice(item)}
        ${released||draft?'':`<div class="order-line-controls"><label>已发布工艺<select data-item-version>
          ${itemVersionOptions(item.name,item.processVersionId,versions,item.productId)}</select></label>${button('关联工艺','bind-item',item.id)}
          ${button('新建工艺版本','item-process',item.id)}</div>`}
        ${planning&&item.processVersionId&&!released&&!draft?batchEditor(item,button,true):''}
        ${planning&&item.batches.length?`<div class="order-batches">${item.batches.map(batch=>{
          const op=batch.operations.find(op=>op.state!=='已完成');
          return `<div class="order-batch"><div><b>批次 ${batch.number}</b><small>${batch.good} / ${batch.quantity} 件 · ${batch.released?(op?esc(op.name+' · '+op.state):'全部工序已完成'):'待下达'}</small></div>
            ${batch.released?'':button('下达批次','release-batch',batch.id)}</div>
            ${batch.released?`<div class="order-batch-route">${batch.operations.map(op=>`<span>${esc(op.name)} · ${op.machine?button(esc(op.machine),'locate-machine',esc(op.machine)):'待分配'} · ${op.done}/${batch.quantity} · ${esc(op.state)}</span>`).join('')}</div>`:''}`;
        }).join('')}</div>`:''}
        <p class="fulfillment-error" role="alert"></p>
        ${view!=='drawer'&&item.files?.length?`<details class="order-item-files"><summary>技术资料 · ${item.files.length} 份</summary>${renderFiles(item)}</details>`:''}
      </section>`;
    }).join('')}</div>
    ${view==='all'?`<h3>订单记录</h3><ol class="history">${(order.history??[]).map(log=>`<li>${esc(log.action)}<small>${esc(log.time)}</small>${esc(log.note)}</li>`).join('')}</ol>`:''}`;
}
