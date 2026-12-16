import {icon} from '../components/icons.js';
import {metrics,metricOrder,windowStats} from './signals.js';
import {highlightBlock} from './program.js';

import {drawTimeline,palette,clock,chartWindow} from './timeline.js';
import {renderPending} from './incident.js';
import {escapeHtml as esc} from '../workflow.js';
export {clock,stateRuns} from './timeline.js';
const rangeChoices=[30,60,120,180,360];

export function sparkline(values,max,id){
  const peak=Math.max(...values.filter(v=>v!==null));
  const floor=Math.min(...values.filter(v=>v!==null));
  const scale=Math.max(.17*max,peak-floor);
  const offset=Math.max(0,(peak+floor-scale)/2);
  const paths=[];
  let path;
  values.forEach((value,i)=>{
    if(value==null){path=null;return;}
    if(!path){path=[];paths.push(path);}
    path.push([(110*i/Math.max(1,values.length-1)).toFixed(1),(28-24*(value-offset)/scale).toFixed(1)]);
  });
  return `<defs><linearGradient id="spark-${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>`+
    paths.map(p=>`<polygon fill="url(#spark-${id})" points="${p[0][0]},32 ${p.join(' ')} ${p.at(-1)[0]},32"/><polyline points="${p.join(' ')}" stroke="currentColor" fill="none" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`).join('');
}

export function renderAnalysis(machine,status,options){
  const mode=options.analysis??'trend',joint=mode==='joint',efficiency=mode==='efficiency';
  const controls=`<div class="monitor-analysis-modes" role="group" aria-label="运行分析视图">
    ${[['trend','趋势'],['joint','联合分析'],['efficiency','运行效率']].map(([id,label])=>`<button data-action="monitor-analysis" data-id="${id}" aria-pressed="${mode===id}">${label}</button>`).join('')}
    </div>`;
  if(efficiency)return `<div class="monitor-section"><div class="monitor-section-head">${controls}
    <label>统计范围 <select id="monitor-efficiency-range">${options.selectedTick!=null?'<option value="window">回放窗口</option>':''}<option value="shift">当前模拟班次</option><option value="session">本次会话</option></select></label>
    </div><div id="monitor-efficiency"></div></div>`;
  const deep=!!options.expanded;
  const choices=deep||!joint?`<div class="monitor-choices" role="group" aria-label="趋势指标">
    ${metricOrder.map(i=>`<label><input type="checkbox" data-monitor-metric="${i}" ${(options.metrics??[3]).includes(i)?'checked':''}>${metrics[i].label}</label>`).join('')}
  </div>`:'';
  const header=`<div class="monitor-trend-controls">
    ${deep?'<h3>联合时间轴</h3>':''}${controls}${choices}
    <div class="monitor-trend-tools">
      <select id="monitor-range" aria-label="趋势时间窗口">${rangeChoices.map(n=>`<option value="${n}" ${n===(options.range??60)?'selected':''}>${n>=120?n/60+' 分钟':n+' 秒'}</option>`).join('')}</select>
      <button data-action="monitor-replay-play" id="monitor-replay-play">${icon('play')}回放</button>
    </div></div>`;
  const chart=`<div class="monitor-trend">
    <div class="monitor-chart-wrap">
      <canvas id="monitor-chart" aria-label="模拟参数趋势，可点击采样点进入回放，也可使用回放按钮"></canvas>
      <div class="monitor-chart-tip" hidden></div>
    </div>
    <div class="monitor-replay" hidden>
      <button data-action="monitor-replay-step" data-id="-1" aria-label="上一个采样点">${icon('arrow')}</button>
      <input id="monitor-replay-slider" aria-label="历史回放时间" type="range" min="0" max="1" value="1">
      <button data-action="monitor-replay-step" data-id="1" aria-label="下一个采样点">${icon('arrow')}</button>
      <select id="monitor-replay-speed" aria-label="回放速度">${[1,2,4].map(n=>`<option value="${n}">${n}×</option>`).join('')}</select>
      <span id="monitor-replay-time">实时</span><button data-action="monitor-live">${icon('reset')}返回实时</button>
    </div></div>`;
  const meta=deep?`<div class="monitor-focus-bar"><div id="monitor-history-info"></div>
    <label><input type="checkbox" id="monitor-reference" ${options.reference===false?'':'checked'}>参考循环</label>
  </div>`:'';
  const body=`<div class="monitor-analysis">${header}${meta}
    <div class="monitor-analysis-body ${joint?'monitor-joint':''}">${chart}${joint?'<div id="monitor-code-slot"></div>':''}</div>
    ${!deep&&joint?'<div id="monitor-history-info"></div>':''}</div>`;
  return deep||joint?body:`<div class="monitor-summary">${body}<aside id="monitor-pending">${renderPending(options)}</aside></div>`;
}

function efficiency({panel,status,options,history,series,selected}){
  const root=panel.querySelector('#monitor-efficiency');
  if(!status.connected){root.innerHTML='<div class="monitor-empty">没有有效采集记录，无法统计运行效率。</div>';return;}
  const selector=panel.querySelector('#monitor-efficiency-range');
  selector.value=history?options.reviewRange??'window':options.efficiencyRange??'session';
  const session=selector.value==='session',windowed=selector.value==='window';
  const s=windowed?windowStats(chartWindow(series,selected,options.range)):session?options.stats:options.shiftStats??options.stats;
  const scope=windowed?'回放窗口 · 包含模拟片段':session?'本次会话 · 实时累计':'模拟班次 08:00–20:00 / 20:00–08:00 · 实时累计';
  const percent=n=>s.expected?Math.round(n*1000/s.expected)/10+'%':'—';
  const gaps=s.expected-s.observed;
  const segments=[['加工',s.cutting,'#39b991'],['准备与结束',s.preparing,'#648eb4'],['暂停或停止',s.paused,'#d0a45a'],['待机',s.idle,'#8294ab'],['报警',s.alarm,'#cd5a65']];
  const share=s.observed?Math.round(s.cutting/s.observed*100)+'%':'—';
  root.innerHTML=`<div class="monitor-coverage">
      <span>状态覆盖 <b>${percent(s.observed)}</b></span>
      <span>四通道完整 <b>${percent(s.complete)}</b></span>
      <span>部分缺失 <b>${s.observed-s.complete} 秒</b></span>
      <span>状态未知 <b data-tone="${gaps?'warn':''}">${gaps} 秒</b></span>
      <span>有效观测 <b>${s.observed} / ${s.expected} 秒</b></span>
    </div><div class="efficiency-bar">${segments.map(([name,n,c])=>`<span style="flex:${n};background:${c}" title="${name} ${n} 秒"></span>`).join('')}</div>
    <div class="efficiency-cards">${segments.map(([name,n,c])=>`<div><small><i style="background:${c}"></i>${name}</small><strong>${n} s</strong></div>`).join('')}
    <div><small>加工占比</small><strong>${share}</strong></div></div>
    <p>${scope} · 加工占比仅按有效状态计算 · ${s.cycles} 次模拟循环，未计入产量 · 暂停或停止原因待归类 ${s.paused} 秒</p>
    <p>${windowed?'按回放片段内的模拟采样统计。':'只统计打开设备页期间的样本及采样间隙，未观测时间不补算。'}${!windowed&&!session&&options.sessionOnly?'本次统计未保存。':''}</p>
    <p>OEE 暂不可用，尚缺计划生产时间、标准节拍和同一统计时段的产量与合格数。</p>`;
}

export function updateAnalysis(context){
  const {panel,options,selected,series,history}=context;
  if(options.analysis==='efficiency'){efficiency(context);return;}
  const colors=palette().ink;
  const indices=options.metrics??[3];
  panel.querySelectorAll('[data-monitor-metric]').forEach(el=>{
    const i=Number(el.dataset.monitorMetric),pos=indices.indexOf(i);
    el.style.accentColor=colors[i];
    el.parentElement.title=metrics[i].unit+(options.expanded||pos<0?'':indices.length>2?' · 相对量程':pos===0?' · 左轴':' · 右轴');
  });
  const slider=panel.querySelector('#monitor-replay-slider');
  slider.parentElement.hidden=!history&&!options.expanded;
  slider.min=String(series[0].tick);
  slider.max=String(series.at(-1).tick);
  slider.value=String(selected.tick);
  slider.disabled=!context.status.connected;
  slider.setAttribute('aria-valuetext',clock(selected.time));
  for(const button of panel.querySelectorAll('[data-action=monitor-replay-step]')){
    button.disabled=!context.status.connected||selected===(button.dataset.id==='1'?series.at(-1):series[0]);
  }
  panel.querySelector('#monitor-replay-speed').value=String(options.replaySpeed??1);
  const play=panel.querySelector('#monitor-replay-play');
  const range=panel.querySelector('#monitor-range');
  range.title='窗口内最多显示 '+Math.min(options.range+1,series.length)+' 个采样点';
  play.disabled=!context.status.connected||series.length<2;
  if(play.dataset.playing!==String(!!options.replayPlaying)){
    play.dataset.playing=String(!!options.replayPlaying);
    play.innerHTML=options.replayPlaying?icon('pause')+'暂停':icon('play')+'回放';
  }
  panel.querySelector('#monitor-replay-time').textContent=history?clock(selected.time):'实时';
  const info=panel.querySelector('#monitor-history-info');
  if(info){
    const task=selected.task,guard=selected.guard;
    const detail=['chip','break','stopped'].includes(guard.id)?guard.summary:null;
    const fields=[history?'回看 '+clock(selected.time):'实时 '+clock(selected.time),
      selected.hasProgramPosition?task.programNumber+' · 版本未核验':null,
      selected.hasProgramPosition?selected.stage.block+' '+selected.stage.name:selected.state,
      selected.available?task.tool:null,detail];
    info.innerHTML=fields.filter(Boolean).map(item=>`<span>${esc(item)}</span>`).join('');
  }
  highlightBlock(context);
  drawTimeline(context);
}
