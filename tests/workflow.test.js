import test from 'node:test';
import assert from 'node:assert/strict';
import {transition,loadVersions, processTemplate, processTransition, bindItemVersion, planItemBatches, releaseItemBatch} from '../src/workflow.js';
import {availableAt, updateBatchTask, resolveInspection, deliveryRecord, deliveryStatus} from '../src/order-fulfillment.js';
import {inspectionReports,saveInspectionDetails} from '../src/inspection-records.js';
import {linkedStations,summarizeItems} from '../src/order-items.js';
import {dateIndex,orderDates,orderRisks,orderStage} from '../src/order-timeline.js';
import {assignment, snapshot} from '../src/data.js';
import {validOrders} from '../src/services/records.js';

const sample=loadVersions().find(v=>v.name==='安装连接板');
const draft={...processTemplate(sample,sample.name,[sample],{copyFiles:true}),id:'pv',lifecycle:'草稿',history:[]};
const version=processTransition(processTransition(processTransition(draft,'submit'),'approve','通过'),'publish');
const item=bindItemVersion({id:'part',name:sample.name,quantity:6,batches:[]},version);
const planned=planItemBatches(item,'4,2');
const first=releaseItemBatch(planned,planned.batches[0].id,[]).batches[0];
const work=(batch,index,quantity,held=0)=>{
  const op=batch.operations[index];
  return updateBatchTask(batch,index,op.state,op.done,()=>false,
    quantity===undefined?null:{quantity,held,time:'2025-01-02'},{actor:'操作员',time:'2025-01-02'});
};

test('工艺草稿检查、退回、审核与发布，绑定时保留版本快照',()=>{
  assert.throws(()=>processTransition({...draft,files:[]},'submit'),/图纸资料/);
  const pending=processTransition(draft,'submit');
  assert.throws(()=>processTransition(pending,'reject','  '),/退回原因/);
  assert.equal(processTransition(pending,'reject','缺图').lifecycle,'已退回');
  assert.equal(version.lifecycle,'已发布');
  assert.throws(()=>bindItemVersion(item,pending),/已发布/);
  assert.equal(item.processVersion,'A.2');
  assert.notEqual(item.operations[0],version.operations[0]);
  assert.notEqual(item.files[0],version.files[0]);
  assert.equal(sample.version,'A.1');
});

test('批次下达检查工位占用，禁止重复下达或重分已下达的数量',()=>{
  assert.throws(()=>planItemBatches(item,'3,4'),/合计/);
  const occupied=releaseItemBatch(planned,first.id,snapshot({phase:'ready'}));
  assert.equal(occupied.batches[0].operations[0].state,'待安排');
  assert.equal(first.operations[0].state,'待领');
  assert.throws(()=>releaseItemBatch(occupied,first.id,[]),/批次已变化/);
  assert.throws(()=>planItemBatches(occupied,'6'),/锁定/);
  assert.equal(assignment('CNC-04',snapshot({phase:'ready'})).order.id,'MO-0250');
});

test('部分流转、终检退回、复检、分批交付，防止超量与过期提交',()=>{
  let batch=work(first,0);
  assert.throws(()=>work(batch,0,5),/可加工数/);
  assert.throws(()=>work(batch,0,1,1),/末道工序/);
  assert.throws(()=>updateBatchTask(batch,0,'待领',0),/已变化/);
  batch=work(batch,0,2);
  assert.equal(availableAt(batch,1),2);
  batch=work(work(batch,1),1,2,1);
  assert.equal(batch.good,1);
  assert.equal(inspectionReports(batch)[0].pending,1);
  const detail={inspector:'检验员',date:'2025-01-02',sent:2,measurements:[]};
  batch=saveInspectionDetails(batch,1,detail,null,0);
  assert.throws(()=>saveInspectionDetails(batch,1,detail,null,0),/已更新/);
  batch=resolveInspection(batch,1,'recheck',{report:1});
  assert.equal(inspectionReports(batch)[0].pending,0);
  batch=work(batch,0,2);
  batch=work(work(batch,1),1,3);
  assert.equal(batch.good,4);
  assert.equal(batch.rechecks.length,0);
  const rest=releaseItemBatch(planned,planned.batches[1].id,[]).batches[1];
  const second=work(work(work(work(rest,0),0,2),1),1,2);
  const order=summarizeItems({lifecycle:'已登记',items:[{...item,batches:[batch,second]}]});
  assert.equal(orderStage(order),'complete');
  const ship=quantity=>deliveryRecord(order,{quantity,itemId:'part',date:'2025-01-03',reference:'S'});
  Object.assign(order,ship(4));
  assert.equal(deliveryStatus(order)[0].available,2);
  assert.throws(()=>ship(3),/交付数量/);
  Object.assign(order,ship(2));
  assert.equal(orderStage(order),'delivered');
  assert.ok(validOrders([{...order,id:'MO-0532',customer:'验收',due:'2025-01-03'}]));
  assert.equal(orderDates(order).delivered,dateIndex('2025-01-03'));
  assert.deepEqual(orderRisks(order,'delivered',{due:1},10),[]);
});

test('交接只为接班人添加本人任务，工位上的其他订单保持原分派',async()=>{
  const {shopTasks,filterTasks,reportBalance}=await import('../src/shop-tasks.js');
  const {machines,demoOrder}=await import('../src/data.js');
  const asTask=(id,operator)=>({id,name:'零件',lifecycle:'已发布',quantity:6,operations:[
    {name:'检测',state:'执行中',done:0,machine:'CNC-05',operator}
  ]});
  const tasks=shopTasks([asTask('A','王师傅'),asTask('B','张师傅')],new Set(['A','B']),demoOrder,{phase:'ready'});
  assert.equal(filterTasks(tasks,machines,'王师傅','','').visible.length,1);
  assert.equal(filterTasks(tasks,machines,'王师傅','','CNC-05 检测').visible[0].order.id,'A');
  assert.equal(filterTasks(tasks,machines,'张师傅','','').visible.length,2);
  assert.equal(filterTasks(tasks,machines,'陈师傅','','').visible.length,0);
  assert.deepEqual(reportBalance(4,1,6),{accepted:3,pending:1,remaining:2});
  for(const args of [[4,5,6],[0,0,6],[4,-1,6],[7,0,6],[2.3,0,6]]){
    assert.ok(reportBalance(...args).error);
  }
});

test('分批下达后订单可定位，后续工位尚未转入时不展示，旧单遵守同一占用关系',async()=>{
  const {cockpitContext}=await import('../src/order-cockpit.js');
  const source={id:'MO-0300',items:[planned],lifecycle:'已登记'};
  const pending=summarizeItems(source);
  assert.deepEqual(linkedStations(pending),[]);
  assert.equal(cockpitContext(pending).next,'安排并下达生产批次');
  const released=summarizeItems({...source,items:[{...planned,batches:[first,planned.batches[1]]}]});
  const machine=first.operations[0].machine;
  assert.deepEqual(linkedStations(released),[machine]);
  assert.equal(cockpitContext(released).next,'等待工位开工');
  const legacy={id:'MO-0299',lifecycle:'已登记',operations:planned.operations,processVersionId:version.id};
  assert.deepEqual(linkedStations(legacy),[]);
  assert.throws(()=>transition(legacy,'publish','',[released]),/MO-0300/);
  assert.deepEqual(linkedStations(transition(legacy,'publish','',[])),[machine]);
  const waiting=summarizeItems({...source,items:[releaseItemBatch(planned,first.id,[released])]});
  assert.equal(cockpitContext(waiting).next,'等待工位空闲后开工');
  const merged=summarizeItems({...source,items:[releaseItemBatch(released.items[0],planned.batches[1].id,[released])]});
  assert.deepEqual(linkedStations(merged),[machine]);
});
