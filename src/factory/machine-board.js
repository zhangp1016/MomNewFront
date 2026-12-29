import {esc,icon,lookup,tag} from './ui.js';
import {areaName} from './areas.js';
import {signalLabel,timeLabel} from './measurements.js';

const states=[['all','采集设备'],['running','运行'],['idle','待机'],['alarm','告警'],['lost','离线或无效']];
const tone={running:'ok',idle:'neutral',alarm:'danger',lost:'warn'};
const state=st=>st.quality==='valid'?st.state:'lost';
const number=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—';

export function loadChart(rows=[],end,stale=5){
  const values=rows.map(([,v])=>v).filter(Number.isFinite);
  if(!values.length)return '<span class="mb-empty">暂无负载</span>';
  const max=Math.max(100,...values);
  let path='',prev=null;
  for(const [t,value] of rows){
    if(!Number.isFinite(value)||t<end-60000||t>end){prev=null;continue;}
    const join=prev!=null&&t-prev<stale*1000;
    const x=1+158*(1-(end-t)/60000);
    path+=(join?'L':'M')+x.toFixed(1)+' '+(31-value*28/max).toFixed(1)+(join?'':'h0.4');
    prev=t;
  }
  return `<svg viewBox="0 0 160 34" role="img" aria-label="近一分钟负载峰值 ${number(Math.max(...values))}%">
    <path class="mb-rule" d="M0 31h160 M0 17h160"/>
    <path d="${path}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

let board;
export const watchingBoard=()=>!!board?.dialog.open;
export const closeBoard=()=>board?.dialog.close();
export function paintBoard(d,next,failed=false){
  if(!watchingBoard())return;
  if(board.d!==d)return closeBoard();
  board.paint(next,failed);
}

export function openBoard(ctx,inspect){
  if(watchingBoard())return;
  const {d}=ctx;
  const dialog=document.createElement('dialog');
  dialog.className='fx-modal mc-board';dialog.setAttribute('aria-label','多机监测');
  const list=d.channels.map(channel=>({channel,st:lookup(d.stations,channel.stationId)}))
    .filter(({st})=>st?.active&&!['manual','qc'].includes(st.type)&&st.areaId===ctx.sceneArea)
    .sort((a,b)=>a.st.code.localeCompare(b.st.code,'zh-CN',{numeric:true}));
  const simulated=list.filter(x=>x.channel.adapter?.simulated).length;
  dialog.innerHTML=`<header>${icon('machine')}<h2>多机监测</h2><span>${esc(areaName(d,ctx.sceneArea))}</span>
    ${simulated?tag(simulated===list.length?'模拟采集':'含模拟采集','info'):''}<time></time>
    <button aria-label="关闭" type="button" data-dismiss>${icon('close')}</button></header>
    <div class="mb-states">${states.map(([key,title])=>`<button data-state="${key}" aria-pressed="${key==='all'}"><span>${title}</span><b>0</b></button>`).join('')}</div>
    <section class="mb-scroll">
      <div class="mb-grid mb-head"><span>设备 / 协议</span><span>状态</span><span>主轴转速 <small>r/min</small></span>
        <span>负载 <small>%</small></span><span>主轴负载 · 近 1 分钟</span><span>进给 <small>mm/min</small></span>
        <span>功率 <small>kW</small></span><span>程序 / 刀号</span><span>设备计数</span><span>最近采样</span><span></span></div>
      <div class="mb-items"></div>
    </section>
    <footer><span>每 2 秒刷新 · 空白曲线表示缺少有效负载数据</span><span>点击设备查看全景</span></footer>`;
  const body=dialog.querySelector('.mb-items');
  let current='all',snapshot,interrupted=false;
  function paint(next,failed=false){
    if(next){snapshot=next;interrupted=false;}
    if(failed)interrupted=true;
    const stamp=Date.parse(snapshot?.asOf);
    dialog.querySelector('time').textContent=interrupted?'连接中断，正在重试':stamp?timeLabel(stamp)+' 更新':'正在读取…';
    for(const button of dialog.querySelectorAll('.mb-states button')){
      const key=button.dataset.state;
      button.setAttribute('aria-pressed',String(current===key));
      button.querySelector('b').textContent=list.filter(({st})=>key==='all'||state(st)===key).length;
    }
    const selected=list.filter(({st})=>current==='all'||state(st)===current);
    const focused=document.activeElement?.closest('[data-inspect]')?.dataset.inspect;
    body.innerHTML=selected.map(({channel,st})=>{
      const v=st.quality==='valid'?st.readings||{}:{};
      const label=channel.adapter?.protocol||channel.source;
      const metric=(title,n)=>`<span class="mb-value" data-title="${title}">${number(n)}</span>`;
      return `<button type="button" class="mb-grid mb-row" data-inspect="${esc(st.id)}" data-tone="${tone[state(st)]}">
        <span><strong>${esc(st.code)}</strong><small>${esc(label)}</small></span>
        <span>${tag(signalLabel(st),tone[state(st)])}</span>
        ${metric('转速 r/min',v.rpm)}${metric('负载 %',v.loadPct)}
        <span class="mb-chart">${loadChart(snapshot?.trends?.[st.id],stamp,channel.staleSeconds)}</span>
        ${metric('进给 mm/min',v.feedMmMin)}${metric('功率 kW',v.powerKw)}
        <span class="mb-program">${esc(v.program||'—')}<small>${esc(v.tool||'—')}</small></span>
        ${metric('设备计数',v.counter)}<time>${timeLabel(st.capturedAt)}</time>${icon('arrow')}
        ${v.alarm?`<span class="mb-alarm">${esc(v.alarm)}</span>`:''}
      </button>`;
    }).join('')||'<p class="mb-empty">此状态下暂无设备</p>';
    if(focused)([...body.children].find(b=>b.dataset.inspect===focused)||dialog.querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
  }
  dialog.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.state){current=b.dataset.state;paint();return;}
    dialog.close();
    if(b.dataset.inspect)inspect(b.dataset.inspect);
  };
  dialog.onclose=()=>{if(board?.dialog===dialog)board=null;dialog.remove();};
  board={dialog,d,paint};
  document.body.append(dialog);
  paint();dialog.showModal();
}
