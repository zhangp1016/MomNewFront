import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../workflow.js';
import {guardState,scenarios} from './signals.js';
import {clock} from './analysis.js';

const cell=(name,value,hint,tone='')=>`<article data-tone="${tone}"><small>${esc(name)}</small><b>${esc(value??'—')}</b><span>${esc(hint)}</span></article>`;
const head=(glyph,name,meta='',actions='')=>`<div class="monitor-section-head"><h3>${icon(glyph)}${name}</h3><span>${esc(meta)}</span>${actions}</div>`;
const link=(tab,name)=>`<button data-action="monitor-link" data-id="${tab}">${name}${icon('arrow')}</button>`;
const facts=rows=>`<div class="monitor-facts">${rows.join('')}</div>`;

function guard(status,options){
  const paused=options.samples?.at(-1)?.state==='暂停';
  const g=guardState(status,options.scenario,paused,options.disconnected);
  const title=head('shield','刀具异常监测与干预','只读演示 · 不发送控制指令，设备反馈仍需现场核实',link('events','关联事件'));
  if(!status.connected)return title+'<div class="monitor-empty">未接入采集协议，刀具状态、干预能力和停机反馈均未知。</div>';
  if(options.disconnected)return title+'<div class="monitor-empty"><b>采集中断 · 机床状态未知</b>本次演示没有新的采集值或停机反馈，请在异常与质量中查看断线事件。</div>';
  if(!status.running||paused){
    const detail=paused?'演示已暂停，恢复演示后可切换监护场景。':
      status.fault?'当前为工序异常，未收到刀具异常分析结果或停机回执。':'暂无运行中的工序，未触发干预。';
    return title+`<div class="monitor-empty"><b>${esc(g.summary)}</b>${detail}</div>`;
  }
  const tone=g.id==='normal'?'good':g.id==='chip'?'warn':'bad';
  return title+`<div class="monitor-scenarios" role="group" aria-label="模拟场景"><span>模拟场景</span>
    ${scenarios.map(s=>`<button data-action="monitor-scenario" data-id="${s.id}" aria-pressed="${s.id===g.id}">${s.name}</button>`).join('')}
    <span>演示策略 V1.0 · ${esc(status.order?.id)} · ${esc(status.operation?.name)}</span>
  </div>`+facts([
    cell('01　信号分析',g.finding,'主轴功率 / 振动 · 场景样例',tone),
    cell('02　策略动作',g.action,g.id==='chip'?'仅预警':'自动干预 · 模拟'),
    cell('03　机床反馈',g.feedback,g.id==='break'?'状态待核实':g.id==='stopped'?'演示机床已停止':'演示机床运行中',tone),
    cell('04　处置记录',g.next,status.tool??'刀具未登记')
  ]);
}

function tools(status,options){
  const change=status.fault&&status.operation?.note?.includes('换刀');
  const available=options.samples?.at(-1)?.available??status.connected;
  return head('wrench','刀具与维保','刀具来自预置演示，未接入维保台账',link('events','异常与质量'))+facts([
    cell('当前刀具',available?status.tool:null,available?'模拟刀号':options.disconnected?'采集中断':'未采集'),
    cell('最近换刀',change?'换刀后首件待确认':null,change?'来源 · 工序备注':'暂无登记',change?'warn':''),
    cell('刀具剩余寿命',null,'未接入刀具台账'),
    cell('下次保养',null,'未接入保养计划')
  ]);
}

function archive(machine,status){
  const manual=status.manual;
  return head('category',manual?'工位档案':'设备档案','一号机加车间')+facts([
    cell('资产编号',machine.id,'一号机加车间'),
    cell(manual?'工位类型':'设备类型',machine.name,manual?'人工检验':machine.kind==='lathe'?'车削':'立式加工'),
    cell(manual?'检验仪器':'控制系统','待登记',manual?'型号与校准信息':'型号与序列号'),
    cell('数据来源',manual?'人工报工':status.connected?'本地演示':'未采集','未连接物理设备')
  ])+`<p class="monitor-note">模型来源 · MiniMOM ${manual?'检验台':'分件模型'}　结构与运动为展示示意。</p>`;
}

function quality(status,options){
  const {manual,fault,order,operation,reports}=status;
  const actions=order?`<button data-action="order-work-open" data-id="${esc(order.id)}">${esc(order.id)} · 完整订单${icon('external')}</button>`:'';
  const signal=status.connected?`<button data-action="monitor-signal">${icon('machine')}${options.disconnected?'恢复模拟采集':'模拟采集中断'}</button>`:'';
  const title=head(manual?'clipboard':'history',manual?'检验记录':'异常与质量',manual?'来源 · 工位报工':'来源 · 工序记录与模拟采样',signal+actions);
  const issue=fault?operation.note||'工序异常':operation?.state==='待判定'?'检验待判定':null;
  const message=issue??(manual?'暂无待处理异常':options.disconnected?'采集中断，设备状态未知':!status.connected?'无机床信号，设备状态未知':'当前工序无异常记录');
  const note=`<div class="monitor-notice" data-tone="${issue?'warn':''}">${icon(issue?'alert':'clipboard')}<b>${esc(message)}</b>
    ${order?`<span>${esc(operation.name)} · ${esc(operation.state)}　订单待判定 ${order.hold??0} 件</span>`:''}
    ${fault?'<span>未收到控制器报警码</span>':''}</div>`;
  const rows=reports.map(report=>`<div class="monitor-event"><time>${esc(report.time??'—')}</time><b>${esc(report.operation??operation.name)}</b>
    <span>${esc(report.operator??'—')} · 报工 ${esc(report.quantity)} 件 · 待判定 ${esc(report.hold??0)} 件</span></div>`).join('');
  return title+note+rows+(manual&&!rows?'<div class="monitor-empty">当前工位暂无关联报工记录。</div>':manual?'':'<div id="monitor-events"></div>');
}

export function renderDetails(machine,status,options){
  const html=options.tab==='guard'?guard(status,options):options.tab==='tools'?tools(status,options):
    options.tab==='archive'?archive(machine,status):quality(status,options);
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

export function updateDetails({panel,options,status}){
  const eventBox=panel.querySelector('#monitor-events');
  if(!eventBox)return;
  const events=eventRows(options.samples,options.changes).slice(0,24);
  const signature=events.map(s=>s.tick+':'+(s.revision??0)+':'+s.state+':'+s.guard.id+':'+s.versionScenario).join(',');
  if(eventBox.dataset.ticks===signature)return;
  const focused=document.activeElement?.closest('[data-action="monitor-event"]')?.dataset;
  eventBox.dataset.ticks=signature;
  eventBox.innerHTML=events.map(s=>{
    const issue=['chip','break','stopped'].includes(s.guard.id);
    const note=s.task.trial?'样件试切 · 无关联订单':s.quality==='disconnected'?'采集信号中断 · 状态未知':issue?s.guard.finding+' · '+s.guard.feedback:
      s.state==='报警'?status.operation?.note??'设备报警':s.hasProgramPosition?s.stage.block+' · '+s.stage.name:
      s.state==='未采集'?'无设备数据':'无执行反馈';
    const version=status.running&&s.versionScenario!=='match'?(s.versionScenario==='missing'?' · 缺少回读':s.versionScenario==='content'?' · 同版内容不同':' · 回读版本不同'):'';
    return `<div class="monitor-event" data-tone="${issue?'warn':''}">
      <time>${clock(s.receivedAt)}</time><b>${esc(s.state)}</b><span>${esc(note+version)}</span>
      ${status.connected?`<button data-action="monitor-event" data-id="${s.tick}" data-revision="${s.revision??0}">回溯 ${icon('history')}</button>`:''}</div>`;
  }).join('');
  if(focused)eventBox.querySelector(`[data-id="${focused.id}"][data-revision="${focused.revision}"]`)?.focus({preventScroll:true});
}
