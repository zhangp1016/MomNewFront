/* Offline counterfactuals only. No controller, file, or network access.
   All process values, limits and response constants are synthetic. */
globalThis.FeedStudy = (() => {
  'use strict'
  const length = 200, n = 10, segment = length / n, v = 0.05 // mm/ms at 100%
  const floor = 0.70, idle = 10, limit = 70, target = 62
  const modes = ['base', 'online', 'next', 'hybrid']
  const scenarios = ['repeat', 'shift', 'extra', 'flat']
  const regions = {repeat:[[60,100]], extra:[[60,100],[142,154]], shift:[[85,125]], flat:[]}
  const defaults = { scenario: 'repeat', period: 10, phase: 0, lag: 30, history: 10, cap: 100 }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
  const segmentAt = x => Math.min(n-1, Math.floor(x / segment))
  function stock(x, scenario) {
    // Coefficient of the cutting component at baseline feed, indexed by travel.
    const i = regions[scenario].findIndex(([a,b]) => x>=a && x<b)
    return 36 + 2 * Math.sin(x / 11) + (i<0 ? 0 : i===0 ? 35 : 40)
  }
  function reading(x, r, scenario) {
    return idle + stock(x, scenario) * r ** 0.85
  }
  function learn(period, cap) {
    // Five reference runs at constant speed. No observations of the test piece.
    const cells = Array.from({length:n}, () => [])
    for (let run=0; run<5; run++) {
      const samples = Array.from({length:n}, () => [])
      for (let ms = Math.floor(period*(run+0.5)/5); ms < length/v; ms += period) {
        const x = ms*v
        samples[segmentAt(x)].push(reading(x,1,'repeat') + (run-2)*0.55 + Math.sin(ms/19+run))
      }
      samples.forEach((a,i) => cells[i].push(a))
    }
    return cells.map(runs => {
      const count = Math.min(...runs.map(r => r.length))
      if (count < 3) return { count, ratio:null }
      const typicalPeak = runs.map(r => Math.max(...r)).sort((a,b) => a-b)[2]
      // Illustrative linear estimate intentionally differs from the plant.
      const ratio = clamp((target-idle)/(typicalPeak-idle), floor, cap/100)
      return {count, ratio:Math.floor(1000*ratio)/1000}
    })
  }
  function simulate(mode, config, plan) {
    const {scenario, period, lag, cap} = config
    const feedback = mode === 'online' || mode === 'hybrid'
    const scheduled = mode === 'next' || mode === 'hybrid'
    if (scheduled && plan.some(p => p.ratio === null)) return null
    let x=0, r=1, bound=1, ms=0, exceedMs=0, exceedMm=0, peak=0
    const points = [], pending = []
    const edges = regions[scenario].flat()
    const gain = 1 - Math.exp(-1/35) // first-order response, 1 ms integration
    while (x < length) {
      const load = reading(x,r,scenario)
      if (feedback && ms % period === Math.floor(period*config.phase/100)) {
        // Delayed measurement and its own feed, never tomorrow's stock profile.
        pending.push({due:ms+lag, load, feed:r})
      }
      if (pending.length && pending[0].due === ms) {
        const m = pending.shift()
        if (m.load > target+2) {
          bound = Math.min(bound, Math.max(floor, m.feed*(target-idle)/(m.load-idle)))
        } else if (m.load < target-2) {
          bound = Math.min(cap/100, bound+0.0006*period)
        }
      }
      const preset = scheduled ? plan[segmentAt(x)].ratio : mode === 'base' ? 1 : cap/100
      const command = feedback ? Math.min(preset,bound) : preset
      const dt = Math.min(1,(length-x)/(v*r))
      const dx = v*r*dt
      // Split only the ground-truth integral at discontinuities. No access to
      // these edges in the online decision, including between observations.
      const edge = edges.find(s=>s>x && s<x+dx)
      const head = edge===undefined ? dx : edge-x
      const tailLoad = edge===undefined ? load : reading(edge,r,scenario)
      const over = (load>limit ? head : 0) + (tailLoad>limit ? dx-head : 0)
      exceedMm += over
      exceedMs += over/(v*r)
      peak = Math.max(peak, load, tailLoad)
      if (ms%4 === 0) points.push({x, r, load})
      x = dt < 1 ? length : Math.round((x+dx)*1e10)/1e10
      r += (command-r)*gain
      ms += dt
    }
    points.push({x:length, r, load:reading(length,r,scenario)})
    return {ms, exceedMs, exceedMm, peak, points}
  }
  function compare(input={}) {
    const c = {...defaults,...input}
    if (!scenarios.includes(c.scenario) || ![100,110].includes(c.cap)
        || !Number.isInteger(c.phase) || c.phase<0 || c.phase>=100
        || ![c.history,c.period].every(p => Number.isInteger(p) && p>=1 && p<=1000)
        || !Number.isInteger(c.lag) || c.lag<0 || c.lag>1000) throw new Error('参数不在试算范围内')
    const plan = learn(c.history, c.cap)
    const runs = Object.fromEntries(modes.map(mode => [mode, simulate(mode,c,plan)]))
    return {config:c, plan, runs}
  }

  // Typed teaching records, not a G-code interpreter. A fixed entry point and
  // setup, absolute XYZ in integer micrometres, fixed spindle, no other modes.
  // Absence of F means the preceding explicit feed is still in effect.
  const example = () => [
    {id:1,op:'line',x:20000,y:0,z:0,f:3000},
    {id:2,op:'line',x:40000,y:0,z:0,f:3000},
    {id:3,op:'line',x:60000,y:0,z:0,f:3000},
    {id:4,op:'line',x:80000,y:0,z:0,f:3000}
  ]
  function audit(before,after) {
    const own = (p,key) => Object.hasOwn(p,key)
    const allowed = ['id','op','x','y','z','f']
    const valid = p => p && typeof p === 'object' && !Array.isArray(p)
      && Object.keys(p).every(k => allowed.includes(k)) && p.op === 'line'
      && ['id','x','y','z'].every(k => own(p,k) && Number.isSafeInteger(p[k]))
      && (!own(p,'f') || (Number.isSafeInteger(p.f) && p.f>0))
    const fail = (code,reason) => ({code,reason})
    if (![before,after].every(Array.isArray) || before.length!==4 || after.length!==4)
      return fail('count','动作数量改变，拒绝拆段或合段。')
    let f0, f1, changes = 0
    for (let i=0;i<4;i++) {
      const a = before[i], b = after[i]
      if (!valid(a) || !valid(b))
        return fail('unsupported','有未知字段、宏、非直线动作或非法数值，停止判定。')
      if (a.id!==i+1 || b.id!==a.id || ['x','y','z'].some(k=>a[k]!==b[k]))
        return fail('path','第 '+(i+1)+' 段端点或顺序改变。即使终点相同也拒绝。')
      if (own(a,'f') !== own(b,'f'))
        return fail('structure','增加或移除了进给字段，超出原位置改值的范围。')
      f0 = a.f ?? f0
      f1 = b.f ?? f1
      if (!f0 || !f1) return fail('entry','入口进给未知，无法确认继承关系。')
      if (f0===f1) continue
      if (i!==1) return fail('scope','第 '+(i+1)+' 段的有效进给也改变了，超出只允许第 2 段的范围。')
      if (f1 < 2100 || f1>f0) return fail('limits','目标进给超出本例的虚拟审批范围。')
      changes++
    }
    return changes ? {code:'geometry',reason:'四段的有序直线几何相同，仅第 2 段有效进给改变。控制器插补、实机和质量仍未验证。'}
      : fail('same','没有有效改动。')
  }
  function fixture(kind) {
    const before=example(), after=example()
    after[1].f=2400
    if (kind==='leak') { delete before[2].f; delete after[2].f }
    else if (kind==='bend') after[1].y=1
    else if (kind==='split') after.splice(1,0,{...after[1], x:30000})
    else if (kind==='macro') before[3].op=after[3].op='macro'
    else if (kind!=='simple') throw new Error('未知案例')
    return {before,after, ...audit(before,after)}
  }
  // Independent steady milling and concurrent-event examples. No optimizer
  // connects the demonstration values to a real machine or recipe.
  function speeds(rpm) {
    if (![4800,5400,6000,6600,7200].includes(rpm)) throw new Error('教学例转速超出范围')
    const row = (n,f) => ({
      n, f, tooth:f/(4*n), speed:Math.PI*10*n/1000, seconds:120*60/f
    })
    return [row(6000,1200),row(rpm,1200),row(rpm,1200*rpm/6000)]
  }
  function overlap(advance,other) {
    if (![advance,other].every(t=>Number.isSafeInteger(t) && t>=0 && t<=5000))
      throw new Error('时间须为 0 至 5000 毫秒')
    const remaining = Math.max(0,2400-advance)
    const before = Math.max(2400,other)
    const after = Math.max(remaining,other)
    return {remaining,before,after,saved:before-after}
  }
  return {modes,scenarios,regions,defaults,length,segment,target,limit,compare,audit,fixture,speeds,overlap}
})()
