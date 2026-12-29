export {pageOf} from './list-pages.js';

// A workspace revision owns its index and its detail cache. No data survives
// changing the account, the authorised area or the revision.
const indexes=new WeakMap();
export function prepareIndex(data){
  if(!data.productionIndex)return data;
  const tasks=new Map(data.tasks?.map(t=>[t.id,t]));
  const owners=new Map();
  for(const task of tasks.values()){
    owners.set(task.id,task.orderId);
    owners.set(task.batchId,task.orderId);
  }
  for(const o of data.orders||[]){
    owners.set(o.id,o.id);
    for(const item of o.items||[])for(const b of item.batches){
      owners.set(b.id,o.id);
      if(b.taskKeys)b.tasks=b.taskKeys.map(id=>tasks.get(id));
    }
  }
  indexes.set(data,{owners,loaded:new Set(),loading:false});
  return data;
}

function mergePage(d,page){
  for(const key of ['orders','tasks','inspections','transfers']){
    if(!page[key]?.length||!d[key])continue;
    const id=row=>key==='inspections'?row.batch.id:row.id;
    const loaded=new Map(page[key].map(row=>[id(row),row]));
    for(const row of d[key]){
      const fresh=loaded.get(id(row));
      if(fresh)Object.assign(row,fresh);
    }
  }
}

// The station index only contains the last record of each operation. Read older
// receipts in bounded groups, led by the selected order. Keep all results in the
// revision-scoped cache that already serves order and task drawers.
export function stationHistory({d,s},focus=s.taskId){
  const index=indexes.get(d),m=s.monitor;
  if(!index||s.view!=='monitor'||!m)return null;
  const list=(d.tasks||[]).filter(t=>t.stationId===s.id);
  const ordered=list.slice().sort((a,b)=>(b.records?.[0]?.at||'').localeCompare(a.records?.[0]?.at||''));
  const orders=[...new Set([index.owners.get(focus),...ordered.map(t=>t.orderId)].filter(Boolean))];
  const wanted=orders.slice(0,m.batchOnly&&index.owners.get(focus)?1:12+(m.extraOrders||0));
  const missing=wanted.filter(id=>!index.loaded.has(id));
  const visible=new Set(wanted);
  return {missing,more:orders.length-wanted.length,count:wanted.length,
    jobs:list.filter(t=>visible.has(t.orderId)&&index.loaded.has(t.orderId))};
}

export function loadPage({d,s},stationTask,fetchPage,update,fail){
  const index=indexes.get(d);
  if(!index)return false;
  const focus=['orders','quality','tasks'].includes(s.view)?index.owners.get(s.id):index.owners.get(stationTask);
  // The index already contains everything used by lists and counters. Load originals,
  // usage and vouchers only after a deliberate selection, even while paging or searching.
  const m=s.monitor;
  const archive=s.view==='monitor'&&(m?.tab==='tools'||m?.tab==='events'&&['quality','runtime'].includes(m.filter))?
    stationHistory({d,s},stationTask):null;
  const orderIds=[...new Set([focus,...(archive?.missing||[])])].filter(id=>id&&!index.loaded.has(id)).slice(0,36);
  if(!orderIds.length)return false;
  if(!index.loading){
    index.loading=true;
    fetchPage({revision:d.revision,orderIds}).then(page=>{
      if(page.revision!==d.revision)throw new Error('订单已更新，请刷新。');
      mergePage(d,page);
      orderIds.forEach(id=>index.loaded.add(id));
      index.loading=false;
      update();
    }).catch(error=>{index.loading=false;fail(error);});
  }
  return true;
}
