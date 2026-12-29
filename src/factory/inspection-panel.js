import {formatReading,metricOrder,metrics} from '../monitor/telemetry.js';
import {actions,pending} from './guard-policy.js';
import {monitorKinds,observationTime,operatingMode,timeLabel,valuesOf} from './measurements.js';
import {dateAt,makeTrace,sampleOf,sampleTarget} from './run-trace.js';
import {esc,icon} from './ui.js';

// Hold the first reading as the reference when switching the comparison signal.
export function toggleMetric(selected,id){
  if(!selected.includes(id))return [selected[0],id];
  return selected.length===1?selected:selected.filter(i=>i!==id);
}

export const stateName={open:'待复核',requested:'待现场核验',verified:'已核验 · 待归档',closed:'已归档'};
const alertName={breakage:'疑似断刀',chipping:'疑似崩刃',overload:'持续过载',wear:'磨损趋势'};
export const reviewLink=(id,label)=>`<button type="button" data-action="monitor-link" data-id="guard" data-record="${esc(id)}">${esc(label)}${icon('arrow')}</button>`;

// A human decision is time-sensitive. A case pending field verification or archival is not.
export function requestFor(info){
  const {guard,incidents=[]}=info.observations||{};
  if(info.station.quality!=='valid'||!guard?.ready)return;
  return guard.runs.find(run=>pending(run)&&!run.disarmed&&run.mode==='manual'&&['hold','stop'].includes(run.action)&&
    run.deadline>observationTime(info.observations)&&!incidents.some(item=>item.ref===run.id&&
      (['verified','closed'].includes(item.state)||item.events?.some(e=>e.action==='verify'))));
}

export function reviewQueue(info){
  const request=requestFor(info);
  const open=(info.observations?.incidents||[]).filter(item=>item.state!=='closed');
  const items=open.filter(item=>!request||item.ref!==request.id);
  const count=Math.max(open.length,info.station.openCases||0)-(open.length-items.length);
  return {count,item:items.find(item=>item.state!=='verified')||items[0]};
}

function notice(info,canRead){
  const {station,observations,sample}=info;
  if(!observations&&station.quality!=='stale')return '';
  if(!sample){
    const stale=station.quality==='stale',offline=station.quality==='offline';
    const reason=offline?'采集通道离线':stale?'采集中断':station.capturedAt?'采样状态未知':'等待首次采样';
    return `<div class="ip-warning" data-kind="missing">${icon('warning')}<span>${reason}</span>
      ${stale&&station.capturedAt?'<time data-ip-age></time>':''}</div>`;
  }
  const alarm=sample.alarm|| (sample.state==='alarm'?'未提供报警内容':'');
  const first=alarm&&makeTrace(observations,false).rows.at(-1)?.messages.find(m=>m.kind==='alarm')?.start;
  const request=canRead&&requestFor(info);
  const incident=canRead&&sample.incident;
  const recorded=incident&&observations.incidents?.some(item=>item.ref===incident.ref);
  return (alarm?`<div class="ip-warning" data-live-alarm>${icon('alert')}<span>数控报警 · ${esc(alarm)}</span>
      <time title="当前采样窗口内连续报警的首次记录">${timeLabel(first||sample.capturedAt)}</time></div>`:'')+
    (request?`<div class="ip-warning" data-kind="request">${icon('shield')}<span><b>${alertName[request.kind]||'监护异常'} · 待确认</b>
      <small>${actions[request.action]}未发送 · 剩 <time data-mg-remaining="${request.deadline}">${Math.ceil((request.deadline-observationTime(observations))/1000)}</time> 秒</small></span>
      ${reviewLink(request.id,'查看请求')}</div>`:
    incident&&!recorded?`<div class="ip-warning" data-kind="incident">${icon('shield')}<span>${monitorKinds[incident.category]||'监护异常'}</span>
      ${reviewLink(incident.ref,'查看记录')}</div>`:'');
}

export function livePanel(ctx,info,options){
  const tasks=ctx.can('tasks.read'),engineering=ctx.can('engineering.read');
  const field=(label,id,tab)=>`<div><span>${label}</span>${tab&&tasks?
    `<button type="button" data-action="monitor-link" data-id="${tab}" aria-label="查看${label}"><b id="${id}">—</b>${icon('arrow')}</button>`:
    `<b id="${id}">—</b>`}</div>`;
  const selected=options.tab==='trend'&&options.analysis==='trend'?options.inspectionMetrics:[];
  return `<aside class="monitor-card monitor-right ip-live" aria-label="机床实况">
    <h2>${icon('sliders')}机床实况<small id="monitor-updated"></small></h2>
    <div class="ip-alerts" role="status">${notice(info,tasks)}</div>
    <div class="ip-context">
      ${field('运行模式','ip-mode')}${field('当前刀具','monitor-tool',info.sample?.tool&&'tools')}
      ${engineering?field('执行程序','monitor-program-state',info.sample?.program&&'program')+field('程序段','ip-block'):''}
    </div>
    <div class="ip-caption"><b>实时读数</b><small>勾选查看趋势 · 最多 2 项</small></div>
    <div id="monitor-readings" role="group" aria-label="选择一至两项运行趋势">${metricOrder.map(i=>{
      const m=metrics[i];
      return `<button type="button" data-action="monitor-metric" data-id="${i}" aria-pressed="${selected.includes(i)}" class="rt-signal-${i}">
        <span>${m.label}<i aria-hidden="true">${icon('check')}</i></span>
        <span><strong>—</strong> <em>${m.unit}</em></span></button>`;
    }).join('')}</div>
  </aside>`;
}

export function paintLive(panel,info){
  const card=panel.querySelector('.ip-live');
  if(!card)return;
  const {station,sample}=info;
  const set=(selector,text)=>{
    const el=card.querySelector(selector);
    if(el&&el.textContent!==text)el.textContent=text;
  };
  const stamp=sample?.capturedAt||station.capturedAt;
  set('#monitor-updated',stamp?(sample?'采样 ':'末次 ')+timeLabel(stamp):'');
  if(station.quality==='stale'&&stamp){
    const age=Math.floor((observationTime(info.observations)-Date.parse(stamp))/1000);
    const duration=age>=86400?Math.floor(age/86400)+' 天':age>=3600?Math.floor(age/3600)+' 小时':
      age>=60?Math.floor(age/60)+' 分钟':age+' 秒';
    set('[data-ip-age]',age>0?duration+'未更新':'');
  }
  set('#ip-mode',operatingMode(sample?.mode));
  set('#monitor-tool',sample?.tool||'—');
  set('#monitor-program-state',sample?.program||'—');
  set('#ip-block',sample?.block||'—');
  set('.ip-caption b',sample?'实时读数':'暂无实时读数');
  const values=valuesOf(sample);
  for(const button of card.querySelectorAll('[data-action="monitor-metric"]')){
    const i=Number(button.dataset.id),value=formatReading(values[i],i);
    button.querySelector('strong').textContent=value;
    button.setAttribute('aria-label',metrics[i].label+' '+(value==='—'?'未采集':value+' '+metrics[i].unit)+'，查看趋势');
  }
}

export function caseEvidence(info,item,engineering){
  const trace=sampleOf(item),source=item.evidence?.sample,sample=source||item.evidence?.atReport;
  const stamp=source?.capturedAt||item.openedAt;
  const context=[engineering&&sample?.program,engineering&&sample?.block,sample?.tool].filter(Boolean).map(esc).join(' · ');
  const title=source?.incident?.detail||item.events?.[0]?.note||monitorKinds[item.category]||'现场上报';
  const valid=trace&&Date.parse(trace.capturedAt)>=Date.parse(info.observations.asOf)-7*86400000;
  const jump=valid?`<button type="button" data-do="eq-trace" data-id="${sampleTarget(trace)}">${source?'定位事发时刻':'定位上报采样'}${icon('forward')}</button>`:'';
  return {stamp,context,title,jump,source};
}

function reviewCard(info,item,engineering){
  const {stamp,context,title,jump,source}=caseEvidence(info,item,engineering);
  const date=stamp&&dateAt(stamp)!==dateAt(info.observations.asOf)?dateAt(stamp).slice(5)+' ':'';
  return `<div class="ip-record">
    <div><b data-status="${esc(item.state)}">${stateName[item.state]||'待复核'}</b>${reviewLink(item.ref||item.id,'查看记录')}</div>
    <strong title="${esc(title)}">${esc(title)}</strong>
    <span>${source?'发生于':'现场上报'} ${date}${timeLabel(stamp)}${context?' · '+context:''}</span>
    ${jump}
  </div>`;
}

export function inspectionTrend(ctx,info,options){
  const canRead=ctx.can('tasks.read');
  const {count,item}=canRead?reviewQueue(info):{};
  const ranges=[30,60,120,180,360].map(n=>`<option value="${n}" ${n===options.range?'selected':''}>${n>=60?n/60+' 分钟':n+' 秒'}</option>`);
  return `<div class="monitor-summary ip-summary">
    <section class="ip-trend" aria-label="运行趋势">
      <div class="ip-toolbar"><h3>${icon('timeline')}运行趋势</h3>
        <button type="button" data-ip-latest hidden>${icon('reset')}回到最新</button>
        <select id="monitor-range" aria-label="趋势时间窗口">${ranges.join('')}</select>
        <button type="button" data-do="open-playback">${icon('history')}回放联调</button>
      </div>
      <div class="ip-chart">
        <div class="rt-plot" id="monitor-chart" role="slider" tabindex="0" aria-label="运行趋势，左右方向键逐点查看"></div>
        <div class="ip-empty" hidden></div>
      </div>
      <div class="ip-snapshot"></div>
    </section>
    ${canRead?`<aside id="monitor-pending" aria-label="复核与归档">
      <div class="monitor-pending-title"><h3>复核与归档</h3>${count?`<small class="monitor-count">${count}</small>`:''}
        ${count>1?`<button data-action="monitor-link" data-id="guard">全部记录${icon('arrow')}</button>`:''}</div>
      ${item?reviewCard(info,item,ctx.can('engineering.read')):`<div class="ip-none">${count?'正在读取监护记录…':'暂无待复核或待归档记录'}</div>`}
    </aside>`:''}
  </div>`;
}
