import {metrics,formatReading,qualityLabel} from './telemetry.js';

export const clock=time=>new Date(time).toTimeString().slice(0,8);
const dark={
  text:'#b7cade',grid:'#2a4059',mark:'#ffc16c',band:'#493420',ref:'#b9c8da',
  ink:['#b29aff','#78afff','#6de4b0','#6bdeef'],
  rows:[['#18413e','#87e6bd'],['#213b5c','#aacfff'],['#194356','#86e7fa'],['#27344e','#ced6fc'],['#493420','#ffcd85']]
};
const light={
  text:'#425d77',grid:'#d7e2f0',mark:'#9b5100',band:'#ffecd2',ref:'#596c86',
  ink:['#644cbb','#3159bf','#15734c','#006882'],
  rows:[['#d2f1e5','#135944'],['#dcecff','#254f87'],['#d6f2fa','#00556f'],['#e9e8fc','#4d4990'],['#ffecd2','#874500']]
};
const reasons={disconnected:'中断',unavailable:'未采集',unconfirmed:'待核实'};
export const palette=()=>document.documentElement.dataset.theme==='light'?light:dark;

export function runs(samples,label){
  const groups=[];
  for(const [index,sample] of samples.entries()){
    const name=label(sample);
    if(groups.at(-1)?.name===name)groups.at(-1).end=index+1;
    else groups.push({name,start:index,end:index+1});
  }
  return groups;
}
export const stateRuns=samples=>runs(samples,s=>s.state==='执行中'?s.moving?'运行':'准备':s.state);
export function chartWindow(series,selected,seconds){
  const index=series.indexOf(selected);
  const length=Math.min(seconds+1,series.length);
  const start=Math.max(0,Math.min(series.length-length,index-Math.floor(length/2)));
  return series.slice(start,start+length);
}

const operation=s=>s.task.trial?'样件试切':s.task.order?
  [s.task.order.id,s.task.operation?.productName??s.task.order.name,s.task.operation?.name,s.task.operator].filter(Boolean).join('  /  '):'未关联任务';
const stage=s=>s.hasProgramPosition?s.stage.block+' '+s.stage.name:'—';
const tool=s=>s.available?s.task.tool??'未登记':'未采集';
const state=s=>reasons[s.quality]??(s.state==='执行中'?'运行中':s.state)+(s.quality==='partial'?' · 部分缺失':'');
const demoLanes=[['设备状态',state],['生产工序',operation],['程序阶段',stage],['刀具',tool]];

// A new visit can generate a demo window overlapping the timestamps of an
// earlier visit. Only attach markers from the matching sampling session.
// The sample tick is the plot coordinate even for later revisions in that tick.
export function plottedEvents(samples,options){
  const byTick=new Map(samples.map(s=>[s.tick,s]));
  const markers=[];
  for(const entry of options.journal?.entries??[]){
    const frame=byTick.get(entry.tick);
    if(!frame||entry.session!==frame.session)continue;
    if(options.caseId&&entry.id!==options.caseId)continue;
    markers.push({sample:frame,label:entry.title,entry});
    if(entry.id!==options.caseId)continue;
    for(const step of entry.steps.slice(1)){
      if(step.time<=frame.time||step.time>samples.at(-1).time)continue;
      markers.push({sample:step,label:step.label});
    }
  }
  return markers.sort((a,b)=>Number(b.entry?.id===options.caseId)-Number(a.entry?.id===options.caseId));
}

function drawHelpers(ctx){
  const text=(str,x,y,color,align='left',size=12,weight=400,maxWidth)=>{
    ctx.fillStyle=color;
    ctx.textBaseline='middle';ctx.textAlign=align;
    ctx.font=weight+' '+size+'px "Segoe UI","Microsoft YaHei",sans-serif';
    if(maxWidth){
      if(maxWidth<13)return;
      if(ctx.measureText(str).width>maxWidth){
        str=str.slice(0,48);
        while(str&&ctx.measureText(str+'…').width>maxWidth)str=str.slice(0,-1);
        if(!str)return;
        str+='…';
      }
    }
    ctx.fillText(str,x,y);
  };
  const path=(a,b,c,d,color,dash=[])=>{
    ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();ctx.setLineDash([]);
  };
  const rect=(x,y,w,h,color,r=4)=>{
    ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
  };
  const point=(x,y,color,r=4)=>{
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();
    ctx.strokeStyle='#182538';ctx.lineWidth=1;ctx.stroke();
  };
  return {text,path,rect,point};
}

// Keep the time base continuous across all lanes. Missing observations break
// the line even when both ends of an acquisition gap have valid numbers.
export function drawTimeline({panel,options,selected,series,history,live}){
  const canvas=panel.querySelector('#monitor-chart,[data-measure-chart]'),box=canvas.parentElement;
  const w=box.clientWidth,h=box.clientHeight;
  if(!w||!h)return;
  const ratio=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  }
  const ctx=canvas.getContext('2d');
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
  const {text,path,rect,point}=drawHelpers(ctx),colors=palette();
  const deep=options.expanded,narrow=w<640;
  const lanes=options.observed?[['设备状态',state],['程序号',s=>s.observed?.program||'—'],
    ['程序段',s=>s.observed?.block||'—'],['刀具',s=>s.observed?.tool||'—']]:demoLanes;
  // Draw an empty time axis without inventing samples or a replay cursor.
  // No equipment history can be inferred from the current production task.
  const empty=!series.length;
  const end=options.endTime??Date.now();
  const samples=empty?Array.from({length:7},(_,i)=>({
    time:end-(6-i)*(options.range??60)*1000/6,values:[],task:{},quality:'unavailable'
  })):options.observed?series:chartWindow(series,selected,options.range??60);
  if(empty)selected=samples.at(-1);
  const indices=options.metrics??[3,1],relative=!deep&&indices.length>2;
  const first=samples[0],last=samples.at(-1);
  const liveWindow=options.observed&&!history&&Number.isFinite(options.endTime);
  const finishAt=liveWindow?Math.max(end,last.time):last.time;
  const startAt=liveWindow?finishAt-(options.range??60)*1000:first.time;
  const span=Math.max(1,finishAt-startAt);
  const left=deep?(narrow?84:Math.min(144,Math.max(110,w*.15))):37;
  const right=w-(deep?37:indices.length===2?37:6);
  const x=s=>finishAt===startAt?(left+right)/2:left+(s.time-startAt)/span*(right-left);
  const mid=i=>i===0?liveWindow?Math.max(left,x(first)-3):left:
    i===samples.length?liveWindow?Math.min(right,x(last)+3):right:(x(samples[i-1])+x(samples[i]))/2;
  const at=e=>{
    const px=e.clientX-canvas.getBoundingClientRect().left;
    return samples.reduce((a,b)=>Math.abs(x(b)-px)<Math.abs(x(a)-px)?b:a);
  };
  const cursor=x(selected),labelY=deep?14:h-12;
  const rowH=deep?Math.min(39,Math.max(24,h*.073)):0;
  const top=deep?45+rowH*lanes.length:16;
  const bottom=h-(deep?32:30);
  const ticks=Math.min(6,Math.max(1,Math.floor((right-left)/118)));
  const indexAt=i=>Math.round(i*(samples.length-1)/ticks);
  for(let i=0;i<=ticks&&(liveWindow||i<samples.length);i++){
    const sample=liveWindow?{time:startAt+span*i/ticks}:samples[indexAt(i)],px=x(sample);
    path(px,deep?31:top,px,bottom,colors.grid,[3,4]);
    if(empty||!deep||Math.abs(px-cursor)>81)text(clock(sample.time),px,labelY,colors.text,i===0?'left':i===ticks?'right':'center');
  }
  if(deep){
    const cap=Math.max(left,Math.min(w-42,cursor));
    if(!empty){
      rect(cap-39,1,78,26,colors.band);
      text(clock(selected.time),cap,14,colors.mark,'center',13,650);
    }
    lanes.forEach(([label,getName],i)=>{
      const y=33+i*rowH,center=y+(rowH-5)/2;
      text(label,0,center,colors.text,'left',narrow?12:14);
      for(const run of runs(samples,empty?()=>'未采集':getName)){
        const a=mid(run.start),b=mid(run.end),length=b-a;
        if(length<1)continue;
        const pos=run.start<=samples.indexOf(selected)&&samples.indexOf(selected)<run.end;
        const tone=i===0?(['运行中','运行'].includes(run.name)?0:run.name==='待机'?1:4):i===2&&!pos?1:i;
        const [fill,ink]=colors.rows[tone];
        rect(a+.5,y,Math.max(1,length-2),rowH-5,fill);
        const short=run.name.split(' ').at(-1);
        const name=i===2&&length<90?short.replace('加工准备','准备').replace('循环结束','结束'):run.name;
        text(name,a+length/2,center,ink,'center',narrow?11:13,pos?600:450,length-6);
      }
    });
  }
  const rowCount=deep?indices.length:1;
  const pad=deep?Math.min(24,(bottom-top)/rowCount*.21):0;
  const rowHeight=(bottom-top)/Math.max(1,rowCount);
  const chartMarkers=plottedEvents(samples,options).map(m=>({...m,x:x(m.sample)}));
  if(options.observed)for(const [index,frame] of samples.entries()){
    const current=frame.observed;
    if(!current)continue;
    const previous=samples[index-1]?.observed;
    const event=current.incident;
    const label=event&&event.ref!==previous?.incident?.ref?event.detail:
      current.feedback?'设备反馈':current.alarm!==previous?.alarm?current.alarm:'';
    if(label)chartMarkers.push({x:x(frame),label});
  }
  for(let k=1;k<samples.length;k++){
    const s=samples[k],p=samples[k-1];
    const label=s.quality!==p.quality?(s.quality==='valid'?'采集恢复':qualityLabel[s.quality]):
      s.versionScenario!==p.versionScenario?'回读变化':s.task.order?.id!==p.task.order?.id?'任务切换':'';
    if(label&&!chartMarkers.some(m=>Math.abs(m.x-x(s))<8))chartMarkers.push({x:x(s),label});
  }
  const incident=options.caseId&&chartMarkers.find(m=>m.entry?.id===options.caseId);
  if(deep&&incident)rect(incident.x-12,top,24,bottom-top,colors.mark+'14',1);
  if(!indices.length||!samples.some(s=>indices.some(i=>s.values[i]!=null))){
    text(indices.length?'无有效采样 · 趋势留空':'请选择趋势指标',(left+right)/2,(top+bottom)/2,colors.text,'center',13);
  }
  for(const [row,i] of indices.entries()){
    const m=metrics[i],color=colors.ink[i],a=top+(deep?row*rowHeight:0),b=a+rowHeight-pad;
    const max=Math.max(m.max,...samples.map(s=>s.values[i]??0));
    const y=v=>b-(b-a)*v/max;
    if(deep){
      const compact=rowHeight<52;
      text(m.label,0,(a+b)/2-(compact?6:10),colors.text,'left',narrow?12:14);
      text(formatReading(selected.values[i],i)+(narrow&&!compact?'':' '+m.unit),0,(a+b)/2+(compact?9:11),color,
        'left',compact?12:narrow?14:i===2?16:18,650,left-4);
      if(narrow&&!compact)text(m.unit,0,(a+b)/2+26,colors.text,'left',10);
    }
    const gridCount=deep?(rowHeight<42?1:2):rowHeight>128?4:2;
    for(let n=0;n<=gridCount;n++){
      const fy=a+(b-a)*n/gridCount;
      if(deep||!row)path(left,fy,right,fy,colors.grid);
      const value=(gridCount-n)/gridCount;
      const label=relative?Math.round(value*100)+'%':String(+(value*max).toFixed(2));
      if(deep||row===1&&!relative)text(label,right+6,fy,color,'left',11);
      else if(!row)text(label,left-6,fy,relative?colors.text:color,'right',11);
    }
    const draw=(source,reference=false)=>{
      let start,previous;
      function finish(){
        if(start==null)return;
        const tone=reference?colors.ref:color;
        ctx.strokeStyle=tone;ctx.setLineDash(reference?[5,4]:[]);ctx.lineWidth=reference?1.25:1.9;
        ctx.stroke();ctx.setLineDash([]);
        if(start===previous&&!reference)point(x(start),y(source(start)),color,2.6);
        else if(!reference&&(deep||!row)){
          ctx.lineTo(x(previous),b);ctx.lineTo(x(start),b);ctx.closePath();
          const gradient=ctx.createLinearGradient(0,a,0,b);
          gradient.addColorStop(0,color+'54');gradient.addColorStop(1,color+'05');
          ctx.fillStyle=gradient;ctx.fill();
        }
        start=null;
      }
      for(const sample of samples){
        const v=source(sample);
        if(v==null||previous&&sample.time-previous.time>2*sample.intervalMs)finish();
        if(v==null)continue;
        if(!start){start=sample;ctx.beginPath();ctx.moveTo(x(sample),y(v));}
        else ctx.lineTo(x(sample),y(v));
        previous=sample;
      }
      finish();
    };
    draw(s=>s.values[i]);
    if(deep&&options.reference!==false&&[1,3].includes(i))draw(s=>s.reference?.[i],true);
    const v=selected.values[i];
    if(v!=null)point(cursor,y(v),history&&[3,1].includes(i)?colors.mark:color,deep?5:3.7);
    if(deep&&i===3&&incident&&incident.sample.values[i]!=null&&incident.entry.kind==='chip'){
      const label=incident.label+' · '+formatReading(incident.sample.values[i],i)+'%';
      const width=116,px=incident.x+width+8>right?incident.x-width-8:incident.x+8;
      if(px>left&&!narrow){
        rect(px,a-3,width,23,colors.band);
        text(label,px+width/2,a+8,colors.mark,'center',12,600);
      }
    }
  }
  if(!empty&&(deep||history))path(cursor,deep?30:8,cursor,bottom,colors.mark,[4,4]);
  if(deep){
    text('事件标记',0,h-15,colors.text,'left',narrow?12:14);
    path(left,h-15,right,h-15,colors.grid);
  }
  const occupied=deep?chartMarkers.map(m=>[m.x-7,m.x+7]):[];
  for(const {x:px,label,entry} of chartMarkers){
    const color=entry?colors.mark:colors.ink[1],width=Math.min(146,label.length*13+18);
    const labelX=[px+9,px-width-9].find(x=>x>=(deep?left:0)&&x+width<=right&&
      !occupied.some(([l,r])=>x<r&&x+width>l));
    const show=labelX!=null;
    if(deep){
      point(px,h-15,color,5);
      if(show)text(label,labelX,h-15,color,'left',12,500,width);
    }else if(entry||options.observed){
      path(px,top,px,bottom,color,[3,3]);
      const val=entry?.samples.find(s=>s.tick===entry.tick)?.values[indices[0]];
      const max=Math.max(metrics[indices[0]]?.max??0,...samples.map(s=>s.values[indices[0]]??0));
      point(px,val==null||!max?top+5:bottom-(bottom-top)*val/max,color);
      if(show){
        rect(labelX,1,width,22,colors.band);
        text(label,labelX+width/2,12,color,'center',12,550,width-6);
      }
    }
    if(show&&(deep||entry||options.observed))occupied.push([labelX,labelX+width+6]);
  }
  const tip=canvas.nextElementSibling;
  if(empty){
    canvas.onclick=canvas.onpointermove=canvas.onpointerleave=null;
    tip.hidden=true;
    return;
  }
  const markerAt=e=>chartMarkers.find(m=>Math.abs(m.x-(e.clientX-canvas.getBoundingClientRect().left))<7);
  canvas.onpointermove=e=>{
    const s=at(e);
    tip.textContent=[clock(s.time),markerAt(e)?.label,state(s),s.task.trial?'样件试切':s.task.order?.id,
      s.hasProgramPosition?stage(s):null,...indices.map(i=>metrics[i].label+' '+formatReading(s.values[i],i)+' '+metrics[i].unit)]
      .filter(Boolean).join(' · ');
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth-4,e.clientX-canvas.getBoundingClientRect().left+10))+'px';
  };
  canvas.onpointerleave=()=>{tip.hidden=true;};
  canvas.onclick=e=>{
    if(options.observed)return options.selectObservation?.(at(e).observed);
    const entry=markerAt(e)?.entry;
    if(entry&&(!deep||e.clientY-canvas.getBoundingClientRect().top>h-30)){options.openCase(entry);return;}
    if(live.quality==='unavailable')return;
    const s=at(e);
    options.replayPlaying=false;
    options.lockedSeries??=series.slice();
    delete options.selectedRevision;
    options.selectedTick=s.tick;
    options.refresh();
  };
}
