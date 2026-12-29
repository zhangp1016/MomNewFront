import {checkpoint,deliveryStage,focusLine} from './fulfillment-focus.js';
import {orderChoice} from './product-picker.js';
import {orderStates} from '../services/order-query.js';
import {history,orderChanges} from './adjustments.js';
import {shippingPage} from './shipping.js';
import {workBucket,workStatus} from './station-data.js';
import {areaName,canForOrder,canForSteps} from './areas.js';
import {bar,btn,confirm,count,data,fields,group,hint,input,lines,link,lookup,note,primary,removeRow,row,tag,when} from './ui.js';
import {book,grid,pagedPanels,panel,strip} from './book.js';

export const effectiveVersions=(d,productId)=>{
  const product=lookup(d.products,productId);
  return (d.versions||[]).filter(v=>v.productId===productId&&v.effective!==false&&v.state==='published'&&product?.active!==false&&
    (!product?.currentDrawing||v.drawing===product.currentDrawing));
};
export const balance=l=>l.unplanned??(l.quantity-l.batches.reduce((n,b)=>n+(b.purpose?0:b.quantity),0));
export const batchStarted=b=>b.records.some(e=>e.taskId)||b.tasks.some(t=>t.operatorId||t.done>0||!['ready','waiting'].includes(t.state));
export const orderLines=(d,p)=>(d.orders||[]).flatMap(order=>(order.items||[]).filter(l=>l.productId===p.id).map(line=>({order,line})));
export function versionImpact(d,p){
  const versions=effectiveVersions(d,p.id);
  const lines=orderLines(d,p);
  const unassigned=lines.filter(({line})=>balance(line)>0);
  const lots=lines.flatMap(({order,line})=>line.batches.filter(b=>b.shipped<(b.eligible??b.quantity)).map(b=>{
    const started=batchStarted(b);
    const mismatch=!!(p.currentDrawing&&b.drawing&&b.drawing!==p.currentDrawing);
    const canChange=!started&&versions.some(v=>v.packageId!==b.packageId);
    return {order,line,b,started,mismatch,canChange};
  }));
  return {unassigned,lots};
}
export function batchFiles(ctx,line,b){
  return !b.inspectionOnly&&b.versionId&&b.packageId&&ctx.can('products.read')&&ctx.can('orders.detail')&&
    canForSteps(ctx,b.tasks,'versions.read')&&canForSteps(ctx,b.tasks,'packages.read')&&
    link('open-batch-files','本批资料',line.productId,b.id);
}
export function nextStep(d,o){
  const lines=o.items||[];
  const lots=lines.flatMap(l=>l.batches);
  if(o.deliveredOn)return ['订单已交付','shipping'];
  if(o.attention){
    const a=o.attention;
    const page=({technical:'plan',unplanned:'plan',replace:'plan',conflict:'plan',ship:'shipping',correction:'shipping',
      inspect:'quality',return:'quality',frozen:'quality',release:'quality'})[a.code]||'run';
    if(a.code!=='unplanned'||!lines.some(l=>balance(l)&&!effectiveVersions(d,l.productId).length))return [a.next,page];
  }
  if(lots.some(b=>b.technicalHold))return ['核对技术暂停原因','plan'];
  if(lots.some(b=>b.tasks.some(t=>t.state==='blocked')))return ['跟进暂停的工序','run'];
  if(lots.some(b=>b.frozen||b.hold||b.good>b.frozen+b.released))return ['处理检验、冻结或放行','quality'];
  if(lots.some(b=>b.toReplace))return ['处理报废补投','plan'];
  if(lots.some(b=>b.available))return ['核对图版并登记交付','shipping'];
  if(lines.some(l=>balance(l)&&!effectiveVersions(d,l.productId).length))return ['核对图纸与工艺发布情况','prepare'];
  if(lines.some(balance))return ['安排生产批次','plan'];
  if(d.transfers?.some(x=>lots.some(b=>b.id===x.batchId)&&x.state!=='received'))return ['跟进跨车间交接','run'];
  return ['跟进现场任务','run'];
}
export function orderBook(ctx,o,{batchPanel,ledger,orderFocus}){
  const {s,can,d,p}=ctx;
  const plan=canForOrder(ctx,o,'orders.plan')&&!o.deliveredOn;
  const all=o.items.flatMap(l=>l.batches.map(b=>({l,b})));
  const focus=orderFocus(d,o);
  const scheduled=o.schedule||{};
  const [next,page]=nextStep(d,o);
  const edit=plan&&btn('order.update','调整计划',o.id,'edit');
  const linked=l=>can('products.read')&&link('open-product','产品档案',l.productId);
  const reference=l=>!balance(l)&&l.batches.length===1?batchFiles(ctx,l,l.batches[0])||linked(l):
    l.batches.length?link('book-tab','分批查图','prepare'):linked(l);
  const arrange=l=>plan&&balance(l)>0&&effectiveVersions(d,l.productId).some(v=>canForSteps(ctx,v.operations,'orders.plan'))&&primary('batch.dispatch','下达批次',l.id);
  const summary=()=>panel('clipboard','履约进度',strip(['要求交期',o.due],['人工预计交付',scheduled.forecast,scheduled.forecast>o.due?'danger':''],
    ['订单数量',o.quantity+' 件'],['欠交',o.quantity-o.shipped+' 件',o.quantity>o.shipped?'warn':''],['合格',o.good+' 件','info'],['已交付',o.shipped+' 件'],['可交付',all.reduce((n,{b})=>n+b.available,0)+' 件'])+
    (deliveryStage(o)?row('交付进度',deliveryStage(o)):'')+
    (o.attention?row('优先核对',focusLine(o.attention))+row('岗位 / 复核节点',o.attention.role+' · '+checkpoint(o.attention)):'')+
    bar(tag(orderStates[o.state],'info'),...o.risks.map(r=>tag(r.label,['blocked','overdue','hold'].includes(r.code)?'danger':'warn'))),link('book-tab','下一步 · '+next,page))+
    grid(panel('history','计划与实绩',row('客户单号',o.reference)+row('登记日期',o.registeredOn)+row('计划开工',scheduled.planStart)+row('计划完工',scheduled.planEnd)+
      row('实际开工',scheduled.actualStart)+row('实际完工',scheduled.actualEnd)+row('交付完成',o.deliveredOn)+row('计划维护人',o.planner)+(o.note?hint(o.note):'')+orderChanges(o,ctx,plan,batchStarted),edit||''),
    panel('product','产品明细',o.items.map(l=>group(l.productName,l.batches.length+' 个批次',tag(l.quantity+' 件'),row('合格 / 已交付',l.good+' / '+l.shipped+' 件')+bar(reference(l),arrange(l)))).join('')));
  const preparation=()=>grid(...o.items.map(l=>{
    const versions=effectiveVersions(d,l.productId);
    const rest=balance(l);
    const locked=l.batches.map(b=>group(b.batchNo+' · '+b.quantity+' 件','图纸 '+(b.drawing||'—')+' / 工艺 '+(b.packageCode||'—'),
      tag(b.technicalHold?'技术暂停':'本批锁定',b.technicalHold?'danger':'info'),(b.technicalHold?hint(b.technicalHold):'')+bar(batchFiles(ctx,l,b)))).join('');
    const options=rest>0?row('待下达 · 尚未锁版',rest+' 件')+(versions.length?versions.map(v=>
      group('工艺 '+v.version,'图纸 '+v.drawing,tag('新批可用','ok'),v.operations.map((op,i)=>
        row((op.code||'OP'+(i+1)*10)+' · '+op.name,lookup(d.stations,op.stationId)?.code)).join(''))).join(''):hint('当前没有可见的适用工艺。')):'';
    return panel('drawing',l.productName,locked+options+bar(rest>0&&linked(l),arrange(l)),tag('需 '+l.quantity+' 件'));
  }));
  const schedule=()=>panel('process','生产安排',strip(['计划开工',scheduled.planStart],['计划完工',scheduled.planEnd],['未下达',o.items.reduce((n,l)=>n+balance(l),0)+' 件'],['批次数量',all.length]),edit||'')+
    grid(...o.items.map(l=>panel('product',l.productName,row('未下达 / 订单数量',balance(l)+' / '+l.quantity+' 件')+
      (balance(l)&&!effectiveVersions(d,l.productId).length?hint('请先发布适用的工艺版本。')+bar(linked(l)):'')+
      l.batches.map(b=>batchPanel(ctx,b,l)).join(''),arrange(l)||'')));
  const batchGrid=render=>all.length?grid(...all.map(({l,b})=>panel('layers',l.productName+' · '+b.batchNo,render(l,b),tag(b.quantity+' 件')))):hint('暂无已下达的批次。');
  const execution=()=>batchGrid((l,b)=>(b.technicalHold?hint('技术暂停 · '+b.technicalHold):'')+b.tasks.map((t,i)=>{
    const st=lookup(d.stations,t.stationId),task=lookup(d.tasks,t.id);
    return group((i+1)+'. '+t.name,[areaName(d,st?.areaId),t.stationCode,task?.operator].filter(Boolean).join(' · '),
      tag(workStatus(task||t),t.state==='blocked'?'danger':t.state==='completed'?'ok':workBucket(task||t)==='pendingInspection'?'warn':'info'),
      row('工序进度',t.done+' / '+b.quantity+' 件')+bar(task&&link('open-task','任务详情',t.id),st?.active&&link('locate','车间定位',st.id,t.id)));
  }).join('')+(d.transfers||[]).filter(x=>x.batchId===b.id).map(x=>link('open-transfer',x.sourceArea+' → '+x.targetArea,x.id)).join(''));
  const quality=()=>batchGrid((l,b)=>row('待判 / 冻结 / 已放行',b.hold+' / '+b.frozen+' / '+b.released+' 件')+
    bar(link('open-quality','批次检验与放行',b.id))+ledger(b.records.filter(e=>['pass','rework','scrap','first.accept','first.reject','redirect','replacement','delivery.return','freeze','unfreeze','release','block','resume','transfer.difference','technical.hold','technical.release'].includes(e.kind)),b.records));
  const records=()=>panel('history','批次履约记录',history(o)+ledger(all.flatMap(({b})=>b.records.map(e=>({...e,actor:b.batchNo+' · '+e.actor}))).sort((a,b)=>b.revision-a.revision||b.at.localeCompare(a.at))));
  const shipping=()=>shippingPage(ctx,o,ledger);
  return book(s,'clipboard',o.orderNo+' · '+o.productName,o.customer.name+' · '+o.items.length+' 项产品',bar(
    can('orders.plan')&&p.stationIds===null&&btn('order.create','复制返单',o.id,'clipboard','ui-secondary','copy'),
    focus&&can('stations.read')&&btn('locate','车间定位',focus.id,'locate','ui-secondary',focus.taskId)),[
    ['overview','订单概览',summary],['prepare','产品与技术准备',preparation],['plan','生产安排',schedule],['run','生产执行',execution],
    ['quality','质量与异常',quality],['shipping','交付记录',shipping],['records','履约记录',records]]);
}
export const draftBook=ctx=>book(ctx.s,'clipboard','我的订单草稿','仅本人可见，登记后自动移出草稿',bar(primary('order.create','新增订单')),[
  ['drafts','草稿',()=>pagedPanels(ctx,ctx.d.drafts,draft=>panel('clipboard',draft.number||'未填编号',row('客户',draft.customer)+row('交期',draft.due)+row('明细',draft.items.length+' 行')+
    bar(btn('order.discard','删除草稿',draft.id),primary('order.create','继续填写',draft.id,'edit','draft')),hint(when(draft.savedAt))),hint('暂无个人草稿。'))] ]);
export function orderLine(d,line={}){
  const product=lookup(d.products,line.productId);
  return `<div class="fx-line-edit pc-line" data-item><div class="fx-field"><span>产品</span>
    <div class="pc-choice">${orderChoice(product?.active?product:null,!!line.productId)}</div></div>
    ${count('quantity','数量（件）',line.quantity===null?'':line.quantity)}${removeRow()}</div>`;
}
const planFields=o=>input('reference','客户单号（选填）',o.reference||'','text','maxlength="120"')+
  input('due','要求交期',o.due||'','date')+input('planStart','计划开工',o.planStart||'','date','')+
  input('planEnd','计划完工',o.planEnd||'','date','')+input('forecast','预计交付',o.forecast||'','date','')+note('备注',false,o.note);
function planValues(form){
  const {reference,due,planStart,planEnd,forecast,note}=data(form);
  return {reference:reference.trim()||null,due:due||null,planStart:planStart||null,planEnd:planEnd||null,forecast:forecast||null,note};
}
export function orderEntry({d},kind,id,extra){
  if(kind==='order.discard')return confirm('删除草稿',kind,id,'确认删除','删除后无法恢复，不影响已登记的订单。');
  if(kind==='order.update'){
    const o=lookup(d.orders,id);
    return fields('调整订单',kind,planFields({...o,...o.schedule}),id,'保存',planValues);
  }
  const copy=extra==='copy'?lookup(d.orders,id):null;
  const draft=extra==='draft'?lookup(d.drafts,id):null;
  const product=extra==='product'?lookup(d.products,id):null;
  const source=copy?{customer:copy.customer.name,items:copy.items}:product?{customer:product.customer,items:[{productId:id,quantity:null}]}:
    draft||(typeof extra==='object'?extra:{});
  if(!(d.productCatalog?.active??d.products.some(p=>p.active)))throw Error('请先在产品库中登记产品。');
  return fields(copy?'复制返单 · '+copy.orderNo:draft?'继续填写草稿':'新增订单',kind,
    (copy?hint('仅沿用客户、产品和数量。请重新确认交期，下达批次时选择有效图版与工艺。'):'')+
    input('number','订单编号',source.number||'','text','required maxlength="40"')+input('customer','客户',source.customer||'')+
    planFields(source)+lines('订单明细','add-item',(source.items?.length?source.items:[{}]).map(line=>orderLine(d,line)).join(''))+
    '<label class="fx-wide pc-cross" hidden><b>产品客户与订单客户不同</b><span></span><input type="checkbox"> 已核对客户及图号，确认使用</label>','','登记订单',(form,partial)=>{
      const {number,customer}=data(form);
      const rows=[...form.querySelectorAll('[data-item]')];
      if(!partial&&!rows.length)throw Error('至少保留一条明细。');
      const missing=rows.findIndex(el=>!el.querySelector('[name=product]').value);
      if(!partial&&missing>=0)throw Error('请为第 '+(missing+1)+' 行选择启用的产品。');
      const caution=form.querySelector('.pc-cross');
      if(!partial&&!caution.hidden&&!caution.querySelector('input').checked)throw Error('请核对客户不同的产品及图号。');
      return {number:number.trim()||null,customer:customer.trim()||null,...planValues(form),...(draft?{draftId:id}:{}),
        items:rows.map(el=>({productId:el.querySelector('[name=product]').value||null,quantity:Number(el.querySelector('[name=quantity]').value)||null}))};
    });
}
