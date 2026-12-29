import './wallboard.css';
import {siteRoot,training,siteTitle} from '../services/site.js';
import {account,logout,request,sitePath} from './api.js';
import {icon,listOptions} from './ui.js';
import {currentShift,summarize,subset} from './wallboard-data.js';
import {attention,button,chart,devices,kpis,panels,shell} from './wallboard-view.js';

const INTERVAL=3000, ROTATE=15000, EXPIRY=30000;

function markup(el,value){
  if(el._html!==value){el.innerHTML=value;el._html=value;}
}
function label(el,value){
  if(el.textContent!==value)el.textContent=value;
}
function control(el,symbol,name){
  el.innerHTML=icon(symbol);
  el.title=name;el.setAttribute('aria-label',name);
}
function choices(data){
  const items=data.areas.map(a=>[a.id,a.name+(a.full?'':' · 授权工位')]);
  if(items.length>1||data.wide)items.unshift(['',data.wide?'全厂':'授权范围']);
  return items;
}
function fullTime(zone){
  return new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:zone});
}

export function mountWallboard(app,person,area,only){
  document.title=siteTitle('生产大屏 · MiniMOM');
  document.documentElement.dataset.theme='dark';
  document.body.dataset.page='production';
  app.innerHTML=shell(only);
  const find=selector=>app.querySelector(selector);
  const root=find('.wb'),select=find('select'),pause=find('[data-wall=pause]');
  const fullscreen=find('[data-wall=fullscreen]');
  const time=fullTime(person.workshop.timeZone);
  const roster=find('.wb-period select');
  try{roster.value=localStorage.getItem('minimom-board-hours')||'day';}catch{/* Local preferences are optional. */}
  if(!roster.value)roster.value='day';
  let data,start=0,paused=false,stopped=false,offline=false,alarm='',active,lock,loadingLock=false;
  let lastGood=0,nextRead=0,lastDraw=0;
  const pages={stations:0,issues:0},nextSlide={stations:0,issues:0};
  let critical,seriesMode,periodStarted,changedUntil=0;
  let clockId=0;

  function reset(){
    data=null;lastGood=0;start=0;lastDraw=0;
    pages.stations=pages.issues=0;
    nextSlide.stations=nextSlide.issues=Date.now()+ROTATE;
    critical=undefined;paused=false;
    periodStarted=undefined;changedUntil=0;
    label(find('.wb-period b'),'');
    find('.wb-period b').classList.remove('wb-handover');
    control(pause,'pause','暂停自动更新');
    root.classList.add('wb-loading');
    for(const key of ['kpis','devices','issues','output','mix','phases'])markup(find('.wb-'+key),'');
    for(const key of ['sync','source','note','window','sum','flow-total'])label(find('.wb-'+key),'');
    label(find('time'),'');label(find('.wb-clock span'),'');
    for(const el of app.querySelectorAll('.wb-count'))label(el,'');
  }
  function status(){
    const banner=find('.wb-status');
    const text=offline?(data?'连接中断，以下为 '+time.format(data.asOf)+' 的历史数据，正在重试':'暂时无法连接服务，正在重试'):
      paused?'已暂停展示，画面停留在 '+time.format(data.asOf)+'，恢复时将直接更新':alarm;
    label(banner,text);banner.hidden=!text;
    root.classList.toggle('wb-warning',!!text);
    root.classList.toggle('wb-offline',offline);
    pause.disabled=!data||offline;
    if(!data){
      markup(find('.wb-message'),(offline?icon('alert'):'')+(offline?'等待服务恢复':'正在读取生产数据…')+
        (offline?button('retry','reset','立即重试','立即重试'):''));
    }else markup(find('.wb-message'),'');
  }
  function stop(reason){
    stopped=true;
    active?.abort();clearInterval(clockId);
    lock?.release().catch(()=>{});
    // Never fall through to a different account's workspace on session or scope loss.
    app.innerHTML=`<section class="wb wb-restart"><h1>生产大屏</h1><p></p><div>
      ${button('reload','reset','重新验证','重新验证')}
      ${button('home','undo','返回首页','返回首页')}</div></section>`;
    label(find('p'),reason);
  }
  function setup(){
    label(find('.wb-factory'),data.factory);
    const options=choices(data);
    if(!area&&options.length===1&&options[0][0])area=options[0][0];
    const html=listOptions(options,area);
    if(select._html!==html)markup(select,html);
    select.value=area;
    find('.wb-scope').hidden=options.length<2;
    find('.wb-static').hidden=options.length>1;
    label(find('.wb-static'),options[0]?.[1]||'未分配工位');
    label(find('time'),time.format(data.asOf));
    label(find('.wb-clock span'),data.date.replaceAll('-',' / '));
    root.classList.remove('wb-loading');
  }
  function page(key,rows,size){
    const part=subset(rows,pages[key],size);
    const pager=find('[data-wall-page='+key+']');
    pager.hidden=part.pages<2;
    label(pager.querySelector('span'),(part.index+1)+' / '+part.pages);
    pages[key]=part.index;
    return part.items;
  }
  function draw(){
    if(!data||stopped)return;
    const now=Date.now();
    lastDraw=now;
    const summary=summarize(data,data.asOf+(paused?0:Math.max(0,now-start)));
    const {rows,issues,stats,simulated}=summary;
    const latest=issues.filter(x=>x.tone==='red').map(x=>[x.kind,x.code,x.n].join('/')).join('|');
    if(!paused&&critical!==latest){critical=latest;pages.issues=0;nextSlide.issues=now+ROTATE;}
    markup(find('.wb-kpis'),kpis(summary,data.delivery));
    label(find('.wb-stations .wb-count'),rows.length+' 个工位');
    label(find('.wb-attention .wb-count'),issues.reduce((n,row)=>n+row.n,0)+' 项');
    const source=find('.wb-source');
    label(source,[training?'体验工厂':'',simulated?(simulated===stats.channels?'模拟采集':'含模拟采集'):''].filter(Boolean).join(' · '));
    source.hidden=!source.textContent;
    const showStations=7,showIssues=5;
    const stations=page('stations',rows,showStations),todos=page('issues',issues,showIssues);
    find('.wb-devices').classList.toggle('wb-few',stations.length<=4);
    const peak=rows.reduce((max,row)=>Math.max(max,...(row.speed||[])),0);
    markup(find('.wb-devices'),devices(stations,Math.max(1,peak)));
    markup(find('.wb-issues'),attention(todos));
    const shift=currentShift(data,roster.value);
    if(shift&&periodStarted!==undefined&&periodStarted!==shift.start)changedUntil=now+60000;
    periodStarted=shift?.start;
    const note=now<changedUntil?'已换班':shift?.handover;
    const period=find('.wb-period b');
    label(period,shift?[shift.range,note].filter(Boolean).join(' · '):'');
    period.classList.toggle('wb-handover',!!note);
    const charts=panels(summary),week=chart(summary,seriesMode,shift);
    label(find('.wb-chart-title'),week.mode==='shift'?'累计净报工':'近 7 天净报工');
    const health=find('.wb-state .wb-unit'),missing=stats.channels-stats.valid;
    label(health,missing?'有效 '+stats.valid+' / '+stats.channels:stats.channels?'采集正常':'未接入采集');
    health.classList.toggle('wb-handover',!!missing);
    markup(find('.wb-mix'),charts.mix);
    markup(find('.wb-phases'),charts.bars);
    label(find('.wb-flow-total'),charts.total);
    label(find('.wb-window'),time.format(data.historyEnd-600000).slice(0,5)+' – '+time.format(data.historyEnd).slice(0,5));
    label(find('.wb-sum'),week.total);
    markup(find('.wb-output'),week.html);
    for(const b of app.querySelectorAll('.wb-series button'))b.setAttribute('aria-pressed',String(week.mode===b.dataset.wall));
    const sync=find('.wb-sync');
    label(sync,(offline?'最后同步':paused?'已暂停':'更新于')+' '+time.format(data.asOf));
    const rotates=rows.length>showStations||issues.length>showIssues;
    const cadence=paused||offline?'':(rotates?'15 秒翻页  ·  ':'')+'每 3 秒刷新  ·  ';
    label(find('.wb-note'),cadence+(week.mode==='shift'?'按小时累计，末点含本小时，已扣除冲减':'净报工按工序计，已扣除当日冲减'));
    status();
  }
  function validSession(next){
    return next.id===person.id&&next.workshop.id===person.workshop.id&&next.workshop.timeZone===person.workshop.timeZone&&
      JSON.stringify([next.grants,next.stationIds])===JSON.stringify([person.grants,person.stationIds]);
  }
  async function read(){
    if(stopped||active||document.hidden)return;
    const run=active=new AbortController(),sent=Date.now();
    const url=sitePath(person)+'/wallboard'+(area?'?areaId='+encodeURIComponent(area):'');
    nextRead=sent+INTERVAL;
    try{
      const reply=await request(url,{person,signal:AbortSignal.any([run.signal,AbortSignal.timeout(6500)])});
      if(run!==active||stopped)return;
      if(!reply?.stations||reply.areaId!==(area||null))throw Error('unexpected projection');
      lastGood=Date.now();
      if(!paused||offline){
        data=reply;start=sent;offline=false;
        setup();draw();
      }else status();
    }catch(error){
      if(run!==active||stopped)return;
      if(error.status===401)return stop('登录已过期或账号已停用，请重新登录。');
      if(error.code==='scope_changed'){
        // Midnight and changes to the file catalogue also renew the session scope.
        const lastPeriod=periodStarted;
        reset();status();
        const next=await account().catch(()=>null);
        if(run!==active||stopped)return;
        if(next&&validSession(next)){person=next;periodStarted=lastPeriod;nextRead=0;return;}
      }
      if([403,404,422,428].includes(error.status))return stop('账号或可见范围已改变，请重新验证后查看。');
      offline=true;paused=false;
      control(pause,'pause','暂停自动更新');
      nextRead=Date.now()+INTERVAL;
      if(data)draw();else status();
    }finally{if(run===active)active=null;}
  }
  function restart(){
    active?.abort();active=null;
    offline=false;
    reset();status();
    read();
  }
  function tick(){
    if(stopped||document.hidden)return;
    const now=Date.now();
    if(data){
      label(find('time'),time.format(data.asOf+Math.max(0,now-start)));
      if(now-lastGood>EXPIRY){
        reset();offline=true;status();
      }else if(!paused){
        let changed=false;
        for(const key of ['stations','issues']){
          if(!offline&&now>=nextSlide[key]){
            pages[key]++;
            nextSlide[key]=now+ROTATE;
            changed=true;
          }
        }
        if(changed||now-lastDraw>=1000)draw();
      }
    }
    if(now>=nextRead)read();
  }
  async function keepAwake(){
    if(stopped||document.hidden||lock||loadingLock||!navigator.wakeLock)return;
    loadingLock=true;
    try{
      const wake=await navigator.wakeLock.request('screen');
      if(stopped||document.hidden){await wake.release();return;}
      lock=wake;
      wake.addEventListener('release',()=>{if(lock===wake)lock=null;},{once:true});
    }catch{/* The device may enforce its own power policy. */}
    finally{loadingLock=false;}
  }

  roster.addEventListener('change',()=>{
    try{localStorage.setItem('minimom-board-hours',roster.value);}catch{/* Use this session only. */}
    periodStarted=undefined;changedUntil=0;seriesMode='shift';draw();
  });
  select.addEventListener('change',()=>{
    area=select.value;
    history.replaceState(null,'',siteRoot+'/?screen=production'+(area?'&area='+encodeURIComponent(area):''));
    restart();
  });
  app.addEventListener('click',async event=>{
    const key=event.target.closest('[data-wall]')?.dataset.wall;
    if(!key)return;
    if(key==='reload')return location.reload();
    if(key==='home'||key==='back')return location.replace(siteRoot+'/');
    if(stopped)return;
    if(key==='exit'){
      try{await logout();location.replace(siteRoot+'/');}
      catch{alarm='退出失败，请恢复网络后重新退出。';status();}
    }else if(key==='fullscreen'){
      try{
        if(document.fullscreenElement)await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      }catch{alarm='浏览器未允许全屏，可使用浏览器的全屏快捷键。';status();}
    }else if(key==='retry')restart();
    else if(key==='pause'&&data){
      if(paused){restart();return;}
      paused=true;
      control(pause,'play','恢复自动更新');status();draw();
    }else if(key==='stations'||key==='days'||key==='shift'){
      seriesMode=key;draw();
    }else if(key.includes('-')){
      const [list,move]=key.split('-');
      pages[list]+=move==='next'?1:-1;nextSlide[list]=Date.now()+ROTATE;
      draw();
    }
  });
  document.addEventListener('fullscreenchange',()=>{
    if(stopped)return;
    alarm='';
    if(document.fullscreenElement)control(fullscreen,'collapse','退出全屏');
    else control(fullscreen,'expand','全屏显示');
    status();keepAwake();
  });
  window.addEventListener('resize',draw);
  window.addEventListener('online',()=>{if(!stopped&&offline)restart();});
  window.addEventListener('offline',()=>{
    if(stopped)return;
    offline=true;paused=false;control(pause,'pause','暂停自动更新');
    if(data)draw();else status();
  });
  window.addEventListener('pagehide',()=>{if(!stopped){active?.abort();active=null;reset();}});
  window.addEventListener('pageshow',event=>{if(!stopped&&event.persisted)restart();});
  document.addEventListener('visibilitychange',()=>{
    if(stopped)return;
    if(document.hidden){active?.abort();active=null;reset();return;}
    restart();keepAwake();
  });
  restart();keepAwake();
  clockId=setInterval(tick,500);
}
