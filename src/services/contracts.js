import {ApiError} from './http.js';
import {dateIndex,orderDates,stages} from '../order-timeline.js';
import {metrics,orderStates} from './order-query.js';

export const stationStates={running:'运行',idle:'待机',alarm:'告警',unknown:'未采集',manual:'人工工位',offline:'离线'};
export const captureStates={valid:'采集有效',stale:'数据过期',missing:'未采集',offline:'连接中断',manual:'人工记录'};
export const taskStates={waiting:'待流转',queued:'待安排',ready:'待领',running:'执行中',blocked:'异常',pendingInspection:'待判定',completed:'已完成'};
export const versionStates={draft:'草稿',submitted:'待审核',approved:'已审核',returned:'已退回',published:'已发布',archived:'已归档'};
const exceptionCodes=['blocked','hold','review','trace'];
const dueCodes=['overdue','late','dueSoon'];

export function ensure(value){
  if(!value)throw new ApiError('format');
}
export function object(value){
  ensure(value&&typeof value==='object'&&!Array.isArray(value));
  return value;
}
export function string(value){
  ensure(typeof value==='string'&&value.trim()&&!/[\u0000-\u001f]/u.test(value));
  return value;
}
export function id(value){
  ensure(string(value)===value.trim()&&value!=='.'&&value!=='..');
  return value;
}
function list(values,parse){
  ensure(Array.isArray(values));
  return values.map(value=>parse(object(value)));
}
function unique(values){
  ensure(new Set(values).size===values.length);
  return values;
}
export function records(values,parse){
  const rows=list(values,parse);
  unique(rows.map(item=>item.id));
  return rows;
}
export function count(value,max=Number.MAX_SAFE_INTEGER){
  ensure(Number.isSafeInteger(value)&&value>=0&&value<=max);
  return value;
}
export function enumeration(dictionary,key){
  ensure(Object.hasOwn(dictionary,string(key)));
  return dictionary[key];
}
function date(value){
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(string(value))&&dateIndex(value)!==null);
  return value;
}
export function instant(value){
  ensure(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(string(value))&&Number.isFinite(Date.parse(value)));
  date(value.slice(0,10));
  return value;
}
export const optional=(value,read=string)=>value==null?null:read(value);
export function stationId(value,person){
  const key=id(value);
  if(person.stationIds!==null&&!person.stationIds.includes(key))throw new ApiError('forbidden');
  return key;
}

export function identity(data){
  const user=object(data),shop=object(user.workshop);
  ensure(Array.isArray(user.grants)&&(user.stationIds===null||Array.isArray(user.stationIds)));
  if(user.scopeRevision!==undefined)ensure(typeof user.scopeRevision==='string'&&/^[a-f0-9]{64}$/.test(user.scopeRevision));
  const timeZone=string(shop.timeZone);
  try{new Intl.DateTimeFormat('zh-CN',{timeZone});}catch{throw new ApiError('format');}
  return {id:id(user.id),name:string(user.name),grants:unique(user.grants.map(string)),
    ...(user.scopeRevision?{scopeRevision:user.scopeRevision}:{}),
    stationIds:user.stationIds===null?null:unique(user.stationIds.map(id)),
    workshop:{id:id(shop.id),name:string(shop.name),timeZone,businessDate:date(shop.businessDate)}};
}

function envelope(data,person){
  if(id(object(data).workshopId)!==person.workshop.id)throw new ApiError('forbidden');
  return {asOf:instant(data.asOf)};
}
export function collection(data,person,parse){
  const base=envelope(data,person);
  const items=records(data.items,row=>parse(row,person));
  ensure(data.nextCursor===null||typeof data.nextCursor==='string');
  const nextCursor=optional(data.nextCursor);
  const total=count(data.total);
  ensure(total>=items.length&&(!nextCursor||items.length>0));
  return {...base,items,total,nextCursor,snapshotId:id(data.snapshotId)};
}
export function detail(data,person,expected,parse){
  const base=envelope(data,person);
  const item=parse(object(data.item),person);
  ensure(expected===item.id);
  return {...base,item};
}

export function station(row,person){
  const quality=enumeration(captureStates,row.quality);
  const capturedAt=optional(row.capturedAt,instant);
  if(row.quality==='valid')ensure(capturedAt&&row.state!=='unknown');
  return {id:stationId(row.id,person),code:string(row.code),name:string(row.name),
    state:enumeration(stationStates,row.state),quality,capturedAt,live:row.quality==='valid'};
}
export function task(row,person){
  const quantity=count(row.quantity);
  ensure(quantity>0);
  return {id:id(row.id),name:string(row.name),stationId:stationId(row.stationId,person),
    stationCode:string(row.stationCode),orderId:id(row.orderId),orderNo:string(row.orderNo),
    batchId:id(row.batchId),batchNo:string(row.batchNo),state:enumeration(taskStates,row.state),
    operator:optional(row.operator),quantity,done:count(row.done,quantity)};
}
export function product(row){
  return {id:id(row.id),name:string(row.name),code:string(row.code),material:optional(row.material),
    versions:records(row.versions,v=>({id:id(v.id),version:string(v.version),state:enumeration(versionStates,v.state)}))};
}
export function version(row,person){
  return {id:id(row.id),productId:id(row.productId),productName:string(row.productName),version:string(row.version),
    state:enumeration(versionStates,row.state),operations:records(row.operations,op=>({
      id:id(op.id),name:string(op.name),stationId:stationId(op.stationId,person),stationCode:string(op.stationCode)
    })),files:records(row.files,f=>({id:id(f.id),name:string(f.name),version:string(f.version)}))};
}

export function summary(data,person){
  const base=envelope(data,person);
  const total=count(data.total),scopeCount=count(data.scopeCount,total);
  const counts=object(data.counts);
  return {...base,total,scopeCount,snapshotId:id(data.snapshotId),
    counts:Object.fromEntries(metrics.map(key=>[key,count(counts[key],scopeCount)])),
    customers:records(data.customers,c=>({id:id(c.id),name:string(c.name)}))};
}

export function orderRow(row,person){
  ensure(stages.some(stage=>stage.id===row.stage));
  const quantity=count(row.quantity);
  ensure(quantity>0);
  const stationCodes=records(row.stations,s=>({id:stationId(s.id,person),code:string(s.code)})).map(s=>s.code);
  const risks=list(row.risks,risk=>{
    const exception=exceptionCodes.includes(risk.code);
    ensure(exception||dueCodes.includes(risk.code));
    return {code:risk.code,label:string(risk.label),type:exception?'exception':'due',
      tone:exception||risk.code==='overdue'?'danger':'warn'};
  });
  const schedule=object(row.schedule??{});
  const order={id:id(row.id),number:string(row.orderNo),name:string(row.productName),
    customerId:id(object(row.customer).id),customer:string(row.customer.name),quantity,
    state:enumeration(orderStates,row.state),good:count(row.good,quantity),shipped:count(row.shipped,quantity),
    due:optional(row.due,date),deliveredOn:optional(row.deliveredOn,date),processVersion:optional(row.processVersion),
    stationCodes,schedule:Object.fromEntries(['planStart','planEnd','actualStart','actualEnd','forecast']
      .map(key=>[key,optional(schedule[key],date)]))};
  const dates=orderDates(order);
  dates.registered=dateIndex(optional(row.registeredOn,date));
  return {id:order.id,order,stage:row.stage,dates,risks,running:row.state==='inProgress'};
}

function amounts(line){
  const quantity=count(line.quantity),good=count(line.good,quantity);
  ensure(quantity>0);
  const frozen=count(line.frozen,good),released=count(line.released,good-frozen);
  const shipped=count(line.shipped,quantity);
  return {quantity,good,frozen,hold:count(line.hold,quantity-good),released,shipped,
    available:count(line.available,Math.max(0,released-shipped))};
}
export function orderDetail(row,person){
  const record=orderRow(row,person);
  const items=records(row.items,item=>{
    const batches=records(item.batches,batch=>({
      id:id(batch.id),number:string(batch.batchNo),...amounts(batch),
      packageId:person.grants.includes('packages.read')?optional(batch.packageId,id):null,
      drawing:optional(batch.drawing),packageCode:optional(batch.packageCode),
      tasks:records(batch.tasks,entry=>({id:id(entry.id),name:string(entry.name),
        state:enumeration(taskStates,entry.state),stationId:stationId(entry.stationId,person),
        stationCode:string(entry.stationCode),done:count(entry.done,batch.quantity)}))
    }));
    ensure(batches.reduce((sum,b)=>sum+b.quantity,0)<=item.quantity);
    return {id:id(item.id),name:string(item.productName),productId:id(item.productId),
      versionId:optional(item.versionId,id),version:optional(item.version),...amounts(item),batches};
  });
  for(const key of ['quantity','good','shipped'])ensure(items.reduce((n,item)=>n+item[key],0)===record.order[key]);
  return {...record,revision:string(row.revision),items};
}
