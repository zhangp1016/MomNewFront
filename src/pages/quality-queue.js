import {workspaceHeader,sectionTitle} from '../workbench.js';
import {qualityTasks,kinds} from '../services/quality-tasks.js';
export {qualityTasks};
import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../components/icons.js';
import {emptyState} from '../components/controls.js';

function when(task){
  if(!Number.isFinite(task.at))return task.time??'未记录时间';
  const minutes=Math.max(0,Math.floor((Date.now()-task.at)/60000));
  return minutes<1?'刚刚':minutes<60?'等待 '+minutes+' 分钟':
    '等待 '+Math.floor(minutes/60)+' 小时 '+(minutes%60)+' 分钟';
}

export function qualityQueue(orders,{filter='all',query='',origin,canDecide=true}){
  const tasks=qualityTasks(orders);
  const term=query.trim().toLowerCase();
  const rows=tasks.filter(t=>[t.order,t.name,t.customer,t.machine,t.owner,t.step,t.detail,t.number?'批次 '+t.number:'']
    .some(v=>v?.toLowerCase().includes(term)));
  const matches=(t,key)=>key==='all'||t.kind===key;
  const visible=rows.filter(t=>matches(t,filter));
  const header=workspaceHeader({
    back:origin==='workshop'?'返回车间':'返回订单驾驶舱',action:'queue-back',caption:'跨订单待办',
    title:'质量与异常待办',visual:'<span class="work-emblem">'+icon('shield')+'</span>',
    meta:'<p>按报工和批次追踪，工位换单后仍可处理。设备采集告警请在车间查看。</p>',
    tools:`<label class="queue-search">${icon('search')}<input id="queue-query" type="search" aria-label="搜索质量待办"
      placeholder="订单、产品、批次或工位" value="${esc(query)}"></label>`
  });
  return header+`<nav class="queue-filters" aria-label="待办分类">
    ${Object.entries({all:'全部待办',...kinds}).map(([key,name])=>`<button data-action="queue-filter"
      data-id="${key}" aria-pressed="${filter===key}">${name}<b>${rows.filter(t=>matches(t,key)).length}</b></button>`).join('')}
    </nav><article class="work-card">${sectionTitle('clipboard','待处理事项',visible.length+' 项')}
      <div class="queue-list">${visible.map(t=>`<button class="queue-line" data-action="queue-open"
        data-id="${esc(t.order)}" data-key="${esc(t.key)}" data-kind="${t.kind}" data-item="${esc(t.item)}"
        data-batch="${esc(t.batch)}" data-index="${t.index??''}">
        <span class="quality-flag" data-tone="${t.kind==='hold'?'hold':'danger'}">${kinds[t.kind]}</span>
        <span><b>${esc(t.order)} · ${esc(t.name)}</b><small>${esc(t.customer)}${t.number?' · 批次 '+t.number:''}</small></span>
        <span>${esc(t.machine??'未分配')} · ${esc(t.step??'工序')}<small>${esc(t.detail)}</small></span>
        <span>${t.quantity==null?'需跟进':t.quantity+' 件'+(t.kind==='hold'?'待判定':'冻结')}<small>${t.owner?'经办 '+esc(t.owner):'未记录经办人'}</small></span>
        <span class="queue-time" title="${esc(t.time)}">${esc(when(t))}</span>
        <span>${t.readOnly?'查看记录':t.kind==='fault'?'查看异常':canDecide?'前往处理':'查看详情'}${icon('forward')}</span>
      </button>`).join('')||emptyState(tasks.length?'当前条件下没有待办':'暂无质量或工序待办',
        tasks.length?'请更换分类或搜索词。':'后续报工待判定、实测异常和交付追溯将在这里汇总。','done',
        tasks.length?'<button class="ui-link" data-action="queue-reset">清除筛选</button>':'')}</div></article>`;
}

export function focusQualityTask(root,target){
  const row=target.kind==='hold'&&!target.batch?root.querySelector('[data-demo-hold]'):
    [...root.querySelectorAll('.review-case,.inspection-form,.quality-note')].find(el=>
    el.dataset.item===target.item&&el.dataset.batch===target.batch&&
    (target.kind==='hold'?el.dataset.report===target.index:target.kind==='fault'?el.matches('.quality-note')&&el.dataset.index===target.index:el.matches('.review-case')));
  if(row){
    row.tabIndex=-1;
    row.focus({preventScroll:true});
    row.scrollIntoView({block:'center'});
  }
}
