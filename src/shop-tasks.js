import {basisFor} from './engineering/batches.js';
import { availableAt, occupiesStation } from './order-fulfillment.js';
import { dutyOwner, taskOwner } from './shop-duty.js';
import { filesFor, demoProgram } from './workflow.js';


export function shopTasks(current,editableIds,demoOrder,report){
  const tasks=current.flatMap(order=>{
    if(!order.items&&order.lifecycle&&order.lifecycle!=='已发布') return [];
    const lines=order.items??[{...order,batches:[order]}];
    return lines.flatMap(item=>item.batches.filter(batch=>!order.items||batch.released).flatMap(batch=>
      batch.operations.flatMap((op,index)=>{
        if(!op.machine) return [];
        const demo=order.id===demoOrder.id&&op.machine==='QC-01';
        const modern=Boolean(order.items);
        const editable=editableIds.has(order.id)&&(modern||order.lifecycle==='已发布');
        const viewedOp=demo?{...op,operator:report.operator,done:report.phase==='reported'?demoOrder.batch:0}:op;
        const quantity=demo?demoOrder.batch:batch.quantity;
        const available=demo?quantity-viewedOp.done:availableAt(batch,index);
        return [{taskId:op.taskId,key:op.taskId?order.id+':'+op.taskId:[order.id,item.id,batch.id,index].join(':'),order,item,batch,op:viewedOp,index,modern,demo,editable,quantity,
          final:index===batch.operations.length-1,available,
          upstream:demo?quantity:index?batch.operations[index-1].done:quantity}];
      })));
  });
  const occupied=new Map();
  for(const task of tasks){
    if(occupiesStation({...task.op,batchId:task.modern?task.batch.id:undefined})&&!occupied.has(task.op.machine)){
      occupied.set(task.op.machine,task);
    }
  }
  return tasks.map(task=>{
    const {op,demo,editable,available}=task;
    const blocker=occupied.get(op.machine);
    const busy=blocker&&blocker!==task;
    const state=demo?{ready:'待领',claimed:'执行中',reported:report.hold?'待判定':'已完成'}[report.phase]:op.state;
    if(task.batch.technicalHold&&state!=='已完成')return {...task,state,group:'waiting',reason:task.batch.technicalHold,statusLabel:'技术暂停'};
    if(state==='执行中') return {...task,state,group:'active'};
    if(state==='已完成') return {...task,state,group:'done'};
    if((editable||demo)&&['待领','待安排'].includes(state)&&available>0&&!busy) return {...task,state,group:'ready'};
    const reason=state==='待判定'?'等待质量判定':state==='异常'?op.note??'工序异常待处理':
      ['待流转','待发布'].includes(state)||!available?'上道工序暂未转入':
      busy?'工位占用 · '+blocker.order.id+' · '+blocker.op.name:
      !editable&&!demo?'预置任务，仅供查看':'等待安排';
    return {...task,state,group:'waiting',reason,statusLabel:busy&&state==='待安排'&&available>0?'工位占用':undefined};
  });
}

// Resolve a historical assignment unambiguously, including repeated operations
// on the same station. An old snapshot must never fall through to the next job.
export function matchingTask(tasks,deviceId,record){
  const {order,operation,batchId,routeIndex}=record??{};
  if(!order?.id||!operation||operation.machine!==deviceId)return null;
  if(operation.taskId)return tasks.find(t=>t.op.taskId===operation.taskId&&t.order.id===order.id&&t.op.machine===deviceId&&
    (!record.packageId||t.batch.packageId===record.packageId)&&(!batchId||batchId===t.batch.id))??null;
  const matches=tasks.filter(t=>t.order.id===order.id&&t.op.machine===deviceId&&t.op.name===operation.name&&
    (!t.modern||t.item.id===operation.itemId&&t.batch.id===batchId)&&
    (routeIndex==null||t.index===routeIndex));
  return matches.length===1?matches[0]:null;
}

export function workFiles(task){
  const {op,item,order,index,modern}=task;
  const basis=basisFor(item,task.batch,op);
  if(!basis.legacy)return basis.files;
  const source=modern?item:order;
  const program=op.program??(!modern&&['MO-0248','MO-0249','MO-0250'].includes(order.id)?demoProgram(order.id,index):null);
  return filesFor(source).filter(file=>file.kind!=='program'||(program&&program.name===file.name&&program.version===file.version));
}

export function filterTasks(tasks,machines,actor,station,query){
  const assigned=tasks.filter(task=>dutyOwner(task.op.machine)===actor||taskOwner(task.op)===actor);
  const ids=new Set(assigned.map(task=>task.op.machine));
  const stations=machines.filter(m=>dutyOwner(m.id)===actor||ids.has(m.id));
  const terms=query.trim().toLowerCase().split(/\s+/);
  const visible=assigned.filter(({op,order,item,modern,batch})=>{
    if(station&&op.machine!==station)return false;
    const text=[order.id,order.customerNumber,item.name,batch.lock?.code,batch.lock?.drawing,op.name,modern?'批次'+batch.number:'',op.machine].join(' ').toLowerCase();
    return terms.every(term=>text.includes(term));
  });
  return {stations,visible};
}

export function reportBalance(quantity,held,available){
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>available)return {error:'本次报工数量应在 1 至 '+available+' 件之间'};
  if(!Number.isSafeInteger(held)||held<0||held>quantity)return {error:'待判定数量应在 0 至 '+quantity+' 件之间'};
  return {accepted:quantity-held,pending:held,remaining:available-quantity};
}
