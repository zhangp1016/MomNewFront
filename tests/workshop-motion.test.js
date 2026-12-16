import test from 'node:test';
import assert from 'node:assert/strict';
import {stationVisual,advanceStation} from '../src/workshop-motion.js';
import {workshopIssues} from '../src/pages/workshop.js';
import {machines,snapshot,assignment} from '../src/data.js';

test('设备状态灯只依赖采集状态，未采集、待机、人工工位和异常任务均不驱动机械',()=>{
  const orders=snapshot({phase:'ready'});
  const signals=machines.map(m=>stationVisual(m.runtime,assignment(m.id,orders).operation?.state));
  assert.deepEqual(signals.map(s=>s.light),['amber','green','red','amber',null,null]);
  assert.equal(signals.filter(s=>s.moving).length,1);
  assert.equal(stationVisual('运行','异常').moving,false);
  assert.equal(stationVisual('未采集','执行中').moving,false);
  assert.equal(stationVisual('人工工位','待判定').alert,true);
});
test('模拟仅更新可动部件，未采集时保持静止',()=>{
  const poses=[];
  const entry={item:{type:'mill'},spin:0,p:{userData:{importedAsset:{pose:(...args)=>poses.push(args)}}}};
  for(const state of ['待机','运行','未采集','告警']){
    entry.visual=stationVisual(state,'执行中');
    advanceStation(entry,3,.1);
  }
  assert.equal(poses.length,1);
  assert.ok(poses[0][0][0]>0&&poses[0][1]>0);
  assert.equal(poses[0][2],'执行中');
});

test('概况区分设备告警、工序异常和待判定，重复原因只列一次',()=>{
  const assignments=new Map([
    ['M1',{order:{id:'A'},operation:{state:'异常',note:'待复核'}}],
    ['M2',{order:{id:'B',hold:3},operation:{state:'待判定'}}],
    ['M3',{order:{id:'C'},operation:{state:'异常'}}]
  ]);
  const issues=workshopIssues([
    {id:'M1',runtime:'告警'},{id:'M2',runtime:'人工工位'},{id:'M3',runtime:'未采集'},
    {id:'M4',runtime:'告警'},{id:'M5',runtime:'运行'}
  ],assignments);
  assert.deepEqual(issues.map(i=>i.reason),['待复核','3 件待判定','工序异常','设备告警']);
  assert.deepEqual(issues.filter(i=>i.alarm).map(i=>i.id),['M1','M4']);
});
