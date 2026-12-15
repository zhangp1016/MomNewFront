import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';

export const runtimeStates=['运行','待机','告警','未采集','人工工位'];
const views=[
  ['angle','product','斜视','切换到斜视角度'],
  ['top','top','俯视','从正上方查看'],
  ['reset-view','reset','复位','返回车间全景'],
  ['pan','pan','平移','切换拖动平移和旋转'],
  ['scene-settings','sliders','显示','设置卡片、墙体和画质']
];

export function workshopOverview(){
  return `<section class="glass workshop-info" aria-label="车间概况">
    <header class="workshop-heading">
      ${icon('shop')}<h1>一号机加车间</h1>
      <button data-action="toggle-overview" aria-controls="overview-body" aria-expanded="true" aria-label="收起车间概况">${icon('chevron')}</button>
    </header>
    <div id="overview-body">
      <div id="kpis"></div>
      <div class="workshop-status-filter" role="group" aria-label="按设备状态筛选" id="workshop-status-filter"></div>
      <div id="exceptions"></div>
      <details class="machine-directory">
        <summary>${icon('list')}工位列表${icon('chevron')}</summary>
        <div id="machine-list"></div>
      </details>
      <small class="shop-source">本地演示数据</small>
    </div>
  </section>`;
}

export function workshopToolbar(){
  return `<footer class="bottom">
    <div class="glass legend"><span>设备状态</span>${runtimeStates.map(state=>`<span data-state="${state}">${state}</span>`).join('')}</div>
    <div class="glass tools view-controls" role="group" aria-label="车间视角">
      ${views.map(([action,symbol,label,title])=>`<button data-action="${action}" title="${title}"
        ${action==='scene-settings'?'aria-expanded="false" aria-controls="scene-settings"':''}>${icon(symbol)}<span>${label}</span></button>`).join('')}
    </div>
  </footer>
  <section id="scene-settings" class="glass scene-settings" aria-label="车间显示设置" hidden>
    <header><h2>显示设置</h2><button class="panel-close" aria-label="关闭显示设置" data-action="close-settings">${icon('close')}</button></header>
    <label>设备卡片<select id="workshop-density">
      <option value="auto">自动</option><option value="compact">精简</option>
      <option value="standard">标准</option><option value="detailed">详细</option>
    </select></label>
    <label>渲染画质<select id="workshop-quality">
      <option value="auto">自动</option><option value="high">高清</option><option value="performance">流畅</option>
    </select></label>
    <label>显示墙体<input type="checkbox" id="workshop-walls" checked></label>
    <p>自动模式根据视窗和缩放调整卡片。拖动可旋转，滚轮可缩放。</p>
  </section>`;
}

export function machineLabel({machine,order,operation,status,badge,progress}){
  const title=operation?operation.name+' · '+operation.state:'暂无关联任务';
  return `<span class="tag-top"><strong>${esc(machine.id)}</strong>${badge(machine.runtime)}</span>
    <span class="tag-task">${esc(title)}</span>
    <span class="tag-assignee">${status.remaining!==null?esc(status.operator)+' · 约 '+status.remaining+' 分钟':esc(machine.name)}</span>
    ${order?`<span class="tag-order"><span>${esc(order.id)} · ${esc(order.state)}</span><b>${order.percent}%</b></span>${progress(order)}`:
      '<span class="tag-order">未分配订单</span>'}`;
}

export function updateOverview({machines,current,filter,assignments,badge,expanded}){
  const heading=document.querySelector('[data-action=toggle-overview]');
  heading.setAttribute('aria-expanded',String(expanded));
  heading.setAttribute('aria-label',expanded?'收起车间概况':'展开车间概况');
  document.querySelector('#overview-body').hidden=!expanded;
  const alarms=machines.filter(m=>m.runtime==='告警');
  const counts=[
    ['设备与工位',machines.length,'machine'],
    ['执行中工序',current.reduce((n,o)=>n+o.operations.filter(op=>op.state==='执行中').length,0),'play'],
    ['设备告警',alarms.length,'alert'],['待判定件',current.reduce((n,o)=>n+o.hold,0),'clipboard']
  ];
  document.querySelector('#kpis').innerHTML=counts.map(([label,value,symbol])=>`<div data-kind="${symbol}" data-empty="${!value}">
    <span>${icon(symbol)}${label}</span><strong>${value}</strong></div>`).join('');
  document.querySelector('#workshop-status-filter').innerHTML=['全部',...runtimeStates].map(state=>{
    const count=state==='全部'?machines.length:machines.filter(m=>m.runtime===state).length;
    return `<button data-action="workshop-filter" data-id="${state}" aria-pressed="${filter===state}">
      <span data-state="${state}">${state}</span><b>${count}</b></button>`;
  }).join('');
  const exceptions=machines.filter(m=>m.runtime==='告警'||assignments.get(m.id).operation?.state==='待判定');
  document.querySelector('#exceptions').innerHTML=exceptions.map(machine=>{
    const {order,operation}=assignments.get(machine.id);
    return `<button data-action="machine" data-id="${esc(machine.id)}">
      <span>${badge(operation?.state==='待判定'?'待判定':'告警')}<strong>${esc(machine.id)}</strong>${icon('forward')}</span>
      <small>${esc(order?.id??'暂无关联订单')} · ${esc(operation?.note??(order?.hold?order.hold+' 件待判定':'设备告警'))}</small></button>`;
  }).join('');
  document.querySelector('#machine-list').innerHTML=machines.filter(m=>filter==='全部'||m.runtime===filter).map(m=>
    `<button data-action="machine" data-id="${esc(m.id)}"><span>${esc(m.id)}</span>${badge(m.runtime)}</button>`).join('')||
      '<p class="muted">当前状态没有工位</p>';
}
