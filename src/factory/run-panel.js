import {esc,icon} from './ui.js';
import {metricOrder} from '../monitor/telemetry.js';
import {operatingMode} from './measurements.js';
import {atTime,clockAt,dateAt,compareFrames} from './run-trace.js';

const control=(id,name,glyph='',cls='')=>`<button type="button" data-rt="${id}" class="${cls}" aria-label="${name}">${glyph?icon(glyph):''}${cls==='rt-icon'?'':name}</button>`;
const speeds=[.5,1,2,4,8];

export function runPanel({can}){
  return `<div class="rt-panel">
    <section class="rt-main" aria-label="运行时间轴">
      <div class="rt-toolbar">
        <div class="monitor-analysis-modes" role="group" aria-label="运行分析视图">
          <button data-action="monitor-analysis" data-id="trend" aria-pressed="true">运行时间轴</button>
          ${can('tasks.read')?'<button data-action="monitor-analysis" data-id="efficiency" aria-pressed="false">运行效率</button>':''}
        </div>
        <div class="rt-tools">
          <select data-rt-events aria-label="定位事件"><option value="">定位事件</option></select>
          <div class="rt-zoom" role="group" aria-label="时间轴范围">
            ${[30,60,120].map(n=>`<button type="button" data-rt="range" data-seconds="${n}">${n<60?n+' 秒':n/60+' 分钟'}</button>`).join('')}
          </div>
          ${control('history','历史时段','calendar')}
        </div>
      </div>
      <form data-rt-form hidden>
        <label>近 7 天<input type="datetime-local" aria-label="历史采样时间" required step="1"></label>
        ${control('earlier','前 2 分钟','arrow','rt-icon')}
        ${control('later','后 2 分钟','arrow','rt-icon')}
        <button type="submit">查看时段</button>
        ${control('close-date','收起时间选择','close','rt-icon')}
      </form>
      <div class="rt-note" role="status" hidden></div>
      <div class="rt-chart">
        <div class="rt-plot" role="slider" aria-label="运行时间轴，左右方向键逐点查看" tabindex="0"></div>
        <div class="rt-empty" hidden></div>
      </div>
      <div class="rt-player">
        ${control('prev','上一采样点','arrow','rt-icon')}
        ${control('play','播放','play','rt-play')}
        ${control('next','下一采样点','arrow','rt-icon')}
        <select data-rt-rate aria-label="回放速度">${speeds.map(s=>`<option value="${s}" ${s===1?'selected':''}>${s}×</option>`).join('')}</select>
        <input type="range" data-rt-scrub min="0" max="0" value="0" aria-label="回放时间">
        <output data-rt-clock></output>
        ${control('pin','固定对照点','locate')}
        ${control('live','返回实时','reset')}
      </div>
    </section>
    <aside class="rt-inspector" aria-label="时刻快照"></aside>
  </div>`;
}

function program(trace,row,engineering){
  if(!engineering)return `<div class="rt-detail">${icon('program')}<span>无程序查看权限</span></div>`;
  const caption=row.program||'程序号未采集';
  const neighbors=trace.blocks.slice(Math.max(0,row.segment-1),row.segment+2);
  // The neighboring rows describe observed passages, not lines inferred from an NC file.
  const passages=neighbors.filter(b=>b.segment===row.segment||
    (b.valid&&row.program&&b.program===row.program&&b.block));
  return `<div class="rt-program">
    <div class="rt-pair"><strong>${esc(caption)}</strong><small>采集程序段</small></div>
    <div class="rt-blocks">${passages.map(b=>{
      const label=`<time>${clockAt(b.time,trace.subsecond)}</time><b>${esc(b.block||'—')}</b><span>${esc(b.tool||'—')}</span>`;
      return b.segment===row.segment?`<div aria-current="true">${label}</div>`:
        `<button data-rt="segment" data-index="${b.index}" aria-label="定位至 ${esc(b.block)} · ${clockAt(b.time)}">${label}</button>`;
    }).join('')}</div>
    <small>${row.block?'显示各段首次采样时间 · 版本未核实':'未采集执行段号'}</small>
  </div>`;
}

const format=(v,i)=>v==null?'—':i===1?v.toFixed(1):String(Math.round(v*10)/10);
function comparison(a,b,precise){
  const {note,caution,delta}=compareFrames(a,b);
  const target=[a.program,a.block,a.tool].filter(Boolean).join(' · ')||clockAt(a.time,precise);
  return `<section class="rt-comparison">
    <div class="rt-pair"><strong>两点对比</strong>
      <button data-rt="segment" data-index="${a.index}" aria-label="定位对照点 A · ${esc(target)}">${icon('locate')} A · ${esc(target)}</button></div>
    <table><thead><tr><th>参数</th><th>A<br>${clockAt(a.time,precise)}</th>
      <th>B<br>${clockAt(b.time,precise)}</th><th>B − A</th></tr></thead>
      <tbody>${metricOrder.map(i=>{
        const v=delta[i];
        return `<tr><td>${['转速','功率','进给','负载'][i]}</td><td>${format(a.values[i],i)}</td>
          <td>${format(b.values[i],i)}</td><td>${v>0?'+':''}${format(v,i)}</td></tr>`;
      }).join('')}</tbody></table>
    <small class="${caution?'rt-caution':''}">${note} · 负载差为百分点</small>
  </section>`;
}

export function inspectFrame({trace,row,pin,engineering,tasks,live,stale}){
  if(!row)return `<h3>时刻快照</h3><p>暂无采样记录</p>`;
  const ms=clockAt(row.time,trace.subsecond);
  const flags=row.messages;
  const status=row.valid?row.state:row.state==='缺采'?'采集中断':row.state;
  const label=!live?'历史回看':stale?'最近采样':'实时跟随';
  const before=atTime(trace.rows,row.time-8000);
  const compareBefore=before?.valid&&row.valid&&flags.some(e=>e.tone==='danger')&&
    row.time-before.time-8000<Math.min(trace.period,1000);
  return `<div class="rt-snap-head">
    <div class="rt-pair"><h3>时刻快照</h3><span class="rt-source ${live&&!stale?'rt-running':''}">${label}</span></div>
    <div class="rt-pair"><time>${ms}</time><b class="rt-chip ${!row.valid?'rt-gap':row.state==='告警'?'rt-danger':row.state==='运行'?'rt-running':'rt-neutral'}">${status}</b></div>
    <div class="rt-pair"><small>${dateAt(row.time)}${row.seq!=null?' · #'+row.seq:''}</small>
      <small>${row.valid?operatingMode(row.mode):''}</small></div>
  </div>
  ${pin?comparison(pin,row,trace.subsecond):''}
  ${row.valid?program(trace,row,engineering)+`<div class="rt-detail">${icon('wrench')}<div><small>当前刀具</small><b>${esc(row.tool||'未采集')}</b></div>
    ${row.counter!=null?`<div><small>设备计数</small><b>${esc(row.counter)}</b></div>`:''}</div>`:''}
  ${flags.length?flags.map(m=>`<div class="rt-message rt-${m.tone}"><b>${icon(m.tone==='danger'?'warning':'timeline')}${esc(m.label)}</b>
      <span>${row.until?clockAt(trace.rows[row.index-1].time,trace.subsecond)+' 至 '+clockAt(row.until,trace.subsecond)+' 之间未收到采样。':esc(m.detail)}</span>
      ${m.start<row.time?`<button data-rt="start" data-at="${m.start}">定位首个观测点 · ${clockAt(m.start)}${icon('arrow')}</button>`:''}
    </div>`).join('')+(compareBefore&&!pin?control('before','与 8 秒前对比','locate'):''):
    '<div class="rt-none">此采样点没有事件记录</div>'}
  ${tasks?`<div class="rt-related">${flags.some(m=>m.kind==='incident'||m.kind==='feedback')?
    `<button data-action="monitor-link" data-id="guard">查看监护记录${icon('forward')}</button>`:
    row.program?`<button data-action="monitor-link" data-id="program">程序与版本${icon('forward')}</button>`:''}</div>`:''}`;
}
