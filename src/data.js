import {sampleDay} from './order-timeline.js';
import { localStore,pilot } from './services/local-store.js';
import { summarizeItems } from './order-items.js';
import { occupiesStation } from './order-fulfillment.js';

export const machines = [
  {id:'CNC-01',name:'立式加工中心',kind:'mill',x:-6.4,z:6,runtime:'待机'},
  {id:'CNC-02',name:'立式加工中心',kind:'mill',x:-6.4,z:-.5,runtime:'运行'},
  {id:'CNC-04',name:'立式加工中心',kind:'mill',x:-6.4,z:-6.5,runtime:'告警'},
  {id:'CNC-05',name:'数控车床',kind:'lathe',x:6.4,z:6,runtime:'待机'},
  {id:'CNC-03',name:'数控车床',kind:'lathe',x:6.4,z:-.5,runtime:'未采集'},
  {id:'QC-01',name:'终检工位',kind:'qc',x:6.4,z:-6.5,runtime:'人工工位'}
];
export const orders = [
  {id:'MO-0248',name:'精密轴承座',customer:'启航精密',quantity:100,good:60,due:'2026-11-30',schedule:{planStart:'2026-11-24',planEnd:'2026-11-29',actualStart:'2026-11-25'},batch:20,operations:[
    {name:'粗加工',machine:'CNC-01',state:'已完成',done:100},
    {name:'精车',machine:'CNC-03',state:'执行中',done:80},
    {name:'终检',machine:'QC-01',state:'待领',done:60}
  ]},
  {id:'MO-0249',name:'液压阀块',customer:'恒越传动',quantity:80,good:32,due:'2026-12-02',schedule:{planStart:'2026-11-28',planEnd:'2026-12-01',actualStart:'2026-11-29',forecast:'2026-12-05'},operations:[
    {name:'铣削',machine:'CNC-02',state:'执行中',done:48},
    {name:'终检',state:'待安排',done:32}
  ]},
  {id:'MO-0250',name:'安装连接板',customer:'启航精密',quantity:60,good:18,due:'2026-11-28',schedule:{planStart:'2026-11-22',planEnd:'2026-11-27',actualStart:'2026-11-24'},operations:[
    {name:'钻孔',machine:'CNC-04',state:'异常',done:24,note:'换刀后首件待确认'},
    {name:'终检',state:'待安排',done:18}
  ]},
  {id:'MO-0251',name:'定位轴套',customer:'恒越传动',quantity:40,good:0,due:'2026-12-04',schedule:{planStart:'2026-12-02',planEnd:'2026-12-04'},operations:[
    {name:'车削',state:'待安排',done:0},
    {name:'终检',state:'待安排',done:0}
  ]}
].map((order,index)=>({...order,productId:'PR-00'+(index+1),due:sampleDay(order.due),
  schedule:Object.fromEntries(Object.entries(order.schedule).map(([key,day])=>[key,sampleDay(day)]))}));
export const demoOrder = orders[0];
export function readReport(){
  return localStore.read('report',()=>({phase:'ready'}),data=>
    ['ready','claimed'].includes(data?.phase)||data?.phase==='reported'&&Number.isInteger(data.good)&&
    Number.isInteger(data.hold)&&data.good>=0&&data.hold>=0&&data.good+data.hold===demoOrder.batch);
}
export function persistReport(report){localStore.write('report',report,'orders');}
export function snapshot(report,custom=[]){
  const reported=report.phase==='reported';
  return [...(pilot?[]:orders),...custom].map(order=>{
    if(order.items) return summarizeItems(order);
    const demo=order===demoOrder;
    const good=order.good+(demo&&reported?report.good:0);
    const hold=demo&&reported?report.hold:0;
    const operations=order.operations.map(operation=>{
      if(!demo||operation.machine!=='QC-01') return operation;
      if(reported) return {...operation,done:operation.done+demoOrder.batch,state:hold?'待判定':'已完成',operator:report.operator,startedAt:report.startedAt};
      return {...operation,state:report.phase==='claimed'?'执行中':'待领',operator:report.operator,startedAt:report.startedAt};
    });
    const state=order.lifecycle&&order.lifecycle!=='已发布'?order.lifecycle:operations.some(op=>op.state==='异常')?'受阻':hold?'待判定':good===order.quantity?'已完成':
      (good>0||operations.some(op=>op.done>0||['执行中','异常','待判定','已完成'].includes(op.state)))?'生产中':'待开工';
    const reports=demo&&reported?[{
      time:report.time,recordedAt:report.recordedAt,operation:'终检',machine:'QC-01',operator:report.operator,quantity:demoOrder.batch,hold
    }]:order.reports;
    const history=demo&&reported&&report.time?[...(order.history??[]),{
      time:report.time,action:'终检报工',note:report.good+' 件合格 · '+hold+' 件待判定'
    }]:order.history;
    return {...order,good,hold,state,operations,history,reports,percent:Math.round(good/order.quantity*100)};
  });
}
export function assignment(machineId,current){
  let completed;
  for(const order of current){
    if(!order.items&&order.lifecycle&&order.lifecycle!=='已发布') continue;
    for(const operation of order.operations){
      if(operation.machine!==machineId||['待流转','待安排','待发布'].includes(operation.state)) continue;
      if(occupiesStation(operation)) return {order,operation};
      if(operation.state==='已完成') completed??={order,operation};
    }
  }
  return completed??{};
}
