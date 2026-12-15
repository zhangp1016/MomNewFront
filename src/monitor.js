import { readPreference, savePreference } from './services/local-store.js';
import { icon } from './components/icons.js';
import { blocksFor, motionAt, duration } from './demo-motion.js';
import { escapeHtml, demoProgram, filesFor } from './workflow.js';
import { assignment } from './data.js';
import { taskOwner } from './shop-duty.js';
export function monitorStatus(machine,orders){
  const {order,operation}=assignment(machine.id,orders);
  const executing=operation?.state==='执行中',fault=operation?.state==='异常';
  const active=executing||fault;
  const item=order?.items?.find(item=>item.id===operation.itemId);
  const route=operation?.batchId?order.operations.filter(op=>op.batchId===operation.batchId):order?.operations;
  const batchQuantity=operation?.batchQuantity??order?.quantity;
  const remaining=active?Math.max(0,batchQuantity-operation.done)*2:null;
  const seed=['MO-0248','MO-0249','MO-0250'].includes(order?.id);
  const program=operation?.program??(seed&&machine.kind!=='qc'?demoProgram(order.id,order.operations.indexOf(operation)):null);
  const attachment=program&&order?filesFor(item??order).find(f=>f.kind==='program'&&f.name===program.name&&f.version===program.version):null;
  return {order,operation,route,batchQuantity,processVersion:item?.processVersion??order?.processVersion,program,attachment,operator:active?taskOwner(operation)??'待确认':'—',remaining,executing,fault,source:'本地模拟 · 实际设备未连接'};
}
export function readings(machine,status,tick,paused=false){
  const available=machine.kind!=='qc'&&status.executing&&!paused;
  const phase=tick*.37;
  return [
    {label:'主轴转速',unit:'r/min',value:available?Math.round(2400+85*Math.sin(phase)):0,max:3000},
    {label:'主轴功率',unit:'kW',value:available?(3.6+.22*Math.sin(phase+.7)).toFixed(1):'0.0',max:5},
    {label:'进给速度',unit:'mm/min',value:available?Math.round(320+18*Math.sin(phase+1)):0,max:500},
    {label:'主轴负载',unit:'%',value:available?Math.round(41+5*Math.sin(phase+2)):0,max:100}
  ];
}
const monitorTabs=[
  ['trend','chart','参数趋势'],['joint','layers','联合分析'],['program','program','程序资料'],
  ['events','history','设备事件'],['efficiency','bars','运行效率']
];
const label=value=>escapeHtml(value??'—');

function taskPanel({order,operation,operator,batchQuantity,route,remaining,fault}){
  const progress=(name,done,count)=>`<div class="monitor-progress">
    <span>${name}</span><b>${done} / ${count} 件</b><strong>${Math.round(done/Math.max(1,count)*100)}%</strong>
    <progress aria-label="${name}" value="${done}" max="${count}"></progress></div>`;
  return `<aside class="monitor-card monitor-left" aria-label="当前生产任务">
    <h2>${icon('tasks')}当前生产任务${operation?`<span class="pill" data-state="${label(operation.state)}">${label(operation.state)}</span>`:''}</h2>
    <div class="monitor-eta"><span>预计批次剩余时间</span><strong>${remaining??'—'} <small>分钟</small></strong>
      <div>本次循环 <b id="monitor-elapsed">—</b></div><div>单件剩余 <b id="monitor-cycle-left">—</b></div>
    </div>
    ${order?`<div class="monitor-order">
      <button data-action="operator-order" data-id="${label(order.id)}" aria-label="查看关联订单 ${label(order.id)}">${label(order.id)}${icon('external')}</button>
      <h3>${label(operation.productName??order.name)}</h3>
    </div>
    <dl><dt>当前工序</dt><dd>${label(operation.name)}</dd><dt>操作人员</dt><dd>${label(operator)}</dd></dl>
    ${progress('工序进度',operation.done,batchQuantity)}
    ${progress('订单合格',order.good,order.quantity)}
    ${fault?`<div class="monitor-alarm">${icon('alert')}${label(operation.note||'工序异常待确认')}</div>`:''}
    <details><summary>${icon('process')}工序路线 <small>${route.length} 道</small>${icon('chevron')}</summary>
      <ol class="monitor-route">${route.map(op=>`<li ${op===operation?'aria-current="step"':''}>
        <span>${label(op.name)}</span><small>${label(op.state)}</small></li>`).join('')}</ol>
    </details>`:`<div class="monitor-idle">${icon('clipboard')}<b>暂无生产任务</b><span>任务下达后显示工序与订单进度</span></div>`}
  </aside>`;
}

function modelPanel(machine,options){
  const modes=[['outside','外观'],['inside','加工观察'],['detail','加工特写'],['透视','透视']];
  const parts=[['spindle','主轴'],['table',machine.kind==='lathe'?'工件':'工作台'],['panel','操作面板']];
  return `<section class="monitor-card monitor-center" aria-label="设备三维示意">
    <div class="monitor-scene-title"><h2>${icon('machine')}设备示意</h2><span id="monitor-phase">—</span></div>
    <div class="monitor-parts" role="group" aria-label="选择部件">
      ${parts.map(([id,name])=>`<button data-action="monitor-part" data-id="${id}" aria-pressed="false">${name}</button>`).join('')}
      <span id="monitor-asset-source">内置示意模型</span>
    </div>
    <div id="monitor-model" aria-label="设备三维示意"></div>
    <div id="monitor-part-info" hidden></div>
    <div id="monitor-path-legend" ${options.trajectory&&options.mode!=='outside'?'':'hidden'}>
      <b>示意轨迹</b><span>已走过</span><span>后续路径</span><span>当前点</span>
    </div>
    <div class="monitor-motion-info"><b id="monitor-motion-label">—</b><span>相对位移 <span id="monitor-axis-display">—</span></span></div>
    <div class="monitor-camera">
      <div role="group" aria-label="模型显示模式">
        ${modes.map(([id,name])=>`<button data-action="monitor-mode" data-id="${id}" aria-pressed="${id===options.mode}">${name}</button>`).join('')}
      </div>
      <div role="group" aria-label="镜头与动画">
        <button data-action="monitor-angle">斜视</button><button data-action="monitor-front">正视</button>
        <button data-action="monitor-trajectory" aria-pressed="${!!options.trajectory}">轨迹</button>
        <button data-action="monitor-motion">${icon(options.animationPaused?'play':'pause')}${options.animationPaused?'播放动画':'暂停动画'}</button>
      </div>
    </div>
  </section>`;
}

function telemetryPanel(status,paused,adaptive){
  const {order,program}=status;
  return `<aside class="monitor-card monitor-right" aria-label="设备遥测">
    <h2>${icon('chart')}设备遥测 <small>实时模拟 · 1 秒</small></h2>
    <div id="monitor-readings" class="monitor-metrics"></div>
    <div class="monitor-readout">最近 30 秒统计 <time id="monitor-updated">—</time></div>
    <div class="monitor-simulation">
      <button data-action="monitor-adaptive" aria-pressed="${adaptive}">自适应 · ${adaptive?'开':'关'}</button>
      <button data-action="monitor-stop" ${!status.executing?'disabled title="无执行中的工序"':''}>${icon(paused?'play':'pause')}${paused?'恢复演示':'模拟停机'}</button>
    </div>
    <details><summary>${icon('program')}任务程序 <small id="monitor-version-check">—</small>${icon('chevron')}</summary>
      <dl><dt>程序标识</dt><dd>${label(program?.name??(order?'未关联':null))}</dd>
        <dt>工艺版本</dt><dd>${label(status.processVersion??(program&&order?'A.1（预置）':null))}</dd>
        <dt>程序版本</dt><dd>${label(program?.version)}</dd><dt>设备版本</dt><dd>未采集</dd>
        <dt>模拟版本</dt><dd id="monitor-sim-version">—</dd>
        <dt id="monitor-program-view-mode">实时程序位置</dt><dd id="monitor-current-block">—</dd>
        <dt>执行阶段</dt><dd id="monitor-current-stage">—</dd>
      </dl>
      <progress aria-label="程序演示进度" id="monitor-program-progress" max="100" value="0"></progress>
      <div class="monitor-simulation"><button data-action="monitor-joint">程序与趋势 ${icon('external')}</button>
      <button data-action="monitor-version-scenario" ${program?'':'disabled'}>切换模拟版本</button></div>
    </details>
  </aside>`;
}

export function renderMonitor(machine,status,paused,adaptive,options={}){
  return `<header class="monitor-heading monitor-card">
    <button data-action="monitor-back">${icon('arrow')}返回车间</button>
    <h1 tabindex="-1">${label(machine.name)}<small>${label(machine.id)}</small></h1>
    <span id="monitor-state" class="pill" data-state="${label(machine.runtime)}">${label(machine.runtime)}</span>
    <div class="monitor-header-status">
      <span id="monitor-mode-status">模式 · —</span><span id="monitor-program-state">程序 · —</span>
      <span>${label(status.source)}</span>
    </div>
  </header>
  <div class="monitor-overview">${taskPanel(status)}${modelPanel(machine,options)}${telemetryPanel(status,paused,adaptive)}</div>
  <section class="monitor-card monitor-program" aria-label="监控分析">
    <div class="monitor-bottom-head"><div class="monitor-tabs" role="group" aria-label="分析视图">
      ${monitorTabs.map(([id,glyph,name])=>`<button data-action="monitor-tab" data-id="${id}" aria-pressed="${(options.tab??'joint')===id}">${icon(glyph)}${name}</button>`).join('')}
    </div><button data-action="monitor-expand" aria-expanded="${!!options.expanded}" aria-controls="monitor-bottom-content">${icon(options.expanded?'collapse':'expand')}${options.expanded?'收起':'展开'}</button></div>
    <div id="monitor-bottom-content"></div>
  </section>`;
}

const darkColors=['#5bc7f4','#e9ae62','#a0a8ff','#64d6ab'];
const lightColors=['#1678b5','#a45c12','#6552b8','#168568'];
const palette=()=>globalThis.document?.documentElement.dataset.theme==='light'?lightColors:darkColors;
function shiftKey(machine,time){
  const date=new Date(time), hour=date.getHours();
  if(hour<8)date.setDate(date.getDate()-1);
  return 'workshop-shift-v1:'+machine.id+':'+date.getFullYear()+'-'+(date.getMonth()+1)+'-'+date.getDate()+':'+(hour>=8&&hour<20?'day':'night');
}
function emptyStats(){return {observed:0,cutting:0,preparing:0,paused:0,idle:0,alarm:0,cycles:0};}
function accumulate(stats,sample){
  stats.observed++;
  stats[sample.state==='报警'?'alarm':sample.state==='暂停'?'paused':sample.moving?'cutting':sample.state==='执行中'?'preparing':'idle']++;
  if(sample.state==='执行中'&&sample.cycle===0)stats.cycles++;
}
function shiftStats(machine,sample,options){
  const key=shiftKey(machine,sample.time);
  if(options.shiftKey!==key){
    options.shiftKey=key;
    options.shiftStats=emptyStats();
    try{const saved=JSON.parse(readPreference(key));if(saved&&Object.keys(options.shiftStats).every(k=>Number.isFinite(saved[k])&&saved[k]>=0))options.shiftStats=saved;}catch{}
  }
  accumulate(options.shiftStats,sample);
  options.sessionOnly=!savePreference(key,JSON.stringify(options.shiftStats));
}
function attachmentPreview(status){
  if(!status.attachment)return '<p class="muted">未关联同名同版本程序附件，可在产品库工艺版本内补充。</p>';
  const f=status.attachment;
  let content=f.text;
  if(content==null){
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content),c=>c.charCodeAt(0)));}catch{return '<p class="muted">该附件无法按 UTF-8 文本预览，可在订单资料中下载。</p>';}
  }
  if(content.includes(String.fromCharCode(0)))return '<p class="muted">该附件为非文本格式，请在订单资料中查看。</p>';
  return `<pre class="monitor-file-preview">${escapeHtml(content.slice(0,24000))}</pre>${content.length>24000?'<small>仅预览前 24,000 字符</small>':''}`;
}
function snapshot(machine,status,tick,elapsed,paused){
  const active=status.executing&&!paused;
  const cycle=status.executing?((elapsed%duration)+duration)%duration:0;
  const {stage,pose}=motionAt(machine.kind,cycle);
  const state=status.fault?'报警':!status.executing?'待机':paused?'暂停':'执行中';
  const values=readings(machine,status,tick,!active).map(m=>Number(m.value)*stage.scale);
  return {tick,elapsed,cycle,stage,pose,state,values,time:Date.now(),moving:active&&stage.scale>0,advancing:active};
}
function highlightNc(code){
  return escapeHtml(code).replace(/([GM])([0-9]+)|([XYZFS])(-?[0-9.]+)/g,(match,command,number,axis,value)=>command?'<span class="nc-keyword">'+command+number+'</span>':'<span class="nc-axis">'+axis+'</span><span class="nc-number">'+value+'</span>');
}
function programHtml(status,kind,full=false){
  return `<div class="monitor-program-view ${full?'monitor-program-full':''}"><div class="monitor-program-meta"><strong>${status.program?escapeHtml(status.program.name):'未关联程序'}</strong><span>NC 格式演示 · ${escapeHtml(status.program?.version??'未关联')}</span><label class="nc-follow"><input type="checkbox" id="monitor-follow-code" checked> 自动跟随</label></div><div id="monitor-code">${blocksFor(kind).map(s=>`<div data-block="${s.block}"><code>${s.block}</code><code class="nc-command">${highlightNc(s.code)}</code><small>${s.name}</small></div>`).join('')}</div>${full?`<div class="monitor-file-section"><h3>关联程序附件 · 只读预览</h3>${attachmentPreview(status)}</div>`:''}</div>`;
}
export function renderMonitorBottom(panel,machine,status,options){
  const root=panel.querySelector('#monitor-bottom-content');if(!root)return;
  const colors=palette();
  const chart=`<div class="monitor-trend"><div class="monitor-trend-controls">${readings(machine,status,0).map((m,i)=>`<label style="--metric-color:${colors[i]}"><input type="checkbox" data-monitor-metric="${i}" ${(options.metrics??[0,3]).includes(i)?'checked':''}>${m.label}</label>`).join('')}<label>窗口 <select id="monitor-range">${[30,60,120].map(n=>`<option value="${n}" ${n===options.range?'selected':''}>${n} 秒</option>`).join('')}</select></label><button data-action="monitor-live">${icon("reset")}返回实时</button></div><div class="monitor-replay"><button data-action="monitor-replay-step" data-id="-1" aria-label="上一个采样点">${icon("arrow")}</button><button data-action="monitor-replay-play" id="monitor-replay-play">${icon("play")}回放</button><button data-action="monitor-replay-step" data-id="1" aria-label="下一个采样点">${icon("arrow")}</button><input id="monitor-replay-slider" aria-label="历史回放时间" type="range" min="0" max="1" value="1"><select id="monitor-replay-speed" aria-label="回放速度"><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select><span id="monitor-replay-time">实时</span></div><div class="monitor-chart-wrap"><canvas id="monitor-chart" aria-label="模拟参数趋势"></canvas></div><div id="monitor-history-info"></div></div>`;
  root.innerHTML=options.tab==='efficiency'?'<div class="monitor-efficiency-controls"><label>统计范围 <select id="monitor-efficiency-range"><option value="shift">当前模拟班次</option><option value="session">本次会话</option></select></label></div><div id="monitor-efficiency"></div>':options.tab==='program'?programHtml(status,machine.kind,true):options.tab==='events'?'<div id="monitor-events"></div>':(options.tab??'joint')==='joint'?`<div class="monitor-joint">${chart}${programHtml(status,machine.kind)}</div>`:chart;
}
export function selectReplay(options,step=0){
  const samples=options.samples??[];
  if(!samples.length)return;
  const index=options.selectedTick==null? samples.length-1:Math.max(0,samples.findIndex(s=>s.tick===options.selectedTick));
  options.selectedTick=samples[Math.max(0,Math.min(samples.length-1,index+step))].tick;
}
export function sampleMonitor(machine,status,tick,paused,options={}){
  if(!options.samples){
    options.elapsed=0;
    options.stats=emptyStats();
    options.samples=Array.from({length:120},(_,i)=>({...snapshot(machine,status,tick-120+i,i-120,paused),time:Date.now()-(120-i)*1000}));
  }
  if(options.samples.at(-1)?.tick!==tick){
    if(status.executing&&!paused)options.elapsed++;
    const sample=snapshot(machine,status,tick,options.elapsed,paused);
    options.samples.push(sample);
    accumulate(options.stats,sample);
    shiftStats(machine,sample,options);

    if(options.samples.length>360)options.samples.shift();
  }
  const live=options.samples.at(-1);
  if(options.selectedTick!=null&&!options.samples.some(s=>s.tick===options.selectedTick))options.selectedTick=options.samples[0].tick;
  if(options.replayPlaying&&options.replayAdvance){
    selectReplay(options,options.replaySpeed??1);
    if(options.selectedTick===live.tick)options.replayPlaying=false;
  }
  const history=options.selectedTick!=null;
  const selected=history?options.samples.find(s=>s.tick===options.selectedTick):live;
  options.displaySample=selected;
  return {live,history,selected};
}

export function updateMonitor(panel,machine,status,tick,paused,options={}){
  const {live,history,selected}=sampleMonitor(machine,status,tick,paused,options);
  options.onDisplay?.(selected,history);
  const data=readings(machine,status,tick,paused), colors=palette();
  panel.querySelectorAll('[data-monitor-metric]').forEach(el=>el.parentElement?.style.setProperty('--metric-color',colors[Number(el.dataset.monitorMetric)]));
  const set=(id,value)=>{const el=panel.querySelector('#'+id);if(el)el.textContent=value;};
  set('monitor-state',live.state==='执行中'?'运行':live.state);
  panel.querySelector('#monitor-state').dataset.state=live.state==='执行中'?'运行':live.state==='报警'?'告警':'待机';
  set('monitor-mode-status','模式 · '+(status.executing?'AUTO':'—'));
  set('monitor-program-state','程序 · '+live.state);
  const motion=history?selected:options.frozenSample??selected;
  set('monitor-phase',(history?'历史回放 · ':options.animationPaused?'动画暂停 · ':'实时 · ')+motion.state);
  set('monitor-elapsed',status.executing?live.cycle+' s':'—');
  set('monitor-cycle-left',status.executing?(duration-live.cycle)+' s':'—');
  set('monitor-current-block',status.executing?selected.stage.block:'—');
  set('monitor-program-view-mode',history?'历史程序位置':'实时程序位置');
  set('monitor-current-stage',status.executing?selected.stage.name:'—');
  set('monitor-motion-label',status.executing?motion.stage.block+' · '+motion.stage.name:'暂无加工');
  set('monitor-axis-display',motion.pose.map((v,i)=>['X','Y','Z'][i]+' '+v.toFixed(2)).join(' · '));
  const simulatedVersion=status.program?(options.versionScenario==='mismatch'?'演示旧版本':status.program.version):null;
  set('monitor-sim-version',simulatedVersion??'—');
  set('monitor-version-check',status.program?(options.versionScenario==='mismatch'?'模拟版本差异':'模拟版本一致'):'未关联');
  const verify=panel.querySelector('#monitor-version-check');
  if(verify)verify.className=!status.program?'':options.versionScenario==='mismatch'?'monitor-alarm':'monitor-value';
  panel.querySelector('#monitor-program-progress').value=status.executing?selected.cycle/duration*100:0;
  const box=panel.querySelector('#monitor-readings');
  const recent=options.samples.slice(-30);
  box.innerHTML=data.map((m,i)=>{
    const values=recent.map(s=>s.values[i]);
    const avg=values.reduce((a,b)=>a+b,0)/values.length;
    const peak=Math.max(...values);
    const reference=i===0?2400:i===2?320:null;
    const target=reference===null?'':`模拟参考 ${Math.round(live.moving?reference*live.stage.scale:0)}`;
    const points=values.map((v,j)=>((j*100/Math.max(1,values.length-1)).toFixed(1))+','+(24-23*v/m.max).toFixed(1)).join(' ');
    return `<div><small>${m.label}</small><strong>${live.values[i].toFixed(i===1?1:0)} <em>${m.unit}</em></strong><svg class="metric-spark" viewBox="0 0 100 25" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}" fill="none" stroke="${colors[i]}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg><span class="metric-limits"><span>均值 ${avg.toFixed(i===1?1:0)}</span><span>峰值 ${peak.toFixed(i===1?1:0)}</span></span>${target?'<span>'+target+'</span>':''}</div>`;
  }).join('');
  set('monitor-updated',new Date(live.time).toLocaleTimeString('zh-CN',{hour12:false}));
  panel.querySelectorAll('[data-block]').forEach(el=>el.classList.toggle('current',status.executing&&el.dataset.block===selected.stage.block));
  const codeBox=panel.querySelector('#monitor-code');
  const currentBlock=codeBox?.querySelector('.current');
  const follow=panel.querySelector('#monitor-follow-code');if(follow)follow.checked=options.followCode!==false;
  if(options.followCode!==false&&currentBlock&&(options.lastHighlighted!==selected.stage.block||options.lastCodeBox!==codeBox)){
    const offset=currentBlock.getBoundingClientRect().top-codeBox.getBoundingClientRect().top+codeBox.scrollTop;
    if(offset<codeBox.scrollTop||offset+currentBlock.offsetHeight>codeBox.scrollTop+codeBox.clientHeight)codeBox.scrollTop=Math.max(0,offset-codeBox.clientHeight/2);
  }
  options.lastHighlighted=selected.stage.block;options.lastCodeBox=codeBox;
  const efficiency=panel.querySelector('#monitor-efficiency');
  if(efficiency){
    const selector=panel.querySelector('#monitor-efficiency-range');
    if(selector)selector.value=options.efficiencyRange??'shift';
    const stats=options.efficiencyRange==='session'?options.stats:options.shiftStats??options.stats;
    const entries=[['实际加工',stats.cutting,'#42a88d'],['准备/结束',stats.preparing,'#648eb4'],['暂停',stats.paused,'#d0a45a'],['待机',stats.idle,'#657e98'],['报警',stats.alarm,'#c85c64']];
    efficiency.innerHTML=`<div class="efficiency-label"> ${options.efficiencyRange==='session'?'本次监控会话':'当前模拟班次（08:00–20:00 / 20:00–08:00）'} · 已观测累计 ${stats.observed} 秒 · 完成模拟循环 ${stats.cycles} 次 · 仅累计页面采样时段${options.sessionOnly?" · 本地存储不可用，本次统计仅在本页有效":""}</div><div class="efficiency-bar">${entries.map(([name,value,color])=>`<span style="flex:${value};background:${color}" title="${name} ${value} 秒"></span>`).join('')}</div><div class="efficiency-cards">${entries.map(([name,value,color])=>`<div><small><i style="background:${color}"></i>${name}</small><strong>${value} s</strong></div>`).join('')}<div><small>加工占比</small><strong>${Math.round(stats.cutting/Math.max(1,stats.observed)*100)}%</strong></div></div>`;
  }
  const eventBox=panel.querySelector('#monitor-events');
  if(eventBox){
    const events=options.samples.filter((s,i,a)=>i===0||s.state!==a[i-1].state||s.stage.block!==a[i-1].stage.block).slice(-15).reverse();
    const signature=events.map(s=>s.tick).join(',');
    if(eventBox.dataset.ticks!==signature){
      eventBox.dataset.ticks=signature;
      const focused=document.activeElement?.closest('[data-action="monitor-event"]')?.dataset.id;
      eventBox.innerHTML=events.map(s=>`<div class="monitor-event"><time>${new Date(s.time).toLocaleTimeString('zh-CN')}</time><b>${s.state}</b><span>${s.state==='报警'?escapeHtml(status.operation?.note??'工序异常'):status.executing?s.stage.block+' · '+s.stage.name:'暂无执行任务'}</span><button data-action="monitor-event" data-id="${s.tick}">回溯 ${icon('history')}</button></div>`).join('');
      if(focused)eventBox.querySelector(`[data-id="${focused}"]`)?.focus({preventScroll:true});
    }
  }
  const slider=panel.querySelector('#monitor-replay-slider');
  if(slider){slider.min=String(options.samples[0].tick);slider.max=String(live.tick);slider.value=String(selected.tick);}
  const speed=panel.querySelector('#monitor-replay-speed');if(speed)speed.value=String(options.replaySpeed??1);
  const replay=panel.querySelector('#monitor-replay-play');
  if(replay&&replay.dataset.playing!==String(!!options.replayPlaying)){
    replay.dataset.playing=String(!!options.replayPlaying);
    replay.innerHTML=options.replayPlaying?icon('pause')+'暂停':icon('play')+'回放';
  }
  const backToLive=panel.querySelector('[data-action="monitor-live"]');
  if(backToLive)backToLive.disabled=!history;
  set('monitor-replay-time',history?new Date(selected.time).toLocaleTimeString('zh-CN',{hour12:false}):'实时');
  const chart=panel.querySelector('#monitor-chart'),ctx=chart?.getContext('2d');
  if(!ctx)return live;
  const width=chart.clientWidth,height=chart.clientHeight;
  if(width<100||height<45)return live;
  const ratio=Math.min(window.devicePixelRatio||1,2);
  if(chart.width!==Math.round(width*ratio)||chart.height!==Math.round(height*ratio)){
    chart.width=Math.round(width*ratio);chart.height=Math.round(height*ratio);
  }else ctx.clearRect(0,0,width,height);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  const range=options.range??60;
  const end=selected===live?options.samples.length:Math.min(options.samples.length,Math.max(range,options.samples.indexOf(selected)+Math.ceil(range/2)));
  const samples=options.samples.slice(Math.max(0,end-range),end), metrics=options.metrics??[0,3];
  const light=document.documentElement.dataset.theme==='light';
  const left=38,right=width-12,top=9,bottom=height-30;
  const x=i=>left+i*(right-left)/Math.max(1,samples.length-1);
  ctx.font='11px sans-serif';ctx.fillStyle=light?'#527289':'#96b1c5';
  for(let i=0;i<=4;i++){
    const y=top+(bottom-top)*i/4;ctx.strokeStyle=light?'#adc6d780':'#7890a955';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillText((100-i*25)+'%',0,y+3);
  }
  if(!metrics.length)ctx.fillText('请选择上方的趋势指标',left+8,top+23);
  for(const m of metrics){
    ctx.strokeStyle=colors[m];ctx.lineWidth=2;ctx.beginPath();
    samples.forEach((s,i)=>{const y=bottom-(bottom-top)*s.values[m]/data[m].max;i?ctx.lineTo(x(i),y):ctx.moveTo(x(i),y);});ctx.stroke();
  }
  samples.forEach((s,i)=>{ctx.fillStyle=s.state==='报警'?'#c85c64':s.state==='暂停'?'#d0a45a':s.moving?'#42a88d':'#657e98';ctx.fillRect(x(i),bottom+5,Math.max(2,(right-left)/samples.length+1),6);});
  const index=samples.indexOf(selected);if(index>=0&&history){ctx.strokeStyle='#e9ae62';ctx.beginPath();ctx.moveTo(x(index),top);ctx.lineTo(x(index),bottom+11);ctx.stroke();}
  ctx.fillStyle=light?'#527289':'#96b1c5';ctx.fillText('相对量程 · '+(options.range??60)+'s',left,height-3);ctx.fillText(new Date(samples.at(-1).time).toLocaleTimeString('zh-CN',{hour12:false}),right-65,height-3);
  const show=s=>{set('monitor-history-info',(s===live&&!history?'实时':'历史 '+new Date(s.time).toLocaleTimeString('zh-CN'))+' · '+(status.executing?s.stage.block+' '+s.stage.name:s.state)+' · '+data.map((m,i)=>m.label+' '+s.values[i].toFixed(i===1?1:0)+' '+m.unit).join('  /  '));};
  show(selected);
  const at=e=>samples[Math.max(0,Math.min(samples.length-1,Math.round((e.clientX-chart.getBoundingClientRect().left-left)/(right-left)*(samples.length-1))))];
  chart.onpointermove=e=>show(at(e));chart.onpointerleave=()=>show(selected);
  chart.onclick=e=>{options.selectedTick=at(e).tick;options.replayPlaying=false;options.replayAdvance=false;updateMonitor(panel,machine,status,tick,paused,options);};
  return live;
}
