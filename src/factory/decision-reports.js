import {fact,link,mentions,metric,prohibited,boundary,status,text,timestamp} from '../assistant/answers.js';
import {isDraft} from './assistant-actions.js';
import {assistantCall} from './assistant-client.js';
import {stationQuestion} from './fulfillment-focus.js';
import {hasIdentifier} from './model-answers.js';
import {esc,icon} from './ui.js';

const titles={today:'今日到期',tomorrow:'明日到期',through:'截至今天',overdue:'已逾期',
  unplanned:'尚未下达',risk:'交付风险',order:'订单卡点',brief:'生产简报'};
const compareFacts=q=>/昨天|昨日|上次|上轮|上一[次轮]|静默记录/.test(q)&&/可交|能交|欠交|交付变化|交期变化|订单变化|说能发|能出货/.test(q)&&/比|变化|变了|多了|少了|为什么|差异|怎么|不同|原因/.test(q);
const afterCheck=/待检.*(完|通过)|检(验|查)?(完|后)|质检.*(处理|完|通过)|都(判合格|放行)|复检后/;
export function reportIntent(q,last,anchor={}){
  // A prior summary must not take over a drawing balance, station query or order draft.
  if(stationQuestion(q)||isDraft(q)||/图版|分图|[a-z0-9._-]\s*(?:版图|版|图)|换版|程序下发|联网|采集|断线|工程模型|我的待办|我的任务|备料|交接差异|可领取|待开工|如何报工|怎么报工/i.test(q))return '';
  if(/(?:再?[交发]|出库|交付|发货)\s*\d+\s*件/.test(q))return '';
  if(compareFacts(q))return anchor.orderId?'order':'brief';
  const again=last?.report?.kind||anchor.reportKind;
  const business=/交[期付]|订单|发货|到期|出库|欠交|要盯|可交|可以交|可发|可以发|能出货|该盯|先交|能交|能发|走货|能走|风险|协调|卡点|交多少|欠多少|哪些能出|盯哪|先处理/;
  if(/生产(分析|简报|日报|小结|概览|汇总|对比)|早会|班次.*(报工|对比|交付|完成)|这班|上(一)?班.*(情况|产量|报工)|同(时段|期|口径).*报工|交期例会|今日(生产|报工)|今天.*报工.*(多少|怎么样)/.test(q))return 'brief';
  if(/未下达|没(有)?下达|尚未下达|还要下达|剩余下达|提醒窗口|三天(之)?外.*(漏|提醒)/.test(q))return anchor.orderId&&/这(个|张)?单|这张订单/.test(q)?'order':'unplanned';
  if(business.test(q)||again&&/^(?:那|再看|只看|改成|换成|看看|只要|查一下)?\s*(?:明[天日]|今[天日]|当日|逾期|已超期|算上逾期|含逾期|加上逾期|截至今[天日]|截止今[天日])(?:的|呢|的呢|怎么样|还差多少|一共欠多少)?[?？。，\s]*$/.test(q)){
    if(/截至今|截止今|算上逾期|含逾期|加上逾期/.test(q))return 'through';
    if(/逾期|已超期/.test(q))return 'overdue';
    if(/明(天|日)/.test(q))return 'tomorrow';
    if(/今(天|日)|当日/.test(q))return 'today';
  }
  if(again&&/还有谁|哪些先|剩下的|有(什么|啥)变化|还(能|差|欠)多少|还剩多少|这些(单|订单)/.test(q))return again;
  if(/检(验)?完|怎么协调|找谁|谁负责|哪道工序|谁处理|卡(在|哪|点)|原因|优先办|哪几件|下一步|能先交|要追什么/.test(q)||afterCheck.test(q)){
    if(anchor.orderId)return 'order';
    if(again)return again;
  }
  if(/交付风险|交期风险|交付卡点|为什么有风险|履约分析|履约风险|哪些订单有风险|交付预判/.test(q))return anchor.orderId?'order':'risk';
  return '';
}

const heading=r=>text([r.days<0?'逾期 '+(-r.days)+' 天':r.days===0?'今天':r.days===1?'明天':r.due.slice(5),'欠 '+r.outstanding+' 件',r.available?'可交 '+r.available+' 件':'']);
const causes=r=>r.issues.map(i=>text([i.station,i.label+' '+i.quantity+' 件'])).join('，');
const pickLinks=(links,r)=>{
  const open=(type,id,label)=>links.push(link(type,id,label))-1;
  const order=open('order',r.id,'查看订单');
  const shipping=r.available?open('shipping',r.id,'核对交付'):null;
  const steps=r.issues.map(i=>i.transferId?open('transfer',i.transferId,'查看交接'):
    i.taskId&&!['ship','correction'].includes(i.code)?open('task',i.taskId,'查看工序'):null);
  return {order,shipping,steps};
};

export function reportAnswer(c,report,question){
  const {kind,totals:t,overdue,actions,rows,production,analysis}=report;
  const order=kind==='order'?rows[0]:null;
  const links=[];
  const indexes=rows.map(r=>pickLinks(links,r));
  const diff=report.comparison;
  const movements=(diff?.updates||[]).map(r=>links.push(link('order',r.id,'查看订单'))-1);
  const checked=afterCheck.test(question)&&!!t.orders&&!t.conflicts&&kind!=='unplanned';
  const subject=order?order.number:titles[kind];
  let title=t.orders?subject+' · '+t.orders+' 单欠 '+t.outstanding+' 件':subject+' · 暂无待处理订单';
  let note='可交按已放行减净交付核算，出库前请再核对图版、实物和发运窗口。';
  let metrics=[metric('已可交',t.available+' 件','good'),metric('待检及复检',t.inspection+' 件'),metric('待交接',t.handoff+' 件')];
  if(order)title=subject+' · '+heading(order);
  if(kind==='unplanned'){
    title=t.orders?t.orders+' 张订单还有 '+t.unplanned+' 件未下达':'暂无未下达数量';
    metrics=[metric('3 天内及逾期',t.unplanned-report.outside+' 件'),metric('3 天以后',report.outside+' 件')];
    note='按订单明细剩余下达量统计。已下达批次的待补投量单独列出。';
  }
  if(kind==='risk')note='列出未来 3 天内到期、已逾期、人工预计晚交、有未下达量或仍有待处理环节的订单。临近交期不代表一定延期。';
  if(kind==='today')note=(overdue.orders?'另有 '+overdue.orders+' 单已逾期，欠 '+overdue.outstanding+' 件，未计入今天。':'')+note;
  if(production){
    const day=production.days[0];
    title=report.day+' · 生产简报';
    metrics=[metric('净报工',(day.reported||0)+' 件次'),metric('判合格',(day.passed||0)+' 件'),metric('净交付',(day.shipped||0)+' 件')];
    note=t.orders+' 张未交齐，合计欠 '+t.outstanding+' 件，其中 '+t.available+' 件可交。报工按工序计件次，同一件可经过多道工序。';
  }
  if(report.since){
    const source=report.since==='yesterday'?'昨日':'上次';
    title=diff?subject+' · '+diff.updates.length+' 单有变化':'暂无'+source+'静默记录';
    note=diff?'与 '+timestamp(new Date(diff.at*1000).toISOString(),c.person.workshop.timeZone)+'（#'+diff.revision+'）对照。'+(diff.removed?diff.removed+' 张原单已取消或不可用。':'')+'下方列出期间业务记录，需回原单确认原因。':
      '无法从当前数据还原当时的可交量。管理员可在「比较安排 → 日历与工时」开启每日静默试算。下方为当前数据。';
    metrics=[metric('当前欠交',t.outstanding+' 件'),metric('当前可交',t.available+' 件')];
  }
  if(checked&&!report.since){
    title=subject+' · 检验放行后最多可交 '+(t.available+t.inspection)+' 件';
    note='假设当前待检和复检全部合格并放行，其他状态不变。'+(t.short>t.inspection?'还差 '+(t.short-t.inspection)+' 件，需另行处理。':'仍需核实出库条件。');
  }
  if(t.conflicts){
    title=subject+' · 有 '+t.conflicts+' 单需核实数量';
    note='数量与原始记录不符，已暂停可交结论，请核对明细和批次。';
    metrics=[metric('待核对',t.conflicts+' 单','warning')];
  }
  const records=rows.map(r=>fact(r.number,heading(r),causes(r)));
  if(production)records.unshift(...production.days.map(day=>fact(day.date,'净报工 '+(day.reported||0)+' 件次','净交付 '+(day.shipped||0)+' 件')));
  if(diff)records.unshift(...diff.updates.map(v=>fact(v.number,'可交 '+(v.before?v.before.available:'未列入')+' → '+v.now.available+' 件','要求日 '+v.now.due)));
  if(analysis?.priorities)records.unshift(...analysis.priorities.map(v=>{
    const a=actions[v.index];
    return fact('内网建议 · '+a.role,text([a.station,a.label+' '+a.quantity+' 件']),text([a.orders.join('、'),v.reason,v.question]));
  }));
  if(records.length>16)records.splice(15,Infinity,fact('其余明细','请重新查询','历史只保留前 15 条明细和当时的合计。'));
  return {action:['today','brief'].includes(kind)?kind:'risk',target:{},anchor:order?.id,report,indexes,links,movements,canCompare:c.actions.some(a=>a.id==='compare'),
    intranet:!!(!report.since&&c.workspace.assistant?.analysis&&actions.length),title,metrics,note,rows:records,
    drawing:'',subtitle:text([report.limited?'仅完整可见订单':'全部授权订单',order?'整单 · 含各图版':'',report.day,checked?'条件试算':'业务事实']),
    sources:[text([c.person.workshop.name,timestamp(report.asOf,c.person.workshop.timeZone),c.person.workshop.timeZone,'#'+report.revision,'履约 v1']),
      ...(analysis?[analysis.status==='verified'?'内网建议 · 已逐条核对引用':'内网分析'+({budget:'额度已用完',empty:'无待分析项'}[analysis.status]||'暂不可用')+'，沿用本地核算']:[])]};
}

export async function queryReport(c,q,{target,signal,live,intranet,replay}){
  let kind=reportIntent(q,replay?null:live,target);
  if(!kind)return null;
  if(prohibited(q))return boundary();
  if(!c.actions.some(a=>a.id==='today'))return status('暂无交付分析权限','需要同时具备订单明细和现场任务查看权限。');
  if(/(当前|这个|本)车间/.test(q))return status('请确认订单范围','交付清单按账号完整可见的订单核算，跨车间订单无法拆成单个车间的交付量。');
  const named=(c.workspace.orders||[]).filter(o=>mentions(q,o.orderNo));
  if(named.length>1||hasIdentifier(q)&&(!named.length||hasIdentifier(q.toUpperCase().replaceAll(named[0].orderNo.toUpperCase(),''))))
    return status('请核对一个完整订单号','在订单列表定位记录后，可追问这单的交付风险。');
  if(named.length||target.orderId&&/这(张|个|笔)?(订单|单)|本单/.test(q))kind='order';
  if(kind==='order'&&!c.workspace.orders?.some(o=>o.id===target.orderId&&o.orderNo===target.objectCode))
    return status('请重新选择订单','原订单已变化或不在当前授权范围内。');
  const d=c.workspace;
  const body={kind,revision:d.revision,orderId:kind==='order'?target.orderId:undefined};
  if(compareFacts(q)){
    if(!c.actions.some(a=>a.id==='compare'))return status('暂无全厂复盘权限','可在已授权的订单上核对当前数量。');
    body.since=/昨天|昨日/.test(q)?'yesterday':'previous';
  }
  if(intranet&&!body.since&&d.assistant?.analysis)Object.assign(body,{consent:'intranet',modelRevision:d.assistant.revision});
  try{
    const reply=await assistantCall(c.person,'decisions/report',body,signal);
    return reportAnswer(c,reply,q);
  }catch(e){
    if(e.code==='not_found')return status('当前没有这张未交齐订单','请回到原单核对已交齐、撤销或授权情况。');
    throw e;
  }
}

const chip=(q,label)=>`<button type="button" data-prompt="${esc(q)}">${esc(label)}</button>`;
const goto=(live,i)=>i==null?'':`<button type="button" data-link="${i}">${esc(live.links[i].label)}${icon('arrow')}</button>`;
function evidence(live,r,n){
  const {order,shipping,steps}=live.indexes[n];
  return `<details class="da-row" ${live.report.kind==='order'?'open':''}>
    <summary><b>${esc(r.number)}</b><span>${esc(heading(r))}</span>${icon('chevron')}
    <small>${esc(causes(r))}</small></summary>
    <small>要求 ${esc(r.due)} · 人工预计 ${esc(r.manual||'未填')} · 订 ${r.quantity} · 净交 ${r.shipped}</small>
    ${r.issues.map((i,j)=>{
      const path=(i.after||[]).map(v=>text([v.station,v.operation])).join(' → ');
      const busy=(i.busy||[]).map(v=>v.station+' 正由 '+v.order+' 占用或暂停').join('，');
      return `<div class="da-item"><b>${esc(text([i.label+' '+i.quantity+' 件',i.role]))}</b>
        <small>${esc(text([i.product,i.drawing&&i.drawing+' 图',i.batchNo,i.station,i.operation]))}</small>
        ${i.reason?'<p>登记原因　'+esc(i.reason)+'</p>':''}
        ${path?'<small>后续　'+esc(path)+'</small>':''}${busy?'<small>'+esc(busy)+'</small>':''}
        <p>${esc(i.next)}</p>${goto(live,steps[j])}</div>`;
    }).join('')}
    <div class="da-links">${goto(live,order)}${goto(live,shipping)}</div></details>`;
}

function changesBlock(live){
  const diff=live.report.comparison;
  if(!diff?.updates.length)return '';
  return `<section><b>可交、欠交与要求交期的变化</b>
    ${diff.updates.map((v,i)=>{
      const before=v.before;
      const pair=k=>(before?esc(before[k]):'—')+' → '+esc(v.now[k]);
      return `<details class="da-row" ${i===0?'open':''}>
       <summary><b>${esc(v.number)}</b><span>可交 ${pair('available')} 件</span>${icon('chevron')}</summary>
       ${before?'':'<small>上次清单中没有此单，无法比较前值。</small>'}
       <p>欠交 ${pair('outstanding')} 件　要求日 ${pair('due')}</p>
       ${v.events.map(e=>'<small>#'+e.revision+' · '+esc(text([e.batch,e.label,e.qty+' 件']))+'</small>').join('')}
       ${v.eventCount>v.events.length?'<small>仅列最近 '+v.events.length+' 条相关记录</small>':''}
       ${goto(live,live.movements[i])}</details>`;
    }).join('')}</section>`;
}

function dailyBlock(production){
  if(!production)return '';
  const keys={reported:'净报工/件次',firstPassed:'首件通过',firstRejected:'首件未通过',passed:'判合格',released:'放行',shipped:'净交付',scrapped:'报废',reworked:'返工'};
  const [a,b]=production.days;
  const prior=production.priorToCut;
  const details=v=>esc(text(Object.entries(keys).filter(([k])=>v[k]).map(([k,label])=>label+' '+v[k]))||'无净增减');
  const pairs=production.comparable||[];
  const shifts=production.shifts||[];
  const compare=(today,before)=>Object.entries(keys).map(([k,label])=>
    `<span>${label}</span><b>${today[k]||0}</b><span>${before[k]||0}</span>`).join('');
  return `<section><b>按登记日对照</b><div class="da-grid da-count">
    <small>${prior?'截至 '+esc(production.cut):'业务记录'}</small><small>${esc(a.date.slice(5))} 至今</small><small>${esc(b.date.slice(5))} ${prior?'同期':'全天'}</small>
    ${compare(a,prior||b)}</div>
    <small>工厂当地时间。产品、批量和出勤可能不同，不据此评价效率。</small>
    ${prior?`<details class="da-row"><summary>昨天全天和今日班次${icon('chevron')}</summary>
      <p>昨日全天　${details(b)}</p>
      ${shifts.map(s=>`<p>${esc(s.start)}–${esc(s.end)}　${details(s.counts)}</p>`).join('')}
      ${shifts.length?`<p>班外　${details(production.outside)}</p><small>按当前日历划分，只列已经开始的班段。</small>`:
       '<small>今天暂无已开始的班段。可在比较安排中核对工厂日历。</small>'}
    </details>
    <details class="da-row"><summary>相同条件的净报工 · ${production.comparableCount} 组${icon('chevron')}</summary>
      <small>按相同产品、图版、工艺版本、工位、工序和批量对比两天同期，最多列出差额最大的 8 组。</small>
      ${pairs.map(p=>`<p>${esc(text([p.product,p.drawing+' 图',p.version,p.station,p.operation,p.size+' 件/批']))}<br>
        今日 ${p.today} 件次（${p.samples[0]} 批）　昨日 ${p.yesterday} 件次（${p.samples[1]} 批）</p>`).join('')||'<p>还没有可直接对照的两组记录。</p>'}
    </details>`:''}
    ${production.stations.length?`<details class="da-row"><summary>今日工位记录${icon('chevron')}</summary>
      ${production.stations.map(st=>`<p>${esc(st.station)}　${details(st)}</p>`).join('')}
    </details>`:''}</section>`;
}

// Combine the discussion at one desk, while keeping every distinct disposition visible.
export function meetingAgenda(actions){
  const families={
    inspect:['inspection','待检及复检','核对终检和退回件的复检窗口，合格后分别确认放行'],
    ship:['shipping','已放行可交','核对包装和发运窗口，冲销数量另核实，避免重复交付']
  };
  families.return=families.inspect;
  families.correction=families.ship;
  const groups=new Map();
  actions.forEach((a,index)=>{
    const family=families[a.code];
    const key=JSON.stringify([family?.[0]||a.code,a.station]);
    if(!groups.has(key))groups.set(key,{index,items:[],family});
    groups.get(key).items.push(a);
  });
  return [...groups.values()].slice(0,3).map(({items,index,family})=>{
    if(items.length===1||!family)return {index};
    return {index,summary:family[1]+' '+items.reduce((n,a)=>n+a.quantity,0)+' 件',
      detail:items.map(a=>a.orders.join('、')+' '+a.label+' '+a.quantity+' 件').join('，'),question:family[2]};
  });
}

export function reportBody(live){
  const {kind,actions,rows,production,analysis,totals}=live.report;
  const priorities=analysis?.priorities||[];
  const meeting=priorities.length?priorities:meetingAgenda(actions);
  const details=rows.map((r,i)=>evidence(live,r,i));
  const prompts=[['今天到期哪些能交？','今天到期','today'],['明天到期先盯哪道工序？','明天到期','tomorrow'],
    ['截至今天欠交多少？','含逾期','through'],['已逾期的订单有哪些？','已逾期','overdue'],['哪些订单还未下达？','未下达','unplanned']];
  const showCheck=totals.inspection&&!totals.conflicts&&kind!=='unplanned'&&!live.subtitle.includes('条件试算');
  return `<div class="da-report">
    ${changesBlock(live)}${dailyBlock(production)}
    ${meeting.length?`<section><div class="da-head"><b>${priorities.length?'内网建议 · 引用已核对':'建议先协调'}</b>
      ${live.intranet&&!priorities.length?'<button type="button" data-intranet>'+icon('spark')+'请内网模型分析</button>':''}</div>
      ${meeting.map(({index,reason,related,question,summary,detail},idx)=>{
        const a=actions[index];
        return `<div class="da-priority"><i>${idx+1}</i><div><b>${esc(text([a.role,a.station,summary||a.label+' '+a.quantity+' 件']))}</b>
          <small>${esc(detail||a.orders.join('、'))}${reason?' · '+esc(reason):''}</small>
          <p>${esc(question||a.next)}</p>
          ${related?.length?'<small>同岗可一并核对　'+esc(related.map(id=>actions[id].label+' '+actions[id].quantity+' 件').join('、'))+'</small>':''}
          </div></div>`;
      }).join('')}</section>`:''}
    ${details.length?`<section><b>订单依据 · ${rows.length}</b>${details.slice(0,6).join('')}
      ${details.length>6?`<details class="da-more"><summary>展开其余 ${details.length-6} 单</summary>${details.slice(6).join('')}</details>`:''}</section>`:''}
    <div class="da-links da-pills">${live.canCompare&&!live.report.since&&['brief','order'].includes(kind)?chip('可交量和上次静默记录相比有什么变化？','对照上次可交量'):''}${showCheck?chip('等质检处理完就都能交了吗？','待检都通过呢？'):''}
      ${prompts.filter(([, ,k])=>k!==kind).map(([q,label])=>chip(q,label)).join('')}</div></div>`;
}
