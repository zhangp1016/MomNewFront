import test from 'node:test';
import assert from 'node:assert/strict';
import {machines} from '../src/data.js';
import {prepare,supply,technician} from './fixtures/engineering.js';
import {attach,gaps,changeOperation,moveOperation,routeCard} from '../src/engineering/routes.js';

test('模板按工位检查缺项，人工终检不要求 NC，草稿可保留',async()=>{
  const {state,plan}=await prepare(false);
  assert.deepEqual(gaps(state,plan,machines).map(r=>r.kind),['program','fixture','inspection']);
  await supply(state,plan,1,'inspection','Q1');
  assert.ok(gaps(state,plan,machines).every(row=>row.message.startsWith('OP10')));
  assert.throws(()=>attach(state,plan.id,{operationId:plan.operations[1].operationId,kind:'program'},null,technician),/不匹配/);
  assert.equal(state.packages.length,0);
  assert.equal(plan.status,'草稿');
});
test('调序后原件跟随稳定工序，引用已有版次不重复收件，结构化卡不写死 NC 版次',async()=>{
  const {state,plan}=await prepare();
  const [first]=plan.operations;
  const old=first.references.program;
  moveOperation(state,plan.id,first.operationId,1,technician);
  assert.equal(plan.operations[1].references.program,old);
  assert.deepEqual(gaps(state,plan,machines),[]);
  assert.match(routeCard(plan),/OP20.*铣削/);
  assert.doesNotMatch(routeCard(plan),/V3/);
  await supply(state,plan,1,'program','V4');
  attach(state,plan.id,{kind:'program',operationId:first.operationId,reuse:old},null,technician);
  assert.equal(first.references.program,old);
  assert.equal(state.receipts.length,5);
  assert.equal(state.files.length,5);
  changeOperation(state,plan.id,first.operationId,technician,{name:'复检',machine:'QC-01'},machines);
  assert.deepEqual(first.references,{});
  assert.equal(gaps(state,plan,machines)[0].kind,'inspection');
});
test('已送审工序禁止增删及替换，工位失效与外来卡缺失单独显示',async()=>{
  const {state,plan}=await prepare();
  plan.externalCard=true;
  const errors=gaps(state,plan,machines.filter(m=>m.id!=='CNC-02'));
  assert.ok(errors.some(r=>r.kind==='process'));
  assert.ok(errors.some(r=>r.message.includes('工位')));
  plan.status='待审核';
  assert.throws(()=>moveOperation(state,plan.id,plan.operations[0].operationId,0,technician),/冻结/);
  await assert.rejects(supply(state,plan,1,'inspection','Q2'),/冻结/);
});
