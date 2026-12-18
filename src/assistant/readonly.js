import {canRead} from '../services/api-repository.js';
import {boundary,prohibited,deliveryAnswer,stationAnswer,numberIn,invalidQuantity,mentions,fact,status,link,text,timestamp} from './answers.js';

const filters={stageFilter:'all',filter:'全部',customer:'',orderSort:'due',metric:'all'};
const name=row=>row.order.number+' · '+row.order.name;
const scoped=(person,asOf)=>[person.workshop.name+' · '+timestamp(asOf,person.workshop.timeZone)];
const denied=()=>status('当前账号没有此项读取权限','请使用已获授权的入口，或联系车间负责人。');
const noMatch=()=>status('本次读取中未找到匹配记录','请先从有权查看的列表中定位对象。不能凭当前页判断整个车间是否存在对应记录。');
const isSame=(a,b)=>a.id===b.id&&a.scopeRevision===b.scopeRevision&&a.workshop.id===b.workshop.id&&a.workshop.businessDate===b.workshop.businessDate&&a.workshop.timeZone===b.workshop.timeZone&&
  JSON.stringify(a.stationIds)===JSON.stringify(b.stationIds)&&JSON.stringify(a.grants)===JSON.stringify(b.grants);
export function apiContext({person,view,active,page,source,stale,busy,hasTransfers}){
  const prompts=[];
  const order=active?.kind==='order'?active.item.order:null;
  const single=view==='orders'&&page?.total===1?page.items[0]?.order:null;
  const station=view==='workshop'?page?.items?.[0]:null;
  if(hasTransfers&&canRead(person,'operator'))prompts.push('哪些批次待交接？','哪些交接单有数量差异？');
  if(station)prompts.push(station.code+' 能接下一批吗？');
  if(canRead(person,'order')&&(order||single))prompts.push((order||single).number+' 能再发 5 件吗？');
  if(canRead(person,'orders'))prompts.push('异常订单按交期排','查看订单进度');
  if(canRead(person,'workshop')&&!station)prompts.push('哪些工位需要核对状态？');
  if(canRead(person,'operator'))prompts.push('查看现场任务');
  return {key:JSON.stringify([person?.id,person?.workshop.id,person?.scopeRevision,person?.grants,view,active?.kind,active?.item.id,page?.snapshotId,stale]),
    caption:order?order.number+' · '+order.name:person?.workshop.name,scope:'只读',source:source==='sample'?'接口样例':source==='preview'?'联调样例':'接口查询',
    hint:'在授权范围内重新读取记录，显示来源时间。未连接外部模型。',prompts,disabled:busy||!person||stale,
    orderId:order?.id||single?.id};
}

function orderResult({item,asOf},person,q){
  const {order,items,risks}=item;
  const links=[link('order',order.id,'查看订单与批次')];
  const sources=scoped(person,asOf);
  const shared={anchor:order.id,subtitle:name(item),links,sources};
  if(!/交付|发|差在|可交|冻结|还剩|出库|放行/.test(q)){
    return {...shared,title:text([order.number,order.state]),
      rows:[fact('报工合格',order.good+' / '+order.quantity+' 件'),fact('客户与交期',text([order.customer,order.due])),
        ...items.flatMap(i=>i.batches.map(b=>fact('批次 '+b.number,b.good+' / '+b.quantity+' 件',b.tasks.map(t=>text([t.name,t.state])).join('、'))))],
      note:text(risks.map(r=>r.label))};
  }
  if(/(?:图版|[a-z]\s*(?:版|图))/i.test(q)||items.length!==1){
    return {...shared,title:'请按明细与指定图版核对',rows:items.map(i=>fact(i.name,'明细可交 '+i.available+' 件')),
      note:'当前接口未提供按指定图版计算的放行上限，不能用明细总数代替。'};
  }
  const line=items[0];
  const batch=line.batches;
  const lines=batch.map(b=>fact('批次 '+b.number,text(['可交 '+b.available+' 件','放行 '+b.released,'已交 '+b.shipped]),
    text([b.packageCode,b.drawing&&b.drawing+' 图',...b.tasks.map(t=>t.stationCode)])));
  return {...deliveryAnswer({name:name(item),amounts:line,qty:numberIn(q),risks:risks.map(r=>r.label),lines,
    detail:true,links,sources}),anchor:order.id};
}

// An answer belongs to the newly checked identity. Never read a new server
// session using the previous account's selected record.
export async function askApi({api,person,orderId,options,view,queryTransfers,business},q,anchor,signal){
  if(prohibited(q))return boundary();
  if(invalidQuantity(q))return status('请核对件数','用完整的正整数表示本次需要的件数。');
  const fresh=await api.me(signal);
  if(!isSame(person,fresh))return {reset:true};
  if(business&&!/提交|直接登记/.test(q)){
    const response=await business(fresh,q,signal,orderId||anchor);
    if(response)return response;
  }
  if(/草稿|提交|填表|预填|登记来图|创建订单/.test(q))return status('当前入口仅支持查询','业务编辑需进入已授权的原业务流程。');
  if(queryTransfers&&/交接|待转出|待接收/.test(q)){
    if(!canRead(fresh,'operator'))return denied();
    if(/帮我|替我|确认接收|确认转出|复核并重发/.test(q))return status('交接需要现场核对','请清点实物后在交接单中办理。');
    const {asOf,...result}=await queryTransfers(fresh,q,signal);
    return {...result,sources:scoped(fresh,asOf)};
  }
  if(/工位|设备|机床|能接|空闲|待机|采集|\b(?:MC|CNC|QC)-\d+/i.test(q)){
    if(!canRead(fresh,'workshop'))return denied();
    const data=await api.list(fresh,'workshop',{},signal);
    const matched=data.items.filter(s=>mentions(q,s.code));
    if(matched.length>1)return status('请指定一个工位','一次核对一个工位的状态和任务。');
    const match=matched[0];
    if(!match&&/[a-z]+-\d+/i.test(q))return noMatch();
    const stations=match?[match]:data.items;
    const sources=scoped(fresh,data.asOf);
    const links=[link('module','workshop','查看工位'),...(canRead(fresh,'operator')?[link('module','operator','查看现场任务')]:[])];
    if(stations.length===1&&(match||data.total===1)){
      const station=stations[0];
      return stationAnswer({...station,capturedAt:'采集于 '+timestamp(station.capturedAt,fresh.workshop.timeZone)},links,sources);
    }
    return {title:'已读取 '+stations.length+' / '+data.total+' 个工位',rows:stations.slice(0,8).map(s=>fact(s.code,text([s.state,s.quality]),timestamp(s.capturedAt,fresh.workshop.timeZone))),
      note:'仅列本页前 8 个工位，过期或未采集的状态需现场核实。',links,sources};
  }
  if(/现场任务|任务列表/.test(q)){
    if(!canRead(fresh,'operator'))return denied();
    const data=await api.list(fresh,'operator',{},signal);
    return {title:'已读取 '+data.items.length+' / '+data.total+' 项任务',rows:data.items.slice(0,8).map(t=>
      fact(text([t.orderNo,t.name]),text([t.stationCode,t.state]),t.done+' / '+t.quantity+' 件')),
      links:[link('module','operator','查看现场任务')],sources:scoped(fresh,data.asOf)};
  }
  const codes=[...new Set(q.toUpperCase().match(/\b[A-Z]+[-\d][A-Z0-9-]*\b/g)??[])];
  if(codes.length>1)return status('请指定一张订单','一次核对一张订单的可交数量。');
  const code=codes[0];
  const multiple=/异常订单|哪些订单|按交期|订单列表/.test(q);
  const detail=/这单|这个订单|发|差在|交付|可交|冻结|出库|放行/.test(q);
  const selected=anchor||orderId;
  if((detail||selected&&!multiple||code)&&!canRead(fresh,'order'))return denied();
  if(!multiple&&selected&&!code&&!/订单|交付|发|进度|状态|这单|冻结|出库|放行|差在|风险|异常/.test(q))return status('请指定查询内容','当前支持查询订单、工位和现场任务。');
  if(!multiple&&selected&&!code)return orderResult(await api.get(fresh,'order',selected,signal),fresh,q);
  if(!canRead(fresh,'orders'))return denied();
  const criteria=view==='orders'?{...filters,...options}:filters;
  const list=await api.list(fresh,'orders',multiple?{...filters,metric:'exception'}:criteria,signal);
  const rows=list.items;
  if(code){
    const matches=rows.filter(r=>[r.order.number,r.id].some(k=>k.toUpperCase()===code));
    if(matches.length!==1)return noMatch();
    return orderResult(await api.get(fresh,'order',matches[0].id,signal),fresh,q);
  }
  if(detail&&list.total===1&&rows.length===1&&!multiple)return orderResult(await api.get(fresh,'order',rows[0].id,signal),fresh,q);
  return {title:list.total+' 张'+(multiple?'异常订单':'订单'),subtitle:multiple?fresh.workshop.name+' · 交期优先':'按当前查询条件',
    rows:rows.slice(0,6).map(r=>fact(name(r),text([r.order.due,r.order.state]),text(r.risks.map(r=>r.label)))),
    note:text(['已读取 '+rows.length+' / '+list.total+' 张，最多展示 6 张',detail?'请先指定订单编号':'']),
    links:[link(multiple?'exceptions':'module','orders','查看订单列表'),...(canRead(fresh,'order')?rows.slice(0,3).map(r=>link('order',r.id,name(r))):[])],
    sources:scoped(fresh,list.asOf)};
}
