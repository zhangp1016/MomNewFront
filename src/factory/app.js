import '../tokens.css';
import '../style.css';
import '../surfaces.css';
import '../detail-cards.css';
import '../styles/controls.css';
import '../styles/workshop.css';
import '../order-cockpit.css';
import '../assistant/surface.css';
import './factory.css';
import {account,readWorkspace,request,revision,commit,download,logout,ServiceError} from './api.js';
import {login,logo} from './entry.js';
import {quickFind,searchBox} from './find.js';
import {bar,btn,confirm,esc,hint,icon,link,lookup,when} from './ui.js';
import {staff,stations,audit,directoryForm} from './staff.js';
import {appendRequirement,operation,libraryForm,products,resources} from './library.js';
import {measurement,orders,orderDefaults,orderLine,productionForm,quality,tasks} from './orders.js';
import {workshop,sceneController} from './workshop.js';
import {launcher,mountAssistant} from '../assistant/surface.js';
import {apiContext,askApi} from '../assistant/readonly.js';
import {createApiRepository} from '../services/api-repository.js';
import {createReader} from '../services/http.js';
import {updateSteps} from '../components/controls.js';

const views={workshop,orders,products,resources,tasks,quality,staff,stations,audit};
const nav=[['workshop','车间','shop','stations.read'],['orders','订单','clipboard','orders.read'],['products','产品库','product','products.read'],
  ['resources','资源库','layers','resources.read'],['tasks','现场任务','tasks','tasks.read']];
const $=selector=>document.querySelector(selector);
const close=action=>`<button class="fx-close" type="button" data-do="${action}" aria-label="关闭">${icon('close')}</button>`;
const iconButton=(action,symbol,title)=>`<button data-do="${action}" type="button" title="${title}" aria-label="${title}">${icon(symbol)}</button>`;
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
  const tabs=nav.filter(([, , ,right])=>can(right));
  const s={view:tabs[0]?.[0]||'workshop',id:'',filter:'',q:'',orders:orderDefaults(),pan:false,plan:false,camera:'angle',reset:0};
  const ctx=()=>({d,p,s,can});
  let busy=false,loading=false,polling=false,toastTimer,editor,requestId,editorRevision,changed=false,offline=false;
  const scene=sceneController(id=>{s.id=id||'';render();},()=>{s.plan=true;render();toast('当前环境无法显示三维，已切换到平面图。');});
  const assistantContext=()=>{
    const order=s.view==='quality'?d.orders.find(o=>o.items?.some(line=>lookup(line.batches,s.id))):s.view==='orders'&&lookup(d.orders,s.id);
    return apiContext({person:p,view:s.view,source:'api',busy:loading||busy,stale:offline||changed,
      active:order?{kind:'order',item:{id:order.id,order:{id:order.id,number:order.orderNo,name:order.productName}}}:null,
      page:{snapshotId:d.revision,items:s.view==='workshop'?[lookup(d.stations,s.id)||d.stations[0]]:[],total:0}});
  };
  const assistant=mountAssistant({context:assistantContext,resetSession:()=>location.reload(),
    answer:(q,anchor,signal)=>askApi({person:p,api,view:s.view,options:s.orders,orderId:assistantContext().orderId},q,anchor,signal),
    act:({kind,id})=>{
      if(kind==='order')return go('orders',id);
      if(kind==='exceptions')s.orders={...orderDefaults(),metric:'exception'};
      go(({operator:'tasks',process:'products'})[id]||id);
    }});
  app.innerHTML=`<header class="top fx-top"></header>
    <div class="fx-info" hidden role="status"></div>
    <div class="fx-workarea"><main class="fx-main"></main>
      <aside class="fx-drawer" id="detail" hidden aria-label="查看详情"></aside></div>
    <section class="workshop-info glass" hidden></section>
    <footer class="bottom" hidden></footer>
    <div class="fx-toast" role="status" hidden></div>
    ${searchBox}
    <dialog class="fx-modal" aria-labelledby="fx-form-title"></dialog>`;
  const main=$('.fx-main'),drawer=$('.fx-drawer'),dialog=$('.fx-modal'),top=$('.fx-top');
  const frame=$('.fx-workarea'),overview=$('.workshop-info'),bottom=$('.bottom');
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
    const active=({stations:'workshop',quality:'orders'})[s.view]||s.view;
    top.innerHTML=`<button class="fx-home" data-do="view" data-id="${tabs[0]?.[0]}">${logo}</button>
      <nav aria-label="主导航">${tabs.map(([id,name,symbol])=>`<button data-do="view" data-id="${id}" aria-pressed="${active===id}">${icon(symbol)}${name}</button>`).join('')}</nav>
      <div class="fx-end"><button data-do="quick" title="搜索编号或名称" aria-label="搜索编号或名称" aria-keyshortcuts="Control+k Meta+k">
        ${icon('search')}<span>搜索编号或名称</span><kbd>Ctrl K</kbd></button>${launcher()}
        ${iconButton('theme',light?'moon':'sun','切换深浅主题')}
        <button data-do="account" title="个人与设置" aria-expanded="false">${icon('user')}<span>${esc(p.name)}</span>${icon('chevron')}</button>
        <section class="fx-menu" hidden>
          <strong>${esc(p.name)}</strong><small>${esc(p.workshop.name)} · ${esc(p.workshop.id)}</small>
          ${can('people.manage')?btn('view','人员与权限','staff','users'):''}
          ${can('stations.read')?btn('view','工位管理','stations','layout'):''}
          ${d.changes?btn('view','操作记录','audit','history'):''}
          ${btn('password','修改密码','','key')}
          ${btn('refresh','刷新数据 · '+when(d.asOf),'','reset')}
          ${btn('exit','退出账号','','signout')}
        </section>
      </div>`;
  }
  function render(reset=false){
    const previous=main.scrollTop,left=main.querySelector('.cockpit-scroll')?.scrollLeft||0;
    const scroll=drawer.querySelector('.fx-scroll')?.scrollTop||0;
    const isWorld=s.view==='workshop';
    document.body.dataset.page=isWorld?'workshop':'factory';
    header();
    const view=views[s.view](ctx());
    main.id=s.view==='orders'?'orders':'fx-page';
    main.innerHTML=view.body+(isWorld&&s.plan?view.plan:'');
    main.hidden=!main.innerHTML;
    const info=view.drawer;
    drawer.hidden=!info;
    frame.dataset.open=Boolean(info);
    drawer.innerHTML=info?`<header>${icon(info.symbol)}<h2>${esc(info.title)}</h2><small>${esc(info.ref)}</small>${close('close')}</header>
      <div class="fx-scroll">${info.body}</div>${info.actions?'<footer>'+info.actions+'</footer>':''}`:'';
    if(info)drawer.querySelector('.fx-scroll').scrollTop=reset?0:scroll;
    overview.hidden=!view.overview;
    overview.innerHTML=view.overview||'';
    bottom.hidden=!view.toolbar;
    bottom.innerHTML=view.toolbar||'';
    main.scrollTop=reset?0:previous;
    const scroller=main.querySelector('.cockpit-scroll');
    if(scroller){
      scroller.scrollLeft=reset?0:left;
      scroller.querySelector('.cockpit-card[data-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      scroller.onscroll=()=>updateSteps(main,scroller);updateSteps(main,scroller);
    }
    scene.sync(ctx());
    notice();
  }
  function go(view,id=''){
    const collection=({workshop:'stations',quality:'orders',staff:'people',audit:'changes'})[view]||view;
    if(!Object.hasOwn(views,view)||!d[collection])return toast('当前账号没有该页面的查看权限。',true);
    if(id&&!lookup(d[collection],id))return toast('当前记录超出授权范围或已发生变更。',true);
    Object.assign(s,{view,id,q:'',filter:view==='tasks'&&id?'all':''});
    render(true);
  }
  function loseSession(){
    assistant.clear();dialog.close();app.replaceChildren();$('#world').replaceChildren();location.replace('/');
  }
  function handle(error){
    if(error.status===401){loseSession();return;}
    if(error.code==='scope_changed'){
      // A changed file list also changes the scope revision. Keep the open form until
      // the user can compare it, but never carry it into a different signed-in account.
      account().then(next=>{
        if(p.id!==next.id||p.workshop.id!==next.workshop.id){loseSession();return;}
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
      p=person;d=state;changed=offline=false;
      assistant.clear();render();
      if(success)toast(success);
    }catch(e){offline=true;handle(e);}
    finally{loading=false;}
  }
  async function poll(){
    if(busy||polling||loading||document.hidden)return;
    polling=true;
    const before=d.revision;
    try{
      const next=await revision(p);
      if(before!==d.revision||busy||loading)return;
      offline=false;
      if(next.revision!==d.revision){
        if(dialog.open||$('dialog[open]')||main.contains(document.activeElement)){changed=true;notice();}
        else await refresh();
      }else notice();
    }catch(e){if(!busy&&before===d.revision)handle(e);}
    finally{polling=false;}
  }
  function showForm(action,id,extra){
    if(action==='station.template'){
      editor=confirm('使用六工位布局',action,'','创建 6 个工位','创建三台立式加工中心、两台数控车床和一个检验工位的位置。稍后可修改编号和坐标。');
    }else{
      editor=directoryForm(ctx(),action,id,extra)||libraryForm(ctx(),action,id,extra)||productionForm(ctx(),action,id,extra);
    }
    if(!editor)return;
    requestId=crypto.randomUUID();editorRevision=d.revision;
    dialog.innerHTML=`<form>
      <header>${icon('edit')}<h2 id="fx-form-title">${esc(editor.title)}</h2>${close('cancel')}</header>
      <div class="fx-fields">${editor.html}</div>
      <p role="alert"></p>
      <footer>${btn('cancel','取消')}<span data-refresh-form hidden>${btn('check-form','刷新并核对')}</span>
      <button type="submit" class="ui-primary">${esc(editor.save)}</button></footer></form>`;
    dialog.showModal();
  }
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{dialog.replaceChildren();editor=null;});
  dialog.addEventListener('input',event=>{
    const el=event.target;
    const caption=dialog.querySelector('[data-shipment]');
    if(el.name!=='quantity'||!caption)return;
    const balance=Number(el.max)-el.valueAsNumber;
    const warning=balance<0?'可交 '+el.max+' 件，还差 '+(-balance)+' 件。':'';
    el.setCustomValidity(warning);
    caption.textContent=warning||(!el.validity.valid?'请输入本次交付的整数件数。':'本次交付后还可交 '+balance+' 件。');
    caption.classList.toggle('fx-shortage',Boolean(warning));
  });
  dialog.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||loading)return;
    const form=event.target;
    const submit=form.querySelector('[type=submit]');
    busy=true;submit.disabled=true;
    form.querySelector('[role=alert]').textContent='';
    try{
      const values=editor.read(form);
      if(editor.kind==='password'){
        await request('/account/password',{method:'POST',person:p,body:values});
        loseSession();
        return;
      }
      if(values.file){
        values.content=await fileData(values.file);values.name=values.file.name;delete values.file;
      }
      const cmd={kind:editor.kind,...(editor.id?{id:editor.id}:{}),...values};
      const saved=await commit(p,editorRevision,requestId,cmd);
      dialog.close();
      if(['person.save','product.save','resource.save','order.create','station.save'].includes(cmd.kind)){
        s.id=saved.id;s.q=s.filter='';
        if(cmd.kind==='order.create')s.orders=orderDefaults();
      }
      if(s.view==='tasks'&&s.id)s.filter='all';
      await refresh(saved.replay?'此操作已保存，未重复记账。':'已保存 · 修订 '+saved.revision);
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
    const el=event.target.closest('[data-do],[data-action]');
    if(!el||busy)return;
    const {do:action,id='',extra=''}=el.dataset;
    try{
      if(!action)return cockpit(el.dataset.action,id);
      if(action==='account'){
        const menu=$('.fx-menu');menu.hidden=!menu.hidden;el.setAttribute('aria-expanded',String(!menu.hidden));return;
      }
      $('.fx-menu').hidden=true;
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
          dialog.querySelector('[type=submit]').disabled=true;
        }
        return;
      }
      if(action==='view')return go(id);
      if(action==='locate')return go('workshop',id);
      if(action==='open-station')return go('stations',id);
      if(action==='open-task')return go('tasks',id);
      if(action==='open-order')return go('orders',id);
      if(action==='open-product')return go('products',id);
      if(action==='select'||action==='close'){s.id=action==='close'?'':id;render();if(s.id&&drawer.firstChild)drawer.querySelector('.fx-scroll').scrollTop=0;return;}
      if(action==='camera'){
        if(id==='plan'){
          if(scene.failed())return toast('当前三维不可用，请刷新页面重试。',true);
          s.plan=!s.plan;
        }else if(id==='pan')s.pan=!s.pan;
        else {s.plan=scene.failed();s.id='';s.camera=id==='top'?'top':'angle';s.reset++;s.pan=false;}
        render();return;
      }
      if(action==='cancel'){dialog.close();return;}
      if(action==='download'){await download(p,id,extra);return;}
      if(action==='add-req'){appendRequirement(d,el);return;}
      if(['add-op','add-item','add-measure'].includes(action)){
        const html=action==='add-op'?operation(d):action==='add-measure'?measurement(d,editor.id):orderLine(d);
        dialog.querySelector('[data-lines]').insertAdjacentHTML('beforeend',html);
        dialog.querySelector('[data-lines]').lastElementChild.scrollIntoView({block:'nearest'});return;
      }
      if(action==='remove-line'){el.closest('[data-item],[data-req],[data-op],[data-measure]').remove();return;}
      showForm(action,id,extra);
    }catch(e){handle(e);}
  });
  app.addEventListener('change',event=>{
    const el=event.target;
    if(dialog.contains(el)){
      if(el.name==='all')dialog.querySelector('[data-stations]').hidden=el.checked;
      return;
    }
    const attr=({'cockpit-stage':'stageFilter','cockpit-state':'filter','cockpit-customer':'customer','order-sort':'orderSort'})[el.id];
    if(attr)s.orders[attr]=el.value;
    else if(el.matches('[data-filter]'))s.filter=el.value;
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
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.fx-end')){
      $('.fx-menu').hidden=true;
      $('[data-do=account]').setAttribute('aria-expanded','false');
    }
  });
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!e.isComposing&&!busy&&!$('dialog[open]')){
      e.preventDefault();
      $('.fx-menu').hidden=true;
      openSearch();
      return;
    }
    if(e.key==='Escape'&&!$('dialog[open]')){
      if(!$('.fx-menu').hidden)$('.fx-menu').hidden=true;
      else if(s.id){s.id='';render();}
    }
  });
  render();
  document.addEventListener('visibilitychange',poll);
  window.addEventListener('focus',poll);
  setInterval(poll,15000);
}
