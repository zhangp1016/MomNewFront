import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorStatus, sampleMonitor, selectReplay, renderMonitor} from '../src/monitor.js';
import {machines,snapshot} from '../src/data.js';

const orders=snapshot({phase:'ready'});
const model=id=>machines.find(m=>m.id===id);
const machine=model('CNC-02');
const running=monitorStatus(machine,orders);

test('设备监控以当前任务及批次数量为准，未分配和异常状态不模拟运行',()=>{
  assert.equal(running.executing,true);
  assert.equal(running.remaining,64);
  assert.equal(running.attachment.name,running.program.name);
  const fault=monitorStatus(model('CNC-04'),orders);
  const idle=monitorStatus(model('CNC-05'),orders);
  assert.equal(fault.fault,true);
  assert.equal(idle.remaining,null);
  for(const [id,status,state] of [['CNC-04',fault,'报警'],['CNC-05',idle,'待机']]){
    const {live}=sampleMonitor(model(id),status,0,false,{});
    assert.equal(live.state,state);
    assert.ok(live.values.every(n=>n===0));
    const ui=renderMonitor(model(id),status,true,false);
    assert.match(ui,/data-action="monitor-stop" disabled/);
    assert.doesNotMatch(ui,/undefined|NaN/);
  }
  const batch={...orders[1],operations:[{...running.operation,batchId:'b',batchQuantity:10,done:4}]};
  const active=monitorStatus(machine,[batch]);
  assert.equal(active.remaining,12);
  assert.match(renderMonitor(machine,active,false,false),/4 \/ 10 件/);
});

test('历史回放与实时采样分开计数，暂停、倍速、采样过期均有边界',()=>{
  const options={};
  const tick=(n,paused=false)=>sampleMonitor(machine,running,n,paused,options);
  const start=tick(0);
  assert.equal(options.stats.observed,1);
  assert.equal(start.live,tick(0).live);
  assert.equal(options.stats.observed,1);
  const stop=tick(1,true);
  assert.equal(stop.live.state,'暂停');
  assert.equal(stop.live.elapsed,start.live.elapsed);
  assert.equal(options.stats.paused,1);
  selectReplay(options,-1);
  const replay=tick(2);
  assert.equal(replay.selected.tick,0);
  assert.equal(replay.live.tick,2);
  assert.equal(replay.history,true);
  Object.assign(options,{replayPlaying:true,replayAdvance:true,replaySpeed:4});
  assert.equal(tick(3).selected.tick,3);
  assert.equal(options.replayPlaying,false);
  selectReplay(options,-1000);
  for(let i=4;i<401;i++)tick(i);
  assert.equal(options.samples.length,360);
  assert.equal(options.selectedTick,options.samples[0].tick);
  assert.equal(options.stats.observed,401);
  delete options.selectedTick;
  assert.equal(tick(400).history,false);
  assert.equal(options.stats.observed,401);
});
