import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';

export const runtimeStates=['运行','待机','告警','未采集','人工工位'];
const views=[
  ['angle','product','斜视','切换到斜视角度'],
  ['top','top','俯视','从正上方查看'],
  ['reset-view','reset','复位','返回车间全景'],
  ['pan','pan','平移','切换拖动平移和旋转'],
  ['scene-settings','sliders','显示','设置卡片、墙体和画质'],
  ['showcase','play','展示','进入沉浸展示']
];

export function workshopOverview(){
  return `<section class="glass workshop-info" aria-label="车间概况">
    <h1 class="workshop-heading">
      <button data-action="toggle-overview" aria-controls="overview-body" aria-expanded="true">
        一号机加车间<span class="shop-source" title="本地演示数据">演示</span>
        <span id="overview-alerts"></span>${icon('chevron')}
      </button>
    </h1>
    <div id="overview-body">
      <div id="kpis"></div>
      <div id="exceptions"></div>
      <details class="machine-directory">
        <summary>${icon('list')}工位列表${icon('chevron')}</summary>
        <div id="machine-list"></div>
      </details>
    </div>
  </section>`;
}

export function workshopToolbar(){
  return `<footer class="bottom">
    <section class="glass route-strip" id="workshop-route" aria-label="订单工艺路线示意" hidden></section>
    <div class="glass legend workshop-status-filter" role="group" aria-label="按设备状态筛选" id="workshop-status-filter"></div>
    <label class="glass mobile-filter"><select id="mobile-status" aria-label="按设备状态筛选"></select></label>
    <div class="glass tools view-controls" role="group" aria-label="车间视角">
      ${views.map(([action,symbol,label,title])=>`<button data-action="${action}" title="${title}"
        ${action==='scene-settings'?'aria-expanded="false" aria-controls="scene-settings"':''}>${icon(symbol)}<span>${label}</span></button>`).join('')}
    </div>
  </footer>
  <section id="scene-settings" class="glass scene-settings" aria-label="车间显示设置" hidden>
    <header><h2>显示设置</h2><button class="panel-close" aria-label="关闭显示设置" data-action="close-settings">${icon('close')}</button></header>
    <label>设备标签<select id="workshop-density">
      <option value="auto">自动</option><option value="off">隐藏</option><option value="pin">仅编号</option><option value="compact">精简</option>
      <option value="standard">标准</option><option value="detailed">详细</option>
    </select></label>
    <label>渲染画质<select id="workshop-quality">
      <option value="auto">自动</option><option value="standard">标准</option><option value="high">高清</option><option value="performance">流畅</option>
    </select></label>
    <label>显示墙体<input type="checkbox" id="workshop-walls" checked></label>
    <label>辅助设施<input type="checkbox" data-layer="fixtures" checked></label>
    <label>地面标线<input type="checkbox" data-layer="markings" checked></label>
    <label>工艺路线<input type="checkbox" data-layer="route" checked></label>
    <label>演示动画<input type="checkbox" id="workshop-motion" checked></label>
    <p>悬停编号查看任务，点选设备查看详情。高清支持地面反射。流畅画质或系统减弱动态效果时暂停演示动画。</p>
  </section>`;
}

export function machineLabel({machine,order,operation,status,badge,progress}){
  const title=operation?operation.name+' · '+operation.state:'暂无关联任务';
  return `<span class="tag-top"><strong>${esc(machine.id)}</strong>${badge(machine.runtime)}</span>
    ${operation?.note&&machine.runtime==='告警'?`<span class="tag-reason">${esc(operation.note)}</span>`:''}
    <span class="tag-task">${esc(title)}</span>
    <span class="tag-assignee">${status.remaining!==null?esc(status.operator)+' · 约 '+status.remaining+' 分钟':esc(machine.name)}</span>
    ${order?`<span class="tag-order"><span>${esc(order.id)} · ${esc(order.state)}</span><b>${order.percent}%</b></span>${progress(order)}`:
      '<span class="tag-order">未分配订单</span>'}`;
}

export function workshopIssues(machines,assignments){
  const issues=[];
  for(const {id,runtime} of machines){
    const {operation,order}=assignments.get(id)??{};
    const alarm=runtime==='告警',hold=operation?.state==='待判定';
    if(!alarm&&!hold&&operation?.state!=='异常')continue;
    const reason=operation?.note||(hold?(order?.hold?order.hold+' 件待判定':'待判定'):alarm?'设备告警':'工序异常');
    issues.push({id,orderId:order?.id,reason,alarm,hold});
  }
  return issues;
}

export function updateOverview({machines,current,filter,assignments,badge,expanded}){
  const heading=document.querySelector('[data-action=toggle-overview]');
  heading.setAttribute('aria-expanded',String(expanded));
  document.querySelector('#overview-body').hidden=!expanded;
  const exceptions=workshopIssues(machines,assignments);
  const alarms=exceptions.filter(issue=>issue.alarm);
  const taskIssues=exceptions.length-alarms.length;
  heading.setAttribute('aria-label',`${expanded?'收起':'展开'}车间概况，一号机加车间，演示数据，${alarms.length} 台告警`+(taskIssues?'，'+taskIssues+' 个工位待处理':''));
  document.querySelector('#overview-alerts').innerHTML=!expanded&&exceptions.length ? icon('alert')+exceptions.length : '';
  const frozen=current.reduce((n,o)=>n+(o.quality?.frozen??0),0);
  const counts=[
    ['设备与工位',machines.length,'machine'],
    ['执行中工序',current.reduce((n,o)=>n+o.operations.filter(op=>op.state==='执行中').length,0),'play'],
    ['设备告警',alarms.length,'alert'],['待判定件',current.reduce((n,o)=>n+o.hold,0)+frozen,'clipboard']
  ];
  document.querySelector('#kpis').innerHTML=counts.map(([label,value,symbol])=>symbol==='clipboard'?
    `<button data-action="quality-queue" data-kind="clipboard" data-empty="${!value}" title="报工待判定与实测冻结合计，点击查看质量与异常待办"><strong>${value}</strong><span>${label}${icon('forward')}</span></button>`:`<div data-kind="${symbol}" data-empty="${!value}">
    <strong>${value}</strong><span>${label}</span></div>`).join('');
  const filters=['全部',...runtimeStates].map(state=>[state,state==='全部'?machines.length:machines.filter(m=>m.runtime===state).length]);
  document.querySelector('#mobile-status').innerHTML=filters.map(([state,count])=>
    `<option ${state===filter?'selected':''} value="${state}">${state} ${count}</option>`).join('');
  document.querySelector('#workshop-status-filter').innerHTML=filters.map(([state,count])=>{
    return `<button data-action="workshop-filter" data-id="${state}" aria-pressed="${filter===state}">
      <span data-state="${state}">${state}</span><b>${count}</b></button>`;
  }).join('');
  document.querySelector('#exceptions').innerHTML=exceptions.map(({id,orderId,reason,alarm,hold})=>
    `<button data-action="machine" data-id="${esc(id)}" data-hold="${hold&&!alarm}" title="${esc([orderId,reason].filter(Boolean).join(' · '))}">
      ${icon('alert')}<strong>${esc(id)}</strong><span>${esc(reason)}</span>${icon('arrow')}</button>`
  ).join('');
  document.querySelector('#machine-list').innerHTML=machines.filter(m=>filter==='全部'||m.runtime===filter).map(m=>
    `<button data-action="machine" data-id="${esc(m.id)}"><span>${esc(m.id)}</span>${badge(m.runtime)}</button>`).join('')||
      '<p class="muted">当前状态没有工位</p>';
}
