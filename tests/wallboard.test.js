import assert from 'node:assert/strict';
import test from 'node:test';
import {barRange,currentShift,device,distributions,intervals,runningIndicator,speedLine,subset,summarize,weeklySeries} from '../src/factory/wallboard-data.js';

const signal={state:'running',quality:'valid',rpm:3250,expiresAt:5000,simulated:true};
const station={code:'A',areaId:'m',kind:'mill',counts:{blocked:1},cases:0,
  progress:{kind:'blocked',quantity:10,done:4},signal};
const data={stations:[station],areas:[{id:'m',name:'机加'}],transfers:[],output:[]};

test('A running spindle can coexist with a blocked job and expires independently',()=>{
  const current=summarize(data,4999),later=summarize(data,5000);
  assert.equal(current.simulated,1);
  assert.equal(current.rows[0].device.rpm,3250);
  assert.equal(current.stats.running,1);
  assert.equal(current.stats.active,0);
  assert.equal(current.rows[0].job.key,'blocked');
  assert.equal(later.stats.valid,0);
  assert.equal(later.rows[0].device.rpm,null);
  assert.equal(later.rows[0].progress.done,4);
  assert.deepEqual(later.issues.map(a=>a.kind),['blocked','stale']);
  assert.equal(device({kind:'qc'},0).key,'manual');
  assert.equal(device({kind:'mill'},0).key,'none');
});

test('A submitted first article counts only as inspection, one handoff appears once',()=>{
  const first={...station,progress:{kind:'first'},counts:{first:1,ready:2}};
  const r=summarize({...data,stations:[first,{...station,signal:null,counts:{technical:2},progress:null}],
    transfers:[{state:'transit',target:'QC'},{state:'discrepancy',source:'A'}]},3000);
  assert.equal(r.stats.valid,1);
  assert.equal(r.stats.inspect,1);
  assert.equal(r.stats.active,0);
  assert.equal(r.stats.first,1);
  const repeat=summarize({...data,stations:[{...first,progress:{kind:'first',retest:true}}]},3000);
  assert.equal(repeat.rows[0].job.name,'首件复验');
  for(const [retest,expected] of [[false,'待报首件'],[true,'退修待重报']]){
    const current={...station,progress:{kind:'running',done:0,awaitingReport:true,retest},counts:{running:1}};
    const w=summarize({...data,stations:[current]},3000);
    assert.equal(w.rows[0].job.name,expected);
    assert.equal(w.stats.active,1);
    assert.equal(w.stats.first+w.stats.inspect,0);
  }
  assert.equal(repeat.issues.find(i=>i.kind==='first').label,'首件复验');
  assert.equal(r.stats.blocked,2);
  assert.equal(r.stats.ready,2);
  assert.equal(r.stats.transfers,2);
  assert.deepEqual(r.issues.map(a=>a.kind),['discrepancy','technical','first','transit']);
  assert.equal(r.issues[0].code,'A');
});

test('Pending lots group by the visible station without turning unrelated waiters into handoffs',()=>{
  const r=summarize({...data,stations:[{...station,progress:null,counts:{waiting:2,queued:3}}],
    transfers:[{state:'transit',target:'A',count:3},{state:'discrepancy',target:'A',count:4}]},3000);
  assert.deepEqual([r.stats.transfers,r.stats.disputes],[7,4]);
  assert.deepEqual(r.issues.map(i=>[i.action,i.n]),[['等待对方',4],['清点实收',3]]);
  assert.equal(r.rows[0].job.total,3);
  assert.equal(r.rows[0].job.extra,'待前序 2 道');
});

test('Day of correction can be negative. Zero days and page wrap are defined',()=>{
  const report=summarize({...data,output:[{reported:10,corrected:1},{reported:0,corrected:3}]},5000);
  const scale=barRange(report.output);
  assert.equal(scale.zero,25);
  assert.deepEqual(scale.bars.map(b=>b.height),[75,25]);
  assert.equal(barRange([{net:0}]).bars[0].height,0);
  assert.equal(barRange([{net:-2}]).zero,100);
  assert.deepEqual(subset([1,2,3],-1,2).items,[3]);
  assert.deepEqual(subset([1,2,3],2,2).items,[1,2]);
  assert.deepEqual(subset([],18,3),{items:[],index:0,pages:1});
});

test('A scoped machine and task chart counts linked channels and each operation once',()=>{
  const {rows}=summarize({...data,stations:[{...station,counts:{first:1,pendingInspection:3,technical:1,queued:2}},
    {...station,signal:null,kind:'qc',counts:{ready:2}}]},3000);
  const {machines,phases}=distributions(rows);
  assert.deepEqual(machines.map(x=>x.n),[1,0,0,0,0]);
  assert.deepEqual(phases.map(x=>x.n),[2,2,0,1,4]);
  assert.deepEqual(intervals('RRA..R').map(x=>x.size),[2,1,2,1]);
});

test('A sparse week can be compared by station without dropping an adjustment',()=>{
  const rows=Array.from({length:9},(_,i)=>({code:'TC-'+i,week:{reported:i,corrected:i===0?12:0}}));
  const summary={rows,output:[{day:'2026-12-20',net:24,reported:36,corrected:12}]};
  const r=weeklySeries(summary);
  assert.equal(r.series.length,7);
  assert.equal(r.series[6].net,-9);
  assert.equal(r.series.reduce((s,a)=>s+a.net,0),r.total);
  assert.equal(weeklySeries(summary,'days').bySite,false);
});

test('自然日、跨午夜两班和三班按显示时区取数，换班时重新累计，保留负数',()=>{
  const hour=3600000,hourly=Array.from({length:48},(_,i)=>({start:i*hour,end:(i+1)*hour,hour:i%24,reported:1,corrected:i===32?3:0}));
  const shift=(asOf,key)=>currentShift({hourly,asOf:asOf*hour},key);
  assert.equal(shift(29,'day').total,6);
  assert.equal(shift(29,'two').range,'20:00–08:00');
  assert.equal(shift(29,'two').total,10);
  assert.equal(shift(31.75,'two').handover,'距换班 15 分钟');
  assert.equal(shift(32,'two').total,-2);
  assert.equal(shift(32,'two').values.length,1);
  assert.equal(shift(47.99,'two').handover,'');
  assert.equal(shift(47.99,'three').handover,'距换班 1 分钟');
  assert.equal(shift(47.99,'three').total,8);
  assert.equal(shift(48),null);
});

test('转速断档不能连接，已测零值和单独读数保留，所有工位共用一把量尺',()=>{
  assert.equal(speedLine([null,null],5000),'');
  assert.equal(speedLine([0,1250,null,2500,5000],5000),'M60 22L180 17M420 12L540 2');
  assert.equal(speedLine([null,0,null],0),'M300 22h56.0');
});

test('Running percentage needs complete coverage and distinguishes missing, partial, idle and unconnected machines',()=>{
  const ring=(channels,valid,running)=>runningIndicator({channels,valid,running});
  assert.deepEqual(ring(0,0,0),{value:null,unit:'',label:'未接入'});
  assert.deepEqual(ring(5,0,0),{value:null,unit:'',label:'无读数'});
  assert.deepEqual(ring(5,4,3),{value:3,unit:'台',label:'已知运行'});
  assert.deepEqual(ring(5,5,0),{value:0,unit:'%',label:'当前运行'});
  assert.deepEqual(ring(5,5,3),{value:60,unit:'%',label:'当前运行'});
});
