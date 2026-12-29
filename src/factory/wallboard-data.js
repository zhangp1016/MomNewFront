// Equipment and production have separate clocks. Neither stream can complete the other's work.
import {firstStageLabel} from './first-article.js';

const deviceStates={
  running:['运行','good'],idle:['待机','blue'],alarm:['告警','red'],offline:['离线','red'],
  stale:['已过期','amber'],missing:['无信号','muted'],none:['未采集','muted'],manual:['人工','muted']
};
const alerts={
  alarm:['设备告警','现场核查','red'],cases:['监护待核查','核对事件','red'],
  discrepancy:['交接差异','复核数量','red'],technical:['技术暂停','确认换版','red'],blocked:['工序暂停','排查原因','red'],
  offline:['设备离线','检查连接','amber'],stale:['信号过期','检查采集','amber'],missing:['信号缺失','核对通道','amber'],
  first:['首件待验','首件检验','amber'],pendingInspection:['待检验','检验判定','amber'],
  pending:['待转出','核对转出','blue'],transit:['待接收','清点实收','blue']
};
const rank=Object.keys(alerts);
const jobs={running:['执行中','good'],blocked:['已暂停','red'],technical:['技术暂停','red'],
  first:['首件待验','amber'],pendingInspection:['待检验','amber'],ready:['待开工','blue'],
  waiting:['待前序','muted'],queued:['待交接','blue'],none:['无任务','muted']};

export function device(station,now){
  const signal=station.signal;
  const valid=signal?.quality==='valid';
  const key=!signal?(station.kind==='qc'?'manual':'none'):!valid?signal.quality:
    now>=signal.expiresAt?'stale':signal.state;
  const [name,tone]=deviceStates[key]||deviceStates.missing;
  return {name,tone,key,valid:valid&&key!=='stale',rpm:valid&&key!=='stale'?signal.rpm:null};
}

function job(row){
  const {progress,counts}=row;
  const active=['first','pendingInspection','technical','blocked','queued','ready','waiting'].filter(k=>counts[k]);
  const key=progress?.kind||active[0]||'none';
  const [name,tone]=jobs[key]||jobs.none;
  const other=active.find(k=>k!==key);
  const display=key==='first'||key==='running'&&progress?.awaitingReport?
    firstStageLabel(key==='first',progress?.retest):name;
  return {name:display,tone,key,total:counts[key]||0,extra:other?jobs[other][0]+' '+counts[other]+' 道':''};
}

export function summarize(data,now){
  const stats={valid:0,channels:0,running:0,alarms:0,active:0,blocked:0,inspect:0,ready:0,first:0,disputes:0,transfers:0};
  const issues=[];
  function add(kind,code,n=1){
    if(!n)return;
    const [label,action,tone]=alerts[kind];
    issues.push({kind,code,label,action,tone,n});
  }
  const areas=new Map(data.areas.map(a=>[a.id,a.name]));
  let simulated=0;
  const rows=data.stations.map(s=>{
    const status=device(s,now);
    if(s.signal)stats.channels++;
    if(s.signal?.simulated)simulated++;
    if(status.valid)stats.valid++;
    if(status.key==='running')stats.running++;
    if(status.key==='alarm')stats.alarms++;
    if(alerts[status.key])add(status.key,s.code);
    add('cases',s.code,s.cases);
    const {running=0,blocked=0,first=0,technical=0,pendingInspection=0,ready=0}=s.counts;
    stats.active+=running;
    stats.ready+=ready;
    stats.first+=first;
    stats.blocked+=blocked+technical;
    stats.inspect+=first+pendingInspection;
    for(const key of ['technical','blocked','first','pendingInspection']){
      if(!s.counts[key])continue;
      add(key,s.code,s.counts[key]);
      if(key==='first')issues.at(-1).label=firstStageLabel(true,s.progress?.retest);
    }
    return {...s,area:areas.get(s.areaId),device:status,job:job(s)};
  });
  const moves=new Map();
  for(const t of data.transfers){
    const n=t.count??1;
    stats.transfers+=n;
    if(t.state==='discrepancy')stats.disputes+=n;
    const code=t.state==='transit'?t.target:t.source;
    const where=code||t.target||t.source;
    const key=JSON.stringify([t.state,where,!!code]);
    const current=moves.get(key)||{kind:t.state,code:where,n:0,remote:!code};
    moves.set(key,{...current,n:current.n+n});
  }
  for(const {kind,code,n,remote} of moves.values()){
    add(kind,code,n);
    if(remote)issues.at(-1).action='等待对方';
  }
  issues.sort((a,b)=>rank.indexOf(a.kind)-rank.indexOf(b.kind)||a.code.localeCompare(b.code,'zh-CN',{numeric:true}));
  return {stats,rows,issues,simulated,output:data.output.map(day=>({...day,net:day.reported-day.corrected}))};
}

export function subset(rows,page,size){
  const pages=Math.max(1,Math.ceil(rows.length/size));
  const index=((page%pages)+pages)%pages;
  return {items:rows.slice(index*size,(index+1)*size),index,pages};
}

export function barRange(week){
  const high=Math.max(0,...week.map(d=>d.net));
  const low=Math.min(0,...week.map(d=>d.net));
  const span=high-low||1;
  return {zero:100*(-low)/span,bars:week.map(day=>({...day,height:100*Math.abs(day.net)/span}))};
}

// Only present a rate when every connected source has a usable reading.
export function runningIndicator({channels,valid,running}){
  if(!channels)return {value:null,unit:'',label:'未接入'};
  if(!valid)return {value:null,unit:'',label:'无读数'};
  if(valid<channels)return {value:running,unit:'台',label:'已知运行'};
  return {value:Math.round(100*running/channels),unit:'%',label:'当前运行'};
}

// First pieces await inspection while still occupying the station.
export function distributions(rows){
  const machines=[
    ['运行','green',['running']],['待机','blue',['idle']],['告警','red',['alarm']],
    ['离线','orange',['offline']],['缺数','gray',['stale','missing']]
  ].map(([name,color,keys])=>({name,color,n:rows.filter(row=>row.signal&&keys.includes(row.device.key)).length}));
  const counts={};
  for(const row of rows)for(const [name,n] of Object.entries(row.counts))counts[name]=(counts[name]||0)+n;
  const phases=[
    ['待前序 / 交接','slate',['waiting','queued']],['待开工','blue',['ready']],['执行中','green',['running']],
    ['暂停','red',['technical','blocked']],['待检含首件','orange',['first','pendingInspection']]
  ].map(([name,color,keys])=>({name,color,n:keys.reduce((n,k)=>n+(counts[k]||0),0)}));
  return {machines,phases};
}

export function weeklySeries({rows,output},mode){
  const bySite=mode==='stations'||(!mode&&output.filter(d=>d.reported||d.corrected).length<2&&rows.length>1);
  const series=bySite?rows.map(({code,week})=>({
    label:code,...week,net:week.reported-week.corrected
  })).sort((a,b)=>b.net-a.net||a.label.localeCompare(b.label,'zh-CN',{numeric:true})):
    output.map((d,i)=>({...d,label:i===output.length-1?'今天':d.day.slice(5).replace('-','/')}));
  if(bySite&&series.length>7){
    const rest=series.splice(6);
    const sum=field=>rest.reduce((a,r)=>a+r[field],0);
    series.push({label:'其余',reported:sum('reported'),corrected:sum('corrected'),net:sum('net')});
  }
  return {bySite,series,total:output.reduce((a,d)=>a+d.net,0)};
}

// Merge adjacencies without inferring a state for missing samples.
export function intervals(history){
  const chunks=[];
  for(const cell of history||''){
    if(chunks.at(-1)?.cell===cell)chunks.at(-1).size++;
    else chunks.push({cell,size:1});
  }
  return chunks;
}

// Each sample belongs to the same ten-second cell as the status ribbon.
// A gap ends the path. Keep isolated readings as a short line inside their cell.
export function speedLine(values,peak){
  if(!values?.length)return '';
  const path=[],width=600/values.length;
  let open=false;
  for(let i=0;i<values.length;i++){
    const v=values[i];
    if(!Number.isFinite(v)){open=false;continue;}
    const x=width*(i+.5),y=+(22-20*v/Math.max(peak,1)).toFixed(2);
    path.push((open?'L':'M')+x+' '+y);
    if(!open&&!Number.isFinite(values[i+1]))path.push('h'+(width*.28).toFixed(1));
    open=true;
  }
  return path.join('');
}

// Terminal-only display periods. A read-only TV cannot set business calendars.
export const rosters=[
  {key:'day',label:'自然日',starts:[0]},
  {key:'two',label:'两班制',starts:[8,20]},
  {key:'three',label:'三班制',starts:[0,8,16]}
];
export function currentShift(data,roster='day'){
  const hours=data.hourly||[],i=hours.findIndex(h=>data.asOf>=h.start&&data.asOf<h.end);
  if(i<0)return null;
  const {starts,label}=rosters.find(r=>r.key===roster)||rosters[0];
  let start=i;
  while(start>0&&!starts.includes(hours[start].hour))start--;
  const next=starts.find(h=>h>hours[i].hour)??starts[0];
  const end=hours.find(h=>h.start>hours[i].start&&h.hour===next)?.start;
  const hour=n=>('0'+n).slice(-2)+':00';
  const range=hour(hours[start].hour)+'–'+(next===0?'24:00':hour(next));
  const partial=hours.slice(start,i+1);
  let total=0;
  const values=partial.map(h=>{
    total+=h.reported-h.corrected;
    return {time:hour(h.hour),reported:h.reported,corrected:h.corrected,value:total};
  });
  const left=Math.ceil(((end||hours.at(-1).end)-data.asOf)/60000);
  return {label,range,total,values,start:hours[start].start,
    handover:left<=15&&(end||next===0)?'距换班 '+left+' 分钟':''};
}
