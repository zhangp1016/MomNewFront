import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalStore, keys} from '../src/services/local-store.js';
import {validOrders,validVersions,validCatalog,validCategories} from '../src/services/records.js';
import {loadVersions,loadOrders,persistOrders,planItemBatches,bindItemVersion} from '../src/workflow.js';
import {loadCatalog} from '../src/catalog.js';
import {loadCategories} from '../src/categories.js';
import {readReport,persistReport,snapshot} from '../src/data.js';
import {readLayout,saveLayout,defaultLayout} from '../src/layout.js';

function memory(){
  const map=new Map();
  return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
}

test('首次读取不回写演示数据，旧单、多明细和分批数据可按原键往返',()=>{
  const storage=memory();
  const restore=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{value:storage,configurable:true});
  try{
    const orders=loadOrders(),versions=loadVersions();
    const report=readReport(),layout=readLayout();
    assert.ok(validCatalog(loadCatalog(versions,snapshot(report,orders))));
    assert.ok(validOrders(orders)&&validVersions(versions)&&validCategories(loadCategories()));
    assert.equal(storage.map.size,0);
    const version=versions[0];
    const oldVersion={...version,id:'PV-old',history:undefined};
    storage.setItem(keys.versions,JSON.stringify([oldVersion]));
    assert.deepEqual(loadVersions().at(-1).history,[]);
    assert.equal(storage.getItem(keys.versions),JSON.stringify([oldVersion]));
    const item=planItemBatches(bindItemVersion({id:'one',name:version.name,quantity:6,batches:[]},version),'2，4');
    const next=[...orders,{id:'MO-0255',customer:'验收',due:'2026-12-18',lifecycle:'已登记',items:[item]}];
    persistOrders(next);
    assert.deepEqual(loadOrders(),JSON.parse(JSON.stringify(next)));
    assert.equal(storage.getItem('workshop-orders-v1'),JSON.stringify(next));
    saveLayout(layout);
    assert.deepEqual(readLayout(),layout);
    persistReport({phase:'claimed',operator:'陈师傅'});
    assert.equal(readReport().phase,'claimed');
    storage.setItem(keys.report,'{"phase":"reported","good":1,"hold":1}');
    assert.equal(readReport().phase,'ready');
    assert.throws(()=>persistReport({phase:'ready'}),/原始记录已保留/);
    storage.setItem(keys.layout,'[{"id":"bad"}]');
    assert.equal(readLayout().length,defaultLayout().length);
    assert.throws(()=>saveLayout(layout),/格式异常/);
  }finally{
    if(restore)Object.defineProperty(globalThis,'localStorage',restore);
    else delete globalThis.localStorage;
  }
});

test('损坏记录不覆盖，修复后允许重新读取并保存，合法的空表不回填样例',()=>{
  const storage=memory(),store=createLocalStore(()=>storage);
  for(const bad of ['{','{}','[null]','[{"id":"MO-0255","items":[]}]']){
    storage.setItem(keys.orders,bad);
    assert.equal(store.read('orders',()=>null,validOrders),null);
    assert.throws(()=>store.write('orders',[]),/原始记录已保留/);
    assert.equal(storage.getItem(keys.orders),bad);
  }
  storage.setItem(keys.orders,'[]');
  assert.deepEqual(store.read('orders',()=>null,validOrders),[]);
  store.write('orders',[]);
  assert.deepEqual(store.problems(),[]);
  assert.equal(validVersions([{id:'pv',name:'A',version:'B',files:null}]),false);
  assert.equal(validCategories([{id:'id',name:'A'},{id:'id',name:'B'}]),false);
});

test('跨标签冲突覆盖写被拒绝，依赖更新与清空事件也能检测',()=>{
  const storage=memory(),a=createLocalStore(()=>storage),b=createLocalStore(()=>storage);
  for(const store of [a,b])store.read('categories',()=>[],validCategories);
  const first=[{id:'A',name:'轴类'}];
  a.write('categories',first);
  assert.throws(()=>b.write('categories',[]),/其他标签页/);
  assert.throws(()=>b.write('catalog',[],'categories'),/其他标签页/);
  assert.deepEqual(b.read('categories',()=>[],validCategories),first);
  assert.equal(b.external('workshop-theme'),false);
  b.write('categories',[]);
  assert.equal(a.external(keys.categories),true);
  storage.map.clear();
  assert.equal(b.external(null),true);
});

test('存储空间不足和访问受限均不伪报成功，可恢复后重试',()=>{
  const storage=memory(),store=createLocalStore(()=>storage);
  const write=storage.setItem;
  storage.setItem=()=>{throw new DOMException('quota','QuotaExceededError');};
  assert.throws(()=>store.write('catalog',[]),/空间不足/);
  assert.equal(storage.map.size,0);
  storage.setItem=write;
  store.write('catalog',[]);
  assert.equal(store.problems().length,0);
  const denied=createLocalStore(()=>{throw new Error('private');});
  assert.equal(denied.read('report',()=>false,()=>true),false);
  assert.throws(()=>denied.write('report',{}),/无法访问/);
});

test('嵌套检验记录、复检来源、分批合计和交付记录须可安全展示',()=>{
  const op={name:'终检',machine:'QC-01',done:3,state:'待判定'};
  const report={quantity:3,inspection:true,hold:1,available:3,details:{sent:3,revision:1,measurements:[]}};
  const batch={id:'one',number:1,quantity:3,good:2,hold:1,released:true,operations:[op],reports:[report]};
  const order={id:'MO-0256',customer:'验收',due:'2026-12-18',lifecycle:'已登记',
    items:[{id:'i',name:'工件',quantity:3,batches:[batch]}]};
  const valid=changes=>validOrders([{...order,items:[{...order.items[0],batches:[{...batch,...changes}]}]}]);
  assert.equal(valid({}),true);
  for(const invalid of [
    {reports:[{...report,details:{measurements:[null]}}]},
    {reports:[{...report,details:{attachment:{name:'a.pdf',content:[]}}}]},
    {reports:[{...report,reinspection:'bad'}]},{operations:[{...op,done:'3'}]},
    {quantity:4},{hold:2},{dispositions:[null]},{reports:[{...report,hold:4}]}
  ])assert.equal(valid(invalid),false);
  const shipment={quantity:1,itemId:'i',date:'2026-12-18'};
  assert.equal(validOrders([{...order,deliveries:[shipment]}]),true);
  assert.equal(validOrders([{...order,deliveries:[{...shipment,quantity:'1'}]}]),false);
});
