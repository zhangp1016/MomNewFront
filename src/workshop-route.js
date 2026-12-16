// An order can contain several independently released routes. Never connect steps
// across two batches or infer the position of a batch from the machine runtime.
export function orderRoutes(order,machines){
  if(!order||(!order.items&&order.lifecycle&&order.lifecycle!=='已发布'))return [];
  const groups=new Map();
  const available=new Set(machines.map(m=>m.id));
  for(const op of order.operations??[]){
    const key=JSON.stringify([op.itemId??null,op.batchId??null]);
    if(!groups.has(key))groups.set(key,{
      key,orderId:order.id,product:op.productName??order.name,batch:op.batchId,
      quantity:op.batchQuantity??order.quantity,steps:[]
    });
    const route=groups.get(key);
    route.steps.push({...op,index:route.steps.length+1,placed:available.has(op.machine),
      tone:['异常','待判定'].includes(op.state)?'alert':op.state==='已完成'?'done':op.state==='执行中'?'active':'next'});
  }
  return [...groups.values()].map(route=>({
    ...route,ids:[...new Set(route.steps.filter(op=>op.placed).map(op=>op.machine))]
  })).filter(route=>route.ids.length);
}

export function routeSegments(route,layout){
  if(!route)return [];
  const items=new Map(layout.map(item=>[item.id,item]));
  const segments=[];
  for(let i=1;i<route.steps.length;i++){
    const a=route.steps[i-1],b=route.steps[i];
    if(!a.placed||!b.placed||a.machine===b.machine)continue;
    const from=items.get(a.machine),to=items.get(b.machine);
    if(!from||!to||Math.hypot(from.x-to.x,from.z-to.z)<.65)continue;
    const sameBank=from.x*to.x>0;
    const middle=sameBank?Math.sign(from.x)*Math.max(0,Math.min(Math.abs(from.x),Math.abs(to.x))-2.6):0;
    const points=Math.abs(to.z-from.z)<.02?[[from.x,from.z],[to.x,to.z]]:
      [[from.x,from.z],[middle,from.z],[middle,to.z],[to.x,to.z]]
      .filter(([x,z],n,list)=>!n||Math.hypot(x-list[n-1][0],z-list[n-1][1])>.02);
    const tone=a.tone==='alert'||b.tone==='alert'?'alert':b.tone;
    segments.push({points,tone});
  }
  return segments;
}
