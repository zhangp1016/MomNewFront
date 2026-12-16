import test from 'node:test';
import assert from 'node:assert/strict';
import {productReference,identify,resolveProduct,readProduct,productLabel} from '../src/product-identity.js';
import {processTemplate,bindItemVersion} from '../src/workflow.js';
import {productIndex} from '../src/engineering/product.js';
import {readOriginal,receiveDrawing,conflictStatus,resolveConflict,originalFor} from '../src/engineering/documents.js';
import {editEngineering,emptyEngineering,validEngineering} from '../src/engineering/store.js';
const catalog=[{id:'part1',code:'ABC',name:'阀块',customer:'甲'},{id:'part2',code:'XYZ',name:'阀块',customer:'乙'}];
const person={actor:'工艺员',id:'technician'};
const fields={productId:'part1',customer:'甲',drawingNo:'KH-42',partNo:'Y001',version:'B',source:'录入'};
const raw=(content='A',name='原件.txt')=>readOriginal(new File([content],name));

test('同名依编号选定，旧明细候选不唯一时拒绝关联和跨产品复用原件',()=>{
  const record={id:'line1',name:'阀块',batches:[]};
  assert.equal(resolveProduct(record,catalog),undefined);
  assert.throws(()=>productReference(record.name,catalog),/同名/);
  const choice=readProduct(productLabel(catalog[1],catalog),catalog);
  assert.equal(choice.productId,'part2');
  const pv={...record,productId:'part1',lifecycle:'已发布',version:'A.1',files:[{name:'阀块.txt'}],operations:[]};
  assert.equal(resolveProduct(pv,catalog).id,'part1');
  assert.throws(()=>bindItemVersion(identify(record,catalog),pv),/同产品/);
  assert.throws(()=>bindItemVersion({...record,...choice},pv),/同产品/);
  assert.equal(processTemplate(pv,record.name,[pv],{copyFiles:true,productId:choice.productId}).files.length,0);
  const info=productIndex(emptyEngineering(),catalog,[{id:'MO-001',items:[choice],customer:'乙'}]);
  assert.equal(info(catalog[0]).related.length,0);
  assert.ok(info(catalog[1]).keywords.includes('MO-001'));
});

test('独立收图按内容去重但保留原名与收件记录，同版异文按确切修订确认',async()=>{
  const state=emptyEngineering();
  const receipt=async(value,name)=>receiveDrawing(state,fields,await raw(value,name),person);
  const a=await receipt('原始');
  assert.equal((await receipt('原始','另存.txt')).duplicate,true);
  const b=await receipt('修订');
  assert.equal(state.files.length,2);
  assert.equal(state.receipts.length,3);
  assert.equal(state.revisions.length,2);
  assert.equal(state.packages.length,0);
  assert.equal(conflictStatus(state,a.revision.id),'同版异文');
  assert.throws(()=>resolveConflict(state,b.revision.id,'',person),/依据/);
  resolveConflict(state,b.revision.id,'客户函01',person);
  assert.equal(conflictStatus(state,a.revision.id),'未选用');
  assert.equal(conflictStatus(state,b.revision.id),'已核对');
  assert.equal(originalFor(state,a.revision.id).name,'原件.txt');
  await receipt('再次更改');
  assert.equal(conflictStatus(state,b.revision.id),'同版异文');
  assert.ok(validEngineering(state));
  assert.equal(productIndex(state,catalog,[])(catalog[0]).status,'同版异文');
});

test('客户未标版保留空版次，区分连续收件及客户，拒绝错挂',async()=>{
  const state=emptyEngineering();
  for(const data of ['1','2'])receiveDrawing(state,{...fields,unmarked:true},await raw(data),person);
  assert.equal(state.revisions[0].originalVersion,'');
  assert.notEqual(state.revisions[0].version,state.revisions[1].version);
  assert.equal(conflictStatus(state,state.revisions[0].id),'');
  const file=await raw('1');
  assert.throws(()=>receiveDrawing(state,{...fields,productId:'part2'},file,person),/其他产品/);
  receiveDrawing(state,{...fields,productId:'part2',customer:'乙'},file,person);
  assert.equal(state.documents.length,2);
  assert.equal(state.files.length,2);
  assert.equal(state.relations.length,2);
  await assert.rejects(raw(''),/非空/);
  await assert.rejects(readOriginal({size:2097153}),/2 MB/);
});

test('原件或版本损坏时保留旧存储并阻止提交，命令失败不改变已读状态',async()=>{
  const state=emptyEngineering(),file=await raw();
  const broken=structuredClone(state);
  broken.revisions.push({id:'r'});
  assert.equal(validEngineering(broken),false);
  assert.throws(()=>editEngineering(state,person,draft=>{
    receiveDrawing(draft,fields,file,person);
    throw new Error('未完成');
  }),/未完成/);
  assert.deepEqual(state,emptyEngineering());
  assert.throws(()=>editEngineering(state,person,draft=>draft.files.push({id:'x'})),/未保存/);
});
