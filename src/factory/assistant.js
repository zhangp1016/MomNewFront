import {fact,link,mentions,numberIn,status,text,timestamp} from '../assistant/answers.js';
import {readWorkspace} from './api.js';
import {hasIdentifier,plannedQuery} from './model-answers.js';
import {catalogRows} from './model-catalog.js';
import {preparation} from './preparation.js';
import {drawingBalances} from './shipping.js';
import {balance,versionImpact} from './order-book.js';

const denied=()=>status('当前账号没有此项权限','请使用已授权的业务入口。');
const isDraft=q=>/订单草稿|(?:预填|创建|新增|登记)(?:一[个张份笔])?订单/.test(q);
const eligible=p=>p.grants.includes('orders.plan')&&p.stationIds===null;
const kindOf=q=>isDraft(q)?'draft':/模型|STEP文件/i.test(q)?'models':/换版影响|受.{0,8}换版|换版.{0,8}批次|旧版批次/.test(q)?'impact':/缺料|缺什么|准备情况|齐套|备料|缺口|缺哪些/.test(q)?'readiness':
  /待判定|待复检|待检验|待放行/.test(q)?'inspection':/图版|[A-Za-z0-9.]+\s*(?:版图|图|版)/.test(q)&&/发|可交|交付|放行/.test(q)?'delivery':'';
export function promptsFor(c,{p,s,d,sceneArea}){
  const can=k=>p.grants.includes(k);
  const prompts=[];
  if(can('models.read')&&s.view==='resources')prompts.push('有哪些推荐工程模型？','查看刀具模型');
  if(can('orders.detail')&&can('engineering.read')&&s.view==='products'&&d.products?.some(x=>x.id===s.id))prompts.push('当前产品哪些批次受到换版影响？');
  if(can('tasks.read')&&can('resources.read'))prompts.push('哪些工序有备料缺口？');
  if(can('quality.decide'))prompts.push('哪些批次待判定或待放行？');
  if(can('orders.detail')&&c.orderId)prompts.push('当前订单按图版可交多少件？');
  if(eligible(p)&&(d.productCatalog?.active??d.products?.length))prompts.push('预填订单草稿');
  return {...c,prompts:[...prompts,...c.prompts],key:JSON.stringify([c.key,s.id,s.full,s.resourceTab,s.taskId,s.view==='workshop'?sceneArea:null]),
    model:d.assistant?.optIn?d.assistant.mode:null,
    scope:eligible(p)?'查询与预填':'只读',
    hint:'按账号权限查询，不受首页车间选择影响。'+(eligible(p)?'预填内容需人工核对和保存。':'')+(d.assistant?.optIn?'勾选后仅发送预定义意图词。业务记录与原问句留在系统内。':'本地规则查询，未连接外部模型。')};
}

export function parseDraft(d,q){
  const take=re=>q.match(re)?.[1]?.trim()||'';
  const field=label=>take(new RegExp('(?:'+label+')\\s*[:：]?\\s*([^，,。；;\\n]+?)(?=[，,。；;\\n]|\\s*(?:客户|产品|交期|数量|订单号|\\d+\\s*件)|$)'));
  const customer=field('客户(?:名称)?');
  const code=field('产品(?:编码|编号)?');
  const products=d.products.filter(x=>x.active&&code&&(x.name===code||x.code.toUpperCase()===code.toUpperCase())&&(!customer||!x.customer||x.customer===customer));
  const product=products.length===1?products[0]:null;
  const day=take(/交期\s*[:：]?\s*(\d{4}-\d{2}-\d{2})(?!\d)/);
  const valid=day&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
  const quantity=take(/(?:数量\s*[:：]?\s*)([1-9]\d{0,7})(?=\s*件|(?:[，,。\s]|$))/);
  const pieces=[...q.matchAll(/(?:^|[，,。\s])([1-9]\d{0,7})\s*件/g)];
  const n=pieces.length>1||pieces.length&&quantity&&pieces[0][1]!==quantity?null:Number(quantity||pieces[0]?.[1]);
  return {customer,due:valid?day:'',number:field('订单号'),items:[{productId:product?.id||'',quantity:n&&n<=10000000?n:null}]};
}
function draft(d,p,q){
  if(!eligible(p))return denied();
  if(!d.products.some(r=>r.active))return status('请先登记产品','产品库中还没有启用的产品。');
  if((q.match(/产品/g)||[]).length>1||(q.match(/数量/g)||[]).length>1)return status('请逐行核对多产品订单','预填支持一个产品。可在新增订单中手工填写多行。');
  const values=parseDraft(d,q);
  const item=values.items[0],product=d.products.find(x=>x.id===item.productId);
  return {title:'订单预填 · 尚未保存',rows:[fact('客户',values.customer||'待填写'),fact('产品',product?product.code+' · '+product.name:'请在表单选择'),
    fact('数量',item.quantity?item.quantity+' 件':'待填写'),fact('交期',values.due||'待填写')],
    note:'可输入「预填订单，客户甲厂，产品 P01，数量 20，交期 2027-08-30」。订单号和全部明细需由本人核对。',
    links:[{...link('prefill','','打开订单表单'),values,revision:d.revision}]};
}
function models(d,p,q){
  if(!p.grants.includes('models.read'))return denied();
  const type=/刀具|刀柄/.test(q)?'toolAssembly':/机床|设备/.test(q)?'machine':/夹具/.test(q)?'fixture':/量具/.test(q)?'gauge':/毛坯|材料/.test(q)?'material':'';
  const rows=catalogRows(d).filter(m=>m.active&&(!type||m.r.type===type)&&(!q.includes('推荐')||m.preferred));
  const selected=rows.filter(m=>[m.r.code,m.r.name,m.fileName,...m.r.assets.map(a=>a.code)].some(key=>mentions(q,key)));
  const exact=/[a-z0-9][\w]+-[\w.-]+/i.test(q);
  const show=selected.length||exact?selected:rows;
  return {title:'可用工程模型 · '+show.length+' 份',rows:show.slice(0,8).map(m=>fact(m.r.code+' · '+m.r.name,
    text([m.version,m.format,m.preferred?'推荐':'']),text([m.target,m.unit,m.fileName]))),
    links:[...show.slice(0,3).map(m=>link('model',m.id,'查看 '+m.r.code+' · '+m.version)),link('model','','工程文件检索与取件')],
    note:'仅查询已登记的模型版本。下载权限和停用状态在取件时复核。'};
}
function readiness(d,p,q){
  if(!['tasks.read','resources.read'].every(k=>p.grants.includes(k)))return denied();
  const tasks=d.tasks.filter(t=>t.state!=='completed'&&t.requirements.length);
  const explicit=tasks.filter(t=>[t.batchNo,t.orderNo,t.stationCode].some(code=>mentions(q,code)));
  const rows=(explicit.length||/[\w]+-[\w]+/.test(q)?explicit:tasks).flatMap(t=>preparation(d,t).filter(r=>r.short||r.expired).map(r=>({t,r})));
  const jobs=[...new Map(rows.map(({t})=>[t.id,t])).values()];
  return {title:'备料待核对 · '+jobs.length+' 道工序',rows:rows.slice(0,10).map(({t,r})=>fact(t.batchNo+' · '+t.name,
    r.code+' · '+r.label,r.short?'缺 '+r.short+' '+(r.unit||''):'请更换量具')),
    note:'按可见工序逐项核对当前库存。未登记需求与多工序抢占同一库存的情况须另行确认。',
    links:jobs.slice(0,4).map(t=>link('task',t.id,t.stationCode+' · '+t.batchNo))};
}
function inspection(d,p){
  if(!p.grants.includes('quality.decide'))return denied();
  const lots=[...(d.orders||[]).flatMap(o=>o.items?.flatMap(l=>l.batches)||[]),...(d.inspections||[]).map(x=>x.batch)];
  const rows=lots.filter(b=>b.hold||b.good>b.frozen+b.released);
  return {title:'待判定或待放行 · '+rows.length+' 批',rows:rows.slice(0,8).map(b=>fact(b.batchNo,'待判定 '+b.hold+' 件',
    text(['待放行 '+(b.good-b.released-b.frozen)+' 件',b.technicalHold?'技术暂停':'']))),
    links:rows.slice(0,4).map(b=>link('quality',b.id,'复核 '+b.batchNo)),note:'放行需在质量页面核实。'};
}
function impact(d,p,q,{productId}){
  if(!['orders.detail','engineering.read'].every(k=>p.grants.includes(k)))return denied();
  const found=d.products.filter(x=>mentions(q,x.code));
  const product=found.length===1?found[0]:(!found.length&&!/[a-z0-9]/i.test(q)?d.products.find(x=>x.id===productId):null);
  if(!product)return status('请指定一个可见产品','先在产品档案中定位产品，或在问题中提供准确的产品编号。');
  const {unassigned,lots}=versionImpact(d,product);
  const rows=lots.map(({b,mismatch,canChange,started})=>fact(b.batchNo+' · '+(b.drawing||'图版不可见'),
    text([b.technicalHold?'技术暂停':'',mismatch?'与适用图版不同':'',started?'已投入，保留旧记录':canChange?'可申请换版':'沿用锁定版']),
    '未交付 '+(b.quantity-b.shipped)+' 件'));
  const rest=unassigned.reduce((n,{line})=>n+balance(line),0);
  return {title:product.code+' · '+lots.length+' 个未交完批次',rows:rows.slice(0,8),
    note:'未下达 '+rest+' 件，待选择有效工艺。'+(product.currentDrawing?'新批适用图版 '+product.currentDrawing+'。':'尚未指定新批适用图版。')+'已有批次不会自动换版。',
    links:[link('impact',product.id,'核对换版影响')]};
}
export function delivery(d,p,q,{orderId}){
  if(!p.grants.includes('orders.detail'))return denied();
  const matches=d.orders.filter(o=>mentions(q,o.orderNo));
  const explicit=hasIdentifier(q);
  const order=matches.length===1?matches[0]:(!matches.length&&!explicit?d.orders.find(o=>o.id===orderId):null);
  if(!order?.items)return status('请先定位一张订单','可在订单详情中询问各图版的可交数量。');
  const drawing=q.match(/(?:图版\s*([A-Z0-9._-]+)|([A-Z0-9._-]+)\s*(?:版图|图|版))/i);
  const key=drawing?.[1]||drawing?.[2];
  if(order.items.some(l=>l.batches.some(b=>!b.drawing)))return status('图版信息不完整','请到订单详情核对分图版交付。');
  const count=numberIn(q);
  const rows=order.items.flatMap(l=>drawingBalances(l).filter(g=>!key||g.drawing.toUpperCase()===key.toUpperCase()).map(g=>{
    const diff=count?count-g.available:null;
    return fact(l.productName+' · '+g.drawing+' 图','可交 '+g.available+' 件',text(['已交 '+g.shipped+' 件',count?(diff>0?'缺 '+diff+' 件':'数量满足'):'']));
  }));
  return {anchor:order.id,title:order.orderNo+' · 分图版可交数量',rows:rows.slice(0,10),
    note:rows.length?'各明细独立核对，未跨图版借用。':'未找到该图版的在册批次。',links:[link('shipping',order.id,'核对交付记录')]};
}
const queries={draft,models,readiness,inspection,delivery,impact};
export async function factoryQuery(person,q,signal,{d,orderId,productId,model,feedback}){
  const kind=kindOf(q);
  if(model&&(!kind||kind==='delivery')&&!/异常订单|按交期|待转出|待接收|能接/.test(q)){
    const answer=await plannedQuery(person,q,signal,{d,orderId,model,delivery,feedback,kind});
    if(answer)return answer;
  }
  if(!kind)return null;
  const latest=await readWorkspace(person,signal);
  if(latest.factory.areaId!==d.factory.areaId)return {reset:true};
  if(latest.revision!==d.revision)return status('记录已有更新','请关闭助手并刷新工作区后再核对。');
  const result=queries[kind](latest,person,q,{orderId,productId});
  return {...result,sources:[person.workshop.name+' · '+timestamp(latest.asOf,person.workshop.timeZone)+' · #'+latest.revision]};
}
