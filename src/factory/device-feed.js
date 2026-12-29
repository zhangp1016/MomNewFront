import {request,sitePath} from './api.js';
import {lookup,when} from './ui.js';
import {observationTime,timeLabel} from './measurements.js';
import {pending} from './guard-policy.js';
import {windowChanged} from './station-events.js';
import {labReady,paintStations} from './collection.js';
import {watchingBoard,paintBoard,closeBoard} from './machine-board.js';

const overviewViews=['workshop','resources','studio'];

// The workspace revision tracks business changes, not sample frequency. Never paint a late response
// over a different workshop, machine, signed-in identity or revision.
export function deviceFeed({context,blocked,render,paint,handle,changed}){
  let active,clock,deadline;
  function stop(){
    active?.controller.abort();
    clearTimeout(active?.timeout);
    clearTimeout(active?.statsTimer);
    clearTimeout(deadline);
    active=null;
  }
  // Use the server's clock and monotonic elapsed time. A form, hidden tab or slow poll
  // must not leave a green light on after the channel timeout.
  function expire(){
    clearTimeout(deadline);
    const {d,s}=context();
    if(clock?.d!==d)clock={d,offset:Date.parse(d.asOf)-performance.now()};
    const now=clock.offset+performance.now();
    let dirty=false,delay=Infinity;
    const remaining=(at,channel)=>Date.parse(at)+channel.staleSeconds*1000-now;
    for(const channel of d.channels||[]){
      const st=lookup(d.stations,channel.stationId);
      if(st?.quality!=='valid')continue;
      const ms=remaining(st.capturedAt,channel);
      if(ms>0)delay=Math.min(delay,ms);
      else{st.state='unknown';st.quality='stale';dirty=true;}
    }
    const history=d.observations;
    if(history&&s.view==='monitor'){
      const before=observationTime(history);
      history.observedNow=now;
      // Do not keep a confirmation request live while the next poll is delayed.
      for(const run of history.guard?.runs||[]){
        if(!pending(run))continue;
        if(run.deadline>now)delay=Math.min(delay,run.deadline-now);
        else if(run.deadline>before)dirty=true;
      }
    }
    if(history?.channel)for(const {feedback:f} of history.incidents||[]){
      if(!f?.fresh)continue;
      const ms=remaining(f.capturedAt,history.channel);
      if(ms>0)delay=Math.min(delay,ms);
      else{f.fresh=false;dirty=true;}
    }
    if(Number.isFinite(delay)&&(s.view==='monitor'||overviewViews.includes(s.view))){
      deadline=setTimeout(()=>{if(expire())render();},Math.ceil(delay)+1);
    }
    if(dirty)paintBoard(d);
    return dirty;
  }
  function sync(){
    const {p,d,s,can}=context();
    if(s.view!=='workshop')closeBoard();
    const sid=s.view==='monitor'?s.id:'';
    const st=lookup(d.stations,sid);
    const watch=can('stations.read')&&(sid?st?.active&&!['manual','qc'].includes(st.type):
      overviewViews.includes(s.view)&&d.channels?.length);
    const window=sid&&s.monitor.tab==='trend'&&s.monitor.analysis==='efficiency'&&can('tasks.read')?
      (s.monitor.statisticsWindow||900):0;
    if(active&&watch&&active.d===d&&active.sid===sid&&active.p===p){
      syncStatistics(active,window);
      return;
    }
    active?.controller.abort();
    clearTimeout(active?.timeout);
    clearTimeout(active?.statsTimer);
    active=null;
    if(d.observations?.stationId!==sid){delete d.observations;delete d.statistics;}
    if(!watch)return;
    const feed={d,p,sid,controller:new AbortController()};
    active=feed;
    syncStatistics(feed,window);
    feed.timeout=setTimeout(()=>read(feed),0);
  }
  function syncStatistics(feed,window){
    const {d,p,sid}=feed;
    if(feed.window===window)return;
    feed.window=window;
    clearTimeout(feed.statsTimer);
    feed.report?.abort();
    const channel=d.channels?.find(c=>c.stationId===sid);
    if(!window||!channel)return;
    const report=new AbortController();
    feed.report=report;
    const query=new URLSearchParams({stationId:sid,channelId:channel.id,seconds:window});
    const valid=()=>current(feed)&&!report.signal.aborted;
    async function load(){
      try{
        if(!valid()||blocked()||document.hidden)return;
        const result=await request(sitePath(p)+'/device-statistics?'+query,{person:p,
          signal:AbortSignal.any([report.signal,feed.controller.signal,AbortSignal.timeout(6500)])});
        if(!valid()||blocked())return;
        d.statistics=result;render();
      }catch(error){
        if(!valid())return;
        if(error.status===401||error.code==='scope_changed')return handle(error);
        d.statistics={error:true,window,channelId:channel.id};render();
      }finally{
        if(valid())feed.statsTimer=setTimeout(load,window<=3600?10000:30000);
      }
    }
    feed.statsTimer=setTimeout(load,0);
  }
  function current(feed){
    const {p,d,s}=context();
    return active===feed&&feed.d===d&&p===feed.p&&
      (feed.sid?s.view==='monitor'&&s.id===feed.sid:overviewViews.includes(s.view));
  }
  function update(d,sid,next){
    const previous=d.observations;
    if(sid){
      next={...next,stationId:sid};
      d.observations=next;
    }
    let layout=false;
    for(const row of next.stations){
      const st=lookup(d.stations,row.id);
      if(!st)continue;
      if(st.quality!==(row.quality||'missing')||st.state!==(row.state||'unknown')||
        Boolean(st.capturedAt)!==Boolean(row.capturedAt)||st.openCases!==row.openCases)layout=true;
      Object.assign(st,{quality:'missing',state:'unknown',capturedAt:null,readings:null},row);
    }
    if(!sid)paintBoard(d,next);
    if(sid){
      const signature=payload=>JSON.stringify([payload?.channel,payload?.incidents,payload?.issues,payload?.service,
        payload?.trials,payload?.health?.connected,payload?.health?.disabled,labReady(payload),
        ['guard','archive'].includes(context().s.monitor.tab)?payload?.guard:
          [payload?.guard?.ready,payload?.guard?.runs?.filter(pending)]]);
      const tab=context().s.monitor.tab;
      const a=previous?.samples.at(-1),b=next.samples.at(-1);
      if(signature(next)!==signature(previous)||a?.tool!==b?.tool||a?.program!==b?.program||
        a?.alarm!==b?.alarm||a?.incident?.ref!==b?.incident?.ref||windowChanged(context(),previous,next)||
        (tab==='program'||tab==='trend'&&context().s.monitor.analysis==='joint')&&a?.block!==b?.block)layout=true;
    }
    if(expire()||layout)render();
    else if(sid)paint();
    else {
      paintStations(d);
      const el=document.querySelector('[data-latest-signal]');
      if(el)el.textContent=timeLabel(lookup(d.stations,context().s.id)?.capturedAt);
      for(const stamp of document.querySelectorAll('[data-last-at]')){
        const value=lookup(d.stations,stamp.dataset.lastAt)?.capturedAt;
        stamp.textContent=value?when(value):'等待首条数据';
      }
    }
  }
  async function read(feed){
    const {sid,p,d}=feed;
    try{
      if(!current(feed)||document.hidden||blocked())return;
      const start=performance.now();
      const options=context().s.monitor;
      // Keep the full two-minute trace available even when inspection shows only 30 seconds.
      const range=options?.view==='analysis'&&options.tab==='trend'&&options.analysis!=='efficiency'?
        120:options?.range||180;
      const query=sid?new URLSearchParams({stationId:sid,window:range}):new URLSearchParams();
      if(sid&&d.channels?.length>1)query.set('fleet','1');
      if(!sid&&watchingBoard())query.set('board','1');
      const next=await request(sitePath(p)+'/devices'+(query.size?'?'+query:''),
        {person:p,signal:AbortSignal.any([feed.controller.signal,AbortSignal.timeout(5000)])});
      if(!current(feed)||blocked())return;
      if(next.revision!==d.revision){closeBoard();return changed();}
      clock={d,offset:Date.parse(next.asOf)-start};
      update(d,sid,next);
    }catch(error){
      if(!current(feed)||feed.controller.signal.aborted)return;
      if(error.status===401||error.code==='scope_changed')return handle(error);
      // Retain the historical chart but never show last-known values as current after a failed read.
      let dirty=false;
      for(const st of d.stations)if((!sid||st.id===sid)&&st.quality==='valid'){
        st.state='unknown';st.quality='stale';dirty=true;
      }
      for(const {feedback:f} of d.observations?.incidents||[])if(f?.fresh){f.fresh=false;dirty=true;}
      if(d.observations?.guard?.ready){d.observations.guard.ready=false;dirty=true;}
      if(!sid)paintBoard(d,null,true);
      if(dirty)render();
      else if(sid&&d.observations){
        if(expire())render();
        else paint();
      }
    }finally{
      if(current(feed))feed.timeout=setTimeout(()=>read(feed),sid?1000:2000);
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&active&&expire())render();});
  return {sync,stop,expire};
}
