import test from 'node:test';
import assert from 'node:assert/strict';
import {firstLabel,firstPending,firstHint} from '../src/factory/first-article.js';
import {actionQuantity,deliveryStage} from '../src/factory/fulfillment-focus.js';
import {factoryTotals} from '../src/factory/overview.js';
import {taskStage} from '../src/factory/task-query.js';
import {workBucket,workStatus} from '../src/factory/station-data.js';
import {summarize} from '../src/factory/wallboard-data.js';
import {changeNotice,checkSelection,sameWorkspace} from '../src/factory/workspace-change.js';
import {stepReference} from '../src/factory/archive-view.js';
import {readinessNote} from '../src/factory/preparation.js';
import {reviewNotice} from '../src/factory/adjustments.js';

const pending={id:'t',batchId:'lot',firstArticle:'pending',quantity:16,state:'running',done:0};
test('An occupied station stays the same while the task moves into and out of first inspection',()=>{
  for(const [done,firstArticle,firstRetest,status,waiting] of [
    [0,'pending',false,'待报首件',false],
    [1,'pending',false,'首件待验',true],
    [0,'pending',true,'退修待重报',false],
    [1,'pending',true,'首件复验',true],
    [1,'accepted',false,'执行中',false]
  ]){
    const t={...pending,done,firstRetest,firstArticle};
    const data={tasks:[t],stations:[],transfers:[]};
    assert.equal(firstPending(t),waiting);
    assert.equal(workStatus(t),status);
    assert.equal(workBucket(t),waiting?'pendingInspection':'running');
    const key=taskStage(data,t);
    assert.equal(key,waiting?'first':'running');
    const board=summarize({...data,areas:[],output:[],stations:[{code:'VMC-02',kind:'mill',counts:{[key]:1},
      progress:{kind:key,quantity:t.quantity,done,retest:firstRetest}}]},1);
    const overview=factoryTotals(data);
    assert.deepEqual([overview.running,overview.hold.length],[board.stats.active,board.stats.inspect]);
    assert.equal(board.stats.active+board.stats.inspect,1);
    if(waiting){
      assert.equal(board.rows[0].job.name,status);
      assert.match(firstHint(t),/1 件 · 批量 16 件/);
    }
    assert.equal(overview.wip,1);
  }
  const old={...pending,done:1,records:[{kind:'first.reject'}]};
  assert.equal(firstLabel(old),'首件复验');
  const paused={...old,technicalHold:true};
  const totals=factoryTotals({tasks:[paused],stations:[]});
  assert.deepEqual([totals.blocked.length,totals.hold.length,totals.running],[1,0,0]);
  assert.equal(workStatus(paused),'技术暂停');
});
test('Sample quantities do not replace the affected order or batch balance',()=>{
  const old={code:'first',label:'首件待验',quantity:16};
  assert.doesNotMatch(actionQuantity(old),/首件待验 16/);
  assert.equal(actionQuantity({...old,inspectionQuantity:1,batchQuantity:16}),'首件待验 1 件 · 批量 16 件');
  assert.equal(actionQuantity({...old,inspectionQuantity:2,batchQuantity:46}),'首件待验 2 件 · 批量 46 件');
  assert.equal(actionQuantity({code:'release',label:'待放行',quantity:10}),'待放行 10 件');
});
test('One order summary distinguishes release, dispatchable quantity and partial delivery',()=>{
  const order={quantity:16,shipped:0,state:'completed',available:6,
    items:[{batches:[{good:16,released:6,frozen:0}]}]};
  assert.equal(deliveryStage(order),'待放行 10 件 · 待发货 6 件');
  const partial={...order,items:[{batches:[{good:16,released:16,frozen:0}]}],shipped:10};
  assert.equal(deliveryStage(partial),'已交 10/16 · 待发货 6 件');
  assert.equal(deliveryStage({...partial,state:'delivered',shipped:16,available:0}),'');
  assert.equal(deliveryStage({...order,items:undefined}),'');
  assert.equal(deliveryStage({...order,attention:{code:'conflict'}}),'');
  assert.equal(deliveryStage({...order,items:[{batches:[{good:16,released:6,frozen:10}]}]}),'待发货 6 件');
  assert.match(reviewNotice({reviewConflict:'reported'}),/其他人复核/);
  assert.ok(!reviewNotice({}));
});
test('Scope refresh keeps navigation only for the same person and grants, then drops revoked selections',()=>{
  const p={id:'op',workshop:{id:'main'},stationIds:['a','b'],grants:['tasks.read','tasks.report']};
  const d={tasks:[pending],factory:{roles:['operator'],areaAccess:[{areaId:'A',roles:['operator'],grants:['tasks.read']}]},
    stations:[{id:'a'}]};
  const next={...p,scopeRevision:'next',stationIds:['b','a']};
  assert.ok(sameWorkspace(p,d,next,d));
  for(const change of [{id:'other'},{workshop:{id:'other'}},{grants:['tasks.read']},{stationIds:['a']},{stationIds:null}])
    assert.ok(!sameWorkspace(p,d,{...next,...change},d));
  assert.ok(!sameWorkspace(p,d,next,{...d,factory:{...d.factory,areaAccess:[]}}));
  const s={view:'tasks',id:'t',q:'SO-1055',taskStation:'a',taskId:'t'};
  assert.ok(checkSelection(s,d));
  assert.equal(s.id,'t');
  assert.match(changeNotice(d,{tasks:[]}),/1 道工序/);
  assert.ok(!checkSelection(s,{tasks:[],stations:[]}));
  assert.deepEqual([s.id,s.taskId,s.taskStation,s.q],['','','','SO-1055']);
});
test('The STEP identification picture must belong to the same visible product, drawing and package',()=>{
  const ctx={can:()=>true},f={id:'main',kind:'part',version:'A',name:'A.STP',size:2048};
  const picture={kind:'image',name:'<A>.jpg',id:'pic',version:'A'};
  const p={drawingNo:'HX-1',files:[picture,f]};
  const ok=stepReference(ctx,p,f,p.files,'A');
  assert.match(ok,/data-arc-preview="pic"/);
  assert.doesNotMatch(ok,/<A>|data-arc-preview="main"/);
  for(const html of [
    stepReference(ctx,p,f,[f],'A'),stepReference(ctx,p,f,p.files,'B'),
    stepReference(ctx,p,f,[{...picture,version:'B'}],'A'),
    stepReference(ctx,{...p,files:[f]},f,p.files,'A'),
    stepReference({can:()=>false},p,f,p.files,'A')
  ]){
    assert.match(html,/暂无可查看的同版产品图/);
    assert.doesNotMatch(html,/data-arc-preview|\.jpg/);
  }
  assert.equal(stepReference(ctx,p,{...f,name:'drawing.pdf'},p.files,'A'),'');
});
test('An occupied station and a material shortage can coexist. Issued pieces are counted once.',()=>{
  const stock={id:'lot',available:14,active:true},tool={id:'x',state:'inUse',available:0,active:true};
  const d={resources:[{id:'m',name:'毛坯',type:'material',active:true,assets:[stock]},
    {id:'g',name:'平口钳',type:'fixture',active:true,assets:[tool]}]};
  const t={state:'ready',quantity:20,requirements:[{resourceId:'m',perPiece:true,quantity:20},{resourceId:'g',quantity:1}]};
  assert.equal(readinessNote(d,t),'毛坯 14/20 · 1 种器具占用');
  t.uses=[{resourceId:'m',quantity:14}];stock.available=0;
  assert.match(readinessNote(d,t),/毛坯 14\/20/);
  tool.state='available';tool.available=1;
  assert.equal(readinessNote(d,t),'毛坯 14/20');
  stock.available=6;
  assert.equal(readinessNote(d,t),'');
  assert.equal(readinessNote({resources:[]},t),'');
});
