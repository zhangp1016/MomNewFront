import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowed,compare,draftFor,estimate,guardState,pending,resultLabel,templates} from '../src/factory/guard-policy.js';

test('每个预置模板的三个档位都能解释回测结果，短峰、空转和缺采不累计',()=>{
  for(const [key,meta] of Object.entries(templates)){
    let previous=-1;
    for(const [threshold,count] of meta.levels){
      const rule={threshold,count};
      const current=compare(key,rule,'typical');
      assert.ok(current.hit>previous,key);
      previous=current.hit;
      for(const sample of ['brief','idle','gap'])assert.equal(compare(key,rule,sample).hit,-1,key+' '+sample);
    }
  }
  assert.equal(compare('breakage',{threshold:65,count:3},'typical').threshold,14);
  assert.equal(compare('breakage',{threshold:90,count:5},'typical').hit,-1);
});

test('单机许可不会自动激活模板，人工确认许可不能用于自动请求或其他动作',()=>{
  const guard={permits:{hold:{level:'manual'}}};
  assert.equal(allowed(guard,{mode:'alert',action:null}),true);
  assert.equal(allowed(guard,{mode:'manual',action:'hold'}),true);
  assert.equal(allowed(guard,{mode:'auto',action:'hold'}),false);
  assert.equal(allowed(guard,{mode:'manual',action:'stop'}),false);
  guard.permits.hold.level='auto';
  assert.equal(allowed(guard,{mode:'auto',action:'hold'}),true);
});

test('授权往返保留草稿，同一模板并发修改提示过期，换机后清除草稿',()=>{
  const rule={enabled:true,threshold:65,count:3,mode:'alert',action:null};
  const guard={templates:{breakage:rule}};
  const ctx={d:{observations:{channel:{stationId:'A',id:'C1'},guard}},s:{id:'A',monitor:{}}};
  const state=guardState(ctx);
  state.drafts.breakage={base:rule,rule:{...rule,threshold:75}};
  assert.ok(draftFor(guardState(ctx),guard).dirty);
  guard.templates.breakage={...rule,count:4};
  assert.ok(draftFor(guardState(ctx),guard).stale);
  ctx.d.observations.channel.id='C2';
  assert.deepEqual(guardState(ctx).drafts,{});
  ctx.s.id='B';
  assert.equal(guardState(ctx),null);
});

test('回执、采集反馈与确认期限是独立的状态',()=>{
  const run={action:'hold',detected:1,deadline:45001};
  assert.ok(pending(run));
  run.requested=2;
  assert.ok(!pending(run));
  run.acknowledged=3;
  assert.equal(resultLabel(run),'已受理，待反馈');
  assert.equal(resultLabel({...run,verified:4}),'进给已保持');
  assert.equal(resultLabel({...run,end:'unconfirmed'}),'动作未证实');
  assert.equal(resultLabel({...run,end:'revoked'}),'已撤销或到期');
});

test('自适应试算有上下界，不生成反馈，异常后停止建议',()=>{
  for(const floor of [70,80,95]){
    const rows=estimate({condition:'rising',target:45,floor});
    assert.equal(rows.length,20);
    assert.ok(rows.some(r=>r[2]<100));
    assert.ok(rows.every(r=>r[2]>=floor&&r[2]<=100&&r[3]==null));
  }
  for(const condition of ['gap','alarm','timeout']){
    const rows=estimate({condition,target:60,floor:80});
    assert.ok(rows.length<20);
    assert.equal(rows.at(-1)[2],null);
  }
});

test('持续高负载试算尊重本机已应用的过载模板，触发点不再给出倍率',()=>{
  const demo={condition:'high',target:60,floor:80};
  const rule={enabled:true,threshold:65,count:3};
  const rows=estimate(demo,rule);
  assert.ok(rows.length<20);
  assert.ok(rows.slice(-3).every(r=>r[1]>=65));
  assert.equal(rows.at(-1)[2],null);
  assert.equal(estimate(demo,{...rule,enabled:false}).length,20);
  assert.equal(resultLabel({adaptive:demo,end:'guard'}),'监护报警退出');
});
