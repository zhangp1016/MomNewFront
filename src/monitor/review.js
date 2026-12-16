import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';
import {incidentFrame,awaitingFeedback} from './journal.js';
import {stepsOf,when} from './incident.js';

const action=(key,id,name,cls='')=>`<button type="button" data-action="monitor-${key}" data-id="${esc(id)}" class="${cls}">${name}</button>`;

function context(entry){
  const frame=incidentFrame(entry),task=frame.task;
  return [task.order?.id,task.operation?.name,task.tool,frame.hasProgramPosition?frame.stage.block:null].filter(Boolean).join(' · ')||'无关联工序';
}

function reviewPanel(entry,options){
  const task=incidentFrame(entry).task;
  const waiting=awaitingFeedback(entry);
  const outcomes=waiting?['继续跟进']:['继续跟进','已核实异常','误报','检查完成'];
  const source=entry.category==='加工监护'?'刀具与工件':entry.category==='程序核验'?'工艺与程序':'现场情况';
  return `<article class="monitor-review">
    <div class="monitor-section-head">
      ${action('filter',entry.closed?'closed':'pending',icon('arrow')+'返回记录')}
      <h3 tabindex="-1">${esc(entry.title)}</h3>
      <span>${when(entry.time)} · ${esc(entry.category)} · ${entry.closed?'已处理':'待处理'}</span>
      ${task.order?action('task',entry.id,'查看现场任务'+icon('external')):''}
      ${action('case',entry.id,'查看事发时刻'+icon('history'))}
    </div>
    <div class="monitor-review-grid">
      <div>
        <p><b>${esc(context(entry))}</b></p>
        <p class="monitor-note">${task.batchId?'关联批次 '+esc(task.batchId)+' · 影响范围待核实':task.order?'未提供批次及单件追溯，影响范围待核实':'未关联订单'}</p>
        ${stepsOf(entry)}
        ${waiting&&!options.liveDisconnected?`<div class="monitor-notice">${action('late-feedback',entry.id,'演示迟到反馈')}<small>仅为此事件补充模拟回执</small></div>`:''}
      </div>
      ${entry.closed?'':`<div class="monitor-review-fields">
        <h3>${icon('clipboard')}现场复核 <small>本页演示记录 · 不更改生产数据</small></h3>
        ${waiting?'<p data-tone="warn">尚未收到独立停止反馈，仅能追加跟进记录。</p>':''}
        <label>复核人<input id="monitor-person" autocomplete="off" required maxlength="32" placeholder="填写复核人" value="${esc(options.drafts?.get(entry.id)?.person??'')}"></label>
        <label>结论<select id="monitor-outcome">${outcomes.map(v=>`<option ${options.drafts?.get(entry.id)?.outcome===v?'selected':''}>${v}</option>`).join('')}</select></label>
        <label>复核说明<textarea id="monitor-note" rows="2" required maxlength="240" placeholder="记录${source}的核实结果或下一步安排">${esc(options.drafts?.get(entry.id)?.note??'')}</textarea></label>
        ${action('resolve',entry.id,'保存复核记录','monitor-primary')}
      </div>`}
    </div>
  </article>`;
}

function caseRow(entry){
  return `<article class="monitor-case-row">
    <div><time>${when(entry.time)}</time><small>${esc(entry.category)}</small></div>
    <div><b data-tone="${entry.closed?'':'warn'}">${esc(entry.title)}</b>
      <small>${esc(context(entry))} · ${esc(entry.steps.at(-1)?.label)}</small></div>
    <div>${action('case',entry.id,icon('history')+'回看')}
    ${action('case-detail',entry.id,entry.closed?'查看记录':'现场复核'+icon('forward'))}</div>
  </article>`;
}

export function caseList(options){
  const entries=options.journal?.entries??[];
  const detail=entries.find(e=>e.id===options.detailId);
  const banner=options.reviewNotice?`<span role="status" data-tone="good">${esc(options.reviewNotice)}</span>`:'';
  if(detail)return banner+reviewPanel(detail,options);
  const filter=options.filter??'pending',pending=entries.filter(e=>!e.closed).length;
  const list=entries.filter(e=>e.closed===(filter==='closed'));
  const groups=[['pending','待处理 '+pending],['closed','已处理 '+(entries.length-pending)],['runtime','运行记录']];
  return `<div class="monitor-records-head">
    <div class="monitor-scenarios" role="group" aria-label="事件筛选">${groups.map(([id,label])=>
      `<button data-action="monitor-filter" data-id="${id}" aria-pressed="${filter===id}">${label}</button>`).join('')}</div>
    ${banner}<small>${filter==='runtime'?'最近 360 个采样点 · 包含模拟片段':
      options.journal?.sessionOnly?'仅保存在当前页面':'演示记录 · 仅当前浏览器标签页'}</small>
  </div>${filter==='runtime'?'<div id="monitor-events"></div>':
    list.length?`<div class="monitor-case-list">${list.map(caseRow).join('')}</div>`:
      `<div class="monitor-empty">暂无${filter==='pending'?'待处理事件':'已处理记录'}</div>`}`;
}
