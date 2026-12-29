import {pageOf} from './list-pages.js';
import {bar,btn,data,esc,fields,filter,find,group,hint,input,link,lookup,match,note,primary,row,section,table,tag,text,title,tools,when} from './ui.js';
import {fact,link as answerLink,mentions} from '../assistant/answers.js';
import {taskAreaFilter,canAt} from './areas.js';
import {readWorkspace} from './api.js';

const labels={pending:'待转出',transit:'待接收',discrepancy:'数量差异',received:'已接收'};
export async function queryTransfers(person,q,signal){
  const {asOf,transfers=[]}=await readWorkspace(person,signal);
  const state=/差异|不符|少收|多收/.test(q)?'discrepancy':/待转出/.test(q)?'pending':/待接收/.test(q)?'transit':/已接收/.test(q)?'received':'';
  const named=transfers.filter(x=>mentions(q,x.batchNo)||mentions(q,x.orderNo));
  const exact=named.length>0||/[A-Z]+[-_]?[0-9]/i.test(q);
  const items=(exact?named:transfers).filter(x=>state?x.state===state:exact||/全部|历史/.test(q)||x.state!=='received');
  const rows=items.slice(0,6).map(x=>fact(x.batchNo+' · '+labels[x.state],x.sourceArea+' → '+x.targetArea,
    '应交 '+x.quantity+' 件'+(x.received==null?'':' · 实收 '+x.received+' 件')));
  return {asOf,action:'transfers',title:items.length+' 条'+(state?labels[state]+'记录':'交接记录'),subtitle:person.workshop.name+' · 授权范围内',
    rows,note:items.length>6?'仅列最近 6 条，请打开交接列表核对。':items.length?'请以现场清点和交接记录为准。':'本次查询没有匹配记录。',
    links:items.length===1?[answerLink('transfer',items[0].id,'查看交接单')]:[answerLink('module','transfers','查看车间交接')]};
}
const actions={created:'完工待转出',send:'转出',receive:'接收',difference:'实收不符',resolve:'复核后重发'};
export const transferStatus=x=>tag(labels[x.state],({pending:'warn',transit:'info',discrepancy:'danger',received:'ok'})[x.state]);
export function canExecute(ctx,t){
  const station=t&&lookup(ctx.d.stations,t.stationId);
  return !!station&&station.active!==false&&(canAt(ctx,t.stationId,'tasks.report')||
    station.type==='qc'&&canAt(ctx,t.stationId,'quality.decide'));
}
// A work queue checks availability for many rows. Index this snapshot only,
// keeping direct lookups for individual drawers and the equipment screen.
export function indexFlow(d){
  const arrivals=new Map(),busy=new Map();
  for(const x of d.transfers||[])if(x.targetTaskId&&x.state!=='received')arrivals.set(x.targetTaskId,x);
  for(const t of d.tasks||[])if(['running','blocked'].includes(t.state))busy.set(t.stationId,t);
  return {...d,arrivals,busy};
}
export const pendingTransfer=(d,id)=>d.arrivals?d.arrivals.get(id):d.transfers?.find(x=>x.targetTaskId===id&&x.state!=='received');
export function occupant(d,t){
  if(!d.busy)return (d.tasks||[]).find(other=>other.stationId===t.stationId&&other.id!==t.id&&['running','blocked'].includes(other.state));
  const other=d.busy.get(t.stationId);
  return other?.id!==t.id?other:undefined;
}
export function claimable(ctx,t){
  if(!t||!['ready','waiting'].includes(t.state)||t.technicalHold||!canExecute(ctx,t)||t.operatorId&&t.operatorId!==ctx.p.id||occupant(ctx.d,t))return false;
  const x=pendingTransfer(ctx.d,t.id);
  return x?x.mode==='simple'&&x.state==='transit':t.state==='ready';
}
export function waitingFor(d,t){
  if(t.state==='completed')return '';
  if(t.technicalHold)return '技术暂停 · '+t.technicalHold;
  const transfer=pendingTransfer(d,t.id);
  if(transfer&&transfer.state!=='transit')return transfer.state==='discrepancy'?'交接数量有差异，等待转出方复核。':'等待前道车间转出。';
  if(t.state==='waiting'&&!transfer)return '等待前道工序整批完工。';
  const active=occupant(d,t);
  if(active)return '工位由 '+active.batchNo+' 占用，等待释放。';
  return transfer?'请完成车间交接后再开工。':'';
}
export function transfersFor(d,areaId){
  const list=d.transfers||[];
  if(!areaId)return list;
  const ids=new Set((d.tasks||[]).filter(t=>t.areaId===areaId).map(t=>t.id));
  return list.filter(x=>ids.has(x.sourceTaskId)||ids.has(x.targetTaskId));
}
export const pendingCount=(d,areaId)=>transfersFor(d,areaId).filter(x=>x.state!=='received').length;
export function transferLink(d,id,actionId){
  const links=d.transfers?.filter(x=>x.batchId===id)||[];
  if(!links.length)return '';
  return `<div class="fx-batch-moves">${links.reverse().map(x=>{
    const route=x.sourceArea+' → '+x.targetArea;
    const label=x.id===actionId?`<span>${esc(route)}</span>`:link('open-transfer',route,x.id);
    return `<div class="fx-pair">${label}${transferStatus(x)}</div>`;
  }).join('')}</div>`;
}

function canHandle(ctx,x){
  if(x.state==='received')return false;
  const task=lookup(ctx.d.tasks,x.state==='transit'?x.targetTaskId:x.sourceTaskId);
  return task&&!task.technicalHold&&(canAt(ctx,task.stationId,'tasks.assign')||canExecute(ctx,task));
}
function drawer(ctx,x){
  if(!x)return;
  const {d}=ctx;
  const from=lookup(d.tasks,x.sourceTaskId),to=lookup(d.tasks,x.targetTaskId);
  const step=({pending:'send',discrepancy:'resolve',transit:'receive'})[x.state];
  const action=({send:'确认转出',receive:'核对接收',resolve:'复核并重发'})[step];
  const advice={
    pending:'发出方清点整批数量并登记转出。',
    transit:'接收方请清点实物。数量不符时按实填写，系统将暂停交接。',
    discrepancy:'双方数量不一致，下道工序已锁定。发出方核对并补齐后重发，由收方再次清点。',
    received:'交接已完成，接收记录已计入批次追溯。'
  }[x.state];
  const claim=x.mode==='simple'&&x.state==='transit'&&claimable(ctx,to);
  const hold=to?.technicalHold||from?.technicalHold;
  return {title:'交接详情',symbol:'process',ref:x.batchNo,
    body:section('layers',x.product,x.orderNo,
        `<div class="fx-pair">${transferStatus(x)}<small>${x.mode==='simple'?'简易交接':'严格交接'}</small></div>`+
        row('转出车间',x.sourceArea)+(from?bar(link('open-task',from.stationCode+' · '+from.name,from.id)):'')+
        row('接收车间',x.targetArea)+(to?(x.state==='received'?row('接收工序',to.stationCode+' · '+to.name):bar(link('open-task',to.stationCode+' · '+to.name,to.id))):'')+
        row('应交数量',x.quantity+' 件')+row('实收数量',x.received==null?'尚未确认':x.received+' 件')+
        (x.state==='discrepancy'?row('差异',Math.abs(x.quantity-x.received)+' 件 · '+(x.received<x.quantity?'少收':'多收')):'')+
        hint(hold&&x.state!=='received'?'技术暂停，暂不能交接。'+hold:advice))+
      section('history','交接记录',x.events.length+' 条',x.events.slice().reverse().map(e=>
        group(actions[e.action]+' · '+e.quantity+' 件',e.actor+' · '+when(e.at),tag('#'+e.revision),e.note?hint(e.note):'')).join('')),
    actions:bar(claim&&btn('task.act','接收并领取',to.id,'check','ui-secondary','claim'),
      canHandle(ctx,x)&&primary('handoff.act',action,x.id,'forward',step),
      x.state==='received'&&to&&primary('open-task','查看接收工序',to.id,'tasks'))};
}

export function transfers(ctx){
  const {d,s}=ctx, list=transfersFor(d,s.areaFilter),open=list.filter(x=>x.state!=='received');
  const visible=list.filter(x=>match(s.q,x.batchNo,x.orderNo,x.product,x.sourceArea,x.targetArea)&&
    (!s.filter?x.state!=='received':s.filter==='all'||(s.filter==='mine'?canHandle(ctx,x):s.filter===x.state)));
  const pending=open.filter(x=>canHandle(ctx,x)).length;
  const page=pageOf(ctx,visible);
  const body=page.wrap(title('process','车间交接',`待交接 ${open.length} 批 · 当前可处理 ${pending} 批 · 数量差异 ${open.filter(x=>x.state==='discrepancy').length} 批`)+
    tools(find(s.q,'搜索批次、订单、产品或车间'),taskAreaFilter(ctx),filter('交接状态',[['','待交接'],['mine','我可处理'],['all','全部交接'],...Object.entries(labels)],s.filter)),
    table(['批次 / 订单','产品','转出 → 接收','应交 / 实收','状态','最近操作'],page.items.map(x=>{
      const e=x.events.at(-1);
      return [x.id,text(x.batchNo,x.orderNo),esc(x.product),text(x.sourceArea+' → '+x.targetArea,x.mode==='simple'?'简易交接':'严格交接'),
        x.quantity+' / '+(x.received??'—')+' 件',transferStatus(x),text(e.actor,when(e.at))];
    }),s.id,'没有符合条件的交接单','跨车间工序整批完工后自动生成交接单。'));
  return {body,drawer:drawer(ctx,lookup(d.transfers,s.id))};
}

export function transferForm({d},kind,id,extra){
  const claim=kind==='task.act'&&extra==='claim';
  if(!claim&&kind!=='handoff.act')return;
  const x=claim?pendingTransfer(d,id):lookup(d.transfers,id);
  if(!x)return;
  const label=claim?'接收并领取':({send:'确认转出',receive:'核对接收',resolve:'复核并重发'})[extra];
  const incoming=claim||extra==='receive';
  const count=input('quantity',incoming?'实收数量（件）':'转出数量（件）',incoming?'':x.quantity,'number',
    `required min="${incoming?0:1}" max="10000000" step="1" placeholder="${incoming?'清点后输入实收数量':'整批转出'}"`,true);
  return fields(label,kind,`<div class="fx-wide fx-transfer-summary">${text(x.batchNo+' · '+x.product,x.sourceArea+' → '+x.targetArea)}
    ${row('应交数量',x.quantity+' 件')}${extra==='resolve'?row('上次实收',x.received+' 件'):''}</div>`+
    count+note(extra==='resolve'?'复核说明（必填）':incoming?'备注（数量不符时必填）':'转出备注',extra==='resolve')+
    hint(incoming?'数量不符时将登记差异并暂停交接，不能开工。':'整批交接，请核对数量。'),'',
    label,form=>{
      const {quantity,note}=data(form);
      if(incoming&&quantity!==x.quantity&&!note.trim())throw Error('实收与应交数量不符，请填写差异说明。');
      if(!incoming&&quantity!==x.quantity)throw Error('请按应交数量整批转出。');
      if(claim&&quantity===x.quantity)return {action:'claim',id,received:quantity,note};
      return {kind:'handoff.act',action:claim?'receive':extra,id:x.id,quantity,note};
    });
}
