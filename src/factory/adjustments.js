import {firstHint,firstLabel,firstPending} from './first-article.js';
import {bindChecks,checkForm,readMeasurements} from './inspection.js';
import {book,grid,pagedPanels,panel} from './book.js';
import {bar,btn,count,data,fields,hint,input,link,lookup,row,select,tag,when} from './ui.js';

export const reviewNotice=item=>item?.reviewConflict==='reported'?'你参与了本批报工，需其他人复核。':
  item?.reviewConflict==='assigned'?'你是本工序操作人，需其他人复核。':'';
const reason=label=>input('reason',label,'','text','required maxlength="120"',true);
export const firstTag=t=>firstLabel(t)?tag(firstLabel(t),firstPending(t)?'warn':'info'):'';
export const lotLabel=b=>b.purpose==='rework'?'返工批':b.purpose==='replacement'?'补投批':'';
export const history=o=>(o.adjustments||[]).map(x=>row(x.description,x.actor+' · '+when(x.at))+hint(x.reason)+
  (x.batches||[]).map(b=>row('撤回 '+b.batchNo,b.quantity+' 件 · '+b.drawing+' / '+b.version)).join('')).join('');
export function cancellations(ctx){
  const {s,d}=ctx;
  return book(s,'clipboard','已取消订单','保留原订单与撤回记录，不计入待生产及欠交。','',[
    ['history','取消记录',()=>pagedPanels(ctx,d.cancelledOrders,o=>panel('history',o.orderNo+' · '+o.customer,
      row('登记日期 / 原交期',o.registeredOn+' / '+o.due)+o.items.map(l=>row(l.product,l.quantity+' 件')).join('')+history(o),tag('已取消')))]
  ]);
}
export function orderChanges(o,ctx,plan,started){
  const lots=o.items.flatMap(l=>l.batches);
  const editable=b=>!b.technicalHold&&!b.purpose&&!started(b);
  const controls=plan&&!o.deliveredOn?o.items.map(l=>{
    const batches=l.batches.filter(editable);
    if(l.batches.length&&!batches.length)return '';
    return row(l.productName,l.quantity+' 件')+bar(
      batches.length===l.batches.length&&link('order.adjust','调整数量',o.id,'quantity:'+l.id),
      ...batches.map(b=>link('order.adjust','撤回 '+b.batchNo,o.id,'withdraw:'+b.id)));
  }).join('')+bar(ctx.p.stationIds===null&&lots.every(editable)&&btn('order.adjust','取消订单',o.id,'','ui-secondary','cancel')):'';
  const record=history(o);
  return controls||record?'<details class="fx-history"><summary>订单变更'+(record?' · '+o.adjustments.length+' 条':'')+'</summary>'+controls+record+'</details>':'';
}
export function adjustmentForm(ctx,kind,id,extra){
  const {d}=ctx;
  if(kind==='order.adjust'){
    const [action,key]=extra.split(':'),o=lookup(d.orders,id);
    let text,label,target={};
    if(action==='quantity'){
      const l=lookup(o.items,key),assigned=l.batches.reduce((n,b)=>n+b.quantity,0);
      label='调整数量';
      text=hint(l.productName+' · 原订 '+l.quantity+' 件，已下达 '+assigned+' 件。缩减至已下达数量以下时，请先撤回相关批次。')+
        input('quantity','调整后数量（件）',l.quantity,'number','required min="'+Math.max(1,assigned)+'" max="10000000" step="1"',true);
      target.lineId=key;
    }else if(action==='withdraw'){
      const b=lookup(o.items.flatMap(l=>l.batches),key);
      label='撤回批次';
      text=hint(b.batchNo+' · '+b.quantity+' 件将恢复为未下达。未开工任务和程序交接随批次撤回，原批号保留。');
      target.batchId=key;
    }else{
      label='取消订单';
      text=hint('取消后归档全部 '+o.quantity+' 件，撤回 '+o.items.flatMap(l=>l.batches).length+' 个未开工批次。订单号保留，无法在此恢复。');
    }
    return fields(label+' · '+o.orderNo,kind,text+reason('变更原因'),id,'确认'+label,form=>({...data(form),action,...target}));
  }
  if(kind==='batch.replace'){
    const b=lookup(d.orders.flatMap(o=>o.items?.flatMap(l=>l.batches)||[]),id);
    return fields('报废补投 · '+b.batchNo,kind,hint('原批报废 '+b.scrapped+' 件，可补投 '+b.toReplace+' 件。沿用图版 '+b.drawing+' 和工艺 '+b.packageCode+'，重新领料及检验。')+
      input('number','新批次编号','','text','required maxlength="40"')+count('quantity','补投数量',b.toReplace,b.toReplace)+reason('补投依据'),id,'下达补投批');
  }
  if(kind==='task.first'){
    const t=lookup(d.tasks,id);
    const decision=[['','请选择判定结果']];
    if(!reviewNotice(t))decision.push(['accept','首件通过，允许继续']);
    decision.push(['reject','退修后重新报首件']);
    const config=fields('首件检验 · '+t.batchNo,kind,hint(t.product+' · '+t.name+' · 图版 '+t.drawing)+hint(firstHint(t))+
      (reviewNotice(t)?hint(reviewNotice(t)+'本人不可判定通过。'):'')+
      select('decision','检验判定',decision,'',true)+checkForm(d,t,'first')+reason('检验依据与实测结果'),id,'提交首检',
      form=>({decision:form.elements.decision.value,reason:form.elements.reason.value,measurements:readMeasurements(form)}));
    return {...config,bind:bindChecks};
  }
  if(kind==='task.correct'){
    const t=lookup(d.tasks,id),r=lookup(t.records,extra);
    return fields('更正报工 · '+t.batchNo,kind,hint(r.actor+' · '+when(r.at)+' · 本次原报 '+r.quantity+' 件，工序累计 '+t.done+' 件。')+
      input('quantity','该笔实际完成件数（填 0 撤销）','','number','required min="0" max="'+(r.quantity-1)+'" step="1"',true)+
      '<p class="fx-hint fx-wide" aria-live="polite" data-correct="'+(t.done-r.quantity)+'">少报请追加报工。下游已接收、开工或已质检时禁止冲减。</p>'+
      hint('已领用的材料保持原记录，余料请单独退回。已完工任务更正后需重新领取。')+reason('更正原因'),id,'确认更正',form=>({...data(form),reportId:extra}));
  }
  if(kind==='delivery.adjust'){
    const doc=lookup(d.orders.flatMap(o=>o.deliveries||[]),id);
    const allocations=doc.allocations.filter(a=>netSent(doc,a)>0);
    return fields('交付变更 · '+doc.number,kind,hint(doc.product+' · 图版 '+doc.drawing+' · 原交付 '+doc.quantity+' 件')+
      select('action','实际情况',[['','请选择处理方式'],['correct','出厂前更正，恢复可交量'],['return','客户退回，转入待复检']],'',true)+
      select('batchId','原批次',allocations.map(a=>[a.batchId,a.batchNo+' · 可处理 '+netSent(doc,a)+' 件']))+
      count('quantity','本次处理件数','',Math.max(...allocations.map(a=>netSent(doc,a))))+reason('原因或凭证'),id,'登记变更');
  }
}
export function netSent(doc,a){
  return a.quantity-(doc.adjustments||[]).filter(x=>x.batchId===a.batchId).reduce((n,x)=>n+x.quantity,0);
}
