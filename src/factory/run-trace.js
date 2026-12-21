import {monitorKinds,valuesOf} from './measurements.js';

// One frame is one observation. Never align program, tool and measurements by array position
// in independently filtered series. A gap has a cursor position, but no inferred measurements.
const states={idle:'待机',running:'运行',alarm:'告警',offline:'离线',unknown:'未知'};
const feedback={moving:'仍在运动',stopped:'停止反馈',unknown:'状态未知'};
const pad=n=>String(n).padStart(2,'0');
export function clockAt(ms,precise=false){
  const d=new Date(ms);
  return [d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':')+
    (precise?'.'+String(d.getMilliseconds()).padStart(3,'0'):'');
}
export function dateAt(ms){
  const d=new Date(ms);
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
}
export function sampleOf(item){
  return item.canReplay&&(item.evidence?.sample||item.evidence?.atReport);
}
// A controller can emit more than one observation at the same instant. Keep its
// sequence number when jumping from a specific case, unlike a free time search.
export function sampleTarget(sample){
  const time=Date.parse(sample.capturedAt);
  return Number.isSafeInteger(sample.seq)?time+':'+sample.seq:String(time);
}
export const laneKeys=['state','block','tool'];
export const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));

function describe(row,previous){
  const messages=[];
  const mark=(kind,label,detail,tone='info',start=row.time)=>messages.push({kind,label,detail,tone,start});
  const {raw}=row;
  if(!row.valid){
    const since=previous?.state===row.state?previous.messages[0]?.start:undefined;
    mark('gap',row.state,
      !raw?'这段时间没有收到连续采样。':raw.state==='offline'?'采集通道报告离线。':'设备状态未知。','gap',since);
    return messages;
  }
  if(raw.incident){
    const {category,detail,ref}=raw.incident;
    mark('incident',monitorKinds[category]||'监护异常',detail,'danger');
    messages.at(-1).ref=ref;
  }
  if(raw.alarm||raw.state==='alarm'){
    const detail=raw.alarm||'未提供报警内容';
    const before=previous?.messages.find(m=>m.kind==='alarm'&&m.detail===detail);
    mark('alarm','机床报警',detail,'danger',before?.start);
  }
  if(raw.feedback){
    // Same conflict check as factory/monitoring.py. A reported stop is evidence,
    // not proof of a stop if the rest of that observation indicates motion.
    const conflict=raw.feedback.state==='stopped'&&(raw.state==='running'||raw.rpm>0||raw.feedMmMin>0);
    const tone=conflict?'danger':'info';
    const label=feedback[raw.feedback.state]||'设备反馈';
    const prior=previous?.messages.find(m=>m.kind==='feedback'&&m.label===label&&m.ref===raw.feedback.ref&&m.tone===tone);
    const detail=conflict?'信号矛盾 · 停止反馈与同一时刻的运行状态、转速或进给不一致。':raw.feedback.source;
    mark('feedback',label,detail,tone,prior?.start);
    messages.at(-1).ref=raw.feedback.ref;
  }
  if(previous?.tool&&row.tool&&previous.tool!==row.tool){
    mark('tool','换刀',previous.tool+' → '+row.tool,'tool');
  }
  if(previous?.program&&row.program&&previous.program!==row.program){
    mark('program','换程序',previous.program+' → '+row.program);
  }
  if(row.missing.length){
    const same=previous?.missing.join()===row.missing.join();
    const since=same?previous?.messages.find(m=>m.kind==='partial')?.start:null;
    mark('partial','参数缺失','本次采样有缺项，缺失值留空。','gap',since??row.time);
  }
  return messages;
}

function cadence(samples,stale){
  // Allow jitter. Only infer an earlier break when a regular cadence is evident.
  const intervals=[];
  for(let i=1;i<samples.length;i++){
    const dt=samples[i].time-samples[i-1].time;
    if(dt>0&&dt<stale)intervals.push(dt);
  }
  intervals.sort((a,b)=>a-b);
  const median=intervals[Math.floor(intervals.length/2)];
  const stable=intervals.length>=4&&intervals.filter(dt=>Math.abs(dt-median)<median*.35).length>=intervals.length*.7;
  return {period:median||Math.min(1000,stale/2),gap:stable?Math.min(stale,median*2.5):stale};
}

export function makeTrace(payload,engineering=true){
  const samples=(payload?.samples??[]).map(raw=>({time:Date.parse(raw.capturedAt),raw}))
    .filter(row=>Number.isFinite(row.time)).sort((a,b)=>a.time-b.time||a.raw.seq-b.raw.seq);
  const stale=(payload?.staleSeconds||payload?.channel?.staleSeconds||15)*1000;
  const interval=payload?.adapter?.period*1000;
  const {period,gap}=interval>0?{period:interval,gap:Math.min(stale,interval*2.5)}:cadence(samples,stale);
  const rows=[],events=[],blocks=[];
  function append(time,raw,until){
    const valid=!!raw&&['idle','running','alarm'].includes(raw.state);
    const previous=rows.at(-1);
    const values=valid?valuesOf(raw):[null,null,null,null];
    const row={index:rows.length,time,valid,seq:raw?.seq,
      state:raw?states[raw.state]||'未知':'缺采',until,values,
      program:valid&&engineering?raw.program||'':'',block:valid&&engineering?raw.block||'':'',
      tool:valid?raw.tool||'':'',mode:valid?raw.mode:'',counter:valid?raw.counter:null,
      missing:valid?values.flatMap((v,i)=>v==null?[i]:[]):[]};
    row.messages=describe({...row,raw},previous);
    for(const message of row.messages){
      if(message.start===time)events.push({...message,index:row.index,time});
    }
    // Keep repeated passages (e.g. a loop returning to N20) separate.
    if(!previous||previous.program!==row.program||previous.block!==row.block||
      previous.tool!==row.tool||previous.valid!==valid){
      blocks.push(row);
    }
    row.segment=blocks.length-1;
    rows.push(row);
  }
  for(const {time,raw} of samples){
    const prev=rows.at(-1);
    if(prev&&time-prev.time>=gap){
      const start=prev.time+Math.min(period,(time-prev.time)/2);
      append(start,null,time);
    }
    append(time,raw);
  }
  return {rows,events,blocks,period,gap,subsecond:period<1000||samples.some((p,i)=>i&&p.time-samples[i-1].time<1000),
    first:rows[0]?.time,last:rows.at(-1)?.time,limited:!!payload?.limited};
}

// As-of selection is intentionally left-sided. A future reading must not be displayed
// as the state at an alarm. Individual rows with the same timestamp remain step-able.
export function atTime(rows,ms,seq){
  let lo=0,hi=rows.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    const row=rows[mid];
    if(row.time<ms||row.time===ms&&(seq==null||row.seq<=seq))lo=mid+1;
    else hi=mid;
  }
  const found=rows[lo-1];
  return seq==null||found?.time===ms&&found.seq===seq?found:undefined;
}
export function viewRange(trace,seconds,center=null){
  const width=seconds*1000;
  const end=center==null?trace.last:Math.min(trace.last,
    Math.max(trace.first+width,center+width/2));
  const start=end-width;
  const first=Math.max(0,atTime(trace.rows,start)?.index??0);
  const last=atTime(trace.rows,end)?.index??first;
  return {start,end,first,last,rows:trace.rows.slice(first,last+1),
    events:trace.events.filter(e=>e.time>=start&&e.time<=end)};
}

export function compareFrames(a,b){
  const delta=b.values.map((v,i)=>v==null||a.values[i]==null?null:v-a.values[i]);
  const changes=[['program','程序'],['block','程序段'],['tool','刀具'],['mode','模式'],['state','机床状态']]
    .filter(([key])=>a[key]&&b[key]&&a[key]!==b[key]).map(([,name])=>name);
  const uncertain=!a.valid||!b.valid||['program','block','tool'].some(k=>!a[k]||!b[k]);
  const note=!a.valid||!b.valid?'采样不完整，无法对比':changes.length?changes.join('、')+'不同':
    uncertain?'程序或刀具信息不全':a.segment===b.segment?'同程序段 · 同刀号':'段号、刀号相同';
  return {delta,note,caution:uncertain||!!changes.length};
}
