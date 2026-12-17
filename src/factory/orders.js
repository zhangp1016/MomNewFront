import {renderCockpit} from '../order-cockpit.js';
import {areaLabel,areaName,isPlant,areaFilter} from './areas.js';
import {canExecute,pendingTransfer,pendingCount,transferLink,transferStatus} from './transfers.js';
import {factoryTotals} from './overview.js';
import {orderRow,taskStates} from '../services/contracts.js';
import {orderStates,metrics,matchesMetric} from '../services/order-query.js';
import {dateIndex} from '../order-timeline.js';
import {bar,btn,count,data,esc,fields,filter,find,group,hint,input,items,lines,link,lookup,match,note,primary,removeRow,row,section,select,table,tag,text,title,tools,when,filesHtml} from './ui.js';

export const orderDefaults=()=>({stageFilter:'all',filter:'全部',customer:'',metric:'all',orderSort:'due',orderView:matchMedia('(max-width:760px)').matches?'table':'board',offset:0,filtersOpen:false});
const traces={dispatch:'批次下达',change:'工艺换版',claim:'领取',assign:'分派',handover:'转派任务',use:'领用',report:'报工',block:'暂停',resume:'恢复',pass:'检验合格',rework:'返工',freeze:'冻结',unfreeze:'解除冻结',release:'放行',ship:'登记交付',
  'transfer.created':'待转出','transfer.send':'车间转出','transfer.receive':'车间接收','transfer.difference':'交接数量不符','transfer.resolve':'转出方复核'};
export const eventName=kind=>traces[kind]||kind;
const taskTag=t=>tag(taskStates[t.state],({running:'info',completed:'ok',pendingInspection:'warn',blocked:'danger'})[t.state]);
const orderTag=state=>tag(state,['已完成','已交付'].includes(state)?'ok':state==='受阻'?'danger':'info');
const progress=o=>`<progress max="${o.quantity}" value="${o.good}" aria-label="合格进度"></progress>`;
const qualityOrders=d=>[...(d.orders||[]),...(d.inspections||[]).map(x=>({orderNo:x.orderNo,
  items:[{productName:x.productName,batches:[{...x.batch,inspectionOnly:true}]}]}))];
export const batchList=d=>qualityOrders(d).flatMap(o=>o.items?.flatMap(l=>l.batches)||[]);
const releaseQty=b=>b.good-b.frozen-b.released;
const pending=b=>b.hold||b.frozen||releaseQty(b);
function measured(m){
  const limits=m.lower&&m.upper?m.lower+' ~ '+m.upper:m.lower?'≥ '+m.lower:m.upper?'≤ '+m.upper:'';
  return `<div class="fx-result">${row(m.feature,m.value+' '+m.unit)}
    ${limits?bar(tag(m.outside?'超差':'范围内',m.outside?'danger':'ok'),hint(limits+' '+m.unit)):''}
    ${m.gaugeCode?hint('量具 '+m.gaugeCode+' · 校准有效至 '+m.validUntil):''}</div>`;
}
export function ledger(records){
  return records.map(e=>group(eventName(e.kind),e.actor+' · '+when(e.at),e.quantity?tag(e.quantity+(e.kind==='use'?'':' 件')):'',
    (e.measurements||[]).map(measured).join('')+(e.note?hint(e.note):''))).join('')||hint('暂无记录。');
}
export function measurement(d,batchId){
  const station=lookup(batchList(d),batchId).tasks.at(-1)?.stationId;
  const gauges=d.resources.filter(r=>r.type==='gauge').flatMap(r=>r.assets.filter(a=>a.available&&(!a.stationId||a.stationId===station)&&(!a.areaId||a.areaId===lookup(d.stations,station)?.areaId))
    .map(a=>[a.id,a.code+' · '+r.name+' · 至 '+a.validUntil]));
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
function batchPanel(ctx,b,l){
  const {d,can}=ctx;
  const actions=[];
  const action=(key,value)=>{if(value>0)actions.push(btn('batch.decide',traces[key],b.id,'',['pass','release','ship'].includes(key)?'ui-primary':'ui-secondary',key));};
  if(can('quality.decide')){
    action('pass',b.hold);action('rework',b.hold);
    action('freeze',b.good-b.frozen-b.shipped);action('unfreeze',b.frozen);
    action('release',releaseQty(b));
  }
  if(!b.inspectionOnly&&can('deliveries.create'))action('ship',b.available);
  if(!b.inspectionOnly&&can('changes.manage')&&b.records.every(e=>!e.taskId)&&d.versions.some(v=>v.productId===l.productId&&v.state==='published'&&v.packageId!==b.packageId))
    actions.push(link('batch.change','切换工艺版本',b.id,l.id));
  return group(b.batchNo+' · '+b.quantity+' 件',b.packageCode?'工艺 '+b.packageCode+' · 图版 '+b.drawing:'生产批次',
    tag('可交 '+b.available+' 件',b.available?'ok':'neutral'),
    row('合格 / 待判 / 冻结',`${b.good} / ${b.hold} / ${b.frozen} 件`)+row('已放行 / 已交付',b.released+' / '+b.shipped+' 件')+
    b.tasks.map(t=>{
      const st=lookup(d.stations,t.stationId),label=[isPlant(d)&&st&&areaName(d,st.areaId),t.name,t.stationCode].filter(Boolean).join(' · ');
      return `<div class="fx-pair">${can('tasks.read')&&!(b.inspectionOnly&&t===b.tasks.at(-1))?link('open-task',label,t.id):esc(label)}${taskTag(t)}</div>`;
    }).join('')+transferLink(d,b.id)+
    bar(...actions)+`<details class="fx-history"><summary>批次追溯 · ${b.records.length} 条</summary>${ledger(b.records)}</details>`);
}
// Point to the accountable end of an open handoff, then to the current operation.
// Historical station links remain in the batch even when a station is retired.
export function orderFocus(d,o){
  const tasks=(o.items||[]).flatMap(l=>l.batches.flatMap(b=>b.tasks));
  const active=new Map((d.stations||[]).filter(st=>st.active).map(st=>[st.id,st]));
  const byId=new Map(tasks.map(t=>[t.id,t.stationId]));
  for(const state of ['discrepancy','transit','pending']){
    for(const move of d.transfers||[]){
      if(move.state!==state)continue;
      const station=active.get(byId.get(state==='transit'?move.targetTaskId:move.sourceTaskId));
      if(station)return station;
    }
  }
  for(const state of ['blocked','pendingInspection','running','ready']){
    const t=tasks.find(t=>t.state===state&&active.has(t.stationId));
    if(t)return active.get(t.stationId);
  }
  const last=tasks.findLast(t=>active.has(t.stationId));
  return active.get(last?.stationId)||(o.stations||[]).map(x=>active.get(x.id)).find(Boolean);
}
function drawer(ctx,o){
  if(!o)return;
  const {can,d}=ctx;
  const focus=orderFocus(d,o);
  return {title:'订单详情',ref:o.orderNo,symbol:'clipboard',
    body:section('product',o.productName,orderStates[o.state],row('客户',o.customer.name)+row('要求交期',o.due)+
      row('合格 / 总数',o.good+' / '+o.quantity+' 件')+progress(o)+row('已交付',o.shipped+' 件')+
      bar(...o.risks.map(r=>tag(r.label,'warn')))+(o.note?hint(o.note):''))+
      (o.items||[]).map(l=>{
        const rest=l.quantity-l.batches.reduce((n,b)=>n+b.quantity,0);
        const ready=d.versions?.some(v=>v.productId===l.productId&&v.state==='published');
        return section('process',l.productName,l.quantity+' 件',
          row('未下达',rest+' 件')+bar(can('products.read')&&link('open-product','产品与工艺',l.productId),
          rest>0&&can('orders.plan')&&ready&&primary('batch.dispatch','下达批次',l.id))+
          (rest>0&&!ready&&can('orders.plan')?hint('请先发布本产品的工艺版本。'):'')+
          l.batches.map(b=>batchPanel(ctx,b,l)).join(''));
      }).join(''),
    actions:bar(can('orders.plan')&&!o.deliveredOn&&btn('order.update','修改交期与备注',o.id,'edit'),
      focus&&can('stations.read')&&btn('locate',isPlant(d)?'定位 '+focus.code:'车间定位',focus.id,'locate'))};
}

export function orders(ctx){
  const {p,d,s,can}=ctx,opt=s.orders;
  const rows=d.orders.map(o=>orderRow(o,p));
  const scope=rows.filter(r=>(opt.stageFilter==='all'||r.stage===opt.stageFilter)&&
    (opt.filter==='全部'||(opt.filter==='异常订单'?matchesMetric(r,'exception'):r.order.state===opt.filter))&&(!opt.customer||r.order.customerId===opt.customer));
  const visible=scope.filter(r=>matchesMetric(r,opt.metric)).sort((a,b)=>opt.orderSort==='due'?
    a.order.due.localeCompare(b.order.due)||a.order.number.localeCompare(b.order.number):b.order.number.localeCompare(a.order.number));
  const model={today:dateIndex(p.workshop.businessDate),visible,counts:Object.fromEntries(metrics.map(m=>[m,scope.filter(r=>matchesMetric(r,m)).length])),
    total:rows.length,matched:visible.length,scopeCount:scope.length,customers:[...new Map(d.orders.map(o=>[o.customer.id,o.customer])).values()]};
  const quality=batchList(d).filter(pending).length;
  const body=renderCockpit(null,{...opt,model,readOnly:true},{selected:s.id,progress,badge:orderTag,orderLabel:o=>o.good+' / '+o.quantity+' 件',
    scopeLabel:isPlant(d)?'全厂订单':areaLabel(d)+(p.stationIds===null?'':' · 整单可见'),
    linked:o=>o.stationCodes,button:(html,action,id)=>`<button data-action="${action}" data-id="${id}">${html}</button>`,
    actions:bar(d.factory?.areaId&&d.factory.factoryWide&&btn('scope','全厂订单','','building','ui-secondary','orders'),
      can('orders.detail')&&btn('view',quality?'质量与交付 · '+quality+' 项待办':'质量与交付','quality','shield'),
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
      drawer={title:'批次详情',ref:b.batchNo,symbol:'shield',
        body:section('product',l.productName,o.orderNo,o.customer?row('客户',o.customer.name)+row('要求交期',o.due):hint('按终检工位授权，仅显示本批次的质检信息。'))+
          section('shield','质量与交付',b.quantity+' 件',batchPanel(ctx,b,l)),
        actions:o.id?bar(btn('open-order','查看完整订单',o.id,'clipboard')):bar(btn('open-task','返回检验工序',b.tasks.at(-1).id,'tasks'))};
    }
    if(!match(s.q,o.orderNo,b.batchNo,l.productName))continue;
    if(!s.filter&&!pending(b)||s.filter==='hold'&&!b.hold||s.filter==='frozen'&&!b.frozen||s.filter==='release'&&!releaseQty(b)||s.filter==='ship'&&!b.available)continue;
    rows.push([b.id,text(b.batchNo,o.orderNo),esc(l.productName),tag(b.hold,b.hold?'warn':'neutral'),tag(b.frozen,b.frozen?'danger':'neutral'),releaseQty(b),b.available]);
  }
  return {body:title('shield','质量与交付',`${batches.filter(pending).length} 个待处理批次 · ${batches.reduce((n,b)=>n+b.available,0)} 件可交付`)+
    tools(find(s.q,'搜索订单、批次或产品'),filter('处理状态',[['','质量待办'],['hold','待检验'],['frozen','冻结中'],['release','待放行'],['ship','可交付'],['all','全部批次']],s.filter))+
    table(['批次 / 订单','产品','待检','冻结','待放行','可交付'],rows,s.id,'当前没有符合条件的批次'),
    drawer};
}

export function tasks(ctx){
  const {d,s,can,p}=ctx;
  const wip=s.filter==='wip'?factoryTotals(d).wipIds:null;
  const visible=d.tasks.filter(t=>(!s.areaFilter||t.areaId===s.areaFilter)&&match(s.q,t.name,t.orderNo,t.product,t.stationCode,t.batchNo,t.operator,areaName(d,t.areaId))&&
    (s.filter==='all'||(!s.filter&&t.state!=='completed')||(s.filter==='mine'?t.operatorId===p.id:s.filter==='attention'?['blocked','pendingInspection'].includes(t.state):
      wip?wip.has(t.batchId)&&t.state!=='completed':t.state===s.filter)));
  const mine=d.tasks.filter(t=>t.operatorId===p.id&&t.state==='running').length;
  const body=title('tasks','现场任务',`我的执行中 ${mine} 项 · 可见 ${d.tasks.length} 道工序`,bar(
      (d.factory?.multi||d.transfers?.length>0)&&btn('view','车间交接 · '+pendingCount(d),'transfers','process',pendingCount(d)?'ui-primary':'ui-secondary')))+
    tools(find(s.q,'搜索工位、订单、批次或产品'),areaFilter(d,s),filter('任务状态',[['','未完成'],['mine','我的任务'],['all','全部任务'],['wip','在制批次'],['attention','暂停与待检'],...Object.entries(taskStates)],s.filter))+
    table(['工序 / 产品','工位','订单 / 批次','操作人','进度','状态'],visible.map(t=>{
      const arriving=pendingTransfer(d,t.id);
      return [t.id,text(t.name,t.product),isPlant(d)?text(t.stationCode,areaName(d,t.areaId)):esc(t.stationCode),text(t.orderNo,t.batchNo),
        esc(t.operator||(t.state==='waiting'?'—':'待领')),t.done+' / '+t.quantity,arriving?transferStatus(arriving):taskTag(t)];
    }),s.id,'暂无符合条件的任务','请核对工位权限或等待计划员下达批次。');
  const t=lookup(d.tasks,s.id);
  if(!t)return {body};
  const orderVisible=can('orders.detail')&&lookup(d.orders,t.orderId);
  const reworking=['ready','running','blocked'].includes(t.state)&&t.records.some(e=>e.kind==='rework');
  const material=u=>lookup(d.resources,u.resourceId)?.type==='material';
  const running=t.state==='running'&&t.operatorId===p.id&&canExecute(ctx,t);
  const claim=t.state==='ready'&&(!t.operatorId||t.operatorId===p.id)&&canExecute(ctx,t);
  const arriving=pendingTransfer(d,t.id);
  const handoff=arriving||d.transfers?.find(x=>x.sourceTaskId===t.id&&x.state!=='received');
  const actions=[];
  if(arriving?.mode==='simple'&&arriving.state==='transit'&&canExecute(ctx,t))actions.push(primary('task.act','接收并领取',t.id,'check','claim'));
  if(handoff)actions.push(btn('open-transfer','查看交接单',handoff.id,'process'));
  if(can('tasks.assign')&&['ready','running','blocked'].includes(t.state))actions.push(btn('task.assign',t.operatorId?'转派任务':'分派任务',t.id,'users'));
  if(claim)actions.push(primary('task.act','领取任务',t.id,'check','claim'));
  if(running)actions.push(btn('task.act','暂停',t.id,'pause','ui-secondary','block'),primary('task.report','报工',t.id,'check'));
  if(t.state==='blocked'&&t.operatorId===p.id&&canExecute(ctx,t))actions.push(primary('task.act','恢复作业',t.id,'play','resume'));
  if(t.state==='pendingInspection'&&can('quality.decide')&&lookup(batchList(d),t.batchId))
    actions.push(primary('open-quality','检验与放行',t.batchId,'shield'));
  return {body,drawer:{title:'任务详情',ref:t.batchNo,symbol:'tasks',body:
    section('machine',t.name+' · '+t.stationCode,taskStates[t.state],row('产品',t.product)+row('图版 / 工艺',t.drawing+' / '+t.version)+row('操作人',t.operator||'待领')+
      row('已报工',t.done+' / '+t.quantity+' 件')+bar(link('locate','车间定位',t.stationId),orderVisible&&link('open-order',t.orderNo,t.orderId))+
      (!orderVisible&&t.state==='pendingInspection'?hint('当前没有整单权限。请按终检工位授权处理本批次。'):'')+transferLink(d,t.batchId,handoff?.id))+
    section('layers','资源与领用',t.uses.length+' 条',
      (reworking&&t.uses.length?hint('返工沿用本工序已扣减的材料。已归还的器具如需使用，请重新领用。'):'')+
      t.requirements.map(r=>row('需 '+r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||''))).join('')+
      t.uses.map(u=>group(u.assetCode,u.source+' · '+when(u.startedAt),tag(material(u)?'已扣库存':u.endedAt?'已归还':'已领用'),row(u.reason,u.quantity+' '+u.unit))).join('')+
      (!t.requirements.length&&!t.uses.length?hint('未指定资源需求。'):'')+bar(running&&btn('task.use','领用资源',t.id,'plus')))+
    section('drawing','随工资料',t.files.length+' 份',filesHtml(ctx,t.files),false)+section('history','作业记录',t.records.length+' 条',ledger(t.records),false),
    actions:bar(...actions)}};
}

export const orderLine=d=>`<div class="fx-line-edit" data-item>${select('product','产品',items(d.products.filter(p=>p.active)))}${count('quantity','数量（件）')}${removeRow()}</div>`;
export function productionForm({d},kind,id,extra){
  if(kind==='order.create'){
    if(!d.products.some(p=>p.active))throw Error('请先在产品库中登记产品。');
    return fields('新增订单',kind,input('number','订单编号','','text','required maxlength="40"')+input('customer','客户')+
      input('due','要求交期','','date')+note()+lines('订单明细','add-item',orderLine(d)),'','登记订单',form=>{
        const {number,customer,due,note}=data(form);
        const rows=[...form.querySelectorAll('[data-item]')];
        if(!rows.length)throw Error('至少保留一条明细。');
        return {number,customer,due,note,items:rows.map(el=>({productId:el.querySelector('[name=product]').value,quantity:Number(el.querySelector('[name=quantity]').value)}))};
      });
  }
  if(kind==='order.update'){
    const o=lookup(d.orders,id);
    return fields('调整订单',kind,input('due','要求交期',o.due,'date')+note('备注',false,o.note),id);
  }
  if(kind==='batch.dispatch'||kind==='batch.change'){
    const change=kind==='batch.change',b=change?lookup(batchList(d),id):null;
    const line=lookup(d.orders.flatMap(o=>o.items),change?extra:id);
    const versions=d.versions.filter(v=>v.productId===line.productId&&v.state==='published'&&v.packageId!==b?.packageId);
    if(!versions.length)throw Error('暂无可用的已发布工艺。');
    const rest=line.quantity-line.batches.reduce((n,b)=>n+b.quantity,0);
    const version=select('versionId','工艺与图版',items(versions,v=>'工艺 '+v.version+' · 图版 '+v.drawing),'',true);
    return change?fields('切换工艺版本',kind,version+input('reason','换版原因','','text','required maxlength="120"',true)+hint('仅允许未分配且无作业记录的批次切换版本。'),id,'确认换版'):
      fields('下达生产批次',kind,input('number','批次编号','','text','required maxlength="40"')+count('quantity','下达数量 · 最多 '+rest+' 件',rest,rest)+version+
        hint('下达后按此版本生成工序任务，后续发布的版本不会自动替换本批次。'),'','下达批次',form=>({...data(form),lineId:id}));
  }
  if(kind==='batch.decide'){
    const b=lookup(batchList(d),id);
    const n={pass:b.hold,rework:b.hold,freeze:b.good-b.frozen-b.shipped,unfreeze:b.frozen,release:releaseQty(b),ship:b.available}[extra];
    const inspect=extra==='pass'||extra==='rework';
    return fields(traces[extra]+' · '+b.batchNo,kind,count('quantity','处理数量 · 最多 '+n+' 件',n,n)+
      (extra==='ship'?`<p class="fx-hint" data-shipment aria-live="polite">已放行 ${b.released} 件，已交付 ${b.shipped} 件。</p>`:'')+
      (inspect?lines('检验实测（选填）','add-measure','')+hint('可记录多个尺寸。填写上下限后，超差项不能判为合格。'):'')+
      note(extra==='ship'?'交付凭证 / 备注':'处理意见',['freeze','unfreeze','rework'].includes(extra)),id,traces[extra],form=>{
        const {quantity,note}=data(form);
        const measurements=[...form.querySelectorAll('[data-measure]')].map(el=>Object.fromEntries(
          [...el.querySelectorAll('[name]')].filter(field=>field.value).map(field=>[field.name,field.value])));
        return {quantity,note,action:extra,...(inspect?{measurements}:{})};
      });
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
    note(extra==='claim'?'领取备注':'处理原因',extra!=='claim'),id,'确认'+traces[extra],form=>({...data(form),action:extra}));
  if(kind==='task.report'){
    const n=task.quantity-task.done;
    return fields('工序报工 · '+task.name,kind,count('quantity','本次完成 · 最多 '+n+' 件',n,n)+note(),id,'提交报工');
  }
  if(kind==='task.use'){
    const assets=d.resources.flatMap(r=>r.assets.filter(a=>a.available>0&&(!a.stationId||a.stationId===task.stationId)&&(!a.areaId||a.areaId===task.areaId)).map(a=>[a.id,r.code+' · '+a.code+' · 可用 '+a.available+r.unit]));
    if(!assets.length)throw Error('当前工位无可领用实物，请检查资源库和量具校准状态。');
    return fields('领用资源',kind,select('assetId','规格与实物 / 批次',assets,'',true)+count('quantity','数量')+note('用途')+hint('材料按领用数量扣减，逐件管理的器具在该工序完成后释放。'),id,'确认领用');
  }
}
