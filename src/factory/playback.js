import {request,sitePath,saveBlob} from './api.js';
import {esc,icon} from './ui.js';
import {metricOrder,metrics,formatReading} from '../monitor/telemetry.js';
import {drawMeasurements,valuesOf,monitorKinds,sampleText,timeLabel,operatingMode} from './measurements.js';

export function exampleSignals(){
  // This fixed historical fixture is only created on entry to the isolated viewer.
  const samples=Array.from({length:90},(_,seq)=>{
    const capturedAt=new Date(Date.UTC(2025,0,1,1,0,seq)).toISOString();
    if(seq>=48&&seq<54)return {seq,capturedAt,state:'offline'};
    const alarm=seq>=66&&seq<74,run=seq>=5&&seq<69,cut=run&&seq%20>=4;
    const load=cut?Math.round(47+8*Math.sin(seq*.5)+(seq===66?32:0)):run?12:0;
    const row={seq,capturedAt,state:alarm?'alarm':run?'running':'idle',rpm:run?2400:0,
      loadPct:load,powerKw:Math.round(load*.07*10)/10,feedMmMin:cut?350:0,tool:'T06',
      program:'EXAMPLE',block:'N'+Math.floor(seq/5)*10,counter:Math.floor(seq/25)};
    if(seq>28&&seq<33)delete row.loadPct;
    if(alarm)row.alarm='样例 · 监护信号待核实';
    if(seq===66)row.incident={ref:'EX-01',category:'chipping',source:'示例监测器',policy:'示例 A',detail:'疑似崩刃'};
    if(seq===70)row.feedback={ref:'EX-01',source:'示例信号',state:'stopped'};
    return row;
  });
  return {samples,staleSeconds:5};
}

export function readRecording(raw){
  const body=raw.replace(/^\uFEFF/,'').trim();
  let data;
  try{data=JSON.parse(body);}
  catch{data=body.split(/\r?\n/).filter(row=>row.trim()).map(row=>JSON.parse(row));}
  if(Array.isArray(data))data={samples:data};
  if(data?.seq!=null)data={samples:[data]};
  if(!Array.isArray(data?.samples)||!data.samples.length||data.samples.length>600||
     Object.keys(data).some(k=>!['samples','staleSeconds'].includes(k)))throw Error('shape');
  return data;
}

const eventName=row=>row.incident?monitorKinds[row.incident.category]:
  row.feedback?'反馈 · '+({stopped:'停止',moving:'运动',unknown:'未知'})[row.feedback.state]:row.alarm;
const stateLabel={running:'运行',idle:'待机',alarm:'告警',unknown:'未知',offline:'离线'};
const title='回放联调';
export function openPlayback(ctx,handle,incidentId,at){
  const dialog=document.createElement('dialog');
  dialog.className='fx-playback';
  dialog.setAttribute('aria-label',title);
  const stored=ctx.d.observations?.stationId===ctx.s.id&&ctx.d.observations?.samples.length?ctx.d.observations:null;
  const channel=ctx.d.channels?.find(c=>c.stationId===ctx.s.id);
  const incident=stored?.incidents?.find(c=>c.id===incidentId);
  const signal=incident?.evidence.sample||incident?.evidence.atReport||
    (Number.isFinite(at)?{capturedAt:new Date(at).toISOString()}:null);
  const localTime=value=>{
    const date=new Date(value);
    return new Date(date-date.getTimezoneOffset()*60000).toISOString().slice(0,19);
  };
  dialog.innerHTML=`<header>${icon('history')}<h2>${title}</h2><span>隔离回放</span>
    <button type="button" data-player="exit" aria-label="关闭回放">${icon('close')}</button></header>
    <div class="fx-playback-scroll">
      <div class="fx-playback-source">
        <select aria-label="回放数据源">${channel?'<option value="window">指定时间</option>':''}${stored?'<option value="history">最近采样</option>':''}
          <option value="example">内置样例</option></select>
        <button type="button" data-player="open">${icon('file')}导入记录</button>
        <input hidden type="file" accept=".json,.ndjson,.jsonl">
        <button type="button" data-player="save">${icon('download')}下载样例</button>
        <small>JSON / NDJSON · 最多 600 条，128 KB</small>
      </div>
      <form class="fx-playback-range" hidden>
        <label>中心时间 <input type="datetime-local" required step="1" aria-label="中心时间"></label>
        <button type="submit">读取记录</button><small>按本机时间查最近 7 天，前后各 60 秒</small>
      </form>
      <p role="status" aria-live="polite"></p>
      <p role="alert" hidden></p>
      <section data-playback-view hidden>
        <div class="fx-playback-meta"><b></b><span></span></div>
        <div class="fx-playback-metrics"></div>
        <div class="fx-playback-plot"><canvas data-measure-chart aria-label="回放机床参数"></canvas>
          <div class="monitor-chart-tip" hidden></div></div>
        <div class="fx-playback-tools">
          <button data-player="play" aria-label="播放"></button>
          <button data-player="prev" aria-label="上一条">${icon('arrow')}</button>
          <input type="range" min="0" aria-label="回放位置">
          <button data-player="next" aria-label="下一条">${icon('arrow')}</button>
          <output></output>
          <select aria-label="回放步速"><option value="1">1 条/秒</option><option value="2">2 条/秒</option><option value="5">5 条/秒</option></select>
        </div>
        <div class="fx-playback-events"></div>
      </section>
    </div><footer>仅在此窗口核对信号。导入内容由本机服务校验，不写入设备状态或监护记录。</footer>`;
  document.body.append(dialog);
  const el=s=>dialog.querySelector(s),view=el('[data-playback-view]'),error=el('[role=alert]');
  const source=el('.fx-playback-source select'),file=el('input[type=file]'),range=el('[type=range]');
  const band=el('.fx-playback-range'),anchor=el('input[type=datetime-local]'),notice=el('[role=status]');
  source.value=signal&&channel?'window':stored?'history':'example';
  anchor.value=localTime(signal?.capturedAt||stored?.asOf||Date.now());
  const speed=el('.fx-playback-tools select'),play=el('[data-player=play]');
  let dataset,index=0,timer,loading=0,imported,filename,controller;
  function draw(){
    if(!dataset||!dialog.open||view.hidden)return;
    const row=dataset.samples[index];
    drawMeasurements(dialog,{expanded:true,metrics:metricOrder},dataset,row,sample=>{
      if(sample)seek(dataset.samples.indexOf(sample));
    });
  }
  const observer=new ResizeObserver(draw);
  observer.observe(el('.fx-playback-plot'));
  function controls(){
    play.setAttribute('aria-label',timer?'暂停':'播放');
    play.innerHTML=icon(timer?'pause':'play');
    el('[data-player=prev]').disabled=index===0;
    el('[data-player=next]').disabled=index===dataset.samples.length-1;
  }
  function seek(n,pause=true){
    if(!dataset)return;
    index=Math.max(0,Math.min(dataset.samples.length-1,n));
    if(pause||index===dataset.samples.length-1){clearInterval(timer);timer=null;}
    const row=dataset.samples[index],values=valuesOf(row);
    el('.fx-playback-meta b').textContent=(source.value==='file'?filename:source.selectedOptions[0].textContent)+' · '+stateLabel[row.state]+' · '+localTime(row.capturedAt).slice(5,10)+' '+timeLabel(row.capturedAt);
    el('.fx-playback-meta span').innerHTML=`${sampleText(row)}${row.mode?' · '+operatingMode(row.mode):''}${row.counter!=null?' · 计数 '+row.counter:''}　#${row.seq}${dataset.duplicates?' · 已去重 '+dataset.duplicates+' 条':''}`;
    el('.fx-playback-metrics').innerHTML=metricOrder.map(i=>`<div><span>${metrics[i].label}</span><b>${formatReading(values[i],i)}</b> <small>${metrics[i].unit}</small></div>`).join('');
    el('output').textContent=(index+1)+' / '+dataset.samples.length;
    range.value=index;
    range.setAttribute('aria-valuetext',timeLabel(row.capturedAt)+' · '+stateLabel[row.state]);
    controls();draw();
  }
  function start(){
    if(timer||!dataset)return;
    if(index===dataset.samples.length-1)seek(0);
    timer=setInterval(()=>seek(index+1,false),1000/Number(speed.value));
    controls();
  }
  async function load(){
    const turn=++loading;
    const windowed=source.value==='window';
    band.hidden=!windowed;
    notice.textContent='正在读取…';
    clearInterval(timer);timer=null;dataset=null;
    view.hidden=true;error.hidden=true;
    controller?.abort();
    controller=new AbortController();
    try{
      const body=windowed?null:source.value==='file'?imported:source.value==='history'?
        {samples:stored.samples,staleSeconds:stored.channel.staleSeconds}:exampleSignals();
      const opts={person:ctx.p,signal:controller.signal},path=sitePath(ctx.p);
      const when=Date.parse(anchor.value);
      const target=windowed&&signal&&Number.isFinite(when)&&localTime(signal.capturedAt)===localTime(when)?Date.parse(signal.capturedAt):when;
      const reply=windowed?await request(path+'/device-history?'+new URLSearchParams({
        channelId:channel.id,stationId:ctx.s.id,anchor:target}),opts):
        await request(path+'/device-replay',{...opts,method:'POST',body});
      if(turn!==loading||!dialog.open)return;
      notice.textContent=!reply.samples.length?'此时间段没有采样，请更换时间。':
        reply.limited?'数据较密，显示距中心时间最近的前后各 300 条。':'';
      if(!reply.samples.length)return;
      dataset=reply;
      range.max=dataset.samples.length-1;
      view.hidden=false;
      el('.fx-playback-events').innerHTML=dataset.samples.map((s,i)=>{
        const label=eventName(s)||(s.state==='offline'&&dataset.samples[i-1]?.state!=='offline'?'采集中断':'');
        if(!label||(!s.incident&&!s.feedback&&s.alarm&&s.alarm===dataset.samples[i-1]?.alarm))return '';
        return `<button data-step="${i}">${icon('locate')}${esc(timeLabel(s.capturedAt))}　${esc(label)}</button>`;
      }).join('')||'暂无记录中的事件标记';
      const selected=windowed?dataset.samples.reduce((best,row,i)=>
        Math.abs(Date.parse(row.capturedAt)-target)<Math.abs(Date.parse(dataset.samples[best].capturedAt)-target)?i:best,0):0;
      const exact=windowed&&signal?dataset.samples.findIndex(s=>s.seq===signal.seq&&Date.parse(s.capturedAt)===target):-1;
      seek(exact>=0?exact:source.value==='history'?dataset.samples.length-1:selected);
    }catch(e){
      if(turn!==loading||!dialog.open)return;
      if(e.status===401||e.status===403){dialog.close();return handle(e);}
      notice.textContent='';
      error.hidden=false;
      error.textContent=e.code==='outside_history'?'请选择最近 7 天内已发生的时间。':e.code==='sample_conflict'?'采样序号重复且内容冲突，请核对文件。':
        e.status===422?'记录格式不符，请参考下载样例核对时间、状态和字段。':e.message;
    }
  }
  file.onchange=async()=>{
    const f=file.files[0];
    if(!f)return;
    file.value='';
    try{
      if(f.size>131072)throw Error('size');
      imported=readRecording(await f.text());filename=f.name;
      if(!el('option[value=file]'))source.add(new Option('导入记录','file'));
      source.value='file';await load();
    }catch{
      error.hidden=false;error.textContent='导入失败。请选择 128 KB 以内、最多 600 条的 JSON 或 NDJSON 采样文件。';
    }
  };
  source.onchange=load;
  band.onsubmit=e=>{e.preventDefault();load();};
  range.oninput=()=>seek(Number(range.value));
  speed.onchange=()=>{if(timer){seek(index);start();}};
  dialog.onclick=event=>{
    const btn=event.target.closest('button');
    if(!btn)return;
    if(btn.dataset.step)return seek(Number(btn.dataset.step));
    switch(btn.dataset.player){
      case 'exit':dialog.close();break;
      case 'open':file.click();break;
      case 'play':if(timer)seek(index);else start();break;
      case 'prev':seek(index-1);break;
      case 'next':seek(index+1);break;
      case 'save':saveBlob(new Blob([JSON.stringify(exampleSignals(),null,2)],{type:'application/json'}),'MiniMOM-回放样例.json');break;
    }
  };
  dialog.onclose=()=>{loading++;controller?.abort();clearInterval(timer);observer.disconnect();dialog.remove();};
  dialog.showModal();load();
}
