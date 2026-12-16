import test from 'node:test';
import assert from 'node:assert/strict';
import {machines,snapshot} from '../src/data.js';
import {monitorStatus,readings,sampleMonitor,selectReplay,guardState} from '../src/monitor/signals.js';
import {renderMonitor,monitorDefaults} from '../src/monitor.js';
import {stateRuns,renderAnalysis,sparkline} from '../src/monitor/analysis.js';
import {programEvidence,renderProgram} from '../src/monitor/program.js';
import {renderDetails,eventRows} from '../src/monitor/details.js';

const orders=snapshot({phase:'ready'});
const device=id=>machines.find(machine=>machine.id===id);
const status=id=>monitorStatus(device(id),orders);
const m=device('CNC-02'),run=status(m.id);
const clock=(n,options,paused=false)=>sampleMonitor(m,run,n,paused,options);

test('车间与全景只对有运行反馈的预置加工任务提供节拍估算',()=>{
  assert.equal(run.remaining,64);
  for(const id of ['CNC-01','CNC-03','CNC-04','CNC-05','QC-01'])assert.equal(status(id).remaining,null);
  const custom={...run.order,id:'MO-CUSTOM',operations:[run.operation]};
  const statusCustom=monitorStatus(m,[custom]);
  assert.equal(statusCustom.executing,true);
  assert.equal(statusCustom.remaining,null);
});

test('工序执行中、机床未采集时不显示零值或伪造的程序与机床回执',()=>{
  const idle=device('CNC-03'),s=status(idle.id),options={scenario:'stopped'};
  const {live}=sampleMonitor(idle,s,1,false,options);
  assert.equal(s.executing,true);assert.equal(s.running,false);
  assert.equal(live.state,'未采集');
  assert.ok(live.values.every(v=>v===null));
  assert.ok(readings(idle,s,5).every(m=>m.value===null));
  assert.equal(live.available,false);assert.equal(live.moving,false);
  assert.equal(live.hasProgramPosition,false);
  assert.equal(live.guard.mode,'不可用');
  assert.equal(programEvidence(s,live).issued,null);
  assert.equal(programEvidence(s,live).executing,null);
  assert.equal(options.stats.observed,0);
  assert.match(renderDetails(idle,s,{tab:'guard'}),/未接入采集协议/);
  assert.doesNotMatch(renderDetails(idle,s,{tab:'guard'}),/monitor-scenario/);
});

test('刀具监护只读演示分别表达崩刃预警、请求未确认和收到停止反馈',()=>{
  const options={scenario:'normal'};
  assert.equal(clock(0,options).live.state,'执行中');
  options.scenario='chip';
  const alert=clock(1,options).live;
  assert.equal(alert.guard.feedback,'未请求停机');assert.equal(alert.advancing,true);
  options.scenario='break';
  const uncertain=clock(2,options).live;
  assert.equal(uncertain.state,'待核实');
  assert.equal(uncertain.guard.action,'已请求停机');assert.equal(uncertain.guard.feedback,'等待机床反馈');
  assert.ok(uncertain.values.every(v=>v===null));assert.equal(uncertain.hasProgramPosition,false);
  assert.equal(uncertain.elapsed,alert.elapsed);assert.equal(uncertain.advancing,false);
  assert.equal(options.stats.observed,2);
  options.scenario='stopped';
  const stopped=clock(3,options).live;
  assert.equal(stopped.state,'已停机');
  assert.ok(stopped.values.every(v=>v===0));assert.equal(stopped.advancing,false);
  assert.equal(stopped.guard.feedback,'机床反馈已停止');
  assert.equal(options.stats.observed,3);assert.equal(options.stats.paused,1);
  const review=eventRows(options.samples).slice(0,3);
  assert.deepEqual(review.map(row=>row.guard.id),['stopped','break','chip']);
  selectReplay(options,-1);
  const replay=clock(4,options);
  assert.equal(replay.selected.guard.id,'break');assert.equal(replay.live.guard.id,'stopped');
  assert.equal(run.operation.done,48);assert.equal(run.order.good,32);
});

test('同秒切换场景幂等，缺口不计入效率，无效样本不连接趋势',()=>{
  const o={};
  clock(0,o);o.scenario='break';clock(0,o);
  assert.equal(o.stats.observed,0);assert.equal(o.shiftStats.observed,0);
  o.scenario='stopped';clock(0,o);clock(0,o);
  assert.equal(o.samples.length,121);assert.equal(o.stats.observed,1);assert.equal(o.stats.paused,1);
  assert.equal(o.shiftStats.paused,1);
  const events=eventRows(o.samples,o.changes);
  assert.deepEqual(events.slice(0,2).map(s=>s.guard.id),['stopped','break']);
  o.selectedTick=events[1].tick;o.selectedRevision=events[1].revision;
  const history=clock(0,o);
  assert.equal(history.selected.guard.id,'break');
  assert.ok(history.series.at(-1).values.every(v=>v===null));
  assert.equal(history.live.guard.id,'stopped');
  assert.equal(o.samples.at(-1).guard.id,'stopped');
  assert.equal(o.stats.observed,1);
  selectReplay(o,1);
  assert.equal(clock(0,o).selected.guard.id,'stopped');
  const line=sparkline([31,33,null,null,20,30],100,3);
  assert.equal((line.match(/<polyline/g)??[]).length,2);
  assert.doesNotMatch(line,/null|NaN|Infinity/);
  assert.deepEqual(stateRuns([{state:'执行中',moving:true},{state:'执行中',moving:true},{state:'未采集'}]),[
    {name:'运行',start:0,end:2},{name:'未采集',start:2,end:3}
  ]);
});

test('工序版本、传输、回读和运行程序号各有证据，回读版本相同不代表内容已校验',()=>{
  const live=clock(0,{}).live;
  assert.equal(run.programNumber,'O0249');
  assert.match(run.attachment.text,/^O0249$/m);
  const matching=programEvidence(run,live);
  assert.equal(matching.registered,'V1.0');assert.equal(matching.issued,'V1.0');
  assert.equal(matching.readback,'V1.0');assert.equal(matching.executing,'O0249');
  assert.match(renderProgram(m,run,{samples:[live]}),/仅有程序号 · 版本未核验/);
  const sameVersion=programEvidence(run,live,'content');
  assert.equal(sameVersion.readback,sameVersion.registered);
  assert.equal(sameVersion.contentMatch,false);
  assert.equal(sameVersion.result,'内容不一致');
  assert.match(renderProgram(m,run,{samples:[live],versionScenario:'content'}),/ALTERED SAMPLE/);
  assert.equal(matching.contentMatch,true);
  assert.equal(programEvidence(run,live,'mismatch').result,'版本不一致');
  assert.equal(programEvidence(run,live,'missing').result,'未核验');
  assert.equal(programEvidence(run,live,'missing').executing,'O0249');
  assert.equal(programEvidence({...run,seed:false},null).issued,null);
  assert.equal(programEvidence({...run,attachment:null},null).readback,null);
  const blocked=status('CNC-04');
  assert.equal(guardState(blocked,'break').id,'observe');
  assert.equal(programEvidence(blocked,null).readback,null);
  assert.match(renderDetails(device('CNC-04'),blocked,{tab:'events'}),/未收到控制器报警码/);
});

test('人工终检从报工记录取数，不显示数控采集或加工干预入口',()=>{
  const qc=device('QC-01');
  const s=monitorStatus(qc,snapshot({phase:'reported',good:17,hold:3,operator:'李师傅'}));
  const options=monitorDefaults(qc,'guard');
  assert.equal(options.tab,'events');
  assert.equal(s.reports.length,1);
  const html=renderMonitor(qc,s,false,false,options);
  assert.doesNotMatch(html,/自适应控制|主轴转速|监护|程序与版本|monitor-stop/);
  assert.match(renderDetails(qc,s,options),/报工 20 件/);
  assert.match(renderDetails(qc,s,options),/待判定 3 件/);
  assert.equal(monitorDefaults(m,'guard').tab,'guard');
});

test('各工位的分析视图均可单独渲染，产品与附件作为文本显示',()=>{
  for(const machine of machines){
    const s=status(machine.id),options=monitorDefaults(machine);
    const views=[renderMonitor(machine,s,false,false,options)];
    if(!s.manual){
      views.push(renderProgram(machine,s,options));
      for(const analysis of ['trend','joint','efficiency'])views.push(renderAnalysis(machine,s,{...options,analysis}));
    }
    for(const tab of ['guard','events','tools','archive'])views.push(renderDetails(machine,s,{...options,tab}));
    assert.doesNotMatch(views.join(''),/NaN|undefined|>null</);
  }
  const injected={...run,program:{name:'<img src=x>',version:'A'},attachment:{text:'<script>alert(1)</script>',version:'A'}};
  const safe=renderProgram(m,injected,{});
  assert.doesNotMatch(safe,/<script|<img/);
  assert.match(safe,/&lt;script&gt;/);
});

test('模拟采集中断期间留空，记录最后有效时间，恢复后不补算缺失时间',()=>{
  const options={};
  const start=clock(0,options).live;
  options.disconnected=true;
  const lost=clock(1,options).live;
  assert.equal(lost.quality,'disconnected');
  assert.equal(lost.lastValid,start.time);
  assert.ok(lost.values.every(n=>n===null));
  assert.equal(lost.hasProgramPosition,false);
  assert.equal(programEvidence(run,lost).readback,null);
  assert.equal(guardState(run,'normal',false,true).mode,'不可用');
  assert.doesNotMatch(renderDetails(m,run,{...options,tab:'tools'}),/T06/);
  assert.equal(clock(2,options).live.elapsed,start.elapsed);
  assert.equal(options.stats.observed,1);
  options.disconnected=false;
  const after=clock(3,options).live;
  assert.equal(after.elapsed,start.elapsed+1);assert.equal(options.stats.observed,2);
  assert.equal(after.deviceId,m.id);assert.equal(after.source,'demo');assert.equal(after.quality,'valid');
  assert.equal(after.lastValid,after.receivedAt);
});

test('滚动窗口清理历史事件，不会在切换时复用已过期的事件版本',()=>{
  const o={};
  clock(0,o);
  o.scenario='chip';clock(0,o);
  o.scenario='break';clock(0,o);
  o.scenario='stopped';clock(0,o);
  o.selectedTick=0;o.selectedRevision=2;
  assert.equal(clock(1,o).selected.state,'待核实');
  for(let tick=2;tick<=361;tick++)clock(tick,o);
  assert.equal(o.changes.length,0);
  assert.equal(o.samples.length,360);
  assert.equal(o.selectedRevision,undefined);
  assert.equal(o.selectedTick,2);
  assert.equal(o.stats.paused,362);
});

test('历史任务快照与当前进度隔离，无任务运行时不推断程序位置',()=>{
  const custom={...run,order:{...run.order},operation:{...run.operation}};
  const options={};
  const first=sampleMonitor(m,custom,0,false,options).live;
  assert.equal(first.task.order.good,32);
  custom.order.good=58;custom.operation.done=69;
  selectReplay(options,-75);
  const {selected,live}=sampleMonitor(m,custom,1,false,options);
  assert.equal(selected.task.trial,true);
  assert.equal(selected.task.order,undefined);
  assert.equal(selected.hasProgramPosition,false);
  assert.equal(live.task.order.good,58);assert.equal(first.task.order.good,32);
  assert.equal(first.task.operation.done,48);
  assert.equal(live.task.operation.done,69);
  assert.equal(first.task.attachment,undefined);
  const solo=sampleMonitor(m,monitorStatus(m,[]),0,false,{}).live;
  assert.equal(solo.state,'执行中');
  assert.equal(solo.hasProgramPosition,false);
  assert.equal(solo.task.order,undefined);
});

test('固定回放终点，1 倍速回放不追逐持续增加的最新采样',()=>{
  const options={};clock(0,options);
  selectReplay(options,-2);
  Object.assign(options,{replayPlaying:true,replayAdvance:true,replaySpeed:1,replayEnd:0});
  assert.equal(clock(1,options).selected.tick,-1);
  assert.equal(clock(2,options).selected.tick,0);
  assert.equal(options.replayPlaying,false);
  assert.equal(clock(3,options).live.tick,3);
});
