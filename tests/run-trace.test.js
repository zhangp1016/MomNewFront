import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeTrace,viewRange,atTime,compareFrames,sampleTarget} from '../src/factory/run-trace.js';
import {inspectFrame} from '../src/factory/run-panel.js';
import {monitor,monitorDefaults} from '../src/factory/monitor.js';

const start=Date.UTC(2026,11,21,15,59,55);
const sample=(i,extra={})=>({seq:i,capturedAt:new Date(start+i*1000).toISOString(),state:'running',mode:'auto',
  rpm:1080,loadPct:47,feedMmMin:320,powerKw:4.1,program:'O5021',block:'N0120',tool:'T06',...extra});
const series=(n=12)=>Array.from({length:n},(_,i)=>sample(i));

test('时间轴按采集时间排序，不把窗口之后的样点当作当前程序段',()=>{
  const samples=series(180);
  samples[43]=sample(43,{rpm:900.5,program:'O8001',block:'N0500',tool:'T08'});
  const trace=makeTrace({samples:samples.reverse()});
  const {rows,events}=trace;
  assert.equal(atTime(rows,start-1),undefined);
  assert.equal(atTime(rows,start+42999).tool,'T06');
  assert.deepEqual(atTime(rows,start+43000).values,[900.5,4.1,320,47]);
  assert.equal(atTime(rows,start+43001).block,'N0500');
  assert.deepEqual(events.map(e=>e.kind),['tool','program','tool','program']);
  assert.equal(trace.blocks.length,3);
  assert.equal(viewRange(trace,120).start,start+59000);
  const historical=viewRange(trace,30,rows[43].time);
  assert.equal(historical.start,start+28000);
  assert.equal(historical.end,start+58000);
  assert.equal(historical.events.length,4);
  assert.equal(historical.rows[0].index,28);
});

test('断线和部分缺测保留真实零值。间断后不跨段补写程序、刀具、转速和报警',()=>{
  const samples=series();
  delete samples[1].powerKw;
  samples[2].feedMmMin=0;
  samples[5].state='offline';
  samples[6].state='unknown';
  samples[7].tool='T08';
  samples.splice(2,0,sample(2,{seq:99,powerKw:0}));
  samples.splice(9,3);
  const {rows,events}=makeTrace({samples,staleSeconds:5});
  assert.equal(rows[1].values[1],null);
  assert.equal(rows[2].values[2],0);
  assert.equal(rows[3].values[1],0);
  assert.equal(atTime(rows,start+2000).seq,99);
  for(const t of [5,6,8,9,10]){
    const frame=atTime(rows,start+t*1000);
    assert.equal(frame.tool,'');
    assert.equal(frame.block,'');
    assert.equal(frame.program,'');
    assert.deepEqual(frame.values,[null,null,null,null]);
    assert.deepEqual(compareFrames(rows[0],frame).delta,[null,null,null,null]);
  }
  assert.equal(atTime(rows,start+9000).state,'缺采');
  const gap=inspectFrame({trace:{rows},row:atTime(rows,start+9000),engineering:true});
  assert.match(gap,/之间未收到采样/);
  assert.doesNotMatch(gap,/N0120|T06|固定对照/);
  assert.equal(events.filter(e=>e.kind==='tool').length,0);
  assert.equal(events.filter(e=>e.kind==='partial').length,1);
});

test('历史报警按时间与采样序号定位，同毫秒的另一条数据不能替代原始证据',()=>{
  const alarm=sample(0,{seq:0,alarm:'报警 A'});
  const {rows}=makeTrace({samples:[sample(0,{seq:9,tool:'T09'}),alarm,sample(1)]});
  assert.equal(sampleTarget(alarm),start+':0');
  assert.equal(atTime(rows,start,0).tool,'T06');
  assert.equal(atTime(rows,start,9).tool,'T09');
  assert.equal(atTime(rows,start).tool,'T09');
  assert.equal(atTime(rows,start,3),undefined);
  assert.equal(atTime(rows,start+500,9),undefined);
});

test('停止反馈与同刻运动信号冲突时单独标注，恢复一致时重新打点',()=>{
  const feedback={state:'stopped',source:'机床反馈',ref:'A'};
  const stopped={state:'idle',rpm:0,feedMmMin:0,feedback};
  const {rows,events}=makeTrace({samples:[sample(1,{feedback}),sample(2,{...stopped,rpm:1200}),sample(3,stopped)]});
  assert.match(rows[0].messages[0].detail,/信号矛盾/);
  assert.equal(rows[1].messages[0].tone,'danger');
  assert.equal(rows[2].messages[0].tone,'info');
  assert.equal(events.length,2);
});

test('同一报警按连续区间标记，触发证据与停止反馈各自定位',()=>{
  const samples=series();
  for(const i of [2,3,4,8])samples[i].alarm='冷却液液位低';
  samples[3].incident={category:'breakage',detail:'异常 <01>',ref:'C1'};
  samples[4].feedback={ref:'C1',state:'moving',source:'机床侧'};
  samples[5].feedback={ref:'C1',state:'stopped',source:'机床侧'};
  const trace=makeTrace({samples});
  assert.deepEqual(trace.events.map(e=>e.label),['机床报警','疑似断刀','仍在运动','停止反馈','机床报警']);
  assert.equal(trace.rows[3].messages[1].start,start+2000);
  assert.doesNotMatch(inspectFrame({trace,row:trace.rows[3],tasks:true,engineering:true}),/<01>/);
});

test('查看两点时保留百分点，换刀提示工况差异，对照缺值不显示为零',()=>{
  const {rows}=makeTrace({samples:[sample(1),sample(2,{loadPct:89}),sample(3,{tool:'T03',powerKw:null})]});
  assert.deepEqual(compareFrames(rows[0],rows[1]).delta,[0,0,0,42]);
  assert.equal(compareFrames(rows[0],rows[1]).caution,false);
  assert.match(compareFrames(rows[1],rows[2]).note,/刀具不同/);
  assert.equal(compareFrames(rows[0],rows[2]).delta[1],null);
});

test('受限账号没有程序轨道信息、段快照或程序入口，只有可见读数',()=>{
  const trace=makeTrace({samples:[sample(1),sample(2,{program:'SECRET'})]},false);
  assert.doesNotMatch(JSON.stringify(trace),/SECRET|O5021|N0120/);
  const html=inspectFrame({trace,row:trace.rows[1],engineering:false,tasks:false});
  assert.match(html,/无程序查看权限/);
  assert.doesNotMatch(html,/monitor-link|SECRET|O5021|N0120/);
  assert.equal(trace.rows[1].values[0],1080);
});

test('有通道的深入分析独享时间轴，日常巡检、运行效率和人工工位保留原页面',()=>{
  const station={id:'s',areaId:'w',code:'S1',type:'mill',active:true};
  const d={stations:[station],areas:[],tasks:[],channels:[{stationId:'s',id:'c'}]};
  const ctx={d,s:{id:'s',monitor:monitorDefaults()},can:k=>k==='tasks.read'};
  assert.match(monitor(ctx).body,/id="monitor-chart"/);
  ctx.s.monitor.view='analysis';
  assert.match(monitor(ctx).body,/class="rt-plot"/);
  assert.doesNotMatch(monitor(ctx).body,/id="monitor-chart"|联合分析/);
  ctx.s.monitor.analysis='efficiency';
  assert.match(monitor(ctx).body,/id="monitor-efficiency"/);
  assert.match(monitor(ctx).body,/运行时间轴/);
  station.type='qc';
  assert.doesNotMatch(monitor(ctx).body,/class="rt-plot"/);
});
