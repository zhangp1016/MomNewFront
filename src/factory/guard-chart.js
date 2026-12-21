import {esc} from './ui.js';
import {templates,compare,estimate} from './guard-policy.js';

// Grid coordinates are shared by both adaptive series. Text stays in CSS pixels on narrow screens.
function plot({values,secondary=[],hit=-1,threshold,reference,label,marker,min=0,max=100,step='s',slots}){
  const total=slots||values.length;
  const x=i=>Math.round(4+992*i/(Math.max(total,2)-1));
  const y=v=>Math.round(114-108*(v-min)/(max-min));
  const line=(v,cls)=>`<line x1="4" x2="996" y1="${y(v)}" y2="${y(v)}" class="${cls}"/>`;
  const curve=(numbers,cls)=>{
    let path='';
    numbers.forEach((v,i)=>{if(v!=null)path+=(i&&numbers[i-1]!=null?'L':'M')+x(i)+' '+y(v);});
    return `<path d="${path}" class="${cls}"/>`;
  };
  const bands=[0,.25,.5,.75,1];
  const ticks=[...new Set(bands.map(p=>Math.round(p*(total-1))))];
  const grid=ticks.map(i=>`<line x1="${x(i)}" y1="5" x2="${x(i)}" y2="114"/>`).join('')+
    bands.map(p=>line(min+p*(max-min),'')).join('');
  const stamp=i=>step==='s'?'+'+i+' s':'第 '+(i+1)+' '+step;
  const axis=[max,(max+min)/2,min].map(v=>`<span>${v}</span>`).join('');
  return `<div class="mg-chart">
    <div class="mg-line"><b>${esc(label)} · %</b><span>${esc(marker)} ${Number(threshold.toFixed(1))}%</span></div>
    <div class="mg-plot"><div class="mg-scale">${axis}</div>
      <svg viewBox="0 0 1000 120" preserveAspectRatio="none" role="img" aria-label="${esc(label+'，'+values.map(n=>n==null?'缺采':n+'%').join('，'))}">
        <g class="mg-grid">${grid}</g>
        ${reference!=null?line(reference,'mg-ref'):''}${line(threshold,'mg-limit')}
        ${curve(values,'mg-primary-line')}${curve(secondary,'mg-second-line')}
        ${hit<0?'':`<line x1="${x(hit)}" x2="${x(hit)}" y1="0" y2="115" class="mg-hit"/>`}
      </svg>
      ${values.map((v,i)=>v==null?'':`<span class="mg-dot ${hit===i?'is-hit':''}" style="left:${x(i)/10}%;top:${y(v)/1.2}%" title="${stamp(i)}　${v}%${secondary[i]==null?'':'　反馈 '+secondary[i]+'%'}"></span>`).join('')}
      <div class="mg-axis">${ticks.map(i=>`<span style="left:${x(i)/10}%">${stamp(i)}</span>`).join('')}</div>
    </div></div>`;
}

export const trigger=(key,idx)=>idx<0?'未触发':key==='wear'?'第 '+(idx+1)+' 件':key==='chipping'?'第 '+(idx+1)+' 组':'+'+idx+' 秒';

export function rulePlot(key,rule,sample,evidence){
  const row=evidence?{...evidence,threshold:evidence.limit,hit:evidence.values.length-1}:compare(key,rule,sample);
  const step={wear:'件',chipping:'组'}[key]||'s';
  return plot({...row,label:templates[key].metric,marker:key==='breakage'?'下限':'上限',step,
    max:Math.max(key==='chipping'||key==='breakage'?60:100,Math.ceil(row.threshold/20)*20)})+
    `<div class="mg-legend"><span>${evidence?'触发前采样':'样例'}</span>${row.reference!=null?`<span class="mg-ref">参考 ${row.reference}%</span>`:''}
    <span class="mg-limit">判断阈值</span>${row.hit>=0?'<span class="mg-hit">首次触发</span>':''}</div>`;
}

export function adaptivePlots(settings,run,overload){
  const series=run?run.points:estimate(settings,overload);
  if(!series.length)return '<p class="mg-tip">正在等待首组采样。</p>';
  const [,load,suggested,feedback]=series.at(-1);
  const label=v=>v==null?'—':v+'%';
  return `<div class="mg-readout"><b>主轴负载 ${label(load)}</b>　→　<b>建议倍率 ${label(suggested)}</b>
    <span>${run?'反馈倍率 '+label(feedback):'仅试算 · 未发送请求'}</span></div>`+
    plot({values:series.map(r=>r[1]),label:'主轴负载',threshold:settings.target,marker:'目标',slots:20,
      hit:run?.guardTrip||!run&&suggested==null?series.length-1:-1})+
    plot({values:series.map(r=>r[2]),secondary:series.map(r=>r[3]),label:'进给倍率',threshold:settings.floor,
      marker:'下限',slots:20,min:60})+
    `<div class="mg-legend"><span>${run?'采集负载 / 建议倍率':'样例负载 / 倍率试算'}</span>
    ${run?'<span class="mg-second-line">反馈倍率</span>':''}<span class="mg-limit">策略设定</span></div>`;
}
