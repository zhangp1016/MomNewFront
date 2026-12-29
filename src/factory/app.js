import {newUuid} from './uuid.js';
import '../tokens.css';
import '../style.css';
import '../surfaces.css';
import '../detail-cards.css';
import '../styles/controls.css';
import '../styles/workshop.css';
import '../order-cockpit.css';
import '../assistant/surface.css';
import './assistant.css';
import './factory.css';
import './entry.css';
import './areas.css';
import './studio.css';
import '../styles/monitor.css';
import '../styles/monitor-analysis.css';
import '../styles/monitor-records.css';
import './monitor.css';
import './guard.css';
import {guardAction,guardInput,guardChange} from './guard-actions.js';
import './run-analysis.css';
import './workbench.css';
import './devices.css';
import './monitor-work.css';
import './inspection.css';
import './collection.css';
import {diagnostics,pointForm,startTrial} from './collection.js';
import {openBoard} from './machine-board.js';
import './resources.css';
import './resource-intake.css';
import './installation-catalog.css';
import './resource-workspaces.css';
import {bindResourceMenu} from './resource-header.js';
import {visualTarget} from './appearance-catalog.js';
import {sharingForm} from './model-sharing.js';
import {typeForm} from './installation-catalog.js';
import {cardPreviews,drawerPreview} from './appearance-preview.js';
import {editAppearance} from './appearance-editor.js';
import {deviceForm,showChannelKey} from './device-actions.js';
import {changeNotice,checkSelection,sameWorkspace} from './workspace-change.js';
import {loadPage} from './operation-pages.js';
import {openPlayback} from './playback.js';
import {sitePath,takeProgram} from './api.js';
import {mountPreviews,openDocument} from './preview.js';
import {showSignals} from './program-history.js';
import {newArchive} from './archive-data.js';
import {activeSelection} from './model-catalog.js';
import {downloadModels} from './api.js';
import {batchReadiness} from './preparation.js';
import {panelHeader} from '../surfaces.js';
import {deviceFeed} from './device-feed.js';
import {monitor,monitorDefaults} from './monitor.js';
import {createMonitor} from './monitor-controls.js';
import {createStudio} from './studio.js';
import {modelForm} from './model-library.js';
import {buildPlan,canDesign,canMonitor,roomPlan,unchangedLayout,vacantStation} from './floor-plan.js';
import {installationReceipt,stationInstallation} from './installation-form.js';
import {catalogDefaults} from './product-catalog.js';
import {createProductBrowser,loadProduct} from './product-source.js';
import {filterManager,manageCategories,setCategoryOptions} from './product-directory.js';
import {pickProduct,checkCustomers} from './product-picker.js';
import './products.css';
import './archive.css';
import './list-windows.css';
import './task-queue.css';
import {taskPreviews} from './task-previews.js';
import {createAuditBrowser} from './audit-source.js';
import {createListWindows} from './list-windows.js';
import {confirmation} from './confirmation.js';
import {account,readWorkspace as workspace,request,revision,commit,download,logout,ServiceError,terminal,saveTerminal,restoreBusiness} from './api.js';
import {homeArea,restoreArea,rememberArea,canInArea,areaForm,settings,terminalStations} from './areas.js';
import {accountMenu,headerMenus} from './navigation.js';
import {overview as factory} from './overview.js';
import {transfers,transferForm,queryTransfers} from './transfers.js';
import {training,siteRoot,siteTitle} from '../services/site.js';
import {login,logo} from './entry.js';
import {restoreTheme,toggleTheme} from './theme.js';
import {demoClock,openExercises} from './exercises.js';
import {quickFind,searchBox} from './find.js';
import {bar,btn,confirm,esc,hint,icon,link,lookup} from './ui.js';
import {staff,audit,directoryForm,changeDirectory} from './staff.js';
import {libraryForm,matchSetup,products,resources} from './library.js';
import {importRows} from './import-rows.js';
import {measurement,orders,orderDefaults,orderLine,productionForm,quality,tasks,taskDefault,batchList} from './orders.js';
import {optionsFor} from './shop-view.js';
import {workshop,sceneController} from './workshop.js';
import {launcher} from '../assistant/surface.js';
import {mountAssistant} from './assistant-panel.js';
import {assistantSettings} from './assistant-settings.js';
import {promptsFor,factoryQuery} from './assistant.js';
import {apiContext,askApi} from '../assistant/readonly.js';
import {createApiRepository} from '../services/api-repository.js';
import {createReader} from '../services/http.js';
import {updateSteps} from '../components/controls.js';

const views={workshop,monitor,orders,products,resources,tasks,quality,staff,audit,factory,settings,transfers};
const nav=[['workshop','车间','shop','stations.read'],['orders','订单','clipboard','orders.read'],['products','产品库','product','products.read'],
  ['resources','资源库','layers','resources.read'],['tasks','现场任务','tasks','tasks.read']];
const $=selector=>document.querySelector(selector);
const close=action=>`<button class="fx-close" type="button" data-do="${action}" aria-label="关闭">${icon('close')}</button>`;
const iconButton=(action,symbol,title)=>`<button data-do="${action}" type="button" title="${title}" aria-label="${title}">${icon(symbol)}</button>`;
const readWorkspace=person=>workspace(person,undefined,true);
const api=createApiRepository(createReader());
async function fileData(file){
  if(!file.size||file.size>10485760)throw new ServiceError('file_size');
  const reader=new FileReader();
  return new Promise((resolve,reject)=>{
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('文件读取失败，请重新选择。'));
    reader.readAsDataURL(file);
  });
}
export async function mountFactory(){
  document.body.classList.add('fx');
  document.title=siteTitle(training?'MiniMOM · 体验工厂':'MiniMOM · 制造工作台');
  restoreTheme();
  const app=$('#app');
  app.innerHTML='<div class="fx-loading">正在读取账号与车间权限…</div>';
  let p,d;
  try{
    p=await account();
    const params=new URLSearchParams(location.search);
    const displayOnly=p.grants.length===1&&p.grants[0]==='wallboard.read';
    if(displayOnly||params.get('screen')==='production'){
      const {mountWallboard}=await import('./wallboard.js');
      return mountWallboard(app,p,params.get('area')||'',displayOnly);
    }
    d=await readWorkspace(p);
    if(d.factory.areaId&&(d.factory.factoryWide||d.factory.multi)){
      await restoreBusiness(p);
      p=await account();d=await readWorkspace(p);
    }
  }catch(e){
    if(e.status===401)return login(app);
    app.innerHTML=`<section class="fx-start"><h2>无法读取车间</h2>${hint(e.message)}${bar(btn('reload','重新加载'),btn('exit','退出账号'))}</section>`;
    app.onclick=async e=>{if(e.target.closest('[data-do=exit]'))await logout();location.reload();};
    return;
  }
  const lifetime=new AbortController();
  const commits=confirmation(p);
  const can=right=>p.grants.includes(right);
  const preferred=terminal();
  let sceneArea=restoreArea(d,p,preferred);
  const availableTabs=()=>nav.filter(([, , ,right])=>can(right)).map(tab=>tab[0]==='workshop'&&!sceneArea&&d.factory.factoryWide&&d.factory.multi?['factory','车间','building']:tab);
  let tabs=availableTabs();
  const initial=()=>({view:tabs[0]?.[0]||'workshop',id:'',filter:'',q:'',areaFilter:'',orders:orderDefaults(),catalog:catalogDefaults(),pan:false,plan:false,camera:'angle',reset:0,
    monitor:null,taskId:'',returnTo:null,origin:null,full:'',sub:'',resourceTab:'stock',routeBatch:'',workFilter:''});
  const s=initial();
  const pinned=lookup(d.stations,preferred.stationId);
  if(s.view==='workshop'&&pinned?.active&&pinned.areaId===preferred.areaId)s.id=pinned.id;
  let display=optionsFor(p,sceneArea);
  const ctx=()=>({d,p,s,can,sceneArea,prefs:display.current});
  const deviceCtx=()=>{
    const local=['workshop','monitor'].includes(s.view)&&sceneArea;
    const allowed=local?right=>canInArea({d,can},sceneArea,right):can;
    return {d,p,s,can:allowed,sceneArea,prefs:display.current};
  };
  const panorama=createMonitor(s,render,handle);
  const visualPreview=drawerPreview();
  const cardPreview=cardPreviews();
  const taskPreview=taskPreviews();
  let stopPreviews,stopSignals;
  let busy=false,loading=false,polling=false,toastTimer,editor,requestId,editorRevision,changed=false,offline=false;
  const scene=sceneController(id=>{s.id=id||'';s.taskId=s.routeBatch='';s.origin=null;s.displayOpen=false;render();},()=>{s.plan=true;render();toast('当前环境无法显示三维，已切换到平面图。');});
  const assistantContext=()=>{
    const order=s.view==='quality'?d.orders.find(o=>o.items?.some(line=>lookup(line.batches,s.id))):s.view==='orders'&&lookup(d.orders,s.id);
    return promptsFor(apiContext({person:p,view:s.view,source:'api',busy:loading||busy,stale:offline||changed,
      hasTransfers:d.factory.multi||d.transfers?.length>0,
      active:order?{kind:'order',item:{id:order.id,order:{id:order.id,number:order.orderNo,name:order.productName}}}:null,
      page:{snapshotId:d.revision,items:s.view==='workshop'?[lookup(d.stations,s.id)||d.stations.find(st=>st.areaId===sceneArea)].filter(Boolean):[],total:0}}),ctx());
  };
  const capabilities=value=>{d.assistant=value;};
  const assistant=mountAssistant({context:assistantContext,resetSession:loseSession,capabilities,
    answer:async(q,anchor,signal,model)=>{
      let fallback='';
      const reply=await askApi({person:p,api,view:s.view,options:s.orders,orderId:anchor.orderId,queryTransfers,
        business:(fresh,q,signal,orderId)=>factoryQuery(fresh,q,signal,{d,orderId,model,anchor,areaId:sceneArea,
          feedback:why=>{fallback=why;},productId:anchor.productId})},q,anchor.orderId,signal);
      if(fallback&&!reply.reset)reply.sources=[fallback+' · 本地规则查证',...reply.sources||[]];
      return reply;
    },
    act:({kind,id,values,revision,metric})=>{
      if(kind==='station')return go('workshop',id);
      if(kind==='monitor')return go('monitor',id,'',{monitor:monitorDefaults(),origin:origin()});
      if(kind==='resource')return go('resources',id);
      if(kind==='new-order'&&can('orders.plan')&&p.stationIds===null)return showForm('order.create','','');
      if(kind==='prefill'){
        if(!can('orders.plan')||p.stationIds!==null||revision!==d.revision)return toast('权限或订单已变化，请重新核对。',true);
        const id=values.items[0]?.productId;
        if(id&&!lookup(d.products,id)){
          const current=ctx();
          return loadProduct(current,id).then(()=>{
            if(current.d===d&&!dialog.open)showForm('order.create','',values);
          }).catch(handle);
        }
        return showForm('order.create','',values);
      }
      if(kind==='model')return go('resources',id,'',{resourceTab:'engineering',modelPurpose:'',modelFormat:'',modelState:'',modelTarget:''});
      if(kind==='task')return go('tasks',id);
      if(kind==='quality')return go('quality',id);
      if(kind==='shipping')return go('orders',id,'',{full:'order',sub:'shipping'});
      if(kind==='impact')return go('products',id,'',{full:'product',sub:'change'});
      if(kind==='order')return go('orders',id);
      if(kind==='transfer')return go('transfers',id);
      if(kind==='exceptions')s.orders={...orderDefaults(),orderSort:'due',metric:metric||'exception'};
      go(({operator:'tasks',process:'products'})[id]||id);
    }});
  app.innerHTML=`<header class="top fx-top"></header>
    <div class="fx-info" hidden role="status"></div>
    <div class="fx-workarea"><main class="fx-main"></main>
      <aside class="fx-drawer" id="detail" hidden aria-label="查看详情"></aside></div>
    <section class="workshop-info glass" aria-label="车间概况" hidden></section>
    <footer class="bottom" hidden></footer>
    <div class="fx-toast" role="status" hidden></div>
    ${searchBox}
    <dialog class="fx-modal" aria-labelledby="fx-form-title"></dialog>`;
  const main=$('.fx-main'),drawer=$('.fx-drawer'),dialog=$('.fx-modal'),top=$('.fx-top');
  const catalog=createProductBrowser({ctx,main,render,handle,toast,showForm});
  const lists=createListWindows({ctx,main,drawer,render,restoreCatalog:catalog.restore});
  const auditBrowser=createAuditBrowser({render,handle});
  const menus=headerMenus(app);
  const frame=$('.fx-workarea'),overview=$('.workshop-info'),bottom=$('.bottom');
  const studio=createStudio({ctx,scene,toast,onResources:()=>go('resources','','machine'),onStart:()=>{feed.expire();feed.sync();},onExit:()=>{
    render();
    top.querySelector('[data-do=account]')?.focus();
    if(changed||offline)refresh();
  },onCancel:()=>{if(changed||offline)refresh();},onArea:async area=>{buildPlan(d,area);},onMaintain:async(kind,id)=>{
    if(busy||loading)return;
    try{
      if(!lookup(d.stations,id))throw Error('工位已变更，请刷新后重试。');
      showForm(kind,id);
    }catch(e){handle(e);}
  },onSave:async(command,revision,nonce)=>{
    if(busy||loading)throw Error('正在同步，请稍后重试。');
    busy=true;
    try{
      let saved;
      try{
        saved=await commit(p,revision,nonce,command);
      }catch(error){
        if(error.code!=='revision_conflict')throw error;
        const current=await readWorkspace(p);
        if(!unchangedLayout(d,current,command))throw error;
        saved=await commit(p,current.revision,nonce,command);
      }
      const fresh=await account();
      if(fresh.id!==p.id||fresh.workshop.id!==p.workshop.id)return loseSession();
      const next=await readWorkspace(fresh);
      if(!canDesign({d:next,can:r=>fresh.grants.includes(r)},command.areaId)||next.factory.areaId!==d.factory.areaId||
         !roomPlan(next,command.areaId))return loseSession();
      p=fresh;d=next;changed=offline=false;
      assistant.clear();notice();
      return saved;
    }catch(e){handle(e);throw e;}
    finally{busy=false;}
  }});
  const feed=deviceFeed({context:()=>studio.active?{...ctx(),s:{view:'studio'}}:ctx(),
    blocked:()=>loading||busy||dialog.open||changed,
    render:()=>{
      if(studio.active)return studio.paintSignals();
      // Only the open specification shows live connection status. Stock cards and rows
      // reflect inventory changes, which arrive through the workspace revision.
      if(s.view==='resources'&&(s.resourceTab!=='stock'||!s.id))return;
      render();
    },paint:()=>panorama.paint(deviceCtx()),handle,changed:()=>poll()});
  const openSearch=quickFind($('.fx-quick'),ctx,go);
  function toast(message,error=false){
    if(lifetime.signal.aborted)return;
    clearTimeout(toastTimer);
    const el=$('.fx-toast');el.hidden=false;el.dataset.error=error;el.textContent=message;
    toastTimer=setTimeout(()=>{el.hidden=true;},error?5800:2800);
  }
  function notice(){
    if(lifetime.signal.aborted)return;
    const el=$('.fx-info');
    if(commits.pending){
      const same=dialog.open&&commits.pending===requestId;
      const msg=commits.checked?'暂未查到回执，请先核对业务记录。':'上次提交结果待核对。';
      const buttons=link('check-receipt','查回执')+(commits.checked&&!same?link('ack-receipt','已人工核对'):'');
      const note=msg+'请求尾号 '+esc(commits.pending.slice(-8))+' '+buttons;
      el.hidden=same;
      if(!same)el.innerHTML=note;
      if(same){
        dialog.querySelector('[role=alert]').innerHTML=note+(commits.checked?' 可按原内容、原请求号重试。':'');
        dialog.querySelector('.fx-fields').inert=true;
        for(const button of dialog.querySelectorAll('[type=submit],[data-save-draft]')){
          button.disabled=!commits.checked||button.hasAttribute('data-save-draft')!==editor.wasDraft;
        }
      }
      return;
    }
    el.hidden=!(offline||changed);
    el.innerHTML=esc(offline?'连接中断，显示上次读取的数据。':'车间数据已更新。')+link('refresh','刷新核对');
  }
  async function verifyReceipt(){
    if(busy||!commits.pending)return;
    busy=true;
    try{
      const result=await commits.check();
      if(!result)return;
      if(!result.recorded){notice();return;}
      if(dialog.open)dialog.close();
      if(s.view==='transfers')s.filter='all';
      const msg='上次提交已保存 · 修订 '+result.revision;
      toast(result.kind==='device.open'?'通道已创建，密钥仅返回一次。请核查通道并重新配置。':msg);
      notice();
      await refresh();
    }catch(e){
      if(e.status===401)return loseSession();
      if(dialog.open)dialog.querySelector('[role=alert]').innerHTML='回执暂不可用，请保留表单。'+link('check-receipt','再次核对');
      else toast('无法核对回执，恢复网络后请再试。',true);
    }finally{busy=false;}
  }
  let headerMarkup='';
  function header(){
    const light=document.documentElement.dataset.theme==='light';
    const active=({quality:'orders',transfers:'tasks',monitor:tabs[0]?.[0]})[s.view]||s.view;
    const markup=`<div class="fx-brand-block"><button class="fx-home" data-do="view" data-id="${tabs[0]?.[0]}">${logo}</button></div>
      <nav aria-label="主导航">${tabs.map(([id,name,symbol])=>`<button data-do="view" data-id="${id}" aria-pressed="${active===id}">${icon(symbol)}${name}</button>`).join('')}</nav>
      <div class="fx-end"><button data-do="quick" title="搜索编号或名称" aria-label="搜索编号或名称" aria-keyshortcuts="Control+k Meta+k">
        ${icon('search')}<span>搜索编号或名称</span><kbd>Ctrl K</kbd></button>${launcher()}
        ${iconButton('theme',light?'moon':'sun','切换深浅主题')}
        ${accountMenu(ctx())}
      </div>`;
    // Preserve the open account menu and keyboard focus during detail loads.
    if(markup!==headerMarkup){
      top.innerHTML=markup;
      headerMarkup=markup;
    }
  }
  function toggleOverview(open){
    const toggle=overview.querySelector('[data-do=toggle-overview]');
    if(!toggle)return;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.innerHTML=icon(open?'minus':'plus');
    overview.querySelector('#overview-body').hidden=!open;
  }
  function render(reset=false){
    if(lifetime.signal.aborted)return;
    feed.expire();
    const home=homeArea(d,sceneArea);
    if(home!==sceneArea)setScene(home);
    tabs=availableTabs();
    // A refresh or a saved return link can outlive the installation.
    const target=s.view==='monitor'&&lookup(d.stations,s.id);
    if(target?.active&&!canMonitor(d,target)){s.view='workshop';s.monitor=null;}
    if(['factory','workshop'].includes(s.view)&&s.view!==tabs[0]?.[0]){s.view=tabs[0][0];s.id='';}
    if(s.areaFilter&&s.areaFilter!=='shared'&&!d.areas.some(a=>a.active&&a.id===s.areaFilter)){
      s.areaFilter=s.taskStation='';keepFilters();
    }
    if(s.orders.area&&s.orders.area!=='unplanned'&&!d.areas.some(a=>a.active&&a.id===s.orders.area))s.orders.area='';
    const restoreMonitor=!reset?panorama.preserve():null;
    const previous=main.scrollTop,left=main.querySelector('.cockpit-scroll')?.scrollLeft||0;
    const scroll=drawer.querySelector('.fx-scroll')?.scrollTop||0;
    const ledger=s.view==='resources';
    if(!ledger||s.resourceTab!=='stock'||s.lastRegistration?.spec!==s.id)s.lastRegistration=null;
    const expanded=!reset&&drawer.dataset.key===s.view+'-'+s.id&&(s.view==='workshop'||ledger)?
      new Map([...drawer.querySelectorAll('details[data-section]')].map(el=>[el.dataset.section,el.open])):null;
    const isWorld=s.view==='workshop';
    document.body.dataset.page=isWorld?'workshop':s.view==='monitor'?'monitor':'factory';
    header();
    lists.preserveFocus();lists.begin();
    catalog.sync();
    const context={...deviceCtx(),lists};
    if(s.view==='resources'){
      context.stockFilters=pageFilters.get('stock');
      context.appearanceFilters=pageFilters.get('models');
    }
    const view=views[s.view]({...context,auditPage:auditBrowser.sync(context)});
    const source=d;
    const pending=loadPage(ctx(),view.info?.task?.id||s.taskId,
      body=>request(sitePath(p)+'/operations/page',{method:'POST',person:p,body,signal:lifetime.signal}),
      ()=>{if(d===source&&!studio.active)render();},
      error=>{if(d===source){changed=true;handle(error);}});
    if(pending&&view.drawer)view.drawer={...view.drawer,body:hint('正在读取作业详情…'),actions:''};
    if(pending&&s.view==='orders'&&s.full==='order')view.body=hint('正在读取订单详情…');
    main.id=s.view==='orders'&&!s.full?'orders':'fx-page';
    stopPreviews?.();stopSignals?.();
    const openOps=!reset?[...main.querySelectorAll('details[data-op-id][open]')].map(el=>el.dataset.opId):[];
    const listTop=main.querySelector('.pa-library')?.scrollTop||0;
    main.innerHTML=view.body+(isWorld&&s.plan?view.plan:'');
    main.hidden=!main.innerHTML;
    cardPreview(ledger&&s.resourceTab!=='engineering'?main:null,context);
    taskPreview(s.view==='tasks'?main:null,context,handle);
    if(!reset){
      const list=main.querySelector('.pa-library');
      if(list){
        for(const item of list.querySelectorAll('[data-op-id]'))if(openOps.includes(item.dataset.opId))item.open=true;
        list.scrollTop=listTop;
      }
    }
    stopPreviews=main.querySelector('[data-arc-preview]')?mountPreviews(ctx(),main,handle):null;
    stopSignals=showSignals(ctx(),main,handle);
    const info=view.drawer;
    drawer.hidden=!info;
    frame.dataset.open=Boolean(info);
    drawer.dataset.key=s.view+'-'+s.id;
    const back=s.returnTo&&s.returnTo.target===s.view&&s.returnTo.id===s.id?
      btn('back-to-equipment',s.returnTo.view==='monitor'?'返回全景':'返回车间','', 'undo','ui-link fx-equipment-back'):
      s.origin&&!isWorld?btn('business-back','返回'+s.origin.label,'','undo','ui-link fx-equipment-back'):'';
    drawer.classList.toggle('info-drawer',isWorld);
    drawer.dataset.type=isWorld?'machine':s.view;
    drawer.setAttribute('aria-label',info?.title||'查看详情');
    if(info&&isWorld){
      drawer.innerHTML=panelHeader(info.title,info.symbol,'close',esc(info.ref))+
        `<div class="panel-body fx-scroll">${info.body}</div>`+
        (info.actions?`<footer class="panel-foot">${info.actions}</footer>`:'');
      drawer.querySelector('.panel-close').dataset.do='close';
    }else drawer.innerHTML=info?`<header>${icon(info.symbol)}<h2>${esc(info.title)}</h2><small>${esc(info.ref)}</small>${back}${close('close')}</header>
      <div class="fx-scroll">${info.body}</div>${info.actions?'<footer>'+info.actions+'</footer>':''}`:'';
    if(expanded)for(const el of drawer.querySelectorAll('details[data-section]'))if(expanded.has(el.dataset.section))el.open=expanded.get(el.dataset.section);
    if(info)drawer.querySelector('.fx-scroll').scrollTop=reset||isWorld&&!expanded?0:scroll;
    if(ledger&&s.resourceTab==='stock'&&info&&s.reveal){
      const key={assets:'machine',engineering:'layers',appearance:'appearance'}[s.reveal];
      const part=drawer.querySelector('details[data-section="'+key+'"]');
      if(part){
        part.open=true;
        const asset=key==='machine'&&s.revealAsset&&[...part.querySelectorAll('[data-do="asset.save"]')]
          .find(el=>el.dataset.id===s.revealAsset)?.closest('.fx-item');
        (asset||part.querySelector('summary')).scrollIntoView({block:asset?'center':'nearest'});
      }
      s.reveal=s.revealAsset='';
    }
    visualPreview(drawer,ctx());
    const keepOverview=expanded&&overview.querySelector('#overview-body');
    const keepList=keepOverview?.querySelector('details')?.open;
    overview.hidden=!view.overview;
    overview.innerHTML=view.overview||'';
    if(keepOverview&&view.overview){
      toggleOverview(!keepOverview.hidden);
      if(keepList&&overview.querySelector('details'))overview.querySelector('details').open=true;
    }
    bottom.hidden=!view.toolbar;
    bottom.innerHTML=view.toolbar||'';
    main.scrollTop=reset?0:previous;
    lists.bind();
    if(ledger)bindResourceMenu(main);
    const scroller=main.querySelector('.cockpit-scroll');
    if(scroller){
      if(!scroller.classList.contains('lp-window'))scroller.scrollLeft=reset?0:left;
      scroller.onscroll=()=>updateSteps(main,scroller);updateSteps(main,scroller);
    }
    scene.sync(ctx());
    panorama.sync(main,deviceCtx(),view.info);
    feed.sync();
    restoreMonitor?.();
    notice();
  }
  // Remember only explicit page filters for this session, never a drill-down from the scene.
  const pageFilters=new Map();
  function keepFilters(){
    if(s.view==='tasks')pageFilters.set('tasks',{q:s.q,filter:s.filter,taskStation:s.taskStation,areaFilter:s.areaFilter});
    if(s.view==='resources'){
      const {resourceTab,q,filter,availability,areaFilter,modelTarget,modelPurpose,modelFormat,modelState,
        modelMore,modelRelease,selection,visualUse,visualState}=s;
      const filters={resourceTab,q,filter,availability,areaFilter};
      if(resourceTab==='visuals')Object.assign(filters,{visualUse,visualState});
      if(resourceTab==='engineering')Object.assign(filters,{modelTarget,modelPurpose,modelFormat,modelState,modelMore,modelRelease,selection});
      pageFilters.set(resourceTab,filters);
      if(['stock','models'].includes(resourceTab))pageFilters.set('resources',filters);
    }
  }
  function openResourceTab(id,category){
    keepFilters();
    if(id==='stock'&&category===undefined&&can('models.read')&&pageFilters.get('resources')?.resourceTab==='models')id='models';
    if(id===s.resourceTab&&category===undefined)return;
    const saved=pageFilters.get(id);
    Object.assign(s,{resourceTab:id,id:'',q:'',filter:'',areaFilter:'',visualUse:'',visualState:'',
      modelTarget:'',modelPurpose:'',modelFormat:'',modelState:'',modelRelease:'',modelMore:false,
      availability:'',selection:[],reveal:'',origin:null,returnTo:null},saved);
    if(category!==undefined)s.filter=category;
    keepFilters();
    render(true);
  }
  function selectCategory(id){
    if(s.view==='resources'){
      if(id==='facilities'){
        if(s.resourceTab!=='models'&&can('models.read'))openResourceTab('models');
        return;
      }
      if(s.resourceTab==='models')return openResourceTab('stock',id);
    }
    s.filter=id;s.id='';keepFilters();render();
  }
  function openTab(id){
    const saved=pageFilters.get(id)||{};
    if(saved.resourceTab==='models'&&!can('models.read'))return go(id);
    if(id==='products'){
      s.catalog.selected=[];
      return go(id,'','',{catalog:s.catalog});
    }
    return go(id,'',id==='tasks'?taskDefault(d):'',saved);
  }
  function go(view,id='',filter='',extra={}){
    if(view==='stations'&&can('stations.read')){
      if(!loading&&!studio.active){
        studio.open(id);
        if(studio.active)panorama.visible(false);
      }
      return;
    }
    if((view==='workshop'||view==='monitor')&&id){
      const st=lookup(d.stations,id);
      if(st?.active&&st.areaId!==sceneArea)setScene(st.areaId);
    }
    if(view==='workshop'&&!id&&!sceneArea&&d.factory.factoryWide&&d.factory.multi)view='factory';
    // Keep older display-model links pointed at their owning specification.
    if(view==='resources'&&id&&can('models.read')){
      const owner=extra.resourceTab==='engineering'?
        d.resources.find(r=>r.models.some(m=>m.id===id&&m.purpose==='display'))?.id:
        extra.resourceTab==='models'&&lookup(d.sceneModels,id)?.resourceId;
      if(owner){
        id=owner;filter='';
        extra={...extra,resourceTab:'stock',filter:'',reveal:'appearance'};
      }
    }
    const collection=({workshop:'stations',monitor:'stations',quality:'orders',staff:'people',audit:'changes',settings:'areas'})[view]||view;
    if(!Object.hasOwn(views,view)||!d[collection]||(view==='settings'&&!can('workshop.edit')))return toast('当前账号没有该页面的查看权限。',true);
    if(id&&!(view==='products'&&d.productCatalog?.compact)&&!lookup(viewRecords(view,collection,extra),id))return toast('当前记录超出授权范围或已发生变更。',true);
    if(view==='orders'&&id&&!extra.orders){
      // A linked order may be outside the current search or KPI filter.
      s.orders={...orderDefaults(),orderView:s.orders.orderView,orderSort:s.orders.orderSort};
    }
    if(view==='products'&&!extra.catalog)s.catalog={...catalogDefaults(),collapsed:s.catalog.collapsed,state:filter||'all'};
    Object.assign(s,{view,id,q:'',areaFilter:'',taskStation:'',taskId:'',returnTo:null,origin:null,displayOpen:false,resourceTab:'stock',visualUse:'',visualState:'',modelRelease:'',modelMore:false,modelFormat:'',modelTarget:'',modelPurpose:'',modelState:'',full:'',sub:'',routeBatch:'',workFilter:'',bookBack:null,
      category:'',archive:null,reviewId:'',compareTo:'',compareFrom:'',availability:'',selection:[],reveal:'',filter:id&&['tasks','transfers','quality'].includes(view)?'all':filter,...extra});
    render(true);
  }
  function viewRecords(view,collection,state){
    if(view==='quality')return batchList(d);
    if(view==='resources'&&state.resourceTab==='engineering')return d.resources.flatMap(r=>r.models);
    if(view==='resources'&&['models','visuals'].includes(state.resourceTab))return d.sceneModels;
    return d[collection];
  }
  // Keep navigation state only. Rebuild every destination from the current authorized projection.
  function origin(){
    const label=({orders:'订单',products:'产品',tasks:'任务',resources:'资源',transfers:'交接',quality:'质量',workshop:'车间'})[s.view];
    if(!label)return null;
    const state={...s,orders:{...s.orders},origin:s.origin?{...s.origin,state:{...s.origin.state,origin:null}}:null};
    return {label,state,top:main.scrollTop,left:main.querySelector('.cockpit-scroll')?.scrollLeft,
      scroll:drawer.querySelector('.fx-scroll')?.scrollTop};
  }
  async function backToBusiness(){
    const back=s.origin;
    if(!back)return;
    const {view,id}=back.state;
    const target=({workshop:'stations',quality:'orders'})[view]||view;
    if(!d[target]||id&&!(view==='products'&&d.productCatalog?.compact)&&!lookup(viewRecords(view,target,back.state),id)){
      go(tabs[0][0]);toast('来源记录已变更或不在当前授权范围。',true);return;
    }
    go(view,id,'',back.state);
    main.scrollTop=back.top;
    main.querySelector('.cockpit-scroll:not(.lp-window)')?.scrollTo(back.left||0,0);
    drawer.querySelector('.fx-scroll')?.scrollTo(0,back.scroll||0);
  }
  function openRecord(target,id,extra={}){
    return go(target,id,'',{origin:origin(),...extra});
  }
  function bookPosition(){
    return {full:s.full,sub:s.sub,archive:s.archive,q:s.q,filter:s.filter,id:s.id,bookBack:s.bookBack,top:main.scrollTop,left:main.querySelector('.cockpit-scroll')?.scrollLeft,reviewId:s.reviewId,compareTo:s.compareTo,compareFrom:s.compareFrom};
  }
  function openBook(full,sub='',id=s.id){
    const bookBack=bookPosition();
    const archive=full==='product'?{...newArchive(id,sub.startsWith('version:')?sub:''),meta:sub==='family'}:null;
    if(archive&&!['change','orders'].includes(sub))sub='production';
    Object.assign(s,{full,sub,id,archive,bookBack,q:'',filter:'',reviewId:'',compareTo:'',compareFrom:''});
    render(true);
  }
  function showArchive(basis,file=''){
    s.sub='production';
    s.archive=newArchive(s.id,basis,file);
    render(true);
    main.querySelector('[data-arc-basis]')?.focus({preventScroll:true});
  }
  function closeBook(){
    if(s.full==='product'&&!s.bookBack&&s.origin)return backToBusiness();
    const before=s.bookBack||{full:'',sub:'',bookBack:null};
    Object.assign(s,before);
    render(true);main.scrollTop=before.top||0;
    main.querySelector('.cockpit-scroll:not(.lp-window)')?.scrollTo(before.left||0,0);
  }
  async function fromEquipment(target,id){
    if(!['workshop','monitor'].includes(s.view)||!s.id)return openRecord(target,id);
    const returnTo={target,id,view:s.view,station:s.id,taskId:target==='tasks'?id:s.taskId,monitor:s.monitor,
      camera:s.camera,plan:s.plan,origin:s.origin,routeBatch:s.routeBatch};
    go(target,id,'',{returnTo,reveal:target==='resources'?'assets':''});
  }
  async function backToEquipment(){
    const back=s.returnTo;
    if(!back)return;
    if(!lookup(d.stations,back.station)?.active)return go(tabs[0][0]);
    go(back.view,back.station,'',{taskId:back.taskId,monitor:back.monitor,camera:back.camera,plan:back.plan||scene.failed(),
      origin:back.origin,routeBatch:back.routeBatch});
  }
  function setScene(id){
    sceneArea=homeArea(d,id);
    rememberArea(p,sceneArea);
    display=optionsFor(p,sceneArea);
    Object.assign(s,{pan:false,plan:scene.failed(),camera:'angle',reset:s.reset+1,workFilter:'',routeBatch:''});
  }
  function switchScene(id){
    if(id&&homeArea(d,id)!==id)return toast('车间已停用或不在授权范围内。',true);
    setScene(id);
    go(sceneArea?'workshop':'factory');
    app.querySelector('[data-do=work-area]')?.focus({preventScroll:true});
  }
  function loseSession(){
    if(lifetime.signal.aborted)return;
    lifetime.abort();lists.destroy();auditBrowser.cancel();
    cardPreview(null);
    taskPreview(null);
    feed.stop();
    stopPreviews?.();stopSignals?.();
    document.querySelectorAll('dialog.ai-settings,dialog.fx-preview,dialog.pc-picker,dialog.fx-key,dialog.fx-playback,dialog.rs-editor,dialog.mc-diagnostics,dialog.mc-board').forEach(el=>el.close());
    panorama.clear();studio.closeSession();assistant.clear();dialog.close();app.replaceChildren();$('#world').replaceChildren();location.replace(siteRoot+'/');
  }
  function handle(error){
    if(lifetime.signal.aborted)return;
    if(error.status===401){loseSession();return;}
    if(error.code==='scope_changed')return refresh('',true);
    if(error.code==='revision_conflict')changed=true;
    if(['timeout','offline'].includes(error.code))offline=true;
    notice();
    if(dialog.open){
      const duplicate=error.code==='duplicate_record'&&['spec','asset'].includes(editor?.intake);
      dialog.querySelector('[role=alert]').textContent=duplicate?
        (editor.intake==='spec'?'规格编号已存在，请核对已有规格或改用其他编号。':'该实物编号或批次号已使用，请核对台账或改用其他编号。'):error.message;
      if(changed)dialog.querySelector('[data-refresh-form]').hidden=false;
    }else toast(error.message,true);
  }
  async function refresh(success='',recheck=false){
    if(loading||lifetime.signal.aborted)return;
    loading=true;
    try{
      const person=await account();
      if(person.id!==p.id||person.workshop.id!==p.workshop.id)return loseSession();
      const state=await readWorkspace(person);
      if(lifetime.signal.aborted)return;
      if(!sameWorkspace(p,d,person,state))return loseSession();
      const scopeChanged=recheck||p.scopeRevision!==person.scopeRevision;
      // A drag can start during a background read. Keep the original revision
      // and input data together until the draft has been saved or discarded.
      if(studio.dirty){changed=true;notice();return;}
      let message=success;
      if(scopeChanged){
        // A completed task can revoke its files even when all grants still match.
        document.querySelectorAll('dialog.fx-preview[open],dialog.fx-quick[open],dialog.fx-playback[open]').forEach(el=>el.close());
        const visible=checkSelection(s,state);
        const report=editor?.kind==='task.report';
        if(report)dialog.querySelector('[data-report-files]')?.remove();
        if(!visible||editor?.readOnly||report&&!state.tasks.some(t=>t.id===editor.id&&t.operatorId===person.id))dialog.close();
        if(!visible)message='原记录已不在当前范围，已清除选择。';
        else if(!message)message=changeNotice(d,state);
      }
      const search=main.querySelector('[data-search]:focus');
      const cursor=search&&[search.selectionStart,search.selectionEnd];
      p=person;d=state;changed=offline=false;
      assistant.clear();
      if(studio.active)studio.reload();
      else render();
      if(cursor){
        const field=main.querySelector('[data-search]');
        field?.focus({preventScroll:true});
        field?.setSelectionRange(...cursor);
      }
      if(scopeChanged&&dialog.open&&!commits.pending){
        // Keep the original editor revision and input. Do not silently replay a command.
        editor.stale=true;
        dialog.querySelector('[role=alert]').textContent='任务或资料权限已更新。已保留填写内容，请先刷新并核对。';
        dialog.querySelector('[data-refresh-form]').hidden=false;
        dialog.querySelectorAll('[type=submit],[data-save-draft]').forEach(button=>button.disabled=true);
      }else if(message)toast(message);
    }catch(e){
      if(e.status===401||e.status===403&&e.code!=='scope_changed')return loseSession();
      if(e.code==='scope_changed'){
        // Session changed again during the re-read. Retry once, then discard the stale view.
        if(recheck)return loseSession();
        loading=false;
        return await refresh(success,true);
      }
      if(recheck)return loseSession();
      offline=true;handle(e);
    }finally{loading=false;}
  }
  async function poll(){
    if(lifetime.signal.aborted||busy||polling||loading||document.hidden)return;
    polling=true;
    const before=d.revision,actor=p;
    try{
      const next=await revision(p,lifetime.signal);
      if(lifetime.signal.aborted||actor!==p||before!==d.revision||busy||loading)return;
      offline=false;
      if(next.revision!==d.revision){
        if(studio.dirty||dialog.open||$('dialog[open]')||main.contains(document.activeElement)){changed=true;notice();}
        else await refresh();
      }else notice();
    }catch(e){if(!busy&&actor===p&&before===d.revision)handle(e);}
    finally{polling=false;}
  }
  function openAppearance(id,extra){
    if(loading)return;
    editAppearance(ctx(),id,extra,async(command,revision,nonce)=>{
      busy=true;
      try{
        await commit(p,revision,nonce,command);
        const catalog=s.resourceTab==='visuals';
        Object.assign(s,{filter:'',areaFilter:'',q:'',availability:'',reveal:catalog?'':command.assetId?'assets':'appearance'});
        if(catalog)Object.assign(s,{visualUse:'',visualState:''});
        await refresh('外观已保存 · '+(command.assetId?'单机设置已更新':command.stationIds.length?'已同步 '+command.stationIds.length+' 个工位':'已安装设备保留原外观'));
        if(catalog&&!offline){
          s.id=lookup(d.resources,id)?.appearanceId||'';
          keepFilters();render(true);
        }
      }catch(e){
        if(e.status===401)loseSession();
        if(['scope_changed','revision_conflict'].includes(e.code))changed=true;
        throw e;
      }finally{busy=false;}
    },()=>{if(changed||offline)refresh();});
  }
  function showForm(action,id,extra){
    if(commits.pending){notice();toast('请先核对上次提交结果。',true);return;}
    if(action==='device.check'){
      editor=pointForm(id,extra);
    }else if(action==='directory.import'){
      editor=importRows(id,p,d.revision);
    }else if(action==='pc-manage'){
      editor=manageCategories(ctx());
    }else if(action==='binding'){
      editor=stationInstallation(ctx(),id);
    }else if(action==='visual-target'){
      editor=visualTarget(ctx(),id);
    }else if(['model-clients','model.client','model.publish','model-preview'].includes(action)){
      editor=sharingForm(ctx(),action,id);
    }else if(['type-catalog','equipment.type','station.profile'].includes(action)){
      editor=typeForm(ctx(),action,id);
    }else if(action==='appearance-clear'){
      editor=confirm('取消规格默认外观','appearance.save','','取消默认外观',
        '已安装设备保留现有外观，单机指定不变。后续安装按设备类型选取推荐外观，历史规格沿用兼容的工位外观。',{resourceId:id,modelId:null});
    }else if(action==='station.template'){
      editor=confirm('使用六工位布局',action,'','创建 6 个工位','预留 3 个铣削工位、2 个车削工位，另设 1 个人工检验工位。设备需从资源库另行安装。',{areaId:sceneArea});
    }else{
      editor=deviceForm(deviceCtx(),action,id,extra)||modelForm(ctx(),action,id)||areaForm(ctx(),action,id,extra)||transferForm(ctx(),action,id,extra)||directoryForm(ctx(),action,id,extra)||libraryForm(ctx(),action,id,extra)||productionForm(ctx(),action,id,extra);
    }
    if(!editor)return;
    requestId=newUuid();editorRevision=d.revision;
    dialog.innerHTML=`<form${editor.intake?' data-intake="'+editor.intake+'"':''}>
      <header>${icon(editor.symbol||'edit')}<h2 id="fx-form-title">${esc(editor.title)}</h2>${close('cancel')}</header>
      <div class="fx-fields">${editor.html}</div>
      <p role="alert"></p>
      <footer>${editor.readOnly?'':btn('cancel',editor.cancel||'取消')}<span data-refresh-form hidden>${btn('check-form','刷新并核对')}</span>
      ${editor.extraActions||''}
      <button type="submit" class="ui-primary"${editor.readOnly?' formnovalidate':''}>${esc(editor.save)}</button>
      ${editor.kind==='order.create'?'<button class="ui-secondary" data-save-draft formnovalidate>暂存草稿</button>':''}</footer></form>`;
    const form=dialog.querySelector('form');
    if(editor.intake){
      for(const el of form.querySelectorAll('input[type=text]:not([pattern])')){
        if(el.name==='code'||el.required&&!el.matches('.ri-rule input'))el.pattern='.*\\S.*';
      }
    }
    if(editor.kind==='order.create')checkCustomers(form);
    if(editor.kind==='setup.archive')matchSetup(d,form);
    syncResourceChoices(form);
    editor.bind?.(form);
    editor.baseline=extra?.draft?'':formState();
    if(!dialog.open)dialog.showModal();
    else form.querySelector('.fx-fields :is(input:not([type=hidden]):not([readonly]),select):not(:disabled):not([hidden]):not([hidden] *)')?.focus({preventScroll:true});
  }
  function syncResourceChoices(form){
    const controls=form.elements;
    function toggle(name,visible){
      const option=controls.namedItem(name);
      if(!option)return;
      const group=option.closest('fieldset');
      group.disabled=group.hidden=!visible;
    }
    if(editor?.kind==='model.upload')toggle('preferred',controls.namedItem('purpose').value!=='display');
  }
  function formState(){
    return JSON.stringify([...new FormData(dialog.querySelector('form'))].map(([key,value])=>
      [key,value instanceof File?[value.name,value.size,value.lastModified&&value.name?value.lastModified:0]:value]));
  }
  function exitForm(){
    if(editor?.previous&&!commits.pending)return showForm(...editor.previous);
    dialog.close();
  }
  function cancelEdit(){
    if(busy||!editor)return;
    if(dialog.querySelector('.fx-unsaved'))return continueEdit();
    if(editor.readOnly||commits.pending===requestId||formState()===editor.baseline)return exitForm();
    dialog.querySelector('footer').hidden=true;
    dialog.querySelector('.fx-fields').inert=true;
    dialog.querySelector('form').insertAdjacentHTML('beforeend',`<div class="fx-unsaved" role="group" aria-label="未保存的修改">
      <b>修改尚未保存</b>${bar(btn('discard','放弃修改'),btn('resume-edit','继续编辑','','','ui-primary'))}</div>`);
    dialog.querySelector('[data-do=resume-edit]').focus();
  }
  function continueEdit(){
    dialog.querySelector('.fx-unsaved')?.remove();
    dialog.querySelector('.fx-fields').inert=false;
    dialog.querySelector('footer').hidden=false;
    dialog.querySelector('.fx-fields :is(input,select)')?.focus({preventScroll:true});
  }
  dialog.addEventListener('cancel',event=>{event.preventDefault();cancelEdit();});
  window.addEventListener('beforeunload',event=>{
    if(dialog.open&&editor&&!editor.readOnly&&editor.baseline!==formState()){event.preventDefault();event.returnValue=true;}
  });
  dialog.addEventListener('close',()=>{if(!dialog.open){dialog.replaceChildren();editor=null;notice();}});
  dialog.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing)return;
    const field=event.target;
    if(!field.matches('[data-pc-choice] input,[data-pc-manager-filter]'))return;
    event.preventDefault();
    if(field.closest('[data-pc-choice]'))setCategoryOptions(field,true);
  });
  dialog.addEventListener('input',event=>{
    const el=event.target;
    if(el.matches('[data-pc-choice] input'))setCategoryOptions(el);
    if(el.matches('[data-pc-manager-filter]'))filterManager(el);
    if(editor?.kind==='order.create'&&el.name==='customer')checkCustomers(el.form);
    if(['type','purpose','origin'].includes(el.name))syncResourceChoices(el.form);
    if(editor?.kind==='setup.archive'&&el.name==='modelId')matchSetup(d,el.form);
    const report=dialog.querySelector('[data-report]'),correct=dialog.querySelector('[data-correct]');
    if(el.name==='quantity'&&report){
      const after=Number(report.dataset.report)+el.valueAsNumber;
      report.textContent=el.validity.valid?'提交后累计 '+after+' 件 · 剩余 '+(Number(report.dataset.total)-after)+' 件':'请填写本次实际完成件数，最多 '+el.max+' 件。';
    }
    if(el.name==='quantity'&&correct)correct.textContent=el.validity.valid?'更正后累计 '+(Number(correct.dataset.correct)+el.valueAsNumber)+' 件。':'实际数量须小于原报工数量。';
    const caption=dialog.querySelector('[data-shipment]');
    const preparation=dialog.querySelector('[data-readiness]');
    if(preparation&&['versionId','quantity'].includes(el.name)){
      const controls=el.form.elements;
      preparation.innerHTML=batchReadiness(d,controls.versionId.value,Number(controls.quantity.value),controls.intake?.checked?controls.operationId.value:'');
      if(controls.confirmed)controls.confirmed.checked=false;
    }
    if(el.name!=='quantity'||!caption)return;
    const balance=Number(el.max)-el.valueAsNumber;
    const drawing=caption.dataset.shipment?'图版 '+caption.dataset.shipment+' · ':'';
    const warning=balance<0?drawing+'可交 '+el.max+' 件，超出 '+(-balance)+' 件。':'';
    el.setCustomValidity(warning);
    caption.textContent=warning||(!el.validity.valid?'请输入本次交付的整数件数。':drawing+'本次交付后还可交 '+balance+' 件。');
    caption.classList.toggle('fx-shortage',Boolean(warning));
  });
  dialog.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||loading||editor?.stale||dialog.querySelector('.fx-unsaved'))return;
    const form=event.target;
    if(editor.kind==='directory')return showForm('category.save','','');
    if(editor.kind==='type-catalog')return showForm(editor.createType,'');
    if(editor.kind==='model-clients')return showForm('model.client','');
    if(editor.kind==='model-preview')return dialog.close();
    if(editor.kind==='visual-target'){
      const target=form.elements.namedItem('target').value,choice=editor.id;
      if(target==='facility')return showForm('scene.model','upload');
      dialog.close();
      return openAppearance(target,'|'+(choice||'upload'));
    }
    const submits=form.querySelectorAll('[type=submit]');
    busy=true;submits.forEach(button=>button.disabled=true);
    form.querySelector('[role=alert]').textContent='';
    try{
      const partial=event.submitter?.hasAttribute('data-save-draft');
      const values=editor.read(form,partial);
      if(editor.kind==='terminal'){
        saveTerminal(values);dialog.close();toast('本机偏好已保存，下次登录时生效。');return;
      }
      if(editor.kind==='password'){
        await request('/account/password',{method:'POST',person:p,body:values});
        loseSession();
        return;
      }
      if(values.uploads?.length){
        values.kind='version.upload';
        values.uploads=await Promise.all(values.uploads.map(async ({file,...ref})=>({...ref,name:file.name,content:await fileData(file)})));
      }
      if(values.kind==='facility.upload'){
        const {parseAppearance}=await import('./display-glb.js');
        const {disposeParts}=await import('../workshop-graphics.js');
        disposeParts(await parseAppearance(values.file,values));
      }else if(values.file&&editor.kind==='model.upload'&&values.file.size>10485760){
        if(values.purpose==='display'||values.file.size>67108864)throw new ServiceError('model_size');
        values.name=values.file.name;
      }else if(values.file){
        values.content=await fileData(values.file);values.name=values.file.name;delete values.file;
      }
      const cmd={kind:partial?'order.draft':editor.kind,...(editor.id?{id:editor.id}:{}),...values};
      const register=editor.register&&!event.submitter?.hasAttribute('data-only-spec');
      const returnTab=editor.returnTab;
      const returnClients=editor.kind==='model.client';
      const area=s.areaFilter;
      const receipt=editor.install&&!cmd.autoNumber&&installationReceipt(d,cmd);
      editor.wasDraft=!!partial;
      const saved=await commits.send(p,editorRevision,requestId,cmd);
      dialog.close();
      if(saved.observationKey)showChannelKey(saved);
      else if(cmd.kind==='device.open'&&saved.replay)throw Error('通道已创建，无法重复显示密钥。请撤销后重新配置。');
      if(cmd.kind==='model.upload'&&s.resourceTab==='engineering'){
        Object.assign(s,{id:saved.id,q:'',filter:'',modelTarget:'',modelPurpose:'',modelFormat:'',modelState:'',modelRelease:''});
        keepFilters();
      }
      if(s.view==='resources'&&s.resourceTab==='stock'&&(!studio.active||s.id===cmd.resourceId)){
        if(cmd.kind==='model.upload')s.reveal='engineering';
        if(cmd.kind==='stock.count'){s.reveal='assets';s.revealAsset=cmd.id;}
        if(cmd.kind==='asset.save'){
          s.id=cmd.resourceId;s.reveal='assets';s.revealAsset=saved.id;
          s.lastRegistration=cmd.id?null:{spec:cmd.resourceId,asset:saved.id,mode:cmd.autoNumber?'auto':'manual'};
        }
        if(['model.upload','asset.save','resource.save'].includes(cmd.kind)){
          Object.assign(s,{filter:'',q:'',availability:''});
          if(cmd.kind==='resource.save'&&!cmd.id||cmd.kind==='asset.save'&&s.areaFilter&&s.areaFilter!==(cmd.areaId||'shared'))s.areaFilter='';
        }
        if(cmd.kind==='resource.save')s.reveal='';
        keepFilters();
      }
      if(s.view==='products'&&['version.save','version.upload'].includes(cmd.kind)){
        if(s.full!=='product'||cmd.productId!==s.id)s.bookBack=bookPosition();
        Object.assign(s,{full:'product',id:cmd.productId,archive:newArchive(cmd.productId),sub:'change',compareTo:saved.id,compareFrom:''});
      }
      if(cmd.kind==='file.upload'&&s.view==='products'){
        if(s.full!=='product')s.bookBack=bookPosition();
        Object.assign(s,{full:'product',sub:'production',id:cmd.productId,archive:{...newArchive(cmd.productId,'',saved.id),mode:'all'}});
      }
      if(cmd.kind==='category.delete'&&s.catalog.category===cmd.id)s.catalog.category='';
      if(cmd.kind==='category.save')Object.assign(s.catalog,{category:saved.id,page:1,directory:'category',directoryQuery:''});
      if(cmd.kind==='product.classify'){
        s.id='';
        Object.assign(s.catalog,{category:cmd.categoryId||'unclassified',page:1,selected:[]});
      }
      if(cmd.kind==='product.save'&&s.full==='product'&&s.id!==saved.id){
        s.archive={...newArchive(saved.id),meta:true};s.sub='production';
      }
      if(cmd.kind==='product.save'&&!s.full&&s.catalog.category&&s.catalog.category!==(cmd.categoryId||'unclassified'))s.catalog.category=cmd.categoryId||'unclassified';
      if(!studio.active&&!(cmd.kind==='product.save'&&s.full==='receipts')&&['person.save','product.save','resource.save','order.create','station.save','area.save','scene.model','scene.copy','facility.upload'].includes(cmd.kind)){
        s.id=saved.id;s.q=s.filter='';
        if(['scene.model','scene.copy','facility.upload'].includes(cmd.kind)){
          s.visualUse=s.visualState=s.availability='';keepFilters();
        }
        if(cmd.kind==='order.create')Object.assign(s,{view:'orders',full:'',bookBack:null,sub:'',orders:orderDefaults(),returnTo:null,origin:null});
      }
      if(s.view==='transfers'&&s.id)s.filter='all';
      if(cmd.kind==='directory.import'){
        Object.assign(s,{id:'',q:'',filter:'',availability:'',areaFilter:''});
        if(cmd.target==='orders')s.orders=orderDefaults();
      }
      if(cmd.kind==='order.adjust'&&cmd.action==='cancel')Object.assign(s,{id:'',full:'',sub:'',bookBack:null});
      if(cmd.kind==='area.status'&&cmd.action==='delete')s.id='';
      await refresh(saved.replay?'此操作已保存，未重复记账。':partial?'已暂存到「订单 → 草稿」':(receipt||'已保存')+' · 修订 '+saved.revision);
      if(returnTab&&!offline)showForm('type-catalog',returnTab);
      if(returnClients&&!offline)showForm('model-clients','');
      if(register&&!offline&&can('assets.edit')&&lookup(d.resources,saved.id)?.active){
        showForm('asset.new',saved.id,{saved:true,area});
      }
    }catch(e){handle(e);}
    finally{
      submits.forEach(button=>button.disabled=false);busy=false;
      if(commits.pending)notice();
    }
  });
  function cockpit(action,id){
    const opts=s.orders;
    if(action==='order'){s.id=id;render();drawer.querySelector('.fx-scroll').scrollTop=0;return;}
    if(['order-metric','clear-order-filters'].includes(action))s.id='';
    if(action==='order-metric')opts.metric=opts.metric===id?'all':id;
    if(action==='order-view')opts.orderView=id;
    if(action==='order-date')opts.offset=id==='today'?0:opts.offset+(id==='prev'?-7:7);
    if(action==='order-due')opts.offset=Number(id)-Math.floor(Date.parse(p.workshop.businessDate)/86400000);
    if(action==='clear-order-filters')s.orders={...orderDefaults(),orderView:opts.orderView};
    if(action==='toggle-order-filters')opts.filtersOpen=!opts.filtersOpen;
    if(action==='step-scroll'){main.querySelector('.cockpit-scroll')?.scrollBy({left:id==='prev'?-340:340,behavior:'smooth'});return;}
    render();
  }
  app.addEventListener('click',async event=>{
    if(event.target.closest('[data-pc-check],[data-pc-page]'))return;
    const el=event.target.closest('[data-do],[data-action]');
    if(!el||busy)return;
    const {do:action,id='',extra=''}=el.dataset;
    try{
      if(action==='account'&&training){
        const clock=app.querySelector('[data-demo-clock]');
        if(clock)clock.textContent=demoClock();
      }
      if(s.view==='monitor'&&action?.startsWith('mg-')&&el.closest('#monitor')){
        busy=true;
        try{await guardAction(deviceCtx(),el,{render,toast,feed});}finally{busy=false;}
        return;
      }
      if(s.view==='monitor'&&el.closest('#monitor')&&(action?.startsWith('eq-')||!action&&el.dataset.action?.startsWith('monitor-'))){
        menus.close();return panorama.click(el);
      }
      if(!action)return cockpit(el.dataset.action,id);
      if(action==='check-receipt')return verifyReceipt();
      if(action==='ack-receipt'){commits.acknowledge();notice();return refresh();}
      if(action==='production-board'&&can('tasks.read')){
        location.assign(siteRoot+'/?screen=production'+(id?'&area='+encodeURIComponent(id):''));
        return;
      }
      if(action==='work-area'||action==='account')return menus.toggle(el);
      menus.close();
      if(action==='assistant-settings'&&!training)return assistantSettings({context:assistantContext,capabilities,resetSession:loseSession,toast});
      if(el.hasAttribute('data-list-move'))return lists.turn(id,el);
      if(action==='list-lane')return lists.more(id);
      if(action==='list-record')return lists.step(Number(id));
      if(action==='list-filter'||action==='resource-status'){
        if(action==='resource-status'){
          s.availability=s.availability===id?'':id;
          s.id='';keepFilters();render();
        }else selectCategory(id);
        const next=action==='resource-status'?main.querySelector(`.rs-status [data-id="${id}"]`):main.querySelector('.lp-chips [aria-pressed=true]');
        next?.focus({preventScroll:true});
        return;
      }
      if(action.startsWith('pc-'))return catalog.click(action,id);
      if(action==='pick-product')return pickProduct(ctx(),el,handle);
      if(action==='retry-audit'){auditBrowser.cancel();render();return;}
      if(s.view==='audit'&&action==='assistant-hide'){delete d.modelUsage;render();return;}
      if(s.view==='audit'&&action==='assistant-usage'&&can('audit.read')){
        const source=d;
        el.disabled=true;
        try{
          const report=await request(sitePath(p)+'/assistant/usage',{person:p});
          if(d===source&&s.view==='audit'){d.modelUsage=report;render();}
        }finally{el.disabled=false;}
        return;
      }
      if(action==='toggle-overview')return toggleOverview(el.getAttribute('aria-expanded')!=='true');
      if(action==='shop-filter'){
        Object.assign(s,{workFilter:id===s.workFilter?'':id,id:'',taskId:'',routeBatch:'',displayOpen:false});
        render();toggleOverview(true);
        overview.querySelector('details').open=true;
        overview.querySelector('[data-do=shop-filter][data-id="'+id+'"]')?.focus({preventScroll:true});
        return;
      }
      if(action==='display-settings'){s.displayOpen=!s.displayOpen;render();return;}
      if(action==='reset-display'){display.save();render();return;}
      if(action==='route-toggle'){s.routeBatch=s.routeBatch===id?'':id;render();return;}
      if(action==='route-step'){
        const task=lookup(d.tasks,extra);
        if(task?.stationId!==id||!lookup(d.stations,id)?.active)return toast('当前工位不可用，请更新车间。',true);
        if(task.areaId!==sceneArea)setScene(task.areaId);
        Object.assign(s,{id,taskId:extra,routeBatch:task.batchId,workFilter:''});render();return;
      }
      if(action==='scope')return switchScene(id);
      if(action==='area-transfers')return go('transfers','','',{areaFilter:id});
      if(action==='area-tasks')return go('tasks','','',{areaFilter:id});
      if(action==='plant-settings'||action==='plant-staff')return go(action==='plant-settings'?'settings':'staff');
      if(action==='back-to-equipment')return await backToEquipment();
      if(action==='business-back')return await backToBusiness();
      if(action==='report-all'){
        const field=dialog.querySelector('[name=quantity]');
        field.value=field.max;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();return;
      }
      if(action==='open-book')return openBook(id,extra);
      if(action==='product-book')return openBook('product',extra,id);
      if(action==='open-batch-files')return openRecord('products',id,{full:'product',sub:'production',archive:newArchive(id,'batch:'+extra)});
      if(action==='arc-signals'){stopSignals?.();stopSignals=showSignals(ctx(),main,handle);return;}
      if(action==='arc-version')return showArchive('version:'+id,extra);
      if(action==='arc-lot')return showArchive('batch:'+id);
      if(action==='arc-new')return showArchive(id?'new:'+id:'');
      if(action==='arc-mode'){
        const a=s.archive||newArchive(s.id);
        const selected=main.querySelector('.pa-file[aria-pressed=true]')?.dataset.id;
        s.archive={...a,mode:id,file:selected||'',kind:'',filter:'',query:''};
        render(true);
        main.querySelector('.pa-modes [aria-pressed=true],.pa-filters select')?.focus({preventScroll:true});
        return;
      }
      if(action==='arc-file'){
        s.archive={...(s.archive||newArchive(s.id)),file:id};
        render();
        main.querySelector('.pa-file[aria-pressed=true]')?.focus({preventScroll:true});
        if(window.matchMedia('(max-width: 850px)').matches)main.querySelector('.pa-view')?.scrollIntoView({block:'start'});
        return;
      }
      if(action==='product-style'||action==='resource-style'||action==='visual-style'||action==='task-layout'){
        if(el.getAttribute('aria-pressed')==='true')return;
        if(action==='product-style')s.cards=id==='cards';
        else if(action==='resource-style')s.resourceCards=id==='cards';
        else if(action==='visual-style')s.visualCards=id==='cards';
        else s.taskView=id;
        render();
        main.querySelector('.lp-view-switch [aria-pressed=true]')?.focus({preventScroll:true});return;
      }
      if(action==='review-version'){s.reviewId=id;s.compareFrom='';render();return;}
      if(action==='book-close')return closeBook();
      if(action==='book-tab'){
        if(s.full==='product'&&id==='production'&&s.archive?.mode==='all')s.archive=newArchive(s.id,s.archive.basis);
        if(s.full==='approval')s.reviewId=s.compareFrom='';
        s.sub=id;render(true);
        const tab=main.querySelector('.fx-book-tabs [aria-pressed=true]');
        tab?.focus({preventScroll:true});tab?.scrollIntoView({block:'nearest',inline:'nearest'});return;
      }
      if(action==='open-transfer')return await fromEquipment('transfers',id);
      if(action==='open-playback')return openPlayback(ctx(),handle,id);
      if(action==='mc-board'&&s.view==='workshop'&&can('stations.read')){
        openBoard(ctx(),stationId=>{
          if(!changed&&!busy&&can('stations.read')&&lookup(d.stations,stationId)?.active)
            go('monitor',stationId,'',{monitor:monitorDefaults()});
        });
        feed.stop();feed.sync();return;
      }
      if(action==='mc-check')return diagnostics(ctx(),id,handle,showForm);
      if(action==='mc-replay')return openPlayback(ctx(),handle,null,Number(id));
      if(action==='mc-window'){
        s.monitor.statisticsWindow=Number(id);
        render();return;
      }
      if(action==='mc-start'){
        busy=true;
        try{
          const result=await startTrial(ctx(),id);
          if(result){
            feed.stop();feed.sync();
            toast(id==='production'?'已安排恢复正常生产。':'已提交模拟场景，请观察机床反馈。');
          }
        }finally{busy=false;}
        return;
      }
      if(action==='program-take'||action==='program-return-file'){
        const issue=lookup(d.observations?.issues,id);
        if(!issue)return toast('交接记录已更新，请刷新后核对。',true);
        busy=true;
        try{
          await takeProgram(p,d.revision,issue,action==='program-return-file');
          if(action==='program-take')await refresh('已提供批准版原件，请现场核对设备和文件。');
        }finally{busy=false;}
        return;
      }
      if(action==='station-stock'||action==='binding'){
        const st=lookup(d.stations,id);
        if(s.view!=='workshop'||s.id!==id||!st?.active||!vacantStation(d,st)||
          !canInArea(ctx(),st.areaId,'resources.read')||!canInArea(ctx(),st.areaId,'assets.edit'))return;
        return action==='station-stock'?go('resources','','machine'):showForm('binding',id);
      }
      if(action==='monitor-incidents'&&s.view==='workshop'){
        return go('monitor',id,'',{monitor:{...monitorDefaults(),tab:'guard',guardReview:true,view:'analysis'},taskId:s.taskId,origin:s.origin});
      }
      if(action==='monitor'&&s.view==='workshop'&&s.id===id&&can('stations.read')){
        return go('monitor',id,'',{monitor:monitorDefaults(),taskId:s.taskId,origin:s.origin,routeBatch:s.routeBatch});
      }
      if(action==='return-workshop')return go('workshop',id,'',{taskId:s.taskId,monitor:null,origin:s.origin,routeBatch:s.routeBatch});
      if(action==='open-resource'){
        if(s.view==='resources')return openRecord('resources',id,{reveal:s.resourceTab==='engineering'?'engineering':'appearance'});
        return await fromEquipment('resources',id);
      }
      if(action==='asset-place'){
        if(loading||studio.active)return;
        const area=extra||document.querySelector('[data-place-area="'+CSS.escape(id)+'"]')?.value;
        if(dialog.contains(el)){
          if(el.hidden||commits.pending)return;
          if(changed||offline)return handle(new ServiceError('revision_conflict',409));
          dialog.close();
        }
        studio.openAsset(id,area,el.dataset.confirmType);
        if(studio.active)panorama.visible(false);
        return;
      }
      if(action==='asset-monitor'||action==='task-program'){
        const program=action==='task-program';
        if(program&&!(s.view==='tasks'&&s.id===id&&can('programs.receive')))return;
        const st=lookup(d.stations,program?lookup(d.tasks,id)?.stationId:id);
        if(!canMonitor(d,st)||program&&st.type==='qc')return toast('当前工位不可用，请更新车间。',true);
        const extra={monitor:monitorDefaults(),origin:origin()};
        if(program){
          extra.taskId=id;
          Object.assign(extra.monitor,{tab:'program',view:'analysis'});
        }
        return go('monitor',st.id,'',extra);
      }
      if(action==='all-transfers')return go('transfers','','all');
      if(action==='open-quality')return openRecord('quality',id);
      if(action==='open-orders'){s.orders={...orderDefaults(),metric:'open'};return go('orders');}
      if(action==='filter-tasks')return go('tasks','',id);
      if(action==='quick')return openSearch();
      if(action==='exercises')return openExercises();
      if(action==='shared-training'&&training){await logout();location.assign('/experience/');return;}
      if(action==='switch-factory'){
        if(training)await logout();
        location.assign(training?'/':'/experience/');return;
      }
      if(action==='exit'){await logout();loseSession();return;}
      if(action==='theme'){
        if(!toggleTheme())toast('当前主题仅在本页生效。');
        render();return;
      }
      if(action==='refresh'){await refresh('数据已刷新');return;}
      if(action==='check-form'){
        if(loading||commits.pending)return;
        const original=editor;
        await refresh();
        if(dialog.open&&!offline&&editor===original&&!lifetime.signal.aborted){
          const reopen=editor?.reopen?.(dialog.querySelector('form'));
          if(reopen){
            showForm(...reopen);
            if(editor?.kind==='task.report'){
              dialog.querySelector('[name=quantity]').dispatchEvent(new Event('input',{bubbles:true}));
              dialog.querySelector('[role=alert]').textContent='已保留数量和备注。请核对最新进度和本次可报数量。';
            }else dialog.querySelector('[role=alert]').textContent='已保留填写内容。请核对编号、存放范围和工位后重新提交。';
            return;
          }
          dialog.querySelector('[role=alert]').textContent='已刷新背景数据。请取消并重新打开表单，核对最新记录。';
          dialog.querySelectorAll('[type=submit]').forEach(submit=>submit.disabled=true);
        }
        return;
      }
      if(action==='view')return el.closest('nav')?openTab(id):go(id);
      if(action==='appearance-edit')return openAppearance(id,extra);
      if(action==='visual-card')return openRecord('resources',id,{resourceTab:'visuals'});
      if(action==='facility-card')return openRecord('resources',id,{resourceTab:'models'});
      if(action==='model-more'){s.modelMore=!s.modelMore;keepFilters();render();return;}
      if(action==='model-reset'){
        Object.assign(s,{q:'',filter:'',modelTarget:'',modelPurpose:'',modelFormat:'',modelState:'',modelRelease:'',id:''});
        keepFilters();render();return;
      }
      if(action==='resource-tab')return openResourceTab(id);
      if(action==='release-none'){
        const boxes=dialog.querySelectorAll('[name=clientIds]');
        for(const box of boxes)box.checked=false;
        boxes[0]?.dispatchEvent(new Event('change'));
        return;
      }
      if(action==='model-select'){
        const selected=new Set(activeSelection(ctx()));
        if(selected.has(id))selected.delete(id);
        else if(selected.size>=24)return toast('每次最多选择 24 份模型。',true);
        else selected.add(id);
        s.selection=[...selected];keepFilters();render();return;
      }
      if(action==='model-clear'){s.selection=[];keepFilters();render();return;}
      if(action==='model-bundle'){
        const ids=id?id.split(','):activeSelection(ctx());
        if(!ids?.length)return;
        el.disabled=true;
        try{await downloadModels(p,ids);toast('已打包 '+ids.length+' 份模型和版本清单。');}
        finally{el.disabled=false;}
        return;
      }
      if(action==='model-card'){
        return openRecord('resources',id,{resourceTab:'engineering',modelFormat:'',modelPurpose:'',modelTarget:'',modelState:'all'});
      }
      if(action==='locate')return go('workshop',id,'',{taskId:extra,origin:['workshop','monitor'].includes(s.view)?null:origin()});
      if(action==='open-task')return await fromEquipment('tasks',id);
      if(action==='open-order')return await fromEquipment('orders',id);
      if(action==='open-product')return openRecord('products',id);
      if(action==='select'||action==='close'){if(s.view==='workshop')s.taskId=s.routeBatch='';s.reveal='';s.id=action==='close'?'':id;render();if(s.id&&drawer.firstChild)drawer.querySelector('.fx-scroll').scrollTop=0;return;}
      if(action==='camera'){
        if(id==='plan'){
          if(scene.failed())return toast('当前三维不可用，请刷新页面重试。',true);
          s.plan=!s.plan;
        }else if(id==='pan')s.pan=!s.pan;
        else {s.plan=scene.failed();s.id=s.taskId=s.routeBatch='';s.camera=id==='top'?'top':'angle';s.reset++;s.pan=false;}
        render();return;
      }
      if(action==='intake-pick')return showForm('asset.new',id,{previous:editor.reopen(dialog.querySelector('form'))});
      if(action==='cancel')return cancelEdit();
      if(action==='discard')return exitForm();
      if(action==='resume-edit')return continueEdit();
      if(action==='preview-file')return openDocument(ctx(),id,extra,handle);
      if(action==='download'){await download(p,id,extra);return;}
      if(['add-item','add-measure'].includes(action)){
        const html=action==='add-measure'?measurement(d,editor.id):orderLine(d);
        dialog.querySelector('[data-lines]').insertAdjacentHTML('beforeend',html);
        dialog.querySelector('[data-lines]').lastElementChild.scrollIntoView({block:'nearest'});return;
      }
      if(action==='remove-line'){el.closest('[data-item],[data-measure]').remove();if(editor.kind==='order.create')checkCustomers(dialog.querySelector('form'));return;}
      showForm(action,id,extra);
    }catch(e){handle(e);}
  });
  main.addEventListener('toggle',event=>{
    if(event.target.matches('.pa-meta')&&main.contains(event.target))s.archive={...s.archive,meta:event.target.open};
  },true);
  app.addEventListener('change',event=>{
    const el=event.target;
    if(dialog.contains(el)){
      if(editor.kind==='terminal'&&el.name==='areaId')dialog.querySelector('[name=stationId]').innerHTML=terminalStations(d,el.value);
      if(editor.kind==='person.save')changeDirectory(el,dialog,d);
      return;
    }
    if(el.matches('[data-list-size]'))return lists.setSize(el.value);
    if(el.matches('[data-list-page]'))return lists.turn(el.value,el);
    if(el.matches('[data-pc-filter],[data-pc-check],[data-pc-page]'))return catalog.change(el);
    if(el.matches('[data-book-page]')){
      if(s.full==='approval')s.reviewId=s.compareFrom='';
      s.sub=el.value;render(true);main.querySelector('[data-book-page]')?.focus({preventScroll:true});return;
    }
    if(el.matches('[data-layer]')){
      if(!display.save(el))toast('偏好仅在本次访问中生效。');
      if(!display.current.route)s.routeBatch='';
      render();bottom.querySelector('[data-layer="'+el.dataset.layer+'"]')?.focus({preventScroll:true});return;
    }
    if(s.view==='monitor'&&el.matches('[data-mg]'))return guardChange(deviceCtx(),el,render);
    if(s.view==='monitor'&&panorama.change(el))return;
    if(el.matches('[data-category]')){s.category=el.value;s.id='';render();return;}
    if(el.matches('[data-catalog]')){s[el.dataset.catalog]=el.value;s.id='';keepFilters();render();return;}
    if(el.matches('[data-arc-basis]'))return showArchive(el.value);
    if(el.matches('[data-arc-filter]')){
      const key=el.dataset.arcFilter;
      s.archive={...s.archive,[key]:el.value,file:'',query:main.querySelector('[data-arc-query]')?.value||''};
      render(true);main.querySelector('[data-arc-filter="'+key+'"]')?.focus({preventScroll:true});return;
    }
    if(el.matches('[data-compare]')){s[el.dataset.compare]=el.value;render();return;}
    if(el.matches('[data-eq-station]')){
      const next=lookup(d.stations,el.value);
      if(!canMonitor(d,next)||next.areaId!==sceneArea)return;
      s.id=next.id;s.taskId=s.routeBatch='';
      s.monitor={...monitorDefaults(),view:s.monitor.view,tab:next.type==='qc'?'events':'trend'};
      render(true);main.querySelector('[data-eq-station]')?.focus({preventScroll:true});return;
    }
    if(el.matches('[data-station-task]')){
      s.taskId=el.value;s.routeBatch='';render();document.querySelector('[data-station-task]')?.focus({preventScroll:true});return;
    }
    const attr=({'cockpit-stage':'stageFilter','cockpit-state':'filter','cockpit-customer':'customer','cockpit-area':'area','order-sort':'orderSort'})[el.id];
    if(attr){s.orders[attr]=el.value;s.orders.offset=0;}
    else if(el.matches('[data-area-filter]')){s.areaFilter=el.value;s.taskStation='';}
    else if(el.matches('[data-station-filter]'))s.taskStation=el.value;
    else if(el.matches('[data-filter]')){
      if(s.view==='resources')return selectCategory(el.value);
      s.filter=el.value;
    }
    else return;
    s.id='';keepFilters();render();
    if(el.closest('.tk-more'))main.querySelector('.tk-toolbar .lp-chips button[aria-pressed=true],.tk-more select')?.focus({preventScroll:true});
  });
  let archiveSearch;
  function search(event){
    if(event.target.matches('[data-arc-query]')){
      clearTimeout(archiveSearch);
      if(event.isComposing)return;
      const field=event.target;
      archiveSearch=setTimeout(()=>{
        if(!field.isConnected||field.value===s.archive?.query)return;
        const cursor=field.selectionStart;
        s.archive={...s.archive,query:field.value,file:''};
        render();
        main.querySelector('.pa-library')?.scrollTo(0,0);
        const input=main.querySelector('[data-arc-query]');
        input?.focus({preventScroll:true});
        input?.setSelectionRange(cursor,cursor);
      },200);
      return;
    }
    if(!event.target.matches('[data-search]')||event.isComposing)return;
    if(s.view==='orders'&&!s.full)s.orders.query=event.target.value;
    else s.q=event.target.value;
    if(!s.full)s.id='';
    if(s.full==='approval')s.reviewId=s.compareFrom='';
    keepFilters();
    const cursor=event.target.selectionStart;
    render();
    const el=main.querySelector('[data-search]');el.focus();el.setSelectionRange(cursor,cursor);
  }
  app.addEventListener('input',search);
  app.addEventListener('input',e=>{
    if(s.view==='monitor'&&e.target.matches('input[data-mg]'))guardInput(deviceCtx(),e.target);
  });
  app.addEventListener('compositionend',search);
  document.addEventListener('keydown',e=>{
    if(studio.active)return;
    if(e.target.matches?.('[data-list-page]')&&e.key==='Enter'){
      e.preventDefault();lists.turn(e.target.value,e.target);return;
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!e.isComposing&&!busy&&!$('dialog[open]')){
      e.preventDefault();
      menus.close();
      openSearch();
      return;
    }
    if(e.key==='Escape'&&!$('dialog[open]')){
      if(menus.escape()||lists.dismissTools())return;
      if(s.full)return closeBook();
      if(s.view==='monitor'&&panorama.escape())return;
      if(s.view==='monitor')return go('workshop',s.id,'',{taskId:s.taskId,monitor:null,origin:s.origin,routeBatch:s.routeBatch});
      if(s.displayOpen){s.displayOpen=false;render();return;}
      if(s.id){s.id=s.taskId=s.routeBatch='';render();}
    }
  });
  render();
  document.addEventListener('visibilitychange',poll);
  window.addEventListener('focus',poll);
  setInterval(poll,15000);
}
