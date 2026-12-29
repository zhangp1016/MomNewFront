import {drawTimeline} from '../monitor/timeline.js';
import {esc} from './ui.js';
import {manualStation} from './type-data.js';

const names={running:'运行',idle:'待机',alarm:'告警',offline:'离线',manual:'人工工位',unknown:'未采集'};
// The panorama uses the protocol for both kinds of feed. Diagnostics and event evidence keep the original source.
export const monitorProtocol=channel=>channel?(channel.adapter?.protocol||'设备采集'):'未采集';
export const findings={breakage:'确认断刀',chipping:'确认崩刃',other:'其他原因',false_alarm:'误报'};
export const signalLabel=st=>manualStation(st)?'人工工位':st?.quality==='stale'?'采集过期':
  st?.quality==='offline'?'离线':st?.quality==='valid'?names[st.state]||'未采集':'未采集';
export const timeLabel=stamp=>stamp?new Date(stamp).toLocaleTimeString('zh-CN',{hour12:false}):'—';
export const observationTime=data=>data?.observedNow??Date.parse(data?.asOf);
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
  const {station,sample}=info;
  for(const el of panel.querySelectorAll('[data-read-mode]'))el.textContent=operatingMode(sample?.mode);
  for(const el of panel.querySelectorAll('[data-read-time]'))el.textContent=timeLabel(station.capturedAt);
  for(const el of panel.querySelectorAll('[data-observed]')){
    el.textContent=sample?.[el.dataset.observed]??'—';
  }
}

export function sampleText(sample){
  if(!sample)return '';
  return [sample.program,sample.block,sample.tool].filter(Boolean).map(esc).join(' · ');
}
