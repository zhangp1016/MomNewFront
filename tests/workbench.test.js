import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseDraft} from '../src/factory/assistant.js';
import {matches} from '../src/factory/find.js';
import {activeSelection,catalogRows} from '../src/factory/model-catalog.js';
import {timelineOf} from '../src/factory/monitor-records.js';
import {balance,nextStep,versionImpact} from '../src/factory/order-book.js';
import {waitingInspection} from '../src/factory/orders.js';
import {factoryTotals} from '../src/factory/overview.js';
import {preparation,reportLimit} from '../src/factory/preparation.js';
import {diffVersions} from '../src/factory/product-book.js';
import {drawingBalances} from '../src/factory/shipping.js';
import {optionsFor,routeFor,stateOf} from '../src/factory/shop-view.js';
import {previewRights} from '../src/factory/staff.js';

test('按客户和完整编号预填，不把同名产品、模糊件数和不存在的日期写入草稿',()=>{
  const a={id:'x',customer:'甲厂',code:'P-1',active:true,name:'阀体'};
  const d={products:[a,{...a,id:'y',customer:'乙厂',code:'P-10'}]};
  const draft=parseDraft(d,'预填订单，客户甲厂，产品 P-1，数量 25 件，交期 2028-02-29，订单号 SO-23');
  assert.deepEqual(draft,{customer:'甲厂',due:'2028-02-29',number:'SO-23',items:[{productId:'x',quantity:25}]});
  assert.equal(parseDraft(d,'产品 阀体').items[0].productId,'');
  assert.equal(parseDraft(d,'客户甲厂，产品 阀体').items[0].productId,'x');
  assert.equal(parseDraft(d,'客户乙厂，产品 P-1').items[0].productId,'');
  assert.equal(parseDraft(d,'交期 2027-02-29').due,'');
  assert.equal(parseDraft(d,'预填订单，20件 30件').items[0].quantity,null);
  assert.equal(parseDraft(d,'预填订单，数量 0.5 件').items[0].quantity,null);
});

test('工程模型按推荐和可用状态排列，展示模型不进工程目录，已撤销的选择不随包取件',()=>{
  const m={id:'v1',fileId:'a',fileName:'VC.step',registered:'2026-10-01',purpose:'engineering',sha256:'11aa',version:'A'};
  const r={id:'r',name:'加工中心',code:'VMC',assets:[{code:'EQ-X'}],active:true,models:[
    m,{...m,id:'v2',preferred:true,sha256:'bbcc',version:'B'},{...m,id:'rev',validation:'revoked',fileName:'old.step'},
    {...m,id:'limited',fileId:null,fileName:null},{...m,id:'screen',purpose:'display'}
  ]};
  const d={resources:[r]};
  assert.deepEqual(catalogRows(d).map(x=>x.id),['v2','v1','limited','rev']);
  const s={selection:r.models.map(x=>x.id)};
  assert.deepEqual(activeSelection({d,s,can:()=>true}),['v2','v1']);
  assert.deepEqual(activeSelection({d,s,can:()=>false}),[]);
  const allowed=k=>k==='models.read';
  assert.equal(matches(d,'eq-x bbcc',allowed)[0].id,'v2');
  assert.equal(matches(d,'old.step',allowed).length,0);
  assert.equal(matches(d,'VC.step',allowed).length,2);
  assert.equal(matches(d,'VC.step').length,0);
  r.active=false;
  assert.deepEqual(activeSelection({d,s,can:()=>true}),[]);
  assert.equal(matches(d,'VC.step',allowed).length,0);
});

test('工序预备检查区分共享库存、异地库存、逾期量具和被占用的夹具',()=>{
  const spec=(id,type,state,n)=>({id,active:true,code:id,type,assets:[{id,code:id,active:true,state,available:n}]});
  const d={resources:[spec('M','material','available',5),spec('Q','gauge','unconfirmed',0),spec('F','fixture','inUse',0)]};
  d.resources[0].assets.push({id:'other',active:true,areaId:'B',available:20});
  const op={areaId:'A',requirements:d.resources.map(r=>({resourceId:r.id,quantity:1,perPiece:r.id==='M'}))};
  const stock=new Map();
  const first=preparation(d,op,4,stock);
  assert.equal(first[0].short,0);
  assert.match(first[1].label,/逾期/);
  assert.match(first[2].label,/占用/);
  assert.equal(preparation(d,op,3,stock)[0].short,2);
  assert.equal(d.resources[0].assets[0].available,5);
});

test('分次领料按每件用量计算可报上限，返工沿用耗材，器具归还后需要重新领取',()=>{
  const d={resources:['chips','tool'].map((id,i)=>({id,active:true,type:'toolAssembly',consumable:!i,assets:[]}))};
  const task={quantity:10,done:2,requirements:[{resourceId:'chips',quantity:30,perPiece:true},{resourceId:'tool',quantity:1}],
    uses:[{resourceId:'chips',quantity:14,endedAt:'t'},{resourceId:'tool',quantity:1}]};
  assert.equal(reportLimit(d,task),2);
  task.done=4;
  assert.equal(reportLimit(d,task),0);
  task.uses[0].quantity=30;
  assert.equal(reportLimit(d,task),6);
  task.uses[1].endedAt='t';
  assert.equal(reportLimit(d,task),0);
});

test('图版余额隔离，汇总服务端可交值，技术暂停优先于交付提醒',()=>{
  const lot={quantity:30,shipped:0,available:30,released:30,frozen:0,good:30,hold:0,tasks:[]};
  const line={quantity:80,batches:[{...lot,drawing:'B'},{...lot,drawing:'C',shipped:20,available:10},
    {...lot,drawing:'C',quantity:20,released:20,good:20,technicalHold:'换版',available:0}]};
  assert.deepEqual(drawingBalances(line).map(g=>[g.drawing,g.available,g.shipped]),[['B',30,0],['C',10,20]]);
  assert.deepEqual(nextStep({},{items:[line]}),['核对技术暂停原因','plan']);
  assert.equal(balance(line),0);
});

test('只给没有作业、未分派且存在另一有效版的批次显示换版，保留未下达数量',()=>{
  const p={id:'p',currentDrawing:'C',active:true};
  const b={quantity:3,shipped:0,packageId:'old',drawing:'B',tasks:[],records:[]};
  const v={productId:'p',state:'published',drawing:'C',packageId:'new',effective:true};
  const line={quantity:20,productId:'p',batches:[b,{...b,tasks:[{operatorId:'owner',state:'ready'}]},
    {...b,records:[{taskId:'claimed'}]},{...b,shipped:3},{...b,drawing:'C',packageId:'new'}]};
  const d={products:[p],versions:[v],orders:[{items:[line]}]};
  const {lots,unassigned}=versionImpact(d,p);
  assert.equal(balance(unassigned[0].line),5);
  assert.deepEqual(lots.map(x=>x.canChange),[true,false,false,false]);
  assert.deepEqual(lots.map(x=>x.mismatch),[true,true,true,false]);
  v.effective=false;
  assert.equal(versionImpact(d,p).lots[0].canChange,false);
});

test('工序换程序时，即使原件同名同版，差异中也保留内容摘要',()=>{
  const f={name:'OP10.nc',version:'V1'};
  const d={products:[{id:'p',files:[{...f,id:'old',sha256:'a1122334'},{...f,id:'new',sha256:'b1122334'}]}]};
  const version=id=>({productId:'p',operations:[{name:'铣削',requirements:[],fileIds:[id]}]});
  const diff=diffVersions(d,version('old'),version('new'));
  assert.equal(diff.length,1);
  assert.match(diff[0][1],/a1122334/);
  assert.match(diff[0][2],/b1122334/);
});

test('检验队列按先进先出找到最早仍在等待的报工人，不纳入前工序',()=>{
  const r={kind:'report',taskId:'qc',at:'2026-12-18T02:20:00Z',actor:'甲',quantity:3};
  const b={hold:4,tasks:[{id:'a'},{id:'qc'}],records:[r,{...r,taskId:'a'}, {...r,actor:'乙',at:'2026-12-18T01:00:00Z'}]};
  assert.equal(waitingInspection(b,'2026-12-18T02:30:00Z').elapsed,'1 小时 30 分钟');
  assert.equal(waitingInspection(b,'2026-12-18T02:30:00Z').actor,'乙');
  b.hold=2;
  assert.equal(waitingInspection(b,'2026-12-18T02:30:00Z').actor,'甲');
  b.hold=0;
  assert.equal(waitingInspection(b,'2026-12-18T02:30:00Z'),null);
});

test('局部工艺路线不跨越无权或未摆放的工序，技术暂停不计为执行中',()=>{
  const task={batchId:'b',stationId:'s',step:1,state:'running',technicalHold:'复核'};
  const d={stations:[],tasks:[{...task,stationId:'other',step:3,state:'completed'},{...task,step:4,stationId:'q',state:'completed'},task]};
  const route=routeFor(d,'b',[{id:'s'},{id:'q'},{id:'other',placed:false}]);
  assert.deepEqual(route.steps.map(step=>step.placed),[true,false,false,true]);
  assert.deepEqual(route.ids,['s','q']);
  assert.equal(route.steps[0].tone,'alert');
  assert.equal(stateOf(d.tasks[0]),'completed');
  assert.equal(factoryTotals(d).running,0);
  assert.equal(factoryTotals(d).blocked.length,1);
});

test('整单不可见时全景时间线限于当前批次授权事件，按修订排序',()=>{
  const t={id:'t1',batchId:'b',records:[{taskId:'t1',revision:4},{taskId:'t1',revision:2}]};
  const d={tasks:[t,{...t,batchId:'other',records:[{revision:8}]}]};
  const order={items:[{batches:[{id:'b',records:[...t.records,{revision:3}]}]}]};
  assert.deepEqual(timelineOf(d,{task:t}).map(e=>e.revision),[2,4]);
  assert.deepEqual(timelineOf(d,{task:t,order}).map(e=>e.revision),[2,3,4]);
});

test('显示设置按人员和车间隔离，浏览器存储异常时仍能还原默认值',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const map=new Map(),p={workshop:{id:'w'},id:'p'};
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)}});
    optionsFor(p,'a').save({dataset:{layer:'walls'},type:'checkbox',checked:false});
    assert.equal(optionsFor(p,'a').current.walls,false);
    assert.equal(optionsFor(p,'b').current.walls,true);
    assert.equal(optionsFor({...p,id:'other'},'a').current.walls,true);
    map.set([...map.keys()][0],'{broken');
    assert.equal(optionsFor(p,'a').current.walls,true);
  }finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
});

test('同一车间兼岗取权限并集，车间授权不继承全厂管理动作',()=>{
  const d={factoryRights:['people.manage'],roles:[{id:'a',grants:['tasks.read','people.manage']},{id:'b',grants:['tasks.read','quality.decide']}]};
  assert.deepEqual(previewRights(d,['a','b'],true),['quality.decide','tasks.read']);
  assert.deepEqual(previewRights(d,['a'],false),['people.manage','tasks.read']);
});
