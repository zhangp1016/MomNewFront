// Run with node --test docs/adaptive-study/study.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import './model.js'
const {compare, fixture, audit, scenarios, modes} = globalThis.FeedStudy

test('Reference is 200 mm at 50 mm/s. All methods traverse the same interval in order.', () => {
  for (const scenario of scenarios) {
    for (const cap of [100,110]) {
      const {runs} = compare({scenario,cap})
      assert.equal(runs.base.ms,4000)
      assert.equal(runs.base.exceedMm.toFixed(2),({repeat:'40.00',shift:'40.00',extra:'52.00',flat:'0.00'})[scenario])
      for (const k of modes) {
        const r = runs[k]
        assert.ok(r.exceedMs>=0 && r.exceedMs<=r.ms)
        assert.ok(r.exceedMm>=0 && r.exceedMm<=runs.base.exceedMm+1e-7)
        assert.equal(r.points[0].x,0)
        assert.equal(r.points.at(-1).x,200)
        assert.ok(r.points.every((p,i)=>p.r>=0.7 && p.r<=cap/100 && (!i || p.x>r.points[i-1].x)))
        if (cap===100) assert.ok(r.ms>=4000)
      }
    }
  }
})

test('History is independent of future stock and online delay. Missing coverage blocks the plan.', () => {
  const ref=compare()
  assert.deepEqual(ref.plan.map(p=>p.ratio),[1,1,1,0.708,0.703,1,1,1,1,1])
  for (const scenario of scenarios) {
    assert.deepEqual(compare({scenario,period:250,lag:500}).plan,ref.plan)
  }
  const sparse=compare({history:250})
  assert.equal(sparse.runs.next,null)
  assert.equal(sparse.runs.hybrid,null)
  assert.deepEqual(sparse.runs.online,ref.runs.online)
  assert.deepEqual(compare({lag:250,period:250}).runs.next,ref.runs.next)
  assert.ok(compare({history:100}).runs.next)
})

test('Reproduce the report table and adverse cases, including stale plans', () => {
  const expected = {
    repeat:['40.00/4.000','3.22/4.401','1.32/4.330','1.32/4.417'],
    extra:['52.00/4.000','8.09/4.567','13.32/4.330','5.86/4.587'],
    shift:['40.00/4.000','3.43/4.409','24.32/4.330','0.00/4.630'],
    flat:['0.00/4.000','0.00/4.000','0.00/4.330','0.00/4.330']
  }
  for(const scenario of scenarios) {
    const {runs}=compare({scenario})
    assert.deepEqual(modes.map(k=>runs[k].exceedMm.toFixed(2)+'/'+(runs[k].ms/1000).toFixed(3)),expected[scenario])
  }
  assert.ok(compare({cap:110}).runs.next.peak>compare().runs.base.peak)
  assert.ok(compare({cap:110}).runs.next.ms>4000)
})

test('Scan 100 initial offsets per pair. A late observation can miss the whole event.', () => {
  for (const [period,lag,lo,hi] of [[10,30,'3.22','3.67'],[100,100,'6.88','11.95'],
    [250,250,'14.75','27.00'],[1000,500,'27.61','40.00']]) {
    const a=Array.from({length:100},(_,phase)=>compare({period,lag,phase}).runs.online.exceedMm)
    assert.equal(Math.min(...a).toFixed(2),lo)
    assert.equal(Math.max(...a).toFixed(2),hi)
  }
})

test('Illustrative audit distinguishes a geometry match from scope leakage and unknowns', () => {
  for(const [kind,code] of Object.entries({simple:'geometry',leak:'scope',bend:'path',split:'count',macro:'unsupported'}))
    assert.equal(fixture(kind).code,code)
  const {before,after}=fixture('simple')
  assert.equal(audit(before,before).code,'same')
  for (const [patch,code] of [[{f:1200},'limits'],[{x:40000.1},'unsupported'],[{radius:0},'unsupported'],[{id:3},'path']]) {
    const changed=structuredClone(after)
    Object.assign(changed[1],patch)
    assert.equal(audit(before,changed).code,code)
  }
  delete after[0].f
  assert.equal(audit(before,after).code,'structure')
  delete before[0].f
  assert.equal(audit(before,after).code,'entry')
})

test('Invalid simulation inputs cannot run', () => {
  for (const c of [{period:0},{history:-1},{lag:0.5},{phase:100},{scenario:'other'},{cap:120}])
    assert.throws(()=>compare(c))
})

test('Changing spindle speed only does not change time in the per-minute example', () => {
  const [base,only,paired]=globalThis.FeedStudy.speeds(7200)
  assert.equal(only.seconds,base.seconds)
  assert.equal(only.tooth.toFixed(4),'0.0417')
  assert.equal(paired.tooth,base.tooth)
  assert.equal(paired.f,1440)
  assert.equal(paired.seconds,5)
  assert.equal(globalThis.FeedStudy.speeds(4800)[2].seconds,7.5)
})

test('Independent parallel waits are bounded by the longer path', () => {
  const {overlap}=globalThis.FeedStudy
  assert.deepEqual(overlap(2000,1900),{remaining:400,before:2400,after:1900,saved:500})
  assert.equal(overlap(3000,3000).saved,0)
  assert.equal(overlap(3000,0).saved,2400)
  assert.equal(overlap(0,0).saved,0)
  assert.throws(()=>overlap(-1,0))
})
