import {openJournal,saveJournal,reviewCase,pendingCases,selectedCase,incidentFrame,resolveCase,addDemoFeedback} from './journal.js';
import {icon} from '../components/icons.js';
import {motionAt,duration} from '../demo-motion.js';
import {monitorDefaults,monitorStatus,renderMonitor,renderMonitorBottom,updateMonitor,selectReplay,sampleMonitor} from '../monitor.js';

export function mountMonitor(panel,machine,orders,tab){
  const options=monitorDefaults(machine,tab),status=monitorStatus(machine,orders);
  if(!status.manual)options.journal=openJournal(machine.id);
  options.drafts=new Map();
  let model,hidden=false,disposed=false,paused=false,tick=0;
  panel.innerHTML=renderMonitor(machine,status,paused,false,options);
  panel.dataset.expanded='false';panel.dataset.manual=String(status.manual);
  const find=selector=>panel.querySelector(selector);
  const host=find('#monitor-model');
  const partInfo=find('#monitor-part-info');
  const pressed=(action,id)=>panel.querySelectorAll('[data-action="'+action+'"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));
  const resetReplay=()=>{
    options.replayPlaying=false;
    for(const key of ['caseId','selectedTick','selectedRevision','replayEnd','lockedSeries'])delete options[key];
  };
  const refresh=()=>{
    if(disposed)return;
    if(hidden)sampleMonitor(machine,status,tick,paused,options);
    else updateMonitor(panel,machine,status,tick,paused,options);
  };
  const redraw=()=>{
    const frame=sampleMonitor(machine,status,tick,paused,options);
    renderMonitorBottom(panel,machine,status,options);
    updateMonitor(panel,machine,status,tick,paused,options,frame);
  };
  function readReview(){
    return {person:find('#monitor-person').value,outcome:find('#monitor-outcome').value,note:find('#monitor-note').value};
  }
  function rememberReview(){
    const key=find('[data-action="monitor-resolve"]')?.dataset.id;
    if(key)options.drafts.set(key,readReview());
  }
  function saveReview(id){
    const fields=[find('#monitor-person'),find('#monitor-note')];
    for(const field of fields){
      field.setCustomValidity(field.value.trim()?'':'请填写'+(field.id==='monitor-note'?'复核说明':'复核人'));
      if(!field.reportValidity()){field.oninput=()=>field.setCustomValidity('');return;}
    }
    const review=readReview();
    if(!resolveCase(options.journal,id,review))return;
    options.drafts.delete(id);
    options.filter=review.outcome==='继续跟进'?'pending':'closed';
    options.reviewNotice=options.filter==='pending'?'已追加跟进记录':'复核已保存，事件已移至已处理';
    redraw();
    find('.monitor-review h3')?.focus({preventScroll:true});
  }
  const activate=(tab,subview,keepModel=false)=>{
    options.tab=tab;
    if(subview)options.analysis=subview;
    if(tab!=='trend'||options.analysis==='efficiency')options.replayPlaying=false;
    redraw();
    if(keepModel)return;
    if(options.expanded)find('.monitor-lower').scrollTop=0;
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
    const selected=selectedCase(options);
    const preview=options.expanded&&selected?incidentFrame(selected):review?sample:options.frozenSample;
    model?.sample(preview,review);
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
      model=mountMonitorModel(host,machine,id=>find('[data-action="monitor-part"][data-id="'+id+'"]')?.click(),unavailable,{simulation:{motionAt,duration}});
      panel.querySelectorAll('.monitor-camera button,.monitor-parts button').forEach(b=>b.disabled=false);
      model.mode(options.mode);
      model.trajectory(!!options.trajectory);
      syncModel();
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
  function syncModel(){
    const deep=options.expanded&&!status.manual;
    const slot=find(deep?'#monitor-zoom':'.monitor-stage-slot');
    if(host.parentElement!==slot)slot.prepend(host);
    if(!model)return;
    model.visible(!hidden&&(!options.expanded||deep));
    model.mode(deep?'detail':options.mode);
    model.selectPart(deep?null:options.part);
    if(deep)model.focus('tool');
  }
  function openCase(entry){
    if(!entry)return;
    reviewCase(options,entry);
    options.metrics=[3,1,2];options.analysis='trend';options.tab='trend';
    if(!options.expanded)setExpanded(true);
    else redraw();
    find('[data-action="monitor-tab"][aria-pressed=true]')?.focus({preventScroll:true});
    panel.scrollTop=0;find('.monitor-lower').scrollTop=0;
  }
  options.openCase=openCase;
  function setExpanded(expanded){
    if(options.expanded===expanded)return;
    options.expanded=expanded;
    find('.monitor-investigation').hidden=!expanded||status.manual;
    if(!status.manual&&options.tab==='trend'&&options.analysis==='trend'){
      if(expanded&&options.selectedTick==null&&pendingCases(options).length)reviewCase(options,pendingCases(options)[0]);
      options.metrics=expanded?[3,1,2]:[3,1];
    }
    panel.dataset.expanded=String(expanded);
    pressed('monitor-view',expanded?'analysis':'inspection');
    const toggle=find('[data-action="monitor-expand"]');
    toggle.innerHTML=icon(expanded?'collapse':'expand')+'<span>'+(expanded?'收起':'展开分析')+'</span>';
    toggle.setAttribute('aria-expanded',String(expanded));
    syncModel();
    panel.scrollTop=0;find('.monitor-lower').scrollTop=0;redraw();
  }
  function click(control){
    const {action,id}=control.dataset;
    rememberReview();
    delete options.reviewNotice;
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
        control.title=pause?'恢复模型动画':'冻结模型动画';control.setAttribute('aria-label',control.title);
        refresh();break;
      }
      case 'monitor-trajectory':
        options.trajectory=!options.trajectory;
        if(options.trajectory&&['outside','panel'].includes(options.mode))mode('detail');
        model?.trajectory(options.trajectory);control.setAttribute('aria-pressed',String(options.trajectory));refresh();break;
      case 'monitor-retry':loadModel();break;
      case 'monitor-expand':
        if(options.expanded){resetReplay();options.range=180;}
        setExpanded(!options.expanded);break;
      case 'monitor-view':
        if(id==='inspection'){resetReplay();options.range=180;delete options.detailId;options.tab=status.manual?'events':'trend';options.analysis='trend';}
        if(options.expanded===(id==='analysis')){redraw();break;}
        setExpanded(id==='analysis');break;
      case 'monitor-case':openCase(options.journal.entries.find(e=>e.id===id));break;
      case 'monitor-case-detail':{
        const entry=options.journal?.entries.find(e=>e.id===id);
        if(!entry)return;
        if(options.caseId!==id)reviewCase(options,entry);
        options.detailId=id;options.tab='events';
        if(!options.expanded)setExpanded(true);
        else activate('events');
        find('.monitor-review h3')?.focus({preventScroll:true});break;
      }
      case 'monitor-late-feedback':
        if(options.disconnected||id!==options.detailId)return;
        if(options.activeGuardId===id&&options.scenario==='break')options.scenario='stopped';
        else if(!addDemoFeedback(options.journal,id))return;
        options.reviewNotice='已关联演示反馈，原始快照保持不变';redraw();
        find('.monitor-review h3')?.focus({preventScroll:true});break;
      case 'monitor-resolve':saveReview(id);break;
      case 'monitor-filter':
        options.filter=id;delete options.detailId;redraw();
        find('[data-action="monitor-filter"][aria-pressed=true]')?.focus({preventScroll:true});break;
      case 'monitor-tab':case 'monitor-link':
        if(id==='events'){delete options.detailId;options.filter='pending';}
        activate(id);break;
      case 'monitor-diff':{
        const audit=find('.monitor-comparison-log');
        if(!audit)return;
        audit.open=true;
        const rows=[...audit.querySelectorAll('[data-diff-line]')];
        const index=(rows.findIndex(row=>row.hasAttribute('aria-current'))+1)%rows.length;
        rows.forEach((row,i)=>i===index?row.setAttribute('aria-current','true'):row.removeAttribute('aria-current'));
        rows[index]?.focus({preventScroll:true});
        rows[index]?.scrollIntoView({block:'nearest'});
        break;
      }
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
        control.innerHTML=icon(paused?'play':'pause');
        control.title=paused?'恢复模拟数据':'暂停模拟数据';
        control.setAttribute('aria-label',control.title);
        refresh();
        if(options.tab!=='trend')redraw();
        break;
      case 'monitor-replay-step':
        options.lockedSeries??=options.samples.slice();
        options.replayPlaying=false;selectReplay(options,Number(id));refresh();break;
      case 'monitor-replay-play':{
        options.replayPlaying=!options.replayPlaying;
        const samples=options.lockedSeries??=options.samples.slice();
        if(options.replayPlaying)options.replayEnd=samples.at(-1).tick;
        if(options.replayPlaying&&(options.selectedTick==null||options.selectedTick===samples.at(-1).tick)){
          options.selectedTick=samples[Math.max(0,samples.length-options.range)].tick;
        }
        refresh();break;
      }
      case 'monitor-live':resetReplay();delete options.detailId;redraw();break;
      case 'monitor-event':
        {
          const event=[...options.changes,...options.samples].find(s=>s.tick===Number(id)&&(s.revision??0)===Number(control.dataset.revision));
          if(!event)return;
          resetReplay();
          options.lockedSeries=options.samples.map(s=>s.tick===event.tick?event:s);
          options.selectedTick=event.tick;options.range=120;activate('trend','joint');break;
        }
    }
  }
  function change(target){
    switch(target.id){
      case 'monitor-reference':options.reference=target.checked;break;
      case 'monitor-replay-slider':options.lockedSeries??=options.samples.slice();delete options.selectedRevision;options.selectedTick=Number(target.value);options.replayPlaying=false;break;
      case 'monitor-replay-speed':options.replaySpeed=Number(target.value);break;
      case 'monitor-follow-code':options.followCode=target.checked;delete options.lastHighlighted;break;
      case 'monitor-efficiency-range':
        options[options.selectedTick==null?'efficiencyRange':'reviewRange']=target.value;break;
      case 'monitor-profile':
        options.profile=target.value;
        redraw();find('#monitor-profile')?.focus({preventScroll:true});return;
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
    else if(options.selectedTick!=null){resetReplay();redraw();}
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
    taskContext(id){
      const entry=id?options.journal?.entries.find(e=>e.id===id):null;
      if(id&&!entry)return null;
      const frame=entry?incidentFrame(entry):options.displaySample;
      return {record:frame.task,title:entry?.title??frame.task.operation?.note,time:entry?.time??frame.time};
    },
    suspend(value){
      hidden=value;
      if(hidden)options.replayPlaying=false;
      model?.visible(!hidden&&(!options.expanded||!status.manual));
      if(!hidden)refresh();
    },
    dispose(){if(options.journal)saveJournal(options.journal);disposed=true;clearInterval(timer);observer.disconnect();model?.dispose();panel.replaceChildren();}
  };
}
