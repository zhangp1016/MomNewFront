import {readOriginal,receiveDrawing} from '../../src/engineering/documents.js';
import {createPlan,attach} from '../../src/engineering/routes.js';
import {emptyEngineering} from '../../src/engineering/store.js';
import {demoProfile} from '../../src/services/access.js';

export const technician=demoProfile('technician'),reviewer=demoProfile('reviewer'),quality=demoProfile('quality');
export const valve={id:'PR-002',code:'VLV-2040',name:'液压阀块',material:'铝合金'};
export const sampleFile=(name)=>readOriginal(new File(['样件 '+name],name+'.txt'));
export const receive=async(state,version)=>receiveDrawing(state,{productId:valve.id,customer:'恒越传动',
  drawingNo:'KH-042',version,source:'客户来图'},await sampleFile('KH-042-'+version),technician).revision;
export const supply=async(state,plan,i,kind,version)=>attach(state,plan.id,{
  kind,version,operationId:plan.operations[i].operationId,number:kind,source:'内部编制'
},await sampleFile(kind+'-'+version),technician);
export async function prepare(complete=true){
  const state=emptyEngineering();
  const drawing=await receive(state,'B');
  const plan=createPlan(state,{productId:valve.id,drawingId:drawing.id,
    note:'来图审核',scope:'指定图版',title:'标准方案',route:'A.1',material:'铝合金'},technician);
  if(complete){
    await supply(state,plan,0,'program','V3');
    await supply(state,plan,0,'fixture','J1');
    await supply(state,plan,1,'inspection','Q1');
  }
  return {state,plan};
}

import {machines} from '../../src/data.js';
import {submitPlan,reviewPlan,prepareCard} from '../../src/engineering/approval.js';
export const submit=async(state,plan,options={})=>submitPlan(state,plan.id,await prepareCard(plan),technician,machines,options);
export const decide=(state,sub,action='both',actor=reviewer,note='样件复核通过')=>reviewPlan(state,sub.id,action,note,actor,machines);
export async function released(){
  const {state,plan}=await prepare();
  const p1=decide(state,await submit(state,plan));
  return {state,plan,p1};
}
export async function revise(state,base,drawing,route){
  const rev=drawing===base.drawing?{id:base.drawingId}:await receive(state,drawing);
  return createPlan(state,{productId:valve.id,drawingId:rev.id,basisId:base.id,
    note:'客户指定版次',scope:'指定图版',title:base.title,route,material:base.material},technician);
}
export async function releaseC(state,p1){
  const change=await revise(state,p1,'C','A.2');
  await supply(state,change,0,'program','V4');
  await supply(state,change,1,'inspection','Q2');
  const sub=await submit(state,change);
  decide(state,sub,'cosign',quality);
  return decide(state,sub);
}
export async function optimize(state,p2){
  const change=await revise(state,p2,'C','A.2');
  await supply(state,change,0,'program','V5');
  return decide(state,await submit(state,change));
}

import {projectOrders,splitItem,dispatchBatch,requestedDrawing,proposeItem} from '../../src/engineering/batches.js';
import {updateBatchTask} from '../../src/order-fulfillment.js';
export const planner=demoProfile('planner');
export function planOrder(state,p){
  const requirement=requestedDrawing(state,p.productId,p.customer,p.drawingId);
  const raw=proposeItem(state,{id:'L1',name:'液压阀块',productId:p.productId,quantity:80,batches:[]},requirement,p.id,machines);
  return {id:'MO-0255',customer:p.customer,customerNumber:'SO-080',due:'2027-01-26',lifecycle:'已登记',
    items:[splitItem(raw,'30,50')],history:[]};
}
export const see=(state,order,access={read:true,download:true})=>projectOrders([order],state,[valve],access,machines)[0];
export function sendBatch(state,order,i,pkg,current=[]){
  const item=order.items[0];
  order.items[0]=dispatchBatch(state,item,item.batches[i].id,pkg.id,current,machines,planner);
  return order.items[0].batches[i];
}
export function finish(order,i,step,held=0){
  const batch=order.items[0].batches[i],operation=batch.operations[step];
  const actor={actor:step?'陈师傅':'王师傅',time:'2026-12-16 13:00:00'};
  const started=updateBatchTask(batch,step,operation.state,0,()=>false,null,actor);
  const updated=updateBatchTask(started,step,'执行中',0,()=>false,
    {quantity:batch.quantity,held,recordedAt:Date.now(),time:actor.time},actor);
  order.items[0].batches[i]=updated;
  return updated;
}

import {confirmImpact} from '../../src/engineering/changes.js';
export function approveScope(state,order,p2,actions=['keep','change']){
  const item=order.items[0];
  order.items[0]=confirmImpact(state,item,{drawingId:p2.drawingId,choices:Object.fromEntries(item.batches.map((b,i)=>[b.id,actions[i]])),
    evidence:'客户确认函 EC-042',note:'确认批次用版'},planner);
}
export async function mixed(held=0){
  const {state,p1}=await released();
  const order=planOrder(state,p1);
  sendBatch(state,order,0,p1);finish(order,0,0);
  const p2=await releaseC(state,p1);
  approveScope(state,order,p2);
  sendBatch(state,order,1,p2);
  finish(order,0,1);finish(order,1,0);finish(order,1,1,held);
  return {state,order,p1,p2};
}
