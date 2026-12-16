import {icon} from '../components/icons.js';
import {monitorDefaults,monitorStatus,renderMonitor,renderMonitorBottom,updateMonitor,selectReplay} from '../monitor.js';

export function mountMonitor(panel,machine,orders,tab){
  const options=monitorDefaults(machine,tab),status=monitorStatus(machine,orders);
  let model,disposed=false,paused=false,tick=0;
  panel.innerHTML=renderMonitor(machine,status,paused,false,options);
  panel.dataset.expanded='false';panel.dataset.manual=String(status.manual);
  const find=selector=>panel.querySelector(selector);
  const host=find('#monitor-model');
  const partInfo=find('#monitor-part-info');
  const pressed=(action,id)=>panel.querySelectorAll('[data-action="'+action+'"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));
  const resetReplay=()=>{options.replayPlaying=false;delete options.selectedTick;delete options.selectedRevision;delete options.replayEnd;};
  const refresh=()=>{
    if(!disposed)updateMonitor(panel,machine,status,tick,paused,options);
  };
  const redraw=()=>{
    renderMonitorBottom(panel,machine,status,options);
    refresh();
  };
  const activate=(tab,subview,keepModel=false)=>{
    options.tab=tab;
    if(subview)options.analysis=subview;
    if(tab!=='trend'||options.analysis==='efficiency')resetReplay();
    redraw();
    if(keepModel)return;
    const button=find('[data-action="monitor-tab"][aria-pressed=true]');
    button.focus({preventScroll:true});
    button.scrollIntoView({block:'nearest',inline:'nearest'});
    if(panel.scrollHeight>panel.clientHeight+1)find('.monitor-program').scrollIntoView({block:'start'});
  };
  options.refresh=refresh;
  options.onDisplay=(sample,review)=>{
    if(!review&&(!options.animationPaused||!options.frozenSample||sample.state!==options.frozenSample.state))options.frozenSample=sample;
    if(options.part){
      const lathe=machine.kind==='lathe',task=sample.task;
      const notes={
        spindle:(lathe?'卡盘':'主轴')+' · 转速与负载',
        table:(lathe?'刀塔':'工作台')+' · 进给速度',
        tool:sample.available?task.tool??'刀具未登记':'刀具未采集',
        panel:'控制台 · '+(sample.hasProgramPosition?task.programNumber:'无程序位置反馈')
      };
      partInfo.firstElementChild.textContent=notes[options.part];
    }
    model?.sample(review?sample:options.frozenSample,review);
    model?.play(!review&&sample.advancing&&!options.animationPaused);
  };
  const unavailable=()=>{
    if(disposed)return;
    model?.dispose();model=null;
    host.classList.add('model-unavailable');
    host.innerHTML='<div class="monitor-model-fallback">'+icon('machine')+'<b>设备示意暂不可用</b><small>需要 WebGL 2，任务和记录仍可查看</small><button data-action="monitor-retry">重新加载</button></div>';
    panel.querySelectorAll('.monitor-camera button,.monitor-parts button').forEach(b=>b.disabled=true);
    closePart();
  };
  function loadModel(){
    host.classList.remove('model-unavailable');
    host.innerHTML='<div class="monitor-model-fallback" role="status">正在加载三维模型…</div>';
    import('../monitor-scene.js').then(({mountMonitorModel})=>{
      if(disposed||!host.isConnected)return;
      host.replaceChildren();
      model=mountMonitorModel(host,machine,id=>find('[data-action="monitor-part"][data-id="'+id+'"]')?.click(),unavailable);
      panel.querySelectorAll('.monitor-camera button,.monitor-parts button').forEach(b=>b.disabled=false);
      model.mode(options.mode);
      model.trajectory(!!options.trajectory);
      model.visible(!options.expanded);
      refresh();
    }).catch(unavailable);
  }
  function mode(id){
    options.mode=id;model?.mode(id);pressed('monitor-mode',id);refresh();
  }
  function closePart(){
    delete options.part;partInfo.hidden=true;model?.selectPart(null);pressed('monitor-part',null);
  }
  function part(id){
    partInfo.hidden=false;model?.selectPart(id);pressed('monitor-part',id);
    options.part=id;
    partInfo.innerHTML='<span></span><button data-action="monitor-part-focus">定位部件</button><button data-action="monitor-part-close" aria-label="关闭部件信息">'+icon('close')+'</button>';
    partInfo.querySelector('button').dataset.id=id;
    // Keep the model and the replay cursor in place when following a part.
    options.metrics={spindle:[0,3],table:[2],tool:[3,1],panel:[3]}[id];
    activate('trend',id==='panel'?'joint':'trend',true);
  }
  function click(control){
    const {action,id}=control.dataset;
    switch(action){
      case 'monitor-mode':closePart();mode(id);break;
      case 'monitor-angle':
      case 'monitor-front':
        closePart();
        if(['panel','detail'].includes(options.mode))mode('outside');
        model?.view(action==='monitor-front');break;
      case 'monitor-part':part(id);break;
      case 'monitor-part-close':closePart();break;
      case 'monitor-part-focus':
        closePart();mode(id==='panel'?'panel':'inside');model?.focus(id);break;
      case 'monitor-motion':{
        const pause=!options.animationPaused;options.animationPaused=pause;
        control.innerHTML=icon(pause?'play':'pause');
        control.title=pause?'播放动画':'暂停动画';control.setAttribute('aria-label',control.title);
        refresh();break;
      }
      case 'monitor-trajectory':
        options.trajectory=!options.trajectory;
        if(options.trajectory&&['outside','panel'].includes(options.mode))mode('detail');
        model?.trajectory(options.trajectory);control.setAttribute('aria-pressed',String(options.trajectory));refresh();break;
      case 'monitor-retry':loadModel();break;
      case 'monitor-expand':{
        const expanded=!options.expanded;options.expanded=expanded;
        panel.dataset.expanded=String(expanded);
        model?.visible(!expanded);
        control.innerHTML=icon(expanded?'collapse':'expand')+'<span>'+(expanded?'收起':'展开')+'</span>';
        control.setAttribute('aria-expanded',String(expanded));panel.scrollTop=0;refresh();break;
      }
      case 'monitor-tab':case 'monitor-link':activate(id);break;
      case 'monitor-joint':activate('trend','joint');break;
      case 'monitor-analysis':
        activate('trend',id);
        find('[data-action="monitor-analysis"][aria-pressed=true]').focus({preventScroll:true});break;
      case 'monitor-metric':options.metrics=[Number(id)];activate('trend','trend');break;
      case 'monitor-scenario':
        options.scenario=id;resetReplay();redraw();
        find('[data-action="monitor-scenario"][aria-pressed=true]')?.focus({preventScroll:true});break;
      case 'monitor-signal':
        resetReplay();options.disconnected=!options.disconnected;
        refresh();redraw();find('[data-action="monitor-signal"]')?.focus({preventScroll:true});break;
      case 'monitor-stop':
        paused=!paused;resetReplay();
        control.innerHTML=icon(paused?'play':'pause')+(paused?'恢复演示':'暂停演示');
        refresh();
        if(options.tab==='guard')redraw();
        break;
      case 'monitor-replay-step':
        options.replayPlaying=false;selectReplay(options,Number(id));refresh();break;
      case 'monitor-replay-play':{
        options.replayPlaying=!options.replayPlaying;
        const samples=options.samples;
        if(options.replayPlaying)options.replayEnd=samples.at(-1).tick;
        if(options.replayPlaying&&(options.selectedTick==null||options.selectedTick===samples.at(-1).tick)){
          options.selectedTick=samples[Math.max(0,samples.length-options.range)].tick;
        }
        refresh();break;
      }
      case 'monitor-live':resetReplay();refresh();break;
      case 'monitor-event':
        options.replayPlaying=false;options.selectedTick=Number(id);options.selectedRevision=Number(control.dataset.revision);options.range=120;activate('trend','joint');break;
    }
  }
  function change(target){
    switch(target.id){
      case 'monitor-replay-slider':delete options.selectedRevision;options.selectedTick=Number(target.value);options.replayPlaying=false;break;
      case 'monitor-replay-speed':options.replaySpeed=Number(target.value);break;
      case 'monitor-follow-code':options.followCode=target.checked;delete options.lastHighlighted;break;
      case 'monitor-efficiency-range':options.efficiencyRange=target.value;break;
      case 'monitor-range':options.range=Number(target.value);break;
      case 'monitor-version-scenario':
        options.versionScenario=target.value;options.versionTime=Date.now();
        redraw();find('#monitor-version-scenario')?.focus({preventScroll:true});return;
      default:
        if(target.matches('[data-monitor-metric]'))options.metrics=[...panel.querySelectorAll('[data-monitor-metric]:checked')].map(el=>Number(el.dataset.monitorMetric));
    }
    refresh();
  }
  function escape(){
    if(options.expanded)find('[data-action="monitor-expand"]').click();
    else if(!partInfo.hidden)closePart();
    else if(options.selectedTick!=null){resetReplay();refresh();}
    else return false;
    return true;
  }
  redraw();
  loadModel();
  const observer=new ResizeObserver(refresh);
  observer.observe(find('#monitor-bottom-content'));
  const timer=setInterval(()=>{
    tick++;options.replayAdvance=true;refresh();options.replayAdvance=false;
  },1000);
  panel.scrollTop=0;find('h1').focus({preventScroll:true});
  return {
    manual:status.manual,get tab(){return options.tab;},click,change,refresh,escape,
    dispose(){disposed=true;clearInterval(timer);observer.disconnect();model?.dispose();panel.replaceChildren();}
  };
}
