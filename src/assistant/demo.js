import {deliveryStatus,deliveryGroups} from '../order-fulfillment.js';
import {queryOrders} from '../services/order-query.js';
import {qualityTasks} from '../services/quality-tasks.js';
import {allowed} from '../services/access.js';
import {assignment} from '../data.js';
import {productIndex} from '../engineering/product.js';
import {availability,usesOf,assetsOf} from '../resources/library.js';
import {comparison} from '../resources/setups.js';
import {link,metric,fact,status,numberIn,invalidQuantity,mentions as byCode,text,prohibited,boundary,deliveryAnswer,timestamp} from './answers.js';

const views={orders:'订单看板','order-workspace':'订单详情',quality:'质量与异常',workshop:'车间',monitor:'设备全景',
  process:'产品库',operator:'现场任务',resources:'资源库',people:'人员管理'};
const orderLink=o=>link('order',o.id,o.id+' · '+o.name);
const versionOf=q=>q.match(/(?:^|[^A-Za-z0-9.-])([A-Za-z](?:\.\d+)?)\s*(?:图|版)/)?.[1]?.toUpperCase();
const riskQuery=(orders,metric='all')=>queryOrders(orders,{filter:'全部',stageFilter:'all',metric,customer:'',orderSort:'due'});
const currentOrder=(ctx,id)=>ctx.orders.find(o=>o.id===id);
const customerOrder=(ctx,q)=>ctx.orders.filter(o=>byCode(q,o.id)||byCode(q,o.customerNumber));
const notFound=()=>status('未找到对应记录','请核对编号和当前车间。可按订单号、客户订单号、产品编号或工位编号查询。');
const sum=(rows,key)=>rows.reduce((a,b)=>a+(b[key]??0),0);
const modified=(row)=>text([row.name,row.due&&'交期 '+row.due,row.state]);
const qualityLink=link('quality','','打开质量待办');
const byProduct=(ctx,q)=>ctx.catalog.filter(p=>byCode(q,p.name)||byCode(q,p.code)||
  ctx.state.relations.some(l=>l.productId===p.id&&byCode(q,l.drawingNo)));
const pickProduct=(ctx,q)=>{
  const rows=byProduct(ctx,q);
  return rows.length?rows:ctx.catalog.filter(p=>p.id===ctx.productId);
};

export function demoContext(ctx){
  const {page,profile,machineId,orderId,productId,specId,task}=ctx;
  const order=currentOrder(ctx,orderId);
  const product=ctx.catalog.find(p=>p.id===productId);
  const spec=ctx.state.resources.find(r=>r.id===specId);
  let caption=views[page],prompts=['查看今日生产关注','异常订单按交期排','生成交接摘要'];
  if(page==='orders')prompts=['异常订单按交期排','哪些订单有交期风险？','帮我查订单进度'];
  if(page==='quality'||profile.roleIds?.includes('quality')||profile.id==='quality')prompts=['还有哪些质量待办？','哪些订单需要交付追溯？','生成交接摘要'];
  if(page==='operator'){
    caption=text([caption,task?.order.id,task?.op.name]);
    prompts=task?['查看任务进度','核对本批用版','生成交接摘要']:['当前有哪些现场任务？','生成交接摘要'];
    if(task?.group==='active'&&task.modern&&allowed(profile,'tasks.report'))prompts.unshift('本次报 1 件');
  }else if(machineId){
    caption=text([caption,machineId]);
    prompts=['这台设备能接下一批吗？','查看当前任务','生成交接摘要'];
  }else if(order){
    caption=text([caption,order.id,order.customerNumber]);
    prompts=['这单能再发 5 件吗？','这单进度如何？','核对本批用版'];
  }else if(page==='process'){
    caption=text([caption,product?.code,product?.name]);
    prompts=product?['换图影响哪些批次？','当前用的哪版工艺？','查看关联订单']:['哪些工艺待审核？','查看今日生产关注'];
    if(ctx.setupId)prompts.unshift('核对仿真输入与验证记录');
  }else if(page==='resources'){
    caption=text([caption,spec?.code]);prompts=spec?['查看实物与占用','资源准备情况']:['资源准备情况','哪些量具要核对？'];
  }
  if(allowed(profile,'orders.plan')&&page==='orders'&&!order)prompts.push('帮我起草订单');
  if(allowed(profile,'drawings.receive')&&page==='process')prompts.push('帮我登记来图');
  return {key:JSON.stringify([profile.id,page,machineId,orderId,productId,specId,task?.key,ctx.setupId,ctx.tab,ctx.generation]),
    caption,scope:profile.label,source:'本地演示',prompts,disabled:ctx.disabled,
    hint:'按本地规则查询，不外发资料。草稿需在原表单确认。'};
}

function orderAnswer(ctx,q,order){
  const lines=deliveryStatus(order);
  const {risks}=riskQuery([order]).visible[0];
  const links=[orderLink(order)];
  const base={anchor:order.id,subtitle:text([order.id,order.customerNumber,modified(order)]),links};
  const batches=lines.flatMap(l=>l.batches);
  if(/换图|用版|哪版|版本|资料包|批次对比/.test(q)){
    const rows=batches.map(({batch:b,technicalHold})=>fact('批次 '+b.number+' · '+b.quantity+' 件',
      text([b.lock?.code,b.requirement?.drawing&&b.requirement.drawing+' 图',b.lock?.route,b.released?'已下达':'未下达']),
      technicalHold||b.requirement?.drawingNo||'历史批次'));
    return {...base,title:rows.length?`共 ${batches.length} 个批次，${sum(batches.map(b=>b.batch),'quantity')} 件`:'暂无分批记录',
      rows,note:'仅核对登记的图版、用版和数量。几何变化需由技术人员核实。',links:[link('technical',order.id,'核对生产依据')]};
  }
  if(/发|交付|冻结|放行|可交|出库|差在|剩余/.test(q)){
    const version=versionOf(q);
    const entries=lines.flatMap(l=>deliveryGroups(l).map(g=>({...g,line:l})));
    const groups=entries.filter(g=>!version||g.drawing.toUpperCase()===version);
    const qty=numberIn(q);
    if(version&&groups.length!==1)return {...status('需要核对指定图版',groups.length?'多个产品或图号匹配，请在交付页选择明细。':'当前订单没有此图版的已下达批次。',links),anchor:order.id};
    if(!version&&(entries.length>1||lines.length>1)){
      const rows=entries.length?entries.map(g=>fact(text([g.drawingNo,g.drawing+' 图']),`可交 ${g.available} 件`,`批次 ${g.batches.join('、')}，已交 ${g.shipped} 件`)):
        lines.map(l=>fact(l.item.name,'可交 '+l.available+' 件'));
      return {...base,title:'请指定产品和图版',rows,note:'不同明细或图版不能合并扣减。',links:[link('delivery',order.id,'按图版核对')],
        follow:entries.slice(0,3).map(g=>g.drawing+' 图能再发 '+(qty||5)+' 件吗？')};
    }
    const group=groups[0],line=group?.line||lines[0];
    const subset=group?line.batches.filter(b=>b.batch.requirement?.drawingId===group.id):line.batches;
    const amounts={good:group?sum(subset.map(b=>b.batch),'good'):line.good,available:group?.available??line.available,
      hold:sum(subset.map(b=>b.batch),'hold')||(!subset.length?order.hold??0:0),shipped:group?.shipped??line.shipped,
      released:group?sum(subset,'released'):line.released,technical:group?.technical??line.technical,frozen:group?.frozen??line.frozen};
    if(group&&line.unassigned)return {...base,...status('历史交付数量归属待核对','核清已交付批次后才能确定此图版的余量。',links)};
    const data=deliveryAnswer({name:text([order.id,order.customerNumber,group?.drawing&&group.drawing+' 图']),amounts,qty,
      lines:subset.map(b=>fact('批次 '+b.batch.number+' · '+(b.batch.lock?.code||'历史快照'),
        '可交 '+b.available+' 件',b.technicalHold||text([b.batch.requirement?.drawingNo,b.batch.lock?.route]))),
      links:[link('delivery',order.id,'查看交付记录'),link('qualityOrder',order.id,'查看检验依据')],
      risks:risks.map(r=>r.label),extra:group?'已按指定图版计算，未占用其他图版余量。':'按当前记录计算，不代表已发货。'});
    if(qty&&qty<=amounts.available&&/先发|预填|草稿|准备发/.test(q)&&allowed(ctx.profile,'deliveries.create')&&ctx.custom.some(o=>o.id===order.id)&&!order.deliveredOn){
      data.links.unshift({kind:'prefillDelivery',label:'带入交付表单',id:order.id,fields:{itemId:line.item.id,drawingId:group?.id,quantity:qty}});
      data.note='仅预填本次 '+qty+' 件，原表单还需核对并提交。';
    }
    return {...data,anchor:order.id};
  }
  return {...base,title:text([order.id,order.state]),metrics:[metric('订单数量',order.quantity),metric('合格',order.good,'good'),
    metric('已交付',sum(lines,'shipped')),metric('可交付',sum(lines,'available'))],
    rows:[fact('客户与交期',text([order.customer,order.due])),...order.operations.filter(o=>o.state!=='已完成').slice(0,6).map(o=>
      fact(text([o.name,o.machine]),o.state,o.operator))],
    note:risks.map(r=>r.label).join(' · ')||'当前订单未标记风险。',follow:['这单能再发 5 件吗？','核对本批用版']};
}

function station(ctx,id){
  const m=ctx.machines.find(v=>v.id===id);
  if(!m)return notFound();
  const {order,operation}=assignment(id,ctx.orders);
  const occupied=ctx.tasks.filter(t=>t.op.machine===id&&['active','waiting','ready'].includes(t.group));
  return {title:text([id,m.runtime]),subtitle:m.name,
    metrics:[metric('执行中',occupied.filter(t=>t.group==='active').length),metric('待领',occupied.filter(t=>t.group==='ready').length),
      metric('待流转与异常',occupied.filter(t=>t.group==='waiting').length)],
    rows:order?[fact('关联订单',text([order.id,order.name]),text([operation?.name,operation?.operator,operation?.state])),
      ...(operation?.note?[fact('记录说明',operation.note)]:[])]:[fact('排产记录','未找到关联订单')],
    note:'当前为演示状态，未连接真实机床。接单前还需核对实际占用与工艺适用性。',
    links:[link('station',m.id,'定位工位'),link('monitor',m.id,'查看设备全景'),...(order?[orderLink(order)]:[])],anchor:order?.id};
}

function risks(ctx,q){
  const metricKey=/交期|延期|逾期/.test(q)&&!/异常/.test(q)?'due':/异常|风险/.test(q)?'exception':'open';
  const result=riskQuery(ctx.orders,metricKey);
  const preview=result.visible.slice(0,6);
  return {title:result.matched+' 张'+({open:'未交付订单',due:'订单存在交期风险',exception:'异常订单'}[metricKey]),
    subtitle:'当前车间 · 交期优先',rows:preview.map(({order:o,risks:r})=>fact(o.id+' · '+o.name,
      text([o.due,o.state]),text(r.map(r=>r.label)))),links:[link('filtered',metricKey,'应用到订单看板'),...preview.slice(0,3).map(x=>orderLink(x.order))],
    note:result.matched>preview.length?'仅列前 6 项，打开看板查看全部。':'按订单统计，同一订单只计一次。'};
}
function summary(ctx,shift){
  const {counts}=riskQuery(ctx.orders);
  const issues=qualityTasks(ctx.orders);
  const busy=ctx.tasks.filter(t=>t.group==='active');
  const alarms=ctx.machines.filter(m=>m.runtime==='告警');
  const pending=ctx.state.plans.filter(p=>['待审核','已审核'].includes(p.status));
  const covered=new Set();
  const rows=alarms.map(m=>{
    const {operation,order}=assignment(m.id,ctx.orders);
    const cause=issues.find(i=>i.kind==='fault'&&i.order===order?.id&&i.machine===m.id&&i.detail===operation?.note);
    if(cause)covered.add(cause.key);
    return fact('设备告警',text([m.id,order?.id]),text([operation?.note,operation?.operator]));
  });
  rows.push(...issues.filter(i=>!covered.has(i.key)).slice(0,3).map(i=>fact(i.order,i.detail,text([i.name,i.owner]))),
    ...pending.slice(0,3).map(p=>fact(p.status,p.title,p.route)));
  const title=shift?'交接摘要草稿':'今日生产关注';
  const stats=[metric('未交付订单',counts.open),metric('交期风险',counts.due,'warn'),metric('质量待办',issues.length),metric('工艺待办',pending.length)];
  const subtitle=`${busy.length} 道工序执行中 · ${alarms.length} 台设备告警`;
  const draft=[title,subtitle,stats.map(m=>m.label+' '+m.value).join('，'),...rows.map(r=>text([r.label,r.value,r.caption]))].join('\n');
  return {title,subtitle,metrics:stats,rows:rows.slice(0,6),
    note:shift?'依据当前快照整理。未提供班次起止时间和完整事件记录，交接前请人工核对。':'依据本地演示车间当前记录。已合并同一工位和订单的重复异常。',
    links:[...(shift?[{kind:'copy',label:'复制交接草稿',value:draft}]:[]),qualityLink,link('filtered','due','查看交期风险')],
    follow:shift?[]:['异常订单按交期排','生成交接摘要']};
}
function resources(ctx,q){
  const uses=usesOf(ctx.orders);
  const specs=ctx.state.resources;
  const spec=specs.find(s=>byCode(q,s.code))||specs.find(s=>s.id===ctx.specId);
  if(spec&&!/量具|准备情况/.test(q)){
    const rows=assetsOf(ctx.state,spec.id).map(a=>{
      const {label}=availability(ctx.state,a,uses);
      return fact(a.code,label,text([a.location,a.station,a.source]));
    });
    return {title:spec.name,subtitle:text([spec.code,'实物与占用']),rows:rows.slice(0,10),
      note:'按当前演示台账，库存未知时需要现场核对。',links:[link('spec',spec.id,'核对台账')]};
  }
  const gaps=ctx.orders.flatMap(o=>(o.items||[]).flatMap(i=>i.batches.filter(b=>b.good!==b.quantity)
    .flatMap(b=>(b.readiness||[]).filter(r=>r.reason).map(r=>fact(text([o.id,'批次 '+b.number]),r.code+' · '+r.label,r.opName)))));
  const unchecked=ctx.state.assets.flatMap(a=>{
    const s=specs.find(s=>s.id===a.resourceId);
    const result=availability(ctx.state,a,uses);
    return s?.type==='gauge'&&result.tone!=='ok'?[fact(a.code,result.label,a.location)]:[];
  });
  const rows=/量具/.test(q)?unchecked:[...gaps,...unchecked];
  return {title:'资源准备核对',metrics:[metric('规格',specs.length),metric('工序待核对',gaps.length),metric('量具待核对',unchecked.length)],
    rows:rows.slice(0,8),note:'仅检查已配置资源要求的在制和计划批次。库存未知或未登记的工序需人工核实。',
    links:[link('resources','','打开资源库')]};
}
function product(ctx,q){
  const candidates=pickProduct(ctx,q);
  if(candidates.length!==1)return productsFound(candidates);
  const p=candidates[0];
  const info=productIndex(ctx.state,ctx.catalog,ctx.orders)(p);
  const links=[link('product',p.id,'打开产品档案')];
  const plan=ctx.state.plans.find(r=>r.id===ctx.planId&&r.productId===p.id);
  const op=plan?.operations.find(r=>r.operationId===ctx.operationId);
  const setup=ctx.state.setups.find(r=>r.id===ctx.setupId);
  if(/仿真|装夹/.test(q)){
    if(!allowed(ctx.profile,'documents.read')||!op||!setup)return status('请在有权查看的工序装夹页核对','需先选定装夹与指定修订。',links);
    const proof=comparison(ctx.state,plan,op,setup,'nc-simulation');
    return {title:proof.reason||'当前输入匹配已登记的通过记录',subtitle:text([p.name,plan.route,setup.version]),
      rows:[fact('工位与配置',text([setup.station,setup.configVersion])),fact('目标软件',setup['nc-simulation']),
        fact('程序与刀位',text([proof.input?.files.find(f=>f.kind==='program')?.version,setup.slot])),
        fact('核验记录',proof.last?.report||'未登记')],note:'比对登记的输入与验证记录。没有执行仿真或读取实际机床。',links};
  }
  const rows=info.related.flatMap(o=>(o.items||[]).filter(i=>i.productId===p.id)
    .flatMap(i=>i.batches.map(b=>({o,b}))));
  const latest=info.current;
  const impact=/影响|换图|批次|关联订单/.test(q);
  if(impact)return {title:`关联 ${info.related.length} 张订单，${rows.length} 个批次`,subtitle:text([p.name,p.code,info.description]),
    metrics:[metric('已分批件数',sum(rows.map(r=>r.b),'quantity')),metric('已下达批次',rows.filter(r=>r.b.released).length)],
    rows:rows.slice(0,8).map(({o,b})=>fact(text([o.customerNumber||o.id,'批次 '+b.number]),text([b.quantity+' 件',b.lock?.code,b.requirement?.drawing&&b.requirement.drawing+' 图']),
      b.technicalHold||text([b.released?'已下达':'未下达',b.lock?.route]))),
    note:'按产品关联批次去重，未分批的历史订单未计入件数。实际适用范围以客户确认和用版记录为准。',
    links:[...info.related.slice(0,3).map(orderLink),...links]};
  return {title:p.name,subtitle:text([p.code,p.material,info.description]),
    rows:[fact('可用资料',latest?text([latest.code,latest.drawing+' 图',latest.route]):'未找到有效资料包'),
      fact('新图与审批',text([info.pending?.version,info.status])||'未发现待处理变更')],
    note:'这是产品档案的可用记录。已下达批次使用其各自锁定的版本。',links,follow:['换图影响哪些批次？']};
}
function productsFound(rows){
  return status(rows.length?'匹配到多个产品，请先选择':'需要指定产品',
    '请打开对应产品档案，或在问题中提供准确产品编号。',rows.slice(0,6).map(p=>link('product',p.id,text([p.code,p.name,p.customer]))));
}

function drafts(ctx,q,receipt){
  const kind=receipt?'receipt':'newOrder';
  if(!allowed(ctx.profile,receipt?'drawings.receive':'orders.plan'))return status('当前角色无权填写此表单','请联系相应岗位。');
  const products=pickProduct(ctx,q);
  if(products.length>1)return productsFound(products);
  const p=products[0];
  const known=[...new Set([...ctx.orders,...ctx.state.relations].map(o=>o.customer).filter(Boolean))];
  const customers=known.filter(n=>byCode(q,n));
  if(customers.length>1)return status('请指定一个客户','请分开填写不同客户的订单或来图。');
  const customer=customers[0]||q.match(/客户(?:是|为|名称)?[：:\s]*([^\s，,。]{2,30})(?:[\s，,。]|$)/)?.[1];
  const relation=p&&ctx.state.relations.filter(r=>r.productId===p.id&&(!customer||r.customer===customer));
  const existing=relation?.length===1?relation[0]:undefined;
  const fields={customer:customer||existing?.customer||''};
  const source=f=>f?'来自本次输入':'需要补充';
  const rows=[fact('产品',p?text([p.code,p.name]):'待选择',p?'产品档案匹配':'到原表单选择'),
    fact('客户',fields.customer||'待填写',customer?'来自本次输入':fields.customer?'来自客户图号关系':'需要补充')];
  if(receipt){
    const explicit=q.match(/(?:图号|来图)\s*[：:]?\s*([a-z0-9][a-z0-9._-]+)/i)?.[1]||q.match(/\bKH-[A-Z0-9.-]+\b/i)?.[0];
    fields.drawingNo=explicit||existing?.drawingNo||'';
    fields.version=versionOf(q)||'';
    fields.unmarked=/未标版/.test(q);
    if(fields.unmarked)fields.version='';
    rows.push(fact('客户图号',fields.drawingNo||'待填写',byCode(q,fields.drawingNo)?'来自本次输入':existing?'来自产品档案':'需要补充'),
      fact('原始版次',fields.unmarked?'未标版':fields.version||'待核对'));
  }else{
    fields.quantity=numberIn(q)||'';
    fields.due=q.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]||'';
    fields.customerNumber=q.match(/\bSO-[\dA-Z-]+\b/i)?.[0]||'';
    rows.push(fact('订购数量',fields.quantity?fields.quantity+' 件':'待填写',source(fields.quantity)),fact('要求交期',fields.due||'待确认',source(fields.due)));
    if(fields.customerNumber)rows.push(fact('客户订单号',fields.customerNumber));
  }
  return {title:receipt?'来图登记草稿':'新增订单草稿',subtitle:'未保存 · 人工核对后提交',rows,
    note:receipt?'原件和收件来源请在原表单补齐。助手没有读取图纸内容。':'未提供的字段请在订单表单补齐。图版与数量需再次核对。',
    links:[{kind,id:p?.id,fields,label:receipt?'带入收图表单':'带入订单表单'}]};
}
function report(ctx,q){
  const t=ctx.task;
  if(!allowed(ctx.profile,'tasks.report'))return status('当前角色不可报工','请切换到获授权的操作岗位。');
  if(ctx.monitorVisit||!t?.modern||t.group!=='active'||!t.editable||t.op.operator!==ctx.siteActor)return status('请先定位本人正在执行的任务','从现场任务进入当前工序后再预填。',[link('operator','','查看现场任务')]);
  const quantity=numberIn(q);
  const holdAmount=q.match(/(?:待判定?|待检)\s*(\d+)/)?.[1]||q.match(/(\d+)\s*件?\s*(?:待判|待检)/)?.[1];
  if(/待判|待检/.test(q)&&!holdAmount)return status('请明确待判定件数','填写本次完成数量和其中待判定的件数。');
  const held=Number(holdAmount||0);
  if(!quantity||/累计|总共|合计/.test(q)||!/(?:报工|本次|报)\s*\d+\s*件/.test(q))return status('请明确本次报工件数','只填写本次完成的数量，例如“本次报 12 件，2 件待判”。');
  if(held&&!t.final)return status('仅末道工序可登记待判定件','当前任务为'+t.op.name+'，未填写报工表单。');
  if(quantity>t.available||held>quantity)return status('本次件数超出范围','本次最多可报 '+t.available+' 件，待判定不能超过本次完成数。');
  return {title:'本次报工草稿',subtitle:text([t.order.id,t.op.machine,t.op.name]),metrics:[metric('本次完成',quantity),metric('待判定',held),metric('累计完成',t.op.done+quantity)],
    note:'未提交。请到现场原表单核对任务与数量。',links:[{kind:'report',id:t.key,label:'带入报工表单',fields:{quantity,held}}]};
}

export function askDemo(ctx,q,anchor){
  if(ctx.problems?.length)return status('本机记录待核对','请先处理存储提示并重新读取数据。助手暂不依据旧记录回答。');
  if(prohibited(q))return boundary();
  if(invalidQuantity(q))return status('请核对件数','用完整的正整数表示本次数量，例如“先发 20 件 C 版”。');
  if(/登记来图|来图登记|收图|接收来图|收到.*图/.test(q))return drafts(ctx,q,true);
  if(/(?:建|新增|起草|草拟|录入|登记|创建).{0,4}订单|订单草稿/.test(q))return drafts(ctx,q,false);
  if(/报工|本次报|帮我报/.test(q))return report(ctx,q);
  if(/交接|工作摘要|生产关注|今日概览|日报/.test(q))return summary(ctx,/交接|日报/.test(q));
  if(/待复核|质量待办|交付追溯|待判定/.test(q)){
    const list=qualityTasks(ctx.orders).filter(i=>!/追溯/.test(q)||i.kind==='trace');
    return {title:'当前有 '+list.length+' 项质量与异常待办',rows:list.slice(0,6).map(i=>fact(text([i.order,i.number&&'批次 '+i.number]),i.detail,text([i.name,i.owner]))),
      links:[qualityLink],note:'按待办记录计数，不代表订单数。'};
  }
  const devices=ctx.machines.filter(m=>byCode(q,m.id));
  if(devices.length>1)return status('请指定一个工位','一次核对一个工位的状态和任务。',devices.map(m=>link('station',m.id,m.id)));
  const machine=devices[0];
  const matches=customerOrder(ctx,q);
  const unknown=q.match(/\b(?:[A-Z]{2,5}-\d[\w-]*)\b/ig)?.some(code=>![...ctx.machines,...ctx.orders,...ctx.catalog,...ctx.state.relations,...ctx.state.resources]
    .some(o=>[o.id,o.customerNumber,o.code,o.drawingNo].some(v=>v?.toUpperCase()===code.toUpperCase())));
  if(unknown)return notFound();
  if(machine||ctx.machineId&&/机床|设备|工位|接单|接下|当前任务|报警|告警|状态/.test(q))return station(ctx,machine?.id||ctx.machineId);
  if(/量具|资源|实物|齐套|占用|库存/.test(q))return resources(ctx,q);
  if(/待审核|审批待办/.test(q)){
    const rows=ctx.state.plans.filter(p=>['待审核','已审核'].includes(p.status));
    return {title:'当前有 '+rows.length+' 项受控工艺待办',rows:rows.slice(0,6).map(p=>fact(p.title,text([p.drawing+' 图',p.route,p.status]))),
      note:'按受控工艺记录统计，历史版本请到审批工作台核对。',links:[link('approval','','查看审批工作台')]};
  }
  if(/当前有哪些现场任务|现场任务汇总|查看任务进度/.test(q)){
    const tasks=ctx.task?[ctx.task]:(ctx.siteTasks??ctx.tasks).filter(t=>t.group!=='done');
    return {title:ctx.task?'当前任务':'未完成任务 '+tasks.length+' 项',rows:tasks.slice(0,8).map(t=>fact(text([t.order.id,t.op.name]),
      text([t.op.machine,t.state,t.op.done+' / '+t.quantity+' 件']),text([t.op.operator,t.reason]))),links:[link('operator','','打开现场任务')]};
  }
  if(matches.length>1)return status('请指定一张订单','本次匹配了多张订单。',matches.slice(0,6).map(orderLink));
  const explicit=matches[0];
  if(!explicit&&/换图|工艺|影响|关联订单|仿真|装夹/.test(q)&&(ctx.productId||byProduct(ctx,q).length))return product(ctx,q);
  if(!explicit&&/哪些订单|异常订单|按交期|订单列表|交期风险/.test(q))return risks(ctx,q);
  const order=explicit||currentOrder(ctx,anchor||ctx.orderId||ctx.task?.order.id);
  if(order&&(explicit||/订单|进度|发|出库|交付|件|版|批次|冻结|放行|这单|状态|差在|异常|风险/.test(q)))return orderAnswer(ctx,q,order);
  if(/订单|交付|进度|查单|风险|发货|这单/.test(q))return risks(ctx,q);
  if(byProduct(ctx,q).length)return product(ctx,q);
  return status('需要再具体一点','请提供订单号、产品编号、工位或选择下方问题。当前使用本地规则，不支持自由问答。');
}

export function demoAnswer(ctx,q,anchor){
  const result=askDemo(ctx,q,anchor);
  return {...result,sources:['本地演示 · '+timestamp(new Date().toISOString())+' 查询']};
}
