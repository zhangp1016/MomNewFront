import {fact,link,mentions,status,text,timestamp} from '../assistant/answers.js';
import {request,sitePath} from './api.js';

const labels={running:'运行',idle:'待机',alarm:'告警',manual:'人工工位',unknown:'未知',offline:'离线',
  stale:'已过期',missing:'未采集',valid:'信号有效',waiting:'等待前序',ready:'待开工',blocked:'暂停',
  pendingInspection:'待检验',completed:'已完成',inProgress:'生产中',delivered:'已交付',registered:'已登记'};
const label=value=>Object.hasOwn(labels,value)?labels[value]:value;
const byCode=/[a-z]+[-_]\w+|[a-z]+\d{2,}|订单(?:编号|号)?\s*[:：]?\s*\d+/i;
export const hasIdentifier=q=>byCode.test(q.replace(/图版\s*[A-Z0-9._-]+|[A-Z0-9._-]+\s*(?:版图|图|版)/ig,''));

export function plannedAnswer(person,q,reply,delivery,drawing){
  const {operation,mode,facts:f}=reply;
  if(!f||f.workshopId!==person.workshop.id)return {reset:true};
  const at=value=>timestamp(value,person.workshop.timeZone);
  const sources=[text([mode==='deepseek'?'DeepSeek':'内网模型','意图识别','业务系统查证']),
    text([person.workshop.name,at(f.asOf)])];
  if(operation==='orderDetail'){
    if(/发|交付|可交|出货|图版|版次|差多少|够不够|欠交/.test(q)){
      const order={...f.order,items:f.lines};
      return {...delivery({orders:[order]},person,q,{orderId:order.id,drawing}),sources};
    }
    return {title:f.order.orderNo+' · '+label(f.order.state),subtitle:'交期 '+f.order.due,anchor:f.order.id,
      rows:f.lines.map(line=>fact(line.productName,'合格 '+line.good+' / '+line.quantity+' 件','已交 '+line.shipped+' 件')),
      sources,links:[link('order',f.order.id,'核对订单与批次')]};
  }
  const station=operation==='listStations',tasks=operation==='listTasks';
  if(!station&&!tasks&&operation!=='listOrders')return null;
  const ids=f.items.filter(i=>[i.code,i.orderNo,i.stationCode,i.batchNo].some(id=>mentions(q,id)));
  if(!ids.length&&hasIdentifier(q))return {...status('本次结果中没有对应编号','请先在业务页面定位记录后再核对。'),sources};
  const rows=(ids.length?ids:f.items).slice(0,8).map(i=>station?
    fact(i.code,i.quality==='valid'?text([label(i.state),label(i.quality)]):i.state==='manual'?'人工工位':label(i.quality)||'未采集',i.capturedAt?'采集于 '+at(i.capturedAt):''):
    tasks?fact(text([i.orderNo,i.batchNo,i.name]),text([i.stationCode,label(i.state)]),i.done+' / '+i.quantity+' 件'):
      fact(i.orderNo,label(i.state),text(['交期 '+i.due,'已交 '+i.shipped+' / '+i.quantity+' 件'])));
  const [title,target]=station?['工位与采集','workshop']:tasks?['现场任务','operator']:['订单','orders'];
  return {title,subtitle:'已读取 '+f.items.length+' / '+f.total+' 条',rows,sources,
    note:text([f.hasMore||f.items.length>8?'只列本页匹配的前 8 条，未做全厂汇总。':'',
      station?'设备状态不代表可接单，过期或缺失需现场核对。':'']),
    links:[link('module',target,'查看'+title)]};
}

export async function plannedQuery(person,question,signal,{d,orderId,model,delivery,feedback,kind,drawing}){
  const targets=d.orders?.filter(o=>mentions(question,o.orderNo))||[];
  if(targets.length>1)return status('请指定一张订单','一次只核对一张订单。');
  const selected=person.grants.includes('orders.detail')&&
    (targets[0]?.id||(!hasIdentifier(question)?orderId:null));
  if(kind==='delivery'&&!selected)return null;
  try{
    const reply=await request(sitePath(person)+'/assistant/ask',{person,method:'POST',signal,
      body:{consent:model,revision:d.assistant?.revision,question,orderId:selected||null}});
    if(reply.mode==='rules'){
      feedback(reply.reason==='budget'?'模型调用已达限额':reply.reason==='local'?'此问题使用本地规则':'模型暂不可用');
      return null;
    }
    const expected=({delivery:'orderDetail',stations:'listStations',tasks:'listTasks'})[kind];
    if(expected&&reply.operation!==expected){
      feedback('模型未命中所需数据');
      return null;
    }
    if(reply.operation==='orderDetail'&&(!selected||reply.facts?.order?.id!==selected))return {reset:true};
    return plannedAnswer(person,question,reply,delivery,drawing);
  }catch(error){
    if(signal.aborted||error.status===401||error.status===403||error.code==='scope_changed')throw error;
    feedback(['model_changed','model_consent'].includes(error.code)?'模型设置已变化，请刷新页面':'模型查询未完成');
    return null;
  }
}
