import {request,sitePath} from './api.js';
import {esc} from './ui.js';
import {metrics,formatReading} from '../monitor/telemetry.js';
import {observationTime} from './measurements.js';
import {clamp,atTime,clockAt,dateAt,makeTrace} from './run-trace.js';
import {drawInspectionChart} from './run-chart.js';

// Missing periods have their own cursor location. Do not carry the last value
// forward into a disconnect or fill an empty window with the previous cycle.
export function inspectionWindow(trace,end,seconds,anchor){
  const start=end-seconds*1000;
  const rows=trace.rows.filter(row=>row.time>=start&&row.time<=end);
  const last=rows.at(-1);
  const missing=last?.valid&&!trace.limited&&end-last.time>=trace.gap?Math.max(1,Math.floor((end-last.time)/1000)):0;
  if(missing){
    rows.push({index:last.index+1,time:last.time+Math.min(trace.period,trace.gap/2),until:end,valid:false,
      state:'缺采',messages:[],values:[null,null,null,null]});
  }
  const markers=rows.filter(row=>row===anchor||row.messages.some(m=>m.start===row.time&&m.tone==='danger'));
  return {start,end,rows,markers,missing};
}

const reading=(row,i)=>metrics[i].label+' '+(row.values[i]==null?'—':formatReading(row.values[i],i)+' '+metrics[i].unit);
export function trendCaption(range,indices,row,precise){
  if(row){
    const values=row.valid?[row.program,row.block,row.tool,...indices.map(i=>reading(row,i)),
      ...row.messages.filter(m=>m.tone==='danger').map(m=>m.label)]:[row.state==='缺采'?'采集中断':row.state];
    return [clockAt(row.time,precise),...values.filter(Boolean)];
  }
  const i=indices[0],peak=range.rows.reduce((best,r)=>r.values[i]!=null&&(!best||best.values[i]<r.values[i])?r:best,null);
  const parts=peak?[metrics[i].label+'峰值 '+formatReading(peak.values[i],i)+' '+metrics[i].unit,clockAt(peak.time,precise)]:
    [metrics[i].label+'暂无有效读数'];
  if(range.missing)parts.push('末段缺采 '+range.missing+' 秒');
  return parts;
}

// Keep only the chart's observation set frozen. New samples still drive the
// machine, latest readings, alarm, and request deadline during inspection.
export function inspectionTrendView(handle){
  let owner,key,host,plot,latest,person,serverTime,engineering,channelId,stationId;
  let trace,range,graph,hover,held,drag,lookup,note='';
  const resize=new ResizeObserver(()=>{if(host)draw();});
  const q=selector=>host.querySelector(selector);
  const metricsShown=()=>owner.inspectionMetrics;
  function cancel(){
    lookup?.abort();lookup=null;
    host?.removeAttribute('aria-busy');
  }
  function clear(){
    cancel();resize.disconnect();
    key=owner=host=plot=latest=person=trace=range=graph=hover=held=drag=null;
    note='';
  }
  function describe(){
    const row=held?.row||hover;
    graph?.pointer(row);
    const output=q('.ip-snapshot');
    const caption=trendCaption(range,metricsShown(),row,trace.subsecond);
    const label=held?'历史 '+(dateAt(row.time)!==dateAt(serverTime)?dateAt(row.time)+' ':''):hover?'查看 ':'';
    const value=label+caption[0];
    const current=row||range.rows.at(-1);
    plot.setAttribute('aria-valuenow',current?.index??0);
    plot.setAttribute('aria-valuetext',current?trendCaption(range,metricsShown(),current,trace.subsecond).join('，'):'没有采样');
    output.innerHTML=note?`<span role="status">${esc(note)}</span>`:
      !current?'':`<b>${esc(value)}</b>`+caption.slice(1).map(s=>`<span>${esc(s)}</span>`).join('');
    q('[data-ip-latest]').hidden=!held&&!lookup&&!note;
  }
  function draw(){
    graph=null;
    const exists=!!range.rows.length,empty=q('.ip-empty');
    empty.hidden=exists;
    plot.hidden=!exists;
    if(exists){
      plot.setAttribute('aria-valuemin',range.rows[0].index);
      plot.setAttribute('aria-valuemax',range.rows.at(-1).index);
      graph=drawInspectionChart(plot,range,metricsShown());
    }else{
      plot.replaceChildren();
      empty.textContent=latest?'当前时段暂无采样':'正在读取机床采样…';
    }
    describe();
  }
  function layout(){
    const select=q('#monitor-range');
    const remote=held?.anchor!=null;
    for(const choice of select.options)choice.disabled=remote&&Number(choice.value)>120;
    const seconds=remote?held.seconds:owner.range;
    select.value=String(seconds);
    // Keep the historical window fixed at lookup time, even if fresh samples arrive.
    const end=remote?Math.min(held.asOf,held.anchor+seconds*500):held?.end??Math.max(trace.last||0,serverTime);
    range=inspectionWindow(trace,end,seconds,held?.event);
    if(hover)hover=atTime(range.rows,hover.time,hover.seq);
    draw();
  }
  function follow(){
    cancel();
    held=hover=drag=null;note='';
    trace=makeTrace(latest,engineering);
    layout();
  }
  function choose(row){
    if(!row)return;
    cancel();hover=null;note='';
    held={end:range.end,...held,row};
    describe();
  }
  function point(event){
    if(!graph)return;
    const marker=event.target.closest('[data-marker]');
    if(marker)return range.rows.find(r=>r.index===Number(marker.dataset.marker));
    return atTime(range.rows,graph.time(event.clientX));
  }
  function bind(){
    q('[data-ip-latest]').onclick=()=>{follow();plot.focus({preventScroll:true});};
    plot.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary)return;
      const row=point(e);
      if(!row)return;
      plot.focus({preventScroll:true});drag=e.pointerId;plot.setPointerCapture(drag);
      choose(row);
    };
    plot.onpointermove=e=>{
      if(drag===e.pointerId)return choose(point(e));
      if(!held&&!lookup&&e.pointerType==='mouse'){hover=point(e);describe();}
    };
    plot.onpointerleave=()=>{if(hover){hover=null;describe();}};
    plot.onlostpointercapture=()=>{drag=null;};
    plot.onkeydown=e=>{
      const rows=range.rows;
      if(!rows.length)return;
      const index=held?held.row.index-rows[0].index:rows.length-1;
      const target={ArrowLeft:index-1,ArrowRight:index+1,ArrowDown:index-1,ArrowUp:index+1,Home:0,End:rows.length-1};
      if(!Object.hasOwn(target,e.key))return;
      e.preventDefault();
      choose(rows[clamp(target[e.key],0,rows.length-1)]);
    };
  }
  async function locate(target){
    const [time,seq]=String(target).split(':').map(Number);
    if(!Number.isFinite(time)||!host)return;
    cancel();
    hover=null;
    const found=atTime(trace.rows,time,seq);
    if(found?.time===time&&time>=range.start&&time<=range.end){
      choose(found);held.event=found;layout();
      return;
    }
    const controller=new AbortController();
    lookup=controller;
    host.setAttribute('aria-busy','true');
    note='正在读取事发时段…';describe();
    try{
      const params=new URLSearchParams({stationId,channelId,anchor:time});
      const response=await request(sitePath(person)+'/device-history?'+params,{person,signal:controller.signal});
      if(lookup!==controller)return;
      const saved=makeTrace(response,engineering);
      const row=atTime(saved.rows,time,seq);
      if(row?.time!==time){note='未找到该事件的原始采样，仍显示原时段。';return;}
      trace=saved;
      held={anchor:time,asOf:Math.max(saved.last,Date.parse(response.asOf)||serverTime),seconds:120,row,event:row};
      note='';
    }catch(error){
      if(lookup!==controller)return;
      if(error.status===401||error.status===403||error.code==='scope_changed')return handle(error);
      note=error.code==='outside_history'?'事发时刻超出近 7 天可回看范围。':
        error.code==='channel_closed'?'设备采集通道已变更。':'历史采样读取失败，仍显示原时段。';
    }finally{
      if(lookup===controller){cancel();layout();}
    }
  }
  function paint(ctx,info){
    if(!host)return;
    latest=info.observations?.channel?.id===channelId?info.observations:null;
    serverTime=observationTime(latest)||Date.parse(ctx.d.asOf)||Date.now();
    if(!held&&!lookup){
      trace=makeTrace(latest,engineering);
      layout();
    }
  }
  function sync(panel,ctx,info){
    const {s,p,can}=ctx;
    const slot=panel.querySelector('.ip-trend');
    const next=JSON.stringify([p.id,p.workshop.id,p.scopeRevision,s.id,info.channel?.id,info.channel?.assetId,
      can('engineering.read'),can('tasks.read')]);
    if(!slot||owner!==s.monitor||key!==next)clear();
    if(!slot)return;
    key=next;owner=s.monitor;person=p;
    stationId=s.id;channelId=info.channel.id;engineering=can('engineering.read');
    if(host)slot.replaceWith(host);
    else{
      host=slot;plot=q('#monitor-chart');bind();
      resize.observe(q('.ip-chart'));
    }
    paint(ctx,info);
    if(held||lookup)layout();
  }
  function changeRange(seconds){
    if(held?.anchor!=null){
      held.seconds=seconds;
      held.row=held.event;
      layout();
    }else{
      owner.range=seconds;
      follow();
    }
  }
  return {clear,sync,paint,locate,changeRange,
    target:()=>held?.row.seq!=null?held.row.time+':'+held.row.seq:null,
    escape:()=>{if(!host||!held&&!lookup&&!note)return false;follow();return true;}};
}
