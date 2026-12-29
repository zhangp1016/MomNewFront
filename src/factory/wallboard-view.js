import {esc,icon} from './ui.js';
import {development} from '../services/site.js';
import {barRange,distributions,intervals,rosters,runningIndicator,speedLine,weeklySeries} from './wallboard-data.js';
import {thumbnail} from './appearance-data.js';

const integer=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});
const n=value=>integer.format(value);

export const button=(key,symbol,title,label='')=>`<button type="button" data-wall="${key}" aria-label="${title}" title="${title}">${icon(symbol)}${label}</button>`;

export function shell(only){
  return `<main class="wb" aria-label="生产大屏">
    <header class="wb-top">
      <div class="wb-brand">${icon('brand')}<b>MiniMOM</b>${development?'<span class="fx-dev-tag">开发</span>':''}</div>
      <h1>生产大屏</h1>
      <span class="wb-factory"></span>
      <label class="wb-scope" hidden><select aria-label="大屏显示范围"></select>${icon('chevron')}</label>
      <span class="wb-static" hidden></span>
      <div class="wb-period"><label><select aria-label="大屏班次口径" title="只调整此大屏的统计时段">${rosters.map(r=>`<option value="${r.key}">${r.label}</option>`).join('')}</select>${icon('chevron')}</label>
        <b></b></div>
      <div class="wb-clock"><time></time><span></span></div>
      <div class="wb-controls">
        ${button('pause','pause','暂停自动更新')}
        ${button('fullscreen','expand','全屏显示')}
        ${only?button('exit','signout','退出账号'):button('back','undo','返回工作台','返回')}
      </div>
    </header>
    <section class="wb-status" role="status" hidden></section>
    <section class="wb-kpis" aria-label="生产指标"></section>
    <div class="wb-layout">
      <section class="wb-pane wb-state">
        <header><h2>设备状态</h2><span class="wb-unit">已接入通道</span></header>
        <div class="wb-mix"></div>
      </section>
      <section class="wb-pane wb-flow">
        <header><h2>未完工序</h2><span class="wb-flow-total wb-unit"></span></header>
        <div class="wb-phases"></div>
      </section>
      <section class="wb-pane wb-week">
        <header><h2 class="wb-chart-title">近 7 天净报工</h2><span class="wb-sum"></span>
          <div class="wb-series" role="group" aria-label="净报工统计方式">
            <button type="button" data-wall="shift" aria-pressed="false">当班</button>
            <button type="button" data-wall="stations" aria-pressed="false">工位</button>
            <button type="button" data-wall="days" aria-pressed="false">日期</button>
          </div>
        </header>
        <div class="wb-output"></div>
      </section>
      <section class="wb-pane wb-stations">
        <header><h2>工位动态</h2><span class="wb-count"></span><span class="wb-source"></span>
          <div class="wb-legend"><span class="green">运行</span><span class="blue">待机</span><span class="red">告警</span><span class="orange">离线</span><span class="gray">缺数</span></div>${pager('stations','工位')}</header>
        <div class="wb-columns"><span>工位 / 车间</span><span>设备 / 转速 <small>r/min</small></span><div class="wb-scale"><span>转速与状态 · 10 分钟</span><span class="wb-window"></span></div><span>现场任务</span><span>报工 / 待判</span></div>
        <div class="wb-devices"></div>
      </section>
      <section class="wb-pane wb-attention">
        <header><h2>优先关注</h2><span class="wb-count"></span>${pager('issues','关注事项')}</header>
        <div class="wb-issues"></div>
      </section>

    </div>
    <footer><span class="wb-sync"></span><span class="wb-note"></span><span class="wb-only">${icon('eye')}${only?'大屏专用':'只读展示'}</span></footer>
    <div class="wb-message" role="status"></div>
  </main>`;
}

function pager(key,name){
  return `<div class="wb-pager" data-wall-page="${key}" hidden>${button(key+'-prev','chevron','上一页'+name)}
    <span></span>${button(key+'-next','chevron','下一页'+name)}</div>`;
}

export function kpis({stats:s,output},delivery){
  const metric=(symbol,label,total,unit,detail,tone='blue')=>`<div data-tone="${tone}">
    <div class="wb-label">${icon(symbol)}${label}</div>
    <div class="wb-number"><strong>${total}</strong>${unit}</div><small>${detail}</small></div>`;
  const last=output.at(-1);
  return metric('machine','有效采集',s.channels?n(s.valid)+'<em> / '+n(s.channels)+'</em>':'—','台',
    s.valid?'运行 '+n(s.running)+'　告警 '+n(s.alarms):s.channels?'无有效读数':'未接入采集',s.channels>s.valid?'amber':s.channels?'good':'muted')+
    metric('play','执行中工序',n(s.active),'道','待开工 '+n(s.ready)+' 道')+
    metric('alert','暂停与待检',n(s.blocked+s.inspect),'道','暂停 '+n(s.blocked)+'　待检 '+n(s.inspect)+(s.first?'（含首件 '+n(s.first)+'）':''),s.blocked+s.inspect?'amber':'good')+
    metric('process','待交接',n(s.transfers),'批','数量差异 '+n(s.disputes)+' 批',s.disputes?'red':'blue')+
    (delivery?metric('truck','未交付订单',n(delivery.open),'单','逾期 '+n(delivery.overdue)+'　今日到期 '+n(delivery.today),delivery.overdue?'red':'blue'):
      metric('chart','今日净报工',n(last.net),'件次','报工 '+n(last.reported)+'　冲减 '+n(last.corrected)));
}

function progress(row){
  const p=row.progress;
  if(!p)return row.inspection>0?`<span class="wb-quantity">${n(row.inspection)} 件待判</span>`:'<span class="wb-dash">—</span>';
  const pct=Math.min(100,100*p.done/p.quantity);
  return `<div class="wb-progress" data-tone="${row.job.tone}">
    <span>${n(p.done)} <small>/ ${n(p.quantity)}</small></span>
    <div><i style="width:${pct}%"></i></div></div>`;
}

export function devices(rows,peak){
  return rows.map(row=>{
    const {job,device}=row;
    return `<article class="wb-row">
      <div class="wb-station">${thumbnail({type:row.kind})}
        <div><strong title="${esc(row.code)}">${esc(row.code)}</strong><small>${esc(row.area)}</small></div></div>
      <div class="wb-readout"><span class="wb-signal" data-tone="${device.tone}"><i></i>${device.name}</span>
        <span class="wb-speed">${device.rpm==null?'':n(device.rpm)}</span></div>
      ${strip(row,peak)}
      <span class="wb-task" data-tone="${job.tone}">${job.name}${job.total>1?' × '+n(job.total):''}${job.extra?'<small>'+job.extra+'</small>':''}</span>
      ${progress(row)}
    </article>`;
  }).join('')||empty('shop','暂无启用工位','请在工作台核对车间布局和授权范围');
}

function empty(symbol,title,note){
  return `<div class="wb-empty">${icon(symbol)}<strong>${title}</strong><span>${note}</span></div>`;
}

export function attention(items){
  return items.map(({tone,label,code,n:count,action})=>`<div class="wb-issue" data-tone="${tone}">
    <span>${label}${count>1?' × '+n(count):''}</span>
    <strong title="${esc(code)}">${esc(code)}</strong><small>${action}</small></div>`).join('')||
    empty('check','暂无待处理事项','设备告警、工序暂停、待检和交接将在此显示');
}


const historyKeys={R:['green','运行'],I:['blue','待机'],A:['red','告警'],O:['orange','离线'],'.':['gray','缺数']};

function strip(row,peak){
  if(!row.signal)return '<div class="wb-manual">'+(row.device.key==='manual'?'人工工位':'未接入采集')+'</div>';
  const parts=intervals(row.history);
  const describe=parts.map(({cell,size})=>historyKeys[cell][1]+' '+size+' 格').join('，');
  const line=speedLine(row.speed,peak);
  const title=line?'转速按 10 秒取均值，同屏量程 0–'+n(peak)+' r/min，缺数断开。':'';
  return `<div class="wb-timeline" role="img" aria-label="近十分钟，${title}每格十秒，${describe}" title="${title}状态每格 10 秒，告警优先。斜纹表示缺数">
    ${line?`<svg viewBox="0 0 600 24" preserveAspectRatio="none" aria-hidden="true"><path d="${line}" vector-effect="non-scaling-stroke"/></svg>`:''}
    <div class="wb-track">${parts.map(({cell,size})=>`<i class="${historyKeys[cell][0]}" style="flex:${size}"></i>`).join('')}</div>
  </div>`;
}

function ring(items,stats){
  const total=items.reduce((a,d)=>a+d.n,0);
  const {value,unit,label}=runningIndicator(stats);
  const center=value===null?'—':n(value)+'<small>'+unit+'</small>';
  let offset=0;
  const arcs=items.filter(d=>d.n).map(d=>{
    const size=d.n/total*100;
    const start=offset;
    offset+=size;
    const gap=size===100?0:Math.min(1.3,size*.22);
    return `<circle class="${d.color}" cx="60" cy="60" r="49" pathLength="100" stroke-dasharray="${size-gap} 100" stroke-dashoffset="${-start-gap/2}"/>`;
  }).join('');
  return `<div class="wb-ring">
    <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="49"/><g transform="rotate(-90 60 60)">${arcs}</g></svg>
    <div><b>${center}</b><span>${label}</span></div></div>
    <div class="wb-key">${items.map(i=>`<div class="${i.color}"><i></i>${i.name}<b>${n(i.n)}</b><small>台</small></div>`).join('')}</div>`;
}

export function panels({rows,stats}){
  const {machines,phases}=distributions(rows);
  const peak=Math.max(1,...phases.map(d=>d.n));
  const bars=phases.map(d=>`<div class="${d.color}"><span>${d.name}</span>
    <div><i style="width:${d.n/peak*100}%"></i></div><b>${n(d.n)}</b></div>`).join('');
  return {mix:ring(machines,stats),bars,total:'共 '+n(phases.reduce((a,d)=>a+d.n,0))+' 道'};
}

function shiftChart(shift){
  const {values,total}=shift;
  const nums=[0,...values.map(v=>v.value)];
  const high=Math.max(...nums),low=Math.min(...nums),span=high-low||1;
  const axis=value=>Math.abs(value)>=10000?n(Math.round(value/1000)/10)+'万':n(value);
  const y=v=>92-84*(v-low)/span;
  const points=nums.map((v,i)=>({v,x:i*100/values.length,y:y(v)}));
  const path=points.map(p=>p.x+','+p.y).join(' ');
  const labels=values.map((h,i)=>i%Math.ceil(values.length/5)===0&&i/values.length<.89?
    `<span style="left:${100*i/values.length}%">${esc(h.time)}</span>`:'').join('');
  const description=values.map(h=>h.time+' 起报工 '+h.reported+'，冲减 '+h.corrected+'，累计 '+h.value).join('。');
  const html=`<div class="wb-curve" role="img" aria-label="${esc(description)}">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="wb-ink" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38d7ff" stop-opacity=".44"/><stop offset="100%" stop-color="#38d7ff" stop-opacity=".03"/>
        </linearGradient></defs>
        <polygon points="0,${y(0)} ${path} 100,${y(0)}" fill="url(#wb-ink)"/>
        <line x1="0" y1="${y(0)}" x2="100" y2="${y(0)}" stroke="#839ebf" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>
        <polyline points="${path}" fill="none" stroke="#43dcff" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      </svg>
      ${points.slice(1).map((p,i)=>`<i style="left:${p.x}%;top:${p.y}%" title="${esc(values[i].time)} 起 · 累计 ${n(p.v)} 件次"></i>`).join('')}
      ${high!==low?`<b style="top:8%">${axis(high)}</b>`:''}<b style="top:92%">${axis(low)}</b>
      ${labels}<span style="left:100%">当前</span>
    </div>`;
  return {html,total:n(total)+' 件次',mode:'shift'};
}
export function chart(summary,mode,shift){
  if(mode==='shift'&&shift)return shiftChart(shift);
  const {bySite,series,total}=weeklySeries(summary,mode);
  const {bars,zero}=barRange(series);
  const description=series.map(d=>(d.day||d.label)+' 净报工 '+d.net+' 件次').join('，');
  const html=bars.length?`<div class="wb-bars" role="img" aria-label="${esc(description)}" style="--wb-zero:${zero}%">
    ${bars.map((day,i)=>`<div class="wb-day" data-down="${day.net<0}" data-current="${i===(bySite?0:6)&&!!day.net}"
      title="${esc(day.day||day.label)} 报工 ${day.reported} 件次，冲减 ${day.corrected} 件次">
      <div style="height:${day.height}%;bottom:${day.net<0?zero-day.height:zero}%"><b>${n(day.net)}</b></div>
      <small>${esc(day.label)}</small></div>`).join('')}
  </div>`:empty('chart','暂无工位','请核对授权范围');
  return {html,total:n(total)+' 件次',mode:bySite?'stations':'days'};
}
