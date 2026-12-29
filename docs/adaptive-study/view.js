'use strict'
const study = globalThis.FeedStudy
const el = id => document.getElementById(id)
const label = {base:'原进给', online:'当件调倍率', next:'下一件改 F', hybrid:'分段计划＋在线修正'}
const color = {base:'#647584', online:'#176ac1', next:'#c85d08', hybrid:'#00816a'}
const stock = study.regions
const context = {
  repeat:'历史与本件的重切区都在 60–100 mm。比较提前安排进给能减少多少反应等待。',
  extra:'本件在 142–154 mm 多了一段历史上没有的重切。观察分段计划遗漏了什么。',
  shift:'重切区后移 25 mm，变为 85–125 mm。历史计划会先在轻载区减速，随后可能过早恢复。',
  flat:'本件不再有重切区。观察历史降速计划是否带来额外用时。'
}
const fields = ['history','period','lag','phase','cap']
let scenario = 'repeat'
function press(nav,id) {
  el(nav).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(id===b.dataset.id)))
}
function note(id,text,warn) {
  el(id).className = warn ? 'hint warning' : 'hint'
  el(id).textContent = text
}
function chart(runs) {
  const x = s => 59+4.36*s
  const layers = [
    {title:'合成负载', top:32, lo:30, hi:100, ticks:[40,55,70,85,100], read:p=>p.load},
    {title:'实际进给 / 基准进给（%）', top:215, lo:60, hi:120, ticks:[60,70,80,90,100,110,120], read:p=>p.r*100}
  ]
  const markup = layers.map((layer,i)=>{
    const {title,top,lo,hi,ticks,read} = layer
    const y = v=>top+125*(hi-v)/(hi-lo)
    const regions = stock[scenario].map(([a,b]) =>
      '<rect x="'+x(a)+'" y="'+top+'" width="'+(x(b)-x(a))+'" height="125" fill="#f6f0e5"/>').join('')
    const grid = ticks.map(tick=>
      '<text x="46" y="'+(y(tick)+4)+'" text-anchor="end">'+tick+'</text>'+
      '<line class="'+(!i && tick===study.limit?'ref':'guide')+'" x1="59" x2="'+x(200)+'" y1="'+y(tick)+'" y2="'+y(tick)+'"/>').join('')
    const lines = study.modes.filter(k=>runs[k]).map(k=>{
      const path = runs[k].points.map(p=>x(p.x).toFixed(2)+','+y(read(p)).toFixed(2)).join(' ')
      const dash = k==='hybrid' ? '7 4' : k==='base' ? '2 3' : ''
      return '<polyline points="'+path+'" fill="none" stroke="'+color[k]+'" stroke-width="2.4" stroke-linejoin="round" stroke-dasharray="'+(dash||'none')+'"/>'
    }).join('')
    return '<text x="59" y="'+(top-12)+'">'+title+'</text>'+regions+grid+lines
  }).join('')
  const axis = Array.from({length:11},(_,i)=>
    '<text x="'+x(i*20)+'" y="364" text-anchor="middle">'+(i*20)+'</text>').join('')
  el('plot').innerHTML=markup+axis+'<text x="964" y="364" text-anchor="end">mm</text>'
}
function render() {
  const config = Object.fromEntries(fields.map(k=>[k, Number(el(k).value)]))
  const {runs,plan} = study.compare({...config,scenario})
  press('stock',scenario)
  el('context').textContent=context[scenario]
  const badge = k=>'<i class="tag" style="background:'+color[k]+'"></i>'+label[k]
  el('results').innerHTML = study.modes.map(k=>{
    const r = runs[k]
    const row = '<tr><td>'+badge(k)+'</td>'
    if (!r) return row+'<td colspan="5">历史样本不足，未生成计划</td></tr>'
    const delta = (r.ms/runs.base.ms-1)*100
    return row+[(r.ms/1000).toFixed(3)+' s', (delta>0?'+':'')+delta.toFixed(1)+'%',
      r.exceedMm.toFixed(2)+' mm', Math.round(r.exceedMs)+' ms',r.peak.toFixed(1)]
      .map(s=>'<td>'+s+'</td>').join('')+'</tr>'
  }).join('')
  el('legend').innerHTML=study.modes.filter(k=>runs[k]).map(k=>'<span>'+badge(k)+'</span>').join('')
  chart(runs)
  el('plan').innerHTML=plan.map((p,i)=>'<span data-changed="'+(p.ratio!==null && p.ratio!==1)+'">'+
    (i*20)+'–'+((i+1)*20)+'<br>'+(p.ratio===null?'缺样':(100*p.ratio).toFixed(1)+'%')+'</span>').join('')
  el('support').textContent='每格对应 20 mm 的原有进给区间。5 件中，每件每区间最少取得 '+
    Math.min(...plan.map(p=>p.count))+' 个样本。进给比以原程序为基准。'
  if (!runs.next) {
    note('insight','历史记录未达到本例每件每区间至少 3 个有效样本的条件。改用更细的机内记录，或只出更粗粒度的复核建议。',true)
  } else {
    const diff = runs.next.exceedMm-runs.hybrid.exceedMm
    const cost = Math.round(runs.hybrid.ms-runs.next.ms)
    const effect = Math.abs(diff)<0.01 ? '超限行程基本相同' :
      '超限行程'+(diff>0?'减少':'增加')+Math.abs(diff).toFixed(2)+' mm'
    const timing = cost===0 ? '用时基本相同' : '用时'+(cost>0?'增加':'减少')+Math.abs(cost)+' ms'
    const extra = runs.online.exceedMs>0 && runs.online.exceedMm>=runs.base.exceedMm-0.01 ?
      '当件调节在这组时序下未减少超限行程。' : ''
    note('insight','与只改下一件进给相比，组合方案的'+effect+'，'+timing+'。'+extra,false)
  }
}
function example(kind) {
  press('cases',kind)
  const {code,reason,before,after} = study.fixture(kind)
  note('auditResult', (code==='geometry'?'仅通过本例几何检查。':'不通过自动检查。')+reason,code!=='geometry')
  function columns(list) {
    let feed
    return list.map(p=>{
      if (p.op!=='line') return ['宏调用','未知']
      feed=p.f??feed
      return [[p.x,p.y,p.z].join(', '),p.f??('继承 '+feed)]
    })
  }
  const a=columns(before), b=columns(after)
  el('blocks').innerHTML=Array.from({length:Math.max(a.length,b.length)},(_,i)=>
    '<tr>'+[i+1,a[i]?.[0],b[i]?.[0],a[i]?.[1],b[i]?.[1]].map(s=>'<td>'+(s??'—')+'</td>').join('')+'</tr>').join('')
}
function reset() {
  scenario=study.defaults.scenario
  for(const id of fields) el(id).value=study.defaults[id]
  el('rpm').value=7200
  el('advance').value=2000
  el('other').value=1900
  render()
  example('simple')
  alternatives()
}
function alternatives() {
  const rows=study.speeds(Number(el('rpm').value))
  el('cutting').innerHTML=rows.map((r,i)=>
    '<tr>'+[['原工况','只改 S','保持每齿进给'][i],r.n,r.f,r.tooth.toFixed(4),r.speed.toFixed(1),r.seconds.toFixed(2)+' s']
      .map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')
  const saved=rows[0].seconds-rows[2].seconds
  note('cutNote','只改 S 时匀速段仍需 6.00 s。同步调整 F 保持每齿进给时，'+
    (saved===0?'用时也不变。':'本段用时'+(saved>0?'减少 ':'增加 ')+Math.abs(saved).toFixed(2)+' s。'),false)
  const out=study.overlap(Number(el('advance').value),Number(el('other').value))
  const time=t=>(t/1000).toFixed(1)+' s'
  note('waitNote','预选后还需寻刀 '+time(out.remaining)+'。两项都就绪前的等待从 '+time(out.before)+' 变为 '+
    time(out.after)+'，净节省 '+time(out.saved)+'。',false)
}
for(const id of ['history','period','lag']) {
  for(const opt of el(id).options) {
    opt.value=opt.text
    opt.text+=' ms'
  }
}
el('reset').addEventListener('click',reset)
for(const id of fields) el(id).addEventListener('change',render)
for(const id of ['rpm','advance','other']) el(id).addEventListener('change',alternatives)
for(const b of el('stock').querySelectorAll('button')) b.addEventListener('click',()=>{scenario=b.dataset.id;render()})
for(const b of el('cases').querySelectorAll('button')) b.addEventListener('click',()=>example(b.dataset.id))
reset()
