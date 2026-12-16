import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRepository} from '../src/services/demo-repository.js';
import {allowed,demoProfile,commandRights} from '../src/services/access.js';
import {sourceFor} from '../src/services/source.js';
import {queryOrders} from '../src/services/order-query.js';
import {qualityTasks} from '../src/services/quality-tasks.js';
import {productReference} from '../src/catalog.js';
import {loadVersions,processTemplate,processTransition} from '../src/workflow.js';
import {summarizeItems} from '../src/order-items.js';
import {isoDay,localDay,sampleDay} from '../src/order-timeline.js';
import {snapshot} from '../src/data.js';

test('API 生产配置不可用查询参数降级为演示，离线包和未知来源拒绝切换',()=>{
  assert.equal(sourceFor({}),'demo');
  assert.equal(sourceFor({search:'?source=api'}),'api');
  assert.equal(sourceFor({search:'?source=sample',samples:true}),'sample');
  for(const search of ['?source=sample','?source=cloud','?source=demo&source=api','?source='])
    assert.equal(sourceFor({search}),'invalid');
  assert.equal(sourceFor({offline:true,search:'?source=api'}),'invalid');
  assert.equal(sourceFor({apiOnly:true,search:'?source=demo'}),'api');
  assert.equal(sourceFor({apiOnly:true,samples:true,search:'?source=sample'}),'api');
});
test('角色权限在服务提交前生效，未识别角色只读，未授权操作不进入写入函数',()=>{
  let role=demoProfile('guest');
  const service=createDemoRepository(()=>role);
  assert.equal(role.id,'viewer');
  assert.throws(()=>service.orders.change('orders.plan',{},()=>assert.fail()),/权限/);
  assert.throws(()=>service.layout.save([]),/权限/);
  assert.throws(()=>service.products.save([]),/权限/);
  role=demoProfile('technician');
  assert(allowed(role,commandRights['pv-submit']));
  assert.throws(()=>service.products.transition([],null,'approve',''),/权限/);
  role=demoProfile('reviewer');
  assert(allowed(role,commandRights['pv-approve']));
  assert(!allowed(role,commandRights['pv-submit']));
  assert.throws(()=>service.orders.change('quality.decide',{},()=>assert.fail()),/权限/);
  assert.throws(()=>service.orders.change('new-action',{},()=>assert.fail()),/权限/);
});
test('变更工位不能仅凭附件信息匹配通过审核，保留工艺来源和文件标识',()=>{
  const source=loadVersions()[0];
  const draft={...processTemplate(source,source.name,[source],{copyFiles:true}),id:'v2',lifecycle:'草稿',history:[]};
  draft.operations[0].machine='CNC-05';
  const submitted=processTransition(draft,'submit','',[source]);
  assert.throws(()=>processTransition(submitted,'approve',' ',[source]),/复核意见/);
  const approved=processTransition(submitted,'approve','已核对本次用途',[source]);
  assert.equal(approved.sourceVersionId,source.id);
  assert(approved.files.every(file=>file.id));
  assert.notEqual(source.operations[0].machine,'CNC-05');
  assert.equal(productReference('新增',[]),productReference('新增',[]));
  assert.equal(productReference('已有',[{id:'x',name:'已有'}]),'x');
});
test('同一订单的多批异常和报工待判定分别可追溯，筛选与指标按订单去重',()=>{
  const batches=['异常','异常','待判定'].map((state,i)=>({id:'b'+i,number:i+1,released:true,
    quantity:2,good:0,hold:i===2?1:0,operations:[{name:'检验',machine:'MC-2',state,done:i===2?1:0}]}));
  const active=summarizeItems({id:'MO-1111',customer:'验收',due:isoDay(localDay()+8),lifecycle:'已登记',
    items:[{id:'it',name:'端盖',quantity:6,batches,processVersionId:'PV-1'}]});
  const rows=[...snapshot({phase:'reported',hold:1,good:19}),active];
  const queue=qualityTasks(rows).filter(t=>t.order===active.id);
  assert.deepEqual(queue.map(t=>t.kind),['hold','fault','fault']);
  assert.equal(new Set(queue.map(t=>t.key)).size,3);
  assert(qualityTasks(rows).some(t=>t.readOnly&&t.kind==='hold'));
  const options={filter:'全部',stageFilter:'all',metric:'exception',customer:'验收',orderSort:'due'};
  const result=queryOrders(rows,options);
  assert.equal(result.scopeCount,1);
  assert.equal(result.counts.exception,1);
  assert.equal(result.counts.due,0);
  assert.equal(result.visible[0].order.id,active.id);
  assert.deepEqual(result.visible[0].risks.map(r=>r.code),['blocked','hold']);
  assert.equal(queryOrders(rows,{...options,metric:'due'}).counts.exception,1);
  assert.equal(sampleDay('2026-11-30'),isoDay(localDay()));
});
