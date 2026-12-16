import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,submit,decide,technician,supply,planOrder,sendBatch,see,revise} from './fixtures/engineering.js';
import {configureResources} from '../src/resources/usage.js';
import {modelCandidates,storeSetup,manifest,recordCheck,comparison,rigid,setupIssues} from '../src/resources/setups.js';
import {revokeModel} from '../src/resources/library.js';
import {updatePlan} from '../src/engineering/routes.js';
import {valveExample} from '../src/engineering/pilot.js';
import {deliveryStatus} from '../src/order-fulfillment.js';
import {eligible} from '../src/engineering/approval.js';
import {validEngineering} from '../src/engineering/store.js';
import {validOrders} from '../src/services/records.js';

const shape={machine:'mill-geom',fixture:'fix-geom',tool:'tool-geom',material:'stock-geom',title:'第一装夹',
  origin:'0,0,45',fixtureOrigin:'12,10,0',rotation:90,slot:'T06',datum:'底面中心',frame:'工件基准',
  stockSize:'120,80,50',partSize:'110,70,45',stockSource:'初始毛坯',partVersion:'B',partSource:'尺寸样例',
  extension:45,cam:'CAM-DEMO-1','nc-simulation':'SIM-DEMO-1',requireSimulation:true};
const evidence={verdict:'pass',report:'DEMO-01',note:'样例软件与模型的模拟验证'};
async function configured(complete=true){
  const {state,plan}=await prepare(complete);
  const op=plan.operations[0];
  configureResources(state,op,['vmc','tool','fixture','al'].map(resourceId=>({resourceId,quantity:1,perPiece:true})));
  const save=edits=>{
    let selected;
    updatePlan(state,plan.id,technician,p=>{selected=storeSetup(state,p,op,{...shape,...edits},technician);});
    return selected;
  };
  const setup=save({});
  return {state,plan,op,setup,save};
}
test('CAM 可在无订单无程序时指定修订，坐标关系核对三个非共线点，展示模型不得代入',async()=>{
  const {state,plan,op,setup,save}=await configured(false);
  assert.equal(modelCandidates(state,op,'machine').length,1);
  assert.throws(()=>save({machine:'mill-display'}),/工程模型/);
  assert.throws(()=>save({partSize:'200,20,50'}),/超出/);
  const cam=await manifest(state,setup,op,'cam');
  assert.equal(cam.files.length,1);
  assert.equal(cam.ncFileId,undefined);
  assert.equal(cam.tools[0].slot,undefined);
  assert.equal(cam.operationId,op.operationId);
  assert.equal(cam.processVersionId,plan.id);
  assert.deepEqual(cam.coordinateSystem.frames[0].matrix,rigid(12,10,0,90));
  const m=cam.coordinateSystem.frames[0].matrix;
  const point=(x,y)=>[m[0]*x+m[1]*y+m[3],m[4]*x+m[5]*y+m[7]];
  assert.deepEqual([point(0,0),point(1,0),point(0,1)],[[12,10],[12,11],[11,10]]);
  await assert.rejects(manifest(state,setup,op,'nc-simulation'),/缺少指定程序/);
  await supply(state,plan,0,'program','V3');
  assert.deepEqual(await manifest(state,setup,op,'cam'),cam);
  const missing=save({slot:''});
  await assert.rejects(manifest(state,missing,op,'nc-simulation'),/刀位/);
});
test('仿真策略只认同一输入和软件的核验记录，换程序或装夹修订后失效',async()=>{
  const {state,plan,op,setup,save}=await configured();
  const sim=()=>manifest(state,setup,op,'nc-simulation');
  const before=await sim();
  assert.equal(before.tools[0].slot,'T06');
  assert.equal(before.files[1].id,before.ncFileId);
  assert.ok(before.controllerProfileVersionId);
  await assert.rejects(submit(state,plan),/仿真/);
  recordCheck(state,plan,op,setup,await manifest(state,setup,op,'cam'),evidence,technician);
  await assert.rejects(submit(state,plan),/仿真/);
  recordCheck(state,plan,op,setup,before,evidence,technician);
  assert.equal(setupIssues(state,plan,op).length,0);
  await supply(state,plan,0,'program','V4');
  assert.notEqual((await sim()).digest,before.digest);
  assert.match(comparison(state,plan,op,setup,'nc-simulation').reason,/程序版本/);
  assert.throws(()=>recordCheck(state,plan,op,setup,before,evidence,technician),/清单已变化/);
  const updated=save({prior:setup.id,origin:'1,0,45'});
  assert.equal(updated.version,'R2');
  assert.equal(setup.version,'R1');
  assert.match(comparison(state,plan,op,updated,'nc-simulation').reason,/装夹版本/);
  const second=save({title:'第二装夹',stockSource:'首道余料'});
  assert.equal(second.number,2);
  assert.equal(op.setupIds.length,2);
});
test('模型撤销影响新匹配和在制，已下达批次仍按旧清单重现输入',async()=>{
  const {state,plan,op,setup}=await configured();
  const packet=await manifest(state,setup,op,'nc-simulation');
  recordCheck(state,plan,op,setup,packet,evidence,technician);
  const p=decide(state,await submit(state,plan));
  const order=planOrder(state,p),batch=sendBatch(state,order,0,p);
  assert.equal(batch.lock.setups[0].setupId,setup.id);
  assert.equal(eligible(state,p),true);
  revokeModel(state,'fix-geom','尺寸有疑问',technician);
  assert.equal(eligible(state,p),false);
  assert.match(see(state,order).items[0].batches[0].technicalHold,/撤销/);
  assert.deepEqual(await manifest(state,setup,batch.operations[0],'nc-simulation'),packet);
});
test('隔离样例有五类资料、十个修订、三套资料包，返单与历史生产依据彼此独立',async()=>{
  const {state,order}=await valveExample();
  assert.equal(validEngineering(state),true);
  assert.equal(state.documents.length,5);
  assert.equal(state.revisions.length,10);
  assert.equal(state.packages.length,3);
  const {items}=see(state,order);
  assert.deepEqual(items[0].batches.map(b=>b.lock.code),['P001','P002']);
  assert.deepEqual(items[0].batches.map(b=>b.basis.files.find(f=>f.kind==='program').version),['V3','V4']);
  const current=state.packages.at(-1);
  const op=current.operations[0];
  assert.equal(current.manifest.find(f=>f.kind==='program').version,'V5');
  assert.match(comparison(state,current,op,state.setups.at(-1),'nc-simulation').reason,/程序版本/);
  assert.equal(deliveryStatus(see(state,order))[0].available,60);
  assert.equal(order.deliveries[0].allocations[0].packageCode,'P002');
});
test('交付锁定用料与量具，历史方案复核不串用后续装夹结论',async()=>{
  const {state,order}=await valveExample();
  const record=order.deliveries[0].allocations[0],batch=order.items[0].batches[1];
  assert.equal(record.gauges[0].certificate,'CAL-01');
  assert.equal(batch.uses.find(u=>record.useIds.includes(u.id)&&u.type==='material').code,'AL-6102');
  assert.ok(validOrders([order]));
  const [first,second]=state.plans;
  const check=plan=>comparison(state,plan,plan.operations[0],
    state.setups.find(s=>s.id===plan.operations[0].setupId),'nc-simulation');
  assert.equal(check(first).reason,'尚无验证记录');
  assert.ok(check(second).matched);
  batch.reports.at(-1).details.measurements[0].gauge.certificate='后续变动';
  assert.equal(record.gauges[0].certificate,'CAL-01');
});
test('拦截损坏的装夹、清单和换版记录，保留未被破坏的原始值',async()=>{
  const {state,order}=await valveExample();
  for(const edit of [
    value=>value.setups[0].models.pop(),
    value=>value.setups[0].stock.push(null),
    value=>value.packages[0].manifest[0].sha256='not-a-hash',
    value=>value.plans[0].operations.push(value.plans[0].operations[0])
  ]){
    const next=structuredClone(state);edit(next);
    assert.equal(validEngineering(next),false);
  }
  assert.ok(validEngineering(state));
  const damaged=structuredClone(order);
  damaged.items[0].changes[0].actions=null;
  assert.equal(validOrders([damaged]),false);
  assert.ok(validOrders([order]));
});
