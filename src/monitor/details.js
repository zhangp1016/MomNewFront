import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';
import {guardState,scenarios} from './signals.js';
import {clock} from './timeline.js';
import {selectedCase,pendingCases,awaitingFeedback} from './journal.js';
import {caseList} from './review.js';
import {metrics,formatReading,qualityLabel} from './telemetry.js';

const cell=(name,value,hint,tone='')=>`<article data-tone="${tone}"><small>${esc(name)}</small><b>${esc(value??'—')}</b><span>${esc(hint)}</span></article>`;
const head=(glyph,name,meta='',actions='')=>`<div class="monitor-section-head"><h3>${icon(glyph)}${name}</h3><span>${esc(meta)}</span>${actions}</div>`;
const link=(tab,name)=>`<button data-action="monitor-link" data-id="${tab}">${name}${icon('arrow')}</button>`;
const facts=rows=>`<div class="monitor-facts">${rows.join('')}</div>`;

const detailLink=entry=>`<button data-action="monitor-case-detail" data-id="${esc(entry.id)}">关联事件${icon('arrow')}</button>`;

function guard(status,options){
  const frame=options.displaySample??options.samples?.at(-1);
  const paused=frame?.state==='暂停';
  const g=frame?.guard??guardState(status,options.scenario,paused,options.disconnected);
  const pending=pendingCases(options).filter(e=>e.category==='加工监护');
  const entry=selectedCase(options)??options.journal?.entries.find(e=>e.id===options.activeGuardId)??pending[0];
  const title=head('shield','加工监护',status.historical?'事发样本 · '+clock(frame.time)+' · 只读':
    '场景演示 · 未接入在线算法，不发送控制指令',entry?detailLink(entry):link('events','查看事件'));
  if(!status.connected)return title+'<div class="monitor-empty">未接入采集协议，刀具状态、干预能力和停机反馈均未知。</div>';
  const unresolved=pending.find(awaitingFeedback);
  const warning=unresolved&&g.id!=='break'?
    `<div class="monitor-notice" data-tone="warn">${icon('alert')}${clock(unresolved.time)} 的模拟请求仍无独立反馈，设备状态待现场核实。${detailLink(unresolved)}</div>`:'';
  if(g.id==='lost')return title+warning+'<div class="monitor-empty"><b>采集中断 · 机床状态未知</b>没有新的采样或机床反馈，请在异常与质量中查看断线事件。</div>';
  if(g.id==='observe'){
    const detail=paused?'演示已暂停，恢复后可切换演示场景。':
      status.fault?'工序异常与刀具预警分开记录，尚无刀具分析结果或停机回执。':'暂无运行中的工序，未触发干预。';
    return title+warning+`<div class="monitor-empty"><b>${esc(g.summary)}</b>${detail}</div>`;
  }
  const scene=status.historical?'':`<div class="monitor-scenarios" role="group" aria-label="模拟场景"><span>模拟场景</span>
    ${scenarios.map(s=>`<button data-action="monitor-scenario" data-id="${s.id}" aria-pressed="${s.id===g.id}">${s.name}</button>`).join('')}
    <span>监护样例 V1.0 · ${esc(status.tool??'刀具未登记')}</span></div>`;
  const notice=entry&&!entry.closed&&g.id==='normal'?
    `<button data-action="monitor-case" data-id="${esc(entry.id)}">${icon('history')}回看${esc(entry.title)}</button>`:'';
  const summary=g.id==='normal'?`<div class="monitor-notice">${icon('shield')}<b>${frame?.quality==='partial'?'部分信号缺失 · 分析受限':'当前无模拟预警'}</b>${notice}</div>`:
    facts([
      cell('01　信号分析',g.finding,'演示样例 · 非在线检测','warn'),
      cell('02　策略动作',g.action,g.id==='chip'?'仅预警':'模拟请求 · 未发送'),
      cell('03　独立反馈',g.feedback,g.id==='break'?'实际状态未知':g.id==='stopped'?'模拟回执 · 仍需现场确认':'无需等待反馈',g.id==='break'?'bad':''),
      cell('04　现场复核',entry?.closed?'已记录':g.next,entry?.steps.at(-1)?.label??status.tool??'刀具待登记')
    ]);
  return title+scene+warning+summary+`<div class="monitor-guard-evidence"><span id="monitor-evidence-readings"></span>
    <details><summary>自适应调节 · 未接入</summary><p>策略来源、目标值、实际反馈和生效区间均未采集。此页面不提供实机控制。</p></details></div>`;
}

// A tool counter is meaningful only with an instance ID, source, unit and
// direction. Do not turn the order's good quantity into tool life.
export function toolUsage(record){
  if(!record?.id||!record.unit||!record.source||!['up','down'].includes(record.direction)||
    !Number.isFinite(record.value)||record.value<0||!Number.isFinite(record.limit)||record.limit<=0)return null;
  const used=record.direction==='up'?record.value:record.limit-record.value;
  if(used<0)return null;
  return {used,percent:Math.round(used/record.limit*100),remaining:Math.max(0,record.limit-used)};
}

function tools(status,options){
  const change=status.fault&&status.operation?.note?.includes('换刀');
  const frame=options.displaySample??options.samples?.at(-1);
  const available=frame?.available??status.connected;
  const record=available&&status.seed&&status.tool?.startsWith('T06')?
    {id:'T06-017',source:'预置台账',value:72,limit:120,unit:'分钟',direction:'up'}:null;
  const counter=toolUsage(record);
  const entry=selectedCase(options)??pendingCases(options).find(e=>['chip','break','first','stopped'].includes(e.kind));
  const scope=available?'演示登记':options.disconnected?'采集中断':'未采集';
  return head('wrench','刀具与维保',status.historical?'历史登记 · '+clock(frame.time):'预置演示 · 未接入实机刀具台账',
    entry?detailLink(entry):link('events','异常与质量'))+facts([
    cell(status.historical?'当时刀具':'当前刀具',available?status.tool:null,record?'实例 '+record.id:scope),
    cell('最近换刀',change?'换刀后首件待确认':null,change?'来源 · 工序备注':'暂无可信换刀时间',change?'warn':''),
    cell('寿命用量',counter?counter.percent+'%':null,counter?counter.used+' / '+record.limit+' '+record.unit+' · 正向累计':'缺少计数依据'),
    cell('下次保养',null,'未接入保养计划')
  ])+(counter?`<div class="monitor-life"><span>${record.source} · 剩余 ${counter.remaining} ${record.unit}</span>
    <progress aria-label="演示刀具已用寿命" value="${counter.used}" max="${record.limit}"></progress>
    <small>静态样例 · 未根据工序产量推算</small></div>`:
    '<p class="monitor-note">刀具实例、计数单位、方向或限值不完整时，不估算剩余寿命。</p>');
}

function archive(machine,status,options){
  const manual=status.manual;
  const profile=options.profile??'full';
  const controls=!status.connected||status.historical?'':`<label>采集样例<select id="monitor-profile">
    ${[['full','四通道有效'],['partial','缺少主轴功率'],['stale','主轴负载过期']].map(([v,t])=>`<option value="${v}" ${profile===v?'selected':''}>${t}</option>`).join('')}
    </select></label>`;
  const source=manual?'人工报工':status.connected?'本地演示':'未采集';
  const title=head('category',manual?'工位档案':'设备档案',
    status.historical?'历史采样 · '+clock(options.displaySample.time):'一号机加车间',controls);
  return title+facts([
    cell('资产编号',machine.id,'一号机加车间'),
    cell(manual?'工位类型':'设备类型',machine.name,manual?'人工检验':machine.kind==='lathe'?'车削':'立式加工'),
    cell(manual?'检验仪器':'控制系统','待登记',manual?'型号与校准信息':'型号与序列号'),
    cell('数据来源',source,'未连接物理设备')
  ])+(manual?'<p class="monitor-note">量具编号、校准日期及有效期尚未登记。检验结果以现场报工记录为准。</p>':
    status.connected?`<div id="monitor-channels">
      <div class="monitor-section-head"><h3>${icon('sliders')}只读采集</h3><span id="monitor-reception"></span></div>
      <table aria-label="各通道数据质量"><thead><tr><th>通道</th><th>读数</th><th>单位</th><th>质量</th><th>源时间</th><th>最后有效</th></tr></thead>
      <tbody>${metrics.map(m=>`<tr><th>${m.label}</th><td></td><td>${m.unit}</td><td></td><td></td><td></td></tr>`).join('')}</tbody></table>
    </div>`:'<p class="monitor-note">该设备未接入采集，运行阶段、信号和程序回读均不可核验。</p>')+
    `<p class="monitor-note">模型来源 · MiniMOM ${manual?'检验台':'分件模型'}　结构与运动为展示示意。</p>`;
}
function updateChannels(panel,selected){
  const reception=panel.querySelector('#monitor-reception');
  if(!reception)return;
  const packet=selected.channels.some(ch=>['valid','stale'].includes(ch.quality));
  reception.textContent='采样周期 '+selected.intervalMs+' ms · '+(packet?'接收 '+clock(selected.receivedAt)+' · 序号 '+selected.sequence:'无有效采样');
  panel.querySelectorAll('#monitor-channels tbody tr').forEach(({cells},i)=>{
    const ch=selected.channels[i];
    cells[1].textContent=formatReading(ch.value,i);
    cells[3].textContent=qualityLabel[ch.quality]??'未知';
    cells[3].dataset.tone=ch.quality==='valid'?'good':'warn';
    cells[4].textContent=['valid','stale'].includes(ch.quality)?clock(ch.time):'—';
    cells[5].textContent=ch.lastValid!=null?clock(ch.lastValid):ch.quality==='valid'?clock(ch.time):'—';
  });
}

function quality(status,options){
  const {manual,fault,order,operation,reports}=status;
  const actions=order?`<button data-action="monitor-task">查看现场任务${icon('external')}</button><button data-action="order-work-open" data-id="${esc(order.id)}">${esc(order.id)} · 完整订单${icon('external')}</button>`:'';
  const signal=status.connected&&!status.historical?`<button data-action="monitor-signal">${icon('machine')}${options.disconnected?'恢复模拟采集':'模拟采集中断'}</button>`:'';
  const title=head(manual?'clipboard':'history',manual?'检验记录':'异常与质量',manual?'来源 · 工位报工':status.historical?'事件记录 · 当前设备':'来源 · 工序记录与模拟采样',signal+actions);
  const issue=fault?operation.note||'工序异常':operation?.state==='待判定'?'检验待判定':null;
  const message=issue??(status.historical?'历史工序快照':manual?'暂无待处理异常':options.disconnected?'采集中断，设备状态未知':!status.connected?'无机床信号，设备状态未知':'当前工序无异常记录');
  const note=`<div class="monitor-notice" data-tone="${issue?'warn':''}">${icon(issue?'alert':'clipboard')}<b>${esc(message)}</b>
    ${order?`<span>${esc(operation.name)} · ${esc(operation.state)}　订单待判定 ${order.hold??0} 件</span>`:''}
    ${fault?'<span>未收到控制器报警码</span>':''}</div>`;
  const rows=reports.map(report=>`<div class="monitor-event"><time>${esc(report.time??'—')}</time><b>${esc(report.operation??operation.name)}</b>
    <span>${esc(report.operator??'—')} · 报工 ${esc(report.quantity)} 件 · 待判定 ${esc(report.hold??0)} 件</span></div>`).join('');
  return title+note+(manual?rows||'<div class="monitor-empty">当前工位暂无关联报工记录。</div>':caseList(options)+rows);
}

export function renderDetails(machine,status,options){
  const html=options.tab==='guard'?guard(status,options):options.tab==='tools'?tools(status,options):
    options.tab==='archive'?archive(machine,status,options):quality(status,options);
  return '<div class="monitor-section">'+html+'</div>';
}

export function eventRows(samples,changes=[]){
  const ordered=changes.length?[...changes,...samples].sort((a,b)=>a.tick-b.tick||(a.revision??0)-(b.revision??0)):samples;
  return ordered.filter((s,i)=>{
    const previous=ordered[i-1];
    return !previous||s.guard.id!==previous.guard.id||s.state!==previous.state||s.task.order?.id!==previous.task.order?.id||
      s.versionScenario!==previous.versionScenario||s.hasProgramPosition&&s.stage.block!==previous.stage.block;
  }).reverse();
}

export function updateDetails({panel,options,status,selected}){
  if(options.tab==='archive')updateChannels(panel,selected);
  const indicators=panel.querySelector('#monitor-evidence-readings');
  if(indicators){
    const label=i=>metrics[i].label+' '+(selected.values[i]==null?qualityLabel[selected.channels[i].quality]:
      formatReading(selected.values[i],i)+' '+metrics[i].unit);
    const reference=selected.reference?.[3];
    indicators.textContent=[clock(selected.time),label(3),label(1),
      reference!=null?'同阶段参考负载 '+Math.round(reference)+'%':'无可比基线'].join('　');
  }
  const eventBox=panel.querySelector('#monitor-events');
  if(!eventBox)return;
  const events=eventRows(options.samples,options.changes);
  const signature=events.map(s=>s.tick+':'+(s.revision??0)+':'+s.state+':'+s.guard.id+':'+s.versionScenario).join(',');
  if(eventBox.dataset.ticks===signature)return;
  const focused=document.activeElement?.closest('[data-action="monitor-event"]')?.dataset;
  eventBox.dataset.ticks=signature;
  eventBox.innerHTML=events.map(s=>{
    const issue=['chip','break','stopped'].includes(s.guard.id);
    const note=s.task.trial?'样件试切 · 无关联订单':s.quality==='disconnected'?'采集信号中断 · 状态未知':issue?s.guard.finding+' · '+s.guard.feedback:
      s.state==='报警'?s.task.operation?.note??'设备报警':s.hasProgramPosition?s.stage.block+' · '+s.stage.name:
      s.state==='未采集'?'无设备数据':'无执行反馈';
    const version=status.running&&s.versionScenario!=='match'?(s.versionScenario==='missing'?' · 缺少回读':s.versionScenario==='content'?' · 同版内容不同':' · 回读版本不同'):'';
    return `<div class="monitor-event" data-tone="${issue?'warn':''}">
      <time>${clock(s.receivedAt)}</time><b>${esc(s.state)}</b><span>${esc(note+version)}</span>
      ${status.connected?`<button data-action="monitor-event" data-id="${s.tick}" data-revision="${s.revision??0}">回溯 ${icon('history')}</button>`:''}</div>`;
  }).join('');
  if(focused)eventBox.querySelector(`[data-id="${focused.id}"][data-revision="${focused.revision}"]`)?.focus({preventScroll:true});
}
