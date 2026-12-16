import {icon} from './components/icons.js';
import {updateIncident} from './monitor/incident.js';
import {duration} from './demo-motion.js';
import {sampleMonitor,statusAt} from './monitor/signals.js';
import {metrics,formatReading,qualityLabel} from './monitor/telemetry.js';
import {heading,modelPanel,taskPanel,telemetryPanel} from './monitor/overview.js';
import {renderAnalysis,updateAnalysis,sparkline,clock} from './monitor/analysis.js';
import {renderProgram,updateProgram} from './monitor/program.js';
import {renderDetails,updateDetails} from './monitor/details.js';

export {monitorStatus,readings,sampleMonitor,selectReplay} from './monitor/signals.js';

export const monitorTabs=[
  ['trend','timeline','运行分析'],['guard','shield','加工监护'],['program','program','程序与版本'],
  ['events','history','异常与质量'],['tools','wrench','刀具与维保'],['archive','category','设备档案']
];
export const stationTabs=[['events','clipboard','检验与质量'],['archive','category','工位档案']];

export function monitorDefaults(machine,tab){
  const tabs=machine.kind==='qc'?stationTabs:monitorTabs;
  const selected=tabs.some(([id])=>id===tab)?tab:tabs[0][0];
  return {tab:selected,analysis:'trend',metrics:[3,1],range:180,expanded:false,mode:'outside',
    animationPaused:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false};
}

export function renderMonitor(machine,status,paused,_adaptive,options={}){
  const tabs=status.manual?stationTabs:monitorTabs;
  return `${heading(machine,status,paused)}
  <div class="monitor-overview">${taskPanel(status)}${modelPanel(machine,options)}${telemetryPanel(status)}</div>
  <div class="monitor-lower">
  <section class="monitor-card monitor-program" aria-label="监控分析">
    <div class="monitor-bottom-head"><div class="monitor-tabs" role="group" aria-label="分析视图">
      ${tabs.map(([id,glyph,name])=>`<button data-action="monitor-tab" data-id="${id}" aria-pressed="${(options.tab??tabs[0][0])===id}">${icon(glyph)}${name}${id==='events'&&!status.manual?'<span class="monitor-count" hidden></span>':''}</button>`).join('')}
    </div><button data-action="monitor-expand" aria-label="展开或收起分析区" aria-expanded="${!!options.expanded}" aria-controls="monitor-bottom-content">${icon(options.expanded?'collapse':'expand')}<span>${options.expanded?'收起':'展开分析'}</span></button></div>
    <div id="monitor-bottom-content"></div>
  </section>
  <aside class="monitor-card monitor-investigation" aria-label="事件详情" hidden>
    <div id="monitor-incident-head"></div>
    <div id="monitor-zoom">
      <svg id="monitor-zoom-guide" aria-hidden="true"><path/><circle r="16"/></svg>
      <span id="monitor-zoom-label" hidden></span>
    </div>
    <div id="monitor-incident-body"></div>
  </aside>
  </div>`;
}
export function renderMonitorBottom(panel,machine,status,options){
  const root=panel.querySelector('#monitor-bottom-content');
  const tab=options.tab??(status.manual?'events':'trend');
  panel.querySelectorAll('[data-action="monitor-tab"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===tab)));
  root.dataset.tab=tab;
  const selected=options.displaySample;
  const shown=options.selectedTick==null?status:statusAt(selected);
  const view=shown.historical?{...options,scenario:selected.guard.id,versionScenario:selected.versionScenario,
    liveDisconnected:options.disconnected,disconnected:selected.quality==='disconnected',profile:selected.profile,versionTime:selected.readbackAt}:options;
  root.innerHTML=tab==='trend'?renderAnalysis(machine,status,options):
    tab==='program'?renderProgram(machine,shown,view):renderDetails(machine,shown,view);
  root.scrollTop=0;
}

export function updateMonitor(panel,machine,status,tick,paused,options={},frameData){
  const {live,history,selected,series}=frameData??sampleMonitor(machine,status,tick,paused,options);
  options.onDisplay?.(selected,history);
  const set=(id,value)=>{
    const el=panel.querySelector('#monitor-'+id);
    if(el&&el.textContent!==value)el.textContent=value;
    return el;
  };
  const state=live.state==='执行中'?'运行':live.state==='报警'?'告警':live.state;
  set('state',state).dataset.state=state;
  const seconds=Math.max(0,Math.floor((live.time-live.since)/1000));
  set('since',status.manual?'':(state==='运行'?'已运行 ':'已持续 ')+(seconds>59?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':seconds+' 秒'));
  set('time',clock(live.time));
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
  set('stage',frame.hasProgramPosition?frame.stage.name:'').hidden=!frame.hasProgramPosition;
  const when=history?'回放 '+clock(frame.time):options.animationPaused&&frame.advancing?'动画暂停':'结构示意';
  const position=frame.hasProgramPosition?frame.stage.block+' · ':'';
  set('phase',position+when).title=frame.hasProgramPosition?'示意动画 '+frame.cycle+' / '+duration+' 秒，不计入报工':'';
  const callout=panel.querySelector('#monitor-callout');
  callout.querySelector('span').textContent=frame.task.tool??'';
  callout.hidden=!!(options.expanded||options.part||!frame.task.tool||!frame.available||options.mode!=='outside'||panel.querySelector('.model-unavailable'));
  if(!status.manual){
    const guard=live.guard;
    set('guard-mode',live.quality==='partial'&&guard.id==='normal'?'信号不全':guard.mode);
    panel.querySelector('.monitor-guard-link').title=live.quality==='partial'?'部分通道不可用 · 仅演示':guard.summary;
    panel.dataset.guard=guard.id;
    panel.querySelector('[data-action="monitor-stop"]').disabled=!status.running||['break','stopped','lost'].includes(guard.id);
    panel.querySelector('[data-action="monitor-trajectory"]').disabled=!frame.hasProgramPosition||!!panel.querySelector('.model-unavailable');
    panel.querySelector('#monitor-path-legend').hidden=!options.trajectory||['outside','panel'].includes(options.mode)||!frame.hasProgramPosition;
    set('updated',!selected.available?selected.lastValid?'最后有效 '+clock(selected.lastValid):qualityLabel[selected.quality]:
      history?'回放 · '+clock(selected.time):selected.quality==='partial'?'部分信号缺失':'模拟采样 · 近 30 秒');
    set('tool',selected.available?selected.task.tool??'未登记':'未采集');
    set('program-state',selected.hasProgramPosition?selected.task.programNumber:!selected.available?'未采集':selected.task.programNumber?'无执行反馈':'未关联');
    const versionBadge=set('version-badge',({content:'内容不同',mismatch:'版本不同',missing:'缺少回读'})[selected.versionScenario]??'版本待核验');
    versionBadge.hidden=!selected.hasProgramPosition;
    versionBadge.dataset.tone=selected.versionScenario==='match'?'':'warn';
    const end=series.indexOf(selected)+1;
    const recent=series.slice(Math.max(0,end-30),end);
    panel.querySelectorAll('[data-action="monitor-metric"]').forEach(button=>{
      const i=Number(button.dataset.id),m=metrics[i];
      button.setAttribute('aria-pressed',String(options.tab==='trend'&&options.analysis!=='efficiency'&&(options.metrics??[3]).includes(i)));
      const values=recent.map(s=>s.values[i]),valid=values.filter(v=>v!=null);
      const precision=m.digits??0;
      const reason=button.querySelector('small');
      reason.hidden=selected.values[i]!=null||!selected.available;
      reason.textContent=qualityLabel[selected.channels[i].quality];
      const value=selected.values[i];
      button.querySelector('strong').textContent=formatReading(value,i);
      button.querySelector('svg').innerHTML=value==null?'':sparkline(values,m.max,i);
      const mean=valid.reduce((sum,v)=>sum+v,0)/Math.max(valid.length,1);
      button.title=value==null?reason.textContent:('近 '+valid.length+' 个有效点 · 均值 '+mean.toFixed(precision)+' · 峰值 '+Math.max(...valid).toFixed(precision)+' '+m.unit+' · 查看趋势');
    });
  }
  const context={panel,machine,status,options,live,history,selected,series};
  if(!status.manual&&options.journal){
    panel.querySelector('#monitor-guard-mode').dataset.tone=live.quality==='partial'?'warn':'';
    updateIncident(context);
  }
  if(options.tab==='program')updateProgram({...context,status:history?statusAt(selected):status,live:selected});
  else if(options.tab==='trend')updateAnalysis(context);
  else updateDetails(context);
  return live;
}
