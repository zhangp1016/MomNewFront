import {esc,icon} from './ui.js';

const labels={attention:'误报、漏报与缺数',miss:'漏报',falseAlarm:'误报',missing:'缺少估计',hit:'命中延误',ok:'如期判断正确',
  pending:'待到期',unverified:'无法核实',removed:'已取消或不可用',reviewed:'已归因',all:'全部样本'};
const choose=(options,current)=>Object.entries(options).map(([k,v])=>
  `<option value="${esc(k)}" ${k===current?'selected':''}>${esc(v)}</option>`).join('');
const ratio=(part,total)=>total?part+' / '+total:'—';
const fmt=value=>value==null?'—':value+' 天';

function evidence(row,i,live){
  const v=live.review,decision=row.review;
  const ref=live.links.findIndex(x=>x.id===row.id);
  const actual=row.actual||('尚欠 '+row.remaining+' 件');
  const status=row.outcome==='late'?'延误':row.outcome==='onTime'?'按时':labels[row.outcome];
  const canMark=v.canReview&&['falseAlarm','miss','missing'].includes(row.system)&&!decision;
  return `<details class="da-row dr-case" data-case="${i}">
    <summary><b>${esc(row.number)}　<span class="da-state" data-state="${['miss','falseAlarm'].includes(row.system)?'late':'unknown'}">${labels[row.system]}</span></b>
      <span>${row.review?'已归因 · ':''}${esc(row.due)}</span>${icon('chevron')}</summary>
    <small>取样 ${esc(row.asOf)} · 设置 v${row.version} · 当时欠 ${row.outstanding} 件，已放行可交 ${row.available} 件</small>
    <p>原交期 ${esc(row.due)}${row.changed?' → 现交期 '+esc(row.dueNow):''}</p>
    <p>试算 ${esc(row.delivery?.slice(0,10)||'缺估计')}　人工 ${esc(row.manual||'缺估计')} · ${labels[row.human]}</p>
    ${row.outcome==='removed'?'':`<p>实际 ${esc(actual)} · ${esc(status)}${row.reopened?' · 交齐后重新欠交':''}</p>`}
    ${row.exclusion?`<small>${esc(row.exclusion)}</small>`:''}
    ${row.focus||row.gaps.length?`<small>当时依据　${esc([row.focus,...row.gaps].filter(Boolean).join('，'))}</small>`:''}
    ${decision?`<p>复盘记录　${esc(decision.reason)} · ${esc(decision.by)}</p>
      ${decision.then!==row.system||decision.outcome!==row.outcome?'<small>归因后实绩有变化，原判断为'+labels[decision.then]+'。</small>':''}`:''}
    ${canMark?`<div class="dr-diagnosis"><select aria-label="核实原因"><option value="">选择核实后的原因</option>${choose(v.reasons)}</select>
      <button type="button" data-plan="review-note" data-case-index="${i}">记录原因</button></div>`:''}
    ${ref<0?'':`<button type="button" data-link="${ref}">核对订单 ${icon('arrow')}</button>`}
  </details>`;
}

export function reviewPanel(live){
  const v=live.review,{cases:c}=v;
  const m=v.metrics.find(item=>item.days===c.days);
  const {system:s,manual:h}=m.breakdown;
  const excluded=s.pending+s.unverified+s.removed;
  const rows=[['有估计 / 可判定',ratio(m.system.estimated,m.system.total),ratio(m.manual.estimated,m.manual.total)],
    ['命中 / 提示延期',ratio(s.hit,s.hit+s.falseAlarm),ratio(h.hit,h.hit+h.falseAlarm)],
    ['命中 / 实际延期',ratio(s.hit,m.system.delayed),ratio(h.hit,m.manual.delayed)],
    ['误报',s.falseAlarm,h.falseAlarm],['漏报',s.miss,h.miss],['缺少估计',s.missing,h.missing]];
  const left=c.offset,right=left+c.items.length;
  return `<section data-comparison>
    <div class="da-head"><b>交期预警核对</b>
      <div class="dr-period">${[1,3].map(d=>`<button type="button" data-plan="review-days" data-days="${d}"
        aria-pressed="${d===c.days}">提前 ${d} 天</button>`).join('')}</div></div>
    ${!v.snapshots?`<p>尚无静默试算记录。</p>
      <small>${v.shadow?'下一次会在工厂当地时间 '+esc(v.captureAt)+' 留样。':'管理员可在「比较安排 → 日历与工时 → 试点与复盘」开启每日留样。'}仅对照当时留存的估计，手工试算和事后重算不计入。</small>`:
    `<p>可判定 ${m.system.total} 单 · 实际延期 ${m.system.delayed} 单 · 暂不计入 ${excluded} 单</p>
    <small>按原交期和订单去重。待到期 ${s.pending}，无法核实 ${s.unverified}，取消或不可用 ${s.removed}。</small>
    <div class="da-grid da-count dr-stats"><small>发运日期</small><small>系统试算</small><small>人工预计</small>
      ${rows.map(([k,a,b])=>`<span>${k}</span><b>${a}</b><b>${b}</b>`).join('')}</div>
    <small>误报指预计延期、实际按时。漏报指预计按时、实际延期。试算缺数中另有 ${m.missingLate} 单延期。</small>
    <div class="dr-paired"><b>双方都有估计 · ${m.paired.total} 单</b>
      <p>已交齐 ${m.paired.system.finished} 单 · 平均绝对误差</p>
      <div><span>试算 ${fmt(m.paired.system.error)}</span><span>人工 ${fmt(m.paired.manual.error)}</span></div>
      ${m.paired.system.finished<30?'<small>可比实绩较少，仅供逐单核实。</small>':''}
    </div>
    <small>可判定的 ${m.system.total} 单中，${m.changed} 单改过交期，其中 ${m.lateNow} 单按新交期仍延误。记录过干预方案且按期 ${m.helped} 单，无法判断因果。</small>
    <div class="dr-filter"><select aria-label="筛选复盘结果" data-review-filter>${choose(labels,c.filter)}</select>
      <b>${c.total} 单</b></div>
    ${c.items.map((row,i)=>evidence(row,i,live)).join('')||'<small>该提前期和条件下暂无对应订单。</small>'}
    ${left||right<c.total?`<div class="da-controls">
      ${left?`<button type="button" data-plan="review-page" data-offset="${left-8}">上一页</button>`:''}
      <small>${left+1}–${right} / ${c.total}</small>
      ${right<c.total?`<button type="button" data-plan="review-page" data-offset="${right}">下一页</button>`:''}</div>`:''}
    <details class="da-more"><summary>查看统计依据 ${icon('chevron')}</summary>
      <small>静默记录 ${v.snapshots} 份。按工厂当地日期对比净交齐，过期仍有欠交计为延期。到货、齐套、仅有日期无法核对时刻及数量已变更的样本归为无法核实。缺估计计入总体覆盖，不计入日期误差。</small>
      <small>同期业务规则提示 ${m.reminders} 单，命中 ${m.reminderHits} 单。${v.leadDays==null?'':'已命中延期订单首次有效提示平均提前 '+v.leadDays+' 天。'}</small>
    </details>`}
    </section>`;
}
