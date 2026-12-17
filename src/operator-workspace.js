import {shortcut} from './assistant/surface.js';
import {usagePanel} from './resources/usage-view.js';
import {basisFor} from './engineering/batches.js';
import { filterTasks, workFiles, reportBalance } from './shop-tasks.js';
import { dutyOwner, shopWorkers, taskOwner } from './shop-duty.js';
import { escapeHtml as esc } from './workflow.js';
import { documentKinds, fileSize } from './product-docs.js';
import { icon } from './components/icons.js';
import { stageTracker, sectionTitle } from './workbench.js';
import { emptyState } from './components/controls.js';
export {shopTasks,workFiles} from './shop-tasks.js';

const taskAttrs=task=>`data-id="${esc(task.order.id)}" data-item="${task.modern?esc(task.item.id):''}" data-batch="${task.modern?esc(task.batch.id):''}"
  data-step="${task.index}" data-state="${esc(task.state)}" data-done="${task.op.done}"`;
const counts=task=>`<dl class="site-counts">
  <div><dt>批次总量</dt><dd>${task.quantity} <small>件</small></dd></div>
  <div><dt>${task.index?'上道已转入':'批次可投入'}</dt><dd>${task.upstream} <small>件</small></dd></div>
  <div><dt>本工序已报工</dt><dd>${task.op.done} <small>件</small></dd></div>
  <div><dt>当前可报工</dt><dd>${task.available} <small>件</small></dd></div></dl>`;
const symbols={'site-back':'arrow','site-docs':'category','site-preview':'eye','site-download':'download',claim:'play','reset-report':'reset','site-clear':'reset'};
const actionButton=(label,action,id='',css='ui-secondary')=>
  `<button type="button" class="${css}" data-action="${action}" data-id="${esc(id)}">${symbols[action]?icon(symbols[action]):''}${label}</button>`;
const command=(task,label)=>task.demo?actionButton(label,'claim',task.key,'site-primary'):
  `<button type="button" class="site-primary" data-action="production-task" data-task-key="${esc(task.key)}" ${taskAttrs(task)}>${icon(label==='开工'?'play':'check')}${label}</button>`;

const canOperate=(task,actor)=>taskOwner(task.op)===actor&&(task.editable||task.demo);
const taskState=task=>({active:'进行中',ready:'待开工'}[task.group]??task.statusLabel??task.state);
const statusBadge=task=>`<span class="site-task-state" data-group="${task.group}">${esc(taskState(task))}</span>`;
const taskTitle=task=>esc(task.item.name+' · '+task.op.name+(task.batch.lock?' · '+task.batch.lock.drawing+' 图':''));
const taskMeta=(task,leading=task.order.id)=>`${esc(leading)}${task.modern?' · 批次 '+esc(task.batch.number):''} · ${esc(task.op.machine)}`;

const buckets=[
  ['active','进行中','play','当前没有进行中的任务'],
  ['ready','待开工','clock','当前没有可开工任务'],
  ['waiting','等待中','alert','当前没有等待任务'],
  ['done','已完成','done','暂无已完成任务']
];

function taskCard(task,actor,canReport){
  const active=task.group==='active';
  const canWrite=canReport&&canOperate(task,actor);
  return `<article class="site-task" data-group="${task.group}">
    <div class="site-task-body">
      <div class="site-task-head"><h3>${taskTitle(task)}</h3>${statusBadge(task)}</div>
      <p class="site-meta">${taskMeta(task)}${task.op.operator?' · '+esc(task.op.operator):''}
        ${!task.editable&&!task.demo?' · 只读示例':''}</p>
      ${active?counts(task):task.reason?`<p class="site-wait">${icon('clock')}${esc(task.reason)}</p>`:
        `<p class="site-complete-quantity">${task.group==='done'?'已报工':'可开工'} <strong>${task.group==='done'?task.op.done:task.available} / ${task.quantity}</strong> 件</p>`}
    </div>
    <div class="site-task-actions">
      ${task.group==='ready'&&canWrite?command(task,'开工'):''}
      ${actionButton(active&&canWrite?'去报工':'查看任务','site-open',task.key,active&&canWrite?'site-primary':'ui-secondary')}
      ${active?actionButton('作业资料','site-docs',task.key,'site-link'):''}
    </div>
  </article>`;
}

export function renderOperatorWorkspace({tasks,machines,actor,station,query,selected,report,notice,preview,group='all',doneOpen=false,monitorVisit=null,canReport=true,canReset=true,canChooseActor=false}){
  const {stations,visible}=filterTasks(tasks,machines,actor,station,query);
  const task=(monitorVisit?.key===selected?tasks:visible).find(entry=>entry.key===selected);
  const messages=`<p id="site-notice" role="status">${esc(notice)}</p><p id="task-error" role="alert"></p>`;
  if(task)return taskDetail(task,actor,report,preview,messages,monitorVisit,canReport,canReset);
  const assigned=stations.filter(machine=>dutyOwner(machine.id)===actor).map(m=>m.id);
  const extra=stations.map(m=>m.id).filter(id=>!assigned.includes(id));
  const headline=`<header class="site-header page-title">
    <div><h1>现场任务</h1><p>${esc(actor)} · 负责工位 ${esc(assigned.join('、')||'未分配')}${extra.length?' · 接班 '+esc(extra.join('、')):''}</p></div>
    ${canChooseActor?`<label class="site-actor">${icon('person')}人员视角
      <select id="site-actor">${Object.keys(shopWorkers).map(name=>`<option ${name===actor?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`:''}
  </header>
  <div class="site-toolbar page-filters">
    <label>工位<select id="site-station"><option value="">我的工位</option>
      ${stations.map(m=>`<option value="${esc(m.id)}" ${station===m.id?'selected':''}>${esc(m.id+' · '+m.name)}</option>`).join('')}</select></label>
    <label class="site-search">${icon('search')}<input id="site-query" type="search" aria-label="搜索任务" value="${esc(query)}" placeholder="搜索订单号、零件、工序或批次"></label>
    ${station||query?actionButton('清除筛选','site-clear','','site-link'):''}
  </div>${messages}`;
  const groups=buckets.map(([key,title,symbol,empty])=>({key,title,symbol,empty,items:visible.filter(t=>t.group===key)}));
  const metrics=`<div class="site-buckets" role="group" aria-label="筛选任务状态">
    ${groups.map(({key,title,items,symbol})=>`<button data-group="${key}" data-action="site-group" data-id="${key}" aria-pressed="${key===group}">
      ${icon(symbol)}<span>${title}</span><strong>${items.length}</strong></button>`).join('')}
  </div>`;
  const bucket=({key,title,symbol,items,empty})=>{
    const content=items.length?`<div class="site-group-body">${items.map(entry=>taskCard(entry,actor,canReport)).join('')}</div>`:
      `<p class="site-empty">${empty}</p>`;
    if(key==='done'&&group==='all')return `<details class="site-group site-done" ${doneOpen?'open':''}>
      <summary>${icon('done')}${title}<small>${items.length} 项</small>${icon('chevron')}</summary>${content}</details>`;
    return `<section class="site-group" data-group="${key}">${sectionTitle(symbol,title,items.length+' 项')}${content}</section>`;
  };
  if(!visible.length)return headline+metrics+emptyState('没有匹配的任务',station||query?'可以清除工位和关键词筛选。':
    !canReport?'当前账号未分配操作工角色，可在个人信息中查看职责。':assigned.length?'当前人员暂无分派任务。':'尚未分配工位，请联系管理员。','tasks',
    station||query?actionButton('查看全部任务','site-clear'):'');
  if(group!=='all')return headline+metrics+bucket(groups.find(entry=>entry.key===group));
  return headline+metrics+bucket(groups[0])+`<div class="site-list-grid">${bucket(groups[1])}${bucket(groups[2])}</div>`+bucket(groups[3]);
}

function taskDetail(task,actor,report,preview,messages,monitorVisit,canReport,canReset){
  const canWrite=canReport&&!monitorVisit&&canOperate(task,actor);
  const showReport=canWrite&&task.group==='active';
  const owner=dutyOwner(task.op.machine);
  const executor=task.op.operator;
  const meta=[taskMeta(task),owner&&owner!==executor?'当班负责人 '+esc(owner):'',
    executor?'执行人 '+esc(executor):owner?'':'当班负责人未指定',task.op.startedAt?'开工 '+esc(task.op.startedAt):''].filter(Boolean);
  const files=workFiles(task),basis=basisFor(task.item,task.batch,task.op);
  const reportTitle=task.group==='done'?'报工结果':task.group==='ready'?'开工确认':task.group==='waiting'?'等待原因':
    task.final?'终检报工':task.modern?'部分报工':'工序报工';
  const action=monitorVisit?`<p class="site-empty">${esc(task.reason??taskState(task))}</p>
    <p class="site-balance">从设备全景查看当前任务，仅供核对。报工和交接请从现场任务进入。</p>`:showReport?reportForm(task):task.group==='ready'&&canWrite?command(task,'开工'):
    task.group==='done'?`<p class="site-complete-quantity">已报工 <strong>${task.op.done} / ${task.quantity}</strong> 件</p>`:
    `<p class="site-empty">${esc(task.reason??(!task.editable&&!task.demo?'预置任务，仅供查看':!canReport?'当前账号仅可查看任务。':!canWrite?'当前任务由 '+(taskOwner(task.op)??'其他人员')+' 执行':taskState(task)))}</p>`;
  return `<div class="work-path">${actionButton(monitorVisit?'返回设备全景':'返回任务列表','site-back','','site-link')}<span>任务详情</span>${shortcut('任务摘要','查看任务进度')}</div>
  <article class="site-detail">
    <header class="site-task-overview">
      <div class="site-task-head"><h1 id="site-task-title" tabindex="-1">${taskTitle(task)}</h1>${statusBadge(task)}</div>
      <p class="site-meta site-task-meta">${meta.map(text=>`<span>${text}</span>`).join('')}</p>
      ${monitorVisit?`<p class="site-meta">${icon('history')} ${esc(monitorVisit.from)} · 关联快照 · 只读</p>`:''}
      ${counts(task)}
    </header>${messages}
    <div class="site-detail-grid">
      <div class="site-detail-stack">
        <section class="site-panel">${sectionTitle('process','工序流转',`第 ${task.index+1} / ${task.batch.operations.length} 道`)}
          ${stageTracker(task.batch.operations.map((op,i)=>[i,op.name]),task.index)}
        </section>
        ${usagePanel(task,canWrite)}
        <section class="site-panel" id="site-documents" tabindex="-1">
          ${sectionTitle('category','作业资料',basis.legacy?'历史快照 · '+(basis.route??(task.demo?'A.1（预置）':'未登记')):basis.description)}
          ${files.length?`<div class="site-docs">${files.map((file,index)=>`<div class="site-doc">
            ${icon(file.kind==='program'?'program':file.kind==='drawing'?'drawing':'file')}
            <div class="site-file-name"><b>${esc(file.name)}</b>
            <small>${esc(documentKinds[file.kind]??'附件')} · ${esc(file.version)} · ${fileSize(file)}</small></div>
            ${actionButton('预览','site-preview',file.revisionId??index,'site-link')}${file.download===false?'':actionButton('下载','site-download',file.revisionId??index,'site-link')}</div>`).join('')}</div>`:
            `<p class="site-empty">${esc(basis.reason||'暂无关联作业资料')}</p>`}
          ${preview}
        </section>
      </div>
      <section class="site-panel site-submit">
        ${sectionTitle('clipboard',reportTitle)}${action}
        ${task.modern&&showReport?`<details class="site-handoff">
          <summary>${icon('person')}交接任务${icon('chevron')}</summary>
          <form id="site-handoff" ${taskAttrs(task)}>
            <label>接班人<select name="successor" required>
              <option value="">请选择接班人</option>
              ${Object.keys(shopWorkers).filter(name=>name!==actor).map(name=>`<option>${esc(name)}</option>`).join('')}
            </select></label>
            <button type="submit" class="ui-secondary">确认交接</button>
            <p class="fulfillment-error" role="alert"></p>
          </form>
        </details>`:''}
        ${!monitorVisit&&task.demo&&report.phase==='reported'?`<p class="site-balance">本次合格 ${report.good} 件 · 待判定 ${report.hold} 件</p>
          ${canReset?actionButton('重置终检演示','reset-report'):''}`:''}
      </section>
    </div>
  </article>`;
}

function reportForm(task){
  if(!task.modern&&!task.demo)return command(task,'整批完工');
  const fields=task.demo?`<label>本次合格件数<input name="good" type="number" inputmode="numeric" min="0" max="${task.quantity}" step="1" required></label>
    <label>本次待判定<input name="hold" type="number" inputmode="numeric" min="0" max="${task.quantity}" step="1" value="0" required></label>
    <p class="site-meta" data-required-count>合计须为 ${task.quantity} 件</p>`:`
    <div class="site-quantity-label"><label for="site-quantity">本次${task.final?'处理':'完成'}数量</label>
      <button type="button" class="site-link" data-action="site-quantity" data-id="max">填入全部</button></div>
    <div class="site-stepper">
      <button type="button" data-action="site-quantity" data-id="-1" aria-label="减少一件">${icon('minus')}</button>
      <input id="site-quantity" inputmode="numeric" aria-describedby="site-quantity-range" name="quantity" type="number" min="1" max="${task.available}" step="1" value="${task.available}" required>
      <button type="button" data-action="site-quantity" data-id="1" aria-label="增加一件">${icon('plus')}</button>
    </div><p id="site-quantity-range" class="site-meta">可填 1 至 ${task.available} 件</p>
    ${task.final?`<label>其中待判定<input name="held" type="number" inputmode="numeric" min="0" max="${task.available}" step="1" value="0" required></label>`:''}`;
  return `<form ${task.demo?'id="report"':''} class="site-report${task.demo?'':' partial-report'}" ${taskAttrs(task)}
    data-available="${task.available}">
    ${fields}
    <output class="site-balance" aria-live="polite"></output>
    <p ${task.demo?'id="report-error"':''} class="fulfillment-error" role="alert"></p>
    <button type="submit" class="site-primary">${icon('send')}提交报工</button>
    <p class="site-meta">${task.final?'待判定件进入订单的质量与异常页。':'本次完成量将转入下道工序。'}</p>
  </form>`;
}

export function refreshBalance(form){
  if(!form)return;
  const {quantity,held,good,hold}=form.elements;
  const available=Number(form.dataset.available);
  const total=quantity?quantity.valueAsNumber:available;
  const pending=(held??hold)?.valueAsNumber??0;
  const output=form.querySelector('output');
  const balance=reportBalance(total,pending,available);
  if(held)held.max=String(Number.isSafeInteger(total)&&total>0?Math.min(total,available):available);
  if(good){
    form.querySelector('[data-required-count]').hidden=Boolean(good.value);
    if(!good.value){output.textContent='';return;}
    if(good.valueAsNumber+pending!==available)balance.error='合格与待判定数量合计应为 '+available+' 件';
  }else{
    form.querySelector('[data-id="-1"]').disabled=total<=1;
    form.querySelector('[data-id="1"]').disabled=total>=available;
  }
  output.dataset.invalid=String(Boolean(balance.error));
  output.textContent=balance.error??(held||hold?
    `本次合格 ${balance.accepted} 件 · 待判定 ${balance.pending} 件`:
    `本次完成 ${balance.accepted} 件 · 剩余可报 ${balance.remaining} 件`);
}
