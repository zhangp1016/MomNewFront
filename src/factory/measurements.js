import {metrics,formatReading} from '../monitor/telemetry.js';
import {drawTimeline,palette} from '../monitor/timeline.js';
import {esc} from './ui.js';

const names={running:'运行',idle:'待机',alarm:'告警',offline:'离线',manual:'人工工位',unknown:'未采集'};
export const signalLabel=st=>st?.type==='qc'?'人工工位':st?.quality==='stale'?'采集过期':
  st?.quality==='offline'?'离线':st?.quality==='valid'?names[st.state]||'未采集':'未采集';
export const timeLabel=stamp=>stamp?new Date(stamp).toLocaleTimeString('zh-CN',{hour12:false}):'—';
export const metricFields=['rpm','powerKw','feedMmMin','loadPct'];
export const valuesOf=sample=>metricFields.map(key=>sample?.state!=='offline'&&sample?.state!=='unknown'&&
  Number.isFinite(sample?.[key])?sample[key]:null);
export const operatingMode=value=>({auto:'自动',mdi:'手动输入',jog:'点动',edit:'编辑',manual:'手动',other:'其他'})[value]||'—';
export const monitorKinds={load:'负载异常',sensor:'信号异常',chipping:'疑似崩刃',breakage:'疑似断刀',other:'其他异常'};
export const signalOf=(d,sid)=>d.observations?.stationId===sid?d.observations:null;
export const currentSample=(d,station)=>station?.quality==='valid'?signalOf(d,station.id)?.samples.at(-1):null;

export function plotFrames(samples,staleSeconds=15){
  // An acquisition gap has no state, program, or interpolated readings.
  const frames=[];
  const intervalMs=staleSeconds*500;
  for(const sample of samples){
    const time=Date.parse(sample.capturedAt);
    const previous=frames.at(-1);
    if(previous&&time-previous.time>=2*intervalMs){
      frames.push({time:(time+previous.time)/2,quality:'missing',state:'缺采样',
        intervalMs,values:[null,null,null,null],task:{}});
    }
    const available=!['offline','unknown'].includes(sample.state);
    const quality=sample.state==='offline'?'disconnected':available?'valid':'missing';
    frames.push({time,tick:sample.seq,intervalMs,quality,available,observed:sample,
      state:names[sample.state]||'未知',task:{tool:sample.tool},
      hasProgramPosition:!!sample.block,stage:{block:sample.block||'—',name:sample.program||''},
      values:valuesOf(sample)});
  }
  return frames;
}

export function drawMeasurements(panel,options,payload,selected,select){
  const rows=payload?.samples||[],stale=payload?.staleSeconds??payload?.channel?.staleSeconds;
  const replay=!!select;
  const end=Date.parse(replay?rows.at(-1)?.capturedAt:payload?.asOf);
  const windowed=replay?rows:rows.filter(s=>Date.parse(s.capturedAt)>=end-(options.range??60)*1000);
  const series=plotFrames(windowed,stale);
  const focus=selected?series.find(f=>f.observed===selected):series.at(-1);
  drawTimeline({panel,series,selected:focus,history:replay,options:{...options,reference:false,endTime:end||undefined,
    observed:true,selectObservation:select}});
}

export function coverage(rows,staleSeconds){
  const seconds={running:0,idle:0,alarm:0,unknown:0};
  for(let i=1;i<rows.length;i++){
    const prev=rows[i-1],gap=(Date.parse(rows[i].capturedAt)-Date.parse(prev.capturedAt))/1000;
    const key=gap<staleSeconds&&['running','idle','alarm'].includes(prev.state)?prev.state:'unknown';
    seconds[key]+=gap;
  }
  return seconds;
}

export function updateTelemetry(panel,info){
  if(!panel||!info||info.manual)return;
  const {station,observations}=info;
  const {samples=[],channel}=observations||{};
  const sample=station.quality==='valid'?samples.at(-1):null;
  const last=valuesOf(sample),colors=palette().ink;
  const set=(selector,value)=>{
    const node=panel.querySelector(selector);
    if(node)node.textContent=value;
  };
  set('#monitor-updated',sample?timeLabel(sample.capturedAt):
    station.quality==='stale'?'过期 · '+timeLabel(station.capturedAt):channel&&station.quality==='missing'?'待采样':signalLabel(station));
  set('[data-read-mode]',operatingMode(sample?.mode));
  for(const el of panel.querySelectorAll('[data-read-time]'))el.textContent=timeLabel(station.capturedAt);
  set('#monitor-tool',sample?.tool||'未采集');
  set('#monitor-program-state',sample?.program||'未采集');
  set('#monitor-guard-mode',station.openCases?station.openCases+' 项待核查':channel?'事件记录':'未接入');
  const frames=plotFrames(samples.slice(-36),channel?.staleSeconds);
  for(const button of panel.querySelectorAll('#monitor-readings button')){
    const i=Number(button.dataset.id);
    const value=formatReading(last[i],i);
    button.querySelector('strong').textContent=value;
    button.setAttribute('aria-label',metrics[i].label+' '+value+' '+metrics[i].unit+'，查看趋势');
    const svg=button.querySelector('svg');
    const max=Math.max(metrics[i].max,...frames.map(r=>r.values[i]||0));
    const start=frames[0]?.time,span=Math.max(1,(frames.at(-1)?.time||0)-start);
    let path='',move=true;
    for(const row of frames){
      if(row.values[i]===null){move=true;continue;}
      path+=(move?'M':'L')+(108*(row.time-start)/span+1).toFixed(2)+' '+(29-25*row.values[i]/max).toFixed(2)+' ';
      move=false;
    }
    svg.innerHTML=sample&&path?`<path d="${path}" fill="none" stroke="${colors[i]}" stroke-width="1.7"/>`:'';
  }
  const alert=panel.querySelector('[data-live-alarm]');
  if(alert){
    alert.hidden=!sample?.alarm;
    alert.textContent=sample?.alarm||'';
  }
  for(const el of panel.querySelectorAll('[data-observed]')){
    el.textContent=sample?.[el.dataset.observed]??'—';
  }
}

export function sampleText(sample){
  if(!sample)return '';
  return [sample.program,sample.block,sample.tool].filter(Boolean).map(esc).join(' · ');
}
