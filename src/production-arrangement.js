import {managedLine} from './engineering/batch-view.js';
import { sectionTitle } from './workbench.js';
import { batchEditor, dutyNotice } from './order-items-view.js';
import { icon } from './components/icons.js';
import { escapeHtml as esc, releaseReadiness } from './workflow.js';

export function renderArrangement(order,current,{button,badge}){
  const releasedTotal=order.items.flatMap(item=>item.batches).reduce((total,batch)=>total+(batch.released?batch.quantity:0),0);
  return `<article class="work-card"><div class="arrangement-heading">
    ${sectionTitle('process','批次安排与下达')} <span>已下达 <b>${releasedTotal}</b> / ${order.quantity} 件 · 未下达 <b>${order.quantity-releasedTotal}</b> 件</span>
    </div><progress class="send-progress" aria-label="已下达件数" value="${releasedTotal}" max="${order.quantity}"></progress>
    <p id="workflow-error" role="alert"></p><div class="order-item-panels">
    ${order.items.map(item=>{
      if(item.requirement||item.proposal)return managedLine(order,item,'plan',batchEditor(item,button));
      const released=item.batches.filter(batch=>batch.released);
      const sent=released.reduce((total,batch)=>total+batch.quantity,0);
      const remaining=item.quantity-sent;
      const {first,occupant,reason,state}=releaseReadiness(item,current);
      const ready=remaining>0&&!reason;
      const blockingBatch=occupant?.order.items?.find(line=>line.id===occupant.operation.itemId)
        ?.batches.find(batch=>batch.id===occupant.operation.batchId);
      const blockingLabel=occupant?[occupant.order.id,occupant.operation.productName??occupant.order.name,
        blockingBatch?'批次 '+blockingBatch.number:null,occupant.operation.name,occupant.operation.state].filter(Boolean).join(' · '):'';
      return `<section class="order-item-panel arrangement-item" data-item="${esc(item.id)}">
        <header><strong>${esc(item.name)}</strong>${badge(remaining===0?'已下达':reason?'待准备':occupant?'工位占用':'可下达')}</header>
        <dl class="arrangement-facts">
          <div><dt>订单数量</dt><dd>${item.quantity} 件</dd></div>
          <div><dt>已下达 / 未下达</dt><dd>${sent} / ${remaining} 件</dd></div>
          <div><dt>工艺版本</dt><dd>${esc(item.processVersion??'待关联')}</dd></div>
          <div><dt>首道工序 / 工位</dt><dd>${first?esc(first.name)+' · '+esc(first.machine||'待分配'):'—'}</dd></div>
        </dl>
        ${dutyNotice(item)}
        ${remaining&&reason?`<div class="arrangement-note"><span>${esc(reason)}</span>
          ${button('前往技术准备','order-work-tab','technical')}</div>`:''}
        ${ready?`<div class="arrangement-note" data-busy="${Boolean(occupant)}">
          <span>${occupant?'当前占用 '+esc(blockingLabel):'首道工位当前空闲'}</span><b>下达后：${state}</b></div>`:''}
        ${ready&&!item.batches.length?`<div class="arrangement-actions">${button('整批下达','release-whole',esc(item.id))}</div>`:''}
        ${ready&&!released.length?`<details class="arrangement-split" ${item.batches.length?'open':''}>
          <summary>${icon('chevron')}${item.batches.length?'调整批次':'分批设置'}</summary>
          ${batchEditor(item,button)}
        </details>`:''}
        ${item.batches.length?`<div class="arrangement-batches">${item.batches.map(batch=>{
          const firstState=batch.operations[0]?.state;
          return `<div class="order-batch" data-released="${Boolean(batch.released)}"><div><b>批次 ${batch.number} · ${batch.quantity} 件</b>
            <small>${batch.released?'已下达 · 首道工序 '+esc(firstState):'未下达'}</small></div>
            ${!batch.released&&ready?button('下达批次','release-batch',esc(batch.id)):''}</div>`;
        }).join('')}</div>`:''}
        <p class="fulfillment-error" role="alert"></p>
      </section>`;
    }).join('')}</div></article>`;
}
