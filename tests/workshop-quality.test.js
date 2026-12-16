import test from 'node:test';
import assert from 'node:assert/strict';
import {renderProfile,adaptiveQuality} from '../src/workshop-quality.js';

test('画质区分阴影、反射和动画开销，超大画布仍限制实际像素',()=>{
  const high=renderProfile('high',1920,1080,2);
  const standard=renderProfile('standard',1920,1080,2);
  const low=renderProfile('performance',1920,1080,2);
  assert.ok(high.dpr>standard.dpr&&standard.dpr>low.dpr);
  assert.ok(high.reflections&&!standard.reflections);
  assert.equal(low.shadow,0);
  assert.equal(low.fps,0);
  for(const mode of ['auto','standard','performance','high','unrecognized']){
    const profile=renderProfile(mode,3840,2160,3);
    assert.ok(3840*2160*profile.dpr**2<=profile.pixels+1);
  }
  assert.deepEqual(renderProfile('auto',1440,900,1),renderProfile('standard',1440,900,1));
  assert.equal(renderProfile('auto',1440,900,1,true).level,'reduced');
});

test('自动画质忽略短暂卡顿和后台切换，持续掉帧后降档，稳定后恢复',()=>{
  const controller=adaptiveQuality();
  const feed=(time,count)=>Array.from({length:count},()=>controller.sample(time)).filter(Boolean).length;
  assert.equal(feed(60,8),0);
  assert.equal(feed(700,1),0);
  assert.equal(feed(60,10),0);
  assert.equal(feed(60,25),1);
  assert.equal(controller.reduced,true);
  assert.equal(feed(16,120),0);
  assert.equal(feed(33,8),0);
  assert.equal(feed(16,150),1);
  assert.equal(controller.reduced,false);
});
