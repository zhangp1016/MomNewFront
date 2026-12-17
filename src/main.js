import {mountAssistant,shortcut} from './assistant/surface.js';
import {isQuestion} from './assistant/answers.js';
import {demoContext,demoAnswer} from './assistant/demo.js';
import {confirmImpact,latestDrawing} from './engineering/changes.js';
import {refreshShipment} from './engineering/change-view.js';
import {projectBatch,projectOrders,splitItem,dispatchBatch,checkLocked,requestedDrawing,proposeItem,candidates,basisFor} from './engineering/batches.js';
import {syncRequirements,controlledFields} from './engineering/batch-view.js';
import {filePreview,documentKinds} from './product-docs.js';
import {createShowcase,presentationMarkup} from './showcase.js';
import {orderRoutes} from './workshop-route.js';
import {routeStrip} from './pages/route.js';
import { workshopOverview, workshopToolbar, updateOverview, machineLabel } from './pages/workshop.js';
import {familyRoot} from './product-family.js';
import {renderLibraryPage,versionIndex,filterProducts} from './pages/catalog.js';
import productSamples from './assets/product-samples.png?url';
import {categoryPath,categoryIdFor,migrateCatalog,saveCategory,categoryEditor} from './categories.js';
import './tokens.css';
import './style.css';
import {roleControls} from './components/demo-profile.js';
import {profileOf} from './personnel/directory.js';
import {localAccount,personnelController} from './personnel/controller.js';
import {createDemoRepository} from './services/demo-repository.js';
import {commandRights,formRight,allowed} from './services/access.js';
import { localStore, namespaced, pilot, readPreference, savePreference } from './services/local-store.js';
import { mountDataNotice } from './components/data-notice.js';
import { machines, demoOrder, assignment, snapshot } from './data.js';
import { escapeHtml, filesFor, downloadFile, editor, operationRow, orderFromForm, transition, appendHistory, processEditor, processFromForm, bindVersion, advanceProductionTask, processTemplate, nextProcessVersion, orderItemRow, itemVersionOptions, readFile, changeOrderItem, bindItemVersion, batchSummary, planItemBatches, releaseItemBatch } from './workflow.js';
import { identify,resolveProduct,productLabel,readProduct,sameProduct } from './product-identity.js';
import { catalogWithProducts, productEditor, productFromForm } from './catalog.js';
import { renderCockpit } from './order-cockpit.js';
import { orderDrawer } from './order-drawer.js';
import { drawerAction } from './detail-cards.js';
import { machineDrawer, productDrawer, versionDrawer } from './business-drawers.js';
import { floorPlan } from './pages/floor-plan.js';
import { renderLibrary, renderProperties, renderLayoutToolbar } from './layout-panels.js';
import './order-cockpit.css';
import { orderItems, linkedStations as linked } from './order-items.js';
import { reviewQuality,openFindings } from './quality-release.js';
import {qualityQueue,focusQualityTask} from './pages/quality-queue.js';
import './quality.css';
import { saveInspectionDetails } from './inspection-records.js';
import { measurementRow } from './inspection-view.js';
import { shopTasks, workFiles, renderOperatorWorkspace, refreshBalance } from './operator-workspace.js';
import { setDutyDirectory,shopWorkers,taskOwner } from './shop-duty.js';
import './operator-workspace.css';
import { deliveryStatus,deliveryRecord, occupiesStation, resolveInspection, updateBatchTask } from './order-fulfillment.js';
import { renderOrderItems } from './order-items-view.js';
import { dateIndex, localDay, orderStage } from './order-timeline.js';
import { orderWorkspace, showArrangement } from './order-workspace.js';
import './order-workspace.css';
import { defaultLayout, place, addElement, types, registerDevices, referencedDevice } from './layout.js';
import { monitorStatus } from './monitor/signals.js';
import { filterTasks,matchingTask } from './shop-tasks.js';
import { mountMonitor } from './monitor/controller.js';
import {mountSurfaces, panelHeader, editorActions, icon} from './surfaces.js';
import './surfaces.css';
import './detail-cards.css';
import './order-drawer.css';
import './layout-panels.css';
import { renderProductWorkspace, renderApprovalQueue, matchesApproval } from './product-workspace.js';
import './workbench.css';
import { inlineDrafts } from './components/drafts.js';
import {updateSteps} from './components/controls.js';
import {topBar, searchResults} from './components/navigation.js';
import './styles/controls.css';
import './styles/navigation.css';
import './styles/catalog.css';
import './styles/workshop.css';
import './styles/monitor.css';
import './styles/monitor-analysis.css';
import './styles/monitor-records.css';
import './styles/engineering.css';
import './styles/resources.css';
import './assistant/surface.css';
import './personnel/people.css';
import {liveRequirements,acquire,exchange,gaugeChoices,gaugeEvidence} from './resources/usage.js';
import {pickedAssets} from './resources/usage-view.js';
import {searchSpecs} from './resources/view.js';
import {engineeringController,documentAccess} from './engineering/controller.js';
import {productIndex} from './engineering/product.js';

const app=document.querySelector('#app');
const actorPreference=namespaced('workshop-operator-v1');
let siteActor='',siteStation='',siteQuery='',siteSelected='',siteNotice='',siteGroup='all',siteDoneOpen=false,siteScroll=0;

const productSampleUrl=productSamples.startsWith('data:')?URL.createObjectURL(new Blob([Uint8Array.from(atob(productSamples.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})):productSamples;
let profile,accountId=localAccount();
const business=createDemoRepository(()=>profile);
let directory=business.people.load();
function applyDirectory(next){
  directory=next;
  setDutyDirectory(directory);
  profile=profileOf(directory,accountId);
  const saved=readPreference(actorPreference);
  siteActor=profile.id==='admin'?(Object.hasOwn(shopWorkers,saved)?saved:
    Object.hasOwn(shopWorkers,'张师傅')?'张师傅':Object.keys(shopWorkers)[0]??''):profile.actor;
}
applyDirectory(directory);
let {report,custom,current,layout,catalog,categories,versions,engineering}=business.load();
let pan=false;
let page='workshop', drawer=null, selectedOrder=null, selectedMachine=null, camera='angle', filter='全部';
const narrowOrders=matchMedia('(max-width:760px)');
const orderChunk=36;
let orderLimit=orderChunk,orderViewChosen=false,orderFiltersOpen=false;
let stageFilter='all', orderView=narrowOrders.matches?'table':'board', orderSort='due', orderMetric='all', orderCustomer='', orderDateOffset=0;
const smallWorkshop=matchMedia('(max-width:760px)');
let workshopFilter='全部',tagDensity='auto',showWalls=true,workshopQuality='auto',overviewExpanded=!smallWorkshop.matches;
let focusedOverview=false,workshopMotion=true;
let tracking=null;
let draftLayout=null, layoutSelected=null;
registerDevices(layout);
let undoLayouts=[],redoLayouts=[],snapLayout=true,layoutPane='library',previousCamera='angle';
let theme=readPreference('workshop-theme')==='light'?'light':'dark';
let scenePromise=null,sceneFailed=false,sceneInterrupted=false;
function sceneStatus(){
  return sceneInterrupted?'interrupted':scene?'ready':sceneFailed?'failed':'loading';
}
let monitorId=null,monitorPage=null,returnMachine=null,monitorVisit=null;
let scene, selectedVersion=null, versionDraft=null;
let selectedProduct=catalog[0]?.id, productSearch='';
const collapsed=new Set(['axis','disc','plate','other']);
let productCustomer='全部';
let categorySelection='all',productView='cards',productDetailOpen=false,productStatus='全部',productMaterial='全部',productSort='name';
const selectedProducts=new Set();
let directoryOpen=false;
let selectedFamily=null,productWorkspace=false,workspaceTab='overview',workspaceVersion=null,documentFilter='all',documentHistory=false,previewFile=null,previewUrl=null,templateTarget=null,approvalQueue=false,approvalFilter="pending";
let editingOrderRecord=null,workspaceOrderId=null,orderWorkspaceTab='overview',cockpitScroll=0,cockpitHorizontalScroll=0;
let boardScrollBeforeReveal=null;
const badge=label=>`<span class="pill" data-state="${escapeHtml(label)}">${escapeHtml(label)}</span>`;
const progress=order=>`<progress max="${order.quantity}" value="${order.good}" aria-label="合格进度"></progress>`;
const orderLabel=order=>`${order.good} / ${order.quantity} 件`;
const productItem=(order,product)=>orderItems(order).find(item=>resolveProduct(item,catalog)?.id===product.id);
const byOrder=id=>current.find(order=>order.id===id);
const byMachine=id=>machines.find(machine=>machine.id===id);
const button=(label,action,id='')=>`<button data-action="${action}" data-id="${id}">${label}</button>`;
const metric=(label,value)=>`<p class="metric"><span>${label}</span><b>${value}</b></p>`;

app.innerHTML=`
${topBar()}
${workshopOverview()}
<aside id="detail" class="info-drawer" hidden></aside>
<aside id="product-detail" class="info-drawer" aria-label="产品详情" hidden></aside>
<section id="orders" class="glass" hidden></section>
<section id="quality-queue" class="workbench" aria-label="质量与异常待办" hidden></section>
<section id="order-workspace" class="workbench" aria-label="订单详情工作台" hidden></section>
<aside id="resource-detail" class="info-drawer rs-drawer" aria-label="资源详情" hidden></aside>
<section id="resources" class="glass" aria-label="制造资源库" hidden></section>
<aside id="person-detail" class="info-drawer" hidden></aside>
<section id="people" class="workbench" aria-label="人员管理" hidden></section>
<section id="process" class="glass" hidden></section><section id="monitor" hidden></section><section id="operator" hidden></section>
<div id="fallback" class="glass" hidden></div><aside id="model-library" class="layout-panel" aria-label="设备模型库" hidden></aside><div id="layout-toolbar" class="glass" hidden></div><aside id="layout-editor" class="layout-panel" aria-label="元素属性" hidden></aside>
${workshopToolbar()}
${presentationMarkup()}`;
if(pilot){
  app.querySelector('.brand').insertAdjacentHTML('beforeend','<span class="eng-lab-label">独立演示</span>');
}
const appVersion=document.querySelector('meta[name="application-version"]')?.content;
const brand=app.querySelector('.brand');
const products=document.createElement('datalist');products.id='known-products';app.append(products);
const orderWorkspacePanel=document.querySelector('#order-workspace');
const queuePanel=app.querySelector('#quality-queue');
let queueState={filter:'all',query:'',origin:'orders'},queueReturn=null;
const orderDrafts=inlineDrafts(orderWorkspacePanel,'form,.order-line-controls');
const surfaces=mountSurfaces(app);

async function saveEngineering(right,command){
  const {next,result}=await business.engineering.change(engineering,right,command);
  engineering=next;
  refreshOrders();
  return result;
}
let assistantRevision=0;
function refreshOrders(){
  assistantRevision++;
  current=projectOrders(snapshot(report,custom),engineering,catalog,documentAccess(profile),machines);
}
function syncOrderEditor(form){
  syncRequirements(form,{state:engineering,catalog,machines},byOrder(form.dataset.id));
}
async function applyImpact(id,fields){
  await writeOrder('changes.manage',()=>{
    const order=custom.find(o=>o.id===id);
    const next=changeOrderItem(order,fields.itemId,item=>confirmImpact(engineering,item,{
      ...fields,choices:Object.fromEntries(item.batches.map(b=>[b.id,fields['scope-'+b.id]]))
    },profile));
    return {order:{...next,history:appendHistory(order,'确认换版范围',fields.evidence+' · '+fields.note)}};
  });
}
function reorder(order){
  editingOrderRecord=null;
  const items=order.items.map(({productId,name,quantity})=>({productId,name,quantity}));
  surfaces.openEditor('从历史订单返单','order',editor({items,customer:order.customer},'',versions,catalog));
  const form=app.querySelector('#order-editor');
  form.dataset.reorder=order.id;
  [...form.querySelectorAll('.order-item-fields')].forEach((row,i)=>{
    const relation=order.items[i].requirement?.relationId;
    row.dataset.reorderDrawing=latestDrawing(engineering,relation)?.id??'';
  });
  syncOrderEditor(form);
}
async function confirmChoice(id,fields){
  await writeOrder('orders.plan',()=>{
    const order=custom.find(o=>o.id===id);
    const next=changeOrderItem(order,fields.itemId,item=>{
      const batch=item.batches.find(b=>b.id===fields.batchId);
      if(fields.batchId&&(!batch||batch.released))throw new Error('无法更改已下达批次。');
      const req=batch?.requirement??item.requirement;
      const drawing=req?.drawingId||fields.drawingId;
      const requirement=req?.drawingId?req:requestedDrawing(engineering,item.productId,order.customer,drawing);
      if(!batch)return proposeItem(engineering,item,requirement,fields.packageId,machines);
      const pkg=candidates(engineering,item.productId,requirement,machines).find(p=>p.id===fields.packageId);
      if(!pkg)throw new Error('适用方案已更新，请重新选择。');
      return {...item,batches:item.batches.map(b=>b===batch?{...b,requirement,proposedPackageId:pkg.id}:b)};
    });
    return {order:{...next,history:appendHistory(order,'确认生产方案',engineering.packages.find(p=>p.id===fields.packageId)?.code)}};
  });
}
function showProduct(id,tab='overview'){
  engineeringUI.view.setupPage=null;
  page='process';approvalQueue=false;selectedProduct=id;productWorkspace=true;
  workspaceTab=tab;workspaceVersion=null;documentFilter='all';documentHistory=false;
  clearPreview();drawer=null;render();
}
const engineeringUI=engineeringController({
  context:()=>({state:engineering,profile,catalog,current,layout,machines}),
  readTask:readResourceTask,saveUsage,
  openResources:()=>{if(page==='resources')render();else navigate('resources');},
  surfaces,save:saveEngineering,confirmChoice,applyImpact,reorder,openProduct:showProduct,refresh:render,
  openReview:()=>{
    page='process';approvalQueue=true;productWorkspace=false;drawer=null;clearPreview();render();
  },
  register:fields=>{
    const {customer,drawingNo,partNo,project}=fields;
    const markup=productEditor({customer,drawingNo,partNo,project},null,categories);
    surfaces.openEditor('建立收图档案','product',markup.replace('<form ','<form data-return-receipt '));
  }
});
const showRole=roleControls(app);
showRole(profile);
const productPane=app.querySelector('#product-detail');
const resourcePane=app.querySelector('#resource-detail');
const detail=document.querySelector('#detail'), operator=document.querySelector('#operator');
const drawerDrafts=inlineDrafts(detail,'.order-line-controls,.order-preparation');
const taskDrafts=inlineDrafts(operator,'.site-report,#site-handoff');
const results=document.querySelector('#results'), query=document.querySelector('#query');
const personnel=personnelController({
  root:app,surfaces,get:()=>({directory,profile,machines,page}),navigate,showDrawer,hideDrawer,
  blocked:()=>Boolean(draftLayout||hasUnsavedChanges()||app.querySelector('[aria-busy=true]')),
  async save(request,confirmHandover){
    const busy=operatorTasks().filter(t=>t.op.operator&&['执行中','异常'].includes(t.state)).map(t=>t.op.operator);
    const result=await business.people.change(directory,request,{machines,busy},confirmHandover);
    if(!result)return null;
    applyDirectory(result.next);
    assistant.clear();
    siteSelected='';siteNotice='';siteStation='';siteQuery='';
    return result;
  },
  switchAccount(id){
    assistant.clear();query.value='';results.replaceChildren();results.hidden=true;
    clearMonitorVisit();clearPreview();taskDrafts.reset();drawerDrafts.reset();orderDrafts.reset();
    siteSelected='';siteGroup='all';siteStation='';siteQuery='';siteNotice='';siteScroll=0;siteDoneOpen=false;
    accountId=id;applyDirectory(directory);showRole(profile);refreshOrders();
    if(page==='people')navigate(allowed(profile,'tasks.report')?'operator':'workshop');
    else render();
  }
});
const orderPage=document.querySelector('#orders'), fallback=document.querySelector('#fallback'), layoutEditor=document.querySelector('#layout-editor');
const settingsPanel=document.querySelector('#scene-settings');
const settingsButton=app.querySelector('[data-action=scene-settings]');
const showcase=createShowcase(app.querySelector('.showcase'),{
  items:()=>machines,orders:()=>current,canAutoplay:()=>workshopMotion&&workshopQuality!=='performance',
  notify:message=>surfaces.notify(message,true),
  onStop:step=>{
    if(!step.immediate){
      scene.update(machine=>{
        const task=assignment(machine.id,current);
        return {state:machine.runtime,task:task.operation?.state,dimmed:step.ids.length&&!step.ids.includes(machine.id),
          html:machineLabel({machine,...task,status:monitorStatus(machine,current),badge,progress})};
      },step.ids,step.machine,step.route);
    }
    scene.present(step);
  },
  onExit:()=>{
    scene.endPresentation(camera,workshopIds());
    renderWorkshop();
    app.querySelector('[data-action=showcase]').focus({preventScroll:true});
  }
});
function showSettings(open,focus=true){
  settingsPanel.hidden=!open;
  settingsButton.setAttribute('aria-expanded',String(open));
  if(focus)(open?settingsPanel.querySelector('select'):settingsButton).focus({preventScroll:true});
}
smallWorkshop.addEventListener('change',e=>{
  overviewExpanded=!e.matches;
  if(page==='workshop')renderWorkshop();
});
narrowOrders.addEventListener('change',e=>{
  if(orderViewChosen)return;
  orderView=e.matches?'table':'board';
  if(page==='orders')renderOrders();
});
function applyTheme(){
  document.documentElement.dataset.theme=theme;
  document.querySelector('meta[name="theme-color"]').content=getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim();
  const toggle=app.querySelector('.theme-toggle');
  const target=theme==='light'?'深色':'浅色';
  toggle.title='切换到'+target+'主题';
  toggle.innerHTML=icon(theme==='light'?'moon':'sun')+'<span>'+target+'</span>';
  scene?.setTheme(theme==='light');
  monitorPage?.refresh();
}
function layoutFieldChanged(){
  return [...layoutEditor.querySelectorAll('#layout-position input')].some(input=>input.value!==input.defaultValue);
}
function layoutDirty(){
  return Boolean(draftLayout)&&(layoutFieldChanged()||JSON.stringify(draftLayout)!==JSON.stringify(layout));
}
function applyLayoutFields(){
  if(!draftLayout||!layoutFieldChanged())return true;
  layoutPane='properties';document.body.dataset.layoutPane=layoutPane;
  const form=layoutEditor.querySelector('#layout-position');
  if(!form.reportValidity())return false;
  const data=new FormData(form);
  const item=draftLayout.find(i=>i.id===layoutSelected);
  if(item){
    const x=Number(data.get('x')),z=Number(data.get('z'));
    const updated=place({...item,name:String(data.get('name')).trim()||item.name,model:String(data.get('model')).trim()},
      x,z,Number(data.get('angle')),snapLayout&&(x!==Number(item.x.toFixed(1))||z!==Number(item.z.toFixed(1))));
    if(x===Number(item.x.toFixed(1)))updated.x=item.x;
    if(z===Number(item.z.toFixed(1)))updated.z=item.z;
    form.querySelectorAll('input').forEach(field=>field.defaultValue=field.value);
    changeLayout(draftLayout.map(i=>i.id===item.id?updated:i));
  }
  return true;
}
function changeLayout(next,id=layoutSelected){
  if(JSON.stringify(next)===JSON.stringify(draftLayout)){syncLayout();renderLayoutEditor();return;}
  undoLayouts.push({items:draftLayout.map(i=>({...i})),selected:layoutSelected});redoLayouts=[];
  draftLayout=next;layoutSelected=id;syncLayout();render();
}
function historyLayout(undo){
  const from=undo?undoLayouts:redoLayouts,to=undo?redoLayouts:undoLayouts;
  if(!from.length)return;
  to.push({items:draftLayout.map(i=>({...i})),selected:layoutSelected});const previous=from.pop();draftLayout=previous.items;layoutSelected=previous.selected;
  if(!draftLayout.some(i=>i.id===layoutSelected))layoutSelected=draftLayout[0]?.id??null;
  syncLayout();render();
}
function addModel(type,position,source){
  if(!draftLayout||!applyLayoutFields())return;
  layoutPane='properties';
  const item=addElement([...draftLayout,...layout],type,position,source);
  changeLayout([...draftLayout,item],item.id);
}
function syncLayout(){
  scene?.setLayout(draftLayout??layout);
  scene?.setEditing(Boolean(draftLayout),layoutSelected);
}
function beginLayout(){
  previousCamera=camera;layoutPane='library';showSettings(false,false);
  closeDrawer();draftLayout=layout.map(item=>({...item}));layoutSelected=draftLayout[0]?.id??null;undoLayouts=[];redoLayouts=[];scene?.view('top');camera='top';
  syncLayout();render();
}
function exitLayout(){
  if(layoutDirty())surfaces.confirmDiscard('退出后，车间布局将恢复到上次保存的状态。',()=>endLayout(false));
  else endLayout(false);
}
let savingLayout=false;
async function endLayout(commit){
  if(!draftLayout||savingLayout)return;
  if(commit){
    if(!applyLayoutFields())return;
    savingLayout=true;
    const toolbar=app.querySelector('#layout-toolbar');
    toolbar.setAttribute('aria-busy','true');
    try{
      await business.layout.save(draftLayout);layout=draftLayout;registerDevices(layout);
    }catch(error){
      layoutPane='properties';document.body.dataset.layoutPane=layoutPane;
      const errorBox=document.querySelector('#layout-error');
      if(errorBox)errorBox.textContent=error.message;
      else surfaces.notify(error.message,true);
      return;
    }finally{savingLayout=false;toolbar.removeAttribute('aria-busy');}
    surfaces.notify('车间布局已保存');
  }
  draftLayout=null;layoutSelected=null;undoLayouts=[];redoLayouts=[];syncLayout();
  camera=previousCamera;scene?.view(camera);render();
  app.querySelector('.layout-entry')?.focus({preventScroll:true});
}
function selectElement(id){
  if(showcase.active){showcase.focus(id);return;}
  if(draftLayout){
    if(!applyLayoutFields())return false;
    layoutPane='properties';layoutSelected=id;scene?.setEditing(true,id);render();
  }
  else if(byMachine(id)&&!confirmDrawerExit(()=>openMachine(id)))openMachine(id);
}
function updateLayoutItem(x,z,angle){
  const item=draftLayout.find(item=>item.id===layoutSelected);
  if(!item)return;
  changeLayout(draftLayout.map(other=>other.id===item.id?place(item,x,z,angle??item.angle,snapLayout):other));
}
function renderLayoutEditor(){
  const library=document.querySelector('#model-library'), toolbar=document.querySelector('#layout-toolbar');
  library.hidden=toolbar.hidden=layoutEditor.hidden=!draftLayout||page!=='workshop';
  if(!draftLayout){
    delete document.body.dataset.layoutPane;
    library.replaceChildren();toolbar.replaceChildren();layoutEditor.replaceChildren();return;
  }
  document.body.dataset.layoutPane=layoutPane;
  const item=draftLayout.find(i=>i.id===layoutSelected);
  const canDelete=item&&!referencedDevice(item.id,current,versions);
  const scroll=library.querySelector('.panel-body')?.scrollTop??0;
  library.innerHTML=renderLibrary(types,draftLayout,layoutSelected);
  library.querySelector('.panel-body').scrollTop=scroll;
  toolbar.innerHTML=renderLayoutToolbar({undo:undoLayouts.length,redo:redoLayouts.length,snap:snapLayout,pane:layoutPane,modified:layoutDirty()});
  if(layoutEditor.dataset.item===item?.id&&layoutFieldChanged())return;
  const offset=layoutEditor.dataset.item===item?.id?layoutEditor.querySelector('.panel-body')?.scrollTop:0;
  layoutEditor.dataset.item=item?.id??'';
  layoutEditor.innerHTML=renderProperties(item,canDelete);
  layoutEditor.querySelector('.panel-body').scrollTop=offset??0;
}

async function writeOrder(right,update){
  ({report,custom,current}=await business.orders.change(right,()=>({report,custom,catalog}),update));
  refreshOrders();
}
function editOrder(order=null, productName=''){
  editingOrderRecord=order?JSON.stringify(custom.find(item=>item.id===order.id)):null;
  surfaces.openEditor(order?'编辑订单':'新增订单','order',editor(order,productName,versions,catalog));
  const form=app.querySelector('#order-editor');
  if(!order&&productName?.productId){
    const product=catalog.find(p=>p.id===productName.productId);
    form.elements.customer.value=productIndex(engineering,catalog,current)(product)?.client.customer??'';
  }
  syncOrderEditor(form);
}
function editProcess(draft){
  versionDraft=draft;
  surfaces.openEditor(draft.id?'编辑工艺版本':'新建工艺版本','process',processEditor(draft));
}
function chooseTemplate(target){
  templateTarget={name:target.name,productId:target.productId??(catalog.includes(target)?target.id:null)};
  if(!templateTarget.productId){surfaces.notify('请先核对订单中的产品编号。',true);return;}
  const applicable=versions.filter(v=>v.lifecycle==='已发布');
  surfaces.openEditor('复用工艺模板','template',`<form id="template-form">
    <div class="dialog-body">
      <h3>${escapeHtml(target.name)}</h3>
      <label>来源工艺<select name="source" required><option value="">请选择</option>${applicable.map(v=>`<option value="${v.id}">${escapeHtml(v.name)} · ${escapeHtml(resolveProduct(v,catalog)?.code||'待核对')} · ${escapeHtml(v.version)} · ${v.operations.length} 道工序 · ${v.files.length} 份资料</option>`).join('')}</select></label>
      <label><input type="checkbox" name="copyFiles" checked> 同产品修订保留原文件</label>
      <p class="muted">跨产品复用工序模板时，需要补充该产品的图纸和工艺文件，再独立审核。</p>
    </div>${editorActions('创建工艺草稿')}</form>`);
}
function showMonitor(id){
  if(draftLayout||!byMachine(id))return;
  if(page!=='monitor')returnMachine=page==='workshop'?selectedMachine:null;
  monitorId=id;page='monitor';drawer=null;render();
}
function returnFromMonitor(){
  if(!returnMachine||!byMachine(returnMachine)){navigate('workshop');return;}
  // The workshop renderer was suspended in place. Leave its orbit, filter
  // and route untouched, including when a different station was inspected.
  selectedMachine=returnMachine;selectedOrder=assignment(returnMachine,current).order?.id??null;
  drawer='machine';page='workshop';render();
  detail.querySelector('[data-action="monitor-open"]')?.focus({preventScroll:true});
}
function visitMonitorTask(id,trigger){
  const context=monitorPage?.taskContext(id);
  const task=matchingTask(operatorTasks(),monitorId,context?.record);
  if(!task){surfaces.notify('未找到与该时间、设备和批次匹配的现场任务。',true);return;}
  const from=[monitorId,new Date(context.time).toLocaleTimeString('zh-CN',{hour12:false}),context.title].filter(Boolean).join(' · ');
  monitorVisit={key:task.key,from,trigger,previous:siteSelected,notice:siteNotice};
  siteSelected=task.key;siteNotice='';clearPreview();page='operator';render();
  operator.scrollTop=0;
  operator.querySelector('#site-task-title')?.focus({preventScroll:true});
}
function clearMonitorVisit(){
  if(!monitorVisit)return;
  siteSelected=monitorVisit.previous;siteNotice=monitorVisit.notice;
  monitorVisit=null;
}
function renderMonitorPage(){
  const panel=document.querySelector('#monitor');
  if(monitorVisit&&monitorPage){
    if(page==='operator'){panel.hidden=true;monitorPage.suspend(true);return;}
    const {trigger}=monitorVisit;
    clearMonitorVisit();
    if(page==='monitor'){
      panel.hidden=false;monitorPage.suspend(false);
      (trigger.isConnected?trigger:panel.querySelector('h1')).focus({preventScroll:true});
      return;
    }
  }
  const tab=monitorPage?.manual===(byMachine(monitorId)?.kind==='qc')?monitorPage?.tab:null;
  monitorPage?.dispose();monitorPage=null;
  panel.hidden=page!=='monitor';
  if(panel.hidden)return;
  const machine=byMachine(monitorId);
  if(!machine){navigate('workshop');return;}
  monitorPage=mountMonitor(panel,machine,current,tab);
}
function navigate(next){
  clearMonitorVisit();
  if(draftLayout){
    if(next!=='workshop')surfaces.notify('请先保存或退出布局编辑。',true);
    return;
  }
  tracking=null;
  if(next==='orders'&&page!=='orders')delete orderPage.dataset.view;
  if(next!=='operator')siteNotice='';
  page=next;
  if(next!=='process'){productDetailOpen=false;productWorkspace=false;approvalQueue=false;clearPreview();}
  selectedOrder=null;
  selectedMachine=null;
  drawer=null;
  camera='angle';
  scene?.view(camera);
  render();
}
function renderQualityQueue(){
  queuePanel.hidden=page!=='quality';
  if(!queuePanel.hidden)queuePanel.innerHTML=qualityQueue(current,{...queueState,canDecide:allowed(profile,'quality.decide')});
}
function openOrderWorkspace(id,origin=null){
  if(draftLayout||!byOrder(id))return;
  if(page==='orders'){
    cockpitScroll=orderPage.scrollTop;
    cockpitHorizontalScroll=boardScrollBeforeReveal??orderPage.querySelector('.cockpit-scroll')?.scrollLeft??0;
  }
  clearPreview();
  page='order-workspace';workspaceOrderId=id;selectedOrder=id;selectedMachine=null;
  queueReturn=origin;
  orderWorkspaceTab=origin?'quality':'overview';drawer=null;
  render();
  orderWorkspacePanel.scrollTop=0;
  orderWorkspacePanel.querySelector('h1')?.focus({preventScroll:true});
  if(origin)focusQualityTask(orderWorkspacePanel,origin);
}
function returnToCockpit(){
  if(queueReturn){
    const target=queueReturn;
    queueReturn=null;
    navigate('quality');
    const match=[...queuePanel.querySelectorAll('[data-action=queue-open]')].find(b=>b.dataset.key===target.key);
    queuePanel.scrollTop=target.scroll;
    (match??queuePanel.querySelector('h1')).focus({preventScroll:true});
    return;
  }
  navigate('orders');
  orderPage.scrollTop=cockpitScroll;
  const scroller=orderPage.querySelector('.cockpit-scroll');
  if(scroller) scroller.scrollLeft=cockpitHorizontalScroll;
  [...orderPage.querySelectorAll('button[data-action=order]')].find(item=>item.dataset.id===workspaceOrderId)?.focus({preventScroll:true});
}
function resumeOrder(id){
  if(page==='order-workspace'&&workspaceOrderId===id){
    drawer=null;selectedOrder=id;render();
    orderWorkspacePanel.querySelector('h1')?.focus({preventScroll:true});
  }else openOrder(id);
}
function trackedRoutes(){
  return tracking?orderRoutes(byOrder(tracking.id),machines):[];
}
function trackedRoute(routes=trackedRoutes()){
  return routes.find(route=>route.key===tracking?.key)??routes[0];
}
function workshopIds(){
  return selectedMachine?[selectedMachine]:trackedRoute()?.ids??linked(byOrder(selectedOrder));
}
function returnToRoute(){
  if(!tracking)return;
  selectedMachine=null;selectedOrder=tracking.id;drawer=null;
  focusedOverview=false;
  scene?.view(camera,workshopIds());
  render();
}
function openOrder(id, locate=false){
  if(draftLayout)return;
  const order=byOrder(id);
  if(!order) return;
  selectedVersion=null;
  if(locate) page='workshop';
  focusedOverview=false;
  selectedOrder=id;
  selectedMachine=null;
  drawer='order';
  if(page==='workshop'){
    const routes=orderRoutes(order,machines);
    const route=tracking?.id===id?trackedRoute(routes):routes[0];
    tracking=route?{id,key:route.key}:null;
    if(locate&&tracking&&innerWidth<1000)drawer=null;
    scene?.view(camera,workshopIds());
  }
  render();
}
function openMachine(id, locate=false){
  if(draftLayout){selectElement(id);return;}
  if(!byMachine(id)) return;
  if(locate) page='workshop';
  focusedOverview=false;
  if(locate||!trackedRoute()?.ids.includes(id))tracking=null;
  selectedMachine=id;
  selectedOrder=assignment(id,current).order?.id??null;
  drawer='machine';
  if(page==='workshop') scene?.view(camera,[id]);
  render();
}
function renderWorkshop(){
  if(showcase.active){showcase.refresh();return;}
  const strip=document.querySelector('#workshop-route');
  if(page!=='workshop'){showSettings(false,false);if(page!=='monitor'&&!monitorVisit)tracking=null;strip.hidden=true;return;}
  const routes=trackedRoutes(),route=trackedRoute(routes);
  if(!route)tracking=null;
  strip.hidden=!route;
  strip.innerHTML=routeStrip(routes,route,drawer);
  const activeRoute=selectedMachine?null:route;
  const assignments=new Map(machines.map(m=>[m.id,assignment(m.id,current)]));
  const taskFor=machine=>assignments.get(machine.id)??assignment(machine.id,current);
  function card(machine){
    const op=activeRoute?.steps.find(step=>step.machine===machine.id);
    const task=op?{order:byOrder(activeRoute.orderId),operation:op}:taskFor(machine);
    return machineLabel({machine,...task,status:op?{remaining:null}:monitorStatus(machine,current),badge,progress});
  }
  const ids=workshopIds();
  updateOverview({machines,current,filter:workshopFilter,assignments,badge,expanded:drawer||tracking?focusedOverview:overviewExpanded});
  scene?.update(machine=>({html:card(machine),state:machine.runtime,
    task:taskFor(machine).operation?.state,dimmed:route?!route.ids.includes(machine.id):workshopFilter!=='全部'&&machine.runtime!==workshopFilter}),ids,selectedMachine,activeRoute);
  if(scene&&!sceneInterrupted){fallback.replaceChildren();return;}
  if(!sceneFailed&&!sceneInterrupted&&!draftLayout){
    fallback.innerHTML=`<p class="scene-loading" role="status">${icon('layers')}正在加载三维车间…</p>`;
    return;
  }
  const entries=(draftLayout??layout).filter(item=>draftLayout||item.device&&(route?route.ids.includes(item.id):workshopFilter==='全部'||byMachine(item.id)?.runtime===workshopFilter||ids.includes(item.id)));
  fallback.innerHTML=floorPlan(entries,{
    editing:Boolean(draftLayout),selected:layoutSelected,linked:ids,failed:sceneFailed,route:activeRoute,interrupted:sceneInterrupted,
    card:item=>card(byMachine(item.id))
  });
}
function clearOrderFilters(){
  orderLimit=orderChunk;
  stageFilter='all';
  filter='全部';
  orderMetric='all';
  orderCustomer='';
}
function renderOrders(){
  orderPage.hidden=page!=='orders';
  if(orderPage.hidden){boardScrollBeforeReveal=null;return;}
  const active=document.activeElement;
  const focused=orderPage.contains(active)?active:null;
  const scrollLeft=boardScrollBeforeReveal??orderPage.querySelector('.cockpit-scroll')?.scrollLeft??0;
  boardScrollBeforeReveal=null;
  const previousView=orderPage.dataset.view;
  const previousScroll=orderPage.scrollTop;
  orderPage.innerHTML=renderCockpit(current,{
    filter,stageFilter,orderView,orderSort,metric:orderMetric,customer:orderCustomer,offset:orderDateOffset,
    limit:orderLimit,filtersOpen:orderFiltersOpen
  },{selected:drawer==='order'?selectedOrder:null,badge,progress,orderLabel,button,linked});
  orderPage.dataset.view=orderView;
  const scroller=orderPage.querySelector('.cockpit-scroll');
  if(scroller&&previousView===orderView) scroller.scrollLeft=scrollLeft;
  orderPage.scrollTop=previousView===orderView?previousScroll:0;
  fitOrderDrawer();
  updateSteps(orderPage,scroller);
  scroller?.addEventListener('scroll',()=>updateSteps(orderPage,scroller),{passive:true});
  if(focused){
    const next=focused.id?document.getElementById(focused.id):
      [...orderPage.querySelectorAll('button[data-action]')].find(item=>item.dataset.action===focused.dataset.action&&item.dataset.id===focused.dataset.id);
    next?.focus({preventScroll:true});
  }
}
// Reveal the chosen lane inside the board without panning the whole page.
function fitOrderDrawer(){
  const board=orderPage.querySelector('.cockpit-board');
  const selected=board?.querySelector('[data-selected=true]');
  if(!selected||page!=='orders'||!drawer||window.innerWidth<1000)return;
  const scroller=board.parentElement;
  const card=selected.getBoundingClientRect(),viewport=scroller.getBoundingClientRect();
  const offset=Math.min(0,card.left-viewport.left)||Math.max(0,card.right-viewport.right);
  if(offset){
    boardScrollBeforeReveal??=scroller.scrollLeft;
    scroller.scrollLeft+=offset;
  }
}
new ResizeObserver(()=>{
  if(orderPage.hidden)return;
  fitOrderDrawer();
  updateSteps(orderPage,orderPage.querySelector('.cockpit-scroll'));
}).observe(orderPage);
function revealWorkspaceTab(root){
  const tabs=root.querySelector('.work-tabs');
  const active=tabs?.querySelector('[aria-pressed=true]');
  if(!active||tabs.scrollWidth<=tabs.clientWidth)return;
  const box=tabs.getBoundingClientRect(),item=active.getBoundingClientRect();
  if(item.left<box.left||item.right>box.right){
    tabs.scrollLeft+=item.left-box.left+(item.width-box.width)/2;
  }
}
const workspaceSize=new ResizeObserver(entries=>entries.forEach(({target})=>revealWorkspaceTab(target)));
workspaceSize.observe(orderWorkspacePanel);
workspaceSize.observe(document.querySelector('#process'));
function renderOrderWorkspace(){
  const order=byOrder(workspaceOrderId);
  orderWorkspacePanel.hidden=page!=='order-workspace';
  if(orderWorkspacePanel.hidden) return;
  if(!order){
    orderWorkspacePanel.innerHTML=`<p>该订单已不可用。</p>${button('返回订单驾驶舱','order-work-back')}`;
    return;
  }
  const controls={button,badge,progress,orderLabel};
  const editable=custom.some(item=>item.id===order.id);
  const canPlan=editable&&!['register','complete','delivered'].includes(orderStage(order));
  if(orderWorkspaceTab==='plan'&&!showArrangement(order,canPlan)) orderWorkspaceTab='overview';
  orderDrafts.refresh(order.id+'|'+orderWorkspaceTab,orderWorkspace(order,orderWorkspaceTab,{
    ...controls,linked,canPlan,current,gauges:gaugeChoices(engineering),fromQueue:Boolean(queueReturn),canDeliver:editable&&order.lifecycle!=='草稿',canRegisterDelivery:allowed(profile,'deliveries.create'),itemControls:()=>renderOrderItems(order,versions,controls,'technical')
  }));
  revealWorkspaceTab(orderWorkspacePanel);
}
function clearPreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;previewFile=null;}
function showFilePreview(versionId,index){
  const version=versions.find(v=>v.id===versionId),file=version?.files?.[index];
  if(!file)return;
  clearPreview();
  const preview=filePreview(file);
  if(preview.kind==='image'||preview.kind==='pdf')previewUrl=URL.createObjectURL(new Blob([preview.bytes],{type:preview.mime}));
  previewFile={version,file,preview,index};renderProcess();renderDetail();
  if(drawer==='version'||productWorkspace){
    const surface=drawer==='version'?detail:document.querySelector('#process');
    const close=surface.querySelector('[data-action=close-file-preview]');
    const previewPanel=close?.closest('.product-file-preview');
    if(previewPanel){
      const disclosure=previewPanel.closest('details');
      if(disclosure)disclosure.open=true;
      const viewport=previewPanel.closest('.panel-body,.product-workspace');
      previewPanel.scrollIntoView({block:previewPanel.offsetHeight>viewport.clientHeight-32?'start':'nearest'});
    }
    close?.focus({preventScroll:true});
  }
}
function closePreview(){
  const source=previewFile;
  clearPreview();
  if(page==='operator')renderOperator();
  else{renderProcess();renderDetail();}
  const area=page==='operator'?operator:drawer==='version'?detail:document.querySelector('#process');
  const trigger=[...area.querySelectorAll('[data-action=preview-product-file],[data-action=site-preview]')]
    .find(el=>el.dataset.action==='site-preview'?el.dataset.id===source?.index:
      el.dataset.id===source?.version?.id&&Number(el.dataset.fileIndex)===source.index);
  trigger?.focus();
}
function previewMarkup(){
  if(!previewFile)return '';
  const {version,file,preview}=previewFile;
  const content=preview.kind==='text'?`<pre>${escapeHtml(preview.text)}</pre>${preview.truncated?'<p class="muted">仅显示前24,000字符</p>':''}`:preview.kind==='image'?`<img src="${previewUrl}" alt="${escapeHtml(file.name)}">`:preview.kind==='pdf'?`<object data="${previewUrl}" type="application/pdf"><p>浏览器无法显示 PDF，请使用下载功能。</p></object>`:'<p class="muted">该格式暂不支持在线预览，可以下载后使用专业软件查看。</p>';
  return `<section class="product-file-preview"><header><div><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(documentKinds[file.kind]??'附件')} · ${escapeHtml(file.version)} · 工艺 ${escapeHtml(version.version)}</small></div><button class="panel-close" aria-label="关闭文件预览" data-action="close-file-preview">${icon('close')}</button></header>${content}</section>`;
}
function renderProcess(){
  const panel=document.querySelector('#process');
  const openingProduct=productPane.hidden;
  const focus=panel.contains(document.activeElement)?document.activeElement:null;
  const scrollables='.catalog-main,.catalog-directory,.table-wrap,.family-scroll,.product-workspace';
  const positions=[...panel.querySelectorAll(scrollables)].map(node=>[node.scrollLeft,node.scrollTop]);
  const view=productWorkspace?selectedProduct+workspaceTab:approvalQueue?'approval'+(engineeringUI.view.reviewId||''):categorySelection+productView+productSearch;
  renderCatalog(panel);
  if(!panel.hidden&&panel.dataset.view===view){
    panel.querySelectorAll(scrollables).forEach((node,i)=>{if(positions[i])node.scrollTo(...positions[i]);});
  }
  if(openingProduct&&!productPane.hidden){
    // Docking narrows the grid. Keep the filters and selected row visible when they fit.
    const list=panel.querySelector('.catalog-main');
    const chosen=[...list.querySelectorAll('[data-action=select-product]')].find(el=>el.dataset.id===selectedProduct);
    if(chosen&&getComputedStyle(list.querySelector('.catalog-header')).position==='sticky'){
      const top=chosen.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop;
      const bottom=top+chosen.offsetHeight;
      const headerHeight=list.querySelector('.catalog-header').offsetHeight;
      list.scrollTop=bottom<=list.clientHeight?0:Math.max(0,Math.min(bottom-list.clientHeight+12,top-headerHeight-12));
    }
  }
  if(focus&&!panel.hidden&&document.activeElement===document.body&&!surfaces.modalOpen){
    const target=focus.id?document.getElementById(focus.id):
      [...panel.querySelectorAll('button[data-action],input[data-product-select]')].find(el=>
        el.dataset.action===focus.dataset.action&&el.dataset.id===focus.dataset.id&&
        el.dataset.productSelect===focus.dataset.productSelect);
    target?.focus({preventScroll:true});
  }
  panel.dataset.view=panel.hidden?'':view;
}
function renderCatalog(panel){
  if(page!=='process'||productWorkspace||approvalQueue||!productDetailOpen||!catalog.some(p=>p.id===selectedProduct)){
    hideDrawer(productPane);
  }else if(drawer){
    // Keep the product's sections and scroll position while inspecting a version.
    if(!productPane.hidden)productPane.dataset.scroll=productPane.querySelector('.panel-body').scrollTop;
    productPane.hidden=true;
  }
  panel.hidden=page!=='process';if(panel.hidden)return;
  const product=catalog.find(p=>p.id===selectedProduct);
  const {latestOf:legacyVersion,stateOf:legacyState}=versionIndex(versions,catalog);
  const infoOf=productIndex(engineering,catalog,current);
  const stateOf=p=>infoOf(p).drawings.length?(infoOf(p).current?'已发布':infoOf(p).status||'待准备'):legacyState(p);
  const latestOf=p=>infoOf(p).drawings.length?null:legacyVersion(p);
  const categoryLabel=p=>categoryPath(categories,categoryIdFor(p,categories)).map(c=>c.name).join(' / ')||'未分类';
  const samplePositions={'PR-001':[0,0],'PR-005':[1,0],'PR-006':[2,0],'PR-002':[0,1],'PR-003':[1,1],'PR-004':[2,1]};
  const photo=(p,detail=false)=>p.image?`<img class="catalog-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}">`:samplePositions[p.id]?`<span class="catalog-thumb sample-thumb"><img loading="lazy" src="${productSampleUrl}" alt="${escapeHtml(p.name)}演示图" style="left:${-samplePositions[p.id][0]*100}%;top:${-samplePositions[p.id][1]*100}%"><small>演示图</small></span>`:`<span class="catalog-thumb product-placeholder">${icon('image')}<small>暂无产品图片</small></span>`;
  const inspected=drawer==='version'?selectedVersion:null;
  if(approvalQueue&&!productWorkspace){
    panel.innerHTML=renderApprovalQueue(versions,approvalFilter,badge,inspected,{
      state:engineering,catalog,access:documentAccess(profile),view:engineeringUI.view,current});
    return;
  }
  if(productWorkspace&&product){
    const related=versions.filter(v=>resolveProduct(v,catalog)?.id===product.id),latest=latestOf(product),active=related.find(v=>v.id===workspaceVersion)??latest??related.at(-1);
    workspaceVersion=active?.id??null;
    const parent=catalog.find(p=>p.id===product.parentId);
    panel.innerHTML=renderProductWorkspace(product,workspaceTab,{
      engineering,view:engineeringUI.view,machines,info:infoOf(product),access:documentAccess(profile),
      parent,related,latest,active,inspected,category:categoryLabel(product),state:stateOf(product),photo,badge,
      current,productItem,orderLabel,byMachine,documentHistory,documentFilter,
      preview:drawer==='version'?'':previewMarkup()
    });
    revealWorkspaceTab(panel);
    return;
  }
  const context={catalog,categories,categorySelection,infoOf,productCustomer,directoryOpen,collapsed,productSearch,productStatus,
    productMaterial,productSort,productView,selectedProducts,selectedFamily,product,latestOf,stateOf,categoryLabel,photo,badge,
    pending:versions.filter(v=>matchesApproval(v,'pending')).length+
      engineering.plans.filter(p=>matchesApproval({lifecycle:p.status},'pending')).length};
  const visible=filterProducts(context);
  if(productDetailOpen&&!drawer&&productView!=='family'&&!visible.some(p=>p.id===selectedProduct)){
    productDetailOpen=false;
    hideDrawer(productPane);
  }
  if(productDetailOpen&&product&&!drawer){
    const related=versions.filter(v=>resolveProduct(v,catalog)?.id===product.id),orders=current.filter(o=>productItem(o,product)),parent=catalog.find(p=>p.id===product.parentId),children=catalog.filter(p=>p.parentId===product.id),latest=latestOf(product);
    const body=productDrawer(product,{info:infoOf(product),photo,state:stateOf(product),category:categoryLabel(product),latest,related,
      orders,parent,children,family:familyRoot(product,catalog),button,badge,orderLabel,productItem});
    const footer=drawerAction(icon('edit')+'编辑档案','edit-product',product.id)+
      drawerAction('完整详情'+icon('forward'),'open-product-workspace',product.id,true);
    showDrawer(productPane,'产品详情','product',product.id,body,footer,'close-product-detail',product.code||'待补编号');
  }
  panel.innerHTML=renderLibraryPage(visible,{...context,activeId:productDetailOpen?selectedProduct:null});
}
function hideDrawer(panel){
  panel.hidden=true;
  panel.replaceChildren();
}
// Only reveal cards opened by the user. Re-rendering preserves the drawer position.
app.addEventListener('click',event=>{
  const card=event.target.closest('.info-drawer .detail-card > summary')?.parentElement;
  if(!card||card.open)return;
  requestAnimationFrame(()=>{
    if(!card.isConnected||!card.open)return;
    const body=card.closest('.panel-body');
    const viewport=body.getBoundingClientRect();
    const bounds=card.getBoundingClientRect();
    const overflow=bounds.bottom-viewport.bottom+10;
    const roomAbove=bounds.top-viewport.top-10;
    body.scrollTop+=Math.max(0,Math.min(overflow,roomAbove));
  });
});
function showDrawer(panel,title,type,id,body,actions,closeAction='close',reference=id){
  const key=type+':'+id;
  const same=panel.dataset.key===key&&panel.hasChildNodes();
  const hadFocus=panel.contains(document.activeElement);
  const returning=panel.hidden&&same;
  const scrollTop=returning?Number(panel.dataset.scroll||0):panel.querySelector('.panel-body')?.scrollTop;
  const sections=same?[...panel.querySelectorAll('.detail-card')]:[];
  const expanded=new Map(sections.map(section=>[section.dataset.section,section.open]));
  const focusedSection=sections.find(section=>section.contains(document.activeElement))?.dataset.section;
  const review=same?panel.querySelector('#review-note')?.value:undefined;
  panel.dataset.key=key;
  panel.dataset.type=type;
  panel.setAttribute('aria-label',title);
  const content=panelHeader(title,type,closeAction,escapeHtml(reference??''))+`<div class="panel-body">${body}</div>`+
    (actions?`<footer class="panel-foot">${actions}</footer>`:'');
  if(panel===detail)drawerDrafts.refresh(key,content);
  else panel.innerHTML=content;
  const input=panel.querySelector('#review-note');
  if(input&&review!==undefined)input.value=review;
  let focusTarget=panel.querySelector('.panel-close');
  for(const section of panel.querySelectorAll('.detail-card')){
    const key=section.dataset.section;
    if(expanded.has(key))section.open=expanded.get(key);
    if(key===focusedSection)focusTarget=section.querySelector('summary');
  }
  if(input&&review===undefined)input.closest('details').open=true;
  panel.hidden=false;
  if(same)panel.querySelector('.panel-body').scrollTop=scrollTop;
  if((!same||returning||hadFocus)&&!surfaces.modalOpen)focusTarget.focus({preventScroll:true});
}

function renderVersion(version){
  if(!version){
    showDrawer(detail,'工艺版本详情','process',selectedVersion,'<p class="muted">工艺版本不存在，请重新选择产品。</p>');
    return;
  }
  const source=versions.find(v=>v.id===version.sourceVersionId);

  const actions={
    草稿:[['编辑工艺','edit-process'],['提交审核','pv-submit']],
    待审核:[['退回修改','pv-reject'],['审核通过','pv-approve']],
    已退回:[['编辑工艺','edit-process']],
    已审核:[['发布工艺','pv-publish']],
    已发布:[['新建差异版本','fork-process']]
  }[version.lifecycle]??[];
  const body=versionDrawer(version,{source,preview:previewMarkup(),badge});
  const footer=actions.map(([label,action],i)=>drawerAction(label,action,version.id,i===actions.length-1)).join('');
  showDrawer(detail,'工艺版本详情','process',version.id,body,footer,'close',version.version);
}
function renderDetail(){
  if(!drawer){hideDrawer(detail);return;}
  if(drawer==='version'){renderVersion(versions.find(v=>v.id===selectedVersion));return;}
  const order=byOrder(selectedOrder);
  const machine=byMachine(selectedMachine);
  if(drawer==='machine'&&machine){
    const status=monitorStatus(machine,current);
    const body=machineDrawer(machine,{status,badge,orderLabel,progress});
    const footer=(order?drawerAction(icon('order')+'查看订单详情','order',order.id,false):'')+
      drawerAction((machine.kind==='qc'?'检验工位全景':'设备全景监控')+icon('external'),'monitor-open',machine.id,true);
    showDrawer(detail,'设备详情','machine',machine.id,body+shortcut('核对工位状态',machine.id+' 能接下一批吗？'),footer);
    return;
  }
  if(!order){hideDrawer(detail);return;}
  const body=orderDrawer(order,{catalog,versions,report,button,badge,progress,orderLabel,metric});
  const footer=(page==='orders'&&linked(order).length?drawerAction(icon('locate')+'在车间定位','locate',order.id):'')+
    drawerAction('打开完整订单'+icon('forward'),'order-work-open',order.id,true);
  showDrawer(detail,'订单详情','order',order.id,shortcut('解释可交付量','这单还能交付多少件？')+body,footer);
}
function dismissDrawer(){
  clearPreview();
  if(tracking&&page==='workshop'&&(drawer==='machine'||innerWidth<=900)){returnToRoute();return;}
  if(drawer==='version'&&selectedOrder) resumeOrder(selectedOrder);
  else closeDrawer();
}
function closeProductPane(){
  productDetailOpen=false;
  renderProcess();
  const cards=document.querySelectorAll('#process [data-action=select-product]');
  [...cards].find(card=>card.dataset.id===selectedProduct)?.focus({preventScroll:true});
}
function operatorTasks(){
  const tasks=shopTasks(current,new Set(custom.map(order=>order.id)),demoOrder,report);
  // On the shop floor an operator can preview their own released work package
  // without also receiving access to original files across the product library.
  if(!allowed(profile,'tasks.report')||allowed(profile,'documents.read'))return tasks;
  return tasks.map(task=>{
    if(taskOwner(task.op)!==siteActor||!task.batch.packageId)return task;
    const batch=projectBatch(engineering,task.item,task.batch,{read:true,download:false},machines);
    return {...task,batch,op:batch.operations[task.index]};
  });
}
function readResourceTask(id,replace){
  const task=operatorTasks().find(t=>t.op.taskId===id);
  if(!task?.editable||task.group!==(replace?'active':'ready')||taskOwner(task.op)!==siteActor||
    !liveRequirements(task.op).length||monitorVisit)throw new Error('任务、操作者或资源状态已变化，请重新核对。');
  return {task,actor:siteActor};
}
async function saveUsage(taskId,fields,replace){
  let key;
  await writeOrder('tasks.report',()=>{
    const {task,actor}=readResourceTask(taskId,replace);
    const {order,item,batch,index,op}=task;
    key=task.key;
    if(actor!==fields.actor||op.done!==Number(fields.done)||op.state!==fields.state)throw new Error('开工信息已更新。');
    const rows=pickedAssets(engineering,op,fields);
    if(replace)return updateOrderBatch(order.id,item.id,batch.id,target=>({
      updated:exchange(engineering,current,target,target.operations[index],rows,profile,actor,fields.reason),
      action:'更换实物',note:actor+' · '+fields.reason
    }));
    return advanceTask({id:order.id,item:item.id,batch:batch.id,step:index,state:op.state,done:op.done},null,actor,rows);
  });
  if(!replace){
    if(!siteSelected)siteScroll=operator.scrollTop;
    clearPreview();siteSelected=key;
    if(siteGroup==='ready')siteGroup='active';
    operator.scrollTop=0;
  }
  siteNotice=replace?'已更新实物，历史领用仍保留':'工序已开工，实物与用料已登记';
}
function renderOperator(){
  operator.hidden=page!=='operator';
  if(operator.hidden) return;
  const done=operator.querySelector('.site-done');
  if(done)siteDoneOpen=done.open;
  taskDrafts.refresh(siteActor+'|'+siteSelected,renderOperatorWorkspace({tasks:operatorTasks(),machines,
    canReport:allowed(profile,'tasks.report'),canReset:allowed(profile,'demo.reset'),canChooseActor:profile.id==='admin',
    actor:siteActor,station:siteStation,query:siteQuery,selected:siteSelected,report,monitorVisit,
    group:siteGroup,notice:siteNotice,preview:previewMarkup(),doneOpen:siteDoneOpen}));
  refreshBalance(operator.querySelector('.site-report'));
}
function render(){
  products.innerHTML=[...new Set(catalog.map(v=>productLabel(v,catalog)))].map(name=>`<option value="${escapeHtml(name)}"></option>`).join('');
  applyTheme();
  document.body.dataset.editing=String(Boolean(draftLayout));
  app.querySelector('.layout-entry').disabled=Boolean(draftLayout);
  app.querySelector('.ask-launch').disabled=Boolean(draftLayout);
  document.body.dataset.page=page;
  brand.disabled=page==='workshop';
  brand.title='MiniMOM'+(appVersion?' V'+appVersion:'')+(brand.disabled?'':' · 返回车间');
  brand.setAttribute('aria-label',brand.disabled?'MiniMOM':'MiniMOM，返回车间');
  scene?.setActive(page==='workshop');
  document.body.dataset.detail=String(Boolean(drawer||draftLayout));
  document.body.dataset.scene=sceneStatus();
  for(const b of app.querySelectorAll('.top nav button,.tools :is([data-action=angle],[data-action=top],[data-action=pan])')) b.setAttribute('aria-pressed',String(b.dataset.action==='pan'?pan:[['order-workspace','quality'].includes(page)?'orders':page==='monitor'?'workshop':page,camera].includes(b.dataset.action)));
  personnel.render();
  const resourcePanel=app.querySelector('#resources');
  resourcePanel.hidden=page!=='resources';
  const resource=resourcePanel.hidden?null:engineeringUI.resources.render(resourcePanel);
  if(resource)showDrawer(resourcePane,'资源详情','layers',resource.id,resource.body,resource.footer,'eng-spec-close',resource.code);
  else hideDrawer(resourcePane);
  renderWorkshop(); renderDetail(); renderOrders(); renderQualityQueue(); renderOrderWorkspace(); renderProcess(); renderOperator(); renderLayoutEditor(); renderMonitorPage();
  if(page==='workshop')ensureScene();
}
function search(){
  const term=query.value.trim().toUpperCase();
  if(!term){results.replaceChildren();results.hidden=true;return;}
  results.innerHTML=searchResults(term,{current,machines,catalog,linked,resources:searchSpecs(engineering,term),infoOf:productIndex(engineering,catalog,current)});
  if(isQuestion(term))results.insertAdjacentHTML('afterbegin',shortcut('向助手提问',query.value.trim()));
  results.hidden=false;
}
function closeDrawer(){
  tracking=null;
  const versionId=drawer==='version'?selectedVersion:null;
  const quickOrder=page==='order-workspace'&&drawer==='order';
  const orderId=page==='orders'?selectedOrder:null;
  clearPreview();drawer=null; selectedOrder=page==='order-workspace'?workspaceOrderId:null; selectedMachine=null;
  if(page==='workshop') scene?.restore(camera);
  render();
  if(orderId) [...orderPage.querySelectorAll('button[data-action=order]')].find(item=>item.dataset.id===orderId)?.focus({preventScroll:true});
  if(quickOrder){
    const target=orderWorkspacePanel.querySelector('button[data-action=order]')??orderWorkspacePanel.querySelector('.work-tabs [aria-pressed=true]');
    target?.focus({preventScroll:true});
  }
  if(versionId){
    const target=[...app.querySelectorAll('[data-action=view-process]')].find(el=>el.dataset.id===versionId);
    (target??app.querySelector('.work-counts [aria-pressed=true],.work-tabs [aria-pressed=true]'))?.focus({preventScroll:true});
  }
}
app.querySelector('.search-wrap').addEventListener('keydown',event=>{
  if(event.isComposing||!['ArrowDown','ArrowUp'].includes(event.key))return;
  if(results.hidden)search();
  const matches=[...results.querySelectorAll('button')];
  if(!matches.length)return;
  event.preventDefault();
  const index=matches.indexOf(document.activeElement);
  const next=event.key==='ArrowDown'?index+1:index<0?matches.length-1:index-1;
  (matches[next]??query).focus();
});
app.querySelector('.search-wrap').addEventListener('focusout',event=>{
  if(!event.currentTarget.contains(event.relatedTarget))results.hidden=true;
});
query.addEventListener('input',search);
query.addEventListener('focus',search);
app.querySelector('.search').addEventListener('submit',e=>{
  e.preventDefault();
  if(isQuestion(query.value)){
    const question=query.value;query.value='';results.hidden=true;results.replaceChildren();assistant.open(question);return;
  }
  search();results.querySelector('button')?.click();
});
function showPendingField(input,message){
  const section=input.closest('.order-item-panel,.order-preparation');
  const alert=section.querySelector('.fulfillment-error,#workflow-error');
  if(alert)alert.textContent=message;
  const details=input.closest('details');
  if(details)details.open=true;
  input.focus();input.scrollIntoView({block:'nearest'});
  input.addEventListener('input',()=>{if(alert?.textContent===message)alert.textContent='';},{once:true});
}
function confirmDrawerExit(leave){
  if(drawer!=='order'||!drawerDrafts.changed())return false;
  surfaces.confirmDiscard('订单详情中有未保存的工艺选择或分批数量，离开后会丢失这些修改。',()=>{
    drawerDrafts.reset();leave();
  });
  return true;
}
function confirmReviewExit(leave){
  if(drawer!=='version')return false;
  const note=detail.querySelector('#review-note');
  if(!note?.value.trim())return false;
  surfaces.confirmDiscard('审核意见尚未提交，离开此版本将丢失已填写的意见。',()=>{
    note.value='';
    leave();
  });
  return true;
}
function inspectVersion(id){
  clearPreview();
  if(productWorkspace)workspaceVersion=id;
  selectedVersion=id;
  drawer='version';
  render();
}
document.addEventListener('click',async e=>{
  if(e.target.closest('#results [data-ask]'))query.value='';
  if(e.target.closest('[data-ask]')||!e.target.closest('.search-wrap')) results.hidden=true;
  if(!settingsPanel.hidden&&!e.target.closest('.scene-settings,[data-action=scene-settings]'))showSettings(false,false);
  const control=e.target.closest('[data-action]')??e.target.closest('[data-member]')?.querySelector('.pm-name')??
    e.target.closest('.work-selectable')?.querySelector('[data-action=view-process]')??
    (e.target.closest('input')?null:e.target.closest('.catalog-list tbody tr')?.querySelector('[data-action=select-product]'));
  if(!control) return;
  const {action,id}=control.dataset;
  results.hidden=true;
  if(action.startsWith('account')||action.startsWith('people-')){
    try{await personnel.click(control);}catch(error){surfaces.notify(error.message,true);}
    return;
  }
  if(commandRights[action]&&!allowed(profile,commandRights[action])){
    surfaces.notify('当前账号没有此项操作权限。',true);return;
  }
  const leavesQueue=action==='approval-filter'&&drawer==='version'&&
    !versions.some(v=>v.id===selectedVersion&&matchesApproval(v,id));
  const leavesVersion=leavesQueue||(action==='view-process'&&id!==selectedVersion)||
    ['close','workshop','orders','process','resources','eng-resource-search','operator','close-approval-queue','close-product-workspace',
      'order','operator-order','order-product','locate','locate-machine','machine','order-work-open','route-exit','route-detail',
      'order-work-back','quality-queue','select-product','select-category','view-family','open-approval-queue','open-product-workspace',
      'new-process','fork-process','choose-template','edit-product','derive-product','product-order'].includes(action);
  if(leavesVersion&&confirmReviewExit(()=>control.click()))return;
  if((leavesVersion||['layout-edit','item-process','order-process','order-template','edit-order'].includes(action))&&
    confirmDrawerExit(()=>control.click()))return;
  if(page==='operator'&&(leavesVersion||action==='site-back')&&taskDrafts.changed()){
    surfaces.confirmDiscard('任务中还有未提交的报工或交接内容，离开后将丢失这些修改。',()=>{
      taskDrafts.reset();control.click();
    });
    return;
  }
  if(page==='order-workspace'&&(leavesVersion||['item-process','edit-order'].includes(action)||action==='order-work-tab'&&id!==orderWorkspaceTab)
      &&orderDrafts.changed()){
    surfaces.confirmDiscard('当前订单还有未保存的填写内容，离开后这些修改将丢失。',()=>{
      orderDrafts.reset();
      control.click();
    });
    return;
  }
  if(action.startsWith('eng-')){
    try{await engineeringUI.click(control);}catch(error){surfaces.notify(error.message,true);}
    return;
  }
  if(action==='monitor-task'){visitMonitorTask(id,control);return;}
  if(action==='site-back'&&monitorVisit){
    clearPreview();page='monitor';render();return;
  }
  if(action==='monitor-open'){showMonitor(id);return;}
  if(action==='monitor-back'){returnFromMonitor();return;}
  if(action.startsWith('monitor-')){monitorPage?.click(control);return;}
  if(action==='theme'){
    theme=theme==='light'?'dark':'light';
    if(!savePreference('workshop-theme',theme))surfaces.notify('当前主题仅在本页生效。',true);
    applyTheme();return;
  }
  if(action==='showcase'&&scene&&!draftLayout&&page==='workshop'){
    showSettings(false,false);showcase.enter();return;
  }
  if(action==='route-exit'){closeDrawer();return;}
  if(action==='route-detail'&&tracking){
    if(drawer)returnToRoute();
    else openOrder(tracking.id);
    return;
  }
  if(action==='workshop-filter'){
    workshopFilter=id;
    renderWorkshop();
    [...app.querySelectorAll('[data-action=workshop-filter]')].find(el=>el.dataset.id===id)?.focus({preventScroll:true});
    return;
  }
  if(action==='toggle-overview'){
    if(drawer||tracking)focusedOverview=!focusedOverview;
    else overviewExpanded=!overviewExpanded;
    renderWorkshop();return;
  }
  if(action==='scene-settings'||action==='close-settings'){showSettings(settingsPanel.hidden);return;}
  if(action==='scene-retry'){
    if(scene||scenePromise)return;
    sceneFailed=false;document.querySelector('#world').replaceChildren();render();return;
  }
  if(action==='layout-pane'){
    layoutPane=layoutPane===id?'':id;renderLayoutEditor();
    app.querySelector('[data-action=layout-pane][data-id="'+id+'"]')?.focus({preventScroll:true});
    return;
  }
  if(draftLayout&&['layout-copy','layout-rotate-left','layout-rotate-right','layout-undo','layout-redo'].includes(action)&&!applyLayoutFields())return;
  if(action==='layout-edit'){if(!draftLayout)beginLayout();return;}
  if(action==='layout-element'){selectElement(id);return;}
  if(action==='layout-save'){endLayout(true);return;}
  if(action==='layout-cancel'){exitLayout();return;}
  if(action==='layout-reset'){
    if(!await surfaces.confirmAction('恢复初始布局？','已被订单或工艺引用的设备会保留。恢复后仍可撤销，保存布局后才会写入本地。','恢复布局'))return;
    if(!applyLayoutFields())return;
    const initial=defaultLayout();
    const referenced=draftLayout.filter(i=>i.device&&referencedDevice(i.id,current,versions)&&!initial.some(d=>d.id===i.id));
    changeLayout([...initial,...referenced],initial[0].id);return;
  }
  if(action==='layout-undo'){historyLayout(true);return;}
  if(action==='layout-redo'){historyLayout(false);return;}
  if(action==='layout-snap'){snapLayout=!snapLayout;renderLayoutEditor();return;}
  if(action==='add-model'){addModel(id);return;}
  if(action==='layout-copy'){const item=draftLayout.find(i=>i.id===layoutSelected);if(item)addModel(item.type,[item.x+1.2,item.z+1.2],item);return;}
  if(action==='layout-remove'){
    if(referencedDevice(layoutSelected,current,versions))return;
    if(!applyLayoutFields())return;
    const next=draftLayout.filter(i=>i.id!==layoutSelected);changeLayout(next,next[0]?.id??null);return;
  }
  if(action.startsWith('layout-rotate-')){
    changeLayout(draftLayout.map(item=>item.id!==layoutSelected?item:{...item,angle:(item.angle+(action.endsWith('left')?15:-15))%360}));
    return;
  }
  if(['workshop','orders','process','resources','operator'].includes(action)) navigate(action);
  if(action==='order-product'){if(draftLayout)return;clearPreview();page='process';selectedProduct=id;productWorkspace=true;approvalQueue=false;workspaceTab='overview';workspaceVersion=byOrder(selectedOrder)?.processVersionId??null;drawer=null;selectedOrder=null;render();return;}
  if(action==='order'||action==='locate') openOrder(id,action==='locate');
  if(action==='quality-queue'){
    if(draftLayout)return;
    queueState={filter:'all',query:'',origin:page==='workshop'?'workshop':'orders'};
    navigate('quality');queuePanel.scrollTop=0;queuePanel.querySelector('h1').focus();return;
  }
  if(action==='queue-back'){navigate(queueState.origin);return;}
  if(action==='queue-filter'||action==='queue-reset'){
    queueState.filter=action==='queue-reset'?'all':id;
    if(action==='queue-reset')queueState.query='';
    renderQualityQueue();
    queuePanel.querySelector('[data-action=queue-filter][aria-pressed=true]').focus({preventScroll:true});
    return;
  }
  if(action==='queue-open'){openOrderWorkspace(id,{...control.dataset,scroll:queuePanel.scrollTop});return;}
  if(action==='order-work-open'){openOrderWorkspace(id);return;}
  if(action==='order-work-back'){returnToCockpit();return;}
  if(action==='order-work-tab'){
    if(id===orderWorkspaceTab)return;
    orderWorkspaceTab=id;renderOrderWorkspace();
    orderWorkspacePanel.scrollTop=0;
    orderWorkspacePanel.querySelector('.work-tabs [aria-pressed=true]')?.focus();
    return;
  }
  if(action==='machine'||action==='locate-machine') openMachine(id,action==='locate-machine');
  if(action==='order-metric'){orderLimit=orderChunk;orderMetric=orderMetric===id?'all':id;renderOrders();}
  if(action==='step-scroll'){
    const scroller=orderPage.querySelector('.cockpit-scroll');
    if(!scroller)return;
    const lane=[...scroller.querySelectorAll('.cockpit-lane')].find(item=>item.offsetWidth);
    const step=lane?lane.getBoundingClientRect().width+10:Math.max(150,scroller.clientWidth*.6);
    scroller.scrollBy({left:step*(id==='prev'?-1:1),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    return;
  }
  if(action==='order-due'){
    orderDateOffset=Number(id)-localDay();
    renderOrders();
    const track=orderPage.querySelector('.cockpit-date-wrap');
    if(track){
      track.scrollLeft=track.querySelector('.cockpit-date-track').clientWidth*3/14;
      track.focus({preventScroll:true});
    }
    return;
  }
  if(action==='order-date'){orderDateOffset=id==='today'?0:orderDateOffset+(id==='prev'?-7:7);renderOrders();}
  if(action==='order-view'){orderViewChosen=true;orderView=id;renderOrders();}
  if(action==='more-orders'){
    const region=e.target.closest('.cockpit-lane, .cockpit-scroll');
    const first=region?.querySelectorAll('[data-action=order]:is(.cockpit-card-main,tr,.cockpit-date-row)').length;
    const lane=region?.dataset.stage;
    orderLimit+=orderChunk;renderOrders();
    if(lane)orderPage.querySelectorAll('[data-stage="'+lane+'"] .cockpit-card-main')[first]?.focus({preventScroll:true});
    else orderPage.querySelectorAll('.cockpit-table tbody tr td:first-child button,.cockpit-date-row button:first-child')[Number(id)]?.focus({preventScroll:true});
    return;
  }
  if(action==='toggle-order-filters'){orderFiltersOpen=!orderFiltersOpen;renderOrders();return;}
  if(action==='clear-order-filters'){clearOrderFilters();renderOrders();orderPage.querySelector('#cockpit-stage')?.focus();}
  if(action==='close'){dismissDrawer();return;}
  if(action==='pan'){pan=!pan;scene?.setPan(pan);render();}
  if(action==='new-order'){editOrder();return;}
  if(action==='add-order-item'){
    const rows=document.querySelector('#order-item-rows');
    rows.insertAdjacentHTML('beforeend',orderItemRow());
    rows.lastElementChild.querySelector('input').focus();
  }
  if(action==='remove-order-item'){
    const row=control.closest('.order-item-fields');
    const target=row.nextElementSibling??row.previousElementSibling??row;
    if(target!==row)row.remove();
    target.querySelector('[name=product]').focus();
  }
  if(['bind-item','plan-item','release-whole','release-batch'].includes(action)){
    const section=control.closest('[data-item]');
    const inDrawer=detail.contains(section),drafts=inDrawer?drawerDrafts:orderDrafts;
    const orderId=inDrawer?selectedOrder:workspaceOrderId;
    const itemId=section.dataset.item,versionField=section.querySelector('[data-item-version]'),versionId=versionField?.value;
    const plan=section.querySelector('[data-item-plan]');
    if(action!=='bind-item'&&versionField&&drafts.edited(versionField)){
      showPendingField(versionField,'工艺选择有变更，请先关联工艺或恢复原版本。');return;
    }
    if(action.startsWith('release-')&&plan&&drafts.edited(plan)){
      showPendingField(plan,'分批数量有变更，请先保存批次或恢复原数量。');return;
    }
    const surface=section.closest('.panel-body,#order-workspace');
    const portions=section.querySelector('[data-item-plan]')?.value,scrollTop=surface.scrollTop;
    control.disabled=true;
    try{
      await writeOrder(commandRights[action],()=>{
        const order=custom.find(entry=>entry.id===orderId);
        if(order?.lifecycle==='草稿') throw new Error('请先登记订单。');
        const next=changeOrderItem(order,itemId,item=>{
          if(action==='bind-item'&&item.requirement)throw new Error('请从受控资料中选择本批次的生产依据。');
          if(action==='bind-item') return bindItemVersion(identify(item,catalog),versions.find(v=>v.id===versionId));
          if(action==='plan-item') return splitItem(item,portions);
          if(item.requirement){
            if(action==='release-whole'&&item.batches.length)throw new Error('已安排分批，请从批次行下达。');
            const line=action==='release-whole'?splitItem(item,String(item.quantity)):item;
            const target=action==='release-whole'?line.batches[0].id:id;
            return dispatchBatch(engineering,line,target,control.dataset.expected,current,machines,profile);
          }
          if(action==='release-batch') return releaseItemBatch(item,id,current);
          if(item.batches.length) throw new Error('批次已安排，请从批次列表下达。');
          const plan=planItemBatches(item,String(item.quantity));
          return releaseItemBatch(plan,plan.batches[0].id,current);
        });
        const label={ 'bind-item':'关联工艺版本','plan-item':'安排批次','release-whole':'下达整批','release-batch':'下达批次' }[action];
        return {order:{...next,history:appendHistory(order,label,next.items.find(item=>item.id===itemId).name)}};
      });
      drafts.accept(control);
      render();
      if(selectedOrder===orderId&&surface.isConnected) surface.scrollTop=scrollTop;
      surfaces.notify('订单明细已更新');
    }catch(error){
      const errorBox=section.querySelector('.fulfillment-error')??section.closest('#detail,#order-workspace')?.querySelector('#workflow-error');
      if(errorBox){errorBox.textContent=error.message;errorBox.scrollIntoView({block:'nearest'});}
    }finally{control.disabled=false;}
    return;
  }
  if(action==='open-approval-queue'){engineeringUI.view.reviewId=null;approvalQueue=true;productWorkspace=false;clearPreview();drawer=null;render();return;}
  if(action==='approval-filter'){
    approvalFilter=id;
    if(leavesQueue)closeDrawer();else renderProcess();
    app.querySelector('.work-counts [aria-pressed=true]')?.focus();
    return;
  }
  if(action==='product-order'){const p=catalog.find(p=>p.id===id);if(p)editOrder(null,{name:p.name,productId:p.id});return;}
  if(action==='open-product-workspace'){showProduct(id);return;}
  if(action==='close-product-workspace'||action==='close-approval-queue'){
    productWorkspace=false;approvalQueue=false;productDetailOpen=false;drawer=null;clearPreview();render();
    const target=action==='close-approval-queue'
      ?app.querySelector('[data-action=open-approval-queue]')
      :[...app.querySelectorAll('#process [data-action=select-product]')].find(el=>el.dataset.id===selectedProduct);
    target?.focus({preventScroll:true});
    return;
  }
  if(action==='workspace-tab'||action==='document-filter'){
    const tab=action==='workspace-tab';
    if(tab)workspaceTab=id;else documentFilter=id;
    clearPreview();renderProcess();
    app.querySelector(tab?'.work-tabs [data-action=workspace-tab][aria-pressed=true]':'.work-filters [aria-pressed=true]')?.focus();
    return;
  }
  if(action==='preview-product-file'){showFilePreview(id,Number(control.dataset.fileIndex));return;}
  if(action==='download-product-file'){const file=versions.find(v=>v.id===id)?.files?.[Number(control.dataset.fileIndex)];if(file)downloadFile(file);return;}
  if(action==='close-file-preview'){closePreview();return;}
  if(action==='select-category'){directoryOpen=false;categorySelection=id;productDetailOpen=false;selectedProducts.clear();drawer=null;render();return;}
  if(action==='toggle-directory'){
    directoryOpen=!directoryOpen;
    control.setAttribute('aria-expanded',String(directoryOpen));
    return;
  }
  if(action==='clear-product-filters'||action==='all-products'){
    if(action==='all-products')categorySelection='all';
    productSearch='';productMaterial='全部';productStatus='全部';selectedProducts.clear();
    renderProcess();app.querySelector('#product-search')?.focus({preventScroll:true});return;
  }
  if(action==='toggle-category'){if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);renderProcess();return;}
  if(action==='new-category'||action==='edit-category'){
    const category=action==='edit-category'?categories.find(c=>c.id===id):null;
    surfaces.openEditor(category?'编辑分类':'新增分类','category',categoryEditor(categories,category,categories.find(c=>c.id===categorySelection)?.id));
    return;
  }
  if(action==='product-view'){productView=id;selectedProducts.clear();renderProcess();return;}
  if(action==='view-family'){
    const target=catalog.find(p=>p.id===id);if(!target)return;
    productWorkspace=false;drawer=null;clearPreview();selectedFamily=familyRoot(target,catalog)?.id;selectedProduct=id;productView='family';productDetailOpen=true;
    categorySelection=target.categoryId??'uncategorized';productSearch='';productStatus='全部';productMaterial='全部';productCustomer='全部';selectedProducts.clear();
    categoryPath(categories,target.categoryId).forEach(c=>collapsed.delete(c.id));render();return;
  }
  if(action==='close-product-detail'){closeProductPane();return;}
  if(action==='clear-products'){selectedProducts.clear();renderProcess();return;}
  if(action==='batch-move'){
    const target=document.querySelector('#batch-category').value||null;
    const next=catalog.map(p=>selectedProducts.has(p.id)?{...p,categoryId:target,category:categories.find(c=>c.id===target)?.name??''}:p);
    if(control.disabled)return;
    control.disabled=true;
    try{
      await business.products.save(next);catalog=next;
      selectedProducts.clear();renderProcess();surfaces.notify('产品分类已更新');
    }catch(error){surfaces.notify(error.message,true);}
    finally{control.disabled=false;}
    return;
  }
  if(action==='select-product'){selectedProduct=id;selectedFamily=familyRoot(catalog.find(p=>p.id===id),catalog)?.id??null;productDetailOpen=true;drawer=null;render();}
  if(action==='toggle-product'){if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);render();}

  if(['new-product','edit-product','derive-product'].includes(action)){
    const product=action==='edit-product'?catalog.find(p=>p.id===id):null;
    const parent=action==='derive-product'?catalog.find(p=>p.id===id):catalog.find(p=>p.id===product?.parentId);
    const title=product?'编辑产品':parent?'新增衍生产品':'新增产品';
    surfaces.openEditor(title,'product',productEditor(product,parent,categories,categories.find(c=>c.id===categorySelection)?.id));
    return;
  }

  if(action==='choose-template'||action==='order-template'){
    const target=action==='order-template'?byOrder(id):catalog.find(p=>p.id===id);
    if(target)chooseTemplate(target);
    return;
  }
  if(['new-process','order-process','item-process'].includes(action)){
    const selected=action==='new-process'?null:byOrder(selectedOrder);
    const requested=action==='item-process'?selected?.items?.find(item=>item.id===id):selected;
    const target=requested?resolveProduct(requested,catalog):catalog.find(p=>p.id===id);
    if(requested&&!target){surfaces.notify('请先核对该明细的产品编号。',true);return;}
    const template=target?.parentId&&versions.findLast(v=>v.productId===target.parentId&&v.lifecycle==='已发布');
    const targetName=target?.name??'',productId=target?.id;
    editProcess(template?processTemplate(template,targetName,versions,{productId}):
      {name:targetName,productId,version:nextProcessVersion(targetName,versions,productId),operations:[],files:[]});
    return;
  }
  if(action==='view-process'){inspectVersion(id);return;}
  if(action==='edit-process'){
    const version=versions.find(v=>v.id===selectedVersion&&['草稿','已退回'].includes(v.lifecycle));
    if(version)editProcess(version);
    return;
  }
  if(action==='fork-process'){
    const source=versions.find(v=>v.id===id);
    editProcess(processTemplate(source,source.name,versions,{copyFiles:true,productId:source.productId}));
    return;
  }
  if(action.startsWith('pv-')){
    if(control.disabled||detail.getAttribute('aria-busy')==='true')return;
    detail.setAttribute('aria-busy','true');
    control.disabled=true;
    try{
      const note=document.querySelector('#review-note')?.value.trim()??'';
      versions=await business.products.transition(versions,id,action.slice(3),note,catalog);
      if(action==='pv-publish'&&selectedOrder) resumeOrder(selectedOrder);else render();
      surfaces.notify('工艺状态已更新');
    }catch(error){
      const box=detail.querySelector('#workflow-error');
      const review=detail.querySelector('#review-note');
      if(review&&!review.value.trim()){
        review.closest('details').open=true;
        review.focus();
      }
      if(box){box.textContent=error.message;box.scrollIntoView({block:'nearest'});}
      else surfaces.notify(error.message,true);
    }finally{detail.removeAttribute('aria-busy');control.disabled=false;}
    return;
  }
  if(action==='bind-process'){
    const versionId=detail.querySelector('#version-choice').value;
    try{
      await writeOrder('orders.plan',()=>({order:bindVersion(identify(custom.find(order=>order.id===id),catalog),versions.find(v=>v.id===versionId))}));
      drawerDrafts.accept(control);
      openOrder(id);
    }catch(error){document.querySelector('#workflow-error').textContent=error.message;}
  }
  if(action==='edit-order'&&byOrder(selectedOrder)?.lifecycle!=='已发布'){
    const order=byOrder(selectedOrder);
    if(order.items?.some(i=>i.changes?.length||i.batches.some(b=>b.lock))){
      surfaces.notify('此单已有用版记录，请在批次区核对范围或通过返单新建。',true);return;
    }
    editOrder(order);return;
  }
  if(action==='add-operation'){
    const rows=document.querySelector('#route-editor');
    rows.insertAdjacentHTML('beforeend',operationRow());
    rows.lastElementChild.querySelector('input').focus();
    return;
  }
  if(['move-op-up','move-op-down','remove-operation'].includes(action)){
    const row=control.closest('.form-op');
    const previous=row.previousElementSibling,next=row.nextElementSibling;
    let target=row;
    if(action==='remove-operation'&&(previous||next)){
      target=next??previous;
      row.remove();
    }else if(action==='move-op-up'&&previous)previous.before(row);
    else if(action==='move-op-down'&&next)next.after(row);
    target.querySelector('input').focus();
    return;
  }
  if(action==='download'){
    const order=byOrder(selectedOrder);
    const item=order?.items?.find(item=>item.id===control.closest('[data-item]')?.dataset.item);
    const source=drawer==='version'&&detail.contains(control)?versions.find(v=>v.id===selectedVersion):item??order;
    const file=source&&filesFor(source)[Number(id)];
    if(file) downloadFile(file);
  }
  if(action==='operator-order'){if(draftLayout)return;approvalQueue=false;productWorkspace=false;clearPreview();page='orders';clearOrderFilters();openOrder(id);}
  if(action==='publish'){
    const choice=detail.querySelector('#version-choice');
    if(drawerDrafts.edited(choice)){showPendingField(choice,'工艺选择有变更，请先关联工艺或恢复原版本。');return;}
    try{
      await writeOrder(commandRights[action],()=>{
        const target=custom.find(order=>order.id===id);
        if(!target||target.lifecycle==='已发布'||!versions.some(v=>v.id===target.processVersionId&&sameProduct(v,identify(target,catalog))&&v.lifecycle==='已发布')){
          throw new Error('请先关联同产品已审核发布的工艺版本。');
        }
        return {order:transition({...target,lifecycle:'已登记'},action,'',current)};
      });
      clearOrderFilters();openOrder(id);
    }catch(error){document.querySelector('#workflow-error').textContent=error.message;}
  }
  if(action==='add-inspection-row'){
    const rows=control.closest('form').querySelector('.inspection-measurements>div');
    rows.insertAdjacentHTML('beforeend',measurementRow({},gaugeChoices(engineering)));
    rows.lastElementChild.querySelector('[name=measureItem]').focus();
    return;
  }
  if(action==='remove-inspection-row'){
    const form=control.closest('form');
    control.closest('.inspection-measurement').remove();
    form.querySelector('[data-action=add-inspection-row]').focus();
    return;
  }
  if(action==='download-inspection'){
    const {id,item,batch,report}=control.dataset;
    const target=byOrder(id)?.items?.find(line=>line.id===item)?.batches.find(entry=>entry.id===batch);
    const attachment=target?.reports?.[Number(report)]?.details?.attachment;
    if(attachment) downloadFile(attachment);
    return;
  }
  if(action==='site-clear'||action==='site-group'){
    if(action==='site-clear'){siteStation='';siteQuery='';siteGroup='all';}
    else siteGroup=siteGroup===id?'all':id;
    siteNotice='';siteSelected='';clearPreview();renderOperator();operator.scrollTop=0;
    if(action==='site-clear')operator.querySelector('#site-query')?.focus();
    else [...operator.querySelectorAll('.site-buckets button')].find(item=>item.dataset.id===id)?.focus({preventScroll:true});
    return;
  }
  if(['site-open','site-docs','site-back'].includes(action)){
    const back=action==='site-back',previous=siteSelected;
    if(!back)siteScroll=operator.scrollTop;
    clearPreview();siteNotice='';siteSelected=back?'':id;renderOperator();operator.scrollTop=back?siteScroll:0;
    if(action==='site-docs')operator.querySelector('#site-documents')?.focus();
    else if(back){
      const card=[...operator.querySelectorAll('[data-action=site-open]')].find(button=>button.dataset.id===previous);
      if(card?.closest('details'))card.closest('details').open=true;
      card?.focus();
    }else operator.querySelector('#site-task-title')?.focus({preventScroll:true});
    return;
  }
  if(action==='site-quantity'){
    const form=control.closest('form'),input=form.elements.quantity;
    const value=input.valueAsNumber;
    const min=Number(input.min),max=Number(input.max);
    input.value=id==='max'?max:Math.min(max,Math.max(min,Number.isFinite(value)?Math.floor(value)+Number(id):min));
    refreshBalance(form);
    return;
  }
  if(action==='site-preview'||action==='site-download'){
    const task=operatorTasks().find(entry=>entry.key===siteSelected);
    const list=task?workFiles(task):[];
    const file=task?.batch.packageId?list.find(f=>f.revisionId===id):list[Number(id)];
    if(!file)return;
    if(action==='site-download'){if(file.download!==false)downloadFile(file);return;}
    clearPreview();
    const preview=filePreview(file);
    if(preview.kind==='image'||preview.kind==='pdf')previewUrl=URL.createObjectURL(new Blob([preview.bytes],{type:preview.mime}));
    previewFile={version:{version:basisFor(task.item,task.batch,task.op).route??'未登记'},file,preview,index:id};
    renderOperator();
    operator.querySelector('.product-file-preview')?.scrollIntoView({block:'nearest'});
    operator.querySelector('[data-action=close-file-preview]')?.focus({preventScroll:true});
    return;
  }
  if(['production-task','claim','reset-report'].includes(action)){
    if(control.disabled)return;
    if(action==='reset-report'&&!await surfaces.confirmAction('重置终检演示','仅重置预置订单 MO-0248 的本次终检数据。','确认重置'))return;
    const actor=siteActor;
    const starting=action==='claim'||(action==='production-task'&&control.dataset.state!=='执行中');
    const taskKey=action==='claim'?id:control.dataset.taskKey;
    const pendingTask=action==='production-task'&&operatorTasks().find(t=>t.key===taskKey);
    if(starting&&pendingTask&&liveRequirements(pendingTask.op).length){
      try{await engineeringUI.click({dataset:{action:'eng-acquire',id:pendingTask.op.taskId}});}
      catch(error){surfaces.notify(error.message,true);}
      return;
    }
    control.disabled=true;
    try{
      await writeOrder(commandRights[action],()=>{
        if(action==='production-task') return advanceTask(control.dataset,undefined,actor);
        else if(action==='claim'){
          const task=operatorTasks().find(item=>item.demo);
          if(!task||task.group!=='ready'||taskOwner(task.op)!==actor) throw new Error('终检任务已变化，请重新查看。');
          return {report:{phase:'claimed',operator:actor,startedAt:new Date().toLocaleString('zh-CN',{hour12:false})}};
        }else{
          if(report.phase!=='reported'||(report.operator??'陈师傅')!==actor) throw new Error('仅原操作人可重置终检演示。');
          return {report:{phase:'ready'}};
        }
      });
      const showStarted=starting&&page==='operator'&&siteActor===actor;
      if(showStarted){
        if(!siteSelected)siteScroll=operator.scrollTop;
        clearPreview();siteSelected=taskKey;
        if(siteGroup==='ready')siteGroup='active';
      }
      siteNotice=starting?'工序已开工，可在完成加工后提交报工':action==='reset-report'?'终检演示已重置':'报工已提交';
      render();
      if(showStarted){
        operator.scrollTop=0;
        operator.querySelector('#site-task-title')?.focus({preventScroll:true});
      }
    }catch(error){const box=document.querySelector('#task-error');if(box) box.textContent=error.message;}
    finally{control.disabled=false;}
    return;
  }
  if(['angle','top','reset-view'].includes(action)){
    camera=action==='top'?'top':'angle';
    scene?.view(camera,action==='reset-view'?[]:workshopIds());
    render();
  }
});
document.addEventListener('keydown',e=>{
  if(surfaces.modalOpen||e.isComposing)return;
  if(showcase.active){showcase.key(e);return;}
  if(draftLayout&&(e.ctrlKey||e.metaKey)){
    const key=e.key.toLowerCase();
    if(key==='s'){e.preventDefault();endLayout(true);return;}
    if(['z','y'].includes(key)&&!e.target.closest('input,select,textarea')){
      e.preventDefault();
      if(applyLayoutFields())historyLayout(key==='z'&&!e.shiftKey);
      return;
    }
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!draftLayout&&query.getClientRects().length&&getComputedStyle(query).visibility==='visible'){
    e.preventDefault();query.focus();query.select();search();return;
  }
  if(e.key==='Escape'){
    e.preventDefault();
    if(!results.hidden){query.focus();results.hidden=true;}
    else if(personnel.escape())return;
    else if(!settingsPanel.hidden)showSettings(false);
    else if(page==='monitor'){if(!monitorPage?.escape())returnFromMonitor();}
    else if(draftLayout)exitLayout();
    else if(previewFile)closePreview();
    else if(drawer)detail.querySelector('.panel-close')?.click();
    else if(tracking)closeDrawer();
    else if(!productPane.hidden)closeProductPane();
    else if(!resourcePane.hidden)resourcePane.querySelector('.panel-close')?.click();
    else if(page==='quality')navigate(queueState.origin);
    else if(page==='order-workspace')orderWorkspacePanel.querySelector('[data-action=order-work-back]')?.click();
    else if(page==='operator'&&siteSelected)operator.querySelector('[data-action=site-back]')?.click();
  }
});
function updateOrderBatch(orderId,itemId,batchId,update){
  const order=custom.find(entry=>entry.id===orderId);
  let history=order?.history;
  const next=changeOrderItem(order,itemId,line=>{
    const batch=line.batches.find(entry=>entry.id===batchId&&entry.released);
    if(!batch) throw new Error('批次尚未下达。');
    const {updated,action,note,inspectionRecord}=update(batch);
    const detail=line.name+' · 批次 '+batch.number+(note?' · '+note:'');
    history=appendHistory(order,action,detail);
    if(inspectionRecord) history.at(-1).inspectionRecord=true;
    return {...line,batches:line.batches.map(entry=>entry===batch?updated:entry)};
  });
  return {order:{...next,history}};
}

function advanceTask({id,item,batch,step,state,done},entry,actor,usage){
  const execution={actor,time:new Date().toLocaleString('zh-CN',{hour12:false})};
  const index=Number(step);
  if(!item){
    const order=custom.find(o=>o.id===id);
    if(!order||entry||index!==order.operations.findIndex(op=>op.state!=='已完成')||order.operations[index]?.state!==state){
      throw new Error('任务状态已变化，请重新打开现场任务。');
    }
    if(taskOwner(order.operations[index])!==actor) throw new Error('当前人员未获分派，请联系当班负责人。');
    return {order:advanceProductionTask(order,current,execution)};
  }
  const stationBusy=(machine,stepIndex)=>current.some(order=>order.operations.some(op=>
    op.machine===machine&&occupiesStation(op)&&(op.batchId!==batch||op.step!==stepIndex)));
  return updateOrderBatch(id,item,batch,target=>{
    const reason=byOrder(id)?.items?.find(i=>i.id===item)?.batches.find(b=>b.id===batch)?.technicalHold||
      checkLocked(engineering,target,custom.find(o=>o.id===id)?.items?.find(i=>i.id===item)?.productId);
    if(reason)throw new Error(reason);
    if(taskOwner(target.operations[index])!==actor) throw new Error('当前人员未获分派，请联系当班负责人。');
    const prepared=entry?target:acquire(engineering,current,target,target.operations[index],usage,profile,actor);
    const updated=updateBatchTask(prepared,index,state,Number(done),stationBusy,entry,execution);
    const operation=updated.operations[index];
    const action=operation.name+' · '+(entry&&operation.state!=='已完成'?'部分报工':operation.state);
    const note=actor+(entry?' · '+entry.quantity+' 件'+(entry.held?'，其中 '+entry.held+' 件待判定':''):' · 确认开工');
    return {updated,action,note};
  });
}

app.addEventListener('input',e=>{
  if(!e.isComposing&&['people-query','account-query'].includes(e.target.id)){personnel.input(e.target);return;}
  if(!e.isComposing&&e.target.id==='resource-query'&&engineeringUI.resources.filter(e.target))return;
  if(e.target.closest('#layout-position')){
    const status=document.querySelector('.layout-status');
    if(status)status.textContent=layoutDirty()?'有未保存的修改':'已与本地布局同步';
    return;
  }
  if(e.target.matches('#order-delivery [name=quantity]')){
    refreshShipment(e.target.form,deliveryStatus(byOrder(e.target.form.dataset.id)),false);return;
  }
  if(e.target.matches('.site-report input')){
    refreshBalance(e.target.form);
    e.target.form.querySelector('.fulfillment-error').textContent='';
    return;
  }
  if(e.target.id==='queue-query'){
    if(e.isComposing)return;
    const position=e.target.selectionStart;
    queueState.query=e.target.value;
    renderQualityQueue();
    const field=queuePanel.querySelector('#queue-query');
    field.focus({preventScroll:true});field.setSelectionRange(position,position);return;
  }
  if(e.target.id==='site-query'){
    if(e.isComposing)return;
    const position=e.target.selectionStart;
    siteQuery=e.target.value;siteSelected='';siteNotice='';clearPreview();renderOperator();
    const field=operator.querySelector('#site-query');
    field.focus({preventScroll:true});field.setSelectionRange(position,position);
    return;
  }
  if(e.target.matches('[data-item-plan][data-total]')){
    const section=e.target.closest('.order-item-panel');
    const hint=section.querySelector('.batch-hint');
    const {hint:message,ok}=batchSummary(e.target.value,Number(e.target.dataset.total));
    const error=section.querySelector('.fulfillment-error');
    if(error)error.textContent='';
    hint.textContent=message;
    hint.dataset.valid=e.target.value.trim()?String(ok):'';
    return;
  }
  if(e.target.matches('#order-editor [name=product]')){
    const select=e.target.closest('.order-item-fields').querySelector('[name=itemVersion]');
    try{
      const {name,productId}=readProduct(e.target.value,catalog);
      select.innerHTML=itemVersionOptions(name,select.value,versions,productId);
    }catch{select.innerHTML='<option value="">请按编号选择产品</option>';}
    syncOrderEditor(e.target.form);
    return;
  }
  if(e.target.id==='monitor-replay-slider')monitorPage?.change(e.target);
});
app.addEventListener('change',e=>{
  if(e.target.matches('#order-editor [name=customer],#order-editor [name=drawingId],#order-editor [name=product]'))syncOrderEditor(e.target.form);
  if(e.target.matches('#people-role,#people-status,#person-editor [name=roles]')){personnel.input(e.target);return;}
  if(e.target.id==='resource-filter'&&engineeringUI.resources.filter(e.target))return;
  if(e.target.form?.dataset.engineering||['rs-setup','rs-history','eng-plan-select'].includes(e.target.id))engineeringUI.change(e.target);
  if(e.target.matches('.quality-review-form [name=decision]')){
    const input=e.target.form.elements.quantity;
    input.closest('label').hidden=input.disabled=e.target.value!=='recheck';return;
  }
  if(e.target.matches('.inspection-measurement [name=result]')){
    const form=e.target.form;
    form.querySelector('.inspection-warning').hidden=![...form.querySelectorAll('[name=result]')].some(field=>field.value!=='合格');
    return;
  }
  if(e.target.matches('#order-delivery [name=itemId],#order-delivery [name=drawingId]')){
    refreshShipment(e.target.form,deliveryStatus(byOrder(e.target.form.dataset.id)),e.target.name==='itemId');return;
  }
  if(['site-actor','site-station'].includes(e.target.id)){
    const id=e.target.id;
    if(id==='site-actor'){
      if(profile.id!=='admin'||!Object.hasOwn(shopWorkers,e.target.value))return;
      siteActor=e.target.value;siteStation='';siteQuery='';siteGroup='all';
      if(!savePreference(actorPreference,siteActor))surfaces.notify('当前操作人员仅在本页生效。',true);
    }else siteStation=e.target.value;
    clearPreview();siteSelected='';siteNotice='';renderOperator();
    operator.querySelector('#'+id)?.focus({preventScroll:true});
    return;
  }
  if(e.target.id==='workspace-version'){
    const id=e.target.value;
    if(drawer==='version'){
      e.target.value=workspaceVersion;
      if(!confirmReviewExit(()=>inspectVersion(id)))inspectVersion(id);
    }else{workspaceVersion=id;clearPreview();renderProcess();}
    return;
  }
  if(e.target.id==='document-history'){documentHistory=e.target.checked;clearPreview();renderProcess();return;}
  if(e.target.id==='family-choice'){selectedFamily=e.target.value;productDetailOpen=false;renderProcess();return;}
  if(e.target.matches('[data-product-select]')){const id=e.target.dataset.productSelect;if(e.target.checked)selectedProducts.add(id);else selectedProducts.delete(id);renderProcess();return;}
  if(e.target.id==='product-customer'){productCustomer=e.target.value;selectedProducts.clear();renderProcess();return;}
  if(e.target.id==='product-status'){productStatus=e.target.value;selectedProducts.clear();renderProcess();return;}
  if(e.target.id==='product-material'){productMaterial=e.target.value;selectedProducts.clear();renderProcess();return;}
  if(e.target.id==='product-sort'){productSort=e.target.value;renderProcess();return;}
  if(e.target.id==='route-batch'&&tracking){
    const route=trackedRoutes()[+e.target.value];
    if(!route)return;
    tracking.key=route.key;
    if(selectedMachine)returnToRoute();
    else {renderWorkshop();scene?.view(camera,route.ids);}
    document.querySelector('#route-batch')?.focus({preventScroll:true});return;
  }
  if(e.target.id==='mobile-status'){workshopFilter=e.target.value;renderWorkshop();return;}
  if(e.target.id==='workshop-quality'){workshopQuality=e.target.value;scene?.setQuality(workshopQuality);return;}
  if(e.target.id==='workshop-density'){tagDensity=e.target.value;scene?.setDensity(tagDensity);return;}
  if(e.target.dataset.layer){
    scene?.setLayer(e.target.dataset.layer,e.target.checked);return;
  }
  if(e.target.id==='workshop-motion'){workshopMotion=e.target.checked;scene?.setAnimation(workshopMotion);return;}
  if(e.target.id==='workshop-walls'){showWalls=e.target.checked;scene?.setWalls(showWalls);return;}
  if(e.target.closest('#monitor')){
    if(e.target.id==='monitor-machine')showMonitor(e.target.value);
    else monitorPage?.change(e.target);
    return;
  }
  if(e.target.id==='layout-selection'){selectElement(e.target.value);}
  if(!orderPage.contains(e.target)) return;
  const { id,value }=e.target;
  switch(id){
    case 'order-sort': orderSort=value; break;
    case 'cockpit-stage': stageFilter=value; break;
    case 'cockpit-state': filter=value; break;
    case 'cockpit-customer': orderCustomer=value; break;
    default: return;
  }
  orderLimit=orderChunk;
  renderOrders();
});
app.addEventListener('input',e=>{
  if(e.target.id==='product-search'&&!e.isComposing){
    const position=e.target.selectionStart;productSearch=e.target.value;selectedProducts.clear();renderProcess();
    const input=document.querySelector('#product-search');input.focus({preventScroll:true});input.setSelectionRange(position,position);
  }
});
app.addEventListener('submit',async e=>{
  if(e.target.matches('#person-editor,#station-editor,#account-picker,#local-sources,.pm-profile')){
    e.preventDefault();
    await personnel.submit(e.target);
    return;
  }
  const right=formRight(e.target);
  if(right&&!allowed(profile,right)){
    e.preventDefault();
    surfaces.notify('当前账号没有提交此表单的权限。',true);return;
  }
  if(e.target.dataset.engineering){
    e.preventDefault();
    await engineeringUI.submit(e.target,e.submitter);
    return;
  }
  if(e.target.id==='layout-position'){
    e.preventDefault();
    if(applyLayoutFields())surfaces.notify('属性已应用到草稿');
    return;
  }
  if(e.target.id==='template-form'){
    e.preventDefault();const form=e.target,data=new FormData(form);
    try{editProcess(processTemplate(versions.find(v=>v.id===data.get('source')),templateTarget.name,versions,{copyFiles:data.has('copyFiles'),productId:templateTarget.productId}));}
    catch(error){form.querySelector('#edit-error').textContent=error.message;}return;
  }
  if(e.target.id==='category-editor'){
    e.preventDefault();const form=e.target,data=new FormData(form),submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;form.setAttribute('aria-busy','true');
    try{
      const saved=saveCategory(categories,{id:form.dataset.id||null,name:data.get('name'),parentId:data.get('parent')});
      await business.products.categories(saved.categories);categories=saved.categories;categorySelection=saved.node.id;categoryPath(categories,saved.node.id).forEach(c=>collapsed.delete(c.id));productDetailOpen=false;drawer=null;surfaces.closeEditor();render();surfaces.notify('分类已保存');
    }catch(error){form.querySelector('#edit-error').textContent=error.message;}
    finally{submit.disabled=false;form.removeAttribute('aria-busy');}
    return;
  }
  if(e.target.id==='product-editor'){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;form.setAttribute('aria-busy','true');
    try{
      const existing=catalog.find(p=>p.id===form.dataset.id);
      const parent=catalog.find(p=>p.id===form.dataset.parent);
      const referenced=existing&&[...current.flatMap(orderItems),...versions].some(item=>resolveProduct(item,catalog)?.id===existing.id);
      const product=await productFromForm(form,existing,parent,catalog,referenced,categories);
      const next=[...catalog.filter(p=>p.id!==product.id),product];
      if(!form.isConnected)return;
      await business.products.save(next);catalog=next;
      if(form.isConnected){
        selectedProduct=product.id;selectedFamily=familyRoot(product,catalog)?.id??null;
        categorySelection=product.categoryId??'uncategorized';
        categoryPath(categories,product.categoryId).forEach(c=>collapsed.delete(c.id));
        productDetailOpen=true;productStatus='全部';productMaterial='全部';productCustomer='全部';productSearch='';
        drawer=null;surfaces.closeEditor();render();surfaces.notify('产品档案已保存');
        if(form.hasAttribute('data-return-receipt'))engineeringUI.click({dataset:{action:'eng-receive',id:product.id}});
      }
    }catch(error){if(form.isConnected)form.querySelector('#edit-error').textContent=error.message;}finally{submit.disabled=false;form.removeAttribute('aria-busy');}
    return;
  }
  if(e.target.id==='process-editor'){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;form.setAttribute('aria-busy','true');
    try{
      const existing=versions.find(v=>v.id===form.dataset.id);
      if(existing&&!['草稿','已退回'].includes(existing.lifecycle)) throw new Error('已审核或发布的版本不可编辑。');
      const version=await processFromForm(form,existing,versions,versionDraft);
      if(!form.isConnected)return;
      versions=await business.products.draft(versions,version,catalog);
      catalog=migrateCatalog(catalogWithProducts(catalog,versions,current),categories);
      if(form.isConnected){selectedVersion=version.id;workspaceVersion=version.id;clearPreview();drawer='version';surfaces.closeEditor();render();surfaces.notify('工艺草稿已保存');}
    }catch(error){if(form.isConnected)form.querySelector('#edit-error').textContent=error.message;}
    finally{submit.disabled=false;form.removeAttribute('aria-busy');}
    return;
  }
  if(e.target.matches('.quality-review-form')){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    const {id,item,batch,revision}=form.dataset;
    if([...orderWorkspacePanel.querySelectorAll('.inspection-record-form,.inspection-form')].some(other=>
      other.dataset.item===item&&other.dataset.batch===batch&&orderDrafts.edited(other))){
      form.querySelector('.fulfillment-error').textContent='请先保存或撤销本批尚未提交的检验与判定内容。';
      return;
    }
    const fields=new FormData(form);
    const command={...Object.fromEntries(fields),revision,quantity:Number(fields.get('quantity')??0),
      time:new Date().toLocaleString('zh-CN',{hour12:false})};
    submit.disabled=true;
    try{
      if(!await surfaces.confirmAction('确认本批质量复核？',
        (command.decision==='recheck'?'将 '+command.quantity+' 件转入返工复检，其余解除实测冻结。':'解除该批次的实测冻结。')+
        '报工待判定件仍需单独判定。','确认复核')||!form.isConnected)return;
      await writeOrder(formRight(e.target),()=>{
        const order=custom.find(o=>o.id===id);
        const updated=reviewQuality(order,item,batch,command);
        return updateOrderBatch(id,item,batch,()=>({updated,action:'质量复核 · '+(command.decision==='recheck'?'返工复检':'解除冻结'),
          note:command.actor+' · '+command.reason,inspectionRecord:true}));
      });
      orderDrafts.accept(form);render();surfaces.notify('复核已记录，放行数量已更新');
    }catch(error){if(form.isConnected)form.querySelector('.fulfillment-error').textContent=error.message;}
    finally{submit.disabled=false;}
    return;
  }
  if(e.target.matches('.inspection-record-form')){
    e.preventDefault();
    const form=e.target, submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    const fields=new FormData(form);
    const {id,item,batch,report,revision}=form.dataset;
    const details={
      inspector:fields.get('inspector').trim(),date:fields.get('date'),sent:Number(fields.get('sent')),document:fields.get('document').trim(),
      gaugeId:fields.get('defaultGauge')||'',
      measurements:[...form.querySelectorAll('.inspection-measurement')].map(row=>({
        serial:row.querySelector('[name=serial]').value.trim(),
        item:row.querySelector('[name=measureItem]').value.trim(),
        requirement:row.querySelector('[name=requirement]').value.trim(),
        actual:row.querySelector('[name=actual]').value.trim(),
        gaugeId:row.querySelector('[name=gauge]')?.value||'',
        result:row.querySelector('[name=result]').value
      }))
    };
    try{
      const file=fields.get('attachment');
      let attachment;
      if(file?.name){
        if(!file.size||file.size>1024*1024||!/\.(pdf|png|jpe?g|txt|csv)$/i.test(file.name)){
          throw new Error('请上传不超过 1 MB 的 PDF、图片、TXT 或 CSV 文件。');
        }
        attachment={id:crypto.randomUUID(),name:file.name,size:file.size,content:await readFile(file)};
      }
      if(!form.isConnected) return;
      await writeOrder(formRight(e.target),()=>updateOrderBatch(id,item,batch,target=>({
        updated:saveInspectionDetails(target,Number(report),
          gaugeEvidence(engineering,target.operations.at(-1),details),attachment,Number(revision)),
        action:'保存检验记录',note:'终检记录 '+(Number(report)+1)+' · '+details.inspector
      })));
      orderDrafts.accept(form);
      render();
      const updated=[...orderWorkspacePanel.querySelectorAll('.inspection-record-form')].find(node=>
        node.dataset.batch===batch&&node.dataset.report===report);
      if(updated){
        updated.closest('details').open=true;
        const message=document.createElement('p');
        message.setAttribute('role','status');
        const source=byOrder(id).items.find(i=>i.id===item).batches.find(b=>b.id===batch).reports[Number(report)];
        const pending=openFindings(source).length;
        message.textContent=pending?'检验记录已保存，待复核项目已列入质量待办。':'检验记录已保存';
        if(pending){message.className='inspection-result';surfaces.notify('实测异常已登记，可在质量待办中复核。');}
        updated.append(message);
      }
    }catch(error){
      if(form.isConnected) form.querySelector('.fulfillment-error').textContent=error.name==='QuotaExceededError'?'浏览器存储空间不足，请缩小附件后重试。':error.message;
    }finally{submit.disabled=false;}
    return;
  }
  if(e.target.id==='site-handoff'){
    e.preventDefault();
    const form=e.target, submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    const actor=siteActor,successor=new FormData(form).get('successor');
    const {id,item,batch,step,done}=form.dataset;
    submit.disabled=true;
    try{
      const task=operatorTasks().find(entry=>entry.key===siteSelected);
      if(!task||!form.isConnected)return;
      const confirmText=id+' · '+task.op.name+' · '+task.op.machine+' 将交给'+successor+'。交接后由接班人继续报工，当前未提交的数量不会登记。';
      if(!await surfaces.confirmAction('交接给'+successor+'？',confirmText,'确认交接')||!form.isConnected)return;
      if(!Object.hasOwn(shopWorkers,successor)||successor===actor) throw new Error('请选择其他人员。');
      await writeOrder(formRight(e.target),()=>updateOrderBatch(id,item,batch,target=>{
        const op=target.operations[Number(step)];
        if(op?.state!=='执行中'||op.done!==Number(done)||taskOwner(op)!==actor) throw new Error('任务已变化，请重新查看。');
        return {updated:{...target,operations:target.operations.map(entry=>entry===op?{...entry,operator:successor}:entry)},
          action:op.name+' · 任务交接',note:actor+' → '+successor};
      }));
      taskDrafts.reset();clearPreview();siteSelected='';siteGroup='all';siteNotice='任务已交接给 '+successor;render();
      operator.scrollTop=0;
    }catch(error){
      if(form.isConnected) form.querySelector('.fulfillment-error').textContent=error.message;
    }finally{submit.disabled=false;}
    return;
  }
  if(e.target.matches('.partial-report,.inspection-form,#order-delivery')){
    e.preventDefault();
    const form=e.target;
    const submit=form.querySelector('button[type=submit]');
    if(submit.disabled)return;
    const fields=new FormData(form),actor=siteActor;
    const quantity=Number(fields.get('quantity'));
    const {id,item,batch}=form.dataset;
    submit.disabled=true;
    try{
      await writeOrder(formRight(e.target),()=>{
        if(form.matches('.partial-report')){
          const recordedAt=Date.now();
          return advanceTask(form.dataset,{quantity,held:Number(fields.get('held')??0),recordedAt,
            time:new Date(recordedAt).toLocaleString('zh-CN',{hour12:false})},actor);
        }else if(form.matches('.inspection-form')){
          const decision=fields.get('decision');
          const reason=fields.get('reason').trim();
          if(!reason) throw new Error('请填写判定说明。');
          return updateOrderBatch(id,item,batch,target=>({
            updated:resolveInspection(target,quantity,decision,{
              report:Number(form.dataset.report),reason,actor:profile.actor,time:new Date().toLocaleString('zh-CN',{hour12:false})
            }),
            inspectionRecord:true,
            action:decision==='accept'?'质量判定 · 确认合格':'质量判定 · 返工复检',
            note:quantity+' 件 · '+reason
          }));
        }else{
          const record=custom.find(order=>order.id===id),view=byOrder(id);
          if(!record||!view||record.lifecycle==='草稿') throw new Error('该订单无法登记交付。');
          const update=deliveryRecord(view,{itemId:fields.get('itemId'),drawingId:fields.get('drawingId'),quantity,date:fields.get('date'),
            reference:fields.get('reference').trim()});
          const last=update.deliveries.at(-1);
          return {order:{...record,...update,history:appendHistory(record,update.deliveredOn?'交付完成':'登记部分交付',
            last.product+' · '+last.quantity+' 件 · '+last.date)}};
        }
      });
      if(form.matches('.partial-report')){
        taskDrafts.accept(form);
        clearPreview();siteNotice='报工已提交 · '+quantity+' 件';
        const next=operatorTasks().find(t=>t.key===siteSelected);
        if(next&&siteGroup!=='all')siteGroup=next.group;
        operator.scrollTop=0;
      }
      else{
        orderDrafts.accept(form);
        surfaces.notify((form.id==='order-delivery'?'交付已登记':'判定已提交')+' · '+quantity+' 件');
      }
      render();
    }catch(error){
      const status=form.querySelector('.fulfillment-error');
      if(form.isConnected) status.textContent=error.message;
    }finally{submit.disabled=false;}
    return;
  }
  if(e.target.id==='order-schedule'){
    e.preventDefault();
    const form=e.target;
    const status=form.querySelector('#schedule-status');
    const fields=new FormData(form);
    const values=Object.fromEntries(['planStart','planEnd','forecast'].filter(key=>fields.has(key))
      .map(key=>[key,fields.get(key)||'']));
    const forecastOnly=Object.hasOwn(values,'forecast');
    const dateDetails=form.closest('details');
    const submit=form.querySelector('button[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    try{
      if(Object.values(values).some(value=>value&&dateIndex(value)===null)) throw new Error('请输入有效的计划日期。');
      await writeOrder(formRight(e.target),()=>{
        const record=custom.find(order=>order.id===form.dataset.id);
        const currentOrder=byOrder(form.dataset.id);
        if(!record||!currentOrder||['register','complete','delivered'].includes(orderStage(currentOrder))) throw new Error('当前阶段无法修改计划。');
        const schedule={...record.schedule,...values};
        const start=dateIndex(schedule.planStart),end=dateIndex(schedule.planEnd);
        if(!forecastOnly&&start!==null&&end!==null&&end<start) throw new Error('计划完工不能早于计划开工。');
        return {order:{...record,schedule,history:appendHistory(record,forecastOnly?'更新预计交付':'更新生产计划')}};
      });
      orderDrafts.accept(form);
      renderOrderWorkspace();
      const nextStatus=orderWorkspacePanel.querySelector('#schedule-status');
      if(nextStatus){
        if(dateDetails) nextStatus.closest('details').open=true;
        nextStatus.textContent=forecastOnly?'预计交付已保存':'计划日期已保存';
      }
    }catch(error){status.setAttribute('role','alert');status.textContent=error.message;}
    finally{submit.disabled=false;}
    return;
  }
  if(e.target.id==='order-editor'){
    e.preventDefault();
    const form=e.target,submit=e.submitter??form.querySelector('[type=submit]');
    const submitters=[...form.querySelectorAll('[type=submit]')];
    if(submitters.some(button=>button.disabled)) return;
    submitters.forEach(button=>button.disabled=true);
    form.setAttribute('aria-busy','true');
    try{
      let order;
      await writeOrder(formRight(e.target),()=>{
        if(!form.isConnected)return;
        const existing=custom.find(entry=>entry.id===form.dataset.id);
        if(form.dataset.id&&(!existing||editingOrderRecord!==JSON.stringify(existing))) throw new Error('订单已变化，请重新打开。');
        if(existing?.items?.some(i=>i.changes?.length||i.batches.some(b=>b.lock)))throw new Error('此单已有用版记录，请在批次区核对范围。');
        order=orderFromForm(form,existing,custom,versions,submit.value==='draft',catalog,
          (item,row,customer,old)=>controlledFields(engineering,item,row,customer,machines,old));
        if(form.dataset.reorder){
          order.reorderOf=form.dataset.reorder;
          order.history=appendHistory(order,'历史订单返单',order.reorderOf+' · 按当前适用方案重新匹配');
        }
        return {order};
      });
      if(order&&form.isConnected){
        catalog=migrateCatalog(catalogWithProducts(catalog,versions,current),categories);
        surfaces.closeEditor();
        if(page==='process'){approvalQueue=false;productWorkspace=false;clearPreview();page='orders';}
        if(page==='orders')clearOrderFilters();
        resumeOrder(order.id);
        surfaces.notify(submit.value==='draft'?'订单草稿已保存':'订单已登记');
      }
    }catch(error){
      if(form.isConnected) form.querySelector('#edit-error').textContent=error.name==='QuotaExceededError'?'浏览器存储空间不足，请缩小附件。':error.message;
    }finally{form.removeAttribute('aria-busy');submitters.forEach(button=>button.disabled=false);}
    return;
  }
  if(e.target.id!=='report') return;
  e.preventDefault();
  const actor=siteActor;
  if(report.phase!=='claimed'||e.target.getAttribute('aria-busy')==='true')return;
  const form=new FormData(e.target),good=Number(form.get('good')),hold=Number(form.get('hold'));
  if(!form.get('good')||!form.get('hold')||![good,hold].every(n=>Number.isInteger(n)&&n>=0)||good+hold!==demoOrder.batch){
    document.querySelector('#report-error').textContent='合格和待判定数量合计须为 '+demoOrder.batch+' 件。';
    return;
  }
  const submit=e.target.querySelector('[type=submit]');
  submit.disabled=true;
  e.target.setAttribute('aria-busy','true');
  try{
    await writeOrder(formRight(e.target),()=>{
      if(report.phase!=='claimed'||(report.operator??'陈师傅')!==actor) throw new Error('终检任务已变化或由其他人员执行。');
      return {report:{...report,phase:'reported',operator:actor,good,hold,time:new Date().toLocaleString('zh-CN',{hour12:false}),recordedAt:Date.now()}};
    });
    siteNotice='终检报工已提交';
    clearPreview();taskDrafts.accept(e.target);siteGroup='all';render();
  }catch(error){const box=document.querySelector('#report-error');if(box) box.textContent=error.message;}
  finally{submit.disabled=false;e.target.removeAttribute('aria-busy');}
});
function hasUnsavedChanges(){
  return surfaces.modified||layoutDirty()||drawerDrafts.changed()||orderDrafts.changed()||taskDrafts.changed()||
    Boolean(drawer==='version'&&detail.querySelector('#review-note')?.value.trim());
}
function reloadBusinessData(){
  const previous=profile;
  applyDirectory(business.people.load());
  personnel.closeMenu();showRole(profile);
  if(previous.id!==profile.id||previous.actor!==profile.actor||String(previous.roleIds)!==String(profile.roleIds)){
    assistant.clear();clearPreview();clearMonitorVisit();siteSelected='';siteStation='';siteQuery='';siteNotice='';
    if(!profile.id)page='workshop';
  }
  ({report,custom,current,layout,catalog,categories,versions,engineering}=business.load());
  if(!catalog.some(p=>p.id===selectedProduct))selectedProduct=catalog[0]?.id;
  if(!['all','uncategorized'].includes(categorySelection)&&!categories.some(c=>c.id===categorySelection))categorySelection='all';
  selectedProducts.clear();
  registerDevices(layout);syncLayout();refreshOrders();
  if(selectedMachine&&!byMachine(selectedMachine)){drawer=null;selectedMachine=null;}
  if(selectedOrder&&!byOrder(selectedOrder)){drawer=null;selectedOrder=null;}
  if(selectedVersion&&!versions.some(v=>v.id===selectedVersion)){drawer=null;selectedVersion=null;}
  if(page==='operator'&&siteSelected&&!operatorTasks().some(t=>t.key===siteSelected))siteSelected='';
  render();dataNotice();
}
const dataNotice=mountDataNotice(app,localStore,()=>{
  if(app.querySelector('[aria-busy=true]')){surfaces.notify('正在保存，请稍后再试。',true);return;}
  const retry=()=>{
    drawerDrafts.reset();orderDrafts.reset();taskDrafts.reset();
    const review=detail.querySelector('#review-note');
    if(review)review.value='';
    if(draftLayout)endLayout(false);
    reloadBusinessData();
  };
  if(hasUnsavedChanges())surfaces.confirmDiscard('重新读取将放弃当前未保存的填写内容，已保存的数据不会被删除。',retry);
  else retry();
});
window.addEventListener('beforeunload',event=>{
  if(hasUnsavedChanges()||app.querySelector('[aria-busy=true]')){
    event.preventDefault();event.returnValue=true;
  }
});
window.addEventListener('storage',e=>{
  if(e.key==='workshop-theme'){theme=e.newValue==='light'?'light':'dark';applyTheme();return;}
  if(!localStore.external(e.key))return;
  assistant.clear();
  if(surfaces.modalOpen||draftLayout||app.querySelector('[aria-busy=true]')||hasUnsavedChanges())return;
  reloadBusinessData();
});
app.addEventListener('dragstart',e=>{
  const model=e.target.closest('[data-model]');
  if(model){e.dataTransfer.setData('text/plain',model.dataset.model);e.dataTransfer.effectAllowed='copy';}
});
for(const surface of [document.querySelector('#world'),fallback]){
  surface.addEventListener('dragover',e=>{if(draftLayout){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
  surface.addEventListener('drop',e=>{
    if(!draftLayout)return;e.preventDefault();
    const type=e.dataTransfer.getData('text/plain');if(!Object.hasOwn(types,type))return;
    let point=scene?.groundPoint(e);
    if(!point){const plan=fallback.querySelector('.spatial-plan');if(plan){const rect=plan.getBoundingClientRect();point=[(e.clientX-rect.left)/rect.width*24-12,(e.clientY-rect.top)/rect.height*22-11];}}
    if(point)addModel(type,point);
  });
}
let planDrag=null;
fallback.addEventListener('pointerdown',event=>{
  const card=event.target.closest('.plan-card');
  if(!draftLayout||!card||event.button!==0)return;
  const item=draftLayout.find(i=>i.id===card.dataset.id);
  if(!item)return;
  const rect=card.closest('.spatial-plan').getBoundingClientRect();
  planDrag={item,card,rect,x:event.clientX,z:event.clientY,pointer:event.pointerId};
  card.setPointerCapture(event.pointerId);
});
fallback.addEventListener('pointermove',event=>{
  if(!planDrag||event.pointerId!==planDrag.pointer)return;
  const {item,card,rect,x,z}=planDrag;
  const next=place(item,item.x+(event.clientX-x)/rect.width*24,item.z+(event.clientY-z)/rect.height*22,item.angle,snapLayout);
  card.style.setProperty('--x',(next.x+12)/24*100+'%');card.style.setProperty('--z',(next.z+11)/22*100+'%');
});
fallback.addEventListener('pointerup',event=>{
  if(!planDrag||event.pointerId!==planDrag.pointer)return;
  const {item,rect,x,z}=planDrag;planDrag=null;
  if(Math.hypot(event.clientX-x,event.clientY-z)<4)return;
  if(!applyLayoutFields()){renderWorkshop();return;}
  layoutPane='properties';layoutSelected=item.id;updateLayoutItem(item.x+(event.clientX-x)/rect.width*24,item.z+(event.clientY-z)/rect.height*22);
});
fallback.addEventListener('pointercancel',()=>{planDrag=null;if(draftLayout)renderWorkshop();});
// three.js loads on demand: the workshop shows a loading note until the 3D scene is ready and takes over.
function ensureScene(){
  if(scene||sceneFailed)return;
  if(!scenePromise)scenePromise=import('./scene.js').then(({mountScene})=>{
    const mounted=mountScene(document.querySelector('#world'),machines,selectElement,(id,x,z)=>{
      if(!draftLayout)return;layoutSelected=id;updateLayoutItem(x,z);
    });
    mounted.onContextChange(interrupted=>{
      sceneInterrupted=interrupted;
      document.body.dataset.scene=sceneStatus();
      if(interrupted){
        showSettings(false,false);
        if(showcase.active)showcase.exit();
      }
      if(page==='workshop')renderWorkshop();
    });
    mounted.onCameraInput(showcase.pause,showcase.turn);
    mounted.setLayout(draftLayout??layout);
    mounted.setEditing(Boolean(draftLayout),layoutSelected);
    for(const input of settingsPanel.querySelectorAll('[data-layer]'))mounted.setLayer(input.dataset.layer,input.checked);
    mounted.setAnimation(workshopMotion);
    mounted.setDensity(tagDensity);
    mounted.setQuality(workshopQuality);
    mounted.setWalls(showWalls);
    mounted.setPan(pan);
    mounted.setTheme(theme==='light');
    mounted.setActive(page==='workshop');
    if(selectedMachine||selectedOrder)mounted.view(camera,workshopIds());
    scene=mounted;
  }).catch(error=>{sceneFailed=true;console.warn(error);}).finally(()=>{
    scenePromise=null;
    // Keep any open drawer or inline editor mounted while the scene becomes ready.
    if(page==='workshop'){
      document.body.dataset.scene=sceneStatus();
      renderWorkshop();
      if(!drawer&&!draftLayout)renderLayoutEditor();
    }else scene?.setActive(false);
  });
  return scenePromise;
}
function assistantState(){
  const tasks=operatorTasks();
  const track=engineeringUI.view;
  const siteTasks=page==='operator'||profile.id!=='admin'&&allowed(profile,'tasks.report')?
    filterTasks(tasks,machines,siteActor,'','').visible:tasks;
  return {page,profile,orders:current,custom,catalog,machines,state:engineering,siteActor,tasks,siteTasks,monitorVisit,problems:localStore.problems(),
    orderId:page==='order-workspace'?workspaceOrderId:drawer==='order'?selectedOrder:null,
    machineId:page==='monitor'?monitorId:drawer==='machine'?selectedMachine:null,
    task:page==='operator'?tasks.find(t=>t.key===siteSelected):null,
    productId:page==='process'&&!approvalQueue&&(productWorkspace||productDetailOpen)?selectedProduct:null,
    planId:track.planId,operationId:track.operationId,setupId:page==='process'&&track.setupPage?track.setupId:null,
    specId:page==='resources'?engineeringUI.resources.view.specId:null,tab:page==='order-workspace'?orderWorkspaceTab:workspaceTab,
    generation:assistantRevision,disabled:!!draftLayout||surfaces.modalOpen||showcase.active};
}
function fillAssistantDraft(form,fields){
  if(!form)return surfaces.notify('表单已变化，请重新核对。',true);
  for(const [name,value] of Object.entries(fields)){
    const field=form.querySelector('[name="'+name+'"]');
    if(!field||field.disabled||value==null)continue;
    if(field.type==='checkbox')field.checked=!!value;
    else field.value=String(value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
  }
  form.scrollIntoView({block:'nearest'});
  form.querySelector('input:enabled:not([type=hidden]),select:enabled')?.focus({preventScroll:true});
  surfaces.notify('已带入草稿，请核对后手动提交。');
}
async function followAssistant({kind,id,fields}){
  if(hasUnsavedChanges()||localStore.problems().length||app.querySelector('[aria-busy=true]')){
    surfaces.notify('请先处理当前未保存的修改或数据提示，再从助手打开其他记录。',true);return;
  }
  const target=byOrder(id);
  if(['order','delivery','qualityOrder','technical','prefillDelivery'].includes(kind)&&target){
    if(kind==='prefillDelivery'&&!allowed(profile,'deliveries.create'))return;
    openOrderWorkspace(id);
    orderWorkspaceTab={order:'overview',delivery:'delivery',prefillDelivery:'delivery',technical:'technical',qualityOrder:'quality'}[kind];
    renderOrderWorkspace();
    if(kind==='prefillDelivery')fillAssistantDraft(app.querySelector('#order-delivery'),fields);
    return;
  }
  if(kind==='filtered'){
    clearOrderFilters();orderMetric=id;orderSort='due';navigate('orders');return;
  }
  if(kind==='quality'){queueState={filter:'all',query:'',origin:page==='workshop'?'workshop':'orders'};navigate('quality');return;}
  if(kind==='approval'){approvalQueue=true;productWorkspace=false;engineeringUI.view.reviewId=null;navigate('process');return;}
  if(kind==='station'){openMachine(id,true);return;}
  if(kind==='monitor'){showMonitor(id);return;}
  if(kind==='product'){showProduct(id);return;}
  if(kind==='spec'||kind==='resources'){
    Object.assign(engineeringUI.resources.view,{type:'',filter:'',query:'',specId:id||null});navigate('resources');return;
  }
  if(kind==='operator'){siteSelected='';siteGroup='all';navigate('operator');return;}
  if(kind==='newOrder'&&allowed(profile,'orders.plan')){
    const p=catalog.find(p=>p.id===id);
    editOrder(null,p?{name:p.name,productId:p.id}:'');
    fillAssistantDraft(app.querySelector('#order-editor'),fields);return;
  }
  if(kind==='receipt'&&allowed(profile,'drawings.receive')){
    await engineeringUI.click({dataset:{action:'eng-receive',id:id||''}});
    fillAssistantDraft(app.querySelector('form[data-engineering=receive]'),fields);return;
  }
  if(kind==='report'&&page==='operator'&&id===siteSelected&&!monitorVisit&&allowed(profile,'tasks.report')){
    fillAssistantDraft(operator.querySelector('.partial-report'),fields);
  }
}
const assistant=mountAssistant({
  context:()=>demoContext(assistantState()),
  answer:(question,anchor)=>demoAnswer(assistantState(),question,anchor),
  act:followAssistant
});

fallback.hidden=false;
refreshOrders();
if(!pilot&&new URLSearchParams(location.search).get('view')==='people'&&allowed(profile,'people.manage'))page='people';
if(pilot==='valve-ready'&&engineering.pilotOrder){
  const view=new URLSearchParams(location.search).get('view');
  const pkg=engineering.packages.at(-1);
  if(view==='resources'){page='resources';engineeringUI.resources.view.specId='al';}
  else if(view==='delivery'&&byOrder(engineering.pilotOrder.id)){
    page='order-workspace';workspaceOrderId=engineering.pilotOrder.id;orderWorkspaceTab='delivery';
  }else if(pkg){
    page='process';productWorkspace=true;selectedProduct=pkg.productId;
    if(view==='setup'){
      const op=pkg.operations.find(o=>o.setupId);
      if(op){
        workspaceTab='route';
        Object.assign(engineeringUI.view,{planId:pkg.planId,operationId:op.operationId,setupPage:pkg.planId,setupId:op.setupId,purpose:'nc-simulation'});
      }
    }
  }
}
render();
