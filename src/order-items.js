import { qualitySummary } from './quality-release.js';

export const orderItems=order=>order.items??[order];

// The snapshot already flattens released batches. Their parent order stays registered.
export function linkedStations(order){
  if(!order||!order.items&&order.lifecycle&&order.lifecycle!=='已发布')return [];
  const ids=(order.operations??[]).filter(op=>op.machine&&!['待流转','待发布'].includes(op.state)).map(op=>op.machine);
  return [...new Set(ids)];
}

export function itemPhase(item){
  const batches=item.batches;
  if(!item.processVersionId) return 'prepare';
  if(batches.length&&batches.every(batch=>batch.good===batch.quantity)) return 'complete';
  if(batches.some(batch=>batch.hold||batch.operations.some(op=>['执行中','异常','待判定'].includes(op.state)||op.done>0))) return 'production';
  return 'arrange';
}

export function summarizeItems(order){
  const sum=(records,key)=>records.reduce((total,record)=>total+record[key],0);
  const items=order.items.map(item=>({...item,good:sum(item.batches,'good')}));
  const quantity=sum(items,'quantity');
  const good=sum(items,'good');
  const hold=items.reduce((count,item)=>count+item.batches.reduce((total,batch)=>total+(batch.hold??0),0),0);
  const operations=items.flatMap(item=>item.batches.filter(batch=>batch.released).flatMap(batch=>
    batch.operations.map((op,step)=>({...op,step,batchId:batch.id,batchNumber:batch.number,batchQuantity:batch.quantity,itemId:item.id,productName:item.name}))));
  const phase=order.lifecycle==='草稿'?'register':items.every(item=>itemPhase(item)==='complete')?'complete':
    items.some(item=>item.good>0||itemPhase(item)==='production')?'production':
    items.some(item=>itemPhase(item)==='prepare')?'prepare':'arrange';
  const quality=qualitySummary({...order,items,hold});
  const state=operations.some(op=>op.state==='异常')?'受阻':
    (hold||quality.reviews||operations.some(op=>op.state==='待判定'))?'待判定':{register:'草稿',complete:'已完成',production:'生产中',prepare:'已登记',arrange:items.some(item=>item.batches.some(batch=>batch.released))?'待开工':'已登记'}[phase];
  return {...order,items,name:items.length===1?items[0].name:items[0].name+' 等 '+items.length+' 项',
    good,quantity,hold,quality,percent:Math.round(good/quantity*100),operations,state,phase};
}
