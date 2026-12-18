import {request,sitePath} from './api.js';
import {lookup,when} from './ui.js';
import {timeLabel} from './measurements.js';

// The workspace revision tracks business changes, not sample frequency. Never paint a late response
// over a different workshop, machine, signed-in identity or revision.
export function deviceFeed({context,blocked,render,paint,handle,changed}){
  let active,clock,deadline;
  function stop(){
    active?.controller.abort();
    clearTimeout(active?.timeout);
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
    if(history?.channel)for(const {feedback:f} of history.incidents||[]){
      if(!f?.fresh)continue;
      const ms=remaining(f.capturedAt,history.channel);
      if(ms>0)delay=Math.min(delay,ms);
      else{f.fresh=false;dirty=true;}
    }
    if(Number.isFinite(delay)&&['workshop','monitor','resources'].includes(s.view)){
      deadline=setTimeout(()=>{if(expire())render();},Math.ceil(delay)+1);
    }
    return dirty;
  }
  function sync(){
    const {p,d,s,can}=context();
    const sid=s.view==='monitor'?s.id:'';
    const st=lookup(d.stations,sid);
    const watch=can('stations.read')&&(sid?st?.active&&st.type!=='qc':
      ['workshop','resources'].includes(s.view)&&d.channels?.length);
    if(active&&watch&&active.d===d&&active.sid===sid&&active.p===p)return;
    active?.controller.abort();
    clearTimeout(active?.timeout);
    active=null;
    if(d.observations?.stationId!==sid)delete d.observations;
    if(!watch)return;
    const feed={d,p,sid,controller:new AbortController()};
    active=feed;
    feed.timeout=setTimeout(()=>read(feed),0);
  }
  function current(feed){
    const {p,d,s}=context();
    return active===feed&&feed.d===d&&p===feed.p&&
      (feed.sid?s.view==='monitor'&&s.id===feed.sid:['workshop','resources'].includes(s.view));
  }
  function update(d,sid,next){
    const previous=d.observations;
    if(sid)d.observations={...next,stationId:sid};
    let layout=false;
    for(const row of next.stations){
      const st=lookup(d.stations,row.id);
      if(!st)continue;
      if(st.quality!==(row.quality||'missing')||st.state!==(row.state||'unknown')||st.openCases!==row.openCases)layout=true;
      Object.assign(st,{quality:'missing',state:'unknown',capturedAt:null},row);
    }
    if(sid){
      const signature=payload=>JSON.stringify([payload?.channel,payload?.incidents,payload?.issues]);
      const tab=context().s.monitor.tab;
      const a=previous?.samples.at(-1),b=next.samples.at(-1);
      if(signature(next)!==signature(previous)||a?.tool!==b?.tool||a?.program!==b?.program||
        (tab==='program'||tab==='trend'&&context().s.monitor.analysis==='joint')&&a?.block!==b?.block||
        (tab==='trend'&&context().s.monitor.analysis==='efficiency'&&a?.seq!==b?.seq))layout=true;
    }
    if(expire()||layout)render();
    else if(sid)paint();
    else {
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
      const next=await request(sitePath(p)+'/devices'+(sid?'?stationId='+encodeURIComponent(sid):''),
        {person:p,signal:AbortSignal.any([feed.controller.signal,AbortSignal.timeout(5000)])});
      if(!current(feed)||blocked())return;
      if(next.revision!==d.revision)return changed();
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
      if(dirty)render();
    }finally{
      if(current(feed))feed.timeout=setTimeout(()=>read(feed),sid?2200:4000);
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&active&&expire())render();});
  return {sync,stop,expire};
}
