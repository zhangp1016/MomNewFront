import {documentRows,documentTable,filePreview,documentKinds,fileSize} from './product-docs.js';
import {familyRoot,familyMembers,availableFamilies} from './product-family.js';
import productSamples from './assets/product-samples.png?inline';
import {loadCategories,persistCategories,categoryKey,categoryPath,categoryIdFor,migrateCatalog,inCategory,categoryOptions,saveCategory,categoryEditor} from './categories.js';
import './style.css';
import { machines, demoOrder, readReport, snapshot, assignment } from './data.js';
import { loadOrders, persistOrders, escapeHtml, filesFor, downloadFile, renderFiles, editor, operationRow, orderFromForm, transition, appendHistory, processEditor, processFromForm, loadVersions, persistVersions, processTransition, bindVersion, advanceProductionTask, processReadiness, processTemplate, compareVersions, nextProcessVersion } from './workflow.js';
import { loadCatalog, persistCatalog, productEditor, productFromForm } from './catalog.js';
import { stages, orderStage, stageCounts, riskOf } from './order-timeline.js';
import { readLayout, saveLayout, defaultLayout, place, addElement, layoutKey, types, registerDevices, referencedDevice } from './layout.js';
import { monitorStatus, renderMonitor, updateMonitor, renderMonitorBottom, selectReplay } from './monitor.js';
import { mountMonitorModel } from './monitor-scene.js';
import { mountScene } from './scene.js';

const app=document.querySelector('#app');
const productSampleUrl=productSamples.startsWith('data:')?URL.createObjectURL(new Blob([Uint8Array.from(atob(productSamples.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})):productSamples;
let report=readReport(), custom=loadOrders(), current=snapshot(report,custom), pan=false;
let page='workshop', drawer=null, selectedOrder=null, selectedMachine=null, camera='angle', filter='全部';
let stageFilter='all', orderView='timeline', orderSort='due';
let workshopFilter='全部',compactTags=false,showWalls=true,workshopQuality='auto';
let layout=readLayout(), draftLayout=null, layoutSelected=null;
registerDevices(layout);
let undoLayouts=[],redoLayouts=[],snapLayout=true;
let theme='dark';
try{theme=localStorage.getItem('workshop-theme')==='light'?'light':'dark';}catch{}
let monitorOptions={tab:'joint',metrics:[0,3],range:60,expanded:false,mode:'inside'};
let monitorId=null, monitorModel=null, monitorPaused=false, monitorAdaptive=false, monitorTick=0, monitorTimer=null;
let scene, versions=loadVersions(), selectedVersion=null, versionDraft=null;
let catalog=loadCatalog(versions,current), selectedProduct=catalog[0]?.id, editProduct=null, parentProduct=null, productSearch='', productTab='overview';
const collapsed=new Set(['axis','disc','plate','other']);
let categories=loadCategories(),categorySelection='all',editCategory=null,productView='cards',productDetailOpen=false,productStatus='全部',productMaterial='全部',productSort='name';
catalog=migrateCatalog(catalog,categories);
try{persistCatalog(catalog);}catch{}
const selectedProducts=new Set();
let selectedFamily=null,productWorkspace=false,workspaceTab='documents',workspaceVersion=null,documentFilter='all',documentHistory=false,previewFile=null,previewUrl=null,templateTarget=null,orderProductPrefill="",approvalQueue=false,approvalFilter="pending";
const runtimeStates=['运行','待机','告警','未采集','人工工位'];
const badge=(label)=>`<span class="pill" data-state="${label}">${label}</span>`;
const progress=order=>`<progress max="${order.quantity}" value="${order.good}" aria-label="合格进度"></progress>`;
const orderLabel=order=>`${order.good} / ${order.quantity} 件`;
const byOrder=id=>current.find(order=>order.id===id);
const byMachine=id=>machines.find(machine=>machine.id===id);
const linked=order=>order&&(!order.lifecycle||order.lifecycle==='已发布')?[...new Set(order.operations.flatMap(op=>op.machine&&op.state!=='待流转'?[op.machine]:[]))]:[];
const button=(label,action,id='')=>`<button data-action="${action}" data-id="${id}">${label}</button>`;
const metric=(label,value)=>`<p class="metric"><span>${label}</span><b>${value}</b></p>`;

app.innerHTML=`
<header class="top">
  <button class="brand glass" data-action="workshop"><span class="mark">◈</span><span>MiniMOM<small>精密机加工车间</small></span></button>
  <nav class="glass" aria-label="主导航">${button('车间','workshop')}${button('订单','orders')}${button('产品库','process')}${button('现场任务','operator')}</nav>
  <div class="header-tools"><button class="glass theme-toggle" data-action="theme" aria-label="切换深浅主题"></button><div class="search-wrap"><form class="glass search" role="search"><span>⌕</span><input id="query" autocomplete="off" placeholder="搜索订单、设备或产品" aria-label="搜索订单、设备或产品"></form><div id="results" class="glass" hidden></div></div></div>
</header>
<section class="glass workshop-info" aria-label="车间概况">
  <div class="workshop-heading"><span class="signal"></span><h1>一号机加车间</h1><span class="mode">预置数据</span></div>
  <div id="kpis"></div><div class="workshop-status-filter" id="workshop-status-filter"></div>
  <div id="exceptions"></div><div class="workshop-display-options"><button data-action="workshop-compact" aria-pressed="false">精简卡片</button><button data-action="workshop-walls" aria-pressed="true">墙体</button></div><label class="workshop-quality">渲染画质<select id="workshop-quality"><option value="auto">自动</option><option value="high">高清</option><option value="performance">流畅</option></select></label><button class="workflow-button layout-entry" data-action="layout-edit">布局编辑</button>
</section>
<aside id="detail" class="glass drawer" aria-label="详情" hidden></aside>
<section id="orders" class="glass" hidden></section>
<section id="process" class="glass" hidden></section><section id="monitor" hidden></section><section id="operator" hidden></section>
<div id="fallback" class="glass" hidden></div><aside id="model-library" class="glass" hidden></aside><div id="layout-toolbar" class="glass" hidden></div><aside id="layout-editor" class="glass drawer" hidden></aside>
<footer class="bottom"><div class="glass legend"><span>设备状态</span>${runtimeStates.map(badge).join('')}</div>
<div class="glass tools" aria-label="视角">${button('斜视','angle')}${button('俯视','top')}${button('复位','reset-view')}${button('平移','pan')}</div></footer>`;
const products=document.createElement('datalist');products.id='known-products';app.append(products);
const detail=document.querySelector('#detail'), operator=document.querySelector('#operator');
const results=document.querySelector('#results'), query=document.querySelector('#query');
const orderPage=document.querySelector('#orders'), fallback=document.querySelector('#fallback'), layoutEditor=document.querySelector('#layout-editor');
function applyTheme(){
  document.documentElement.dataset.theme=theme;
  document.querySelector('.theme-toggle').textContent=theme==='light'?'☾ 深色':'☀ 浅色';
  scene?.setTheme(theme==='light');
}
function changeLayout(next,id=layoutSelected){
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
  const item=addElement([...draftLayout,...layout],type,position,source);
  changeLayout([...draftLayout,item],item.id);
}
function syncLayout(){
  scene?.setLayout(draftLayout??layout);
  scene?.setEditing(Boolean(draftLayout),layoutSelected);
}
function beginLayout(){
  closeDrawer();draftLayout=layout.map(item=>({...item}));layoutSelected=draftLayout[0]?.id??null;undoLayouts=[];redoLayouts=[];scene?.view('top');camera='top';
  syncLayout();render();
}
function endLayout(commit){
  if(commit){
    try{saveLayout(draftLayout);layout=draftLayout;registerDevices(layout);}
    catch(error){document.querySelector('#layout-error').textContent='保存失败：'+error.message;return;}
  }
  draftLayout=null;layoutSelected=null;syncLayout();render();
}
function selectElement(id){
  if(draftLayout){layoutSelected=id;scene?.setEditing(true,id);render();}
  else if(byMachine(id))openMachine(id);
}
function updateLayoutItem(x,z,angle){
  const item=draftLayout.find(item=>item.id===layoutSelected);
  if(!item)return;
  changeLayout(draftLayout.map(other=>other.id===item.id?place(item,x,z,angle??item.angle,snapLayout):other));
}
function renderLayoutEditor(){
  const library=document.querySelector('#model-library'), toolbar=document.querySelector('#layout-toolbar');
  library.hidden=toolbar.hidden=layoutEditor.hidden=!draftLayout||page!=='workshop';
  if(!draftLayout)return;
  const item=draftLayout.find(i=>i.id===layoutSelected);
  const canDelete=item&&!referencedDevice(item.id,current,versions);
  const icons={mill:'▣',lathe:'▤',qc:'⌑',rack:'▥',cart:'▧',bench:'▱'};
  library.innerHTML=`<h2>设备模型库</h2><p class="muted">点击添加或拖入车间</p><div class="model-grid">${Object.entries(types).map(([type,name])=>`<button draggable="true" data-model="${type}" data-action="add-model" data-id="${type}"><span class="model-icon model-${type}">${icons[type]}</span><strong>${name}</strong><small>${['mill','lathe','qc'].includes(type)?'生产设备':'辅助设施'}</small></button>`).join('')}</div>
  <div class="divider"></div><h3>场景元素 · ${draftLayout.length}</h3><div class="element-list">${draftLayout.map(i=>`<button data-action="layout-element" data-id="${i.id}" aria-pressed="${i.id===layoutSelected}">${i.id} <small>${escapeHtml(i.name)}</small></button>`).join('')}</div>`;
  toolbar.innerHTML=`<strong>布局编辑器</strong><button data-action="layout-undo" ${undoLayouts.length?'':'disabled'}>↶ 撤销</button><button data-action="layout-redo" ${redoLayouts.length?'':'disabled'}>↷ 重做</button><button data-action="layout-snap" aria-pressed="${snapLayout}">网格吸附</button><button data-action="layout-cancel">退出</button><button class="workflow-button" data-action="layout-save">保存布局</button>`;
  layoutEditor.innerHTML=`<div class="drawer-head"><h1>元素属性</h1></div>${item?`<p class="eyebrow">${item.id} · ${item.device?'设备':'设施'}</p>
    <form id="layout-position"><label>名称<input name="name" required maxlength="60" value="${escapeHtml(item.name)}"></label><label>型号 / 规格<input name="model" maxlength="60" value="${escapeHtml(item.model)}"></label><div class="editor-fields"><label>X（米）<input name="x" type="number" step="0.1" min="-10.5" max="10.5" required value="${Number(item.x.toFixed(1))}"></label><label>Z（米）<input name="z" type="number" step="0.1" min="-9.5" max="9.5" required value="${Number(item.z.toFixed(1))}"></label></div>
    <label>朝向（°）<input name="angle" type="number" required value="${item.angle}"></label><button class="workflow-button" type="submit">应用属性</button></form>
    <div class="workflow-actions">${button('左转 15°','layout-rotate-left')}${button('右转 15°','layout-rotate-right')}${button('复制','layout-copy')}<button data-action="layout-remove" ${canDelete?'':'disabled'}>删除</button></div>
    ${item.device?`<p class="muted">业务绑定：${referencedDevice(item.id,current,versions)?'已有订单或工艺引用':'可供工艺路线选择'} · ${item.id}</p>`:''}
    ${!canDelete?'<p class="muted">已有业务引用的设备需保留。</p>':''}`:'<p>请选择元素</p>'}
    <div class="divider"></div><p id="layout-error" role="alert"></p><button class="subtle" data-action="layout-reset">恢复初始布局</button>`;
}

function save(next){
  report=next;
  current=snapshot(report,custom);
  try{localStorage.setItem('workshop-demo-v1',JSON.stringify(next));}catch{}
  render();
}
function storeOrder(order){
  const next=[...custom.filter(item=>item.id!==order.id),order].sort((a,b)=>a.id.localeCompare(b.id));
  persistOrders(next);
  custom=next;
  current=snapshot(report,custom);
}
function newOrder(productName=''){
  orderProductPrefill=productName;selectedOrder=null;
  selectedMachine=null;
  drawer='editor';
  render();
}
function stopMonitor(){
  monitorModel?.dispose();monitorModel=null;
  if(monitorTimer!==null){clearInterval(monitorTimer);monitorTimer=null;}
}
function showMonitor(id){
  if(draftLayout||!byMachine(id))return;
  stopMonitor();monitorId=id;monitorPaused=!monitorStatus(byMachine(id),current).executing;monitorAdaptive=false;monitorTick=0;monitorOptions={tab:'joint',metrics:[0,3],range:60,expanded:false,mode:'inside'};
  page='monitor';drawer=null;render();
}
function renderMonitorPage(){
  const panel=document.querySelector('#monitor');
  panel.hidden=page!=='monitor';
  if(panel.hidden){stopMonitor();return;}
  const machine=byMachine(monitorId);
  if(!machine){navigate('workshop');return;}
  const status=monitorStatus(machine,current);
  stopMonitor();
  panel.innerHTML=renderMonitor(machine,status,monitorPaused,monitorAdaptive,monitorOptions);
  panel.dataset.expanded=String(monitorOptions.expanded);
  renderMonitorBottom(panel,machine,status,monitorOptions);
  try{monitorModel=mountMonitorModel(panel.querySelector('#monitor-model'),machine.kind,id=>document.querySelector('[data-action="monitor-part"][data-id="'+id+'"]')?.click());monitorModel.play(!monitorPaused);monitorModel.mode(monitorOptions.mode);monitorModel.trajectory(!!monitorOptions.trajectory);}
  catch{panel.querySelector('#monitor-model').innerHTML='<div class="monitor-model-fallback">设备三维示意需要 WebGL 2<br><small>遥测与任务信息仍可查看</small></div>';}
  panel.querySelectorAll('[data-action="monitor-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===monitorOptions.mode)));
  monitorOptions.onDisplay=(sample,history)=>{
    if(history||!monitorOptions.animationPaused)monitorModel?.sample(sample,history);
    monitorModel?.play(!history&&!!sample?.advancing&&!monitorOptions.animationPaused);
  };
  const tick=()=>{
    monitorOptions.replayAdvance=true;
    updateMonitor(panel,machine,status,monitorTick++,monitorPaused,monitorOptions);
    monitorOptions.replayAdvance=false;
  };
  if(monitorOptions.samples)updateMonitor(panel,machine,status,Math.max(0,monitorTick-1),monitorPaused,monitorOptions);else tick();
  monitorTimer=setInterval(tick,1000);
}
function navigate(next){
  if(draftLayout&&next!=='workshop'){
    const error=document.querySelector('#layout-error');
    if(error)error.textContent='请先保存或取消布局修改。';
    return;
  }
  page=next;
  if(next!=='process'){productWorkspace=false;approvalQueue=false;clearPreview();}
  selectedOrder=null;
  selectedMachine=null;
  drawer=null;
  camera='angle';
  scene?.view(camera);
  render();
}
function openOrder(id, locate=false){
  if(draftLayout)return;
  const order=byOrder(id);
  if(!order) return;
  selectedVersion=null;
  if(locate) page='workshop';
  selectedOrder=id;
  selectedMachine=null;
  drawer='order';
  if(page==='workshop') scene?.view(camera,linked(order));
  render();
}
function openMachine(id, locate=false){
  if(draftLayout){selectElement(id);return;}
  if(!byMachine(id)) return;
  if(locate) page='workshop';
  selectedMachine=id;
  selectedOrder=assignment(id,current).order?.id??null;
  drawer='machine';
  if(page==='workshop') scene?.view(camera,[id]);
  render();
}
function card(machine){
  const {order,operation}=assignment(machine.id,current);
  const status=monitorStatus(machine,current);
  if(compactTags)return `<span class="tag-top"><strong>${machine.id}</strong>${badge(machine.runtime)}</span><span class="tag-task">${operation?escapeHtml(operation.name)+' · '+operation.state:'暂无任务'}</span>`;
  return `<span class="tag-top"><strong>${machine.id}</strong>${badge(machine.runtime)}</span>
    <span class="tag-task">${operation?escapeHtml(operation.name)+' · '+operation.state:'暂无关联任务'}</span>
    ${status.remaining!==null?`<span class="tag-task">${escapeHtml(status.operator)} · 约 ${status.remaining} 分钟</span>`:''}
    ${order?`<span class="tag-order"><span>${order.id} · ${order.state}</span><b>${order.percent}%</b></span>${progress(order)}`:''}`;
}
function renderWorkshop(){
  document.querySelector('#kpis').innerHTML=[
    ['设备与工位',machines.length],['执行中工序',current.flatMap(o=>o.operations).filter(op=>op.state==='执行中').length],
    ['设备告警',machines.filter(m=>m.runtime==='告警').length],['待判定件',current.reduce((sum,o)=>sum+o.hold,0)]
  ].map(([name,value])=>`<div><strong>${value}</strong><small>${name}</small></div>`).join('');
  document.querySelector('#workshop-status-filter').innerHTML=['全部',...runtimeStates].map(state=>{
    const count=state==='全部'?machines.length:machines.filter(m=>m.runtime===state).length;
    return `<button data-action="workshop-filter" data-id="${state}" aria-pressed="${workshopFilter===state}"><span>${state}</span><b>${count}</b></button>`;
  }).join('');
  document.querySelector('[data-action="workshop-compact"]').setAttribute('aria-pressed',String(compactTags));
  document.querySelector('[data-action="workshop-walls"]').setAttribute('aria-pressed',String(showWalls));
  document.querySelector('#workshop-quality').value=workshopQuality;
  const exceptions=machines.filter(m=>m.runtime==='告警'||assignment(m.id,current).operation?.state==='待判定');
  document.querySelector('#exceptions').innerHTML=exceptions.map(machine=>{
    const {order,operation}=assignment(machine.id,current);
    return `<button data-action="machine" data-id="${machine.id}"><span>${badge(operation?.state==='待判定'?'待判定':'告警')} ${machine.id}</span><small>${order?.id??'暂无关联订单'} · ${escapeHtml(operation?.note??(order?.hold?order.hold+' 件待判定':'设备告警'))}</small></button>`;
  }).join('');
  const ids=selectedMachine?[selectedMachine]:linked(byOrder(selectedOrder));
  scene?.update(machine=>({html:card(machine),state:machine.runtime,
    task:assignment(machine.id,current).operation?.state,dimmed:workshopFilter!=='全部'&&machine.runtime!==workshopFilter}),ids,selectedMachine);
  if(!scene){
    fallback.innerHTML=`<p>三维渲染不可用 · 工位平面视图</p><div class="floor-plan spatial-plan">${(draftLayout??layout).filter(item=>draftLayout||item.device&&(workshopFilter==='全部'||byMachine(item.id)?.runtime===workshopFilter||ids.includes(item.id))).map(item=>`<button class="plan-card ${draftLayout&&item.id===layoutSelected?'chosen':''}" data-action="layout-element" data-id="${item.id}" style="left:${(item.x+12)/24*100}%;top:${(item.z+11)/22*100}%">${draftLayout?item.id+' · '+escapeHtml(item.name):card(byMachine(item.id))}</button>`).join('')}</div>`;
  }
}
function stageTrack(order){
  const active=stages.findIndex(stage=>stage.id===orderStage(order));
  return `<div class="order-track" aria-label="当前阶段：${stages[active].label}">${stages.map((stage,index)=>{
    const status=index<active||active===stages.length-1?'done':index===active?'current':'pending';
    return `<div class="track-step ${status} ${index===active&&riskOf(order)?'risk':''}"><span class="track-dot">${status==='done'?'✓':''}</span><small>${stage.short}</small></div>`;
  }).join('')}</div>`;
}
function orderTimelineCard(order){
  const active=orderStage(order);
  const op=order.operations.find(op=>['异常','待判定'].includes(op.state))??order.operations.find(op=>op.state==='执行中')??order.operations.find(op=>['待领','待安排'].includes(op.state));
  const hint=active==='prepare'?'待关联工艺版本':active==='release'?'工艺 '+escapeHtml(order.processVersion)+' · 待发布生产':
    active==='complete'?'合格数量已达标':op?escapeHtml(op.name)+' · '+op.state+(op.machine?' · '+op.machine:''):'待安排工位';
  return `<article class="timeline-card ${riskOf(order)?'at-risk':''}" data-order-id="${order.id}">
    <div class="timeline-ident"><button data-action="order" data-id="${order.id}"><strong>${order.id}</strong><span>${escapeHtml(order.name)}</span></button><small>${escapeHtml(order.customer)}</small>${badge(order.state)}</div>
    <div class="timeline-middle">${stageTrack(order)}<div class="stage-note">${hint}${op?.note?' · '+escapeHtml(op.note):''}</div></div>
    <div class="timeline-result"><div><strong>${order.percent}%</strong><small>${orderLabel(order)}</small></div>${progress(order)}<p>交期 <b>${order.due}</b></p><div class="row-actions">${button('查看详情','order',order.id)}${linked(order).length?button('车间定位','locate',order.id):''}</div></div>
    </article>`;
}
function renderOrders(){
  orderPage.hidden=page!=='orders';
  if(orderPage.hidden) return;
  const visible=current.filter(order=>(filter==='全部'||(filter==='异常订单'?riskOf(order):order.state===filter))&&(stageFilter==='all'||orderStage(order)===stageFilter))
    .sort((a,b)=>orderSort==='due'?a.due.localeCompare(b.due)||a.id.localeCompare(b.id):b.id.localeCompare(a.id));
  const counts=stageCounts(current);
  const activeLabel=stages.find(stage=>stage.id===stageFilter)?.label??'全部阶段';
  orderPage.innerHTML=`<header class="list-head"><div><p class="eyebrow">生产履约</p><h1>订单驾驶舱</h1></div><div class="list-actions"><span class="mode">${current.length} 张订单</span><button class="workflow-button" data-action="new-order">＋ 新增订单</button></div></header>
    <section class="lifecycle-overview" aria-label="履约阶段"><div class="lifecycle-title"><h2>履约阶段</h2><button data-action="stage-filter" data-id="all" aria-pressed="${stageFilter==='all'}">全部阶段 · ${current.length}</button></div>
      <div class="lifecycle-rail">${counts.map(stage=>`<button class="stage-card" data-action="stage-filter" data-id="${stage.id}" aria-pressed="${stageFilter===stage.id}"><span class="stage-name">${stage.label}</span><strong>${stage.count}<small> 单</small></strong><span class="stage-hint">${stage.hint}</span>${stage.risk?`<span class="stage-risk">${stage.risk} 单异常</span>`:''}</button>`).join('')}</div>
    </section>
    <div class="order-controls"><div><h2>${activeLabel} <span class="mode">${visible.length} / ${current.length} 单</span></h2><div class="active-filters"><span>状态</span>${['全部','已登记','草稿','待审核','已审核','已退回','待开工','生产中','受阻','待判定','已完成','异常订单'].map(state=>`<button data-action="filter" data-id="${state}" aria-pressed="${filter===state}">${state}</button>`).join('')}</div></div>
      <div class="order-view-controls"><label>排序 <select id="order-sort"><option value="due" ${orderSort==='due'?'selected':''}>交期优先</option><option value="id" ${orderSort==='id'?'selected':''}>订单编号倒序</option></select></label><div class="switch-view">${[['timeline','时间线'],['table','列表']].map(([id,label])=>`<button data-action="order-view" data-id="${id}" aria-pressed="${orderView===id}">${label}</button>`).join('')}</div></div>
    </div>
    ${!visible.length?`<div class="order-empty">当前筛选下暂无订单 <button data-action="clear-order-filters">查看全部订单</button></div>`:orderView==='timeline'?`<div class="timeline-list">${visible.map(orderTimelineCard).join('')}</div>`:
    `<div class="table-wrap"><table><thead><tr><th>订单 / 产品</th><th>客户</th><th>交期</th><th>订单状态</th><th>技术准备</th><th>合格进度</th><th>关联工位</th><th>操作</th></tr></thead><tbody>
    ${visible.map(order=>`<tr><td><strong>${order.id}</strong><small>${escapeHtml(order.name)}</small></td><td>${escapeHtml(order.customer)}</td><td>${order.due}</td><td>${badge(order.state)}</td><td>${order.processVersion?escapeHtml(order.processVersion):order.lifecycle&&order.lifecycle!=='已发布'?'待关联':'已准备'}</td>
      <td class="table-progress"><span>${orderLabel(order)}</span>${progress(order)}</td><td>${linked(order).join(' · ')||'待分配'}</td><td class="row-actions">${button('查看详情','order',order.id)}${linked(order).length?button('车间定位','locate',order.id):''}</td></tr>`).join('')}</tbody></table></div>`}`;
}
function clearPreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;previewFile=null;}
function showFilePreview(versionId,index){
  const version=versions.find(v=>v.id===versionId),file=version?.files?.[index];
  if(!file)return;
  clearPreview();
  const preview=filePreview(file);
  if(preview.kind==='image'||preview.kind==='pdf')previewUrl=URL.createObjectURL(new Blob([preview.bytes],{type:preview.mime}));
  previewFile={version,file,preview};renderProcess();renderDetail();
}
function previewMarkup(){
  if(!previewFile)return '';
  const {version,file,preview}=previewFile;
  const content=preview.kind==='text'?`<pre>${escapeHtml(preview.text)}</pre>${preview.truncated?'<p class="muted">仅显示前24,000字符</p>':''}`:preview.kind==='image'?`<img src="${previewUrl}" alt="${escapeHtml(file.name)}">`:preview.kind==='pdf'?`<object data="${previewUrl}" type="application/pdf"><p>浏览器无法显示 PDF，请使用下载功能。</p></object>`:'<p class="muted">该格式暂不支持在线预览，可以下载后使用专业软件查看。</p>';
  return `<section class="product-file-preview"><header><div><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(documentKinds[file.kind]??'附件')} · ${escapeHtml(file.version)} · 工艺 ${escapeHtml(version.version)}</small></div><button data-action="close-file-preview">×</button></header>${content}</section>`;
}
function renderProcess(){
  const panel=document.querySelector('#process');
  panel.hidden=page!=='process';if(panel.hidden)return;
  const product=catalog.find(p=>p.id===selectedProduct);
  const category=categories.find(c=>c.id===categorySelection);
  const stateOf=p=>{
    const related=versions.filter(v=>v.name===p.name);
    return related.some(v=>v.lifecycle==='待审核')?'待审核':related.some(v=>v.lifecycle==='已发布')?'已发布':related.length?related.at(-1).lifecycle:'待准备';
  };
  const latestOf=p=>versions.filter(v=>v.name===p.name).findLast(v=>v.lifecycle==='已发布');
  const categoryLabel=p=>categoryPath(categories,categoryIdFor(p,categories)).map(c=>c.name).join(' / ')||'未分类';
  const samplePositions={'PR-001':[0,0],'PR-005':[1,0],'PR-006':[2,0],'PR-002':[0,1],'PR-003':[1,1],'PR-004':[2,1]};
  const photo=(p,detail=false)=>p.image?`<img class="catalog-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}">`:samplePositions[p.id]?`<div class="catalog-thumb sample-thumb"><img src="${productSampleUrl}" alt="${escapeHtml(p.name)}演示图" style="left:${-samplePositions[p.id][0]*100}%;top:${-samplePositions[p.id][1]*100}%"><small>演示图</small></div>`:'<div class="catalog-thumb product-placeholder"><span>◇</span><small>暂无产品图片</small></div>';
  if(approvalQueue&&!productWorkspace){
    const visibleVersions=versions.filter(v=>approvalFilter==='all'||approvalFilter==='pending'&&['待审核','已审核','已退回'].includes(v.lifecycle)||v.lifecycle===approvalFilter);
    panel.innerHTML=`<div class="product-workspace"><header class="workspace-top"><button class="workflow-button" data-action="close-approval-queue">‹ 返回产品库</button><span>工艺审核与发布</span></header><header class="catalog-header"><div><h1>工艺审批工作台</h1><p class="muted">按工艺版本查看审核、退回和待发布事项</p></div></header><div class="approval-queue-kpis">${[['pending','待处理'],['待审核','待审核'],['已审核','待发布'],['已退回','已退回'],['all','全部版本']].map(([id,label])=>`<button data-action="approval-filter" data-id="${id}" aria-pressed="${approvalFilter===id}"><strong>${versions.filter(v=>id==='all'||id==='pending'&&['待审核','已审核','已退回'].includes(v.lifecycle)||v.lifecycle===id).length}</strong><span>${label}</span></button>`).join('')}</div><div class="table-wrap"><table><thead><tr><th>产品</th><th>工艺版本</th><th>来源</th><th>技术准备</th><th>状态</th><th>操作</th></tr></thead><tbody>${visibleVersions.map(v=>`<tr><td>${escapeHtml(v.name)}</td><td>${escapeHtml(v.version)}</td><td>${escapeHtml(v.sourceProduct??'独立工艺')}</td><td>${processReadiness(v).filter(c=>c.ok).length}/4</td><td>${badge(v.lifecycle)}</td><td>${button('查看 / 处理','view-process',v.id)}</td></tr>`).join('')||'<tr><td colspan="6">当前暂无工艺版本</td></tr>'}</tbody></table></div></div>`;return;
  }
  if(productWorkspace&&product){
    const related=versions.filter(v=>v.name===product.name),latest=latestOf(product),active=related.find(v=>v.id===workspaceVersion)??latest??related.at(-1);
    workspaceVersion=active?.id??null;
    const parent=catalog.find(p=>p.id===product.parentId);
    const summary=`<div class="workspace-product-info">${photo(product)}<div><h1>${escapeHtml(product.name)}</h1><p>${escapeHtml(product.code||'待补编号')} · ${escapeHtml(categoryLabel(product))} · ${escapeHtml(product.material||'材料待维护')}</p>${badge(stateOf(product))} <span class="mode">当前发布工艺 ${escapeHtml(latest?.version??'待准备')}</span></div><div class="workflow-actions">${button('编辑档案','edit-product',product.id)}${button('新增衍生','derive-product',product.id)}${button('新建工艺版本','new-process',product.id)}${button('创建订单','product-order',product.id)}</div></div>`;
    const readiness=active?processReadiness(active):[];
    const checkMarkup=readiness.length?`<div class="readiness-checks">${readiness.map(c=>`<span class="${c.ok?'ok':'pending'}">${c.ok?'✓':'○'} ${escapeHtml(c.label)}</span>`).join('')}</div>`:'<p class="muted">尚未建立工艺版本</p>';
    const versionPicker=`<div class="workspace-version-bar"><label>工艺版本<select id="workspace-version">${related.map(v=>`<option value="${v.id}" ${v.id===active?.id?'selected':''}>${escapeHtml(v.version)} · ${escapeHtml(v.lifecycle)}</option>`).join('')||'<option value="">暂无版本</option>'}</select></label>${active?badge(active.lifecycle)+button('版本详情 / 审核','view-process',active.id):''}${active?.lifecycle==='已发布'?button('新建修订','fork-process',active.id):''}${button('从已有工艺复用','choose-template',product.id)}</div>`;
    const rows=documentRows(documentHistory?related:active?[active]:[]).filter(row=>documentFilter==='all'||row.file.kind===documentFilter);
    const docs=`<div class="workspace-doc-controls"><div class="switch-view">${[['all','所有资料'],...Object.entries(documentKinds)].map(([id,label])=>`<button data-action="document-filter" data-id="${id}" aria-pressed="${documentFilter===id}">${label}</button>`).join('')}</div><label><input id="document-history" type="checkbox" ${documentHistory?'checked':''}> 全部工艺版本</label></div>${documentTable(rows)}${drawer==='version'?'':previewMarkup()}`;
    const route=active?`<div class="workspace-route">${active.operations.map((op,i)=>`<article><span class="route-index">${String(i+1).padStart(2,'0')}</span><div><h3>${escapeHtml(op.name)}</h3><p>${escapeHtml(op.machine??'待分配')} · ${escapeHtml(byMachine(op.machine)?.name??'')}</p>${op.program?`<small>NC：${escapeHtml(op.program.name)} · ${escapeHtml(op.program.version)}</small>`:''}</div></article>`).join('')}</div>`:'<p class="muted">暂无工艺路线</p>';
    const programs=active?`<div class="table-wrap"><table><thead><tr><th>工序</th><th>设备</th><th>程序文件</th><th>版本</th><th>附件</th></tr></thead><tbody>${active.operations.map(op=>{const index=active.files.findIndex(f=>f.kind==='program'&&f.name===op.program?.name&&f.version===op.program?.version);return `<tr><td>${escapeHtml(op.name)}</td><td>${escapeHtml(op.machine)}</td><td>${escapeHtml(op.program?.name??'未关联')}</td><td>${escapeHtml(op.program?.version??'—')}</td><td>${index>=0?`<button class="workflow-button" data-action="preview-product-file" data-id="${active.id}" data-file-index="${index}">预览</button>`:'未关联同名同版本附件'}</td></tr>`;}).join('')}</tbody></table></div>${drawer==='version'?'':previewMarkup()}`:'<p class="muted">暂无程序资料</p>';
    const history=active?`<div class="approval-flow">${['草稿','待审核','已审核','已发布'].map(step=>`<span class="${step===active.lifecycle?'active':''}">${step}</span>`).join('')}</div>${checkMarkup}${active.lifecycle==='已退回'?'<p class="monitor-alarm">已退回，修改后可重新提交审核。</p>':''}<div class="workspace-history">${active.history.map(log=>`<div><time>${escapeHtml(log.time)}</time><strong>${escapeHtml(log.action)}</strong><p>${escapeHtml(log.note||'')}</p></div>`).join('')}</div>`:'<p class="muted">暂无审核记录</p>';
    const orderList=current.filter(o=>o.name===product.name).map(o=>`<tr><td>${o.id}</td><td>${escapeHtml(o.customer)}</td><td>${badge(o.state)}</td><td>${escapeHtml(o.processVersion??(o.lifecycle?'待关联':'A.1（预置）'))}</td><td>${orderLabel(o)}</td><td>${button('查看订单','operator-order',o.id)}</td></tr>`).join('');
    panel.innerHTML=`<div class="product-workspace"><header class="workspace-top"><button class="workflow-button" data-action="close-product-workspace">‹ 返回产品库</button><span>${escapeHtml(categoryLabel(product))} / ${escapeHtml(product.name)}</span></header>${summary}<nav class="product-tabs">${[['overview','产品概览'],['documents','图纸与技术资料'],['route','工艺与工序'],['programs','加工程序'],['approvals','审核与发布'],['orders','关联订单']].map(([id,label])=>`<button data-action="workspace-tab" data-id="${id}" aria-pressed="${workspaceTab===id}">${label}</button>`).join('')}</nav>
    ${['documents','route','programs','approvals'].includes(workspaceTab)?versionPicker:''}
    ${workspaceTab==='documents'?docs:workspaceTab==='route'?route:workspaceTab==='programs'?programs:workspaceTab==='approvals'?history:workspaceTab==='orders'?`<div class="table-wrap"><table><thead><tr><th>订单</th><th>客户</th><th>状态</th><th>工艺版本</th><th>进度</th><th>操作</th></tr></thead><tbody>${orderList||'<tr><td colspan="6">暂无订单</td></tr>'}</tbody></table></div>`:`<div class="workspace-overview-grid"><section class="workspace-overview"><h3>基本信息</h3>${metric('来源产品',parent?escapeHtml(parent.name):'基础产品')}${metric('分类',escapeHtml(categoryLabel(product)))}${metric('材料',escapeHtml(product.material||'待维护'))}${metric('已发布工艺',escapeHtml(latest?.version??'待准备'))}<p>${escapeHtml(product.description||'')}</p>${product.difference?`<p class="difference">${escapeHtml(product.difference)}</p>`:''}${button('查看衍生关系','view-family',product.id)}</section><section class="workspace-overview"><h3>技术准备</h3>${checkMarkup}<div class="workflow-actions">${button('从已有工艺复用','choose-template',product.id)}${button('新建工艺版本','new-process',product.id)}</div><h3>工艺版本</h3>${related.map(v=>`<div class="workspace-version-row"><strong>${escapeHtml(v.version)}</strong>${badge(v.lifecycle)}<span>${v.operations.length} 道工序 · ${v.files.length} 份资料</span>${button('查看','view-process',v.id)}</div>`).join('')||'<p class="muted">暂无版本</p>'}</section><section class="workspace-overview"><h3>关联订单</h3>${metric('订单总数',current.filter(o=>o.name===product.name).length+' 单')}${metric('已发布生产',current.filter(o=>o.name===product.name&&(!o.lifecycle||o.lifecycle==='已发布')).length+' 单')}${metric('待技术准备',current.filter(o=>o.name===product.name&&o.lifecycle==='已登记'&&!o.processVersionId).length+' 单')}${button('查看订单','workspace-tab','orders')}</section></div>`}
    </div>`;return;
  }
  const visible=catalog.filter(p=>inCategory(p,categorySelection,categories)&&
    (p.name+' '+p.code+' '+(p.material??'')).toLowerCase().includes(productSearch.toLowerCase())&&
    (productStatus==='全部'||stateOf(p)===productStatus)&&(productMaterial==='全部'||p.material===productMaterial))
    .sort((a,b)=>productSort==='code'?String(a.code).localeCompare(String(b.code)):a.name.localeCompare(b.name,'zh-CN'));
  function tree(parentId,depth=0){
    return categories.filter(c=>c.parentId===parentId).map(c=>{
      const hasChildren=categories.some(n=>n.parentId===c.id),count=catalog.filter(p=>inCategory(p,c.id,categories)).length;
      return `<div class="category-node" style="--depth:${depth}"><button class="category-toggle" data-action="toggle-category" data-id="${c.id}" ${hasChildren?'':'disabled'}>${hasChildren?(collapsed.has(c.id)?'▸':'▾'):'·'}</button><button data-action="select-category" data-id="${c.id}" aria-current="${categorySelection===c.id}"><span class="folder-icon">▱</span><span>${escapeHtml(c.name)}</span><b>${count}</b></button></div>${hasChildren&&!collapsed.has(c.id)?tree(c.id,depth+1):''}`;
    }).join('');
  }
  const selectionBox=p=>`<input class="catalog-select" type="checkbox" data-product-select="${p.id}" aria-label="选择 ${escapeHtml(p.name)}" ${selectedProducts.has(p.id)?'checked':''}>`;
  const cards=visible.map(p=>`<article class="catalog-card ${product?.id===p.id&&productDetailOpen?'selected':''}">${selectionBox(p)}<button data-action="select-product" data-id="${p.id}" class="catalog-card-main">${photo(p)}<div class="catalog-card-info"><div><strong>${escapeHtml(p.name)}</strong>${badge(stateOf(p))}</div><small>${escapeHtml(p.code||'待补编号')}</small><p>材料 · ${escapeHtml(p.material||'待维护')}</p><p>当前工艺 · ${escapeHtml(latestOf(p)?.version??'待准备')}</p></div></button></article>`).join('');
  const rows=visible.map(p=>`<tr><td>${selectionBox(p)}</td><td><button data-action="select-product" data-id="${p.id}"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.code||'待补编号')}</small></button></td><td>${escapeHtml(categoryLabel(p))}</td><td>${escapeHtml(p.material||'—')}</td><td>${badge(stateOf(p))}</td><td>${escapeHtml(latestOf(p)?.version??'—')}</td><td>${button('查看详情','select-product',p.id)}</td></tr>`).join('');
  const families=availableFamilies(visible,catalog);
  const activeFamily=families.find(f=>f.id===selectedFamily)??families.find(f=>f.id===familyRoot(product,catalog)?.id)??families[0];
  if(activeFamily)selectedFamily=activeFamily.id;
  const members=familyMembers(activeFamily,catalog);
  const graphNodes=new Set();
  function graphNode(node){
    if(graphNodes.has(node.id))return '';
    graphNodes.add(node.id);
    const children=members.filter(item=>item.product.parentId===node.id&&!graphNodes.has(item.product.id)).map(item=>graphNode(item.product)).join('');
    return `<li><button class="family-node ${productDetailOpen&&node.id===product?.id?'selected':''}" data-action="select-product" data-id="${node.id}">${photo(node)}<div class="family-node-info"><small>${escapeHtml(node.code||'待补编号')}</small><strong>${escapeHtml(node.name)}</strong>${badge(stateOf(node))}<small>${escapeHtml(node.material||'材料待维护')} · ${escapeHtml(latestOf(node)?.version??'待准备')}</small>${node.parentId?'':'<span class="family-base">基础产品</span>'}</div></button>${children?`<ul>${children}</ul>`:''}</li>`;
  }
  const familyGraph=productView==='family'&&activeFamily?`<section class="family-section"><header class="family-header"><div><h2>${escapeHtml(activeFamily.code||'产品族')} · ${escapeHtml(activeFamily.name)}系列</h2><small>${members.length} 个产品 · ${Math.max(0,...members.map(m=>m.depth))+1} 层</small></div><label>产品族<select id="family-choice">${families.map(f=>`<option value="${f.id}" ${f.id===activeFamily.id?'selected':''}>${escapeHtml(f.code||'待补编号')} · ${escapeHtml(f.name)}</option>`).join('')}</select></label></header><p class="family-context">显示该产品族的完整衍生关系</p><div class="family-scroll"><ul class="family-tree">${graphNode(activeFamily)}</ul></div></section>`:'<div class="catalog-empty">当前目录暂无产品族</div>';
  let productDetail='';
  if(productDetailOpen&&product&&!drawer){
    const related=versions.filter(v=>v.name===product.name),orders=current.filter(o=>o.name===product.name),parent=catalog.find(p=>p.id===product.parentId),children=catalog.filter(p=>p.parentId===product.id),latest=latestOf(product);
    const versionTable=`<div class="catalog-version-list">${related.map(v=>`<button data-action="view-process" data-id="${v.id}"><strong>${escapeHtml(v.version)}</strong>${badge(v.lifecycle)}<small>${v.operations.length} 道工序 · ${v.files.length} 份资料</small><span>›</span></button>`).join('')||'<p class="muted">暂无工艺版本</p>'}</div>`;
    const route=latest?`<div class="route-strip">${latest.operations.map((op,i)=>`<div><small>${i+1}</small><strong>${escapeHtml(op.name)}</strong><small>${escapeHtml(op.machine??'待分配')}</small></div>`).join('')}</div>`:'<p class="muted">暂无已发布工艺</p>';
    const orderList=orders.map(o=>`<div class="row"><div><strong>${o.id}</strong><small>${escapeHtml(o.customer)} · ${o.due}</small></div><div>${badge(o.state)} ${o.good}/${o.quantity} 件</div>${button('查看','operator-order',o.id)}</div>`).join('')||'<p class="muted">暂无关联订单</p>';
    productDetail=`<aside class="catalog-detail"><div class="catalog-detail-head"><div><h2>${escapeHtml(product.name)}</h2><small>${escapeHtml(product.code||'待补编号')}</small></div><button data-action="close-product-detail" aria-label="关闭产品详情">×</button></div><div class="catalog-mini-summary">${photo(product,true)}<div>${badge(stateOf(product))}${metric('分类',escapeHtml(categoryLabel(product)))}${metric('材料',escapeHtml(product.material||'待维护'))}${metric('工艺',escapeHtml(latest?.version??'待准备'))}</div></div>
    <div class="workflow-actions"> ${button('完整详情','open-product-workspace',product.id)}${button('编辑档案','edit-product',product.id)}${button('新增衍生','derive-product',product.id)}${button('衍生关系','view-family',product.id)}</div><div class="product-tabs">${[['overview','概览'],['versions','工艺与资料'],['orders','关联订单']].map(([id,label])=>`<button data-action="product-tab" data-id="${id}" aria-pressed="${productTab===id}">${label}</button>`).join('')}</div>
    ${productTab==='overview'?`<h3>产品信息</h3>${metric('来源产品',parent?button(escapeHtml(parent.name),'select-product',parent.id):'基础产品')}${metric('产品族',escapeHtml(familyRoot(product,catalog)?.code||'待补编号'))}${metric('直接衍生',children.length+' 个')}${children.length?`<div class="catalog-related-products">${children.map(child=>button(escapeHtml(child.name),'select-product',child.id)).join('')}</div>`:''}<p>${escapeHtml(product.description||'')}</p>${product.difference?`<p class="difference">${escapeHtml(product.difference)}</p>`:''}<h3>工艺路线</h3>${route}<h3>工艺版本</h3>${versionTable}<h3>关联订单</h3>${orderList}`:productTab==='versions'?`<h3>全部工艺版本</h3>${versionTable}${button('＋ 新建工艺版本','new-process',product.id)}`:`<h3>关联订单</h3>${orderList}`}
    </aside>`;
  }
  panel.innerHTML=`<div class="catalog-workspace ${productDetail?'with-product-detail':''}"><aside class="catalog-directory"><div class="catalog-dir-head"><h2>分类目录</h2>${button('＋','new-category')}</div><div class="category-root"><button data-action="select-category" data-id="all" aria-current="${categorySelection==='all'}"><span>▱ 全部产品</span><b>${catalog.length}</b></button></div>${tree(null)}<div class="category-root"><button data-action="select-category" data-id="uncategorized" aria-current="${categorySelection==='uncategorized'}"><span>▱ 未分类</span><b>${catalog.filter(p=>!categoryIdFor(p,categories)).length}</b></button></div>
  ${category?`<div class="category-tools">${button('新增子分类','new-category',category.id)}${button('编辑 / 移动','edit-category',category.id)}</div>`:''}</aside>
  <section class="catalog-main"><header class="catalog-header"><div><p class="eyebrow">${escapeHtml(categoryPath(categories,categorySelection).map(c=>c.name).join(' / ')||'产品技术资料')}</p><h1>产品库</h1></div><button class="workflow-button" data-action="new-category">新增分类</button><button class="workflow-button" data-action="open-approval-queue">工艺审批 · ${versions.filter(v=>v.lifecycle==='待审核'||v.lifecycle==='已审核').length}</button><button class="primary" data-action="new-product">＋ 新增产品</button></header>
  <div class="catalog-filterbar"><strong>${visible.length} 个产品</strong><input id="product-search" placeholder="搜索名称、编号、材料" value="${escapeHtml(productSearch)}"><select id="product-status" aria-label="工艺状态">${['全部','已发布','待审核','草稿','已审核','已退回','待准备'].map(x=>`<option value="${x}" ${productStatus===x?'selected':''}>${x==='全部'?'全部状态':x}</option>`).join('')}</select><select id="product-material" aria-label="材料">${['全部',...new Set(catalog.map(p=>p.material).filter(Boolean))].map(x=>`<option value="${escapeHtml(x)}" ${productMaterial===x?'selected':''}>${escapeHtml(x==='全部'?'全部材料':x)}</option>`).join('')}</select></div>
  <div class="catalog-viewbar"><div class="switch-view">${[['cards','卡片'],['list','列表'],['family','衍生关系']].map(([id,label])=>`<button data-action="product-view" data-id="${id}" aria-pressed="${productView===id}">${label}</button>`).join('')}</div><label>排序 <select id="product-sort"><option value="name" ${productSort==='name'?'selected':''}>名称</option><option value="code" ${productSort==='code'?'selected':''}>编号</option></select></label></div>
  ${selectedProducts.size&&productView!=='family'?`<div class="catalog-batch"><span>已选择 ${selectedProducts.size} 项</span><select id="batch-category">${categoryOptions(categories,null)}</select>${button('移动分类','batch-move')}${button('取消选择','clear-products')}</div>`:''}
  ${productView==='family'?familyGraph:!visible.length?'<div class="catalog-empty">当前目录或筛选条件下暂无产品</div>':productView==='cards'?`<div class="catalog-grid">${cards}</div>`:`<div class="table-wrap"><table class="catalog-list"><thead><tr><th>选择</th><th>产品 / 编号</th><th>分类</th><th>材料</th><th>工艺状态</th><th>工艺版本</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`}</section>${productDetail}</div>`;
}
function storeVersion(version){
  const next=[...versions.filter(v=>v.id!==version.id),version];
  persistVersions(next);versions=next;
}
function renderVersion(version){
  if(!version)return '<p class="muted">工艺版本不存在，重新选择产品。</p>';
  const source=versions.find(v=>v.id===version.sourceVersionId);
  const diff=source?compareVersions(source,version):null;
  const comparison=diff?`<h3>与来源工艺对比</h3><div class="version-diff">${[...diff.operations.map(r=>({name:'工序 '+r.index+' '+(r.after?.name??r.before?.name),change:r.change})),...diff.files.map(r=>({name:r.after?.name??r.before?.name,change:r.change}))].filter(r=>r.change!=='未变化').map(r=>`<div><span>${escapeHtml(r.name)}</span><b>${r.change}</b></div>`).join('')||'<p class="muted">工序及资料均未变化</p>'}</div>`:'';
  const actions={草稿:[['编辑工艺','edit-process'],['提交审核','pv-submit']],待审核:[['审核通过','pv-approve'],['退回修改','pv-reject']],已退回:[['编辑工艺','edit-process']],已审核:[['发布工艺','pv-publish']]}[version.lifecycle]??[];
  return `<h2>${escapeHtml(version.name)}</h2>${metric('工艺版本',escapeHtml(version.version)+' '+badge(version.lifecycle))}${version.sourceVersionId?metric('工艺来源',escapeHtml(version.sourceProduct+' / '+version.sourceVersion)):''}<div class="readiness-checks">${processReadiness(version).map(c=>`<span class="${c.ok?'ok':'pending'}">${c.ok?'✓':'○'} ${escapeHtml(c.label)}</span>`).join('')}</div>
    <h3>工艺路线</h3>${version.operations.map(op=>metric(escapeHtml(op.name),op.machine)+(op.program?metric('加工程序',escapeHtml(op.program.name)+' · '+escapeHtml(op.program.version)):'')).join('')}
     ${comparison}<h3>技术资料</h3>${documentTable(documentRows([version]))}${previewMarkup()}<h3>审核与发布记录</h3><ol class="history">${version.history.map(log=>`<li>${log.action}<small>${log.time}</small>${escapeHtml(log.note)}</li>`).join('')}</ol>
    ${version.lifecycle==='待审核'?'<label class="review-note">审核意见<input id="review-note" maxlength="160"></label>':''}
    <p id="workflow-error" role="alert"></p><div class="workflow-actions">${actions.map(([label,action])=>button(label,action,version.id)).join('')}
    ${version.lifecycle==='已发布'?button('新建差异版本','fork-process',version.id):''}`;
}
function renderDetail(){
  detail.hidden=!drawer;
  if(!drawer) return;
  const order=byOrder(selectedOrder);
  const machine=byMachine(selectedMachine);
  let body;
  const version=versions.find(v=>v.id===selectedVersion);
  if(drawer==='template-picker'){
    const target=templateTarget;
    const applicable=versions.filter(v=>v.lifecycle==='已发布');
    body=`<h2>${escapeHtml(target?.name)}</h2><p class="muted">选择已发布工艺作为新草稿的来源。</p><form id="template-form"><label>来源工艺<select name="source" required><option value="">请选择</option>${applicable.map(v=>`<option value="${v.id}">${escapeHtml(v.name)} · ${escapeHtml(v.version)} · ${v.operations.length} 道工序 · ${v.files.length} 份资料</option>`).join('')}</select></label><label><input type="checkbox" name="copyFiles" checked> 同产品修订保留原文件</label><p class="muted">跨产品复用工序模板，需补充该产品专用图纸及工艺文件，独立审核。</p><p id="edit-error" role="alert"></p><button class="primary">创建工艺草稿</button></form>`;
  }else if(drawer==='product-editor'){
    body=productEditor(editProduct,parentProduct,categories,categories.find(c=>c.id===categorySelection)?.id);
  }else if(drawer==='category-editor'){
    body=categoryEditor(categories,editCategory,categories.find(c=>c.id===categorySelection)?.id);
  }else if(drawer==='process-editor'){
    body=processEditor(version??versionDraft);
  }else if(drawer==='version'){
    body=renderVersion(version);
  }else if(drawer==='editor'){
    body=editor(order,orderProductPrefill);
  }else if(drawer==='machine'){
    const {operation}=assignment(machine.id,current);
    const status=monitorStatus(machine,current);
    body=`<p class="eyebrow">${machine.id}</p><h2>${escapeHtml(machine.name)}</h2>
      ${metric('操作人员',escapeHtml(status.operator))}${metric('预计剩余时间',status.remaining===null?'—':status.remaining+' 分钟')}
      ${machine.kind!=='qc'?`<button class="primary" data-action="monitor-open" data-id="${machine.id}">设备全景监控</button>`:''}
      ${metric('设备运行',badge(machine.runtime))}${metric('状态来源',['未采集','人工工位'].includes(machine.runtime)?machine.runtime:'预置采集值')}
      ${metric('工序任务',operation?escapeHtml(operation.name)+' '+badge(operation.state):'暂无任务')}
      ${operation?.note?metric('异常原因',operation.note):''}
      ${order?`<div class="divider"></div>${metric('关联订单',order.id+' '+badge(order.state))}
        <p>${escapeHtml(order.name)}</p>${metric('订单合格',orderLabel(order))}${progress(order)}
        ${order.hold?metric('待判定',order.hold+' 件'):''}<button class="primary" data-action="order" data-id="${order.id}">查看订单详情</button>`:''}`;
  }else{
    body=`<p class="eyebrow">${order.id} · ${escapeHtml(order.customer)}</p><h2>${escapeHtml(order.name)}</h2>
      ${metric('交期 '+order.due,badge(order.state))}
      <div class="quantity"><strong>${order.good}</strong> / ${order.quantity}<small>件已合格</small></div>${progress(order)}
      <div class="divider"></div><h3>执行工序 <small>累计处理数量</small></h3>
      ${order.operations.map(op=>`<div class="row"><div><strong>${escapeHtml(op.name)}</strong><small>${op.machine?button(op.machine,'machine',op.machine):'待分配'}</small>${op.note?`<small>${op.note}</small>`:''}</div><div>${badge(op.state)}<small>${op.done} / ${order.quantity} 件</small></div></div>`).join('')}
      ${order.batch&&report.phase!=='reported'?metric('本批待检',order.batch+' 件'):''}
      ${order.batch&&report.phase==='reported'?metric('最近报工 · QC-01','+'+report.good+' 件合格')+metric('待判定',order.hold+' 件'):''}
      <div class="divider"></div>${order.processVersion?metric('已关联工艺版本',escapeHtml(order.processVersion)):''}${catalog.find(p=>p.name===order.name)?button('查看产品档案','order-product',catalog.find(p=>p.name===order.name).id):''}${renderFiles(order)}
      ${order.lifecycle?renderLifecycle(order):''}
      ${page==='orders'&&linked(order).length?`<button class="primary" data-action="locate" data-id="${order.id}">在车间定位</button>`:''}`;
  }
  detail.innerHTML=`<div class="drawer-head"><h1>${drawer==='template-picker'?'复用工艺模板':drawer==='category-editor'?(editCategory?'编辑分类':'新增分类'):drawer==='product-editor'?(editProduct?'编辑产品':'新增产品'):drawer==='process-editor'?'编辑工艺版本':drawer==='version'?'工艺版本详情':drawer==='editor'?(order?'编辑订单':'新增订单'):drawer==='machine'?'设备详情':'订单详情'}</h1><button data-action="close" aria-label="关闭详情">×</button></div>${body}`;
}
function renderLifecycle(order){
  if(order.lifecycle!=='已发布'){
    const available=versions.filter(v=>v.name===order.name&&v.lifecycle==='已发布');
    return `<div class="divider"></div><h3>技术准备</h3>${metric('工艺版本',escapeHtml(order.processVersion||'待关联'))}
      <label class="review-note">选择已发布版本<select id="version-choice"><option value="">请选择</option>${available.map(v=>`<option value="${v.id}" ${order.processVersionId===v.id?'selected':''}>${escapeHtml(v.version)} · ${v.operations.length} 道工序 · ${v.files.length} 份资料</option>`).join('')}</select></label>
      <div class="workflow-actions">${button('关联工艺','bind-process',order.id)}${button('新建工艺版本','order-process',order.id)}${button('复用工艺模板','order-template',order.id)}${button('编辑订单','edit-order',order.id)}</div>
      <p class="muted">${available.length?'选定版本后可直接发布生产。':'暂无已发布工艺，请新建并审核发布。'}</p>
      <p id="workflow-error" role="alert"></p><div class="workflow-actions">${button('发布生产','publish',order.id)}</div>
      <h3>订单记录</h3><ol class="history">${(order.history??[]).map(log=>`<li>${log.action}<small>${log.time}</small>${escapeHtml(log.note)}</li>`).join('')}</ol>`;
  }
  const actions={
    草稿:[['编辑草稿','edit-order'],['提交审核','submit']],
    待审核:[['审核通过','approve'],['退回修改','reject']],
    已退回:[['修改订单','edit-order']],
    已审核:[['发布生产','publish']]
  }[order.lifecycle]??[];
  return `<div class="divider"></div><h3>审核与发布</h3>${metric('发布流程',badge(order.lifecycle))}
    <ol class="history">${order.history.map(log=>`<li><strong>${log.action}</strong><small>${log.time}</small>${log.note?`<span>${escapeHtml(log.note)}</span>`:''}</li>`).join('')}</ol>
    ${order.lifecycle==='待审核'?'<label class="review-note">审核意见<input id="review-note" maxlength="160" placeholder="退回时必填"></label>':''}
    <p id="workflow-error" role="alert"></p><div class="workflow-actions">${actions.map(([label,action])=>button(label,action,order.id)).join('')}</div>`;
}
function renderOperator(){
  operator.hidden=page!=='operator';
  if(operator.hidden) return;
  operator.innerHTML=`<article class="glass task-card"><p class="eyebrow">现场任务 · QC-01</p><h1>${report.phase==='claimed'?'终检报工':'终检任务'}</h1>
    <p class="muted">${demoOrder.id} · ${demoOrder.name} · ${demoOrder.batch} 件</p>
    ${report.phase==='ready'?'<button class="primary" data-action="claim">领单</button>':report.phase==='claimed'?`<form id="report">
    <label>合格数量<input name="good" type="number" min="0" max="${demoOrder.batch}" step="1" required></label>
    <label>待判定数量<input name="hold" type="number" min="0" max="${demoOrder.batch}" step="1" required></label>
    <p class="muted">两项合计须为本批 ${demoOrder.batch} 件。</p><p id="report-error" role="alert"></p>
    <button class="primary">提交报工</button></form>`:
    `<p role="status">报工已提交 · ${report.good} 件合格 · ${report.hold} 件待判定</p><button class="primary" data-action="locate" data-id="${demoOrder.id}">回看订单</button>`}
    <button class="subtle" data-action="reset-report">重置演示</button></article>
    ${custom.some(o=>o.lifecycle==='已发布')?`<article class="glass task-card"><h2>已发布生产任务</h2>
      ${current.filter(o=>o.lifecycle==='已发布').map(o=>{
        const op=o.operations.find(op=>op.state!=='已完成');
        return `<div class="published-task"><strong>${o.id} · ${escapeHtml(o.name)}</strong><small>${op?escapeHtml(op.name)+' · '+op.machine+' · '+op.state:'全部工序已完成'}</small>
          ${op&&['待领','待安排','执行中'].includes(op.state)?button(op.state==='待领'?'领单':op.state==='待安排'?'安排工位':'整批完工','production-task',o.id):''}
          ${button('查看订单','operator-order',o.id)}</div>`;
      }).join('')}<p id="task-error" role="alert"></p></article>`:''}`;
}
function render(){
  products.innerHTML=[...new Set(catalog.map(v=>v.name))].map(name=>`<option value="${escapeHtml(name)}"></option>`).join('');
  applyTheme();
  document.body.dataset.editing=String(Boolean(draftLayout));
  document.body.dataset.page=page;
  scene?.setActive(page==='workshop');
  document.body.dataset.detail=String(Boolean(drawer||draftLayout));
  for(const b of app.querySelectorAll('nav button,.tools button')) b.setAttribute('aria-pressed',String(b.dataset.action==='pan'?pan:[page,camera].includes(b.dataset.action)));
  renderWorkshop(); renderOrders(); renderProcess(); renderDetail(); renderOperator(); renderLayoutEditor(); renderMonitorPage();
}
function search(){
  const term=query.value.trim().toUpperCase();
  if(!term){results.hidden=true;return;}
  results.innerHTML=current.filter(o=>(o.id+' '+o.name).toUpperCase().includes(term)).map(o=>button(o.id+' · '+escapeHtml(o.name),linked(o).length?'locate':'operator-order',o.id)).join('')+
    machines.filter(m=>(m.id+' '+m.name).toUpperCase().includes(term)).map(m=>button(m.id+' · '+escapeHtml(m.name),'locate-machine',m.id)).join('')+catalog.filter(p=>(p.code+' '+p.name).toUpperCase().includes(term)).map(p=>button(escapeHtml(p.code||'产品')+' · '+escapeHtml(p.name),'order-product',p.id)).join('');
  if(!results.innerHTML) results.textContent='未找到匹配订单、设备或产品';
  results.hidden=false;
}
function closeDrawer(){
  clearPreview();drawer=null; selectedOrder=null; selectedMachine=null;
  if(page==='workshop') scene?.view(camera);
  render();
}
query.addEventListener('input',search);
query.addEventListener('focus',search);
app.querySelector('.search').addEventListener('submit',e=>{e.preventDefault();search();results.querySelector('button')?.click();});
document.addEventListener('click',e=>{
  if(!e.target.closest('.search-wrap')) results.hidden=true;
  const control=e.target.closest('[data-action]');
  if(!control) return;
  const {action,id}=control.dataset;
  results.hidden=true;
  if(action==='monitor-open'){showMonitor(id);return;}
  if(action==='monitor-back'){navigate('workshop');return;}
  if(action==='monitor-mode'){
    monitorOptions.mode=id;monitorModel?.mode(id);
    document.querySelector('#monitor-path-legend').hidden=!monitorOptions.trajectory||id==='outside';
    document.querySelectorAll('[data-action="monitor-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));return;
  }
  if(action==='monitor-trajectory'){
    monitorOptions.trajectory=!monitorOptions.trajectory;
    if(monitorOptions.trajectory&&monitorOptions.mode==='outside'){
      monitorOptions.mode='detail';monitorModel?.mode('detail');
      document.querySelectorAll('[data-action="monitor-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id==='detail')));
    }
    monitorModel?.trajectory(monitorOptions.trajectory);
    control.setAttribute('aria-pressed',String(monitorOptions.trajectory));
    document.querySelector('#monitor-path-legend').hidden=!monitorOptions.trajectory||monitorOptions.mode==='outside';return;
  }
  if(action==='monitor-tab'||action==='monitor-expand'){
    const panel=document.querySelector('#monitor');
    if(action==='monitor-tab'){monitorOptions.tab=id;panel.querySelectorAll('[data-action="monitor-tab"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));}
    else{monitorOptions.expanded=!monitorOptions.expanded;panel.dataset.expanded=String(monitorOptions.expanded);control.textContent=monitorOptions.expanded?'收起 ↑':'展开 ↑';}
    renderMonitorBottom(panel,byMachine(monitorId),monitorStatus(byMachine(monitorId),current),monitorOptions);
    updateMonitor(panel,byMachine(monitorId),monitorStatus(byMachine(monitorId),current),Math.max(0,monitorTick-1),monitorPaused,monitorOptions);return;
  }
  if(action==='monitor-part'){
    const info=document.querySelector('#monitor-part-info');info.hidden=false;monitorModel?.selectPart(id);
    const status=monitorStatus(byMachine(monitorId),current);
    info.textContent=id==='spindle'?'主轴 · 查看右侧模拟转速与负载':id==='table'?'加工区域 · '+(status.operation?.name??'暂无工序'):'操作面板 · '+(status.order?.id??'暂无程序');
    const focus=document.createElement('button');focus.className='workflow-button';focus.dataset.action='monitor-part-focus';focus.dataset.id=id;focus.textContent='定位部件';info.append(focus);
    return;
  }
  if(action==='monitor-part-focus'){
    if(id!=='panel'&&monitorOptions.mode==='outside'){
      monitorOptions.mode='inside';monitorModel?.mode('inside');
      document.querySelectorAll('[data-action="monitor-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id==='inside')));
    }
    document.querySelector('#monitor-path-legend').hidden=!monitorOptions.trajectory||monitorOptions.mode==='outside';monitorModel?.focus(id);return;
  }
  if(action==='monitor-front'||action==='monitor-angle'){monitorModel?.view(action==='monitor-front');return;}
  if(action==='monitor-motion'){monitorOptions.animationPaused=!monitorOptions.animationPaused;control.textContent=monitorOptions.animationPaused?'播放动画':'暂停动画';return;}
  if(action==='monitor-stop'){monitorPaused=!monitorPaused;renderMonitorPage();return;}
  if(action==='monitor-replay-step'||action==='monitor-replay-play'){
    if(action==='monitor-replay-step'){monitorOptions.replayPlaying=false;selectReplay(monitorOptions,Number(id));}
    else{
      monitorOptions.replayPlaying=!monitorOptions.replayPlaying;
      if(monitorOptions.replayPlaying&&(monitorOptions.selectedTick==null||monitorOptions.selectedTick===monitorOptions.samples.at(-1)?.tick)){
        monitorOptions.selectedTick=monitorOptions.samples[Math.max(0,monitorOptions.samples.length-(monitorOptions.range??60))].tick;
      }
    }
    updateMonitor(document.querySelector('#monitor'),byMachine(monitorId),monitorStatus(byMachine(monitorId),current),Math.max(0,monitorTick-1),monitorPaused,monitorOptions);return;
  }
  if(action==='monitor-live'||action==='monitor-event'){
    monitorOptions.replayPlaying=false;
    if(action==='monitor-event'){
      monitorOptions.selectedTick=Number(id);
      monitorOptions.tab='joint';
      monitorOptions.range=120;
    }else delete monitorOptions.selectedTick;
    const panel=document.querySelector('#monitor'),machine=byMachine(monitorId),status=monitorStatus(machine,current);
    panel.querySelectorAll('[data-action="monitor-tab"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===monitorOptions.tab)));
    renderMonitorBottom(panel,machine,status,monitorOptions);
    updateMonitor(panel,machine,status,Math.max(0,monitorTick-1),monitorPaused,monitorOptions);return;
  }
  if(action==='monitor-version-scenario'){monitorOptions.versionScenario=monitorOptions.versionScenario==='mismatch'?'match':'mismatch';return;}
  if(action==='monitor-adaptive'){monitorAdaptive=!monitorAdaptive;renderMonitorPage();return;}
  if(action==='theme'){
    theme=theme==='light'?'dark':'light';
    try{localStorage.setItem('workshop-theme',theme);}catch{}
    applyTheme();return;
  }
  if(action==='workshop-filter'){workshopFilter=id;renderWorkshop();return;}
  if(action==='workshop-compact'){compactTags=!compactTags;renderWorkshop();return;}
  if(action==='workshop-walls'){showWalls=!showWalls;scene?.setWalls(showWalls);renderWorkshop();return;}
  if(action==='layout-edit'){if(!draftLayout)beginLayout();return;}
  if(action==='layout-element'){selectElement(id);return;}
  if(action==='layout-save'){endLayout(true);return;}
  if(action==='layout-cancel'){endLayout(false);return;}
  if(action==='layout-reset'){
    const initial=defaultLayout();
    const referenced=draftLayout.filter(i=>i.device&&referencedDevice(i.id,current,versions)&&!initial.some(d=>d.id===i.id));
    changeLayout([...initial,...referenced],initial[0].id);return;
  }
  if(action==='layout-undo'){historyLayout(true);return;}
  if(action==='layout-redo'){historyLayout(false);return;}
  if(action==='layout-snap'){snapLayout=!snapLayout;render();return;}
  if(action==='add-model'){addModel(id);return;}
  if(action==='layout-copy'){const item=draftLayout.find(i=>i.id===layoutSelected);if(item)addModel(item.type,[item.x+1.2,item.z+1.2],item);return;}
  if(action==='layout-remove'){
    if(referencedDevice(layoutSelected,current,versions))return;
    const next=draftLayout.filter(i=>i.id!==layoutSelected);changeLayout(next,next[0]?.id??null);return;
  }
  if(action.startsWith('layout-rotate-')){
    const item=draftLayout.find(i=>i.id===layoutSelected);if(item)updateLayoutItem(item.x,item.z,item.angle+(action.endsWith('left')?15:-15));return;
  }
  if(['workshop','orders','process','operator'].includes(action)) navigate(action);
  if(action==='order-product'){if(draftLayout)return;clearPreview();page='process';selectedProduct=id;productWorkspace=true;approvalQueue=false;workspaceTab='overview';workspaceVersion=byOrder(selectedOrder)?.processVersionId??null;drawer=null;selectedOrder=null;render();return;}
  if(action==='order'||action==='locate') openOrder(id,action==='locate');
  if(action==='machine'||action==='locate-machine') openMachine(id,action==='locate-machine');
  if(action==='filter'){filter=id;render();}
  if(action==='stage-filter'){stageFilter=id;filter='全部';render();}
  if(action==='order-view'){orderView=id;render();}
  if(action==='clear-order-filters'){stageFilter='all';filter='全部';render();}
  if(action==='close'){clearPreview();if(['editor','process-editor','version','template-picker'].includes(drawer)&&selectedOrder) openOrder(selectedOrder);else closeDrawer();}
  if(action==='pan'){pan=!pan;scene?.setPan(pan);render();}
  if(action==='new-order') newOrder();
  if(action==='open-approval-queue'){approvalQueue=true;productWorkspace=false;clearPreview();drawer=null;render();return;}
  if(action==='close-approval-queue'){approvalQueue=false;drawer=null;render();return;}
  if(action==='approval-filter'){approvalFilter=id;renderProcess();return;}
  if(action==='product-order'){const p=catalog.find(p=>p.id===id);if(p){approvalQueue=false;productWorkspace=false;page='orders';newOrder(p.name);}return;}
  if(action==='open-product-workspace'){approvalQueue=false;selectedProduct=id;productWorkspace=true;workspaceTab='documents';workspaceVersion=null;documentFilter='all';documentHistory=false;clearPreview();drawer=null;render();return;}
  if(action==='close-product-workspace'){productWorkspace=false;clearPreview();drawer=null;render();return;}
  if(action==='workspace-tab'){workspaceTab=id;clearPreview();renderProcess();return;}
  if(action==='document-filter'){documentFilter=id;clearPreview();renderProcess();return;}
  if(action==='preview-product-file'){showFilePreview(id,Number(control.dataset.fileIndex));return;}
  if(action==='download-product-file'){const file=versions.find(v=>v.id===id)?.files?.[Number(control.dataset.fileIndex)];if(file)downloadFile(file);return;}
  if(action==='close-file-preview'){clearPreview();renderProcess();renderDetail();return;}
  if(action==='select-category'){categorySelection=id;productDetailOpen=false;selectedProducts.clear();drawer=null;render();return;}
  if(action==='toggle-category'){if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);renderProcess();return;}
  if(action==='new-category'||action==='edit-category'){editCategory=action==='edit-category'?categories.find(c=>c.id===id):null;drawer='category-editor';render();return;}
  if(action==='product-view'){productView=id;selectedProducts.clear();renderProcess();return;}
  if(action==='view-family'){
    const target=catalog.find(p=>p.id===id);if(!target)return;
    productWorkspace=false;clearPreview();selectedFamily=familyRoot(target,catalog)?.id;selectedProduct=id;productView='family';productDetailOpen=true;
    categorySelection=target.categoryId??'uncategorized';productSearch='';productStatus='全部';productMaterial='全部';selectedProducts.clear();
    categoryPath(categories,target.categoryId).forEach(c=>collapsed.delete(c.id));renderProcess();return;
  }
  if(action==='close-product-detail'){productDetailOpen=false;renderProcess();return;}
  if(action==='clear-products'){selectedProducts.clear();renderProcess();return;}
  if(action==='batch-move'){
    const target=document.querySelector('#batch-category').value||null;
    const next=catalog.map(p=>selectedProducts.has(p.id)?{...p,categoryId:target,category:categories.find(c=>c.id===target)?.name??''}:p);
    try{persistCatalog(next);catalog=next;selectedProducts.clear();renderProcess();}catch(error){alert(error.message);}return;
  }
  if(action==='select-product'){selectedProduct=id;selectedFamily=familyRoot(catalog.find(p=>p.id===id),catalog)?.id??null;productDetailOpen=true;productTab='overview';drawer=null;render();}
  if(action==='toggle-product'){if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);render();}
  if(action==='product-tab'){productTab=id;render();}
  if(['new-product','edit-product','derive-product'].includes(action)){
    editProduct=action==='edit-product'?catalog.find(p=>p.id===id):null;
    parentProduct=action==='derive-product'?catalog.find(p=>p.id===id):catalog.find(p=>p.id===editProduct?.parentId);
    selectedOrder=null;drawer='product-editor';render();
  }

  if(action==='choose-template'||action==='order-template'){
    if(action==='choose-template')selectedOrder=null;
    templateTarget=action==='order-template'?byOrder(id):catalog.find(p=>p.id===id);
    if(!templateTarget)return;
    drawer='template-picker';render();return;
  }
  if(action==='new-process'||action==='order-process'){
    if(action==='new-process') selectedOrder=null;
    selectedVersion=null;const target=selectedOrder?catalog.find(p=>p.name===byOrder(selectedOrder).name):catalog.find(p=>p.id===id);
    const parent=catalog.find(p=>p.id===target?.parentId);
    const template=versions.findLast(v=>v.name===parent?.name&&v.lifecycle==='已发布');
    const targetName=target?.name??byOrder(selectedOrder)?.name??'';
    versionDraft=template?processTemplate(template,targetName,versions):{name:targetName,version:nextProcessVersion(targetName,versions),operations:[],files:[]};
    drawer='process-editor';render();
  }
  if(action==='view-process'){clearPreview();selectedVersion=id;drawer='version';render();}
  if(action==='edit-process'&&versions.some(v=>v.id===selectedVersion&&['草稿','已退回'].includes(v.lifecycle))){drawer='process-editor';render();}
  if(action==='fork-process'){
    const source=versions.find(v=>v.id===id);
    selectedVersion=null;versionDraft=processTemplate(source,source.name,versions,{copyFiles:true});
    drawer='process-editor';render();
  }
  if(action.startsWith('pv-')){
    try{
      storeVersion(processTransition(versions.find(v=>v.id===id),action.slice(3),document.querySelector('#review-note')?.value.trim()??''));
      if(action==='pv-publish'&&selectedOrder) openOrder(selectedOrder);else render();
    }catch(error){document.querySelector('#workflow-error').textContent=error.message;}
  }
  if(action==='bind-process'){
    try{storeOrder(bindVersion(byOrder(id),versions.find(v=>v.id===document.querySelector('#version-choice').value)));openOrder(id);}
    catch(error){document.querySelector('#workflow-error').textContent=error.message;}
  }
  if(action==='edit-order'&&byOrder(selectedOrder)?.lifecycle!=='已发布'){drawer='editor';render();}
  if(action==='add-operation') document.querySelector('#route-editor').insertAdjacentHTML('beforeend',operationRow());
  if(action==='remove-operation'&&document.querySelectorAll('.form-op').length>1) control.closest('.form-op').remove();
  if(action==='download') downloadFile(filesFor(drawer==='version'?versions.find(v=>v.id===selectedVersion):byOrder(selectedOrder))[Number(id)]);
  if(action==='operator-order'){approvalQueue=false;productWorkspace=false;clearPreview();page='orders';filter='全部';stageFilter='all';openOrder(id);}
  if(action==='publish'){
    try{
      const target=byOrder(id);
      if(!target||target.lifecycle==='已发布'||!versions.some(v=>v.id===target.processVersionId&&v.name===target.name&&v.lifecycle==='已发布')) throw new Error('请先关联同产品已审核发布的工艺版本。');
      storeOrder(transition({...byOrder(id),lifecycle:action==='publish'?'已登记':byOrder(id).lifecycle},action,document.querySelector('#review-note')?.value.trim()??'',current));
      filter='全部';openOrder(id);
    }catch(error){document.querySelector('#workflow-error').textContent=error.message;}
  }
  if(action==='production-task'){
    try{advanceTask(id);}
    catch(error){document.querySelector('#task-error').textContent=error.message;}
  }
  if(action==='claim'&&report.phase==='ready') save({phase:'claimed'});
  if(action==='reset-report') save({phase:'ready'});
  if(['angle','top','reset-view'].includes(action)){
    camera=action==='top'?'top':'angle';
    scene?.view(camera,action==='reset-view'?[]:selectedMachine?[selectedMachine]:linked(byOrder(selectedOrder)));
    render();
  }
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(draftLayout){endLayout(false);return;}
    if(!results.hidden) results.hidden=true;
    else if(drawer) closeDrawer();
  }
});
function advanceTask(id){
  const order=custom.find(o=>o.id===id&&o.lifecycle==='已发布');
  storeOrder(advanceProductionTask(order,current));
  render();
}
app.addEventListener('input',e=>{
  if(e.target.id!=='monitor-replay-slider')return;
  monitorOptions.selectedTick=Number(e.target.value);monitorOptions.replayPlaying=false;
  updateMonitor(document.querySelector('#monitor'),byMachine(monitorId),monitorStatus(byMachine(monitorId),current),Math.max(0,monitorTick-1),monitorPaused,monitorOptions);
});
app.addEventListener('change',e=>{
  if(e.target.id==='workspace-version'){workspaceVersion=e.target.value;clearPreview();renderProcess();return;}
  if(e.target.id==='document-history'){documentHistory=e.target.checked;clearPreview();renderProcess();return;}
  if(e.target.id==='family-choice'){selectedFamily=e.target.value;productDetailOpen=false;renderProcess();return;}
  if(e.target.matches('[data-product-select]')){const id=e.target.dataset.productSelect;if(e.target.checked)selectedProducts.add(id);else selectedProducts.delete(id);renderProcess();return;}
  if(e.target.id==='product-status'){productStatus=e.target.value;selectedProducts.clear();renderProcess();return;}
  if(e.target.id==='product-material'){productMaterial=e.target.value;selectedProducts.clear();renderProcess();return;}
  if(e.target.id==='product-sort'){productSort=e.target.value;renderProcess();return;}if(e.target.id==='workshop-quality'){workshopQuality=e.target.value;scene?.setQuality(workshopQuality);return;}if(e.target.id==='monitor-replay-speed')monitorOptions.replaySpeed=Number(e.target.value);if(e.target.id==='monitor-follow-code'){monitorOptions.followCode=e.target.checked;delete monitorOptions.lastHighlighted;}if(e.target.matches('[data-monitor-metric]'))monitorOptions.metrics=[...document.querySelectorAll('[data-monitor-metric]:checked')].map(el=>Number(el.dataset.monitorMetric));if(e.target.id==='monitor-efficiency-range')monitorOptions.efficiencyRange=e.target.value;if(e.target.id==='monitor-range')monitorOptions.range=Number(e.target.value);if(e.target.id==='layout-selection'){selectElement(e.target.value);}if(e.target.id==='order-sort'){orderSort=e.target.value;renderOrders();}});
app.addEventListener('input',e=>{
  if(e.target.id==='product-search'){
    const position=e.target.selectionStart;productSearch=e.target.value;selectedProducts.clear();renderProcess();
    const input=document.querySelector('#product-search');input.focus();input.setSelectionRange(position,position);
  }
});
app.addEventListener('submit',async e=>{
  if(e.target.id==='layout-position'){
    e.preventDefault();const data=new FormData(e.target);
    const item=draftLayout.find(i=>i.id===layoutSelected);
    if(item)changeLayout(draftLayout.map(i=>i.id===item.id?place({...i,name:String(data.get('name')).trim()||i.name,model:String(data.get('model')).trim()},Number(data.get('x')),Number(data.get('z')),Number(data.get('angle')),snapLayout):i));
    return;
  }
  if(e.target.id==='template-form'){
    e.preventDefault();const form=e.target,data=new FormData(form);
    try{versionDraft=processTemplate(versions.find(v=>v.id===data.get('source')),templateTarget.name,versions,{copyFiles:data.has('copyFiles')});selectedVersion=null;drawer='process-editor';render();}
    catch(error){form.querySelector('#edit-error').textContent=error.message;}return;
  }
  if(e.target.id==='category-editor'){
    e.preventDefault();const form=e.target,data=new FormData(form);
    try{
      const saved=saveCategory(categories,{id:form.dataset.id||null,name:data.get('name'),parentId:data.get('parent')});
      persistCategories(saved.categories);categories=saved.categories;categorySelection=saved.node.id;categoryPath(categories,saved.node.id).forEach(c=>collapsed.delete(c.id));productDetailOpen=false;drawer=null;render();
    }catch(error){form.querySelector('#edit-error').textContent=error.message;}return;
  }
  if(e.target.id==='product-editor'){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    try{
      const existing=catalog.find(p=>p.id===form.dataset.id);
      const parent=catalog.find(p=>p.id===form.dataset.parent);
      const referenced=[...current,...versions].some(item=>item.name===existing?.name);
      const product=await productFromForm(form,existing,parent,catalog,referenced,categories);
      const next=[...catalog.filter(p=>p.id!==product.id),product];
      persistCatalog(next);catalog=next;
      if(form.isConnected){selectedProduct=product.id;selectedFamily=familyRoot(product,catalog)?.id??null;categorySelection=product.categoryId??'uncategorized';categoryPath(categories,product.categoryId).forEach(c=>collapsed.delete(c.id));productDetailOpen=true;productStatus='全部';productMaterial='全部';productSearch='';productTab='overview';drawer=null;render();}
    }catch(error){if(form.isConnected)form.querySelector('#edit-error').textContent=error.message;}finally{submit.disabled=false;}
    return;
  }
  if(e.target.id==='process-editor'){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    try{
      const existing=versions.find(v=>v.id===form.dataset.id);
      if(existing&&!['草稿','已退回'].includes(existing.lifecycle)) throw new Error('已审核或发布的版本不可编辑。');
      const version=await processFromForm(form,existing,versions,versionDraft);
      storeVersion(version);
      catalog=migrateCatalog(loadCatalog(versions,current),categories);persistCatalog(catalog);
      if(form.isConnected){selectedVersion=version.id;workspaceVersion=version.id;clearPreview();drawer='version';render();}
    }catch(error){if(form.isConnected)form.querySelector('#edit-error').textContent=error.message;}
    finally{submit.disabled=false;}
    return;
  }
  if(e.target.id==='order-editor'){
    e.preventDefault();
    const form=e.target,submit=form.querySelector('[type=submit]');
    if(submit.disabled) return;
    submit.disabled=true;
    try{
      const existing=byOrder(form.dataset.id);
      if(existing?.lifecycle==='已发布') throw new Error('生产已发布，不能修改登记信息。');
      const order=orderFromForm(form,existing,custom);
      storeOrder(order);
      catalog=migrateCatalog(loadCatalog(versions,current),categories);persistCatalog(catalog);
      if(form.isConnected){filter='全部';stageFilter='all';openOrder(order.id);}
    }catch(error){
      if(form.isConnected) form.querySelector('#edit-error').textContent=error.name==='QuotaExceededError'?'浏览器存储空间不足，请缩小附件。':error.message;
    }finally{submit.disabled=false;}
    return;
  }
  if(e.target.id!=='report') return;
  e.preventDefault();
  if(report.phase!=='claimed') return;
  const form=new FormData(e.target),good=Number(form.get('good')),hold=Number(form.get('hold'));
  if(!form.get('good')||!form.get('hold')||![good,hold].every(n=>Number.isInteger(n)&&n>=0)||good+hold!==demoOrder.batch){
    document.querySelector('#report-error').textContent='合格和待判定数量合计须为 '+demoOrder.batch+' 件。';
    return;
  }
  save({phase:'reported',good,hold});
});
window.addEventListener('storage',e=>{
  if(e.key===categoryKey){categories=loadCategories();catalog=migrateCatalog(catalog,categories);if(!['all','uncategorized'].includes(categorySelection)&&!categories.some(c=>c.id===categorySelection))categorySelection='all';if(drawer!=='category-editor')render();}
  if(e.key===layoutKey&&!draftLayout){layout=readLayout();registerDevices(layout);syncLayout();render();}
  if(e.key==='workshop-theme'){theme=e.newValue==='light'?'light':'dark';applyTheme();}
  if(e.key==='workshop-demo-v1'||e.key==='workshop-orders-v1'||e.key==='workshop-process-versions-v1'||e.key==='workshop-product-catalog-v1'){
    report=readReport();custom=loadOrders();versions=loadVersions();current=snapshot(report,custom);catalog=migrateCatalog(loadCatalog(versions,current),categories);
    if(!['editor','process-editor','product-editor','category-editor'].includes(drawer)) render();
  }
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
  card.style.left=(next.x+12)/24*100+'%';card.style.top=(next.z+11)/22*100+'%';
});
fallback.addEventListener('pointerup',event=>{
  if(!planDrag||event.pointerId!==planDrag.pointer)return;
  const {item,rect,x,z}=planDrag;planDrag=null;
  if(Math.hypot(event.clientX-x,event.clientY-z)<4)return;
  layoutSelected=item.id;updateLayoutItem(item.x+(event.clientX-x)/rect.width*24,item.z+(event.clientY-z)/rect.height*22);
});
fallback.addEventListener('pointercancel',()=>{planDrag=null;if(draftLayout)renderWorkshop();});
try{
  scene=mountScene(document.querySelector('#world'),machines,selectElement,(id,x,z)=>{
    if(!draftLayout)return;layoutSelected=id;updateLayoutItem(x,z);
  });
  syncLayout();
}
catch(error){fallback.hidden=false;document.body.dataset.fallback='true';console.warn(error);}
render();
