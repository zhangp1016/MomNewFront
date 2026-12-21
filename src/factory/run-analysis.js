import {request,sitePath} from './api.js';
import {esc,icon} from './ui.js';
import {monitorKinds} from './measurements.js';
import {makeTrace,viewRange,atTime,clamp,sampleOf,sampleTarget,dateAt,clockAt} from './run-trace.js';
import {drawRunChart} from './run-chart.js';
import {inspectFrame} from './run-panel.js';

const dateInput=ms=>dateAt(ms)+'T'+clockAt(ms);
const action=name=>'[data-rt="'+name+'"]';
const historyLabel=ms=>dateAt(ms).slice(5)+' '+clockAt(ms);

// Live updates and the selected trace have different lifetimes. Hold the original rows
// while scrubbing, playing or comparing. Only an explicit return to live consumes the new tail.
function createTraceView(host,scope,handle){
  const q=selector=>host.querySelector(selector);
  const plot=q('.rt-plot'),snap=q('.rt-inspector'),empty=q('.rt-empty'),note=q('.rt-note');
  const form=q('form'),date=q('input[type=datetime-local]'),picker=q('[data-rt-events]');
  const slider=q('[data-rt-scrub]'),play=q(action('play')),rate=q('[data-rt-rate]');
  const {engineering,tasks,stationId,channelId}=scope;
  let active=false,live=true,playing=false,seconds=120,selected=0,drag,pin=null,clock;
  let trace,window,graph,latest,person,quality,serverTime,pending,anchor,lastPayload;
  const current=()=>trace?.rows[selected];
  const btn=id=>q('.rt-main '+action(id));
  const observer=new ResizeObserver(()=>{if(active)plotTrace();});
  const tell=msg=>{note.hidden=!msg;note.textContent=msg||'';};
  const limited=()=>trace?.limited?'采样密集，仅显示中心时间前后各 300 条。':'';
  const slideAt=ms=>clamp(atTime(trace.rows,ms)?.index??0,window.first,window.last);
  function setPlay(on){
    clearTimeout(clock);
    playing=on;
    const text=playing?'暂停':'播放';
    play.innerHTML=icon(playing?'pause':'play')+text;
    play.setAttribute('aria-label',text);
  }
  function cancel(){
    pending?.abort();pending=null;
    host.removeAttribute('aria-busy');
  }
  function stop(){
    if(playing)setPlay(false);
    if(pending){cancel();tell(limited());}
  }
  function detach(){
    active=false;stop();drag=null;observer.disconnect();
  }
  function options(){
    const events=(window?.events||[]).map(e=>`<option value="p${e.index}">${clockAt(e.time,trace.subsecond)}　${esc(e.label)}</option>`);
    // Keep replayable cases discoverable even when their samples have rolled out of the live buffer.
    const history=[];
    if(tasks)for(const item of latest?.incidents||[]){
      const sample=sampleOf(item);
      if(!sample)continue;
      const time=Date.parse(sample.capturedAt);
      if(!Number.isFinite(time)||time<serverTime-7*86400000||
        window?.events.some(e=>e.time===time&&e.ref===item.ref))continue;
      history.push(`<option value="h${sampleTarget(sample)}">${historyLabel(time)}　${esc(monitorKinds[item.category]||'监护事件')}</option>`);
    }
    const html='<option value="">'+(events.length||history.length?'定位事件':'暂无事件')+'</option>'+
      events.join('')+(history.length?'<optgroup label="近 7 天监护记录">'+history.join('')+'</optgroup>':'');
    if(picker.innerHTML!==html)picker.innerHTML=html;
    picker.disabled=!events.length&&!history.length;
  }
  function pointer(){
    const row=current();
    graph?.pointer(row,pin);
    snap.innerHTML=inspectFrame({trace,row,pin,engineering,tasks,live,stale:quality!=='valid'});
    const ms=row?clockAt(row.time,trace.subsecond):'—';
    if(row){
      slider.value=String(row.time-window.start);
      const description=[ms,row.state,row.block,row.tool].filter(Boolean).join(' ');
      slider.setAttribute('aria-valuetext',description);
      plot.setAttribute('aria-valuenow',selected);
      plot.setAttribute('aria-valuetext',description);
    }
    q('output').textContent=ms;
    btn('prev').disabled=!row||selected<=window.first;
    btn('next').disabled=!row||selected>=window.last;
    btn('live').hidden=live&&!pending;
    const fixed=btn('pin');
    fixed.disabled=!pin&&!row?.valid;
    fixed.setAttribute('aria-pressed',!!pin);
    fixed.innerHTML=icon(pin?'close':'locate')+(pin?'取消对照':'固定对照点');
    fixed.setAttribute('aria-label',pin?'取消对照':'固定对照点');
  }
  function plotTrace(){
    if(!window)return;
    graph=drawRunChart(plot,window,trace.subsecond);
    graph?.pointer(current(),pin);
  }
  function layout(center){
    const exists=!!trace?.rows.length;
    window=exists?viewRange(trace,seconds,center):null;
    graph=null;
    for(const el of host.querySelectorAll('[data-seconds]'))el.setAttribute('aria-pressed',Number(el.dataset.seconds)===seconds);
    empty.hidden=exists;
    plot.hidden=!exists;
    if(!exists){
      plot.replaceChildren();
      empty.textContent=latest?'当前设备暂无采样记录。':'正在读取机床采样…';
    }
    slider.disabled=play.disabled=rate.disabled=!exists||window.first===window.last;
    slider.max=seconds*1000;
    plot.setAttribute('aria-valuemin',window?.first??0);
    plot.setAttribute('aria-valuemax',window?.last??0);
    plotTrace();options();pointer();
  }
  function follow(){
    stop();
    pin=anchor=null;live=true;
    trace=makeTrace(latest,engineering);lastPayload=latest;
    selected=Math.max(0,trace.rows.length-1);
    tell(current()&&quality==='stale'?'采集已过期，显示最后收到的记录。':'');
    layout();
  }
  function seek(index,center=false){
    if(!trace.rows.length)return;
    live=false;
    selected=clamp(index,0,trace.rows.length-1);
    if(center||selected<window.first||selected>window.last)layout(current().time);
    else pointer();
  }
  function schedule(){
    const next=trace.rows[selected+1];
    if(selected>=window.last||!next){setPlay(false);return;}
    clock=setTimeout(()=>{
      if(!active||!playing)return;
      seek(selected+1);
      schedule();
    },Math.max(16,(next.time-current().time)/Number(rate.value)));
  }
  function togglePlay(){
    if(playing)return setPlay(false);
    stop();
    seek(selected>=window.last?window.first:selected);
    setPlay(true);schedule();
  }

  async function history(target){
    stop();
    const [ms,seq]=String(target).split(':').map(Number);
    if(!Number.isFinite(ms)||ms<serverTime-7*86400000||ms>serverTime+2000){
      tell('请选择当前时间之前近 7 天内的时刻。');return;
    }
    const token=new AbortController();
    pending=token;
    host.setAttribute('aria-busy','true');
    btn('live').hidden=false;
    tell('正在读取 '+historyLabel(ms)+' 附近的采样…');
    try{
      const params=new URLSearchParams({stationId,channelId,anchor:ms});
      const reply=await request(sitePath(person)+'/device-history?'+params,{person,signal:token.signal});
      if(token!==pending||!active)return;
      const next=makeTrace(reply,engineering);
      if(!next.rows.length){
        tell('指定时段没有采样，仍显示原时段。');return;
      }
      const point=atTime(next.rows,ms,seq);
      if(seq!=null&&!point){
        tell('未找到该事件的原始采样，仍显示原时段。');return;
      }
      live=false;anchor=ms;trace=next;pin=null;
      selected=point?.index??0;
      date.value=dateInput(ms);
      const offset=ms-current().time;
      tell([limited(),offset<0||offset>trace.period*1.5?
        '目标时刻没有采样，已定位到 '+clockAt(current().time)+'。':''].filter(Boolean).join(' '));
      layout(current().time);
    }catch(error){
      if(token!==pending||!active)return;
      if(error.status===401||error.code==='scope_changed'||error.status===403)return handle(error);
      tell(error.code==='channel_closed'?'当前采集通道已变更，请重新打开设备。':
        error.code==='outside_history'?'请选择近 7 天内的时刻。':'历史采样读取失败，仍显示原时段。');
    }finally{
      if(token===pending){cancel();btn('live').hidden=live;}
    }
  }

  function showDate(open){
    form.hidden=!open;
    btn('history').setAttribute('aria-expanded',open);
    if(open){
      if(playing)setPlay(false);
      date.value=dateInput(anchor??current()?.time??serverTime);
      date.focus({preventScroll:true});
    }else if(!pending)tell(limited());
  }
  form.onsubmit=e=>{e.preventDefault();history(Date.parse(date.value));};
  host.addEventListener('click',event=>{
    const el=event.target.closest('[data-rt]');
    if(!el)return;
    const id=el.dataset.rt;
    if(id==='play')return togglePlay();
    if(id==='history'||id==='close-date')return showDate(id==='history'&&form.hidden);
    stop();
    if(id==='earlier'||id==='later'){
      const value=Date.parse(date.value)+(id==='earlier'?-120000:120000);
      if(value<=serverTime&&value>=serverTime-7*86400000)date.value=dateInput(value);
      return history(value);
    }
    if(id==='live'){
      showDate(false);
      return follow();
    }
    if(id==='range'){
      seconds=Number(el.dataset.seconds);
      layout(live?null:current()?.time);
      return;
    }
    if(!current())return;
    if(id==='segment')return seek(Number(el.dataset.index));
    if(id==='start')return seek(atTime(trace.rows,Number(el.dataset.at)).index);
    if(id==='prev'||id==='next')return seek(selected+(id==='prev'?-1:1));
    if(id==='pin'||id==='before'){
      live=false;
      pin=id==='before'?atTime(trace.rows,current().time-8000):pin?null:current();
      pointer();
    }
  });
  picker.onchange=()=>{
    const val=picker.value;
    picker.value='';
    if(!val)return;
    stop();
    if(val[0]==='h')return history(val.slice(1));
    seek(Number(val.slice(1)));
  };
  slider.oninput=()=>{stop();seek(slideAt(window.start+slider.valueAsNumber));};
  slider.onkeydown=e=>{
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','End','Home'].includes(e.key))plot.onkeydown(e);
  };
  rate.onchange=()=>{if(playing){clearTimeout(clock);schedule();}};
  plot.onpointerdown=e=>{
    if(!graph||e.button!==0||!e.isPrimary)return;
    stop();
    plot.focus({preventScroll:true});
    plot.setPointerCapture(e.pointerId);drag=e.pointerId;
    const event=e.target.closest('[data-marker]');
    seek(event?Number(event.dataset.marker):slideAt(graph.time(e.clientX)));
  };
  plot.onpointermove=e=>{
    if(graph&&drag===e.pointerId)seek(slideAt(graph.time(e.clientX)));
  };
  plot.onlostpointercapture=()=>{drag=null;};
  plot.onkeydown=e=>{
    if(!window)return;
    const keys={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,Home:window.first-selected,End:window.last-selected};
    if(e.key===' '){e.preventDefault();if(!play.disabled)togglePlay();return;}
    if(!Object.hasOwn(keys,e.key))return;
    e.preventDefault();stop();seek(clamp(selected+keys[e.key],window.first,window.last));
  };
  function update(ctx,info){
    if(!active)return;
    person=ctx.p;
    latest=info.observations?.channel?.id===channelId?info.observations:null;
    const changed=quality!==info.station.quality;
    quality=info.station.quality;
    serverTime=Date.parse(latest?.asOf||ctx.d.asOf)||Date.now();
    if(live&&!pending&&(!trace||changed||latest!==lastPayload))follow();
    else if(!live)options();
  }
  function attach(slot,ctx,info){
    if(slot!==host)slot.replaceWith(host);
    active=true;
    observer.observe(plot);
    update(ctx,info);
    const target=ctx.s.monitor.traceAt;
    if(target!=null){
      delete ctx.s.monitor.traceAt;
      history(target);
    }
  }
  return {attach,detach,update,hidePicker:()=>{
    if(!active||form.hidden)return false;
    showDate(false);return true;
  }};
}

export function runAnalysis(handle){
  let view,key,owner;
  function clear(){
    view?.detach();view=null;owner=null;key=null;
  }
  function sync(panel,ctx,info){
    const {s,p,can}=ctx;
    const scope={stationId:s.id,channelId:info.channel?.id,assetId:info.channel?.assetId,
      workshop:p.workshop.id,identity:p.id,revision:p.scopeRevision,
      engineering:can('engineering.read'),tasks:can('tasks.read')};
    const next=JSON.stringify(scope);
    if(owner!==s.monitor||key!==next)clear();
    const slot=panel.querySelector('.rt-panel');
    if(!slot){view?.detach();return;}
    key=next;owner=s.monitor;
    view??=createTraceView(slot,scope,handle);
    view.attach(slot,ctx,info);
  }
  return {sync,clear,paint:(ctx,info)=>view?.update(ctx,info),escape:()=>view?.hidePicker()};
}
