import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monitorDefaults} from '../src/factory/monitor.js';
import {inspectionTrend,livePanel,requestFor,reviewQueue,toggleMetric} from '../src/factory/inspection-panel.js';
import {inspectionWindow,trendCaption} from '../src/factory/inspection-trend.js';
import {atTime,makeTrace} from '../src/factory/run-trace.js';
import {timeLabel} from '../src/factory/measurements.js';

const now=Date.UTC(2026,11,21,9);
const stamp=n=>new Date(now+n*1000).toISOString();
const sample=(seq,extra={})=>({seq,state:'running',capturedAt:stamp(seq),rpm:3600,loadPct:40,
  feedMmMin:620,powerKw:4.7,mode:'auto',tool:'T05',block:'N0030',program:'O5021',...extra});
const ctx={can:()=>true};
function fixture(){
  const run={id:'check',kind:'breakage',mode:'manual',action:'hold',detected:now-1000,deadline:now+15000};
  const event={ref:run.id,state:'open',openedAt:stamp(-1),events:[],canReplay:true,
    evidence:{sample:sample(-1,{incident:{category:'breakage',detail:'疑似断刀'}})}};
  return {station:{quality:'valid'},sample:sample(0),
    observations:{asOf:stamp(0),guard:{runs:[run],ready:true},incidents:[event],samples:[sample(0)]}};
}

test('巡检默认负载和进给，保留首项对照，至少显示一条曲线',()=>{
  const defaults=monitorDefaults();
  assert.deepEqual(defaults.inspectionMetrics,[3,2]);
  assert.deepEqual(toggleMetric(defaults.inspectionMetrics,1),[3,1]);
  assert.deepEqual(toggleMetric([3,1],3),[1]);
  assert.deepEqual(toggleMetric([1],1),[1]);
  assert.deepEqual(toggleMetric([1],0),[1,0]);
  const html=livePanel(ctx,fixture(),defaults);
  assert.equal((html.match(/aria-pressed="true"/g)||[]).length,2);
  assert.doesNotMatch(html,/metric-spark|monitor-guard-mode/);
});

test('人工确认只在实况中提示，时限到达或请求被处理后移回复核区',()=>{
  const info=fixture(),obs=info.observations;
  const run=obs.guard.runs[0];
  assert.equal(requestFor(info),run);
  assert.deepEqual(reviewQueue(info),{count:0,item:undefined});
  const html=livePanel(ctx,info,monitorDefaults());
  assert.match(html,/进给保持未发送/);
  assert.match(html,/data-record="check"/);
  assert.doesNotMatch(html,/mg-accept|mg-decline/);
  obs.observedNow=run.deadline;
  assert.equal(requestFor(info),undefined);
  assert.equal(reviewQueue(info).count,1);
  obs.observedNow=now;
  for(const change of [{disarmed:'changed'},{mode:'auto'},{requested:now},{finished:now},{action:'adaptive'}]){
    obs.guard.runs=[{...run,...change}];
    assert.equal(requestFor(info),undefined);
  }
  obs.guard.runs=[run];
  obs.incidents[0].events.push({action:'verify'});
  assert.equal(requestFor(info),undefined);
  obs.incidents[0].state='verified';
  assert.match(inspectionTrend(ctx,info,monitorDefaults()),/已核验 · 待归档/);
  obs.incidents[0].state='closed';
  assert.equal(reviewQueue(info).count,0);
});

test('待现场核验优先显示，已归档和已核验不计为待复核',()=>{
  const info=fixture(),obs=info.observations;
  obs.guard.runs=[];
  obs.incidents=[{state:'verified',ref:'archive'},{state:'closed'},{state:'requested',ref:'field'}];
  assert.equal(reviewQueue(info).count,2);
  assert.equal(reviewQueue(info).item.ref,'field');
  assert.match(inspectionTrend(ctx,info,monitorDefaults()),/待现场核验/);
  assert.doesNotMatch(livePanel(ctx,info,monitorDefaults()),/查看请求|待核查/);
});

test('程序段、复核记录及待确认提示遵循阅读权限',()=>{
  const info=fixture(),tasks={can:key=>key==='tasks.read'},restricted={can:()=>false};
  assert.doesNotMatch(livePanel(restricted,info,monitorDefaults()),/查看请求|执行程序|程序段|查看记录/);
  assert.doesNotMatch(inspectionTrend(restricted,info,monitorDefaults()),/复核与归档|疑似断刀/);
  info.observations.guard.ready=false;
  assert.equal(requestFor(info),undefined);
  const html=inspectionTrend(tasks,info,monitorDefaults());
  assert.match(html,/T05/);
  assert.doesNotMatch(html,/N0030|O5021/);
  assert.match(inspectionTrend(ctx,info,monitorDefaults()),/O5021 · N0030 · T05/);
  assert.equal(makeTrace(info.observations,false).rows[0].block,'');
});

test('同一事件只在一处列出，另一条未处理事件仍可单独复核',()=>{
  const info=fixture(),obs=info.observations;
  info.station.openCases=2;
  info.sample.incident={ref:'check',category:'breakage'};
  obs.incidents.push({ref:'second',state:'open',openedAt:stamp(-20),category:'chipping'});
  assert.equal(reviewQueue(info).count,1);
  assert.match(inspectionTrend(ctx,info,monitorDefaults()),/data-record="second"/);
  assert.match(livePanel(ctx,info,monitorDefaults()),/查看请求/);
  obs.guard.runs[0].requested=now;
  assert.equal(reviewQueue(info).count,2);
  assert.doesNotMatch(livePanel(ctx,info,monitorDefaults()),/查看记录|查看请求/);
});

test('人工上报按上报时间显示，定位只引用当时的采样，过期或更换通道后不提供跳转',()=>{
  const info=fixture(),obs=info.observations;
  const event={id:'manual',state:'open',openedAt:stamp(-5),events:[{note:'振动 <待核实>'}],canReplay:true,
    evidence:{atReport:sample(8,{capturedAt:stamp(-30),incident:{detail:'其他事件'}})}};
  obs.incidents=[event];obs.guard.runs=[];
  const html=()=>inspectionTrend(ctx,info,monitorDefaults());
  assert.match(html(),/振动 &lt;待核实&gt;/);
  assert.ok(html().includes(timeLabel(event.openedAt)));
  assert.ok(html().includes('data-id="'+(now-30000)+':8"'));
  assert.doesNotMatch(html(),/其他事件|定位事发时刻/);
  event.canReplay=false;
  assert.doesNotMatch(html(),/eq-trace/);
  event.canReplay=true;
  obs.asOf=stamp(7*86400);
  assert.doesNotMatch(html(),/eq-trace/);
});

test('连续数控报警显示首条记录时间，失去实况不显示残留报警和请求',()=>{
  const info=fixture(),alarm={alarm:'液位 < 20% & 检查',state:'alarm'};
  info.sample=sample(0,alarm);
  info.observations.samples=[sample(-2),sample(-1,alarm),info.sample];
  const html=livePanel(ctx,info,monitorDefaults());
  assert.match(html,/液位 &lt; 20% &amp; 检查/);
  assert.ok(html.includes(timeLabel(stamp(-1))));
  info.station.quality='stale';
  info.sample=null;
  const stale=livePanel(ctx,info,monitorDefaults());
  assert.match(stale,/采集中断/);
  assert.doesNotMatch(stale,/液位|查看请求/);
  assert.equal(reviewQueue(info).count,1);
});

test('同毫秒按采样序号回看，真实单位、零值、峰值和中断各自保留',()=>{
  const trace=makeTrace({adapter:{period:1},samples:[
    sample(-4,{loadPct:90}),sample(-3,{loadPct:null}),sample(0,{loadPct:0,feedMmMin:0}),
    sample(1,{capturedAt:stamp(0),block:'N0040',state:'alarm',alarm:'低液位'})]});
  const range=inspectionWindow(trace,now+4000,30);
  const row=atTime(range.rows,now,0);
  assert.ok(trendCaption(range,[3,2],row,true).includes('进给速度 0 mm/min'));
  assert.equal(range.markers[0].block,'N0040');
  assert.equal(atTime(range.rows,now,2),undefined);
  assert.equal(trendCaption(range,[3,2])[0],'主轴负载峰值 90 %');
  assert.ok(trendCaption(range,[3],atTime(range.rows,now-3000)).includes('主轴负载 —'));
  for(const t of [now-1000,now+3000]){
    assert.deepEqual(trendCaption(range,[3,2],atTime(range.rows,t)).slice(1),['采集中断']);
  }
  assert.equal(trace.rows.at(-1).seq,1);
  assert.equal(inspectionWindow(trace,now+60000,30).rows.length,0);
});
