import test from 'node:test';
import assert from 'node:assert/strict';
import {batchRelease,reviewQuality} from '../src/quality-release.js';
import {saveInspectionDetails} from '../src/inspection-records.js';
import {deliveryStatus,deliveryRecord,updateBatchTask} from '../src/order-fulfillment.js';
import {orderRisks,orderStage} from '../src/order-timeline.js';
import {summarizeItems} from '../src/order-items.js';
import {validOrders} from '../src/services/records.js';

const day='2026-01-01';
const made=(id='b1')=>({id,number:id==='b1'?1:2,released:true,quantity:4,good:4,
  operations:[{name:'终检',machine:'QC-01',state:'已完成',done:4}],
  reports:[{quantity:4,hold:0,operation:'终检',machine:'QC-01',inspection:true}]});
const order=(...batches)=>summarizeItems({id:'MO-0255',customer:'验收厂',due:day,lifecycle:'已登记',
  items:[{id:'p',name:'零件',quantity:batches.length*4,batches,processVersionId:'p1'}]});
const save=(batch,...serials)=>saveInspectionDetails(batch,0,{inspector:'检验员',date:day,sent:4,
  measurements:serials.map(serial=>({serial,item:'外观',requirement:'完好',actual:'划痕',result:'不合格'}))},
  null,batch.reports[0].details?.revision??0);
const ship=(o,quantity)=>({...o,...deliveryRecord(o,{itemId:'p',quantity,date:day})});
const review=(o,extra={})=>reviewQuality(o,'p','b1',{decision:'release',
  revision:batchRelease(o.items[0].batches[0]).revision,actor:'复核员',reason:'已复核',time:day,...extra});

test('同一单件的多个不合格项只冻结一次，编辑或删除行不会静默放行',()=>{
  const batch=save(made(),' A ','A');
  const o=order(batch);
  assert.deepEqual(o.quality,{frozen:1,reviews:1,trace:0,pending:1});
  assert.equal(deliveryStatus(o)[0].available,3);
  assert.throws(()=>ship(o,4),/已放行/);
  const partial=summarizeItems(ship(o,3));
  assert.equal(partial.quality.trace,0);
  assert.equal(deliveryStatus(partial)[0].available,0);
  assert.equal(review(partial).qualityReviews[0].quantity,0);
  const revised=order(save(batch));
  assert.equal(deliveryStatus(revised)[0].available,3);
  assert.throws(()=>review(revised,{revision:'0.1'}),/已变化/);
  assert.throws(()=>review(revised,{actor:''}),/复核人/);
  const updated=review(revised);
  assert.equal(updated.qualityReviews[0].sources[0].entries[0].rows.length,2);
  assert.equal(deliveryStatus(order(updated))[0].available,4);
  assert.equal(order(save(updated,'A')).quality.frozen,1);
});

test('没有单件编号时冻结本批，其他批次可继续交付且能追溯批号',()=>{
  const bad=save(made(),'');
  const o=order(bad,made('b2'));
  assert.equal(deliveryStatus(o)[0].available,4);
  const shipped=ship(o,4);
  assert.deepEqual(shipped.deliveries[0].allocations,[{batchId:'b2',number:2,quantity:4}]);
  assert.equal(deliveryStatus(shipped)[0].available,0);
  assert.ok(validOrders([shipped]));
  const back=review(shipped,{decision:'recheck',quantity:1});
  assert.equal(back.operations[0].state,'待安排');
  assert.equal(back.good,3);
  const started=updateBatchTask(back,0,'待安排',3,()=>false,null,{actor:'张',time:day});
  const redone=updateBatchTask(started,0,'执行中',3,()=>false,{quantity:1,held:0,time:day});
  assert.equal(redone.good,4);
  assert.equal(redone.reports.at(-1).reinspection[0].reviewId,back.qualityReviews[0].id);
  assert.ok(validOrders([order(redone)]));
});

test('交付后补录异常留在待追溯中，不篡改交付史或重新产生可交付数',()=>{
  const delivered=ship(order(made()),4);
  const late={...order(save(made(),'S')),deliveries:delivered.deliveries,deliveredOn:day};
  const o=summarizeItems(late);
  assert.equal(orderStage(o),'delivered');
  assert.equal(o.quality.trace,1);
  assert.equal(orderRisks(o,'delivered',{},0)[0].label,'交付待追溯');
  assert.throws(()=>review(o),/追溯结果/);
  assert.throws(()=>review(o,{followUp:'已联系',decision:'recheck',quantity:1}),/返工复检数量/);
  const next=review(o,{followUp:'复核后原记录有误'});
  assert.equal(next.qualityReviews[0].shipped,4);
  assert.equal(deliveryStatus({...order(next),deliveries:o.deliveries})[0].available,0);
});

test('异常工序、质量风险和交期标记可以并存',()=>{
  const b=save(made(),'S');
  b.operations[0].state='异常';
  const o=order(b);
  assert.equal(o.state,'受阻');
  assert.deepEqual(orderRisks(o,orderStage(o),{due:10},11).map(r=>r.code??r.type),['blocked','review','due']);
});

test('补充报告资料不重新冻结已复核的项目，只有新增异常参与下一轮冻结',()=>{
  const start=save(made(),'A-1');
  const sent=ship(order(start),3);
  const supplement=batch=>saveInspectionDetails(batch,0,
    {...batch.reports[0].details,document:'QC-补录'},null,batch.reports[0].details.revision);
  const updated=supplement(start);
  const waiting=summarizeItems({...sent,items:[{...sent.items[0],batches:[updated]}]});
  assert.equal(waiting.quality.trace,0);
  assert.equal(waiting.quality.frozen,1);
  assert.throws(()=>review(waiting,{revision:batchRelease(start).revision}),/复核内容已变化/);
  const released=review(waiting);
  const documented=supplement(released);
  assert.equal(batchRelease(documented).frozen,0);
  assert.equal(documented.reports[0].details.id,start.reports[0].details.id);
  const fresh=save(documented,'A-1','B-2');
  assert.deepEqual(batchRelease(fresh).serials,['B-2']);
  const later=summarizeItems({...sent,items:[{...sent.items[0],batches:[fresh]}]});
  assert.equal(later.quality.trace,1);
});
