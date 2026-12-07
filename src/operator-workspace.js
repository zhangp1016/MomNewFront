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
    return {...task,state,group:'waiting',reason};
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
  <div><dt>批次总量</dt><dd>${task.quantity} 件</dd></div><div><dt>${task.index?'上道已转入':'批次可投入'}</dt><dd>${task.upstream} 件</dd></div>
  <div><dt>本工序已报工</dt><dd>${task.op.done} 件</dd></div><div><dt>当前可报工</dt><dd>${task.available} 件</dd></div></dl>`;
const actionButton=(label,action,id='',css='workflow-button')=>
  `<button type="button" class="${css}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const command=(task,label)=>task.demo?actionButton(label,'claim'):
  `<button type="button" class="workflow-button" data-action="production-task" ${taskAttrs(task)}>${label}</button>`;

export function renderOperatorWorkspace({tasks,machines,actor,station,query,selected,report,notice,preview}){
  const stations=machines.filter(machine=>dutyOwner(machine.id)===actor||
    tasks.some(task=>task.op.machine===machine.id&&task.op.operator===actor));
  const visible=tasks.filter(task=>stations.some(machine=>machine.id===task.op.machine)&&
    (!station||task.op.machine===station)&&
    [task.order.id,task.item.name,task.op.name,task.modern?'批次 '+task.batch.number:'',task.op.machine]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const headline=`<header class="site-header"><h1>现场任务</h1><div class="site-toolbar">
    <label>当前人员（演示）<select id="site-actor">${Object.keys(shopWorkers).map(name=>`<option ${name===actor?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
    <label>工位<select id="site-station"><option value="">我的工位</option>
      ${stations.map(machine=>`<option value="${esc(machine.id)}" ${station===machine.id?'selected':''}>${esc(machine.id+' · '+machine.name)}</option>`).join('')}</select></label>
    <label>搜索任务<input id="site-query" type="search" value="${esc(query)}" placeholder="订单号、零件或批次"></label>
    </div><p id="site-notice" role="status">${esc(notice)}</p><p id="task-error" role="alert"></p></header>`;
  const task=visible.find(entry=>entry.key===selected);
  if(task){
    const own=taskOwner(task.op)===actor;
    const canWrite=own&&(task.editable||task.demo);
    const showReport=canWrite&&task.group==='active';
    const files=workFiles(task);
    return `${headline}<article class="site-detail glass">
      ${actionButton('‹ 返回任务列表','site-back')}<h2>${esc(task.item.name+' · '+task.op.name)} <small>${esc(task.group==='ready'?'待开工':task.state)}</small></h2>
      <p class="muted">${esc(task.order.id)}${task.modern?' · 批次 '+task.batch.number:''} · ${esc(task.op.machine)}
        · 当班负责人 ${esc(dutyOwner(task.op.machine)??'未指定')}${task.op.operator?' · 执行人 '+esc(task.op.operator):''}${task.op.startedAt?' · 开工 '+esc(task.op.startedAt):''}</p>
      ${counts(task)}<div class="site-detail-grid"><div>
      <section class="site-panel"><h3>作业资料 <small>工艺版本 ${esc(task.item.processVersion??'未登记')}</small></h3>
      ${files.map((file,index)=>`<div class="site-doc"><span>${esc(documentKinds[file.kind]??'附件')} · <b>${esc(file.name)}</b> <small>${esc(file.version)}</small></span>
        ${actionButton('查看','site-preview',index)}${actionButton('下载','site-download',index)}</div>`).join('')||'<p class="muted">暂无关联作业资料</p>'}
      ${preview}</section>
      <section class="site-panel"><h3>工序流转</h3><ol class="site-route">${task.batch.operations.map((op,index)=>
        `<li ${index===task.index?'aria-current="step"':''}>${esc(op.name)}</li>`).join('')}</ol></section></div>
      <section class="site-panel"><h3>${task.final?'终检报工':'工序报工'}</h3>
      ${showReport?reportForm(task):task.group==='ready'&&canWrite?command(task,'开工'):
        `<p class="muted">${esc(task.reason??(!task.editable&&!task.demo?'预置任务，仅供查看':!own?'当前任务由 '+taskOwner(task.op)+' 执行':task.state))}</p>`}
      ${task.modern&&showReport?`<details class="site-handoff"><summary>交接任务</summary>
        <form id="site-handoff" ${taskAttrs(task)}><label>接班人<select name="successor" required>
          ${Object.keys(shopWorkers).filter(name=>name!==actor).map(name=>`<option>${esc(name)}</option>`).join('')}</select></label>
          <button type="submit" class="workflow-button">确认交接</button><p class="fulfillment-error" role="alert"></p></form></details>`:''}
      ${task.demo&&report.phase==='reported'?actionButton('重置终检演示','reset-report'):''}
      </section></div></article>`;
  }

  function group(name,title){
    const cards=visible.filter(task=>task.group===name);
    const body=cards.map(task=>{
      const canStart=name==='ready'&&taskOwner(task.op)===actor;
      const label=task.group==='active'&&taskOwner(task.op)===actor&&(task.editable||task.demo)?'去报工':'查看任务';
      return `<article class="site-task glass"><div class="site-task-head">
        <div><h3>${esc(task.item.name+' · '+task.op.name)}</h3>
        <p class="muted">${esc(task.order.id)}${task.modern?' · 批次 '+task.batch.number:''} · ${esc(task.op.machine)}
          ${task.op.operator?' · '+esc(task.op.operator):''}</p></div>
        <span class="site-task-state" data-group="${name}">${esc(name==='ready'?'待开工':task.state)}</span></div>
        ${task.reason?`<p class="muted">${esc(task.reason)}</p>`:counts(task)}
        <div class="site-task-actions">${canStart?command(task,'开工'):''}
        ${actionButton(label,'site-open',task.key)}</div></article>`;
    }).join('')||'<p class="muted">暂无任务</p>';
    return name==='done'?`<details class="site-group"><summary>${title} · ${cards.length}</summary>${body}</details>`:
      `<section class="site-group"><h2>${title} <small>${cards.length}</small></h2>${body}</section>`;
  }
  return `${headline}${group('active','进行中')}<div class="site-list-grid">${group('ready','待开工')}${group('waiting','等待中')}</div>${group('done','已完成')}`;
}

function reportForm(task){
  if(task.demo)return `<form id="report" class="site-report">
    <label>本次合格件数<input name="good" type="number" min="0" max="${task.quantity}" step="1" required></label>
    <label>本次待判定<input name="hold" type="number" min="0" max="${task.quantity}" step="1" value="0" required></label>
    <p>合计须为 ${task.quantity} 件。</p><p id="report-error" role="alert"></p><button class="primary">提交报工</button></form>`;
  if(!task.modern)return command(task,'整批完工');
  return `<form class="partial-report site-report" ${taskAttrs(task)}>
    <label>本次${task.final?'处理':'完成'}数量<input name="quantity" type="number" min="1" max="${task.available}" step="1" value="${task.available}" required></label>
    ${task.final?'<label>其中待判定<input name="held" type="number" min="0" step="1" value="0" required></label>':''}
    <p class="muted">本次最多可报 ${task.available} 件。${task.final?'待判定件进入质量与异常。':'完成量将转入下道工序。'}</p>
    <button type="submit" class="primary">提交报工</button><p class="fulfillment-error" role="alert"></p></form>`;
}
