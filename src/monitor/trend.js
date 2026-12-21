import {icon} from '../components/icons.js';
import {metrics,metricOrder} from './telemetry.js';

const rangeChoices=[30,60,120,180,360];

export function trendPanel(options,{pending='',offline=false,focus='',program='',stats=''}={}){
  const observed=options.observed;
  const mode=options.analysis??'trend',joint=mode==='joint',efficiency=mode==='efficiency';
  const modes=options.unified?[['trend','运行时间轴'],['efficiency','运行效率']]:
    [['trend','趋势'],['joint','联合分析'],['efficiency','运行效率']];
  const controls=`<div class="monitor-analysis-modes" role="group" aria-label="运行分析视图">
    ${modes.map(([id,label])=>`<button data-action="monitor-analysis" data-id="${id}" aria-pressed="${mode===id}">${label}</button>`).join('')}
    </div>`;
  if(efficiency)return `<div class="monitor-section"><div class="monitor-section-head">${controls}
    ${offline?'':`<label>统计范围 <select id="monitor-efficiency-range">${options.selectedTick!=null?'<option value="window">回放窗口</option>':''}<option value="shift">当前模拟班次</option><option value="session">本次会话</option></select></label>`}
    </div><div id="monitor-efficiency">${stats}</div></div>`;
  const deep=!!options.expanded;
  const choices=deep||!joint?`<div class="monitor-choices" role="group" aria-label="趋势指标">
    ${metricOrder.map(i=>`<label><input type="checkbox" data-monitor-metric="${i}" ${(options.metrics??[3]).includes(i)?'checked':''}>${metrics[i].label}</label>`).join('')}
  </div>`:'';
  const header=`<div class="monitor-trend-controls">
    ${deep?'<h3>联合时间轴</h3>':''}${controls}${choices}
    <div class="monitor-trend-tools">
      <select id="monitor-range" aria-label="趋势时间窗口">${rangeChoices.map(n=>`<option value="${n}" ${n===(options.range??60)?'selected':''}>${n>=120?n/60+' 分钟':n+' 秒'}</option>`).join('')}</select>
      ${observed?'<button type="button" data-do="open-playback" title="隔离回放">'+icon('history')+'回放联调</button>':
        `<button data-action="monitor-replay-play" id="monitor-replay-play" ${offline?'disabled title="暂无采样可回放"':''}>${icon('play')}回放</button>`}
    </div></div>`;
  const chart=`<div class="monitor-trend">
    <div class="monitor-chart-wrap">
      <canvas id="monitor-chart" aria-label="${observed?'机床采样趋势，缺失数值留空':offline?'参数趋势，未采集':'模拟参数趋势，可点击采样点进入回放，也可使用回放按钮'}"></canvas>
      <div class="monitor-chart-tip" hidden></div>
    </div>
    ${observed?'':`<div class="monitor-replay" ${offline&&deep?'':'hidden'}>
      <button data-action="monitor-replay-step" ${offline?'disabled':''} data-id="-1" aria-label="上一个采样点">${icon('arrow')}</button>
      <input id="monitor-replay-slider" ${offline?'disabled':''} aria-label="历史回放时间" type="range" min="0" max="1" value="1">
      <button data-action="monitor-replay-step" ${offline?'disabled':''} data-id="1" aria-label="下一个采样点">${icon('arrow')}</button>
      <select id="monitor-replay-speed" ${offline?'disabled':''} aria-label="回放速度">${[1,2,4].map(n=>`<option value="${n}">${n}×</option>`).join('')}</select>
      <span id="monitor-replay-time">${offline?'暂无回放':'实时'}</span><button data-action="monitor-live" ${offline?'hidden':''}>${icon('reset')}返回实时</button>
    </div>`}</div>`;
  const meta=deep?`<div class="monitor-focus-bar"><div id="monitor-history-info">${focus}</div>
    <label ${observed?'hidden':''}><input type="checkbox" id="monitor-reference" ${offline?'disabled':options.reference===false?'':'checked'}>参考循环</label>
  </div>`:'';
  const body=`<div class="monitor-analysis">${header}${meta}
    <div class="monitor-analysis-body ${joint?'monitor-joint':''}">${chart}${joint?`<div id="monitor-code-slot">${program}</div>`:''}</div>
    ${!deep&&joint?'<div id="monitor-history-info"></div>':''}</div>`;
  return deep||joint?body:`<div class="monitor-summary">${body}<aside id="monitor-pending">${pending}</aside></div>`;
}
