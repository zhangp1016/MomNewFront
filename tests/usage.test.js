import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,submit,decide,planOrder,sendBatch,finish,technician,see} from './fixtures/engineering.js';
import {saveInspectionDetails} from '../src/inspection-records.js';
import {updateBatchTask,deliveryStatus} from '../src/order-fulfillment.js';
import {validOrders} from '../src/services/records.js';
import {acquire,exchange,configureResources,gaugeEvidence,readiness} from '../src/resources/usage.js';
import {usesOf,onHand} from '../src/resources/library.js';
import {initialDirectory,profileOf} from '../src/personnel/directory.js';

const operator={actor:'王师傅',time:'2026-12-16 14:00'};
const request=(resourceId,assetId,quantity=1)=>({resourceId,assetId,quantity,perPiece:true});
const picked=[request('vmc','mc02'),request('fixture','fix1'),request('tool','ta1'),request('al','al1',10),request('al','al2',20)];
async function ready(){
  const {state,plan}=await prepare();
  configureResources(state,plan.operations[0],picked.slice(0,3).concat(request('al')));
  configureResources(state,plan.operations[1],[request('gauge')]);
  const pkg=decide(state,await submit(state,plan));
  const order=planOrder(state,pkg);
  const batch=sendBatch(state,order,0,pkg);
  return {state,order,batch,pkg};
}
async function execute(){
  const {state,order,batch,pkg}=await ready();
  const issued=acquire(state,[order],batch,batch.operations[0],picked,technician,operator.actor);
  const active=updateBatchTask(issued,0,'待领',0,()=>false,null,operator);
  order.items[0].batches[0]=active;
  return {state,order,active,pkg};
}
test('车间主管兼任操作工时，开工领用按操作工身份追溯',async()=>{
  const {state,order,batch}=await ready();
  const person=profileOf(initialDirectory(),'p5');
  const issued=acquire(state,[order],batch,batch.operations[0],picked,person,person.actor);
  assert.equal(issued.uses.length,picked.length);
  for(const use of issued.uses){
    assert.equal(use.personId,person.id);
    assert.equal(use.roleId,'operator');
    assert.deepEqual(use.roleIds,['lead','operator']);
  }
});

test('下达锁定规格但不预占，库存未知或不足、跳过领用均不能开工',async()=>{
  const {state,order,batch}=await ready();
  assert.equal(usesOf([order]).length,0);
  const op=batch.operations[0];
  assert.throws(()=>updateBatchTask(batch,0,'待领',0,()=>false,null,operator),/尚未核对领用/);
  const run=rows=>acquire(state,[order],batch,op,rows,technician,operator.actor);
  assert.throws(()=>run(picked.slice(0,3).concat(request('al','al3',30))),/库存待确认/);
  assert.throws(()=>run(picked.slice(0,4)),/应领 30/);
  assert.throws(()=>run(picked.slice(0,3).concat(request('al','al1',51))),/可用 50/);
  state.resources.find(r=>r.id==='tool').disabled=true;
  assert.throws(()=>run(picked),/停用/);
  assert.ok(see(state,order).items[0].batches[0].readiness.some(r=>r.reason));
});
test('夹具占用冲突、同规格刀具替换、混批扣减与工序归还可追溯',async()=>{
  const {state,order,active,pkg}=await execute();
  const other=sendBatch(state,order,1,pkg,[see(state,order)]);
  const second={...other.operations[0],requirements:[other.operations[0].requirements[1]]};
  assert.throws(()=>acquire(state,[order],other,second,[picked[1]],technician,'李工'),/占用/);
  assert.equal(readiness(state,[second],50,usesOf([order]))[0].label,'可用');
  const replacement=picked.slice(0,2).concat(request('tool','ta2'));
  const swap=note=>exchange(state,[order],active,active.operations[0],replacement,technician,operator.actor,note);
  assert.throws(()=>swap(' '),/原因/);
  const changed=swap('按要求替换');
  assert.equal(changed.uses.length,6);
  assert.ok(changed.uses.find(u=>u.assetId==='ta1').endedAt);
  assert.equal(changed.uses.find(u=>u.assetId==='ta2').reason,'按要求替换');
  const updated=updateBatchTask(changed,0,'执行中',0,()=>false,{quantity:30,held:0},operator);
  order.items[0].batches[0]=updated;
  assert.ok(updated.uses.filter(u=>!u.consumed).every(u=>u.endedAt));
  assert.equal(onHand(state.assets.find(a=>a.id==='al1'),usesOf([order])),40);
  assert.equal(onHand(state.assets.find(a=>a.id==='al2'),usesOf([order])),60);
  assert.doesNotThrow(()=>acquire(state,[order],other,second,[picked[1]],technician,'李工'));
});

test('量具逐行覆盖，过期转复核保留合格实测，未过期的其他行不受影响',async()=>{
  const {state,order,active}=await execute();
  order.items[0].batches[0]=updateBatchTask(active,0,'执行中',0,()=>false,{quantity:30,held:0},operator);
  const batch=finish(order,0,1);
  const item={serial:'123',item:'尺寸',actual:'10.2',requirement:'10 ± 1',result:'合格'};
  const evidence=(date='2026-11-01')=>gaugeEvidence(state,batch.operations[1],{
    sent:30,inspector:'质检员',date,gaugeId:'q2',measurements:[item,{...item,serial:'124',gaugeId:'q1'}]});
  assert.equal(evidence('2026-04-01').measurements[0].gauge.reason,'');
  const details=evidence();
  assert.match(details.measurements[0].gauge.reason,/过期/);
  assert.equal(details.measurements[1].gauge.reason,'');
  const saved=saveInspectionDetails(batch,1,details,null,0);
  order.items[0].batches[0]=saved;
  assert.equal(saved.reports[1].openFindings[0].rows[0].result,'合格');
  assert.equal(validOrders([order]),true);
  assert.equal(deliveryStatus(see(state,order))[0].available,29);
  assert.equal(saved.reports[1].details.measurements[0].gauge.certificate,'CAL-02');
});
