import {bar,btn,count,data,esc,fields,filesHtml,group,hint,input,link,lookup,note,row,tag,when} from './ui.js';
import {canAt} from './areas.js';
import {netSent} from './adjustments.js';
import {grid,panel} from './book.js';

export function drawingBalances(line){
  const groups=new Map();
  for(const b of line.batches){
    const key=b.drawing||'';
    const entry=groups.get(key)||{drawing:key,quantity:0,shipped:0,released:0,available:0,batches:[]};
    entry.quantity+=b.eligible??b.quantity;
    for(const key of ['shipped','released','available'])entry[key]+=b[key];
    entry.batches.push(b);
    groups.set(key,entry);
  }
  return [...groups.values()];
}
function traceBatch(ctx,batchId,ledger){
  const {d,can}=ctx;
  const tasks=(d.tasks||[]).filter(t=>t.batchId===batchId).sort((a,b)=>a.step-b.step);
  const batch=d.orders.flatMap(o=>o.items?.flatMap(l=>l.batches)||[]).find(b=>b.id===batchId);
  const decisions=batch?.records.filter(e=>['pass','rework','release','freeze','unfreeze'].includes(e.kind))||[];
  return (tasks.map(t=>group(t.name,t.stationCode+' · '+(t.operator||'未分派'),link('open-task','任务详情',t.id),
    row('锁定图版 / 工艺',t.drawing+' / '+t.version)+
    (t.files.length?filesHtml(ctx,t.files,t.id):hint('当前无可见随工文件。'))+
    t.uses.map(u=>row(u.assetCode,u.quantity+' '+u.unit+' · '+u.source)+bar(can('resources.read')&&lookup(d.resources,u.resourceId)&&link('open-resource','追溯实物',u.resourceId))).join('')
  )).join('')||hint('当前无可见工序。'))+(decisions.length?
    '<details class="fx-history"><summary>批次检验、量具与放行记录</summary>'+ledger(decisions,batch.records)+'</details>':'');
}
export function shippingPage(ctx,order,ledger){
  const {can}=ctx;
  const entries=order.deliveries||[];
  const historic=order.items.flatMap(l=>l.batches.flatMap(b=>b.records.filter(e=>e.kind==='ship'&&!e.detail?.number)
    .map(e=>({...e,actor:b.batchNo+' · '+e.actor}))));
  const balances=order.items.flatMap(line=>drawingBalances(line).map(g=>group(line.productName,'图版 '+(g.drawing||'未授权'),
    tag('可交 '+g.available+' 件',g.available?'ok':'neutral'),row('已放行 / 已交',g.released+' / '+g.shipped+' 件')+
    g.batches.map(b=>row(b.batchNo+' · '+(b.packageCode||'—'),b.technicalHold?'技术暂停':'可交 '+b.available+' 件')).join('')+
    bar(can('deliveries.create')&&g.drawing&&g.available>0&&btn('delivery.create','按图版交付',line.id,'clipboard','ui-primary',g.drawing)))));
  const docs=entries.map(entry=>{
    const net=entry.allocations.reduce((n,a)=>n+netSent(entry,a),0);
    return group(entry.number,entry.shippedOn+' · '+entry.actor,tag('净交 '+net+' 件',net?'ok':'neutral'),
    row('原交付',entry.quantity+' 件')+
    row('产品 / 图版',entry.product+' · '+entry.drawing)+(entry.note?hint(entry.note):'')+
    entry.allocations.map(a=>`<details class="fx-history"><summary>${rowCaption(a)}</summary>${traceBatch(ctx,a.batchId,ledger)}</details>`).join('')+
    row('登记时间',when(entry.at))+(entry.adjustments||[]).map(x=>row(x.action==='return'?'客户退回':'出厂前冲销',x.batchNo+' · '+x.quantity+' 件')+hint(x.actor+' · '+when(x.at)+' · '+x.reason)).join('')+
    bar(net>0&&can('deliveries.create')&&order.stations.every(s=>canAt(ctx,s.id,'deliveries.create'))&&link('delivery.adjust','更正或退回',entry.id)));
  });
  return grid(panel('layers','按图版核对可交量',balances.join('')||hint('暂无生产批次。')),
    panel('clipboard','交付单',docs.join('')+(historic.length?hint('升级前的交付记录')+ledger(historic):'')||hint('尚未登记交付。'),tag(entries.length+' 份')));
}
const rowCaption=a=>esc(a.batchNo+' · 工艺 '+a.version+' · '+a.quantity+' 件 · 追溯资料与实物');
export const shippingFields=(p,n,drawing='')=>input('number','交付单号（留空自动生成）','','text','maxlength="40"')+
  input('shippedOn','交付日期',p.workshop.businessDate,'date','required max="'+esc(p.workshop.businessDate)+'"')+
  `<p class="fx-hint" data-shipment="${esc(drawing||'')}" aria-live="polite">${drawing?'图版 '+esc(drawing)+' · ':''}可交 ${n} 件。</p>`;
export function shippingForm({d,p},lineId,drawing){
  const line=lookup(d.orders.flatMap(o=>o.items),lineId);
  const group=drawingBalances(line).find(g=>g.drawing===drawing);
  if(!group?.available){
    const options=drawingBalances(line).filter(g=>g.drawing&&g.available).map(g=>'图版 '+g.drawing+' 可交 '+g.available+' 件');
    throw Error((group?'所选图版暂无可交数量。':'订单行没有匹配该图版的批次。')+(options.join('，')||'请核对放行记录。'));
  }
  return fields('按图版交付 · '+drawing,'delivery.create',
    hint(line.productName+' · 仅从本行同图版按批号顺序分配，技术暂停的批次不参与。')+
    group.batches.filter(b=>b.available).map(b=>row(b.batchNo,'可交 '+b.available+' 件')).join('')+
    count('quantity','交付数量',group.available,group.available)+shippingFields(p,group.available,drawing)+note('交付凭证 / 备注'),'','确认交付',
    form=>({...data(form),lineId,drawing,number:data(form).number.trim()||null}));
}
