import {orderStage,orderDates,orderRisks,localDay} from '../order-timeline.js';
import {qualityTasks} from './quality-tasks.js';

export const orderStates={
  registered:'已登记',draft:'草稿',pendingApproval:'待审核',approved:'已审核',returned:'已退回',
  ready:'待开工',inProgress:'生产中',blocked:'受阻',pendingInspection:'待判定',completed:'已完成',delivered:'已交付'
};
export const metrics=['open','prepare','due','exception','complete'];
export function matchesMetric(row,metric){
  if(metric==='all') return true;
  if(metric==='open') return row.stage!=='delivered';
  if(metric==='prepare'&&row.order.items) return row.order.items.some(item=>!item.processVersionId);
  if(metric==='due'||metric==='exception') return row.risks.some(risk=>risk.type===metric);
  return row.stage===metric;
}

// The metric is a drill-down. Counts always describe the same underlying scope.
export function queryOrders(orders,{filter,stageFilter,metric,customer,orderSort}){
  const today=localDay();
  const rows=orders.map(order=>{
    const stage=orderStage(order);
    const dates=orderDates(order);
    return {order,stage,dates,risks:orderRisks(order,stage,dates,today)};
  });
  const scope=rows.filter(row=>
    (filter==='全部'||(filter==='异常订单'?matchesMetric(row,'exception'):filter==='已交付'?row.stage==='delivered':row.order.state===filter))&&
    (stageFilter==='all'||row.stage===stageFilter)&&(!customer||row.order.customer===customer));
  const visible=scope.filter(row=>matchesMetric(row,metric))
    .sort((a,b)=>orderSort==='due'
      ?(a.dates.due??Infinity)-(b.dates.due??Infinity)||a.order.id.localeCompare(b.order.id)
      :b.order.id.localeCompare(a.order.id));
  const customers=[...new Set(orders.map(order=>order.customer))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const counts=Object.fromEntries(metrics.map(id=>[id,scope.filter(row=>matchesMetric(row,id)).length]));
  return {today,visible,counts,total:rows.length,matched:visible.length,scopeCount:scope.length,
    customers:customers.map(name=>({id:name,name})),qualityCount:qualityTasks(orders).length};
}
