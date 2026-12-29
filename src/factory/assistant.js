import {vacantStation} from './floor-plan.js';
import {metric,fact,link,mentions,numberIn,status,text,timestamp} from '../assistant/answers.js';
import {matchesMetric} from '../services/order-query.js';
import {orderRow} from '../services/contracts.js';
import {readWorkspace} from './api.js';
import {hasIdentifier,plannedQuery} from './model-answers.js';
import {catalogRows} from './model-catalog.js';
import {localAsset,preparation} from './preparation.js';
import {drawingBalances} from './shipping.js';
import {balance,versionImpact,effectiveVersions} from './order-book.js';
import {firstLabel,firstPending} from './first-article.js';
import {claimable} from './transfers.js';
import {canInArea} from './areas.js';
import {workStatus,stationWork} from './station-data.js';
import {balanceLine,sampleBoundary,stationQuestion} from './fulfillment-focus.js';
import {signalLabel} from './measurements.js';
import {actionsFor,pageAnchor,isDraft} from './assistant-actions.js';

const denied=()=>status('当前账号没有此项权限','请使用已授权的业务入口。');
const deliveryRisk=/快到期|即将到期|快逾期|交期风险|交付风险|临近交期|交期临近/;
const sameCustomer=/(?:同一(?:个|家)?|相同|原来(?:的)?|之前的|原|这家)客户/;
const eligible=p=>p.grants.includes('orders.plan')&&p.stationIds===null;
export const kindOf=q=>isDraft(q)?'draft':stationQuestion(q)?'stations':/模型|STEP文件/i.test(q)?'models':/换版影响|受.{0,8}换版|换版.{0,8}批次|旧版批次/.test(q)?'impact':
  /缺料|缺什么|准备情况|齐套|备料|缺口|缺哪些/.test(q)?'readiness':
  /待判定|待复检|待检|待放行|首件待验|首件复验|差在(哪|那)|哪些批次没放行/.test(q)?'inspection':
  (deliveryRisk.test(q)||/异常订单|订单异常|按交期|还没交齐|欠交订单|全部可见订单|所有订单/.test(q))?'orders':
  /待转出|待接收|交接/.test(q)?'':
  /我的待办|我(的|能|可以).*任务|现场任务|任务列表|可领取|待开工|(?:本车间|车间|这台|工位).*任务/.test(q)?'tasks':
  /能接|工位|设备|机床|采集|断线|联网/.test(q)?'stations':
  /交付|发(?:货|走|出|\s*\d+)|可以发|出库|可交|能再?(?:交|发)|再(?:交|发)|够不够|出货|还能送|交付数量|发货|还差|可发|分图版|图版.{0,12}交|[a-z0-9]\s*图.{0,10}交付/i.test(q)?'delivery':'';

export function promptsFor(c,ctx){
  const {p,s,d,sceneArea}=ctx;
  const anchor=pageAnchor({...ctx,orderId:c.orderId});
  return {...c,anchor,view:s.view,areaId:sceneArea,person:p,workspace:d,actions:actionsFor(ctx),
    caption:anchor.objectCode||p.workshop.name,model:d.assistant?.optIn?d.assistant.mode:null,
    key:JSON.stringify([p.scopeRevision,s.view,s.id,s.full,s.taskId,s.view==='workshop'?sceneArea:null]),
    scope:eligible(p)?'查询与预填':'只读'};
}

export function parseDraft(d,q){
  const take=re=>q.match(re)?.[1]?.trim()||'';
  const field=label=>take(new RegExp('(?:'+label+')\\s*[:：]?\\s*([^，,。；;\\n]+?)(?=[，,。；;\\n]|\\s*(?:客户|产品|交期|数量|订单号|\\d+\\s*件)|$)'));
  const customer=sameCustomer.test(q)?'':field('客户(?:名称)?');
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
export function draft(d,p,q,{orderId,productId}){
  if(!eligible(p))return denied();
  if(!d.products.some(r=>r.active))return status('请先登记产品','产品库中还没有启用的产品。');
  if((q.match(/产品/g)||[]).length>1||(q.match(/数量/g)||[]).length>1)return status('请逐行核对多产品订单','预填支持一个产品。可在新增订单中手工填写多行。');
  const values=parseDraft(d,q);
  const order=orderId&&d.orders?.find(o=>o.id===orderId);
  if(sameCustomer.test(q)&&order?.customer?.name)values.customer=order.customer.name;
  const item=values.items[0];
  const named=d.products.filter(r=>r.active&&(mentions(q,r.code)||mentions(q,r.name))&&(!values.customer||!r.customer||values.customer===r.customer));
  if(!item.productId&&named.length===1)item.productId=named[0].id;
  const explicit=named.length>0||/产品\s*(?:编码|编号)?\s*[:：]?\s*[^，,\n。；;\s]+/.test(q.replace(/当前产品|同款产品|这个产品/g,''));
  const same=/再开|返单|同款|原单|这单/.test(q)||!explicit&&!values.customer;
  const ids=new Set(order?.items?.map(l=>l.productId).filter(Boolean));
  if(!item.productId&&!explicit&&same){
    if(ids.size>1)return status('这张订单包含多个产品','请指定一个产品编号后再预填，或进入新增订单逐行填写。',[link('new-order','','打开新增订单')]);
    const target=productId||[...ids][0];
    const match=d.products.find(r=>r.id===target&&r.active);
    if(target&&!match)return status('原产品不可用','请在产品库确认产品是否已停用。');
    if(match&&(!values.customer||!match.customer||match.customer===values.customer)){
      item.productId=match.id;
      values.customer=values.customer||order?.customer?.name||match.customer||'';
    }
  }
  const product=d.products.find(x=>x.id===item.productId);
  if(product&&!values.customer)values.customer=product.customer||'';
  if(explicit&&!product){
    const candidates=named;
    return {...status(candidates.length>1?'请指定唯一产品编号':'请核对产品编号和客户','需要匹配一个启用的产品。可输入「预填订单，产品 P01，数量 20，交期 2027-08-30」。',
      [link('new-order','','自行填写订单')]),rows:candidates.slice(0,6).map(r=>fact(r.code,r.name,r.customer))};
  }
  return {title:'订单预填 · 尚未保存',rows:[fact('客户',values.customer||'待填写'),fact('产品',product?product.code+' · '+product.name:'请在表单选择'),
    fact('数量',item.quantity?item.quantity+' 件':'待填写'),fact('交期',values.due||'待填写')],
    note:product?'只带入已确认的字段。订单编号、交期和数量需在原表单核对保存。':'可先在产品库或订单详情选中对象，也可以直接在订单表单选择产品。',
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
    links:[...show.slice(0,3).map(m=>link('model',m.id,'查看 '+m.r.code+' · '+m.version)),link('model','','工程模型')],
    note:'仅查询已登记的模型版本。下载权限和停用状态在取件时复核。'};
}
const localArea=q=>/这个车间|本车间|当前车间/.test(q);
const localStation=q=>/这台|当前工位|本机/.test(q);

function readiness(d,p,q,{orderId,stationId,areaId}){
  if(!['tasks.read','resources.read'].every(k=>p.grants.includes(k)))return denied();
  const tasks=(d.tasks||[]).filter(t=>(!localArea(q)||t.areaId===areaId)&&!['completed','pendingInspection'].includes(t.state)&&t.requirements?.length);
  const explicit=tasks.filter(t=>[t.batchNo,t.orderNo,t.stationCode].some(code=>mentions(q,code)));
  const selected=(explicit.length||hasIdentifier(q)?explicit:tasks).filter(t=>
    (!orderId||!/这单|当前订单/.test(q)||t.orderId===orderId)&&(!stationId||!localStation(q)||t.stationId===stationId));
  const rows=selected.flatMap(t=>preparation(d,t,t.quantity).filter(r=>r.short||r.expired).map(r=>({t,r})));
  const jobs=[...new Map(rows.map(({t})=>[t.id,t])).values()];
  const resources=[...new Map(rows.filter(({r})=>r.resourceId).map(({r})=>[r.resourceId,r])).values()];
  return {title:'备料待核对 · '+jobs.length+' 道工序',rows:rows.slice(0,10).map(({t,r})=>{
    const spec=d.resources.find(x=>x.id===r.resourceId);
    const bins=spec?.assets?.filter(a=>a.active&&localAsset(a,t)).map(a=>a.location).filter(Boolean)||[];
    return fact(text([t.batchNo,t.stationCode,t.name]),text([r.code,r.label,r.resourceId&&r.short?'缺 '+r.short+' '+r.unit:'']),
      text(['需 '+r.required+(r.unit||''),r.resourceId?'已备 '+r.issued+' · 可用 '+r.available:'',...new Set(bins.slice(0,2))]));
  }),
  note:'逐工序按整批需求核对，未登记需求与多工序占用同一库存的情况须另行确认。',
  links:[...jobs.slice(0,3).map(t=>link('task',t.id,t.stationCode+' · '+t.batchNo)),...resources.slice(0,2).map(r=>link('resource',r.resourceId,'查看 '+r.code))]};
}

function findOrder(d,q,orderId){
  const matches=(d.orders||[]).filter(o=>mentions(q,o.orderNo));
  if(matches.length===1)return matches[0];
  if(matches.length||hasIdentifier(q))return null;
  return d.orders?.find(o=>o.id===orderId);
}

export function inspection(d,p,q,{orderId,drawing}={}){
  const quality=p.grants.includes('quality.decide'),detail=p.grants.includes('orders.detail');
  if(!quality&&!detail)return denied();
  const all=/全部|所有/.test(q);
  const selected=all?null:findOrder(d,q,orderId);
  const firstChecks=new Map((d.tasks||[]).filter(firstPending).map(t=>[t.batchId,t]));
  const lots=[...(selected?[selected]:d.orders||[]).flatMap(o=>o.items?.flatMap(l=>l.batches.map(b=>({o,l,b})))||[]),
    ...(selected?[]:(d.inspections||[]).map(x=>({o:x,l:x,b:x.batch})))];
  // A first-piece inspector may have task access without final inspection or full order access.
  if(quality&&!selected)for(const t of firstChecks.values()){
    if(!lots.some(({b})=>b.id===t.batchId)&&canInArea({d,can:right=>p.grants.includes(right)},t.areaId,'quality.decide'))
      lots.push({o:{orderNo:t.orderNo},l:{productName:t.product},b:{id:t.batchId,batchNo:t.batchNo,drawing:t.drawing}});
  }
  const named=lots.filter(({o,b})=>mentions(q,b.batchNo)||mentions(q,o.orderNo));
  if(!named.length&&!all&&(!selected&&orderId||hasIdentifier(q)))return status('请核对订单或批次编号','请重新选择有权限的记录后查询。');
  const key=drawingKey(q.replace(selected?.orderNo||'',''))||(!all&&selected?.id===orderId?drawing:'');
  const rows=(named.length?named:lots).filter(({b})=>(!key||b.drawing?.toUpperCase()===key.toUpperCase())&&
    (firstChecks.has(b.id)||b.hold||b.frozen||b.technicalHold||b.good>b.frozen+b.released));
  const targets=[];
  const facts=rows.slice(0,10).map(({o,l,b})=>{
    const work=d.tasks?.filter(t=>t.batchId===b.id);
    const task=firstChecks.get(b.id)||work?.find(t=>t.state==='pendingInspection')||work?.find(t=>t.id===b.tasks?.at(-1)?.id);
    const can=right=>p.grants.includes(right);
    if(task&&canInArea({d,can},task.areaId,'tasks.read'))targets.push(link('task',task.id,'定位检验任务 · '+b.batchNo));
    if(quality&&!firstChecks.has(b.id)&&(!d.factory?.areaAccess?.length||canInArea({d,can},task?.areaId,'quality.decide')))targets.push(link('quality',b.id,'复核 '+b.batchNo));
    if(!task&&detail&&o.id)targets.push(link('order',o.id,'查看 '+o.orderNo));
    const release=b.good-b.released-b.frozen;
    const reasons=[firstChecks.has(b.id)?firstLabel(firstChecks.get(b.id)):'',b.hold?'待判定 '+b.hold+' 件':'',release>0?'待放行 '+release+' 件':'',
      b.frozen?'冻结 '+b.frozen+' 件':'',b.technicalHold?'技术暂停':''];
    return fact(b.batchNo+' · '+(b.drawing||'未标图版'),text(reasons),text([o.orderNo,l.productName,task?.stationCode,task?.name]));
  });
  return {anchor:selected?.id,drawing:key||'',title:'待检与放行 · '+rows.length+' 批',subtitle:selected?text([selected.orderNo,key&&key+' 图']):named.length?'匹配的授权批次':'全部授权批次',target:all?{}:undefined,
    rows:facts,links:[...new Map(targets.map(a=>[a.kind+a.id,a])).values()].slice(0,4),
    note:rows.length?(rows.some(({b})=>firstChecks.has(b.id))?'首件检验通过后才能继续加工。':'待判定、待放行和冻结件不能提前计入可交量。')+(rows.length>10?'仅列前 10 批。':''):'当前可见范围没有符合条件的待检、待放行或冻结批次。'};
}

function impact(d,p,q,{productId}){
  if(!['orders.detail','engineering.read'].every(k=>p.grants.includes(k)))return denied();
  const found=d.products.filter(x=>mentions(q,x.code));
  const product=found.length===1?found[0]:(!found.length&&!/[a-z0-9]/i.test(q)?d.products.find(x=>x.id===productId):null);
  if(!product)return status('请指定一个可见产品','先在产品档案中定位产品，或在问题中提供准确的产品编号。');
  const {unassigned,lots}=versionImpact(d,product);
  const published=effectiveVersions(d,product.id).map(v=>text([v.drawing&&v.drawing+' 图','工艺 '+v.version]));
  const rows=lots.map(({b,mismatch,canChange,started})=>fact(b.batchNo+' · '+(b.drawing||'图版不可见'),
    text([b.technicalHold?'技术暂停':'',mismatch?'与适用图版不同':'',started?'已投入，保留旧记录':canChange?'可申请换版':'沿用锁定版']),
    text([b.packageCode&&'工艺 '+b.packageCode,'未交付 '+((b.eligible??b.quantity)-b.shipped)+' 件'])));
  const rest=unassigned.reduce((n,{line})=>n+balance(line),0);
  return {target:{productId:product.id,objectCode:product.code,drawing:product.currentDrawing||''},title:product.code+' · '+lots.length+' 个未交完批次',rows:rows.slice(0,8),
    subtitle:published.length?'新批可用 '+published.slice(0,3).join('、'):'暂无可用于新批的已发布工艺',
    note:'未下达 '+rest+' 件。'+(product.currentDrawing?'新批适用图版 '+product.currentDrawing+'。':'尚未指定新批适用图版。')+'已有批次不会自动换版。',
    links:[link('impact',product.id,'核对换版影响')]};
}
export function drawingKey(q){
  const match=q.match(/(?:图版\s*([A-Z0-9._-]+)|([A-Z0-9._-]+)\s*(?:版图|图|版))/i);
  return match?.[1]||match?.[2]||'';
}

export function delivery(d,p,q,{orderId,drawing}){
  if(!p.grants.includes('orders.detail'))return denied();
  const order=findOrder(d,q,orderId);
  if(!order?.items){
    const choices=hasIdentifier(q)?[]:(d.orders||[]).filter(o=>o.items&&o.state!=='delivered').slice(0,4);
    return status('请先定位一张订单','请在订单详情中询问，或输入完整订单号和图版。',choices.map(o=>link('order',o.id,text([o.orderNo,o.productName]))));
  }
  const key=drawingKey(q.replace(order.orderNo,''))||(!/各图|全部|所有|按图版/.test(q)&&order.id===orderId?drawing:'');
  if(order.items.some(l=>l.batches.some(b=>!b.drawing||!Number.isInteger(b.available))))return status('图版信息不完整','请到订单详情核对分图版交付。');
  const count=numberIn(q);
  const groups=order.items.flatMap((l,i)=>drawingBalances(l).filter(g=>!key||g.drawing.toUpperCase()===key.toUpperCase())
    .map(g=>({...g,label:text([order.items.length>1?'明细 '+(i+1):'',l.productName,g.drawing+' 图'])})));
  const rows=groups.map(g=>{
    const diff=count?count-g.available:null;
    return fact(g.label,'可交 '+g.available+' 件',text(['放行 '+g.released+' 件','已交 '+g.shipped+' 件',count?(diff>0?'缺 '+diff+' 件':'数量满足'):'',
      g.batches.map(b=>b.batchNo).filter(Boolean).slice(0,4).join('、')]));
  });
  const g=groups.length===1?groups[0]:null;
  const missing=g&&count?Math.max(0,count-g.available):0;
  const title=g?'可交 '+g.available+' 件'+(count?(missing?'，还差 '+missing+' 件':'，满足本次 '+count+' 件'):''):
    groups.length?'分图版可交数量':'暂无匹配的已下达批次';
  if(g&&g.batches.length>1){
    rows.splice(0,1,...g.batches.map(b=>fact(b.batchNo||g.label,'可交 '+b.available+' 件',
      text([g.label,'放行 '+b.released+' 件','已交 '+b.shipped+' 件',b.technicalHold?'技术暂停':'',b.hold?'待检 '+b.hold+' 件':'']))));
  }
  const metrics=g?[metric('已放行',g.released+' 件'),metric('已交',g.shipped+' 件'),metric('可交',g.available+' 件','good'),
    ...(count?[metric('还差',missing+' 件',missing?'warn':'good')]:[])]:[];
  return {anchor:order.id,drawing:g?.drawing||key||'',subtitle:text([order.orderNo,g?.label||key&&key+' 图']),title,metrics,
    rows:rows.slice(0,10),tone:missing?'notice':'normal',
    note:rows.length?'取自分图版交付记录，按批次扣除已交与受限数量。不同明细和图版独立核对。'+(rows.length>10?'仅列前 10 条。':''):'请核对图版和下达记录，暂不能判断可交量。',
    links:[link('shipping',order.id,'核对交付记录')]};
}

export function orders(d,p,q){
  if(!p.grants.includes('orders.read'))return denied();
  const metric=deliveryRisk.test(q)?'due':/还没交齐|欠交订单/.test(q)?'open':/全部|所有/.test(q)?'all':'exception';
  const rows=(d.orders||[]).map(o=>orderRow(o,p)).filter(r=>matchesMetric(r,metric))
    .sort((a,b)=>(a.order.due||'9999').localeCompare(b.order.due||'9999'));
  const label=({due:'交期关注',exception:'异常订单',open:'未交齐订单',all:'全部可见订单'})[metric];
  return {title:label+' · '+rows.length+' 张',subtitle:'全部授权范围 · 交期优先',
    rows:rows.slice(0,8).map(({order:o,risks})=>fact(o.number,'欠交 '+(o.quantity-o.shipped)+' 件',
      text([o.due?'交期 '+o.due:'交期待定',o.state,...risks.map(r=>r.label)]))),
    links:[...(p.grants.includes('orders.detail')?rows.slice(0,3).map(r=>link('order',r.id,r.order.number)):[]),
      {...link('exceptions','orders','查看订单列表'),metric}],
    note:rows.length>8?'仅显示交期最早的 8 张，点开列表核对全部记录。':'交期与异常状态沿用订单列表口径。'};
}

export function tasks(d,p,q,{stationId,areaId}){
  if(!p.grants.includes('tasks.read'))return denied();
  const ctx={d,p,can:right=>p.grants.includes(right)},mine=/我的|我能|我可以/.test(q);
  const visible=(d.tasks||[]).filter(t=>t.state!=='completed'&&(!localArea(q)||t.areaId===areaId));
  const matches=visible.filter(t=>[t.batchNo,t.orderNo,t.stationCode].some(code=>mentions(q,code)));
  const rows=(matches.length||hasIdentifier(q)?matches:visible).filter(t=>(!stationId||!localStation(q)||t.stationId===stationId)
    &&(!mine||t.operatorId===p.id||claimable(ctx,t)||(firstPending(t)||t.state==='pendingInspection')&&canInArea(ctx,t.areaId,'quality.decide'))
    &&(!/可领取/.test(q)||claimable(ctx,t))&&(!/待开工/.test(q)||t.state==='ready'));
  return {title:(mine?'我的待办':'现场任务')+' · '+rows.length+' 项',rows:rows.slice(0,8).map(t=>fact(
    text([t.batchNo,t.name]),text([t.stationCode,workStatus(t)]),text([t.orderNo,t.done+' / '+t.quantity+' 件',claimable(ctx,t)?'可领取':t.operator]))),
    links:[...rows.slice(0,3).map(t=>link('task',t.id,text([t.batchNo,t.name]))),link('module','operator','现场任务')],
    note:text([mine?'含指派给我的未完成工序、可领取工序和有权处理的待检任务。':'',rows.length>8?'仅展示前 8 项。':''])};
}

const stationLink=(d,st)=>st.type==='manual'||vacantStation(d,st)?link('station',st.id,'工位详情 · '+st.code):
  link('monitor',st.id,(st.type==='qc'?'检验工位全景':'设备全景')+' · '+st.code);

export function stationImpact(d,p,one,q){
  if(!p.grants.includes('tasks.read'))return denied();
  if(!one)return status('请指定一个工位','从设备全景提问，或输入完整工位编号。');
  const readable=p.grants.includes('orders.detail')&&p.grants.includes('orders.read');
  const orders=new Map((readable?d.orders||[]:[]).map(o=>[o.id,o]));
  const date=p.workshop.businessDate;
  const work=stationWork(d,one.id);
  const vacant=vacantStation(d,one);
  const channel=vacant?null:d.channels?.find(c=>c.stationId===one.id);
  const rows=[],links=[];
  let unverified=0,held=0,restricted=0,waiting=0;
  const filter=/今[日天].*(到期|交付)/.test(q);
  const seen=new Set();
  for(const t of work){
    const o=orders.get(t.orderId);
    if(!o?.items)restricted++;
    if(filter&&(!o?.items||o.due!==date))continue;
    seen.add(t.orderId);
    const b=o?.items?.flatMap(l=>l.batches||[]).find(b=>b.id===t.batchId)||d.inspections?.find(i=>i.batch.id===t.batchId)?.batch;
    const qc=t.state==='pendingInspection'&&!t.technicalHold;
    if(qc)Number.isInteger(b?.hold)?held+=b.hold:unverified++;
    if(t.state==='waiting')waiting++;
    const state=workStatus(t);
    const term=qc&&Number.isInteger(b?.hold)?'当前待判 '+b.hold+' 件':state;
    rows.push(fact(text([t.orderNo,t.batchNo]),text([t.name,term]),text([
      o?.items&&'交期 '+o.due,balanceLine(o),t.state==='blocked'&&t.records?.find(e=>e.kind==='block')?.note
    ].filter(Boolean))));
    if(links.length<4)links.push(link('task',t.id,t.batchNo+' · '+t.name));
  }
  const source=vacant?'未安装设备':text([channel?.adapter?.simulated?'模拟采集':'',signalLabel(one),one.capturedAt&&timestamp(one.capturedAt,p.workshop.timeZone)]);
  const flag=sampleBoundary(one,work.find(t=>t.state==='blocked'||t.technicalHold)||work[0],channel);
  return {title:one.code+' · '+(filter?'今日到期 ':'')+seen.size+' 单有未完成工序',subtitle:source,rows:rows.slice(0,12),
    target:{stationId:one.id,objectCode:one.code},metrics:[metric('未完成',rows.length+' 道'),metric('等前序',waiting+' 道'),
      metric('终检待判',unverified?'待核实':held+' 件')],
    note:[flag,restricted?'只展示授权任务。按交期筛选时仅统计整单可见的记录。':'','终检待判按当前剩余量核算，不含后续待排和首件。',rows.length>12?'仅展示前 12 道。':''].join(''),
    links:[...links,stationLink(d,one)]};
}

export function stations(d,p,q,{stationId,areaId}){
  if(!p.grants.includes('stations.read'))return denied();
  const list=(d.stations||[]).filter(s=>s.active);
  const named=list.filter(s=>mentions(q,s.code));
  const single=stationId&&(stationQuestion(q)||!/全部|所有|哪些|全厂/.test(q));
  if(named.length>1)return status('请指定一个工位','请核对工位编号后再查。');
  if(!named.length&&hasIdentifier(q))return status('未找到这个工位','请从授权工位中选择后再查询。');
  const one=named[0]||(single?list.find(s=>s.id===stationId):null);
  const local=localArea(q);
  const area=local&&d.areas?.find(a=>a.id===areaId);
  if(local&&!area)return status('尚未选择车间','请先进入具体车间，或查询全部授权工位。');
  if(local&&one&&one.areaId!==areaId)return status('工位不在指定车间','请先核对工位所在车间。');
  if(single&&!one)return status('工位信息已经变化','请重新选择工位，核对当前记录。');
  if(stationQuestion(q)){
    if(named.length&&hasIdentifier(q.toUpperCase().replaceAll(one.code.toUpperCase(),'')))return status('请只指定一个工位','请核对工位编号后再查。');
    return stationImpact(d,p,one,q);
  }
  if(one?.type==='manual')return {title:one.code+' · 人工作业',subtitle:one.name,
    target:{stationId:one.id,objectCode:one.code},note:'人工作业工位无需安装设备，作业情况以现场任务为准。',links:[stationLink(d,one)]};
  if(one&&vacantStation(d,one))return {title:one.code+' · 未安装设备',subtitle:one.name,
    target:{stationId:one.id,objectCode:one.code},note:'当前工位尚未安装设备，暂无设备采集数据。',links:[stationLink(d,one)]};
  const attention=/异常|需要核对|过期|断线/.test(q);
  const filtered=one?[one]:list.filter(s=>(!local||s.areaId===areaId)&&!['manual','qc'].includes(s.type)&&!vacantStation(d,s)&&(!attention||s.quality!=='valid'||s.state==='alarm'));
  const rows=filtered.slice(0,8).map(s=>{
    const channel=d.channels?.find(c=>c.stationId===s.id);
    return fact(s.code,signalLabel(s),text([channel?.source||s.name,
      s.capturedAt?'采样 '+timestamp(s.capturedAt,p.workshop.timeZone):s.type==='qc'?'人工记录':'暂无有效采样']));
  });
  return {title:one?one.code+' · '+signalLabel(one):(attention?'采集与告警待核对':'设备采集')+' · '+filtered.length+' 台',
    target:one?{stationId:one.id,objectCode:one.code}:undefined,subtitle:area?.name||'全部授权工位',rows,
    note:'断采、过期或离线不能说明设备已停机或空闲。接单前请再核对现场占用与排产。'+(filtered.length>8?'仅列前 8 台。':''),
    links:filtered.slice(0,4).map(s=>stationLink(d,s))};
}

export function changedTarget(d,anchor){
  const {stationId,orderId,productId,objectCode,drawing}=anchor;
  const unavailable=()=>status('原记录已变化','原记录已更新、停用或不在当前授权范围，请在业务页选择对象后新建会话。');
  if(orderId){
    const order=d.orders?.find(o=>o.id===orderId);
    if(!order||objectCode&&objectCode!==order.orderNo)return unavailable();
    if(drawing&&!order.items?.some(l=>l.batches.some(b=>b.drawing?.toUpperCase()===drawing.toUpperCase())))
      return status('原图版不再适用','请先核对当前订单的明细与批次图版。',[link('order',order.id,'查看订单')]);
  }
  if(productId){
    const product=d.products?.find(p=>p.id===productId&&p.active);
    if(!product||objectCode&&product.code!==objectCode)return unavailable();
    if(drawing&&product.currentDrawing!==drawing)return status('产品图版已变化','请在产品档案重新核对适用图版。',[link('impact',product.id,'核对当前图版')]);
  }
  if(stationId&&!d.stations?.some(st=>st.id===stationId&&st.active&&(!objectCode||st.code===objectCode)))return unavailable();
  return null;
}

const queries={draft,models,readiness,inspection,delivery,impact,orders,tasks,stations};
export async function factoryQuery(person,q,signal,{d,anchor={},orderId,productId,model,feedback,areaId}){
  const kind=kindOf(q);
  if(model&&!stationQuestion(q)&&!anchor.fromSnapshot&&!localStation(q)&&(!kind||['stations','tasks','delivery'].includes(kind))&&!/异常订单|按交期|待转出|待接收|能接|我的|这个车间|本车间|当前车间/.test(q)){
    const answer=await plannedQuery(person,q,signal,{d,orderId,model,delivery,feedback,kind,drawing:anchor.drawing});
    if(answer)return {...answer,action:kind};
  }
  if(!kind&&!anchor.fromSnapshot&&!localArea(q))return null;
  const latest=await readWorkspace(person,signal);
  if(latest.factory.areaId!==d.factory.areaId)return {reset:true};
  if(latest.revision!==d.revision)return status('记录已有更新','请关闭助手并刷新工作区后再核对。');
  const scope=localArea(q)&&latest.areas?.find(a=>a.active&&a.id===(anchor.areaId||areaId));
  let problem=anchor.fromSnapshot&&changedTarget(latest,anchor);
  if(!problem&&localArea(q)){
    if(!scope)problem=status('尚未选择车间','请先进入具体车间，或查询全部授权范围。');
    else if(!['tasks','stations','readiness'].includes(kind))problem=status('请明确查询范围','可按当前车间核对设备采集、现场任务和备料。订单及跨车间业务按账号授权范围查询。');
  }
  if(!problem&&localStation(q)&&!anchor.stationId&&!hasIdentifier(q))problem=status('请先选择工位','请在设备详情中询问，或在问题中写明工位编号。');
  if(!kind&&!problem)return null;
  const result=problem||queries[kind](latest,person,q,{...anchor,orderId,productId,areaId:scope?.id});
  return {...result,action:kind,sources:[text([person.workshop.name,scope?.name,timestamp(latest.asOf,person.workshop.timeZone),'#'+latest.revision])]};
}
