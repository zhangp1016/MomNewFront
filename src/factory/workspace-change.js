// File access follows task assignment and completion. The server rechecks the
// full scope on every request including the fresh workspace. These checks only
// decide whether it is safe to reuse navigation and unsaved input in this tab.
const ordered=xs=>xs==null?null:[...xs].sort();
function access(person,data){
  const f=data.factory;
  return JSON.stringify([
    person.id,person.workshop.id,ordered(person.grants),ordered(person.stationIds),
    f.areaId,f.factoryWide,f.areaFull,ordered(f.roles),
    (f.areaAccess||[]).map(a=>[a.areaId,a.full,ordered(a.grants),ordered(a.roles)])
      .sort(([a],[b])=>a.localeCompare(b))
  ]);
}
export const sameWorkspace=(p,d,next,state)=>access(p,d)===access(next,state);

export function changeNotice(before,after){
  const tasks=new Map((before.tasks||[]).map(t=>[t.id,t]));
  let changed=0;
  for(const t of after.tasks||[]){
    const old=tasks.get(t.id);
    if(!old||['state','done','operatorId','firstArticle','technicalHold'].some(k=>t[k]!==old[k]))changed++;
    tasks.delete(t.id);
  }
  const total=changed+tasks.size;
  return total?total+' 道工序有变化，已同步任务和可用资料。':'已重新核对可见记录与资料权限。';
}

export function checkSelection(s,data){
  const rows={tasks:data.tasks,orders:data.orders,transfers:data.transfers,workshop:data.stations,
    monitor:data.stations,quality:[...(data.inspections||[]).map(x=>x.batch),...(data.orders||[])
      .flatMap(o=>o.items?.flatMap(i=>i.batches)||[])]};
  const has=(list,id)=>list?.some(item=>item.id===id);
  if(s.taskId&&!has(data.tasks,s.taskId))s.taskId='';
  if(s.taskStation&&!has(data.stations,s.taskStation))s.taskStation='';
  if(!s.id||!Object.hasOwn(rows,s.view)||has(rows[s.view],s.id))return true;
  Object.assign(s,{id:'',full:'',sub:'',origin:null,returnTo:null,bookBack:null,routeBatch:''});
  if(s.view==='monitor')Object.assign(s,{view:'workshop',monitor:null});
  return false;
}
