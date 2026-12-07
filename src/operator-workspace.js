import { availableAt, occupiesStation } from './order-fulfillment.js';
import { dutyOwner, shopWorkers, taskOwner } from './shop-duty.js';
import { escapeHtml as esc, filesFor, demoProgram } from './workflow.js';
import { documentKinds } from './product-docs.js';

export function shopTasks(current,editableIds,demoOrder,report){
  const tasks=current.flatMap(order=>{
    if(!order.items&&order.lifecycle&&order.lifecycle!=='已发布') return [];
    const lines=order.items??[{...order,batches:[order]}];
    return lines.flatMap(item=>item.batches.filter(batch=>!order.items||batch.released).flatMap(batch=>
      batch.operations.flatMap((op,index)=>{
        if(!op.machine) return [];
        const demo=order.id===demoOrder.id&&op.machine==='QC-01';
        const modern=Boolean(order.items);
        const editable=editableIds.has(order.id)&&(modern||order.lifecycle==='已发布');
        const viewedOp=demo?{...op,operator:report.operator,done:report.phase==='reported'?demoOrder.batch:0}:op;
        const quantity=demo?demoOrder.batch:batch.quantity;
        const available=demo?quantity-viewedOp.done:availableAt(batch,index);
        return [{key:[order.id,item.id,batch.id,index].join(':'),order,item,batch,op:viewedOp,index,modern,demo,editable,quantity,
          final:index===batch.operations.length-1,available,
          upstream:demo?quantity:index?batch.operations[index-1].done:quantity}];
      })));
  });
  const occupied=new Map();
  for(const task of tasks){
    if(occupiesStation({...task.op,batchId:task.modern?task.batch.id:undefined})&&!occupied.has(task.op.machine)){
      occupied.set(task.op.machine,task);
    }
  }
  return tasks.map(task=>{
    const {op,demo,editable,available}=task;
    const blocker=occupied.get(op.machine);
    const busy=blocker&&blocker!==task;
    const state=demo?{ready:'待领',claimed:'执行中',reported:report.hold?'待判定':'已完成'}[report.phase]:op.state;
    if(state==='执行中') return {...task,state,group:'active'};
    if(state==='已完成') return {...task,state,group:'done'};
    if((editable||demo)&&['待领','待安排'].includes(state)&&available>0&&!busy) return {...task,state,group:'ready'};
    const reason=state==='待判定'?'等待质量判定':state==='异常'?op.note??'工序异常待处理':
      ['待流转','待发布'].includes(state)||!available?'上道工序暂未转入':
      busy?'工位占用 · '+blocker.order.id+' · '+blocker.op.name:
      !editable&&!demo?'预置任务，仅供查看':'等待安排';
    return {...task,state,group:'waiting',reason,statusLabel:busy&&state==='待安排'&&available>0?'工位占用':undefined};
  });
}

export function workFiles(task){
  const {op,item,order,index,modern}=task;
  const source=modern?item:order;
  const program=op.program??(!modern&&['MO-0248','MO-0249','MO-0250'].includes(order.id)?demoProgram(order.id,index):null);
  return filesFor(source).filter(file=>file.kind!=='program'||(program&&program.name===file.name&&program.version===file.version));
}

const taskAttrs=task=>`data-id="${esc(task.order.id)}" data-item="${task.modern?esc(task.item.id):''}" data-batch="${task.modern?esc(task.batch.id):''}"
  data-step="${task.index}" data-state="${esc(task.state)}" data-done="${task.op.done}"`;
const counts=task=>`<dl class="site-counts">
  <div><dt>批次总量</dt><dd>${task.quantity} <small>件</small></dd></div>
  <div><dt>${task.index?'上道已转入':'批次可投入'}</dt><dd>${task.upstream} <small>件</small></dd></div>
  <div><dt>本工序已报工</dt><dd>${task.op.done} <small>件</small></dd></div>
  <div><dt>当前可报工</dt><dd>${task.available} <small>件</small></dd></div></dl>`;
const actionButton=(label,action,id='',css='workflow-button')=>
  `<button type="button" class="${css}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const command=(task,label)=>task.demo?actionButton(label,'claim',task.key,'site-primary'):
  `<button type="button" class="site-primary" data-action="production-task" data-task-key="${esc(task.key)}" ${taskAttrs(task)}>${label}</button>`;

const canOperate=(task,actor)=>taskOwner(task.op)===actor&&(task.editable||task.demo);
const taskState=task=>({active:'进行中',ready:'待开工'}[task.group]??task.statusLabel??task.state);
const statusBadge=task=>`<span class="site-task-state" data-group="${task.group}">${esc(taskState(task))}</span>`;
const taskTitle=task=>esc(task.item.name+' · '+task.op.name);
const taskMeta=(task,leading=task.order.id)=>`${esc(leading)}${task.modern?' · 批次 '+esc(task.batch.number):''} · ${esc(task.op.machine)}`;

export function renderOperatorWorkspace({tasks,machines,actor,station,query,selected,report,notice,preview,doneOpen=true}){
  const stations=machines.filter(machine=>dutyOwner(machine.id)===actor||
    tasks.some(task=>task.op.machine===machine.id&&task.op.operator===actor));
  const assignedStations=stations.filter(machine=>dutyOwner(machine.id)===actor);
  const visible=tasks.filter(task=>stations.some(machine=>machine.id===task.op.machine)&&
    (!station||task.op.machine===station)&&
    [task.order.id,task.item.name,task.op.name,task.modern?'批次 '+task.batch.number:'',task.op.machine]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const task=visible.find(entry=>entry.key===selected);
  const headline=`<header class="site-header">
    <div class="site-heading"><h1>现场任务</h1>${task?'':`<div class="site-identity">
      <div><strong>${esc(actor)}</strong> <span class="site-role">现场操作员</span>
        <p>负责工位 ${esc(assignedStations.map(machine=>machine.id).join('、')||'未分配')}</p></div>
      <label class="site-actor">切换演示人员
        <select id="site-actor">${Object.keys(shopWorkers).map(name=>`<option ${name===actor?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
      </div>`}</div>
    ${task?`<dl class="site-context">
      <div><dt>工位</dt><dd>${esc(task.op.machine)}</dd></div><div><dt>工序</dt><dd>${esc(task.op.name)}</dd></div>
      <div><dt>订单</dt><dd>${esc(task.order.id)}</dd></div></dl>`:`<div class="site-toolbar">
      <label class="site-station"><span>工位</span><select id="site-station"><option value="">我的工位</option>
        ${stations.map(machine=>`<option value="${esc(machine.id)}" ${station===machine.id?'selected':''}>${esc(machine.id+' · '+machine.name)}</option>`).join('')}</select></label>
      <label class="site-search"><span aria-hidden="true" class="site-search-icon"></span>
        <input id="site-query" type="search" aria-label="搜索任务" value="${esc(query)}" placeholder="搜索订单号、零件或批次"></label></div>`}
    <p id="site-notice" role="status">${esc(notice)}</p><p id="task-error" role="alert"></p></header>`;
  if(task) return headline+taskDetail(task,actor,report,preview);

  function group(name,title){
    const cards=visible.filter(task=>task.group===name);
    const body=cards.map(task=>{
      const active=name==='active';
      const canWrite=canOperate(task,actor);
      const label=active&&canWrite?'去报工':'查看任务';
      return `<article class="site-task" data-group="${name}">
        <div class="site-task-body"><div class="site-task-head">
          <h3>${active?taskTitle(task):esc(task.order.id+' · '+task.item.name)}</h3>${statusBadge(task)}</div>
          <p class="site-meta">${active?taskMeta(task):taskMeta(task,task.op.name)}
            ${task.op.operator?' · '+esc(task.op.operator):''}${active&&!task.editable&&!task.demo?' · 只读示例':''}</p>
          ${active?counts(task):task.reason?`<p class="site-wait">${esc(task.reason)}</p>`:''}
          ${name==='done'?`<p class="site-complete-quantity">已报工 <strong>${task.op.done} / ${task.quantity}</strong> 件</p>`:''}
        </div><div class="site-task-actions">
          ${name==='ready'&&canWrite?command(task,'开工'):''}
          ${actionButton(label,'site-open',task.key,active?'site-primary':'site-link')}
          ${active?actionButton('作业资料','site-docs',task.key,'site-link'):''}</div>
      </article>`;
    }).join('');
    if(name==='done')return `<details class="site-group site-done" ${doneOpen?'open':''}><summary>${title} <small>${cards.length}</small></summary>
      <div class="site-group-body">${body||'<p class="site-empty">暂无已完成任务</p>'}</div></details>`;
    const empty=query.trim()?'没有匹配的任务':{active:'当前没有进行中的任务',ready:'当前无可开工任务',waiting:'当前没有等待任务'}[name];
    return `<section class="site-group" data-group="${name}"><h2>${title} <small>${cards.length}</small></h2>
      <div class="site-group-body">${body||`<p class="site-empty">${empty}</p>`}</div></section>`;
  }
  return `${headline}${group('active','进行中')}<div class="site-list-grid">${group('ready','待开工')}${group('waiting','等待中')}</div>${group('done','已完成')}`;
}

function taskDetail(task,actor,report,preview){
  const canWrite=canOperate(task,actor);
  const showReport=canWrite&&task.group==='active';
  const files=workFiles(task);
  return `<article class="site-detail">
    ${actionButton('‹ 返回任务列表','site-back','','site-link')}
    <div class="site-task-head"><h2 id="site-task-title" tabindex="-1">${taskTitle(task)}</h2>${statusBadge(task)}</div>
    <p class="site-meta">${taskMeta(task)} · 当班负责人 ${esc(dutyOwner(task.op.machine)??'未指定')}
      ${task.op.operator?' · 执行人 '+esc(task.op.operator):''}${task.op.startedAt?' · 开工 '+esc(task.op.startedAt):''}</p>
    ${counts(task)}<div class="site-detail-grid"><div class="site-detail-stack">
    <section class="site-panel" id="site-documents" tabindex="-1"><h3>作业资料 <small>工艺版本 <b>${esc(task.item.processVersion??'未登记')}</b></small></h3>
      <div class="site-panel-body">${files.length?`<div class="site-docs">${files.map((file,index)=>{
        const format=file.name.split('.').at(-1).toUpperCase();
        return `<div class="site-doc"><span class="site-file-icon" aria-hidden="true">${esc(format.slice(0,4))}</span>
          <span class="site-file-name"><small>${esc(documentKinds[file.kind]??'附件')}</small><b>${esc(file.name)}</b></span>
          ${actionButton('查看','site-preview',index)}${actionButton('下载','site-download',index,'site-link')}</div>`;
      }).join('')}</div>`:'<p class="site-empty">暂无关联作业资料</p>'}
      ${preview}</div></section>
    <section class="site-panel"><h3>工序流转</h3><div class="site-panel-body"><ol class="site-route">${task.batch.operations.map((op,index)=>
      `<li ${index===task.index?'aria-current="step"':''}>${esc(op.name)}</li>`).join('')}</ol></div></section></div>
    <section class="site-panel"><h3>${task.group==='done'?'报工结果':task.final?'终检报工':task.modern?'部分报工':'工序报工'}</h3><div class="site-panel-body">
    ${showReport?reportForm(task):task.group==='ready'&&canWrite?command(task,'开工'):
      task.group==='done'?`<p class="site-complete-quantity">已报工 <strong>${task.op.done} / ${task.quantity}</strong> 件</p>`:
      `<p class="site-empty">${esc(task.reason??(!task.editable&&!task.demo?'预置任务，仅供查看':!canWrite?'当前任务由 '+taskOwner(task.op)+' 执行':taskState(task)))}</p>`}
    ${task.modern&&showReport?`<details class="site-handoff"><summary>交接任务</summary>
      <form id="site-handoff" ${taskAttrs(task)}><label>接班人<select name="successor" required>
        ${Object.keys(shopWorkers).filter(name=>name!==actor).map(name=>`<option>${esc(name)}</option>`).join('')}</select></label>
        <button type="submit" class="workflow-button">确认交接</button><p class="fulfillment-error" role="alert"></p></form></details>`:''}
    ${task.demo&&report.phase==='reported'?actionButton('重置终检演示','reset-report'):''}
    </div></section></div></article>`;
}

function reportForm(task){
  if(task.demo)return `<form id="report" class="site-report">
    <label>本次合格件数<input name="good" type="number" min="0" max="${task.quantity}" step="1" required></label>
    <label>本次待判定<input name="hold" type="number" min="0" max="${task.quantity}" step="1" value="0" required></label>
    <p class="site-meta">合计须为 ${task.quantity} 件。</p><p id="report-error" role="alert"></p><button class="site-primary">提交报工</button></form>`;
  if(!task.modern)return command(task,'整批完工');
  return `<form class="partial-report site-report" ${taskAttrs(task)}>
    <label for="site-quantity">本次${task.final?'处理':'完成'}数量</label>
    <div class="site-stepper">
      <button type="button" data-action="site-quantity" data-id="-1" aria-label="减少一件">−</button>
      <input id="site-quantity" aria-describedby="site-quantity-range" name="quantity" type="number" min="1" max="${task.available}" step="1" value="${task.available}" required>
      <button type="button" data-action="site-quantity" data-id="1" aria-label="增加一件">+</button><span>件</span>
    </div><p id="site-quantity-range" class="site-meta">可填 1–${task.available} 件</p>
    ${task.final?'<label>其中待判定<input name="held" type="number" min="0" step="1" value="0" required></label>':''}
    <button type="submit" class="site-primary">提交报工</button><p class="fulfillment-error" role="alert"></p>
    <p class="site-meta">${task.final?'待判定件进入质量与异常。':'本次完成量将转入下道工序。'}</p></form>`;
}
