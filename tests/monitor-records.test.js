import assert from 'node:assert/strict';
import test from 'node:test';
import {liveCaption} from '../src/factory/collection.js';
import {handoffPanel,programEvidence} from '../src/factory/device-records.js';
import {loadPage,prepareIndex,stationHistory} from '../src/factory/operation-pages.js';
import {qualityRecords,samplesFor,signalRows,visibleHistory,windowChanged} from '../src/factory/station-events.js';

const job=(id,batchId,stationId='A')=>({
  id,batchId,stationId,orderId:'SO-'+batchId,batchNo:'MO-'+batchId,records:[],
});

test('车间列表按采集值区分非自动模式，过期采样不沿用之前的模式',()=>{
  const caption=(mode,quality='valid')=>liveCaption({quality,readings:{mode,rpm:0,loadPct:0}});
  for(const [mode,name] of Object.entries({manual:'手动',jog:'点动',mdi:'手动输入',edit:'程序编辑'})){
    assert.equal(caption(mode),name+' · 0 r/min · 0%');
    assert.equal(caption(mode,'stale'),'—');
  }
  assert.equal(caption('auto'),'0 r/min · 0%');
  assert.equal(caption(undefined),'0 r/min · 0%');
});

test('生产批次、安装实物和程序附件三者都相符才进入本单交接摘要',()=>{
  const file={kind:'program',id:'P',name:'Part-A.nc',version:'A'};
  const task={...job('op1','01'),state:'running',files:[file]};
  const record={taskId:task.id,assetId:'M',fileId:'P',state:'prepared'};
  const issues=[{...record,assetId:'previous'},{...record,taskId:'other'},{...record,fileId:'old'}];
  const info={task,asset:{id:'M'},station:{code:'A'},observations:{issues}};
  const ctx={can:()=>true};
  assert.equal(programEvidence(ctx,info)[0][1],'—');
  issues.push(record);
  assert.equal(programEvidence(ctx,info)[0][1],'待取件');
  Object.assign(record,{state:'different',returned:{name:'Part-A-check.nc'},comparison:{match:false}});
  assert.deepEqual(programEvidence(ctx,info).map(row=>row[1]),['已人工回传','1 份待复核']);
  assert.equal(programEvidence({can:()=>false},info)[1][2],'无查看权限');
  assert.doesNotMatch(handoffPanel(ctx,{...info,observations:null},[file]),/建立交接单/);
});

test('仅关联已授权同批次检验，不混入其他机床的暂停或同号批次',()=>{
  const a=job('A1','01'),b=job('B1','01','B'),qc=job('Q1','01','Q'),other=job('Q2','02','Q');
  other.batchNo=a.batchNo;
  a.records=[{revision:1,kind:'block'}];
  b.records=[{revision:2,kind:'block'}];
  qc.records=[{revision:3,kind:'rework',measurements:[{outside:true}]},{revision:4,kind:'release'}];
  other.records=[{revision:5,kind:'scrap'}];
  const batch={id:a.batchId,records:[{revision:6,kind:'technical.hold'},...qc.records.map(e=>({...e,taskId:qc.id}))]};
  const d={tasks:[a,b,qc,other],orders:[{items:[{batches:[batch]}]}]};
  const results=qualityRecords({d,can:()=>true},[a]);
  assert.deepEqual(results.map(e=>e.revision),[6,4,3,1]);
  assert.equal(results[2].related,true);
  assert.equal(results[2].task.stationId,'Q');
  assert.deepEqual(qualityRecords({d:{...d,tasks:[a]},can:()=>false},[a]).map(e=>e.revision),[1]);
});

test('同一报警持续期间只列一次，刀号变化不跨越缺采，实时窗口移出旧事件时更新',()=>{
  const sample=(seq,tool,alarm)=>({seq,tool,program:'O001',block:'N020',alarm,
    state:alarm?'alarm':'running',capturedAt:new Date(1000*seq).toISOString()});
  const before={adapter:{period:1},samples:[sample(1,'T1'),sample(2,'T2','<低液位>'),
    sample(3,'T2','<低液位>'),sample(20,'T3'),sample(21,'T3')]};
  const after={...before,samples:before.samples.slice(-2)};
  const ctx={can:()=>true,s:{monitor:{tab:'tools'}}};
  const tools=samplesFor(ctx,{observations:before},'tool');
  assert.deepEqual(tools.map(row=>row.detail),['T1 → T2']);
  assert.equal(tools[0].target,'2000:2');
  const alarms=samplesFor(ctx,{observations:before},'alarm');
  assert.equal(alarms.length,1);
  assert.match(signalRows(alarms),/&lt;低液位&gt;/);
  const restricted=samplesFor({can:()=>false},{observations:before},'alarm');
  assert.doesNotMatch(signalRows(restricted),/O001|N020/);
  assert.ok(windowChanged(ctx,before,after));
  ctx.s.monitor={tab:'events',filter:'alerts'};
  assert.ok(windowChanged(ctx,before,after));
  assert.equal(windowChanged(ctx,after,after),false);
});

test('工位历史按订单分页，批次范围优先读取指定订单，换工位后不沿用上一台机床的记录',async()=>{
  const tasks=Array.from({length:23},(_,i)=>job('op'+i,''+i));
  tasks.push(job('elsewhere','3','B'));
  const d=prepareIndex({tasks,orders:[],revision:31,productionIndex:true});
  const s={id:'A',view:'monitor',taskId:'op22',monitor:{tab:'events',filter:'quality',batchOnly:true}};
  const ctx={d,s};
  const fetchPage=async body=>({revision:body.revision,tasks:tasks.filter(t=>body.orderIds.includes(t.orderId))
    .map(t=>({...t,records:[{at:'2026-12-20',kind:'block'}]}))});
  const next=()=>new Promise((resolve,reject)=>loadPage(ctx,s.taskId,fetchPage,resolve,reject));
  assert.deepEqual(stationHistory(ctx).missing,['SO-22']);
  await next();
  assert.deepEqual(visibleHistory(ctx,{task:tasks[22]}).jobs.map(t=>t.id),['op22']);
  s.monitor.batchOnly=false;
  assert.equal(stationHistory(ctx).missing.length,11);
  await next();
  assert.equal(stationHistory(ctx).jobs.length,12);
  assert.equal(stationHistory(ctx).more,11);
  s.monitor.extraOrders=12;
  await next();
  assert.equal(stationHistory(ctx).jobs.length,23);
  s.id='B';s.taskId='elsewhere';
  assert.deepEqual(stationHistory(ctx).jobs.map(t=>t.id),['elsewhere']);
});
