import test from 'node:test';
import assert from 'node:assert/strict';
import {readEngineeringSamples} from './fixtures/engineering-api.js';
import {readSamples} from './fixtures/readonly.js';
import {identity} from '../src/services/contracts.js';
import {createApiRepository} from '../src/services/api-repository.js';
import {engineeringRecord} from '../src/pages/engineering-readonly.js';

const kind=name=>err=>err.code===name;
const model=JSON.stringify(['model-9','spec-9']);
const setups=JSON.stringify(['step-8','version-5']);
const cam=JSON.stringify(['setup-4','cam','cam-v1']);
const nc=JSON.stringify(['setup-4','nc-simulation','nc-v1']);
function mock(alter=()=>{}){
  const calls=[];
  const api=createApiRepository(async(parts,{query={}})=>{
    const data=readEngineeringSamples(new URLSearchParams(query));
    const key=parts[0]==='me'?'me':parts.slice(2).join('/');
    const reply=data[key];
    assert.ok(reply,'未定义的 GET '+key);
    calls.push({parts,query});
    alter(key,reply);
    return reply;
  });
  return {person:identity(readEngineeringSamples().me),api,calls};
}

test('联调样例从产品、订单和现场读取同一资料包，使用档案指向原清单',async()=>{
  const {api,calls}=mock(),person=await api.me();
  const get=async(kind,id)=>(await api.get(person,kind,id)).item;
  const product=await get('productFiles','product-6');
  const packet=await get('package',product.packages[0].id);
  const order=await get('order',packet.batches[0].orderId);
  const batch=order.items[0].batches[0];
  assert.equal(batch.packageId,packet.id);
  const actual=await get('usage',batch.tasks[0].id);
  assert.equal(actual.packageId,packet.id);
  assert.equal(actual.batchId,batch.id);
  const history=await get('archive',actual.manifestId);
  assert.equal(history.operationId,actual.operationId);
  assert.equal(history.status,'待复核');
  assert.match(engineeringRecord('package',packet,person),/文件受限/);
  assert.ok(calls.slice(1).every(call=>call.parts[1]==='ws-7'));
});

test('资源过滤和用途目标独立传参，CAM 无需程序，仿真包含指定程序和刀位',async()=>{
  const {person,api,calls}=mock();
  const page=await api.list(person,'resources',{type:'machine',purpose:'cam',target:'cam-v1'});
  assert.equal(page.items[0].assets[0].id,'asset-3');
  assert.equal((await api.list(person,'resources',{type:'gauge'})).total,0);
  const item=(await api.get(person,'model',model)).item;
  assert.equal(item.resourceId,page.items[0].id);
  assert.equal((await api.get(person,'setups',setups)).item.setups[0].version,'S2');
  const before=(await api.get(person,'setupInput',cam)).item;
  assert.equal(before.controllerId,null);
  assert.equal(before.modelId,item.id);
  const after=(await api.get(person,'setupInput',nc)).item;
  assert.equal(after.tools[0].slot,'T03');
  assert.equal(after.controllerId,'ctrl-2');
  assert.equal(after.files.at(-1).name,'端盖铣削.NC');
  assert.deepEqual(calls.at(-1).query,{purpose:'nc-simulation',target:'nc-v1'});
  assert.deepEqual(calls.at(-1).parts,['workshops','ws-7','setup-revisions','setup-4','manifest']);
});

test('V0.62 授权不会触发扩展请求，受限字段不会被解析进视图',async()=>{
  const {api,calls,person}=mock(),legacy=identity(readSamples().me);
  await assert.rejects(api.list(legacy,'resources',{}),kind('forbidden'));
  await assert.rejects(api.get(legacy,'setupInput',nc),kind('forbidden'));
  await assert.rejects(api.get(legacy,'package','pack-5'),kind('forbidden'));
  assert.equal(calls.length,0);
  person.grants=['packages.read','resources.read','snapshots.read'];
  const packet=(await api.get(person,'package','pack-5')).item;
  assert.ok(packet.files.every(file=>file.restricted&&!file.name&&!file.fileId&&!file.sha256));
  assert.doesNotMatch(engineeringRecord('package',packet,person),/\.NC|\.pdf|B02/);
  assert.equal((await api.list(person,'resources',{})).items[0].models.length,0);
  assert.equal((await api.get(person,'usage','task-17')).item.manifestId,null);
});

test('拒绝跨车间、跨工位、错误资源、工序、清单以及无刀位或程序的仿真响应',async()=>{
  for(const [view,selector,edit,code='format'] of [
    ['package','pack-5',r=>r.workshopId='other','forbidden'],
    ['usage','task-17',r=>r.item.stationId='other','forbidden'],
    ['usage','task-17',r=>r.item.uses[0].endedAt='2026-10-03T10:00:00Z'],
    ['model',model,r=>r.item.resourceId='wrong'],
    ['setups',setups,r=>r.item.processVersionId='wrong'],
    ['setupInput',cam,r=>r.item.target='nc-v1'],
    ['setupInput',cam,r=>r.item.setupRevisionId='other'],
    ['setupInput',nc,r=>r.item.programRevisionId='rev-3'],
    ['setupInput',nc,r=>delete r.item.tools[0].slot],
    ['setupInput',nc,r=>r.item.tools=[]],
    ['archive','mf-6',r=>r.item.id='mf-7'],
    ['productFiles','product-6',r=>r.item.revisions[0].sha256='broken']
  ]){
    const {person,api}=mock((_,reply)=>edit(reply));
    await assert.rejects(api.get(person,view,selector),kind(code));
  }
  const {api,person,calls}=mock();
  await assert.rejects(api.get(person,'model','[]'),kind('format'));
  await assert.rejects(api.get(person,'setupInput','["..","cam","cam-v1"]'),kind('format'));
  await assert.rejects(api.list(person,'resources',{type:'unknown'}),kind('format'));
  assert.equal(calls.length,0);
});
