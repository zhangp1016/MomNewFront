import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';

export function routeStrip(routes,route,drawer){
  if(!route)return '';
  const select=routes.length>1?`<select id="route-batch" aria-label="追踪产品及批次">
    ${routes.map((r,i)=>`<option value="${i}" ${route.key===r.key?'selected':''}>${esc(r.product)} · ${esc(r.batch??'整单')}</option>`).join('')}
  </select>`:`<span class="route-product">${esc(route.product)}${route.batch?' · '+esc(route.batch):''}</span>`;
  const label=drawer==='machine'?'返回路线':drawer==='order'?'收起详情':'订单详情';
  return `<div class="route-title">
      ${icon('process')}<strong>${esc(route.orderId)}</strong><span class="route-hint">工艺示意</span>${select}
      <button data-action="route-detail">${label}</button>
      <button data-action="route-exit" aria-label="结束订单追踪" title="结束订单追踪">${icon('close')}</button>
    </div>
    <div class="route-steps" role="group" aria-label="工艺顺序示意">
      ${route.steps.map((op,i)=>`${i?icon('arrow'):''}<button data-action="machine" data-id="${esc(op.machine??'')}" data-tone="${op.tone}"
        ${op.placed?'':'disabled'} title="${esc([op.name,op.machine,op.note||op.state].filter(Boolean).join(' · '))}">
        <b>${op.index}</b><span><strong><span class="route-step-name">${esc(op.name)}</span><span class="route-separator"> · </span><span class="route-step-id">${esc(op.machine??'待安排')}</span></strong>
        <small><span>${esc(op.state)}</span><span>${esc(String(op.done??0))} / ${esc(String(route.quantity))} 件</span></small></span>
      </button>`).join('')}
    </div>`;
}
