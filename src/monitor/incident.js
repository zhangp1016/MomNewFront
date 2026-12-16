import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';
import {pendingCases,incidentFrame,selectedCase} from './journal.js';
import {clock} from './timeline.js';
import {formatReading,qualityLabel} from './telemetry.js';

const field=(name,value)=>`<div><span>${name}</span><b>${esc(value??'—')}</b></div>`;
const button=(action,id,label,cls='')=>`<button data-action="monitor-${action}" class="${cls}" data-id="${esc(id)}">${label}</button>`;
export const when=time=>new Date(time).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const eventLabel=s=>s.hasProgramPosition?[s.task.tool,s.stage.block+' '+s.stage.name].filter(Boolean).join(' / '):
  [s.task.order?.id,s.task.operation?.name,s.state].filter(Boolean).join(' · ');

export function renderPending(options){
  const entries=pendingCases(options),entry=entries[0];
  const header=`<div class="monitor-pending-title"><h3>待处理事件</h3><small class="monitor-count">${entries.length}</small>
    ${button('link','events','全部记录'+icon('arrow'))}</div>`;
  if(!entry)return header+`<div class="monitor-empty">${icon('clipboard')}暂无待处理记录</div>`;
  const s=incidentFrame(entry);
  const note=entry.kind==='chip'&&s.values[3]!=null?'触发负载 '+formatReading(s.values[3],3)+'%':entry.category;
  return header+button('case',entry.id,`
    <span class="monitor-pending-name">${icon('warning')}<b>${esc(entry.title)}</b><time>${clock(entry.time)}</time></span>
    <span>${esc(eventLabel(s))}</span>
    <span>${esc(note)} · 待核实</span>
    <span class="monitor-case-open">查看事发时刻 ${icon('forward')}</span>`,'monitor-pending-card');
}

export function evidenceValues(frame){
  const load=frame.values[3],ref=frame.reference?.[3];
  if(load==null||ref==null)return '<p class="monitor-note">缺少对应信号或可比加工阶段，未计算偏差。</p>';
  const delta=Math.round(load-ref);
  return `<div class="monitor-evidence">
    <div><small>触发负载</small><b>${Math.round(load)}%</b></div>
    <div><small>参考负载</small><b>${Math.round(ref)}%</b></div>
    <div><small>差值</small><b>${delta>0?'+':''}${delta}<small> 百分点</small></b></div>
  </div>`;
}
export function stepsOf(entry){
  const rows=entry.closed?entry.steps:[...entry.steps,{label:entry.kind==='break'&&!entry.feedbackAt?'等待独立反馈 · 待现场核实':entry.category==='加工监护'?'待核实刀具及关联工件':'待现场核实'}];
  return `<ol class="monitor-log">${rows.map(row=>`<li>
    ${icon(row.time?'done':'clock')}<div>${esc(row.label)}
    ${row.person?`<small>${esc(row.person)} · ${esc(row.note)}</small>`:''}</div>
    <time title="${row.time?when(row.time):''}">${row.time?clock(row.time):'待处理'}</time></li>`).join('')}</ol>`;
}

export function caseSummary(entry){
  const frame=incidentFrame(entry);
  const guard=entry.category==='加工监护';
  const reference=frame.reference?.[3]!=null&&frame.values[3]!=null;
  const state=entry.feedbackAt?'已收到停止反馈':frame.guard.id==='break'?'请求已记录 · 反馈未知':
    frame.guard.id==='stopped'?'收到停止反馈':guard?'仅预警 · 未请求停机':'演示记录';
  return `<div class="monitor-case-fields">
    ${field('关联订单',frame.task.order?[frame.task.order.id,frame.task.operation?.productName??frame.task.order.name].join(' · '):'无关联订单')}
    ${field('事发阶段',frame.hasProgramPosition?frame.stage.block+' · '+frame.stage.name:frame.task.operation?.name??'未采集')}
    ${guard?field('监护策略','主轴负载样例 · V1.0'):field('事件来源',entry.category)}
    ${frame.task.batchId?field('关联批次',frame.task.batchId):''}
  </div>
  ${guard?`<div class="monitor-case-section"><h3>异常依据</h3><small title="同设备、工序、刀具、关联程序和程序段的单个模拟参考循环">${reference?'同程序段 · 1 个参考样例':'暂无可比样例'}</small></div>${evidenceValues(frame)}`:''}
  <div class="monitor-case-section"><h3>处置进展</h3><small>${state}</small></div>
  ${stepsOf(entry)}`;
}

export function updateIncident({panel,options,selected,history,live}){
  const pending=pendingCases(options);
  const badge=panel.querySelector('.monitor-tabs .monitor-count');
  if(badge){badge.hidden=!pending.length;badge.textContent=pending.length;}
  const list=panel.querySelector('#monitor-pending');
  if(list&&list.dataset.revision!==String(options.journal.revision)){
    list.innerHTML=renderPending(options);list.dataset.revision=String(options.journal.revision);
  }
  if(live.guard.id==='normal'&&pending.some(e=>e.category==='加工监护')){
    const n=pending.filter(e=>e.category==='加工监护').length;
    const mode=panel.querySelector('#monitor-guard-mode');
    mode.textContent=(live.quality==='partial'?'信号不全 · ':'')+n+' 条待核实';mode.dataset.tone='warn';
  }
  if(!options.expanded)return;
  const entry=selectedCase(options);
  const head=panel.querySelector('#monitor-incident-head');
  const title=entry?.title??(history?'历史快照':'当前加工');
  const time=entry?.time??selected.time;
  const key=[entry?.id,options.journal.revision,entry?'':selected.tick,history,selected.revision].join('|');
  if(head.dataset.key===key)return;
  head.dataset.key=key;
  head.innerHTML=`<h2>${icon(entry?'shield':'machine')}${esc(entry?.category??'设备快照')}
    <small data-tone="${entry?entry.closed?'good':'warn':''}">${entry?entry.closed?'已处理':'待现场核实':qualityLabel[selected.quality]}</small></h2>
    <div class="monitor-case-section"><strong data-tone="${entry?'warn':''}">${esc(title)}</strong><time>${when(time)}</time></div>`;
  const frame=entry?incidentFrame(entry):selected;
  const tag=panel.querySelector('#monitor-zoom-label');
  tag.hidden=!frame.task.tool||!frame.available;
  tag.textContent=frame.task.tool??'';
  const body=panel.querySelector('#monitor-incident-body');
  body.innerHTML=(entry?caseSummary(entry):`
    <div class="monitor-case-fields">${field('任务',operationText(frame))}${field('阶段',frame.hasProgramPosition?frame.stage.name:frame.task.operation?.name??'—')}
      ${field('来源','本地演示 · 未连接实机')}${field('设备状态',frame.state)}</div>
    <p class="monitor-note">点击趋势回看历史，或从“异常与质量”定位事件。</p>`)+
    `<div class="monitor-cta">${frame.task.order?button('task',entry?.id??'','查看现场任务'+icon('external')):button('view','inspection','返回巡检')}
      ${entry?button('case-detail',entry.id,(entry.closed?'处置记录':'现场复核')+icon('arrow'),'monitor-primary'):button('link','events','查看事件'+icon('arrow'),'monitor-primary')}</div>`;
}
function operationText(s){
  return s.task.trial?'样件试切':[s.task.order?.id,s.task.operation?.name].filter(Boolean).join(' · ')||'未关联任务';
}
