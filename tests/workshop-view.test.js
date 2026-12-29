import assert from 'node:assert/strict';
import test from 'node:test';
import {areaPicker,canAt,canEditAsset,canForOrder,homeArea,rememberArea,restoreArea,taskAreaFilter} from '../src/factory/areas.js';
import {taskDefault,taskMatches,tasks as renderTasks} from '../src/factory/orders.js';
import {taskScope,taskStage} from '../src/factory/task-query.js';
import {factoryTotals} from '../src/factory/overview.js';
import {pendingCount,transfersFor} from '../src/factory/transfers.js';
import {resourcesAt} from '../src/factory/resource-ledger.js';
import {localAsset} from '../src/factory/preparation.js';

const areas=['A','B','Q'].map(id=>({id,name:id+'车间',code:id,type:'machining',active:true}));
const p={id:'me',workshop:{id:'plant'}};
const stations=areas.map(a=>({id:'s'+a.id,code:'MC-'+a.id,areaId:a.id,type:a.id==='Q'?'qc':'mill'}));
const tasks=stations.map(st=>({id:'t'+st.areaId,stationId:st.id,areaId:st.areaId,state:'ready'}));
const areaAccess=[
  {areaId:'A',grants:['tasks.read','tasks.assign','orders.plan']},
  {areaId:'B',grants:['tasks.read','tasks.report','orders.plan']},
  {areaId:'Q',grants:['assets.edit']}
];
const d={areas,stations,tasks,factory:{areaAccess,multi:true,factoryWide:false}};
const ctx={d,p,can:key=>areaAccess.some(a=>a.grants.includes(key)),sceneArea:'A',s:{q:''}};

test('home shows only active authorized scenes and collapses a single choice',()=>{
  const plant={...d,factory:{factoryWide:true}};
  assert.equal(homeArea(plant),null);
  assert.equal(homeArea(d),'A');
  assert.equal(homeArea(d,'B'),'B');
  assert.equal(homeArea(d,'retired'),'A');
  assert.match(areaPicker(plant),/全厂总览/);
  assert.doesNotMatch(areaPicker(d,'A'),/全厂总览/);
  const single={...plant,areas:[areas[0],{...areas[1],active:false}]};
  assert.equal(homeArea(single,'B'),'A');
  assert.equal(areaPicker(single,'A'),'');
});

test('home preferences respect the terminal and stay separate by account and factory',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)
  }});
  try{
    rememberArea(p,'B');
    assert.equal(restoreArea(d,p),'B');
    assert.equal(restoreArea(d,p,{areaId:'Q'}),'Q');
    assert.equal(restoreArea(d,p,{areaId:'retired'}),'B');
    assert.equal(restoreArea(d,{...p,id:'someone-else'}),'A');
    assert.equal(restoreArea(d,{...p,workshop:{id:'other'}}),'A');
    assert.equal(restoreArea({...d,areas:[areas[0]]},p),'A');
  }finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
});

test('mixed roles use the actual target for permissions and task selectors',()=>{
  assert.ok(canAt(ctx,'sA','tasks.assign'));
  assert.ok(!canAt(ctx,'sB','tasks.assign'));
  assert.ok(canAt(ctx,'sB','tasks.report'));
  assert.ok(!canAt(ctx,'sA','tasks.report'));
  assert.ok(!canAt(ctx,'unknown','tasks.report'));
  assert.ok(canEditAsset(ctx,{areaId:'Q'}));
  assert.ok(!canEditAsset(ctx,{areaId:'B'}));
  assert.ok(!canEditAsset(ctx,{areaId:null}));
  assert.match(taskAreaFilter(ctx),/B车间/);
  assert.doesNotMatch(taskAreaFilter(ctx),/Q车间/);
  const order={items:[{batches:[{tasks:tasks.slice(0,2)}]}]};
  assert.ok(canForOrder(ctx,order,'orders.plan'));
  assert.ok(!canForOrder(ctx,{items:[{batches:[{tasks}]}]},'orders.plan'));
});

test('role defaults and explicit filters are independent of the home scene',()=>{
  const defaultFor=(...roles)=>taskDefault({factory:{roles}});
  assert.equal(defaultFor('operator'),'work');
  assert.equal(defaultFor('quality'),'inspect');
  assert.equal(defaultFor('operator','lead'),'');
  assert.equal(defaultFor('admin'),'');
  const matches=(t,filter,extra={})=>taskMatches({...ctx,s:{q:'',filter,...extra}},t);
  assert.ok(matches(tasks[1],'claimable'));
  assert.ok(!matches(tasks[1],'work'));
  assert.ok(!matches({...tasks[1],operatorId:p.id,state:'completed'},'work'));
  assert.ok(!matches(tasks[2],'all'));
  assert.ok(!matches(tasks[0],'claimable'));
  assert.ok(!matches({...tasks[1],technicalHold:true},'claimable'));
  assert.ok(!matches({...tasks[1],operatorId:'other'},'work'));
  assert.ok(matches({...tasks[1],operatorId:p.id,state:'running'},'work'));
  assert.ok(matches(tasks[1],'all',{q:'B车间',areaFilter:'B',taskStation:'sB'}));
  assert.ok(!matches(tasks[1],'all',{areaFilter:'A'}));
  assert.ok(!matches(tasks[1],'all',{taskStation:'sA'}));
  const quality={...ctx,can:key=>['tasks.read','quality.decide'].includes(key),d:{...d,factory:{factoryWide:true}},s:{q:'',filter:'inspect'}};
  assert.ok(!taskMatches(quality,tasks[2]));
  assert.ok(taskMatches(quality,{...tasks[2],state:'running',firstArticle:'pending',done:1}));
  assert.ok(!taskMatches(quality,{...tasks[2],state:'pendingInspection',technicalHold:'换版'}));
  assert.ok(taskMatches(quality,{...tasks[0],state:'pendingInspection'}));
  assert.ok(!taskMatches(quality,tasks[1]));
});

test('all three task views and deep links respect the same role and station scope',()=>{
  const rows=tasks.map((t,i)=>({...t,name:'工序'+i,product:'零件',orderNo:'SO-1',batchNo:'LOT-'+i,
    stationCode:stations[i].code,quantity:4,done:0,requirements:[],records:[],files:[],uses:[]}));
  const data={...d,tasks:[...rows,{...rows[0],id:'bad',areaId:'B',name:'跨区错误'}]};
  for(const taskView of ['cards','table','board']){
    const s={view:'tasks',taskView,q:'',filter:'all',id:'tQ'};
    const {body,drawer}=renderTasks({...ctx,d:data,s});
    assert.equal(drawer,undefined);
    assert.match(body,/共 2 道工序/);
    assert.match(body,/工序0/);
    assert.match(body,/工序1/);
    assert.doesNotMatch(body,/工序2|MC-Q|跨区错误/);
    const onlyB=renderTasks({...ctx,p:{...p,stationIds:['sB']},d:data,s:{...s,id:'tA'}});
    assert.equal(onlyB.drawer,undefined);
    assert.match(onlyB.body,/共 1 道工序/);
    assert.doesNotMatch(onlyB.body,/工序0|MC-A/);
    assert.match(onlyB.body,/工序1/);
  }
  const snapshot=taskScope({...ctx,d:data,s:{filter:'claimable'}});
  assert.deepEqual(snapshot.d.tasks.filter(t=>taskMatches(snapshot,t)).map(t=>t.id),['tB']);
  assert.equal(renderTasks({...ctx,d:data,p:{...p,stationIds:[]},s:{view:'tasks',q:'',filter:'all',id:'tA'}}).drawer,undefined);
});

test('first article, transfer, exception and completed filters agree with displayed status and overview',()=>{
  const rows=[
    {...tasks[0],state:'running',done:1,firstArticle:'pending'},
    {...tasks[1],state:'waiting'},
    {...tasks[1],id:'tC',state:'waiting'},
    {...tasks[1],id:'tD',state:'running',technicalHold:'换版'},
    {...tasks[0],id:'tE',state:'completed'},
  ];
  const data={...d,tasks:rows,transfers:[{targetTaskId:'tB',state:'transit'},{targetTaskId:'tC',state:'discrepancy'}]};
  const select=filter=>{
    const scope=taskScope({...ctx,d:data,s:{filter}});
    return scope.d.tasks.filter(t=>taskMatches(scope,t)).map(t=>t.id);
  };
  assert.deepEqual(rows.map(t=>taskStage(data,t)),['first','transfer','discrepancy','blocked','completed']);
  assert.deepEqual(select('issues'),['tC','tD']);
  assert.deepEqual(select('transfer'),['tB']);
  assert.deepEqual(select('completed'),['tE']);
  assert.deepEqual(select(''),['tA','tB','tC','tD']);
  const totals=factoryTotals(data);
  assert.equal(select('running').length,totals.running);
  assert.equal(select('attention').length,totals.blocked.length+totals.hold.length);
});

test('transfer filters include both endpoints and do not double-count receipts',()=>{
  const orders={...d,transfers:[
    {sourceTaskId:'tA',targetTaskId:'tB',state:'transit'},
    {sourceTaskId:'tB',targetTaskId:'tQ',state:'received'}
  ]};
  assert.equal(pendingCount(orders),1);
  assert.equal(pendingCount(orders,'A'),1);
  assert.equal(pendingCount(orders,'B'),1);
  assert.equal(pendingCount(orders,'Q'),0);
  assert.equal(transfersFor(orders,'B').length,2);
});

test('stock location narrows displayed batches without changing specifications or issue rules',()=>{
  const pool={resources:[{id:'blank',assets:[]},{id:'tool',assets:[
    {code:'t1',areaId:'A',stationId:'sA'},{code:'t2',areaId:'B'},{code:'t3',areaId:null}
  ]}]};
  const codes=area=>resourcesAt(pool,area).flatMap(r=>r.assets.map(a=>a.code));
  assert.deepEqual(codes('shared'),['t3']);
  assert.deepEqual(codes('B'),['t2']);
  assert.equal(resourcesAt(pool,'').length,2);
  assert.deepEqual(codes(''),['t1','t2','t3']);
  assert.deepEqual(pool.resources[1].assets.filter(a=>localAsset(a,tasks[1])).map(a=>a.code),['t2','t3']);
});
