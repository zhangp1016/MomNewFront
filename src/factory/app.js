import '../tokens.css';
import '../style.css';
import '../surfaces.css';
import '../detail-cards.css';
import '../styles/controls.css';
import '../styles/workshop.css';
import '../order-cockpit.css';
import '../assistant/surface.css';
import './factory.css';
import './areas.css';
import './studio.css';
import '../styles/monitor.css';
import '../styles/monitor-analysis.css';
import '../styles/monitor-records.css';
import './monitor.css';
import './workbench.css';
import './devices.css';
import './collection.css';
import {diagnostics,startTrial} from './collection.js';
import {openBoard} from './machine-board.js';
import './resources.css';
import {drawerPreview} from './appearance-preview.js';
import {editAppearance} from './appearance-editor.js';
import {deviceForm,showChannelKey} from './device-actions.js';
import {openPlayback} from './playback.js';
import {sitePath,takeProgram} from './api.js';
import {openDocument} from './preview.js';
import {activeSelection} from './model-catalog.js';
import {downloadModels} from './api.js';
import {batchReadiness} from './preparation.js';
import {panelHeader} from '../surfaces.js';
import {deviceFeed} from './device-feed.js';
import {monitor,monitorDefaults} from './monitor.js';
import {createMonitor} from './monitor-controls.js';
import {createStudio} from './studio.js';
import {modelForm} from './model-library.js';
import {buildPlan,canDesign,roomPlan,unchangedLayout} from './floor-plan.js';
import {installationReceipt,stationInstallation,updateInstallation} from './installation-form.js';
import {catalogDefaults} from './product-catalog.js';
import {createProductBrowser,loadProduct} from './product-source.js';
import {filterManager,manageCategories,setCategoryOptions} from './product-directory.js';
import {pickProduct,checkCustomers} from './product-picker.js';
import './products.css';
import {account,readWorkspace as workspace,request,revision,commit,download,logout,ServiceError,terminal,saveTerminal,chooseArea} from './api.js';
import {isPlant,areaPicker,areaForm,settings,terminalStations} from './areas.js';
import {accountMenu,headerMenus} from './navigation.js';
import {overview as factory} from './overview.js';
import {transfers,transferForm,queryTransfers} from './transfers.js';
import {login,logo} from './entry.js';
import {quickFind,searchBox} from './find.js';
import {bar,btn,confirm,esc,hint,icon,link,lookup} from './ui.js';
import {staff,audit,directoryForm,changeDirectory} from './staff.js';
import {appendRequirement,operation,libraryForm,matchSetup,products,resources} from './library.js';
import {measurement,orders,orderDefaults,orderLine,productionForm,quality,tasks,batchList} from './orders.js';
import {optionsFor} from './shop-view.js';
import {workshop,sceneController} from './workshop.js';
import {launcher,mountAssistant} from '../assistant/surface.js';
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
const displayTheme=value=>{
  document.documentElement.dataset.theme=value;
  $('meta[name=theme-color]').content=getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim();
};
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
  document.title='MiniMOM · 制造工作台';
  try{displayTheme(localStorage.getItem('minimom-theme')||'light');}catch{displayTheme('light');}
  const app=$('#app');
  app.innerHTML='<div class="fx-loading">正在读取账号与车间权限…</div>';
  let p,d;
  try{
    p=await account();
    d=await readWorkspace(p);
  }catch(e){
    if(e.status===401)return login(app);
    app.innerHTML=`<section class="fx-start"><h2>无法读取车间</h2>${hint(e.message)}${bar(btn('reload','重新加载'),btn('exit','退出账号'))}</section>`;
    app.onclick=async e=>{if(e.target.closest('[data-do=exit]'))await logout();location.reload();};
    return;
  }
  const can=right=>p.grants.includes(right);
  const availableTabs=()=>nav.filter(([, , ,right])=>can(right)).map(tab=>tab[0]==='workshop'&&isPlant(d)?['factory','全厂总览','building']:tab);
  let tabs=availableTabs();
  const initial=()=>({view:tabs[0]?.[0]||'workshop',id:'',filter:'',q:'',areaFilter:'',orders:orderDefaults(),catalog:catalogDefaults(),pan:false,plan:false,camera:'angle',reset:0,
    monitor:null,taskId:'',returnTo:null,origin:null,full:'',sub:'',resourceTab:'stock',routeBatch:'',workFilter:''});
  const s=initial();
  const preferred=terminal(),pinned=lookup(d.stations,preferred.stationId);
  if(s.view==='workshop'&&pinned?.active&&pinned.areaId===preferred.areaId)s.id=pinned.id;
  let display=optionsFor(p,d.factory.areaId);
  const ctx=()=>({d,p,s,can,prefs:display.current});
  const panorama=createMonitor(s,render);
  const visualPreview=drawerPreview();
  let busy=false,loading=false,polling=false,toastTimer,editor,requestId,editorRevision,changed=false,offline=false;
  const scene=sceneController(id=>{s.id=id||'';s.taskId=s.routeBatch='';s.origin=null;s.displayOpen=false;render();},()=>{s.plan=true;render();toast('当前环境无法显示三维，已切换到平面图。');});
  const assistantContext=()=>{
    const order=s.view==='quality'?d.orders.find(o=>o.items?.some(line=>lookup(line.batches,s.id))):s.view==='orders'&&lookup(d.orders,s.id);
    return promptsFor(apiContext({person:p,view:s.view,source:'api',busy:loading||busy,stale:offline||changed,
      hasTransfers:d.factory.multi||d.transfers?.length>0,
      active:order?{kind:'order',item:{id:order.id,order:{id:order.id,number:order.orderNo,name:order.productName}}}:null,
      page:{snapshotId:d.revision,items:s.view==='workshop'?[lookup(d.stations,s.id)||d.stations[0]]:[],total:0}}),ctx());
  };
  const assistant=mountAssistant({context:assistantContext,resetSession:()=>location.reload(),
    answer:async(q,anchor,signal,model)=>{
      let fallback='';
      const reply=await askApi({person:p,api,view:s.view,options:s.orders,orderId:assistantContext().orderId,queryTransfers,
        business:(fresh,q,signal,orderId)=>factoryQuery(fresh,q,signal,{d,orderId,model,
          feedback:why=>{fallback=why;},productId:s.view==='products'?s.id:null})},q,anchor,signal);
      if(fallback&&!reply.reset)reply.sources=[fallback+' · 本地规则查证',...reply.sources||[]];
      return reply;
    },
    act:({kind,id,values,revision})=>{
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
      if(kind==='exceptions')s.orders={...orderDefaults(),metric:'exception'};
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
  const menus=headerMenus(top);
  const frame=$('.fx-workarea'),overview=$('.workshop-info'),bottom=$('.bottom');
  const studio=createStudio({ctx,scene,toast,onStart:()=>{feed.expire();feed.sync();},onExit:()=>{
    render();
    top.querySelector('[data-do=account]')?.focus();
    if(changed||offline)refresh();
  },onCancel:()=>{if(changed||offline)refresh();},onArea:async area=>{
    // In factory scope all authorized plans are already loaded. In a workshop
    // the selector lists grants, not preloaded layouts.
    if(isPlant(d)){buildPlan(d,area);return;}
    try{await changeScope(area,data=>buildPlan(data,area));}
    catch(e){
      if(e.status===401||e.code==='scope_changed')handle(e);
      throw e;
    }
  },onMaintain:async(kind,id)=>{
    if(busy||loading)return;
    try{
      if(kind==='station.assign'&&!can('people.manage')&&d.factory.factoryWide){
        await changeScope(null);
        studio.reload();
      }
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
      if(!canDesign({d:next,can:r=>fresh.grants.includes(r)})||next.factory.areaId!==d.factory.areaId||
         !roomPlan(next,command.areaId))return loseSession();
      p=fresh;d=next;changed=offline=false;
      assistant.clear();notice();
      return saved;
    }catch(e){handle(e);throw e;}
    finally{busy=false;}
  }});
  const feed=deviceFeed({context:()=>studio.active?{...ctx(),s:{view:'studio'}}:ctx(),
    blocked:()=>loading||busy||dialog.open||changed,
    render:()=>studio.active?studio.paintSignals():render(),paint:()=>panorama.paint(ctx()),handle,changed:()=>poll()});
  const openSearch=quickFind($('.fx-quick'),ctx,go);
  function toast(message,error=false){
    clearTimeout(toastTimer);
    const el=$('.fx-toast');el.hidden=false;el.dataset.error=error;el.textContent=message;
    toastTimer=setTimeout(()=>{el.hidden=true;},error?5800:2800);
  }
  function notice(){
    const el=$('.fx-info');
    el.hidden=!(offline||changed);
    el.innerHTML=esc(offline?'连接中断，显示上次读取的数据。':'车间数据已更新。')+link('refresh','刷新核对');
  }
  function header(){
    const light=document.documentElement.dataset.theme==='light';
    const active=({quality:'orders',transfers:'tasks',monitor:'workshop'})[s.view]||s.view;
    top.innerHTML=`<div class="fx-brand-block"><button class="fx-home" data-do="view" data-id="${tabs[0]?.[0]}">${logo}</button>${areaPicker(d)}</div>
      <nav aria-label="主导航">${tabs.map(([id,name,symbol])=>`<button data-do="view" data-id="${id}" aria-pressed="${active===id}">${icon(symbol)}${name}</button>`).join('')}</nav>
      <div class="fx-end"><button data-do="quick" title="搜索编号或名称" aria-label="搜索编号或名称" aria-keyshortcuts="Control+k Meta+k">
        ${icon('search')}<span>搜索编号或名称</span><kbd>Ctrl K</kbd></button>${launcher()}
        ${iconButton('theme',light?'moon':'sun','切换深浅主题')}
        ${accountMenu(ctx())}
      </div>`;
  }
  function toggleOverview(open){
    const toggle=overview.querySelector('[data-do=toggle-overview]');
    if(!toggle)return;
    toggle.setAttribute('aria-expanded',String(open));
    overview.querySelector('#overview-body').hidden=!open;
  }
  function render(reset=false){
    feed.expire();
    tabs=availableTabs();
    if(['factory','workshop'].includes(s.view)&&s.view!==tabs[0]?.[0]){s.view=tabs[0][0];s.id='';}
    const restoreMonitor=!reset?panorama.preserve():null;
    const previous=main.scrollTop,left=main.querySelector('.cockpit-scroll')?.scrollLeft||0;
    const scroll=drawer.querySelector('.fx-scroll')?.scrollTop||0;
    const ledger=s.view==='resources'&&s.resourceTab==='stock';
    const expanded=!reset&&drawer.dataset.key===s.view+'-'+s.id&&(s.view==='workshop'||ledger)?
      new Map([...drawer.querySelectorAll('details[data-section]')].map(el=>[el.dataset.section,el.open])):null;
    const isWorld=s.view==='workshop';
    document.body.dataset.page=isWorld?'workshop':s.view==='monitor'?'monitor':'factory';
    header();
    catalog.sync();
    const view=views[s.view](ctx());
    main.id=s.view==='orders'&&!s.full?'orders':'fx-page';
    main.innerHTML=view.body+(isWorld&&s.plan?view.plan:'');
    main.hidden=!main.innerHTML;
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
        `<div class="panel-body fx-scroll">${info.body}</div><footer class="panel-foot">${info.actions}</footer>`;
      drawer.querySelector('.panel-close').dataset.do='close';
    }else drawer.innerHTML=info?`<header>${icon(info.symbol)}<h2>${esc(info.title)}</h2><small>${esc(info.ref)}</small>${back}${close('close')}</header>
      <div class="fx-scroll">${info.body}</div>${info.actions?'<footer>'+info.actions+'</footer>':''}`:'';
    if(expanded)for(const el of drawer.querySelectorAll('details[data-section]'))if(expanded.has(el.dataset.section))el.open=expanded.get(el.dataset.section);
    if(info)drawer.querySelector('.fx-scroll').scrollTop=reset||isWorld&&!expanded?0:scroll;
    if(ledger&&info&&s.reveal){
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
      if(keepList)overview.querySelector('details').open=true;
    }
    bottom.hidden=!view.toolbar;
    bottom.innerHTML=view.toolbar||'';
    main.scrollTop=reset?0:previous;
    catalog.restore();
    const scroller=main.querySelector('.cockpit-scroll');
    if(scroller){
      scroller.scrollLeft=reset?0:left;
      scroller.querySelector('.cockpit-card[data-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      scroller.onscroll=()=>updateSteps(main,scroller);updateSteps(main,scroller);
    }
    scene.sync(ctx());
    panorama.sync(main,ctx(),view.info);
    feed.sync();
    restoreMonitor?.();
    notice();
  }
  function go(view,id='',filter='',extra={}){
    if(view==='stations'&&can('stations.read')){
      if(!loading&&!studio.active){
        studio.open(id);
        if(studio.active)panorama.visible(false);
      }
      return;
    }
    if(view==='workshop'&&isPlant(d)){
      const st=lookup(d.stations,id);
      if(st)return switchArea(st.areaId,'workshop',st.id,extra);
      view='factory';
    }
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
    if(view==='products'&&!extra.catalog)s.catalog={...catalogDefaults(),state:filter||'all'};
    Object.assign(s,{view,id,q:'',areaFilter:'',taskStation:'',taskId:'',returnTo:null,origin:null,displayOpen:false,resourceTab:'stock',full:'',sub:'',routeBatch:'',workFilter:'',bookBack:null,
      category:'',reviewId:'',compareTo:'',compareFrom:'',availability:'',selection:[],reveal:'',filter:id&&['tasks','transfers','quality'].includes(view)?'all':filter,...extra});
    render(true);
  }
  function viewRecords(view,collection,state){
    if(view==='quality')return batchList(d);
    if(view==='resources'&&state.resourceTab==='engineering')return d.resources.flatMap(r=>r.models);
    if(view==='resources'&&state.resourceTab==='models')return d.sceneModels;
    return d[collection];
  }
  // Keep navigation state only. Rebuild every destination from the current authorized projection.
  function origin(){
    const label=({orders:'订单',products:'产品',tasks:'任务',resources:'资源',transfers:'交接',quality:'质量',workshop:'车间'})[s.view];
    if(!label)return null;
    const state={...s,orders:{...s.orders},origin:s.origin?{...s.origin,state:{...s.origin.state,origin:null}}:null};
    return {label,area:d.factory.areaId,state,top:main.scrollTop,left:main.querySelector('.cockpit-scroll')?.scrollLeft,
      scroll:drawer.querySelector('.fx-scroll')?.scrollTop};
  }
  async function backToBusiness(){
    const back=s.origin;
    if(!back)return;
    if(back.area!==d.factory.areaId)await changeScope(back.area);
    const {view,id}=back.state;
    const target=({workshop:'stations',quality:'orders'})[view]||view;
    if(!d[target]||id&&!(view==='products'&&d.productCatalog?.compact)&&!lookup(viewRecords(view,target,back.state),id)){
      go(tabs[0][0]);toast('来源记录已变更或不在当前授权范围。',true);return;
    }
    go(view,id,'',back.state);
    main.scrollTop=back.top;
    main.querySelector('.cockpit-scroll')?.scrollTo(back.left||0,0);
    drawer.querySelector('.fx-scroll')?.scrollTo(0,back.scroll||0);
  }
  function openRecord(target,id,extra={}){
    return go(target,id,'',{origin:origin(),...extra});
  }
  function openBook(full,sub='',id=s.id){
    const bookBack={full:s.full,sub:s.sub,q:s.q,filter:s.filter,id:s.id,bookBack:s.bookBack,top:main.scrollTop,left:main.querySelector('.cockpit-scroll')?.scrollLeft,reviewId:s.reviewId,compareTo:s.compareTo,compareFrom:s.compareFrom};
    Object.assign(s,{full,sub,id,bookBack,q:'',filter:'',reviewId:'',compareTo:'',compareFrom:''});
    render(true);
  }
  function closeBook(){
    const before=s.bookBack||{full:'',sub:'',bookBack:null};
    Object.assign(s,before);
    render(true);main.scrollTop=before.top||0;
    main.querySelector('.cockpit-scroll')?.scrollTo(before.left||0,0);
  }
  async function fromEquipment(target,id,plant=false){
    if(!['workshop','monitor'].includes(s.view)||!s.id)return openRecord(target,id);
    const returnTo={target,id,view:s.view,station:s.id,taskId:target==='tasks'?id:s.taskId,area:d.factory.areaId,monitor:s.monitor,
      camera:s.camera,plan:s.plan,origin:s.origin,routeBatch:s.routeBatch};
    if(plant){
      if(!d.factory.factoryWide||!can('orders.detail'))return;
      await changeScope(null);
      if(!lookup(d.orders,id)){
        go(tabs[0][0]);toast('已切至全厂，当前订单不可查看。',true);return;
      }
    }
    go(target,id,'',{returnTo,reveal:target==='resources'?'assets':''});
  }
  async function backToEquipment(){
    const back=s.returnTo;
    if(!back)return;
    if(back.area!==d.factory.areaId)await changeScope(back.area);
    if(!lookup(d.stations,back.station)?.active)return go(tabs[0][0]);
    go(back.view,back.station,'',{taskId:back.taskId,monitor:back.monitor,camera:back.camera,plan:back.plan||scene.failed(),
      origin:back.origin,routeBatch:back.routeBatch});
  }
  const scopeChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('minimom-scope'):null;
  scopeChannel?.addEventListener('message',()=>{if(!busy&&!loading)poll();});
  async function changeScope(next,validate){
    if(busy||loading)throw Error('正在同步，请稍后重试。');
    busy=true;
    const previous=d.factory.areaId;
    const sameUser=actor=>actor.id===p.id&&actor.workshop.id===p.workshop.id;
    let switched=false;
    try{
      await chooseArea(p,next);
      switched=true;
      const fresh=await account();
      if(!sameUser(fresh))throw new ServiceError('scope_changed');
      const data=await readWorkspace(fresh);
      if(data.factory.areaId!==next)throw new ServiceError('scope_changed');
      validate?.(data);
      scopeChannel?.postMessage('changed');
      assistant.clear();
      p=fresh;d=data;changed=offline=false;tabs=availableTabs();
      display=optionsFor(p,d.factory.areaId);
      Object.assign(s,initial());
    }catch(e){
      if(e.code!=='scope_changed'&&e.status!==401&&(switched||e.code==='offline'||e.code==='timeout')){
        // A failed GET may follow a successful POST. Restore the previous
        // scope before allowing a retry against the original draft.
        try{
          let actor=await account();
          if(!sameUser(actor))throw new ServiceError('scope_changed');
          if(switched||actor.scopeRevision!==p.scopeRevision){
            // Do not overwrite a third scope selected concurrently in a different tab.
            let restored=await readWorkspace(actor);
            if(restored.factory.areaId===next){
              await chooseArea(actor,previous);
              actor=await account();
              restored=await readWorkspace(actor);
            }
            if(!sameUser(actor)||restored.factory.areaId!==previous)throw new ServiceError('scope_changed');
            p=actor;changed=restored.revision!==d.revision;
            scopeChannel?.postMessage('changed');
          }
        }catch(problem){
          if(!studio.active||problem.status===401||problem.code==='scope_changed')loseSession();
          else offline=changed=true;
        }
      }
      throw e;
    }finally{busy=false;}
  }
  async function switchArea(areaId,view='',id='',extra={}){
    if(busy||loading)return;
    try{
      const next=areaId||null;
      if(next!==d.factory.areaId)await changeScope(next);
      go(view||tabs[0][0],id,'',extra);
    }catch(e){handle(e);}
  }
  function loseSession(){
    feed.stop();
    document.querySelectorAll('dialog.pc-picker,dialog.fx-key,dialog.fx-playback,dialog.rs-editor,dialog.mc-diagnostics,dialog.mc-board').forEach(el=>el.close());
    panorama.clear();studio.closeSession();assistant.clear();dialog.close();app.replaceChildren();$('#world').replaceChildren();location.replace('/');
  }
  function handle(error){
    if(error.status===401){loseSession();return;}
    if(error.code==='scope_changed'){
      // A changed file list also changes the scope revision. Keep the open form until
      // the user can compare it, but never carry it into a different signed-in account.
      account().then(async next=>{
        if(p.id!==next.id||p.workshop.id!==next.workshop.id){loseSession();return;}
        if(studio.active)return loseSession();
        if(dialog.open&&(await readWorkspace(next)).factory.areaId!==d.factory.areaId)return loseSession();
        if(dialog.open)handle(new ServiceError('revision_conflict',409));
        else location.reload();
      }).catch(problem=>{
        if(problem.status===401)return loseSession();
        offline=changed=true;
        notice();
        if(dialog.open)dialog.querySelector('[role=alert]').textContent='无法核对账号范围，连接恢复后请刷新。';
      });
      return;
    }
    if(error.code==='revision_conflict')changed=true;
    if(['timeout','offline'].includes(error.code))offline=true;
    notice();
    if(dialog.open){
      dialog.querySelector('[role=alert]').textContent=error.message;
      if(changed)dialog.querySelector('[data-refresh-form]').hidden=false;
    }else toast(error.message,true);
  }
  async function refresh(success=''){
    if(loading)return;
    loading=true;
    try{
      const person=await account();
      if(person.id!==p.id||person.workshop.id!==p.workshop.id){loseSession();return;}
      const state=await readWorkspace(person);
      if(state.factory.areaId!==d.factory.areaId)return loseSession();
      // A drag can start during a background read. Keep the original revision
      // and input data together until the draft has been saved or discarded.
      if(studio.dirty){changed=true;notice();return;}
      p=person;d=state;changed=offline=false;
      assistant.clear();
      if(studio.active)studio.reload();
      else render();
      if(success)toast(success);
    }catch(e){offline=true;handle(e);}
    finally{loading=false;}
  }
  async function poll(){
    if(busy||polling||loading||document.hidden)return;
    polling=true;
    const before=d.revision,actor=p;
    try{
      const next=await revision(p);
      if(actor!==p||before!==d.revision||busy||loading)return;
      offline=false;
      if(next.revision!==d.revision){
        if(studio.dirty||dialog.open||$('dialog[open]')||main.contains(document.activeElement)){changed=true;notice();}
        else await refresh();
      }else notice();
    }catch(e){if(!busy&&actor===p&&before===d.revision)handle(e);}
    finally{polling=false;}
  }
  function showForm(action,id,extra){
    if(action==='pc-manage'){
      editor=manageCategories(ctx());
    }else if(action==='binding'){
      editor=stationInstallation(d,id);
    }else if(action==='station.template'){
      editor=confirm('使用六工位布局',action,'','创建 6 个工位','创建三台立式加工中心、两台数控车床和一个检验工位的位置。稍后可修改编号和坐标。');
    }else{
      editor=deviceForm(ctx(),action,id,extra)||modelForm(ctx(),action,id)||areaForm(ctx(),action,id,extra)||transferForm(ctx(),action,id,extra)||directoryForm(ctx(),action,id,extra)||libraryForm(ctx(),action,id,extra)||productionForm(ctx(),action,id,extra);
    }
    if(!editor)return;
    requestId=crypto.randomUUID();editorRevision=d.revision;
    dialog.innerHTML=`<form>
      <header>${icon('edit')}<h2 id="fx-form-title">${esc(editor.title)}</h2>${close('cancel')}</header>
      <div class="fx-fields">${editor.html}</div>
      <p role="alert"></p>
      <footer>${btn('cancel','取消')}<span data-refresh-form hidden>${btn('check-form','刷新并核对')}</span>
      <button type="submit" class="ui-primary">${esc(editor.save)}</button>
      ${editor.kind==='order.create'?'<button class="ui-secondary" data-save-draft formnovalidate>暂存草稿</button>':''}</footer></form>`;
    const form=dialog.querySelector('form');
    if(editor.kind==='order.create')checkCustomers(form);
    if(editor.kind==='setup.archive')matchSetup(d,form);
    syncResourceChoices(form);
    if(editor.install)updateInstallation(d,form,editor.install);
    editor.baseline=formState();
    dialog.showModal();
  }
  function syncResourceChoices(form){
    const controls=form.elements;
    function toggle(name,visible){
      const option=controls.namedItem(name);
      if(!option)return;
      const group=option.closest('fieldset');
      group.disabled=group.hidden=!visible;
    }
    if(editor?.kind==='resource.save')toggle('consumable',controls.namedItem('type').value==='toolAssembly');
    if(editor?.kind==='scene.model')toggle('file',controls.namedItem('origin').value==='upload');
    if(editor?.kind==='model.upload')toggle('preferred',controls.namedItem('purpose').value!=='display');
  }
  function formState(){
    return JSON.stringify([...new FormData(dialog.querySelector('form'))].map(([key,value])=>
      [key,value instanceof File?[value.name,value.size,value.lastModified&&value.name?value.lastModified:0]:value]));
  }
  function cancelEdit(){
    if(busy||!editor)return;
    if(dialog.querySelector('.fx-unsaved'))return continueEdit();
    if(formState()===editor.baseline)return dialog.close();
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
    if(dialog.open&&editor&&editor.baseline!==formState()){event.preventDefault();event.returnValue=true;}
  });
  dialog.addEventListener('close',()=>{dialog.replaceChildren();editor=null;});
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
    if(editor?.kind==='scene.model'&&el.name==='type'){
      const base=d.sceneModels.find(m=>m.builtin&&m.type===el.value);
      for(const name of ['width','depth']){
        const control=el.form.elements.namedItem(name);
        if(base&&control.value===control.defaultValue)control.value=control.defaultValue=base[name];
      }
    }
    const caption=dialog.querySelector('[data-shipment]');
    const preparation=dialog.querySelector('[data-readiness]');
    if(preparation&&['versionId','quantity'].includes(el.name)){
      const controls=el.form.elements;
      preparation.innerHTML=batchReadiness(d,controls.versionId.value,Number(controls.quantity.value));
    }
    if(el.name!=='quantity'||!caption)return;
    const balance=Number(el.max)-el.valueAsNumber;
    const warning=balance<0?'可交 '+el.max+' 件，还差 '+(-balance)+' 件。':'';
    el.setCustomValidity(warning);
    caption.textContent=warning||(!el.validity.valid?'请输入本次交付的整数件数。':'本次交付后还可交 '+balance+' 件。');
    caption.classList.toggle('fx-shortage',Boolean(warning));
  });
  dialog.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||loading||dialog.querySelector('.fx-unsaved'))return;
    const form=event.target;
    if(editor.kind==='directory')return showForm('category.save','','');
    const submit=form.querySelector('[type=submit]');
    busy=true;submit.disabled=true;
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
      const receipt=editor.install&&installationReceipt(d,cmd);
      const saved=await commit(p,editorRevision,requestId,cmd);
      dialog.close();
      if(saved.observationKey)showChannelKey(saved);
      else if(cmd.kind==='device.open'&&saved.replay)throw Error('通道已创建，无法重复显示密钥。请撤销后重新配置。');
      if(cmd.kind==='model.upload'&&s.resourceTab==='engineering'){
        Object.assign(s,{id:saved.id,q:'',filter:'',modelTarget:'',modelPurpose:'',modelFormat:'',modelState:''});
      }
      if(s.view==='resources'&&s.resourceTab==='stock'&&(!studio.active||s.id===cmd.resourceId)){
        if(cmd.kind==='model.upload')s.reveal='engineering';
        if(cmd.kind==='asset.save'){s.reveal='assets';s.revealAsset=saved.id;}
        if(['model.upload','asset.save','resource.save'].includes(cmd.kind)){
          Object.assign(s,{filter:'',q:'',areaFilter:'',availability:''});
        }
        if(cmd.kind==='resource.save')s.reveal='';
      }
      if(cmd.kind==='category.delete'&&s.catalog.category===cmd.id)s.catalog.category='';
      if(cmd.kind==='category.save')Object.assign(s.catalog,{category:saved.id,page:1,directory:'category',directoryQuery:'',collapsed:false});
      if(cmd.kind==='product.classify'){
        s.id='';
        Object.assign(s.catalog,{category:cmd.categoryId||'unclassified',page:1,selected:[]});
      }
      if(cmd.kind==='product.save'&&!s.full&&s.catalog.category&&s.catalog.category!==(cmd.categoryId||'unclassified'))s.catalog.category=cmd.categoryId||'unclassified';
      if(!studio.active&&!(cmd.kind==='product.save'&&s.full==='receipts')&&['person.save','product.save','resource.save','order.create','station.save','area.save','scene.model','facility.upload'].includes(cmd.kind)){
        s.id=saved.id;s.q=s.filter='';
        if(['scene.model','facility.upload'].includes(cmd.kind))s.filter='fixtures';
        if(cmd.kind==='order.create')Object.assign(s,{view:'orders',full:'',bookBack:null,sub:'',orders:orderDefaults(),returnTo:null,origin:null});
      }
      if(s.view==='tasks'&&s.id)s.filter='all';
      if(s.view==='transfers'&&s.id)s.filter='all';
      if(cmd.kind==='area.status'&&cmd.action==='delete')s.id='';
      await refresh(saved.replay?'此操作已保存，未重复记账。':partial?'已暂存到「订单 → 草稿」':(receipt||'已保存')+' · 修订 '+saved.revision);
    }catch(e){handle(e);}
    finally{submit.disabled=false;busy=false;}
  });
  function cockpit(action,id){
    const opts=s.orders;
    if(action==='order'){s.id=id;render();drawer.querySelector('.fx-scroll').scrollTop=0;return;}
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
      if(s.view==='monitor'&&el.closest('#monitor')&&(action?.startsWith('eq-')||!action&&el.dataset.action?.startsWith('monitor-'))){
        menus.close();return panorama.click(el);
      }
      if(!action)return cockpit(el.dataset.action,id);
      if(action==='work-area'||action==='account')return menus.toggle(el);
      menus.close();
      if(action.startsWith('pc-'))return catalog.click(action,id);
      if(action==='pick-product')return pickProduct(ctx(),el,handle);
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
        Object.assign(s,{id,taskId:extra,routeBatch:task.batchId,workFilter:''});render();return;
      }
      if(action==='scope')return switchArea(id,extra);
      if(action==='plant-settings'||action==='plant-staff')return switchArea(null,action==='plant-settings'?'settings':'staff');
      if(action==='back-to-equipment')return await backToEquipment();
      if(action==='business-back')return await backToBusiness();
      if(action==='open-book')return openBook(id,extra);
      if(action==='product-book')return openBook('product',extra,id);
      if(action==='product-style'){s.cards=!s.cards;render();return;}
      if(action==='review-version'){s.reviewId=id;s.compareFrom='';render();return;}
      if(action==='book-close')return closeBook();
      if(action==='book-tab'){
        s.sub=id;render(true);
        const tab=main.querySelector('.fx-book-tabs [aria-pressed=true]');
        tab?.focus({preventScroll:true});tab?.scrollIntoView({block:'nearest',inline:'nearest'});return;
      }
      if(action==='plant-order')return await fromEquipment('orders',id,true);
      if(action==='open-transfer')return await fromEquipment('transfers',id);
      if(action==='open-playback')return openPlayback(ctx(),handle,id);
      if(action==='mc-board'&&s.view==='workshop'&&can('stations.read')){
        openBoard(ctx(),stationId=>{
          if(!changed&&!busy&&can('stations.read')&&lookup(d.stations,stationId)?.active)
            go('monitor',stationId,'',{monitor:monitorDefaults()});
        });
        feed.stop();feed.sync();return;
      }
      if(action==='mc-check')return diagnostics(ctx(),id,handle);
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
      if(action==='monitor-incidents'&&s.view==='workshop'){
        return go('monitor',id,'',{monitor:{...monitorDefaults(),tab:'guard'},taskId:s.taskId,origin:s.origin});
      }
      if(action==='monitor'&&s.view==='workshop'&&s.id===id&&can('stations.read')){
        return go('monitor',id,'',{monitor:monitorDefaults(),taskId:s.taskId,origin:s.origin,routeBatch:s.routeBatch});
      }
      if(action==='return-workshop')return go('workshop',id,'',{taskId:s.taskId,monitor:null,origin:s.origin,routeBatch:s.routeBatch});
      if(action==='open-resource'){
        if(s.view==='resources')return openRecord('resources',id,{reveal:s.resourceTab==='engineering'?'engineering':'appearance'});
        return await fromEquipment('resources',id);
      }
      if(action==='asset-monitor'||action==='task-program'){
        const program=action==='task-program';
        if(program&&!(s.view==='tasks'&&s.id===id&&can('programs.receive')))return;
        const st=lookup(d.stations,program?lookup(d.tasks,id)?.stationId:id);
        if(!st?.active||program&&st.type==='qc')return toast('当前工位不可用，请更新车间。',true);
        const extra={monitor:monitorDefaults(),origin:origin()};
        if(program){
          extra.taskId=id;
          Object.assign(extra.monitor,{tab:'program',view:'analysis'});
        }
        // A single-workshop account retains a null scope until a second area exists.
        if(isPlant(d))return switchArea(st.areaId,'monitor',st.id,extra);
        return go('monitor',st.id,'',extra);
      }
      if(action==='task-layout'){s.taskCards=!main.querySelector('.fx-field-board');render(true);return;}
      if(action==='all-transfers')return go('transfers','','all');
      if(action==='open-quality')return openRecord('quality',id);
      if(action==='open-orders'){s.orders={...orderDefaults(),metric:'open'};return go('orders');}
      if(action==='filter-tasks')return go('tasks','',id);
      if(action==='quick')return openSearch();
      if(action==='exit'){await logout();loseSession();return;}
      if(action==='theme'){
        const theme=document.documentElement.dataset.theme==='light'?'dark':'light';displayTheme(theme);
        try{localStorage.setItem('minimom-theme',theme);}catch{/* Display preference is optional. */}
        render();return;
      }
      if(action==='refresh'){await refresh('数据已刷新');return;}
      if(action==='check-form'){
        await refresh();
        if(dialog.open&&!offline){
          dialog.querySelector('[role=alert]').textContent='已刷新背景数据。请取消并重新打开表单，核对最新记录。';
          dialog.querySelectorAll('[type=submit]').forEach(submit=>submit.disabled=true);
        }
        return;
      }
      if(action==='view')return go(id);
      if(action==='appearance-edit'){
        if(loading)return;
        editAppearance(ctx(),id,extra,async(command,revision,nonce)=>{
          busy=true;
          try{
            await commit(p,revision,nonce,command);
            Object.assign(s,{filter:'',areaFilter:'',q:'',availability:'',reveal:command.assetId?'assets':'appearance'});
            await refresh('外观已保存 · '+(command.assetId?'单机设置已更新':command.stationIds.length?'已同步 '+command.stationIds.length+' 个工位':'已安装设备保留原外观'));
          }catch(e){
            if(e.status===401)loseSession();
            if(['scope_changed','revision_conflict'].includes(e.code))changed=true;
            throw e;
          }finally{busy=false;}
        },()=>{if(changed||offline)refresh();});
        return;
      }
      if(action==='resource-tab'){
        Object.assign(s,{resourceTab:id,id:'',q:'',filter:'',areaFilter:'',modelTarget:'',modelPurpose:'',modelFormat:'',modelState:'',availability:'',selection:[]});
        render(true);return;
      }
      if(action==='model-select'){
        const selected=new Set(activeSelection(ctx()));
        if(selected.has(id))selected.delete(id);
        else if(selected.size>=24)return toast('每次最多选择 24 份模型。',true);
        else selected.add(id);
        s.selection=[...selected];render();return;
      }
      if(action==='model-clear'){s.selection=[];render();return;}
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
      if(action==='cancel')return cancelEdit();
      if(action==='discard')return dialog.close();
      if(action==='resume-edit')return continueEdit();
      if(action==='preview-file')return openDocument(ctx(),id,extra,handle);
      if(action==='download'){await download(p,id,extra);return;}
      if(action==='add-req'){appendRequirement(d,el);return;}
      if(['add-op','add-item','add-measure'].includes(action)){
        const html=action==='add-op'?operation(d,null,editor.product):action==='add-measure'?measurement(d,editor.id):orderLine(d);
        dialog.querySelector('[data-lines]').insertAdjacentHTML('beforeend',html);
        dialog.querySelector('[data-lines]').lastElementChild.scrollIntoView({block:'nearest'});return;
      }
      if(action==='remove-line'){el.closest('[data-item],[data-req],[data-op],[data-measure]').remove();if(editor.kind==='order.create')checkCustomers(dialog.querySelector('form'));return;}
      showForm(action,id,extra);
    }catch(e){handle(e);}
  });
  app.addEventListener('change',event=>{
    const el=event.target;
    if(dialog.contains(el)){
      if(editor.kind==='terminal'&&el.name==='areaId')dialog.querySelector('[name=stationId]').innerHTML=terminalStations(d,el.value);
      if(editor.kind==='person.save')changeDirectory(el,dialog,d);
      if(editor.kind==='asset.save'&&['stationId','areaId'].includes(el.name)){
        const area=dialog.querySelector('[name=areaId]'),station=dialog.querySelector('[name=stationId]');
        const st=lookup(d.stations,station.value);
        if(area&&st&&el===station)area.value=st.areaId;
        if(area&&st&&el===area&&st.areaId!==area.value)station.value='';
      }
      if(editor.install)updateInstallation(d,el.form,editor.install);
      return;
    }
    if(el.matches('[data-pc-filter],[data-pc-check],[data-pc-page]'))return catalog.change(el);
    if(el.matches('[data-book-page]')){
      s.sub=el.value;render(true);main.querySelector('[data-book-page]')?.focus({preventScroll:true});return;
    }
    if(el.matches('[data-layer]')){
      if(!display.save(el))toast('偏好仅在本次访问中生效。');
      if(!display.current.route)s.routeBatch='';
      render();bottom.querySelector('[data-layer="'+el.dataset.layer+'"]')?.focus({preventScroll:true});return;
    }
    if(s.view==='monitor'&&panorama.change(el))return;
    if(el.matches('[data-category]')){s.category=el.value;s.id='';render();return;}
    if(el.matches('[data-catalog]')){s[el.dataset.catalog]=el.value;s.id='';render();return;}
    if(el.matches('[data-compare]')){s[el.dataset.compare]=el.value;render();return;}
    if(el.matches('[data-eq-station]')){
      s.id=el.value;s.taskId=s.routeBatch='';
      s.monitor={...monitorDefaults(),view:s.monitor.view,tab:lookup(d.stations,s.id)?.type==='qc'?'events':'trend'};
      render(true);main.querySelector('[data-eq-station]')?.focus({preventScroll:true});return;
    }
    if(el.matches('[data-station-task]')){
      s.taskId=el.value;s.routeBatch='';render();document.querySelector('[data-station-task]')?.focus({preventScroll:true});return;
    }
    const attr=({'cockpit-stage':'stageFilter','cockpit-state':'filter','cockpit-customer':'customer','order-sort':'orderSort'})[el.id];
    if(attr)s.orders[attr]=el.value;
    else if(el.matches('[data-area-filter]')){s.areaFilter=el.value;s.taskStation='';}
    else if(el.matches('[data-station-filter]'))s.taskStation=el.value;
    else if(el.matches('[data-filter]')){
      if(s.view==='resources'&&el.value==='facilities')return go('resources','','fixtures',{resourceTab:'models'});
      s.filter=el.value;
    }
    else return;
    s.id='';render();
  });
  function search(event){
    if(!event.target.matches('[data-search]')||event.isComposing)return;
    s.q=event.target.value;
    const cursor=event.target.selectionStart;
    render();
    const el=main.querySelector('[data-search]');el.focus();el.setSelectionRange(cursor,cursor);
  }
  app.addEventListener('input',search);
  app.addEventListener('compositionend',search);
  document.addEventListener('keydown',e=>{
    if(studio.active)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!e.isComposing&&!busy&&!$('dialog[open]')){
      e.preventDefault();
      menus.close();
      openSearch();
      return;
    }
    if(e.key==='Escape'&&!$('dialog[open]')){
      if(menus.escape())return;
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
