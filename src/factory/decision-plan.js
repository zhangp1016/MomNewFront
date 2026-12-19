import {fact,link,metric,status,text,timestamp,prohibited,boundary,mentions} from '../assistant/answers.js';
import {isDraft} from './assistant-actions.js';
import {assistantCall} from './assistant-client.js';
import {hasIdentifier} from './model-answers.js';
import {esc,icon} from './ui.js';
import {aims,button,movable,preset,select,settings} from './decision-inputs.js';

const label={baseline:'保留顺序',priority:'优先插单',alternate:'备选工位',split:'分批交付'};
const verdict={within:'条件内可达',late:'预计越期',unknown:'待核实'};
const answer={adopt:'采纳',adjust:'调整',decline:'暂不采纳'};
const stamp=v=>v?v.slice(5,16).replace('T',' '):'—';
const fmt=v=>v==null?'缺少依据':v===0?'无余量':(v<0?'超出 ':'剩 ')+Math.abs(v)+' 分钟';
const delta=v=>v==null?'无法对照':v===0?'不变':(v<0?'提前 ':'推后 ')+Math.abs(v)+' 分钟';
const top=(title,action='')=>`<div class="da-head"><b>${esc(title)}</b>${action}</div>`;
const limited=()=>status('无法核对全厂占用','需要具有全厂范围的计划、技术审核或经营管理权限。当前岗位可核对已授权的原始业务。');
const decisionCall=(c,route,data,signal)=>assistantCall(c.person,'decisions/'+route,{revision:c.workspace.revision,...data},signal);
const planIntent=/比较安排|交付试算|交期试算|何时(能)?(交齐|齐套|发货)|最晚(开工|干预)|什么时候(能)?交齐|能否交齐|能交齐吗|方案比较|插单|备机|备选工位|分批交付|决策复盘|交期复盘|试算复盘|工时设置|工厂日历|协调草稿|对客说明|交付预判|能(不能|否)按[时期]交|能赶[上得及]|赶得上|会(不会|否)延期|剩(下)?多少(时间|余量)|能腾出多久/;
const strategy=q=>/插单/.test(q)?'priority':/备机|备选工位/.test(q)?'alternate':/分批/.test(q)?'split':'baseline';

export function trialFor(plan){
  const {opts:o,focus,strategy,taskId,batchId,quantity,assumptions,example}=plan;
  return {at:o.at,revision:o.revision,version:o.version,focus:focus||null,strategy,
    taskId:strategy==='alternate'?taskId:null,batchId:strategy==='split'?batchId:null,
    quantity:strategy==='split'?quantity:null,assumptions:assumptions||null,example:!!example};
}
export function initialize(plan){
  const {opts:o,focus}=plan;
  const first=o.tasks.find(t=>t.orderId===focus&&movable(t));
  const batches=o.orders.find(r=>r.id===focus)?.batches||[];
  plan.taskId=first?.id;
  plan.batchId=(batches.find(r=>r.available)||batches[0])?.id;
  plan.quantity=1;
  return plan;
}
function planAnswer(c,plan){
  const {opts:o,result:r,focus}=plan;
  const estimates=r.alternative.length?r.alternative:r.baseline;
  const selected=estimates.find(row=>row.id===focus);
  const incomplete=r.baseline.filter(row=>row.verdict==='unknown').length;
  const late=r.baseline.filter(row=>row.verdict==='late').length;
  const action=r.strategy==='baseline'?'交付试算':r.label;
  const subject=selected?.number||'全部未交齐订单';
  const rows=estimates.map(row=>fact(row.number,text([verdict[row.verdict],row.delivery&&aims[row.aim]+' '+stamp(row.delivery)]),row.gaps.join('，')));
  const metrics=selected?[metric('交期判断',verdict[selected.verdict],selected.verdict==='late'?'warn':''),
    metric('欠交',selected.outstanding+' 件'),selected.margin!=null?metric('余量',fmt(selected.margin)):
    selected.gaps.length?metric('待核实',selected.gaps.length+' 项'):metric('要求日',selected.due)]:
    [metric('原顺序',r.baseline.length+' 单'),metric('预计越期',late+' 单',late?'warn':''),metric('待核实',incomplete+' 单')];
  const warning=r.blocked.length?'方案待核实。'+r.blocked.slice(0,2).join('，'):selected?.gaps.length?
    '先核实 · '+selected.gaps.slice(0,2).join('，'):!selected&&incomplete?'有 '+incomplete+' 张订单还缺依据，请展开原单核对。':'';
  const effects=r.effects||[];
  const later=effects.filter(v=>v.minutes>0).length,early=effects.filter(v=>v.minutes<0).length;
  const tradeoff=early||later?'齐套时间提前 '+early+' 单，推后 '+later+' 单。':'';
  if(selected)rows.unshift(...rows.splice(estimates.indexOf(selected),1));
  if(r.analysis?.priorities)rows.unshift(...r.analysis.priorities.map(v=>fact('内网建议 · '+v.number,v.evidence,v.question)));
  if(rows.length>16)rows.splice(15,Infinity,fact('其余明细','请重新查询','历史仅展示前 15 项和当时的合计。'));
  return {action:'compare',plan,intranet:!!(c.workspace.assistant?.analysis&&r.fingerprint&&estimates.length),anchor:selected?.id,target:{},drawing:'',
    title:subject+' · '+action,subtitle:text([r.example?'示例工时':r.temporary?'临时参数':o.version?'已保存条件':'工时待配置',r.zone,'只读试算']),
    links:r.baseline.map(row=>link('order',row.id,'原订单')),
    metrics,
    note:(r.example?'示例工时仅供体验。':'')+tradeoff+(warning||'按原订单的交期和所列前提试算，不会改动订单和任务。'),
    rows,sources:[text([c.person.workshop.name,timestamp(new Date(o.at*1000).toISOString(),o.zone),'业务 #'+o.revision,'设置 v'+o.version,r.rule==='queue-1'?'排队试算 v1':r.rule,r.analysis?.status==='verified'?'内网建议已核对':''])]};
}
function reviewAnswer(c,v){
  const decisions=v.items.filter(r=>r.decision);
  const links=c.actions.some(a=>a.id==='compare')?
    [...new Set(decisions.map(r=>r.decision.focus))].filter(id=>c.workspace.orders.some(o=>o.id===id)).map(id=>link('order',id,'原订单')):[];
  return {action:'review',review:v,title:'决策复盘',target:{},subtitle:c.person.workshop.name+' · '+v.day,
    rows:decisions.map(r=>fact(r.decision.number,r.decision.label+' · '+answer[r.decision.answer],r.decision.reason)),
    links,note:'全厂业务记录与个人会话分开保留。未选方案的效果仅为当时试算。',
    metrics:[metric('保留记录',v.total+' 份'),metric('静默试算',v.shadow?v.captureAt:'未开启'),metric('保留期限',v.keepDays+' 天')],
    sources:['业务 #'+v.revision+' · 设置 v'+v.version]};
}
export async function queryPlan(c,q,{target,signal,proposed,intranet}){
  if(!proposed&&(!planIntent.test(q)||isDraft(q)))return null;
  if(prohibited(q))return boundary();
  if(!c.actions.some(a=>a.id==='compare'))return limited();
  if(/(本|这个|当前)车间/.test(q))return status('比较安排需要全厂占用','请按全厂范围试算，避免漏掉其他车间的前序和共享资源。');
  if(!proposed&&/复盘/.test(q))return reviewAnswer(c,await decisionCall(c,'review',{},signal));
  let plan=proposed;
  if(!plan){
    const names=c.workspace.orders.filter(o=>mentions(q,o.orderNo));
    if(names.length>1||hasIdentifier(q)&&(names.length!==1||hasIdentifier(q.toUpperCase().replaceAll(names[0].orderNo.toUpperCase(),''))))return status('请指定一张未交齐的订单','试算会自动对照同队列的其他订单。');
    if(/临时条件/.test(q))return status('请重新填写本次条件','个人历史仅保留当时的结果。请重新打开交付试算，再选择日历与工时。');
    const opts=await decisionCall(c,'options',{},signal);
    const focus=target.orderId;
    if(focus&&!opts.orders.some(o=>o.id===focus&&o.number===target.objectCode))
      return status('此单已变化或不在未交齐范围内','请在原订单核实记录。');
    plan=initialize({opts,focus:focus||'',strategy:strategy(q)});
    if(/示例工时/.test(q)){plan.example=true;plan.assumptions=preset(opts);}
    if(!focus&&plan.strategy!=='baseline')plan.notice='请先选择要比较的订单，再点“比较方案”。';
  }
  const trial=trialFor(plan);
  if(!trial.focus||trial.strategy==='alternate'&&!trial.taskId||trial.strategy==='split'&&!trial.batchId){
    if(trial.focus&&trial.strategy!=='baseline')plan.notice='此单尚无可选批次或待开工工序。';
    Object.assign(trial,{strategy:'baseline',taskId:null,batchId:null,quantity:null});
  }
  let result;
  if(intranet&&proposed&&c.workspace.assistant?.analysis){
    result=await assistantCall(c.person,'decisions/explain',{trial:plan.trial,fingerprint:plan.result.fingerprint,
      consent:'intranet',modelRevision:c.workspace.assistant.revision},signal);
    result.changes=plan.result.changes;
  }else result=plan.opts.profile.pilot?await decisionCall(c,'trial',trial,signal):
    {zone:plan.opts.zone,strategy:'baseline',baseline:[],alternative:[],blocked:['管理员已暂停试算'],rule:'暂停'};
  plan={...plan,trial,result,edit:null};
  if(!plan.opts.profile.pilot||/工时设置|设置工厂日历/.test(q))plan.edit=structuredClone(plan.opts.profile);
  return planAnswer(c,plan);
}

function advice(live){
  const {result:r}=live.plan;
  if(!live.intranet||live.plan.recorded)return '';
  if(r.analysis?.status==='verified')return `<section>${top('内网建议 · 已按本次试算核对')}
    ${r.analysis.priorities.map((v,i)=>`<div class="da-priority"><i>${i+1}</i><div><b>${esc(text([v.number,v.evidence]))}</b>
       <p>${esc(v.question)}</p></div></div>`).join('')}</section>`;
  return `<div class="da-head"><small>${!r.analysis?'本次试算由本地计算':r.analysis.status==='budget'?'模型额度已用完':'模型暂不可用，保留本地结果'}</small>
    <button type="button" data-intranet>${icon('spark')}请内网模型分析</button></div>`;
}

function optionBar(plan){
  const {opts:o,focus,strategy:key}=plan;
  const entries=[['','全部未交齐订单'],...o.orders.map(r=>[r.id,r.number+' · 欠 '+r.outstanding+' 件 · '+r.due.slice(5)])];
  const kinds=Object.entries(label);
  const tasks=o.tasks.filter(t=>t.orderId===focus&&movable(t));
  const batches=o.orders.find(row=>row.id===focus)?.batches||[];
  let extra='';
  if(key==='alternate'){
    extra=tasks.length?select('taskId','待调整工序',tasks.map(t=>[t.id,t.batchNo+' · '+t.stationCode+' · '+t.name]),plan.taskId):
      '<small>无可调整的待开工工序。</small>';
  }else if(key==='split'){
    extra=batches.length?select('batchId','首批来源',batches.map(b=>[b.id,text([b.batchNo,b.drawing&&b.drawing+' 图','可交 '+b.available])]),plan.batchId)+
      `<label>拟先交数量<input type="number" data-choice="quantity" min="1" step="1" max="10000000" value="${esc(plan.quantity)}" required></label>`:
      '<small>此单未下达批次。</small>';
  }
  return `<div class="da-options">
    ${top('比较条件',button('edit','日历与工时',false,'sliders'))}
    <div class="da-form">${select('focus','关注订单',entries,focus)}${select('strategy','试算方案',kinds,key)}${extra}</div>
    <div class="da-controls">${button('run',key==='baseline'?'重新试算':'比较方案',true)}
      ${plan.example||plan.assumptions?button('reset','恢复已保存条件'):button('example','用示例工时试算')}</div>
    ${plan.notice?'<p class="ai-warn">'+esc(plan.notice)+'</p>':''}
    ${plan.example?'<small>示例采用周一至周六 08:00–12:00、13:00–18:00，17:00 截单，准备 10 分钟/批，加工 6 分钟/件，检验 2 分钟/件，交接与首件各 20 分钟，放行 15 分钟。仅本轮有效。</small>':''}
    </div>`;
}

function limits(row){
  if(!row.waitLimits?.length)return '';
  return row.waitLimits.map(v=>'<p class="ai-warn">'+esc(text([v.batch,v.conditions.join('、'),v.passed?'已过最晚核实时间':'最晚需具备条件',stamp(v.by)]))+'</p>').join('')+
    '<small>仅按该批后续工时、已排占用和目标窗口倒推。实际恢复时间待确认，整单交期仍待核实。</small>';
}

function scheduleRow(row,linkId,open){
  const headline=row.gaps[0]||text([aims[row.aim]+' '+stamp(row.delivery),row.margin==null?'':fmt(row.margin)]);
  return `<details class="da-row" ${open?'open':''}>
    <summary><b>${esc(row.number)}</b><span class="da-state" data-state="${row.verdict}">${verdict[row.verdict]}</span>
      ${row.overdue?'<span class="ai-warn">已逾期</span>':''}${icon('chevron')}
      <small>${esc(headline)}</small>
    </summary>
    <div class="da-grid da-pair">
     <span>要求${aims[row.aim]}</span><b>${esc(text([row.due,row.time]))}</b>
     <span>人工预计</span><b>${esc(row.manual||'未填写')}</b>
     <span>试算齐套</span><b>${stamp(row.ready)}</b>
     ${row.aim!=='ready'?'<span>试算'+aims[row.aim]+'</span><b>'+stamp(row.delivery)+'</b>':''}
     ${row.margin!=null?'<span>齐套至截止余量</span><b>'+fmt(row.margin)+'</b>':''}
     ${row.latest?'<span>最晚干预</span><b>'+stamp(row.latest)+'</b>':''}
    </div>
    ${row.latest?'<small>保留其他已排时段，从目标窗口倒推首个剩余环节的最晚开始时间。</small>':''}
    ${row.gaps.length?'<p class="ai-warn">'+esc(row.gaps.join('，'))+'</p>':''}
    ${limits(row)}
    ${row.requires.length?'<small>试算前提　'+esc(row.requires.join('，'))+'</small>':''}
    ${row.steps.map(s=>`<div class="da-step"><div><b>${esc(s.name)}</b>
      <small>${esc(text([s.batch,s.locked?'占用锁定':'',s.source,s.quantity?s.quantity+' 件':'']))}</small></div>
      <span>${s.minutes==null?'缺工时':s.minutes+' 分钟'}<small>${s.end?stamp(s.start)+' – '+stamp(s.end):'未排入'}</small></span></div>`).join('')}
    <button type="button" data-link="${linkId}">查看原订单 ${icon('arrow')}</button></details>`;
}

function effectsBlock(r){
  if(r.strategy==='baseline')return '';
  const focus=r.baseline.find(v=>v.id===r.focus);
  const part=r.partial;
  const losses=r.effects.filter(d=>d.minutes>0);
  return `<section>${top(r.label+' · '+focus.number)}
    ${r.alternate?'<p>'+esc(text([r.alternate.station,'额外准备 '+r.alternate.extra+' 分钟',r.alternate.reference]))+'</p>':''}
    ${part?`<p>${esc(text([part.batch,part.drawing&&part.drawing+' 图','可交 '+part.available+' 件']))}</p>
      ${part.window?'<b>首批 '+part.quantity+' 件 · '+stamp(part.window)+' 截止</b><small>余下 '+part.remaining+' 件继续按原单核对。分批不会提前整单齐套。</small>':''}`:
      `<div class="da-grid da-effects">
        <small>齐套时间</small><small>原顺序</small><small>试算后</small>
        ${r.effects.map(d=>`<b>${esc(d.number)}</b><span>${stamp(d.before)}</span><span>${stamp(d.after)}</span>
        <small class="da-delta" data-later="${d.minutes>0}">${esc(text([delta(d.minutes),verdict[d.was]+' → '+verdict[d.now],
          d.deliveryMinutes&&d.deliveryMinutes!==d.minutes?'目标时间'+delta(d.deliveryMinutes):'']))}</small>`).join('')}
        </div>`}
    ${r.blocked.length?'<p class="ai-warn">暂不能采用 · '+esc(r.blocked.join('，'))+'</p>':
      losses.length?'<p class="ai-warn">'+losses.length+' 张订单推后齐套，请先核对连带影响。</p>':
      !part&&!r.effects.some(e=>e.minutes<0)?'<small>现有数据下没有发现可提前齐套的订单。</small>':''}
    ${r.uncovered?'<small>另需核实 '+r.uncovered+' 单的交期，未排入的工作可能继续占用资源。</small>':''}</section>`;
}
function recordBlock(plan){
  const {opts:o,result:r}=plan;
  if(!r.draft)return '';
  return `<section>${top('协调建议 · 仅草稿')}
    <div class="da-letter">${esc(r.draft.internal)}</div>
    <details class="da-row"><summary>对客说明草稿${icon('chevron')}</summary><p>${esc(r.draft.customer)}</p>
      <small>发送前请核对订单、客户和数量。系统不会自动发出。</small></details>
    ${plan.recorded?'<p>已记录本次选择，可在决策复盘中查看。</p>':
      o.decide&&!r.example?`<details class="da-row"><summary>记录本次选择${icon('chevron')}</summary>
       <div class="da-form">${select('answer','处理意见',Object.entries(answer).filter(([k])=>k!=='adopt'||!r.blocked.length),'decline')}
         <label>原因<input data-reason required maxlength="120" placeholder="已核实条件或尚缺信息"></label></div>
       <small>仅写入全厂复盘记录，不改变实际排程，不会在删除个人会话时移除。</small>
       ${button('record','确认记录',true)}</details>`:''}</section>`;
}

export function planBody(live){
  const p=live.plan;
  if(p.edit)return settings(p);
  const r=p.result;
  const orderRows=r.alternative.length?r.alternative:r.baseline;
  const selected=orderRows.find(v=>v.id===r.focus);
  const list=orderRows.flatMap((v,i)=>v===selected?[]:[scheduleRow(v,i,false)]);
  return `${optionBar(p)}${p.modified?'<p>比较条件已更改，请重新计算。</p>':`
    ${advice(live)}
    ${effectsBlock(r)}
    ${r.changes?.length?`<section>${top('与上次静默试算相比')}${r.changes.map(g=>'<p>'+esc(g.cause)+' · '+esc(g.orders.join('、'))+'</p>').join('')}</section>`:''}
    ${selected?scheduleRow(selected,orderRows.indexOf(selected),true):''}
    ${recordBlock(p)}
    <section>${top((selected?'其他未交齐订单':'未交齐订单')+' · '+list.length)}
      ${list.slice(0,6).join('')}
      ${list.length>6?`<details class="da-more"><summary>展开其余 ${list.length-6} 单</summary>${list.slice(6).join('')}</details>`:''}
    </section>
    <small>锁定已开工和暂停工序，按剩余工时、交接、检验及放行排队。同一时点按指定顺序、交期、单号安排。未下达工作单列待核实，不保证全厂可执行。</small>`}
  `;
}

const percent=value=>value==null?'—':value+'%';
const summaryMetric=v=>`<div class="da-grid da-count"><small>提前 ${v.days} 天</small><small>试算</small><small>人工预计</small>
  ${[['有效估计','estimated'],['覆盖率','coverage'],['命中率','precision'],['延误捕获','recall'],['平均误差/天','error']].map(([k,field])=>
    '<span>'+k+'</span>'+[v.system,v.manual].map(item=>'<b>'+(['coverage','precision','recall'].includes(field)?percent(item[field]):item[field]??'—')+'</b>').join('')).join('')}</div>
    <small>可复盘 ${v.system.total} 单，延误 ${v.system.delayed} 单。原规则提示 ${v.reminders} 单，命中 ${v.reminderHits} 单。其中改期 ${v.changed} 单，按新交期延误 ${v.lateNow} 单。记录选择后按期 ${v.helped} 单。</small>`;

function conditions(item,live){
  const dayNames=' 一二三四五六日';
  const c=item.calendar,d=item.decision;
  const source=c.weekdays?.length&&c.shifts?.length?
    '每周'+c.weekdays.map(i=>dayNames[i]).join('、')+'　'+c.shifts.map(v=>v.start+'–'+v.end).join('，'):'班次未配置';
  const linkId=d?live.links.findIndex(x=>x.id===d.focus):-1;
  return `<small>${esc(text([timestamp(new Date(item.at*1000).toISOString(),item.zone),item.zone,d?.temporary?'临时条件':'设置 v'+item.version,
    item.rule==='queue-1'?'排队试算 v1':item.rule]))}</small>
    <small>${esc(source)} · 出库截止 ${esc(c.dispatch||'未填')} · 工时 ${item.rates} 项 · 人工估计 ${item.estimates} 项</small>
    ${d?.blocked.length?'<p class="ai-warn">当时的限制　'+esc(d.blocked.join('，'))+'</p>':''}
    ${d?.partial?'<p>拟先交 '+esc(d.partial.batch)+'　'+d.partial.quantity+' 件</p>':''}
    ${d?.alternate?'<p>备选工位 '+esc(text([d.alternate.station,d.alternate.reference]))+'</p>':''}
    ${linkId>=0?'<button type="button" data-link="'+linkId+'">核对当前订单'+icon('arrow')+'</button>':''}`;
}

function outcomeRow(r,d){
  const change=d?.effects.find(e=>e.id===r.id);
  const verdict={pending:'尚未到期',late:'已延误',onTime:'按时',removed:'已取消或不可用',unverified:'无对应实绩'};
  return `<div class="da-item"><b>${esc(r.number)} · ${verdict[r.outcome]}</b>
    <small>原交期 ${esc(r.due)}${r.changed?' → '+esc(r.dueNow):''} · 人工 ${esc(r.manual||'—')}</small>
    <small>当时欠交 ${r.outstanding} 件 · 可交 ${r.available} 件${r.focus?' · '+esc(r.focus):''}</small>
    <small>原试算${aims[r.aim]} ${stamp(r.delivery)}${change?' · 方案 '+stamp(change.expected)+' · 齐套'+delta(change.minutes):''}</small>
    ${r.outcome!=='removed'?'<small>实际发运 '+esc(r.actual||'尚未交齐')+' · 现欠 '+r.remaining+' 件</small>':''}
    ${r.reopened?'<small>首次登记交齐 '+esc(r.first)+'，后续重新欠交</small>':''}
    ${r.gaps.length?'<small>'+esc(r.gaps.join('，'))+'</small>':''}
    ${limits(r)}
    ${r.queue?.length?`<details><summary>当时的原顺序与工时${icon('chevron')}</summary>
      ${r.queue.map(s=>'<small>'+esc(text([s.batch,s.name,s.source,s.minutes==null?'缺工时':s.minutes+' 分钟',s.start?stamp(s.start)+' – '+stamp(s.end):'未排入']))+'</small>').join('')}</details>`:''}
    </div>`;
}

export function reviewBody(live){
  const v=live.review;
  return `<section>${top('历史对照 · 发运日期')}
    <small>按订单与当时交期去重，以原交期评估发运日期。待到期未交齐、已取消和非发运目标不参与统计。缺少样本显示“—”。记录选择不代表已执行或产生收益。</small>
    ${v.metrics.map(summaryMetric).join('')}
    ${v.leadDays==null?'':'<p>首次有效提示平均提前 '+v.leadDays+' 天</p>'}</section>
    <section>${top('近期记录 · '+v.items.length+(v.total>v.items.length?' / '+v.total:''))}
      ${!v.items.length?'<small>尚无复盘记录。管理员可在日历与工时中开启静默试算，也可在比较后记录一次选择。</small>':''}
      ${v.items.map(item=>{
        const d=item.decision;
        const rows=d?item.rows.filter(r=>r.id===d.focus||d.effects.some(e=>e.id===r.id)):item.rows;
        return `<details class="da-row"><summary><b>${esc(d?text([d.number,answer[d.answer]]):'静默试算')}</b>
          <span>${esc(item.day)} · #${item.revision}</span>${icon('chevron')}</summary>
          ${d?'<p>'+esc(text([d.label,d.by,d.reason]))+'</p>':''}
          ${conditions(item,live)}
          ${rows.map(r=>outcomeRow(r,d)).join('')}
          </details>`;
      }).join('')}</section>`;
}
