import {icon} from './components/icons.js';
import {escapeHtml as esc} from './workflow.js';
import {machines} from './data.js';
import {duration} from './demo-motion.js';
import {metrics,metricOrder,sampleMonitor} from './monitor/signals.js';
import {renderAnalysis,updateAnalysis,sparkline,clock} from './monitor/analysis.js';
import {renderProgram,updateProgram} from './monitor/program.js';
import {renderDetails,updateDetails} from './monitor/details.js';

export {monitorStatus,readings,sampleMonitor,selectReplay} from './monitor/signals.js';

export const monitorTabs=[
  ['trend','timeline','运行分析'],['guard','shield','自适应控制'],['program','program','程序与版本'],
  ['events','history','异常与质量'],['tools','wrench','刀具与维保'],['archive','category','设备档案']
];
export const stationTabs=[['events','clipboard','检验与质量'],['archive','category','工位档案']];

export function monitorDefaults(machine,tab){
  const tabs=machine.kind==='qc'?stationTabs:monitorTabs;
  const selected=tabs.some(([id])=>id===tab)?tab:tabs[0][0];
  return {tab:selected,analysis:'trend',metrics:[3],range:60,expanded:false,mode:'outside',
    animationPaused:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false};
}

function taskPanel({order,operation,operator,batchQuantity,route,remaining,fault,trial,seed,batchId},history=false){
  if(trial)return `<aside class="monitor-card monitor-left" aria-label="历史任务">
    <h2>${icon('history')}历史任务 <small>演示样例</small></h2>
    <div class="monitor-idle">${icon('machine')}<b>样件试切</b>此时段未关联生产订单<br>无历史程序位置和工序进度</div>
  </aside>`;
  const progress=(name,done,count)=>`<div class="monitor-progress">
    <span>${name}</span><b>${done} / ${count} 件</b><strong>${Math.round(done/Math.max(1,count)*100)}%</strong>
    <progress aria-label="${name}" value="${done}" max="${count}"></progress></div>`;
  return `<aside class="monitor-card monitor-left" aria-label="当前生产任务">
    <h2>${icon(history?'history':'tasks')}${history?'历史任务':'生产任务'}${operation?`<span class="pill" data-state="${esc(operation.state)}">${esc(operation.state)}</span>`:''}</h2>
    ${order?`<div class="monitor-order">
      <button data-action="operator-order" data-id="${esc(order.id)}" aria-label="查看关联订单 ${esc(order.id)}">${esc(order.id)}${icon('external')}</button>
      <h3>${esc(operation.productName??order.name)}</h3>
    </div>
    <dl><dt>当前工序</dt><dd>${esc(operation.name)}</dd><dt>操作人员</dt><dd>${esc(operator)}</dd>
    ${batchId?`<dt>生产批次</dt><dd>${esc(batchId)}</dd>`:''}
    ${remaining===null||!seed||fault?'':`<dt data-estimate title="按演示节拍每件 2 分钟估算">预计剩余</dt><dd data-estimate>${remaining} 分钟</dd>`}</dl>
    ${progress('工序完成',operation.done,batchQuantity)}
    ${progress('订单合格',order.good,order.quantity)}
    ${fault?`<button class="monitor-alarm" data-action="monitor-link" data-id="events">${icon('alert')}${esc(operation.note||'工序异常待确认')}${icon('arrow')}</button>`:''}
    <details><summary>${icon('process')}工序路线 <small>${route.length} 道</small>${icon('chevron')}</summary>
      <ol class="monitor-route">${route.map(op=>`<li ${op===operation?'aria-current="step"':''}>
        <span>${esc(op.name)}</span><small>${esc(op.state)}</small></li>`).join('')}</ol>
    </details>`:`<div class="monitor-idle">${icon('clipboard')}<b>暂无生产任务</b><span>任务下达后显示工序与订单进度</span></div>`}
  </aside>`;
}

function modelPanel(machine,options){
  const manual=machine.kind==='qc';
  const modes=manual?[['outside','全貌'],['detail','测量区'],['panel','显示屏']]:
    [['outside','外观'],['inside','加工区'],['detail','特写'],['panel','控制台'],['透视','透视']];
  const parts=[['spindle',machine.kind==='lathe'?'卡盘':'主轴'],['table',machine.kind==='lathe'?'刀塔':'工作台'],['tool','刀具'],['panel','面板']];
  const motionPaused=options.animationPaused;
  return `<section class="monitor-center" aria-label="设备三维示意">
    <div id="monitor-model" aria-label="设备三维示意"></div>
    <div class="monitor-scene-title"><span id="monitor-phase">结构示意</span>
      <div class="monitor-parts" role="group" aria-label="镜头">
        <button data-action="monitor-angle" title="恢复斜视" aria-label="恢复斜视">${icon('product')}</button>
        <button data-action="monitor-front" title="正视" aria-label="正视">${icon('top')}</button>
      </div>
    </div>
    <div id="monitor-part-info" hidden></div>
    <div id="monitor-path-legend" hidden><span>已走过</span><span>后续路径</span><span>当前点</span></div>
    ${manual?'':`<div class="monitor-parts monitor-side" role="group" aria-label="部件与演示">
      ${parts.map(([id,name])=>`<button data-action="monitor-part" data-id="${id}" aria-pressed="false">${name}</button>`).join('')}
      <button data-action="monitor-trajectory" aria-pressed="${!!options.trajectory}">轨迹</button>
      <button data-action="monitor-motion" title="${motionPaused?'播放动画':'暂停动画'}" aria-label="${motionPaused?'播放动画':'暂停动画'}">${icon(motionPaused?'play':'pause')}</button>
    </div>`}
    <div class="monitor-camera" role="group" aria-label="模型显示模式">
      ${modes.map(([id,name])=>`<button data-action="monitor-mode" data-id="${id}" aria-pressed="${id===(options.mode??'outside')}">${name}</button>`).join('')}
    </div>
  </section>`;
}

function telemetryPanel(status,paused){
  if(status.manual)return `<aside class="monitor-card monitor-right monitor-manual">
    <h2>${icon('clipboard')}检验工位<small>人工记录</small></h2>
    <dl><dt>关联工序</dt><dd>${esc(status.operation?.name??'暂无任务')}</dd>
    <dt>任务状态</dt><dd>${esc(status.operation?.state??'—')}</dd>
    <dt>本单合格</dt><dd>${status.order?status.order.good+' 件':'—'}</dd>
    <dt>本单待判定</dt><dd>${status.order?status.order.hold+' 件':'—'}</dd>
    <dt>本工位报工</dt><dd>${status.reports.length} 条</dd></dl>
    <button data-action="operator">${icon('tasks')}现场任务${icon('external')}</button></aside>`;
  return `<aside class="monitor-card monitor-right" aria-label="设备遥测">
    <h2>${icon('sliders')}机床参数 <small id="monitor-updated">模拟采样</small></h2>
    <div id="monitor-readings">${metricOrder.map(i=>{
      const m=metrics[i];
      return `<button type="button" data-action="monitor-metric" data-id="${i}" title="查看${m.label}趋势">
        <span>${m.label}</span><svg class="metric-spark" viewBox="0 0 110 32" preserveAspectRatio="none" aria-hidden="true"></svg>
        <span><strong>—</strong> <em>${m.unit}</em></span></button>`;
    }).join('')}</div>
    <div class="monitor-quick-links">
      <button data-action="monitor-link" data-id="tools">当前刀具 <b id="monitor-tool">—</b>${icon('arrow')}</button>
      <button data-action="monitor-link" data-id="program">执行程序 <b id="monitor-program-state">—</b>${icon('arrow')}</button>
    </div>
    <div class="monitor-simulation"><span id="monitor-cycle">单件循环</span>
      <button data-action="monitor-stop" ${!status.running?'disabled':''}>${icon(paused?'play':'pause')}${paused?'恢复演示':'暂停演示'}</button>
    </div>
  </aside>`;
}

export function renderMonitor(machine,status,paused,_adaptive,options={}){
  const tabs=status.manual?stationTabs:monitorTabs;
  const choices=machines.some(m=>m.id===machine.id)?machines:[machine,...machines];
  return `<header class="monitor-heading monitor-card">
    <h1 tabindex="-1"><label>
      <select id="monitor-machine" aria-label="切换设备或工位">${choices.map(m=>`<option value="${esc(m.id)}" ${m.id===machine.id?'selected':''}>${esc(m.id)} · ${esc(m.name)}</option>`).join('')}</select>
      <strong>${esc(machine.id)}</strong>${icon('chevron')}</label><span>${esc(machine.name)}</span>
    </h1>
    <span class="monitor-state-group"><span id="monitor-state" class="pill" data-state="${esc(machine.runtime)}">${esc(machine.runtime)}</span><small id="monitor-since"></small></span>
    ${status.manual?'':`<button class="monitor-guard-link" data-action="monitor-link" data-id="guard">
      ${icon('shield')}加工监护 <strong id="monitor-guard-mode">—</strong><span id="monitor-guard-signal"></span>${icon('arrow')}</button>`}
    <button id="monitor-history" data-action="monitor-live" hidden>${icon('history')}<span id="monitor-review-time"></span>返回实时</button>
    <span class="monitor-source" title="${esc(status.source)}">演示数据 · 未连接实机</span>
    <button data-action="monitor-back">${icon('arrow')}返回车间</button>
  </header>
  <div class="monitor-overview">${taskPanel(status)}${modelPanel(machine,options)}${telemetryPanel(status,paused)}</div>
  <section class="monitor-card monitor-program" aria-label="监控分析">
    <div class="monitor-bottom-head"><div class="monitor-tabs" role="group" aria-label="分析视图">
      ${tabs.map(([id,glyph,name])=>`<button data-action="monitor-tab" data-id="${id}" aria-pressed="${(options.tab??tabs[0][0])===id}">${icon(glyph)}${name}</button>`).join('')}
    </div><button data-action="monitor-expand" aria-label="展开或收起分析区" aria-expanded="${!!options.expanded}" aria-controls="monitor-bottom-content">${icon(options.expanded?'collapse':'expand')}<span>${options.expanded?'收起':'展开'}</span></button></div>
    <div id="monitor-bottom-content"></div>
  </section>`;
}
export function renderMonitorBottom(panel,machine,status,options){
  const root=panel.querySelector('#monitor-bottom-content');
  const tab=options.tab??(status.manual?'events':'trend');
  panel.querySelectorAll('[data-action="monitor-tab"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===tab)));
  root.dataset.tab=tab;
  root.innerHTML=tab==='trend'?renderAnalysis(machine,status,options):
    tab==='program'?renderProgram(machine,status,options):renderDetails(machine,status,options);
  root.scrollTop=0;
}

export function updateMonitor(panel,machine,status,tick,paused,options={}){
  const {live,history,selected,series}=sampleMonitor(machine,status,tick,paused,options);
  options.onDisplay?.(selected,history);
  const set=(id,value)=>{
    const el=panel.querySelector('#monitor-'+id);
    if(el&&el.textContent!==value)el.textContent=value;
    return el;
  };
  const state=live.state==='执行中'?'运行':live.state==='报警'?'告警':live.state;
  set('state',state).dataset.state=state;
  const seconds=Math.max(0,Math.floor((live.time-live.since)/1000));
  set('since',status.manual?'':(seconds>59?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':seconds+' 秒'));
  const shown=history?selected.task:status;
  const taskKey=[history,shown.trial,shown.order?.id,shown.operation?.name,shown.operation?.state,
    shown.operation?.done,shown.order?.good,shown.batchId].join('/');
  if(options.taskKey!==taskKey){
    if(options.taskKey)panel.querySelector('.monitor-left').outerHTML=taskPanel(shown,history);
    options.taskKey=taskKey;
  }
  panel.querySelectorAll('[data-estimate]').forEach(el=>{el.hidden=!selected.advancing;});
  const review=panel.querySelector('#monitor-history');
  review.hidden=!history;
  if(history)set('review-time','回放 '+clock(selected.time));
  panel.dataset.replay=String(history);
  const frame=history?selected:options.frozenSample??selected;
  const when=history?'回放 '+clock(frame.time):options.animationPaused&&frame.advancing?'动画暂停':'结构示意';
  set('phase',when+(frame.hasProgramPosition?' · '+frame.stage.block+' '+frame.stage.name:''));
  if(!status.manual){
    const guard=live.guard;
    set('guard-mode',guard.mode);
    set('guard-signal',guard.summary);
    panel.querySelector('.monitor-guard-link').title=guard.summary;
    panel.dataset.guard=guard.id;
    panel.querySelector('[data-action="monitor-stop"]').disabled=!status.running||['break','stopped','lost'].includes(guard.id);
    panel.querySelector('[data-action="monitor-trajectory"]').disabled=!frame.hasProgramPosition||!!panel.querySelector('.model-unavailable');
    panel.querySelector('#monitor-path-legend').hidden=!options.trajectory||['outside','panel'].includes(options.mode)||!frame.hasProgramPosition;
    set('updated',!selected.available?selected.lastValid?'最后有效 '+clock(selected.lastValid):'无有效采样':(history?'回放 · ':'模拟 · ')+clock(selected.time));
    set('tool',selected.available?selected.task.tool??'未登记':'未采集');
    set('program-state',selected.hasProgramPosition?selected.task.programNumber:!selected.available?'未采集':selected.task.programNumber?'无执行反馈':'未关联');
    set('cycle',selected.hasProgramPosition?'单件循环 '+selected.cycle+' / '+duration+' s':selected.state==='待核实'?'停止状态未知':selected.available?'暂无运行循环':'无有效采样');
    const end=series.indexOf(selected)+1;
    const recent=series.slice(Math.max(0,end-30),end);
    panel.querySelectorAll('[data-action="monitor-metric"]').forEach(button=>{
      const i=Number(button.dataset.id),m=metrics[i];
      button.setAttribute('aria-pressed',String(options.tab==='trend'&&options.analysis!=='efficiency'&&(options.metrics??[3]).includes(i)));
      const values=recent.map(s=>s.values[i]),valid=values.filter(v=>v!=null);
      const precision=m.digits??0;
      const value=selected.values[i];
      button.querySelector('strong').textContent=value==null?'—':value.toFixed(precision);
      button.querySelector('svg').innerHTML=value==null?'':sparkline(values,m.max,i);
      const mean=valid.reduce((sum,v)=>sum+v,0)/Math.max(valid.length,1);
      button.title=value==null?'无有效采样':('近 '+valid.length+' 个有效点 · 均值 '+mean.toFixed(precision)+' · 峰值 '+Math.max(...valid).toFixed(precision)+' '+m.unit+' · 查看趋势');
    });
  }
  const context={panel,machine,status,options,live,history,selected,series};
  if(options.tab==='program')updateProgram(context);
  else if(options.tab==='trend')updateAnalysis(context);
  else updateDetails(context);
  return live;
}
