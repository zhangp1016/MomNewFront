export const stages=[
  {id:'register',label:'订单登记'},
  {id:'prepare',label:'技术准备'},
  {id:'arrange',label:'生产安排'},
  {id:'production',label:'生产执行'},
  {id:'complete',label:'完工待交付'},
  {id:'delivered',label:'交付完成'}
];

export function orderStage(order){
  if(order.items) return order.deliveredOn&&order.phase==='complete'?'delivered':order.phase;
  if(order.lifecycle&&order.lifecycle!=='已发布'){
    if(order.lifecycle==='草稿') return 'register';
    return order.processVersionId?'arrange':'prepare';
  }
  if(order.quantity>0&&order.good>=order.quantity) return order.deliveredOn?'delivered':'complete';
  if(order.state==='待开工') return 'arrange';
  return 'production';
}

const dayMs=86400000;
export function dateIndex(value){
  const match=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/.exec(value??'');
  if(!match) return null;
  const [,year,month,day]=match.map(Number);
  const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day) return null;
  return date.getTime()/dayMs;
}
export function localDay(now=new Date()){
  return Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/dayMs;
}
export function isoDay(day){
  return new Date(day*dayMs).toISOString().slice(0,10);
}

// Shift only the supplied examples. Persisted dates and API dates are absolute.
export function sampleDay(iso,today=localDay()){
  return isoDay(today+dateIndex(iso)-dateIndex('2026-11-30'));
}

export function orderDates(order){
  const history=order.history??[];
  const datesFor=pattern=>history.filter(log=>pattern.test(log.action)).map(log=>dateIndex(log.time)).filter(day=>day!==null);
  const dates=order.schedule??{};
  const actualStart=dateIndex(dates.actualStart)??datesFor(/ · 执行中$/).at(0)??null;
  const lastOperation=datesFor(/ · (执行中|已完成|部分报工)$|预置完工|终检报工/).at(-1)??null;
  const actualEnd=dateIndex(dates.actualEnd)??(order.good>=order.quantity?lastOperation:null);
  return {
    due:dateIndex(order.due),
    registered:datesFor(/^(预置)?登记订单$|^预置订单登记$/).at(0)??null,
    planStart:dateIndex(dates.planStart),
    planEnd:dateIndex(dates.planEnd),
    actualStart,
    actualEnd,
    lastOperation,
    forecast:dateIndex(dates.forecast),
    delivered:dateIndex(order.deliveredOn),
    shipments:[...new Set((order.deliveries??[]).map(entry=>dateIndex(entry.date)).filter(day=>day!==null))]
  };
}

export function orderRisks(order,stage,dates,today){
  const issues=[];
  const operations=order.operations??[];
  if(order.state==='受阻'||operations.some(op=>op.state==='异常')){
    issues.push({label:'生产受阻',tone:'danger',type:'exception',code:'blocked'});
  }
  if(order.hold||operations.some(op=>op.state==='待判定')||(order.state==='待判定'&&!order.quality?.reviews)){
    issues.push({label:'质量待判定',tone:'danger',type:'exception',code:'hold'});
  }
  if(order.quality?.reviews){
    issues.push({label:order.quality.trace?'交付待追溯':'实测待复核',tone:'danger',type:'exception',code:'review'});
  }
  if(stage!=='delivered'&&dates.due!==null){
    if(dates.due<today) issues.push({label:'逾期 '+(today-dates.due)+' 天',tone:'danger',type:'due'});
    else if(dates.forecast!==null&&dates.forecast>dates.due) issues.push({label:'预计延期 '+(dates.forecast-dates.due)+' 天',tone:'warn',type:'due'});
    else if(dates.due-today<=3) issues.push({label:dates.due===today?'今日交期':'临近交期',tone:'warn',type:'due'});
  }
  return issues;
}
