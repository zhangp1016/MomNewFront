import {icon} from './components/icons.js';
import {escapeHtml as esc} from './workflow.js';
import {deliveryStatus} from './order-fulfillment.js';

export function releaseSummary(order,lines=deliveryStatus(order)){
  const total=key=>lines.reduce((n,line)=>n+line[key],0);
  const facts=[
    ['报工合格',order.good,'chart','info'],['报工待判定',order.hold??0,'clipboard','hold'],
    ['实测冻结',total('frozen'),'shield','danger'],['质量放行',total('released'),'done','ok'],
    ['已交付',total('shipped'),'truck','info'],['当前可交付',total('available'),'order','ok']
  ];
  return `<div class="release-summary" aria-label="订单质量与交付数量">${facts.map(([name,n,symbol,tone])=>
    `<div data-tone="${n?tone:'neutral'}"><span>${icon(symbol)}${name}</span><strong>${n}<small> 件</small></strong></div>`).join('')}</div>`;
}

function evidenceRows(sources){
  return sources.flatMap(source=>source.entries.flatMap(entry=>entry.rows.map(row=>
    `<li><b>${esc(row.gauge?.reason?'量具待复核 · '+row.result:row.result)}</b> 终检记录 ${source.index+1} · ${esc(row.serial||'未标单件')} · ${esc(row.item)}
      <span>要求 ${esc(row.requirement)}，实测 ${esc(row.actual)} · ${esc(entry.inspector)} · ${esc(entry.date)}
        ${row.gauge?esc(' · '+[row.gauge.code,row.gauge.certificate,row.gauge.reason].filter(Boolean).join(' · ')):''}</span></li>`))).join('');
}

export function reviewForms(order,lines){
  return lines.flatMap(line=>line.batches.filter(b=>b.sources.length).map(b=>{
    const {batch,trace,serials,frozen,unknown,sources,revision,shipped}=b;
    const max=Math.min(frozen,batch.good-shipped,line.item.good-line.shipped);
    const linked=(order.deliveries??[]).filter(d=>d.itemId===line.item.id&&
      (!d.allocations?.length||d.allocations.some(a=>a.batchId===batch.id)));
    return `<section class="review-case" data-batch="${esc(batch.id)}" data-item="${esc(line.item.id)}" tabindex="-1">
      <header><span class="quality-flag" data-tone="danger">${icon('alert')}${trace?'交付待追溯':'实测待复核'}</span>
        <strong>${esc(line.item.name)} · 批次 ${batch.number}</strong><b>冻结 ${frozen} 件</b></header>
      <p>${unknown?'单件范围不明，暂缓本批全部合格件放行。':'已按 '+serials.length+' 个单件编号去重，同一件的多个异常只计一次。'}
        ${batch.hold?'报工待判定 '+batch.hold+' 件另行处理。':''}</p>
      <ul class="review-evidence">${evidenceRows(sources)}</ul>
      ${trace?`<div class="trace-note">本批已交付 ${shipped} 件${line.unassigned?'，另有 '+line.unassigned+' 件历史交付未分批':''}。
        请核对 ${linked.map(d=>esc(d.reference||d.date+' 交付单')).join('、')||'历史交付'}，保留原交付记录。</div>`:''}
      <form class="quality-review-form fulfillment-form" data-id="${esc(order.id)}" data-item="${esc(line.item.id)}"
          data-batch="${esc(batch.id)}" data-revision="${revision}">
        <label>复核结论<select name="decision" required><option value="">请选择</option>
          <option value="release">确认解除本批实测冻结</option>
          ${max>0?'<option value="recheck">转返工复检，其余放行</option>':''}</select></label>
        <label hidden>返工复检件数<input type="number" name="quantity" min="1" max="${max}" value="${max}" disabled required></label>
        <label>复核人<input name="actor" required maxlength="80" placeholder="填写复核人"></label>
        <label>处理依据<input name="reason" maxlength="200" required placeholder="复核依据及影响范围"></label>
        ${trace?'<label>交付追溯结果<input name="followUp" maxlength="200" required placeholder="影响范围与处理结果"></label>':''}
        <button type="submit" class="ui-primary">提交复核</button>
        <p class="fulfillment-error" role="alert"></p>
      </form>
    </section>`;
  })).join('');
}

export function reviewHistory(lines){
  return lines.flatMap(({item,batches})=>batches.flatMap(({batch})=>
    (batch.qualityReviews??[]).map(entry=>`<li><small>${esc(entry.time)}</small><div>
      <b>${esc(item.name)} · 批次 ${batch.number} · ${esc(entry.actor)}</b>
      <span>实测冻结 ${entry.frozen} 件 · ${entry.quantity?'转返工复检 '+entry.quantity+' 件，其余确认放行':'确认解除实测冻结'} · ${esc(entry.reason)}</span>
      ${entry.followUp?`<span>交付追溯 · ${esc(entry.followUp)}</span>`:''}
      <details><summary>原始异常明细</summary><ul class="review-evidence">${evidenceRows(entry.sources)}</ul></details>
      </div></li>`)));
}

export function qualityNotice(order,button){
  const q=order.quality;
  if(!order.hold&&!q?.reviews)return '';
  const status=[order.hold?order.hold+' 件待判定':'',q?.reviews?q.frozen+' 件实测冻结':'',
    q?.trace?q.trace+' 批交付需追溯':''].filter(Boolean).join(' · ');
  return `<div class="quality-note">${icon('warning')}<span>${status}</span>
    ${button(order.items?'查看质量待办':'查看预置记录','order-work-tab','quality')}</div>`;
}
