import {icon} from '../components/icons.js';
import {metrics,metricOrder} from './signals.js';
import {listing,highlightBlock} from './program.js';

export const clock=time=>new Date(time).toTimeString().slice(0,8);
const rangeChoices=[30,60,120,360];
const tones=['#92a5ff','#ecb566','#7de5a6','#49e2ed'];
const lightTones=['#3154b2','#ad6114','#268256','#017d96'];
const palette=()=>document.documentElement.dataset.theme==='light'?lightTones:tones;

export function sparkline(values,max,id){
  const peak=Math.max(...values.filter(v=>v!==null));
  const floor=Math.min(...values.filter(v=>v!==null));
  const scale=Math.max(.17*max,peak-floor);
  const offset=Math.max(0,(peak+floor-scale)/2);
  const paths=[];
  let path;
  values.forEach((value,i)=>{
    if(value==null){path=null;return;}
    if(!path){path=[];paths.push(path);}
    path.push([(110*i/Math.max(1,values.length-1)).toFixed(1),(28-24*(value-offset)/scale).toFixed(1)]);
  });
  return `<defs><linearGradient id="spark-${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".27"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>`+
    paths.map(p=>`<polygon fill="url(#spark-${id})" points="${p[0][0]},32 ${p.join(' ')} ${p.at(-1)[0]},32"/><polyline points="${p.join(' ')}" stroke="currentColor" fill="none" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`).join('');
}

export function renderAnalysis(machine,status,options){
  const mode=options.analysis??'trend',joint=mode==='joint',efficiency=mode==='efficiency';
  const controls=`<div class="monitor-analysis-modes" role="group" aria-label="运行分析视图">
    ${[['trend','趋势'],['joint','联合分析'],['efficiency','运行效率']].map(([id,label])=>`<button data-action="monitor-analysis" data-id="${id}" aria-pressed="${mode===id}">${label}</button>`).join('')}
    </div>`;
  if(efficiency)return `<div class="monitor-section"><div class="monitor-section-head">${controls}
    <label>统计范围 <select id="monitor-efficiency-range"><option value="shift">当前模拟班次</option><option value="session">本次会话</option></select></label>
    </div><div id="monitor-efficiency"></div></div>`;
  const header=`<div class="monitor-trend-controls">${controls}
    <div class="monitor-choices" role="group" aria-label="趋势指标">
    ${metricOrder.map(i=>`<label><input type="checkbox" data-monitor-metric="${i}" ${(options.metrics??[3]).includes(i)?'checked':''}>${metrics[i].label}</label>`).join('')}
    </div>
    <div class="monitor-trend-tools">
      <select id="monitor-range" aria-label="趋势时间窗口">${rangeChoices.map(n=>`<option value="${n}" ${n===(options.range??60)?'selected':''}>近 ${n>=120?n/60+' 分钟':n+' 秒'}</option>`).join('')}</select>
      <button data-action="monitor-replay-play" id="monitor-replay-play">${icon('play')}回放</button>
    </div></div>`;
  const chart=`<div class="monitor-trend">
    <div class="monitor-chart-wrap">
      <canvas id="monitor-chart" aria-label="模拟参数趋势，可点击采样点进入回放，也可使用回放按钮"></canvas>
      <div class="monitor-chart-tip" hidden></div>
    </div>
    <div class="monitor-replay" hidden>
      <button data-action="monitor-replay-step" data-id="-1" aria-label="上一个采样点">${icon('arrow')}</button>
      <input id="monitor-replay-slider" aria-label="历史回放时间" type="range" min="0" max="1" value="1">
      <button data-action="monitor-replay-step" data-id="1" aria-label="下一个采样点">${icon('arrow')}</button>
      <select id="monitor-replay-speed" aria-label="回放速度"><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select>
      <span id="monitor-replay-time">实时</span><button data-action="monitor-live">${icon('reset')}返回实时</button>
    </div></div>`;
  return `<div class="monitor-analysis">${header}
    <div class="monitor-analysis-body ${joint?'monitor-joint':''}">${chart}${joint?listing(status,machine.kind):''}</div>
    ${joint?'<div id="monitor-history-info"></div>':''}</div>`;
}

function efficiency({panel,status,options}){
  const root=panel.querySelector('#monitor-efficiency');
  if(!status.connected){root.innerHTML='<div class="monitor-empty">没有有效采集记录，无法统计运行效率。</div>';return;}
  const selector=panel.querySelector('#monitor-efficiency-range');
  selector.value=options.efficiencyRange??'shift';
  const session=options.efficiencyRange==='session';
  const s=session?options.stats:options.shiftStats??options.stats;
  const segments=[['加工',s.cutting,'#39b991'],['准备与结束',s.preparing,'#648eb4'],['暂停或停止',s.paused,'#d0a45a'],['待机',s.idle,'#8294ab'],['报警',s.alarm,'#cd5a65']];
  const share=s.observed?Math.round(s.cutting/s.observed*100)+'%':'—';
  root.innerHTML=`<div class="efficiency-bar">${segments.map(([name,n,c])=>`<span style="flex:${n};background:${c}" title="${name} ${n} 秒"></span>`).join('')}</div>
    <div class="efficiency-cards">${segments.map(([name,n,c])=>`<div><small><i style="background:${c}"></i>${name}</small><strong>${n} s</strong></div>`).join('')}
    <div><small>加工占比</small><strong>${share}</strong></div></div>
    <p>${session?'本次会话':'模拟班次 08:00–20:00 / 20:00–08:00'} · 有效采样 ${s.observed} 秒 · 循环结束 ${s.cycles} 次 · 只累计页面打开期间的采样${options.sessionOnly?' · 本次统计未保存':''}</p>
    <p>OEE 暂不可用，尚缺计划生产时间、标准节拍和同一统计时段的产量与合格数。</p>`;
}

export function stateRuns(samples){
  const runs=[];
  for(const [index,sample] of samples.entries()){
    const name=sample.state==='执行中'?sample.moving?'运行':'准备':sample.state;
    if(runs.at(-1)?.name===name)runs.at(-1).end=index+1;
    else runs.push({start:index,end:index+1,name});
  }
  return runs;
}

function drawChart({panel,options,selected,history,live,series}){
  const canvas=panel.querySelector('#monitor-chart');
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(w<120||h<65)return;
  const ratio=Math.min(devicePixelRatio||1,2);
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  }
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
  const range=options.range??60;
  const end=selected===live?series.length:Math.min(series.length,Math.max(range,series.indexOf(selected)+Math.ceil(range/2)));
  const samples=series.slice(Math.max(0,end-range),end);
  const indices=options.metrics??[3],single=indices.length===1?metrics[indices[0]]:null;
  const light=document.documentElement.dataset.theme==='light',colors=palette();
  const text=light?'#446179':'#b8cfe2',line=light?'#98b0ca80':'#6a89a744';
  const left=w>630?111:43,right=w-12,top=h>110?37:24,bottom=h-22;
  const x=i=>left+i*(right-left)/Math.max(1,samples.length-1);
  const y=f=>bottom-f*(bottom-top);
  const stateColors={'准备':'#90abc6','运行':'#53d5ac','报警':'#fb9292','暂停':'#f0c47b','已停机':'#ffb885','待核实':'#f59b8a','采集中断':'#efb872'};
  ctx.font='12px "Segoe UI", "Microsoft Yahei", sans-serif';ctx.textBaseline='middle';ctx.textAlign='left';
  if(left>50){
    ctx.fillStyle=text;ctx.fillText('机床状态',0,11);
    ctx.fillText(single?.label??'相对量程',0,(top+bottom)/2-5);
    if(bottom-top>43)ctx.fillText(single?.unit??'%',0,(top+bottom)/2+14);
  }
  const barHeight=h>110?21:15;
  for(const {name,start,end} of stateRuns(samples)){
    const a=start===0?left:x(start-.5),b=end===samples.length?right:x(end-.5);
    ctx.fillStyle=stateColors[name]??'#9aaec1';
    ctx.beginPath();ctx.roundRect(a,1,Math.max(1,b-a-1),barHeight,3);ctx.fill();
    if(b-a>name.length*12+6){
      ctx.textAlign='center';ctx.fillStyle='#10263b';ctx.fillText(name,(a+b)/2,1+barHeight/2);
    }
  }
  ctx.textAlign='right';
  const rows=bottom-top>102?4:bottom-top>52?2:1;
  for(let i=0;i<=rows;i++){
    const f=i/rows;
    ctx.strokeStyle=line;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,y(f));ctx.lineTo(right,y(f));ctx.stroke();
    ctx.fillStyle=text;ctx.fillText(single?(f*single.max).toFixed(single.digits??0):Math.round(f*100)+'%',left-9,y(f));
  }
  const ticks=Math.min(6,Math.max(1,Math.floor((right-left)/128)));
  for(let i=0;i<=ticks;i++){
    const k=Math.round((samples.length-1)*i/ticks);
    ctx.strokeStyle=line;ctx.beginPath();ctx.moveTo(x(k),top);ctx.lineTo(x(k),bottom);ctx.stroke();
    ctx.textAlign=!i?'left':i===ticks?'right':'center';ctx.fillText(clock(samples[k].time),x(k),h-7);
  }
  const selectedX=x(samples.indexOf(selected));
  const valid=samples.some(s=>s.available);
  if(!valid||!indices.length){
    ctx.textAlign='center';ctx.fillText(!valid?'无有效采样 · 不绘制趋势':'请选择趋势指标',(left+right)/2,(top+bottom)/2);
  }
  for(const i of indices){
    const gradient=ctx.createLinearGradient(0,top,0,bottom);
    gradient.addColorStop(0,colors[i]+'71');gradient.addColorStop(1,colors[i]+'03');
    let start=null;
    ctx.lineWidth=2;ctx.lineJoin='round';ctx.strokeStyle=colors[i];
    samples.forEach((sample,k)=>{
      const v=sample.values[i];
      if(v==null)return;
      const yy=y(v/metrics[i].max);
      if(start===null){start=x(k);ctx.beginPath();ctx.moveTo(start,yy);}else ctx.lineTo(x(k),yy);
      if(samples[k+1]?.values[i]==null){
        ctx.stroke();
        if(single){ctx.lineTo(x(k),bottom);ctx.lineTo(start,bottom);ctx.closePath();ctx.fillStyle=gradient;ctx.fill();}
        start=null;
      }
    });
    if(selected.values[i]!=null){
      ctx.fillStyle=colors[i];ctx.beginPath();ctx.arc(selectedX,y(selected.values[i]/metrics[i].max),3.7,0,Math.PI*2);ctx.fill();
    }
  }
  // The same time axis carries task boundaries, version evidence and interruptions.
  const notes=samples.map((s,i)=>{
    const prev=samples[i-1];if(!prev)return '';
    if(s.quality!==prev.quality)return s.available?'采集有效':s.state;
    if(s.guard.id!==prev.guard.id)return s.guard.summary;
    if(s.versionScenario!==prev.versionScenario)return '程序回读变化';
    if(s.task.order?.id!==prev.task.order?.id)return '任务切换';
    return '';
  });
  ctx.textAlign='center';
  notes.forEach((note,i)=>{
    if(!note)return;
    const at=x(i);
    ctx.fillStyle=note==='任务切换'?'#81a5e6':'#efae50';
    ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=1;ctx.setLineDash([2,4]);
    ctx.beginPath();ctx.moveTo(at,top);ctx.lineTo(at,bottom);ctx.stroke();
    ctx.setLineDash([]);ctx.beginPath();ctx.arc(at,top+2,3.5,0,Math.PI*2);ctx.fill();
    if(at>left+40&&at<right-45&&bottom-top>70)ctx.fillText(note.split(' · ')[0],at,top+16,84);
  });
  if(history){
    ctx.strokeStyle=light?'#b46213':'#ffd681';ctx.lineWidth=1.5;ctx.setLineDash([3,3]);ctx.beginPath();
    ctx.moveTo(selectedX,0);ctx.lineTo(selectedX,bottom);ctx.stroke();ctx.setLineDash([]);
  }
  const tip=canvas.nextElementSibling;
  const at=e=>samples[Math.max(0,Math.min(samples.length-1,Math.round((e.clientX-canvas.getBoundingClientRect().left-left)/(right-left)*(samples.length-1))))];
  const format=(s,i)=>metrics[i].label+' '+(s.values[i]==null?'—':s.values[i].toFixed(metrics[i].digits??0)+' '+metrics[i].unit);
  const info=panel.querySelector('#monitor-history-info');
  if(info)info.textContent=[(history?'回放 ':'实时 ')+clock(selected.time),history&&['break','stopped','chip'].includes(selected.guard.id)?selected.guard.summary:'',selected.hasProgramPosition?selected.stage.block+' '+selected.stage.name:selected.state,...metricOrder.map(i=>format(selected,i)),
    selected.hasProgramPosition?'示意位移 '+selected.pose.map((v,i)=>'XYZ'[i]+' '+v.toFixed(2)).join(' '):''].filter(Boolean).join(' · ');
  canvas.onpointermove=e=>{
    const s=at(e);
    tip.textContent=[clock(s.time),s.state,notes[samples.indexOf(s)],s.task.trial?'样件试切':s.task.order?.id,...indices.map(i=>format(s,i))].filter(Boolean).join('  ·  ');
    tip.hidden=false;
    tip.style.left=Math.min(w-tip.offsetWidth-4,Math.max(0,e.clientX-canvas.getBoundingClientRect().left+10))+'px';
  };
  canvas.onpointerleave=()=>{tip.hidden=true;};
  canvas.onclick=valid?e=>{options.replayPlaying=false;delete options.selectedRevision;options.selectedTick=at(e).tick;tip.hidden=true;options.refresh?.();}:null;
}

export function updateAnalysis(context){
  const {panel,options,selected,live,history}=context;
  if(options.analysis==='efficiency'){efficiency(context);return;}
  const colors=palette();
  panel.querySelectorAll('[data-monitor-metric]').forEach(el=>el.style.accentColor=colors[Number(el.dataset.monitorMetric)]);
  const slider=panel.querySelector('#monitor-replay-slider');
  slider.parentElement.hidden=!history;
  slider.min=String(options.samples[0].tick);slider.max=String(live.tick);slider.value=String(selected.tick);
  panel.querySelector('#monitor-replay-speed').value=String(options.replaySpeed??1);
  const play=panel.querySelector('#monitor-replay-play');
  const range=panel.querySelector('#monitor-range');
  const kept=Math.min(options.range,options.samples.length);
  range.title='显示 '+kept+' 个模拟采样点，最多保留最近 360 个';
  const label=options.samples.length<360?'6 分钟 · 已有 '+options.samples.length+' 秒':'近 6 分钟';
  if(range.lastElementChild.textContent!==label)range.lastElementChild.textContent=label;
  play.disabled=!context.status.connected;
  if(play.dataset.playing!==String(!!options.replayPlaying)){
    play.dataset.playing=String(!!options.replayPlaying);
    play.innerHTML=options.replayPlaying?icon('pause')+'暂停':icon('play')+'回放';
  }
  panel.querySelector('#monitor-replay-time').textContent=clock(selected.time);
  highlightBlock(context);
  drawChart(context);
}
