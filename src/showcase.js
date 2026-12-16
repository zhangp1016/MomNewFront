import {icon} from './components/icons.js';
import {assignment} from './data.js';
import {orderRoutes} from './workshop-route.js';

export function buildTour(machines,current){
  const stations=machines.filter(m=>m.kind!=='qc');
  const alert=machines.find(m=>m.runtime==='告警');
  const running=stations.find(m=>m.runtime==='运行');
  const quality=machines.find(m=>m.kind==='qc');
  const stops=[{
    title:'一号机加车间',subtitle:`${machines.length} 个设备与工位 · ${machines.filter(m=>m.runtime==='告警').length} 台告警`,ids:[]
  }];
  const add=machine=>{if(machine&&!stops.some(s=>s.machine===machine.id))stops.push(machineStop(machine,current));};
  add(running??stations.find(m=>m!==alert));
  const route=current.flatMap(order=>orderRoutes(order,machines)).filter(r=>r.ids.length>1)
    .sort((a,b)=>b.ids.length-a.ids.length)[0];
  if(route)stops.push({
    title:route.orderId+' · '+route.product,
    subtitle:'工艺示意　'+route.steps.map(s=>s.name).join(' → '),route,ids:route.ids
  });
  add(quality);
  add(alert);
  return stops;
}

function machineStop(machine,current){
  const {operation,order}=assignment(machine.id,current);
  return {title:machine.id+' · '+machine.name,machine:machine.id,ids:[machine.id],
    subtitle:[machine.runtime,order?.id,operation?.name,operation?.note||operation?.state].filter(Boolean).join(' · ')};
}

export function presentationMarkup(){
  const control=(action,symbol,label)=>`<button data-show="${action}" title="${label}" aria-label="${label}">${icon(symbol)}</button>`;
  return `<section class="showcase" aria-label="沉浸展示" hidden>
    <header class="showcase-head">
      <div class="showcase-identity">${icon('brand')} MiniMOM <small>演示数据</small></div>
      <div class="showcase-buttons glass">
        ${control('fullscreen','expand','进入全屏')}
        <button data-show="exit">${icon('close')}退出展示</button>
      </div>
    </header>
    <div class="showcase-bottom">
      <div class="showcase-caption glass" aria-live="polite"><strong></strong><span></span></div>
      <div class="showcase-buttons glass">
        <div class="tour-pad">
          ${control('prev','arrow','上一站')}
          <button data-show="play"></button>
          ${control('next','arrow','下一站')}
        </div>
        <div class="walk-pad" hidden>
          ${control('left','undo','向左看')}${control('forward','chevron','沿通道前进')}
          ${control('back','chevron','沿通道后退')}${control('right','redo','向右看')}
        </div>
        <button data-show="walk" aria-pressed="false">${icon('eye')}漫游</button>
      </div>
    </div>
  </section>`;
}

export function createShowcase(host,{items,orders,onStop,onExit,notify,canAutoplay=()=>true}){
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const find=selector=>host.querySelector(selector);
  const button=name=>find('[data-show="'+name+'"]');
  let stops=[],index=0,playing=false,timer=null,walking=false,ownedFullscreen=false;
  let walk={z:9,yaw:0,pitch:0},step;
  function schedule(){
    clearTimeout(timer);
    if(!playing||document.hidden||host.hidden)return;
    timer=setTimeout(()=>{
      if(index===stops.length-1)playing=false;
      move(1);
    },6500);
  }
  function draw(){
    find('.tour-pad').hidden=walking||stops.length<2;
    button('play').innerHTML=playing?icon('pause')+'暂停巡航':icon('play')+'自动巡航';
    button('walk').setAttribute('aria-pressed',String(walking));
    button('walk').innerHTML=walking?icon('product')+'全景':icon('eye')+'漫游';
    find('.walk-pad').hidden=!walking;
    const caption=find('.showcase-caption');
    caption.querySelector('strong').textContent=walking?'车间通道 · 漫游':step.title;
    caption.querySelector('span').textContent=walking?'拖动环视 · ↑ ↓ 移动 · ← → 转向':step.subtitle;
    schedule();
  }
  function show(){
    step=stops[index];
    draw();onStop(step);
  }
  function move(delta){
    index=(index+delta+stops.length)%stops.length;show();
  }
  function pause(){
    if(!playing)return;
    playing=false;draw();
  }
  function enter(){
    if(!host.hidden)return;
    host.hidden=false;document.body.dataset.showcase='true';
    stops=buildTour(items(),orders());
    index=0;walking=false;
    playing=stops.length>1&&!reduce.matches&&canAutoplay();
    button('fullscreen').hidden=!document.fullscreenEnabled;
    show();button('exit').focus({preventScroll:true});
  }
  function exit(){
    if(host.hidden)return;
    clearTimeout(timer);playing=walking=false;
    host.hidden=true;delete document.body.dataset.showcase;
    if(ownedFullscreen&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    ownedFullscreen=false;onExit();
  }
  function refresh(){
    if(host.hidden)return;
    stops=buildTour(items(),orders());
    index=Math.min(index,stops.length-1);
    if(stops.length<2)playing=false;
    if(walking)onStop({ids:[],walk});
    else show();
  }
  function focus(id){
    const machine=items().find(m=>m.id===id);
    if(!machine||host.hidden)return;
    playing=walking=false;
    const exists=stops.findIndex(stop=>stop.machine===id);
    if(exists<0)stops.push(machineStop(machine,orders()));
    index=exists<0?stops.length-1:exists;show();
  }
  function walkBy(action){
    if(!walking)return;
    if(action==='left'||action==='right')walk.yaw+=(action==='left'?-1:1)*Math.PI/6;
    if(action==='forward'||action==='back')walk.z=Math.max(-8,Math.min(9,walk.z+(action==='forward'?-1.6:1.6)));
    onStop({ids:[],walk:{...walk}});
  }
  function turn(dx,dy){
    if(!walking)return;
    walk.yaw+=dx*.005;walk.pitch=Math.max(-.52,Math.min(.55,walk.pitch-dy*.004));
    onStop({ids:[],walk:{...walk},immediate:true});
  }
  host.addEventListener('click',async event=>{
    const action=event.target.closest('[data-show]')?.dataset.show;
    if(!action)return;
    if(action==='exit')exit();
    else if(action==='fullscreen'){
      try{
        if(document.fullscreenElement)await document.exitFullscreen();
        else {await document.documentElement.requestFullscreen();ownedFullscreen=true;}
      }catch{notify('浏览器未允许全屏，仍可在窗口内展示。');}
    }else if(action==='play'){
      playing=!playing;draw();
    }else if(action==='walk'){
      walking=!walking;playing=false;index=0;
      if(walking){walk={z:9,yaw:0,pitch:0};draw();onStop({ids:[],walk:{...walk}});}
      else show();
    }else if(action==='prev'||action==='next'){
      playing=false;move(action==='prev'?-1:1);
    }else walkBy(action);
  });
  document.addEventListener('fullscreenchange',()=>{
    if(!document.fullscreenElement)ownedFullscreen=false;
    const label=document.fullscreenElement?'退出全屏':'进入全屏';
    button('fullscreen').title=label;
    button('fullscreen').setAttribute('aria-label',label);
    button('fullscreen').innerHTML=icon(document.fullscreenElement?'collapse':'expand');
  });
  document.addEventListener('visibilitychange',schedule);
  reduce.addEventListener('change',()=>{if(reduce.matches)pause();});
  function key(event){
    if(event.key==='Escape'){event.preventDefault();exit();return;}
    const action={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'forward',ArrowDown:'back'}[event.key];
    if(!action)return;
    event.preventDefault();
    if(walking)walkBy(action);
    else {playing=false;move(action==='left'||action==='back'?-1:1);}
  }
  return {enter,exit,refresh,focus,key,turn,pause,get active(){return !host.hidden;}};
}
