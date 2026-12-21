import {shiftForm} from './shift.js';
import {bindChecks,checkForm,firstRequired,gaugeOptions,planSummary,readMeasurements} from './inspection.js';
import {balanceLine,focusLine,orderImpact,sampleBoundary} from './fulfillment-focus.js';
import {pageOf,quickFilters} from './list-pages.js';
import {adjustmentForm,cancellations,firstPending,firstTag,lotLabel,orderChanges} from './adjustments.js';
import {balance,batchStarted,batchFiles,effectiveVersions,orderBook,draftBook,orderEntry,nextStep} from './order-book.js';
export {orderLine} from './order-book.js';
import {renderCockpit} from '../order-cockpit.js';
import {batchReadiness,bulk,fieldCards,localAsset,prepRows,preparation,reportLimit} from './preparation.js';
import {shippingFields,shippingForm} from './shipping.js';
import {areaName,activeAreas,taskAreaFilter,canAt,canForOrder,canForSteps} from './areas.js';
import {canExecute,claimable,pendingTransfer,pendingCount,transferLink,transferStatus,waitingFor} from './transfers.js';
import {factoryTotals} from './overview.js';
import {stateOf} from './station-data.js';
import {orderRow,taskStates} from '../services/contracts.js';
import {orderStates,metrics,matchesMetric} from '../services/order-query.js';
import {dateIndex,stages} from '../order-timeline.js';
import {bar,btn,check,count,data,esc,fields,filter,find,group,hint,input,items,lines,link,lookup,match,note,primary,removeRow,row,section,select,table,tag,text,title,tools,when,filesHtml,fileTypes,previewable} from './ui.js';

export const orderDefaults=()=>({query:'',stageFilter:'all',filter:'全部',customer:'',area:'',metric:'all',orderSort:'due',orderView:matchMedia('(max-width:760px)').matches?'table':'board',offset:0,filtersOpen:false});
const traces={opening:'期初在制接入',scrap:'确认报废',redirect:'返工批下达',replacement:'报废补投','replace.issue':'已补投',
  'report.correct':'更正报工','delivery.correct':'出厂前冲销','delivery.return':'客户退回待复检',
  'first.accept':'首件通过','first.reject':'首件退修','stock.return':'退回余料',dispatch:'批次下达',change:'工艺换版',claim:'领取',assign:'分派',handover:'转派任务',use:'领用',report:'报工',block:'暂停',resume:'恢复',pass:'检验合格',rework:'返工',freeze:'冻结',unfreeze:'解除冻结',release:'放行',ship:'登记交付',
  'technical.hold':'技术暂停','technical.retain':'维持原版','technical.release':'解除技术暂停',
  return:'提前归还',replace:'换用实物',
  'transfer.created':'待转出','transfer.send':'车间转出','transfer.receive':'车间接收','transfer.difference':'交接数量不符','transfer.resolve':'转出方复核'};
export const eventName=kind=>traces[kind]||kind;
const taskTag=t=>tag(taskStates[t.state],({running:'info',completed:'ok',pendingInspection:'warn',blocked:'danger'})[t.state]);
const orderTag=state=>tag(state,['已完成','已交付'].includes(state)?'ok':state==='受阻'?'danger':'info');
const progress=o=>`<progress max="${o.quantity}" value="${o.good}" aria-label="合格进度"></progress>`;
const qualityOrders=d=>[...(d.orders||[]),...(d.inspections||[]).map(x=>({orderNo:x.orderNo,
  items:[{productName:x.productName,batches:[{...x.batch,inspectionOnly:true}]}]}))];
export const batchList=d=>qualityOrders(d).flatMap(o=>o.items?.flatMap(l=>l.batches)||[]);
const releaseQty=b=>b.good-b.frozen-b.released;
const pending=b=>b.hold||b.frozen||releaseQty(b)||b.technicalHold;
// Inspections consume the oldest final-step reports. The uninspected pieces form the newest suffix.
export function waitingInspection(b,asOf){
  const final=b.tasks.at(-1);
  let left=b.hold;
  if(!left||!final)return null;
  for(const e of b.records){
    if(e.taskId!==final.id||e.kind!=='report')continue;
    left-=e.quantity;
    if(left>0)continue;
    const minutes=Math.floor((Date.parse(asOf)-Date.parse(e.at))/60000);
    const elapsed=minutes>=60?Math.floor(minutes/60)+' 小时 '+minutes%60+' 分钟':minutes>=0?minutes+' 分钟':'';
    return {actor:e.actor,at:e.at,elapsed};
  }
  return null;
}
function measured(m){
  const limits=m.lower&&m.upper?m.lower+' ~ '+m.upper:m.lower?'≥ '+m.lower:m.upper?'≤ '+m.upper:'';
  return `<div class="fx-result">${row(m.feature+(m.sample?' · 第 '+m.sample+' 件':''),m.value+' '+m.unit)}
    ${limits?bar(tag(m.outside?'超差':'范围内',m.outside?'danger':'ok'),hint(limits+' '+m.unit)):''}
    ${m.gaugeCode?hint('量具 '+m.gaugeCode+' · 校准有效至 '+m.validUntil):''}</div>`;
}
export function ledger(records,sources=records){
  return records.map(e=>group(eventName(e.kind),e.actor+' · '+when(e.at),e.quantity?tag(e.quantity+(e.detail?.unit?' '+e.detail.unit:['use','replace','return'].includes(e.kind)?'':' 件')):'',
    (e.detail?.inspection?.independent?hint('异人复核 · '+e.actor):'')+
    (e.detail?.originNo?row('原批次',e.detail.originNo+(e.detail.step?' · 从'+e.detail.step+'返工':'')):'')+
    (e.detail?.childNo?row('关联批次',e.detail.childNo):'')+
    (e.kind==='report.correct'&&e.detail?row('原报 → 实报',e.detail.before+' → '+e.detail.after+' 件 · 累计 '+e.detail.cumulative+' 件'):'')+
    (e.detail?.number?row('交付单',e.detail.number+' · '+e.detail.shippedOn):'')+
    (e.detail?.sources||[]).map(x=>{
      const report=lookup(sources,x.reportId),redo=lookup(sources,x.reworkId);
      if(x.deliveryId)return row('客户退回复检',x.quantity+' 件');
      return row(x.reworkId||e.detail?.originId?'返工复检':'报工来源',(report?report.actor+' · '+when(report.at):'批次记录')+' · '+x.quantity+' 件')+
        (redo?hint('原返工原因 · '+redo.note):'');
    }).join('')+(e.measurements||[]).map(measured).join('')+(e.note?hint(e.note):''))).join('')||hint('暂无记录。');
}
export function measurement(d,batchId){
  const station=lookup(batchList(d),batchId).tasks.at(-1)?.stationId;
  const gauges=gaugeOptions(d,station);
  const decimal='inputmode="decimal" maxlength="21" pattern="-?[0-9]{1,10}([.][0-9]{1,9})?" title="请输入整数或小数，最多 9 位小数"';
  return `<div class="fx-measure" data-measure>
    ${input('feature','检验项目','','text','required maxlength="120" placeholder="如 孔径"')}
    ${input('unit','单位','mm','text','required maxlength="40"')}
    ${input('value','实测值','','text','required '+decimal)}
    ${input('lower','下限（选填）','','text',decimal)}
    ${input('upper','上限（选填）','','text',decimal)}
    ${select('gaugeId','量具（选填）',[['','未关联量具'],...gauges],'',true,false)}
    ${removeRow()}</div>`;
}
function taskDocuments(ctx,t,programLink){
  const local=t.files.filter(f=>f.scope!=='common');
  const common=t.files.filter(f=>f.scope==='common');
  return (local.length?hint((t.operationCode||'本工序')+' · '+t.name)+filesHtml(ctx,local,t.id):'')+
    (programLink||'')+(common.length?hint('共用资料')+filesHtml(ctx,common,t.id):'')+
    (!t.files.length?hint('本任务暂无可见原件。领取任务后按工序权限查看。'):'');
}
function batchPanel(ctx,b,l){
  const {d,can}=ctx;
  const actions=[];
  const action=(key,value)=>{if(value>0)actions.push(btn('batch.decide',traces[key],b.id,'',['pass','release','ship'].includes(key)?'ui-primary':'ui-secondary',key));};
  if(canAt(ctx,b.tasks.at(-1)?.stationId,'quality.decide')){
    if(!b.technicalHold){
      action('pass',b.hold);action('rework',b.hold);action('scrap',b.hold);action('unfreeze',b.frozen);
      action('release',releaseQty(b));
    }
    action('freeze',b.good-b.frozen-b.shipped);
  }
  if(!b.inspectionOnly&&b.tasks.every(t=>canAt(ctx,t.stationId,'deliveries.create')))action('ship',b.available);
  if(!b.inspectionOnly&&b.toReplace&&!b.technicalHold&&b.tasks.every(t=>canAt(ctx,t.stationId,'orders.plan')))actions.push(btn('batch.replace','报废补投',b.id,'plus'));
  if(!b.inspectionOnly&&b.tasks.every(t=>canAt(ctx,t.stationId,'changes.manage'))&&(b.shipped<(b.eligible??b.quantity)||b.technicalHold)){
    if(!b.purpose&&!b.opening&&!b.technicalHold&&!batchStarted(b)&&effectiveVersions(d,l.productId).some(v=>v.packageId!==b.packageId))actions.push(link('batch.change','切换工艺版本',b.id,l.id));
    actions.push(link('batch.technical',b.technicalHold?'解除技术暂停':'技术暂停',b.id,b.technicalHold?'release':'hold'));
  }
  return group(b.batchNo+' · '+b.quantity+' 件',b.packageCode?'工艺 '+b.packageCode+' · 图版 '+b.drawing:'生产批次',
    tag('可交 '+b.available+' 件',b.available?'ok':'neutral'),
    (b.opening?row('期初在制',b.opening.voucher+' · '+b.opening.source+' → '+b.opening.step):'')+
    (b.purpose?row(lotLabel(b),b.originNo?'来自 '+b.originNo:'关联原批次'):'')+
    (b.diverted?row('已转返工',b.diverted+' 件'):'')+
    (b.scrapped?row('报废 / 待补投',b.scrapped+' / '+b.toReplace+' 件'):'')+
    (b.technicalHold?tag('技术暂停','danger')+hint(b.technicalHold):'')+row('合格 / 待判 / 冻结',`${b.good} / ${b.hold} / ${b.frozen} 件`)+row('已放行 / 已交付',b.released+' / '+b.shipped+' 件')+
    b.tasks.map(t=>{
      const st=lookup(d.stations,t.stationId),label=[d.factory?.multi&&st&&areaName(d,st.areaId),t.name,t.stationCode].filter(Boolean).join(' · ');
      return `<div class="fx-pair">${can('tasks.read')&&!(b.inspectionOnly&&t===b.tasks.at(-1))?link('open-task',label,t.id):esc(label)}${taskTag(t)}</div>`;
    }).join('')+transferLink(d,b.id)+
    bar(batchFiles(ctx,l,b),...actions)+`<details class="fx-history"><summary>批次追溯 · ${b.records.length} 条</summary>${ledger(b.records)}</details>`);
}
// Point to the accountable end of an open handoff, then to the current operation.
// Historical station links remain in the batch even when a station is retired.
export function orderFocus(d,o){
  const tasks=(o.items||[]).flatMap(l=>l.batches.flatMap(b=>b.tasks));
  const active=new Map((d.stations||[]).filter(st=>st.active).map(st=>[st.id,st]));
  const byId=new Map(tasks.map(t=>[t.id,t]));
  const focus=t=>t&&active.has(t.stationId)?{...active.get(t.stationId),taskId:t.id}:null;
  for(const state of ['discrepancy','transit','pending']){
    for(const move of d.transfers||[]){
      if(move.state!==state)continue;
      const station=focus(byId.get(state==='transit'?move.targetTaskId:move.sourceTaskId));
      if(station)return station;
    }
  }
  for(const state of ['blocked','pendingInspection','running','ready']){
    const t=tasks.find(t=>t.state===state&&active.has(t.stationId));
    if(t)return focus(t);
  }
  const last=tasks.findLast(t=>active.has(t.stationId));
  return focus(last)||(o.stations||[]).map(x=>active.get(x.id)).find(Boolean);
}
function drawer(ctx,o){
  if(!o)return;
  const {can,d}=ctx;
  const names=[...new Set((o.stations||[]).map(st=>lookup(d.stations,st.id)?.areaId).filter(Boolean).map(id=>areaName(d,id)))];
  const focus=orderFocus(d,o),plan=canForOrder(ctx,o,'orders.plan');
  return {title:'订单详情',ref:o.orderNo,symbol:'clipboard',
    body:section('product',o.productName,orderStates[o.state],row('客户',o.customer.name)+row('要求交期',o.due)+
      (d.factory?.multi?row('涉及车间',names.join('、')||'尚未派工'):'')+
      row('合格 / 总数',o.good+' / '+o.quantity+' 件')+progress(o)+row('已交付',o.shipped+' 件')+row('欠交',o.quantity-o.shipped+' 件')+
      (o.items?row('当前可交',o.available+' 件'):'')+(o.attention?row('优先核对',focusLine(o.attention))+row('协调岗位',o.attention.role):'')+
      (o.items?row('下一步',nextStep(d,o)[0]):'')+
      bar(...o.risks.map(r=>tag(r.label,'warn')))+(o.note?hint(o.note):''))+
      (o.items||[]).map(l=>{
        const rest=balance(l);
        const ready=effectiveVersions(d,l.productId).some(v=>canForSteps(ctx,v.operations,'orders.plan'));
        return section('process',l.productName,l.quantity+' 件',
          (rest>0?row('未下达 · 尚未锁版',rest+' 件'):'')+bar(rest>0&&can('products.read')&&link('open-product','产品档案',l.productId),
          rest>0&&plan&&ready&&primary('batch.dispatch','下达批次',l.id))+
          (rest>0&&!ready&&plan?hint('当前没有可见的有效发布版本。'):'')+
          l.batches.map(b=>batchPanel(ctx,b,l)).join(''));
      }).join('')+(o.items?orderChanges(o,ctx,plan,batchStarted):''),
    actions:bar(plan&&!o.deliveredOn&&btn('order.update','修改交期与备注',o.id,'edit'),
      focus&&can('stations.read')&&btn('locate',d.factory?.multi?'定位 '+focus.code:'车间定位',focus.id,'locate','ui-secondary',focus.taskId),
      o.items&&primary('open-book','打开完整订单','order','clipboard'))};
}

export function orders(ctx){
  const {p,d,s,can}=ctx,opt=s.orders;
  if(s.full==='cancelled'&&d.cancelledOrders?.length)return cancellations(ctx);
  if(s.full==='drafts'&&d.drafts)return draftBook(ctx);
  const selected=lookup(d.orders,s.id);
  if(s.full==='order'&&selected?.items)return orderBook(ctx,selected,{ledger,batchPanel,orderFocus});
  const areas=activeAreas(d),stationAreas=new Map((d.stations||[]).map(st=>[st.id,st.areaId]));
  const rows=d.orders.map(o=>{
    const entry=orderRow(o,p);
    if(can('orders.detail')){
      entry.order.balanceLine=balanceLine(o);
      entry.order.attention=focusLine(o.attention);
    }
    entry.areas=[...new Set(o.stations.map(st=>stationAreas.get(st.id)).filter(Boolean))];
    entry.dates.shipments=[...new Set((o.deliveries||[]).map(doc=>dateIndex(doc.shippedOn)))];
    return entry;
  });
  const query=opt.query?.trim();
  const scope=rows.filter((r,i)=>(!query||match(query,r.order.number,r.order.name,r.order.customer,...(d.orders[i].items||[]).map(line=>line.productName)))&&
    (!opt.area||(opt.area==='unplanned'?!r.order.stationCodes.length:r.areas.includes(opt.area)))&&(opt.stageFilter==='all'||r.stage===opt.stageFilter)&&
    (opt.filter==='全部'||(opt.filter==='异常订单'?matchesMetric(r,'exception'):r.order.state===opt.filter))&&(!opt.customer||r.order.customerId===opt.customer));
  const visible=scope.filter(r=>matchesMetric(r,opt.metric)).sort((a,b)=>opt.orderSort==='due'?
    a.order.due.localeCompare(b.order.due)||a.order.number.localeCompare(b.order.number):b.order.number.localeCompare(a.order.number));
  const board=opt.orderView==='board';
  const sorted=board?stages.flatMap(stage=>visible.filter(r=>r.stage===stage.id)):visible;
  const page=pageOf(ctx,sorted,r=>r.order.id,{layout:board?'lanes':opt.orderView});
  const model={today:dateIndex(p.workshop.businessDate),visible:page.items,counts:Object.fromEntries(metrics.map(m=>[m,scope.filter(r=>matchesMetric(r,m)).length])),
    total:rows.length,matched:visible.length,scopeCount:scope.length,customers:[...new Map(d.orders.map(o=>[o.customer.id,o.customer])).values()]};
  const quality=batchList(d).filter(pending).length;
  const body=renderCockpit(null,{...opt,model,readOnly:true},{list:page,search:find(opt.query||'','搜索订单号、产品或客户'),selected:s.id,progress,badge:orderTag,orderLabel:o=>o.good+' / '+o.quantity+' 件',
    scopeLabel:opt.area?(opt.area==='unplanned'?'尚未派工':'涉及'+areaName(d,opt.area)):p.stationIds===null?'全厂订单':'授权订单',
    extraFilters:areas.length>1?`<label>涉及车间<select id="cockpit-area"><option value="">全部车间</option>${areas.map(a=>`<option value="${esc(a.id)}" ${a.id===opt.area?'selected':''}>${esc(a.name)}</option>`).join('')}${p.stationIds===null?`<option value="unplanned" ${opt.area==='unplanned'?'selected':''}>尚未派工</option>`:''}</select></label>`:'',
    locate:o=>{const focus=orderFocus(d,lookup(d.orders,o.id));return focus&&can('stations.read')?link('locate','车间定位',focus.id,focus.taskId):'';},
    linked:o=>o.stationCodes,button:(html,action,id)=>`<button data-action="${action}" data-id="${id}">${html}</button>`,
    actions:bar(
      can('orders.detail')&&btn('view',quality?'质量与交付 · '+quality+' 项待办':'质量与交付','quality','shield'),
      d.cancelledOrders?.length>0&&link('open-book','已取消 · '+d.cancelledOrders.length,'cancelled'),
      d.drafts?.length>0&&btn('open-book','草稿 · '+d.drafts.length,'drafts','edit'),
      can('orders.plan')&&p.stationIds===null&&btn('directory.import','导入订单','orders','upload'),
      can('orders.plan')&&p.stationIds===null&&primary('order.create','新增订单'))});
  return {body,drawer:drawer(ctx,lookup(d.orders,s.id))};
}
export function quality(ctx){
  const {d,s}=ctx;
  const batches=batchList(d);
  const rows=[];
  let drawer;
  for(const o of qualityOrders(d))for(const l of o.items||[])for(const b of l.batches){
    if(s.id===b.id){
      const waiting=waitingInspection(b,d.asOf);
      drawer={title:'批次详情',ref:b.batchNo,symbol:'shield',
        body:section('product',l.productName,o.orderNo,o.customer?row('客户',o.customer.name)+row('要求交期',o.due):hint('按终检工位授权，仅显示本批次的质检信息。'))+
          section('shield','质量与交付',b.quantity+' 件',(waiting?row('最早待检报工',waiting.actor+' · '+when(waiting.at)):'')+batchPanel(ctx,b,l)),
        actions:o.id?bar(btn('open-order','查看完整订单',o.id,'clipboard')):bar(btn('open-task','返回检验工序',b.tasks.at(-1).id,'tasks'))};
    }
    if(!match(s.q,o.orderNo,b.batchNo,l.productName))continue;
    if(!s.filter&&!pending(b)||s.filter==='hold'&&!b.hold||s.filter==='frozen'&&!b.frozen||s.filter==='technical'&&!b.technicalHold||s.filter==='release'&&!releaseQty(b)||s.filter==='ship'&&!b.available)continue;
    rows.push({o,l,b});
  }
  const page=pageOf(ctx,rows,r=>r.b.id);
  const lines=page.items.map(({o,l,b})=>{
    const waiting=waitingInspection(b,d.asOf);
    return [b.id,text(b.batchNo,o.orderNo),esc(l.productName)+(b.technicalHold?tag('技术暂停','danger'):''),
      tag(b.hold,b.hold?'warn':'neutral'),waiting?text(waiting.actor,waiting.elapsed||when(waiting.at)):'—',tag(b.frozen,b.frozen?'danger':'neutral'),releaseQty(b),b.available];
  });
  return {body:page.wrap(title('shield','质量与交付',`${batches.filter(pending).length} 个待处理批次 · ${batches.reduce((n,b)=>n+b.available,0)} 件可交付`)+
    tools(find(s.q,'搜索订单、批次或产品'),filter('处理状态',[['','质量待办'],['hold','待检验'],['frozen','冻结中'],['technical','技术暂停'],['release','待放行'],['ship','可交付'],['all','全部批次']],s.filter)),
    table(['批次 / 订单','产品','待检','报工人 / 已等候','冻结','待放行','可交付'],lines,s.id,'当前没有符合条件的批次')),
    drawer};
}

export function taskDefault(d){
  const roles=d.factory?.roles||[];
  if(roles.length!==1)return '';
  return ({operator:'work',quality:'inspect'})[roles[0]]||'';
}
function inScope({s,d},t){
  if(s.taskStation&&s.taskStation!==t.stationId||s.areaFilter&&s.areaFilter!==t.areaId||
    !match(s.q,t.name,t.orderNo,t.product,t.stationCode,t.batchNo,t.operator,areaName(d,t.areaId)))return false;
  return true;
}
export function taskMatches(ctx,t,wip){
  return inScope(ctx,t)&&inGroup(ctx,t,wip,ctx.s.filter);
}
function inGroup(ctx,t,wip,key){
  const {p,d}=ctx;
  switch(key){
    case 'all':return true;
    case 'mine':return t.operatorId===p.id;
    case 'claimable':return claimable(ctx,t);
    case 'work':return t.state!=='completed'&&(t.operatorId===p.id||claimable(ctx,t));
    case 'inspect':return t.state!=='completed'&&canAt(ctx,t.stationId,'quality.decide')&&
      (firstPending(t)||stateOf(t)==='pendingInspection'||lookup(d.stations,t.stationId)?.type==='qc');
    case 'attention':return firstPending(t)||['blocked','pendingInspection'].includes(stateOf(t));
    case 'wip':return wip.has(t.batchId)&&t.state!=='completed';
    default:return key?stateOf(t)===key:t.state!=='completed';
  }
}
export function tasks(ctx){
  const {d,s,can,p}=ctx;
  const cards=s.taskCards??(globalThis.matchMedia?.('(max-width:760px)').matches&&p.stationIds!==null);
  const wip=s.filter==='wip'?factoryTotals(d).wipIds:null;
  const pool=d.tasks.filter(t=>inScope(ctx,t));
  const visible=pool.filter(t=>inGroup(ctx,t,wip,s.filter));
  const mine=visible.filter(t=>t.operatorId===p.id&&stateOf(t)==='running').length;
  const count=pendingCount(d,s.areaFilter);
  const personal=can('tasks.report')||can('quality.decide')?[['work','我的待办'],['mine','我的任务'],['claimable','可领取']]:[];
  if(can('quality.decide'))personal.push(['inspect','检验任务']);
  const chips=[['','未完成'],...personal.filter(([id])=>id!=='mine'),['attention','暂停与待检'],['all','全部任务']]
    .map(([id,label])=>[id,label,id===s.filter?visible.length:pool.filter(t=>inGroup(ctx,t,wip,id)).length]);
  const head=title('tasks','现场任务',`${p.name} · 共 ${visible.length} 道工序 · 我的执行中 ${mine} 项`,bar(
      can('orders.plan')&&can('orders.detail')&&p.stationIds===null&&btn('shift.confirm','班次核对','','clipboard'),
      btn('task-layout',cards?'任务列表':'分组工作台','',cards?'list':'layers'),
      (d.factory?.multi||d.transfers?.length>0)&&btn('area-transfers','车间交接 · '+count,s.areaFilter||'','process',count?'ui-primary':'ui-secondary')))+
    tools(find(s.q,'搜索工位、订单、批次或产品'),taskAreaFilter(ctx),
      filter('工位',[['','全部工位'],...items((d.stations||[]).filter(st=>(!s.areaFilter||st.areaId===s.areaFilter)&&canAt(ctx,st.id,'tasks.read')),st=>st.code)],s.taskStation||'').replace('data-filter','data-station-filter'),
      filter('任务状态',[['','未完成'],...personal,['all','全部任务'],['wip','在制批次'],['attention','暂停与待检'],...Object.entries(taskStates)],s.filter))+
    quickFilters('常用任务',chips,s.filter);
  const page=!cards&&pageOf(ctx,visible);
  const body=cards?fieldCards(ctx,visible,head):page.wrap(head,table(['工序 / 产品','工位','订单 / 批次','操作人','进度','状态'],page.items.map(t=>{
      const arriving=pendingTransfer(d,t.id);
      return [t.id,text(t.name,t.product),d.factory?.multi?text(t.stationCode,areaName(d,t.areaId)):esc(t.stationCode),text(t.orderNo,t.batchNo),
        esc(t.operator||(t.state==='waiting'?'—':'待领')),t.done+' / '+t.quantity,firstTag(t)|| (t.technicalHold&&t.state!=='completed'?tag('技术暂停','danger'):arriving?transferStatus(arriving):taskTag(t))];
    }),s.id,'暂无符合条件的任务','请核对工位权限或等待计划员下达批次。'));
  const t=lookup(d.tasks,s.id);
  if(!t)return {body};
  const orderVisible=can('orders.detail')&&lookup(d.orders,t.orderId);
  const reworking=['ready','running','blocked'].includes(t.state)&&t.records.some(e=>e.kind==='rework');
  const material=u=>bulk(lookup(d.resources,u.resourceId));
  const mayReturn=['running','blocked'].includes(t.state)&&t.operatorId===p.id&&canExecute(ctx,t);
  const running=t.state==='running'&&t.operatorId===p.id&&canExecute(ctx,t)&&!t.technicalHold;
  const claim=claimable(ctx,t);
  const arriving=pendingTransfer(d,t.id);
  const handoff=arriving||d.transfers?.find(x=>x.sourceTaskId===t.id&&x.state!=='received');
  const received=d.transfers?.find(x=>x.targetTaskId===t.id&&x.state==='received');
  const countReady=running&&reportLimit(d,t);
  const station=lookup(d.stations,t.stationId);
  const impact=orderImpact(orderVisible,t);
  const sampling=can('stations.read')&&sampleBoundary(station,t,d.channels?.find(c=>c.stationId===t.stationId));
  const programLink=canAt(ctx,t.stationId,'programs.receive')&&station?.active&&station.type!=='qc'&&
    t.files.some(f=>f.kind==='program')&&bar(link('task-program','查看程序交接',t.id));
  const actions=[];
  if(arriving&&claim)actions.push(primary('task.act','接收并领取',t.id,'check','claim'));
  if(handoff)actions.push(btn('open-transfer','查看交接单',handoff.id,'process'));
  if(canAt(ctx,t.stationId,'tasks.assign')&&['ready','running','blocked'].includes(t.state))actions.push(btn('task.assign',t.operatorId?'转派任务':'分派任务',t.id,'users'));
  if(!arriving&&claim)actions.push(primary('task.act','领取任务',t.id,'check','claim'));
  if(running)actions.push(btn('task.act','暂停',t.id,'pause','ui-secondary','block'),countReady>0&&primary('task.report','报工',t.id,'check'));
  if(t.state==='blocked'&&t.operatorId===p.id&&canExecute(ctx,t))actions.push(primary('task.act','恢复作业',t.id,'play','resume'));
  if(t.state==='pendingInspection'&&canAt(ctx,t.stationId,'quality.decide')&&lookup(batchList(d),t.batchId))
    actions.push(primary('open-quality','检验与放行',t.batchId,'shield'));
  if(firstPending(t)&&t.state==='running'&&canAt(ctx,t.stationId,'quality.decide'))actions.push(primary('task.first','首件检验',t.id,'shield'));
  const lastReport=t.records.find(e=>e.kind==='report');
  const canFix=lastReport&&!t.technicalHold&&t.state!=='ready'&&(canAt(ctx,t.stationId,'tasks.assign')||mayReturn||t.operatorId===p.id)&&
    !t.records.some(e=>e.revision>lastReport.revision&&!['resume','block','handover','assign','use','return','replace','stock.return'].includes(e.kind));
  if(t.technicalHold){
    actions.length=0;
    if(t.state==='running'&&t.operatorId===p.id&&canExecute(ctx,t))actions.push(btn('task.act','暂停',t.id,'pause','ui-secondary','block'));
  }
  return {body,drawer:{title:'任务详情',ref:t.batchNo,symbol:'tasks',body:
    (t.firstArticle==='pending'?section('shield','首件检验',firstPending(t)?'待判定':'需首检',hint(firstPending(t)?'已报首件。检验通过后可继续加工。':'先报 1 件，由质检人员确认后再继续。')):'')+
    (t.technicalHold?section('shield','技术暂停','暂停作业',hint(t.technicalHold)):'')+
    section('machine',t.name+' · '+t.stationCode,taskStates[t.state],row('产品',t.product)+row('图版 / 工艺',t.drawing+' / '+t.version)+row('操作人',t.operator||'待领')+
      (received?row('交接实收',received.received+' 件'):'')+
      (!t.technicalHold&&waitingFor(d,t)?hint(waitingFor(d,t)):'')+
      (running?row('当前可报',countReady+' 件')+(countReady?'':hint('请先核对领用数量和量具有效期。')):'')+
      row('已报工',t.done+' / '+t.quantity+' 件')+
      (impact?row('交付衔接',impact):'')+(sampling&&stateOf(t)==='blocked'?hint(sampling):'')+
      (t.purpose?row('批次用途',lotLabel(t)):'')+bar(canFix&&link('task.correct','更正最近报工',t.id,lastReport.id),link('locate','车间定位',t.stationId,t.id),orderVisible&&link('open-order',t.orderNo,t.orderId))+
      (!orderVisible&&t.state==='pendingInspection'?hint('当前没有整单权限。请按终检工位授权处理本批次。'):'')+transferLink(d,t.batchId,handoff?.id))+
    section('layers','资源与领用',t.uses.length+' 条',
      (reworking&&t.uses.length?hint('返工沿用本工序已扣减的材料。已归还的器具如需使用，请重新领用。'):'')+
      (['completed','pendingInspection'].includes(t.state)?t.requirements.map(r=>row('需 '+r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||''))).join(''):prepRows(d,t))+
      t.uses.map(u=>group(u.assetCode,u.source+' · '+when(u.startedAt),tag(material(u)?'已扣库存':u.endedAt?'已归还':'已领用'),row(u.reason,u.quantity+' '+u.unit)+
        (u.returned?row('原领 / 已退 / 净用',u.issued+' / '+u.returned+' / '+u.quantity+' '+u.unit):'')+
        (material(u)&&u.quantity>0&&t.operatorId===p.id&&canExecute(ctx,t)?bar(link('task.refund','退回余料',t.id,u.id)):'')+
        (mayReturn&&!u.endedAt&&!material(u)?bar(link('task.return',t.technicalHold?'提前归还':'归还或换用',t.id,u.id)):'')+
        (!material(u)&&u.endedAt?row('归还时间',when(u.endedAt)):'') )).join('')+
      (!t.requirements.length&&!t.uses.length?hint('未指定资源需求。'):'')+bar(running&&btn('task.use','领用资源',t.id,'plus')))+
    section('drawing','随工资料',t.files.length+' 份',row('本批锁定','图纸 '+t.drawing+' / 工艺 '+t.version)+(t.legacyPrograms?hint('历史程序适用工序待核对，请联系工艺员。'):'')+
      (t.requiredTypes?.length?row('必备资料',t.requiredTypes.map(k=>fileTypes[k]).join('、')):'')+
      taskDocuments({...ctx,can:right=>canAt(ctx,t.stationId,right)},t,programLink),running)+section('history','作业记录',t.records.length+' 条',ledger(t.records),false),
    actions:bar(...actions)}};
}

export function productionForm(ctx,kind,id,extra){
  const {d,p}=ctx;
  if(kind==='shift.confirm')return shiftForm(ctx,eventName);
  const changeForm=adjustmentForm(ctx,kind,id,extra);
  if(changeForm)return changeForm;
  if(kind==='delivery.create')return shippingForm({d,p},id,extra);
  if(kind.startsWith('order.'))return orderEntry({d},kind,id,extra);
  if(kind==='batch.technical'){
    const label=eventName('technical.'+extra);
    return fields(label+' · '+lookup(batchList(d),id).batchNo,kind,
      hint(extra==='hold'?'暂停该批次的作业与交付。请同时通知现场，系统不会控制机床。':'本操作不改变已锁定工艺、质量冻结或作业暂停状态。')+
      input('note','处置依据','','text','required maxlength="120"',true),id,'确认'+label,form=>({...data(form),action:extra}));
  }
  if(kind==='batch.dispatch'||kind==='batch.change'){
    const change=kind==='batch.change',b=change?lookup(batchList(d),id):null;
    const line=lookup(d.orders.flatMap(o=>o.items),change?extra:id);
    const versions=effectiveVersions(d,line.productId).filter(v=>v.packageId!==b?.packageId&&canForSteps(ctx,v.operations,change?'changes.manage':'orders.plan'));
    if(!versions.length)throw Error('暂无可用的已发布工艺。');
    const rest=balance(line);
    const choices=items(versions,v=>'工艺 '+v.version+' · 图纸 '+v.drawing+' · '+v.operations.map(op=>lookup(d.stations,op.stationId)?.code||op.stationCode).join(' → '));
    if(choices.length>1)choices.unshift(['','有多套适用工艺，请根据工位选择']);
    const version=select('versionId','工艺与图版',choices,'',true);
    const intake=ctx.can('workshop.edit')&&p.stationIds===null&&versions.some(v=>v.operations.length>1);
    const formConfig=change?fields('切换工艺版本',kind,version+input('reason','换版原因','','text','required maxlength="120"',true)+hint('仅允许未分配且无作业记录的批次切换版本。'),id,'确认换版'):
      fields('下达生产批次',kind,input('number','批次编号','','text','required maxlength="40"')+count('quantity','下达数量 · 最多 '+rest+' 件',rest,rest)+version+
        '<label class="fx-check"><input type="checkbox" name="firstArticle" value="yes"><span data-first-label>首道工序须首件检验</span></label>'+
        (intake?`<div class="fx-wide" data-intake>${check('intake','接入已有在制品','yes')}
          <fieldset class="sh-opening" hidden disabled><legend>期初交接</legend>
          ${select('operationId','接续工序',[],'',true)}
          ${input('voucher','随工单号 / 交接凭证','','text','required maxlength="120"')}
          ${input('source','来源工位 / 交接人','','text','required maxlength="120"')}
          ${hint('接续工序须先检 1 件。上道工序以原单为准，不补记产量和领用。请按交接点拆批。')}
          ${check('confirmed','已核对前序记录、图版与实收数量','yes')}</fieldset></div>`:'')+
        hint('按整批流转。如需分批移交，请分次下达。工艺与图版在下达后锁定。')+
        `<section class="fx-block fx-wide"><b>资源准备检查</b><div data-readiness>${batchReadiness(d,choices[0][0],rest)}</div></section>`,
        '','下达批次',form=>{
          const {number,quantity,versionId,operationId,voucher,source}=data(form),controls=form.elements;
          return {number,quantity,versionId,firstArticle:controls.firstArticle.checked,lineId:id,
            ...(controls.intake?.checked?{opening:{operationId,voucher,source,confirmed:controls.confirmed.checked}}:{})};
        });
    return {...formConfig,bind:form=>{
      const pick=form.elements.versionId,first=form.elements.firstArticle;
      pick.closest('label').insertAdjacentHTML('afterend','<div class="fx-wide" data-plan hidden></div>');
      const message=form.querySelector('[data-plan]');
      let manual=false;
      first?.addEventListener('change',()=>{manual=first.checked;});
      const controls=form.elements,intakeBox=form.querySelector('[data-intake]');
      const ready=()=>{
        const preview=form.querySelector('[data-readiness]');
        if(preview)preview.innerHTML=batchReadiness(d,pick.value,Number(controls.quantity.value),controls.intake?.checked?controls.operationId.value:'');
      };
      const sync=()=>{
        const current=lookup(versions,pick.value);
        if(intakeBox){
          const options=current?.operations.slice(1)||[];
          if(!options.length)controls.intake.checked=false;
          intakeBox.hidden=!options.length;
          const group=intakeBox.querySelector('fieldset');
          group.disabled=group.hidden=!controls.intake.checked;
          controls.confirmed.required=controls.intake.checked;
          controls.confirmed.checked=false;
          form.querySelector('[data-first-label]').textContent=controls.intake.checked?'接续工序须首件检验':'首道工序须首件检验';
          controls.operationId.innerHTML='<option value="">选择接续工序</option>'+options.map((op,i)=>
            '<option value="'+esc(op.id)+'">'+esc('第 '+(i+2)+' 道 · '+op.name+' · '+(lookup(d.stations,op.stationId)?.code||op.stationCode))+'</option>').join('');
        }
        message.hidden=!current?.inspection;
        message.innerHTML=planSummary(current?.inspection);
        if(first){first.disabled=firstRequired(current)||!!controls.intake?.checked;first.checked=manual||first.disabled;}
        ready();
      };
      controls.intake?.addEventListener('change',sync);
      controls.operationId?.addEventListener('change',()=>{controls.confirmed.checked=false;ready();});
      if(intakeBox)for(const field of [controls.voucher,controls.source,controls.quantity]){
        field.addEventListener('input',()=>{controls.confirmed.checked=false;});
      }
      pick.addEventListener('change',sync);
      sync();
    }};
  }
  if(kind==='batch.decide'){
    const b=lookup(batchList(d),id);
    const n={pass:b.hold,rework:b.hold,scrap:b.hold,freeze:b.good-b.frozen-b.shipped,unfreeze:b.frozen,release:releaseQty(b),ship:b.available}[extra];
    const inspect=['pass','rework','scrap'].includes(extra);
    const config=fields(traces[extra]+' · '+b.batchNo,kind,count('quantity','处理数量 · 最多 '+n+' 件',extra==='scrap'?'':n,n)+
      (extra==='rework'?select('reworkTaskId','返工起始工序',[['','请选择返工工序'],...b.tasks.filter(t=>b.tasks.slice(b.tasks.indexOf(t)).every(step=>canAt(ctx,step.stationId,'quality.decide'))).map(t=>[t.id,t.name+' · '+t.stationCode])],'',true)+hint('单独生成返工批，沿原工艺从选定工序执行到复检。跨授权范围请由有权限的人员处理。'):'')+
      (extra==='scrap'?hint('确认后保留报废记录，由计划员按同图版补投。请核对数量及处置依据。'):'')+
      (extra==='ship'?shippingFields(p,n):'')+
      (extra==='pass'?checkForm(d,b,'final'):extra==='release'?planSummary(b.inspection):'')+
      (inspect?lines(b.inspection&&extra==='pass'?'补充实测（选填）':'检验实测（选填）','add-measure','')+hint('可记录多个尺寸。填写上下限后，超差项不能判为合格。'):'')+
      note(extra==='ship'?'交付凭证 / 备注':'处理意见',['freeze','unfreeze','rework','scrap'].includes(extra)),id,traces[extra],form=>{
        const {quantity,note,number,shippedOn}=data(form);
        const measurements=readMeasurements(form);
        return {quantity,note,action:extra,...(extra==='rework'?{reworkTaskId:data(form).reworkTaskId}:{}),...(inspect?{measurements}:{}),...(extra==='ship'?{number:number.trim()||null,shippedOn}:{})};
      });
    return {...config,bind:bindChecks};
  }
  const task=lookup(d.tasks,id);
  if(kind==='task.assign'){
    const workers=d.operators.filter(op=>op.stationIds.includes(task.stationId)&&op.id!==task.operatorId);
    if(!workers.length)throw Error('请联系管理员，在「人员与权限」中为接手人员授权此工位。');
    const reassign=Boolean(task.operatorId);
    return fields(reassign?'转派任务':'分派任务',kind,select('personId',reassign?'接手人员':'操作人员',items(workers),'',true)+
      note(reassign?'转派说明':'分派说明',reassign),id,reassign?'确认转派':'确认分派');
  }
  if(kind==='task.act')return fields(traces[extra]+' · '+task.name,kind,hint(task.orderNo+' · '+task.batchNo+' · '+task.stationCode)+
    (extra==='claim'?preparation(d,task).filter(r=>r.short).map(r=>hint(r.code+' · '+r.label+'，缺 '+r.short+' '+(r.unit||''))).join(''):'')+
    note(extra==='claim'?'领取备注':'处理原因',extra!=='claim'),id,'确认'+traces[extra],form=>({...data(form),action:extra}));
  if(kind==='task.report'){
    const n=reportLimit(d,task);
    if(!n)throw Error('请先核对领用数量和量具有效期。');
    const docs=task.files.filter(previewable);
    return fields('工序报工 · '+task.name,kind,
      hint(p.name+' · '+task.stationCode+' · '+task.batchNo+' · '+task.product+' · 已报 '+task.done+' / '+task.quantity+' 件')+
      count('quantity','本次完成 · 最多 '+n+' 件','',n)+bar(btn('report-all',n===task.quantity-task.done?'全部剩余 · '+n+' 件':'本次可报 · '+n+' 件'))+
      '<p class="fx-hint fx-wide" aria-live="polite" data-report="'+task.done+'" data-total="'+task.quantity+'">填写本次实际完成的件数。</p>'+note()+
      (docs.length?'<div class="fx-wide">'+filesHtml(ctx,docs,task.id)+'</div>':''),id,'提交报工');
  }
  if(kind==='task.refund'){
    const u=lookup(task.uses,extra);
    return fields('退回余料 · '+u.assetCode,kind,hint('本笔尚有 '+u.quantity+' '+u.unit+' 未退。保留已报工用量，余料退回原批次。')+count('quantity','实际退回数量','',u.quantity)+
      input('reason','退回原因','','text','required maxlength="120"',true),id,'确认退回',form=>({...data(form),usageId:extra}));
  }
  if(kind==='task.return'){
    const use=lookup(task.uses,extra),r=lookup(d.resources,use.resourceId);
    const options=task.technicalHold?[]:items(r.assets.filter(a=>localAsset(a,task)&&a.available),a=>'换用 '+a.code+' · '+a.location);
    return fields('归还或换用 · '+use.assetCode,kind,select('replacementId','处理方式',[['','仅归还'],...options],'',true,false)+
      note('原因',true)+hint('仅可换用同规格的可用实物。换用失败时保留原领用记录。'),id,'确认处理',
      form=>({...data(form),usageId:extra,replacementId:data(form).replacementId||null}));
  }
  if(kind==='task.use'){
    const needs=preparation(d,task);
    const sorted=[...d.resources].sort((a,b)=>Number(needs.some(n=>n.resourceId===b.id&&n.gap))-Number(needs.some(n=>n.resourceId===a.id&&n.gap)));
    const assets=sorted.flatMap(r=>r.assets.filter(a=>a.available>0&&localAsset(a,task)).map(a=>[a.id,r.code+' · '+a.code+' · 可用 '+a.available+r.unit]));
    if(!assets.length)throw Error('当前工位无可领用实物，请检查资源库和量具校准状态。');
    return fields('领用资源',kind,select('assetId','规格与实物 / 批次',assets,'',true)+count('quantity','数量')+note('用途')+hint('材料、耗材按领用数量扣减。器具可提前归还，工序完成后自动释放。'),id,'确认领用');
  }
}
