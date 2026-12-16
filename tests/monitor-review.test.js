import test from 'node:test';
import assert from 'node:assert/strict';
import {machines,snapshot,demoOrder} from '../src/data.js';
import {sampleMonitor,monitorStatus,statusAt,selectReplay,windowStats} from '../src/monitor/signals.js';
import {metrics,normalizeTelemetry} from '../src/monitor/telemetry.js';
import {newJournal,reviewCase,pendingCases,incidentFrame,resolveCase,addDemoFeedback} from '../src/monitor/journal.js';
import {eventRows,toolUsage,renderDetails} from '../src/monitor/details.js';
import {chartWindow,plottedEvents} from '../src/monitor/timeline.js';
import {matchingTask,shopTasks} from '../src/shop-tasks.js';
import {renderOperatorWorkspace} from '../src/operator-workspace.js';
import {lineDifferences,programEvidence,renderProgram} from '../src/monitor/program.js';

function fixture(id='CNC-02'){
  const machine=machines.find(m=>m.id===id);
  const status=monitorStatus(machine,snapshot({phase:'ready'}));
  const options={journal:newJournal(id)};
  const tick=(n,extra={})=>sampleMonitor(machine,status,n,false,Object.assign(options,extra));
  return {machine,status,options,tick};
}
test('每个通道独立判定单位、有效零、采样缺失和过期，不能把错误信号补成零',()=>{
  const packet={deviceId:'a',source:'test',sequence:1,time:1000,receivedAt:1200,intervalMs:1000,
    signals:Object.fromEntries(metrics.map(m=>[m.key,{unit:m.unit,value:0}]))};
  assert.equal(normalizeTelemetry(packet,1200).quality,'valid');
  packet.signals.rpm.unit='rpm';
  packet.signals.load.time=-2100;
  delete packet.signals.power;
  const result=normalizeTelemetry(packet,1200);
  assert.deepEqual(result.values,[null,null,0,null]);
  assert.equal(result.quality,'partial');
  assert.deepEqual(result.channels.map(ch=>ch.quality),['invalid','missing','valid','stale']);
  assert.throws(()=>normalizeTelemetry({}),/缺少/);
});
test('同为定位的两个程序段可以有不同的零值，模拟循环不新增报工',()=>{
  const {tick,status}=fixture();
  const samples=Array.from({length:60},(_,n)=>tick(n).live);
  assert.deepEqual(samples.find(s=>s.cycle===4).values,[0,0,0,0]);
  assert.ok(samples.find(s=>s.cycle===8).values.every(v=>v>0));
  assert.equal(status.remainingCount,32);assert.equal(status.remaining,64);
  assert.equal(status.operation.done,48);assert.equal(status.order.good,32);
});
test('CNC-02 演练事件有对应波形、可比基线和前后各 30 秒的证据，试切无程序',()=>{
  const {tick,options,machine}=fixture();
  tick(0);
  const [entry]=pendingCases(options),frame=incidentFrame(entry);
  assert.equal(entry.kind,'chip');
  assert.equal(frame.stage.block,'N0040');
  assert.equal(frame.values[3],86);assert.equal(frame.reference[3],42);
  assert.equal(frame.values[1],5.8);
  assert.equal(frame.task.tool,'T06 · 立铣刀');
  const trial=options.samples[0],before=statusAt(trial);
  assert.equal(before.trial,true);assert.equal(before.order,undefined);
  assert.doesNotMatch(renderProgram(machine,before,{displaySample:trial}),/MO-0249|O0249/);
  assert.equal(options.stats.observed,1);
  reviewCase(options,entry);
  const {selected,series}=tick(1);
  assert.equal(selected,frame);
  assert.equal(chartWindow(series,selected,60).length,61);
  selectReplay(options,-1);assert.equal(tick(1).selected.tick,entry.tick-1);
  assert.equal(options.stats.observed,2);
});
test('普通程序段滚动超过 24 行和 360 点后，仍保留待处理预警与历史版本',()=>{
  const {tick,options}=fixture();
  for(let i=0;i<=161;i++)tick(i,{scenario:i===25?'chip':'normal',versionScenario:i===25?'content':'match'});
  const entry=pendingCases(options).find(e=>e.kind==='chip'&&e.tick===25);
  assert.ok(entry);
  assert.equal(eventRows(options.samples).slice(0,24).some(e=>e.tick===25),false);
  for(let i=162;i<410;i++)tick(i);
  assert.ok(options.samples[0].tick>25);
  reviewCase(options,entry);
  const {live,selected,history}=tick(410);
  assert.equal(live.versionScenario,'match');assert.equal(selected.versionScenario,'content');
  assert.equal(history,true);assert.equal(selected.tick,25);
  assert.equal(entry.samples.length,61);
  assert.equal(resolveCase(options.journal,entry.id,{person:'王师傅',outcome:'误报',note:'  '}),false);
  assert.equal(resolveCase(options.journal,entry.id,{person:'王师傅',outcome:'误报',note:'复核完成'}),true);
  assert.ok(!pendingCases(options).includes(entry));
  assert.equal(entry.steps.at(-1).person,'王师傅');
});
test('同秒待反馈、采集中断与迟到反馈独立记录，后到的反馈不改写原始证据',()=>{
  const {tick,options}=fixture();
  tick(0);
  tick(0,{scenario:'break'});
  const entry=pendingCases(options)[0];
  tick(0,{disconnected:true});
  assert.equal(pendingCases(options)[0].kind,'signal');
  tick(0,{disconnected:false});
  tick(0,{scenario:'stopped'});
  assert.ok(entry.feedbackAt);
  assert.equal(pendingCases(options).filter(e=>e.kind==='break').length,1);
  assert.equal(incidentFrame(entry).state,'待核实');
  reviewCase(options,entry);
  const {live,selected}=tick(1);
  assert.equal(live.state,'已停机');
  assert.equal(selected.guard.feedback,'等待机床反馈');
  assert.equal(options.stats.observed,2);
});

test('跟进可以补充现场记录，未收到独立反馈前不能把模拟请求结案',()=>{
  const {tick,options}=fixture();
  tick(0,{scenario:'break'});
  const entry=pendingCases(options)[0];
  const review={person:'检验员',outcome:'检查完成',note:'已登记'};
  assert.equal(resolveCase(options.journal,entry.id,review),false);
  assert.equal(resolveCase(options.journal,entry.id,{...review,outcome:'继续跟进'}),true);
  assert.equal(entry.closed,false);
  tick(1,{disconnected:true});
  assert.equal(resolveCase(options.journal,entry.id,review),false);
  tick(2,{disconnected:false,scenario:'stopped'});
  assert.equal(resolveCase(options.journal,entry.id,review),true);
  assert.equal(resolveCase(options.journal,entry.id,review),false);
  assert.deepEqual(entry.steps.map(s=>s.label),['疑似断刀 · 模拟请求停机','继续跟进','收到独立停止反馈','检查完成']);
  assert.equal(incidentFrame(entry).state,'待核实');
});

test('回读对比列出各个变化行，保留空格及换行符，历史快照保留原差异',()=>{
  const {tick,status,options,machine}=fixture();
  tick(0,{versionScenario:'content'});
  const entry=pendingCases(options)[0];
  tick(1,{versionScenario:'match'});
  const frame=incidentFrame(entry),before=statusAt(frame);
  const e=programEvidence(before,frame,frame.versionScenario);
  const rows=lineDifferences(e.expected,e.received);
  assert.deepEqual(rows.map(r=>r.line),[1,6]);
  assert.match(rows.at(-1).before,/N0040/);
  assert.match(renderProgram(machine,before,{displaySample:frame,versionScenario:frame.versionScenario}),/data-diff-line="6"/);
  assert.equal(programEvidence(status,options.displaySample).contentMatch,true);
  assert.equal(lineDifferences('a\nb\n','a\r\nb ').length,3);
  assert.deepEqual(lineDifferences('a',null),[]);
});
test('关联任务严格匹配设备、工序、明细和批次，不切换人员也不开放报工',()=>{
  const {tick}=fixture('CNC-04');
  const task=tick(0).live.task,report={phase:'ready'};
  const tasks=shopTasks(snapshot(report),new Set(),demoOrder,report);
  const found=matchingTask(tasks,'CNC-04',task);
  assert.equal(found.order.id,'MO-0250');
  assert.equal(found.op.name,'钻孔');
  assert.equal(matchingTask(tasks,'CNC-01',task),null);
  assert.equal(matchingTask([found,found],'CNC-04',task),null);
  assert.equal(matchingTask([{...found,modern:true}],'CNC-04',task),null);
  const record={...task,operation:{...task.operation,itemId:found.item.id},batchId:found.batch.id};
  assert.ok(matchingTask([{...found,modern:true}],'CNC-04',record));
  assert.equal(matchingTask([{...found,modern:true}],'CNC-04',{...record,batchId:'XX'}),null);
  const html=renderOperatorWorkspace({tasks,machines,actor:'张师傅',station:'',query:'',report,notice:'',preview:'',
    selected:found.key,monitorVisit:{key:found.key,from:'CNC-04 · 换刀后首件待确认'}});
  assert.match(html,/返回设备全景/);assert.match(html,/首件待确认/);
  assert.doesNotMatch(html,/id="site-actor"|<form|data-action="production-task"/);
});

test('设备级有效时长与四通道完整率分开累计，缺少功率不影响负载，过期负载不回填',()=>{
  const {tick,options}=fixture();
  tick(0);
  const partial=tick(1,{profile:'partial'}).live;
  assert.equal(partial.quality,'partial');
  assert.equal(partial.values[1],null);
  assert.ok(partial.values[3]>0);
  const stale=tick(2,{profile:'stale'}).live;
  assert.equal(stale.channels[3].lastValid,partial.time);
  assert.equal(stale.channels[3].quality,'stale');
  assert.equal(stale.values[3],null);
  assert.equal(stale.reference[3],null);
  assert.equal(pendingCases(options)[0].kind,'stale');
  assert.equal(pendingCases(options)[1].kind,'partial');
  tick(3,{disconnected:true});
  tick(4,{disconnected:false,profile:'full'});
  assert.equal(options.stats.expected,5);
  assert.equal(options.stats.observed,4);
  assert.equal(options.stats.complete,2);
  const historical=windowStats([partial,stale]);
  assert.equal(historical.observed,2);
  assert.equal(historical.complete,0);
});
test('零值与缺失、过期、无效单位及未知质量语义独立，错误值不进入趋势',()=>{
  const packet={deviceId:'CNC-02',sequence:1,source:'demo',time:1000,receivedAt:1000,intervalMs:1000,
    signals:{rpm:{value:1,unit:'r/min',quality:'vendor'},feed:{value:0,unit:'mm/min'},load:{value:9,unit:'%',time:4000}}};
  const sample=normalizeTelemetry(packet,1000);
  assert.deepEqual(sample.values,[null,null,0,null]);
  assert.deepEqual(sample.channels.map(c=>c.quality),['invalid','missing','valid','invalid']);
  assert.equal(normalizeTelemetry({...packet,signals:null},1000).quality,'missing');
});
test('刀具计数的单位、来源、递增或递减方向、实例和限值均不可省略',()=>{
  const record={id:'T06-017',source:'预置台账',unit:'分钟',direction:'up',value:72,limit:120};
  assert.deepEqual(toolUsage(record),{used:72,percent:60,remaining:48});
  assert.equal(toolUsage({...record,direction:'down'}).percent,40);
  for(const key of Object.keys(record))assert.equal(toolUsage({...record,[key]:null}),null);
  assert.equal(toolUsage({...record,limit:0}),null);
  const {tick,status,machine}=fixture();
  assert.match(renderDetails(machine,status,{tab:'tools',displaySample:tick(0).live}),/T06-017/);
  assert.doesNotMatch(renderDetails(machine,status,{tab:'tools',displaySample:tick(1,{disconnected:true}).live}),/T06-017/);
});

test('相同采样序号跨会话不复用事件标记，同秒修订能找到原始时间点',()=>{
  const {tick,options}=fixture();
  tick(0);
  const frame=tick(0,{scenario:'break'}).live;
  const entry=pendingCases(options)[0];
  entry.time=frame.time+900;
  assert.equal(plottedEvents([frame],options)[0].sample,frame);
  assert.equal(plottedEvents([{...frame,session:frame.session+1}],options).length,0);
  tick(1,{scenario:'normal'});
  tick(2,{scenario:'break'});
  const latest=pendingCases(options)[0];
  assert.equal(addDemoFeedback(options.journal,entry.id,entry.time+1000),true);
  assert.equal(addDemoFeedback(options.journal,entry.id,entry.time+2000),false);
  assert.equal(latest.feedbackAt,undefined);
  assert.equal(incidentFrame(entry).guard.id,'break');
  reviewCase(options,entry);
  assert.equal(plottedEvents(options.lockedSeries,options).filter(m=>m.entry).length,1);
});
