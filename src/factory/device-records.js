import {issued} from './program-history.js';
import {cell,head,facts,link as gotoTab} from '../monitor/sections.js';
import {bar,btn,esc,icon,link,lookup,tag,when} from './ui.js';
import {coverage,findings,monitorKinds,monitorProtocol,signalLabel,sampleText,timeLabel} from './measurements.js';
import {labPanel} from './collection.js';

const details=rows=>facts(rows.map(args=>cell(...args)));
const labels={report:'现场上报',request:'请求核验',verify:'人工核验',close:'归档',reopen:'重新核查',
  prepare:'建立交接',take:'授权取件',receive:'人工签收',return:'人工回传',review:'差异复核',revoke:'撤销'};
const trail=(events,id)=>events.length?`<details class="fx-device-trail" data-evidence="trail-${esc(id)}">
  <summary>${icon('history')}处置记录 · ${events.length}${icon('chevron')}</summary>
  ${events.map(e=>`<p><time>${esc(when(e.at))}</time> <b>${esc(e.who)} · ${labels[e.action]}${e.finding?' · '+findings[e.finding]:''}</b> ${esc(e.note)}</p>`).join('')}
</details>`:'';

export function runStats({channel,observations}){
  const rows=observations?.samples||[];
  if(rows.length<2)return '<div class="monitor-empty">没有有效采集记录，无法统计运行效率。</div>';
  const {running,idle,alarm,unknown}=coverage(rows,channel.staleSeconds);
  const known=running+idle+alarm;
  const seconds=value=>value.toFixed(1)+' 秒';
  return head('timeline','采样窗口',timeLabel(rows[0].capturedAt)+' – '+timeLabel(rows.at(-1).capturedAt)+' · '+rows.length+' 条')+
    details([['观测运行占比',known?(running/known*100).toFixed(1)+'%':'—','仅计有效区间'],
      ['运行',seconds(running)],['待机 / 告警',seconds(idle)+' / '+seconds(alarm)],['未覆盖',seconds(unknown),'断线或采样间隔超限']])+
    '<p class="monitor-note">按相邻采样的时间差估算。此窗口不代表整班利用率或 OEE。</p>';
}

const caseState={open:'待核查',requested:'待现场核验',verified:'已登记结论',closed:'已归档'};
const feedbackText={stopped:'反馈停止',moving:'反馈运动',unknown:'反馈未知'};
export function incident(ctx,info,item){
  const {state,id,feedback:f,evidence:e}=item;
  const signal=e.sample||e.atReport,task=lookup(ctx.d.tasks,item.taskId);
  const old=item.assetId&&info.asset?.id!==item.assetId;
  const action=({open:'request',requested:'verify',verified:'close',closed:'reopen'})[state];
  const decision=({open:'请求现场核验',requested:'登记核验结果',verified:'归档事件',closed:'重新核查'})[state];
  const finding=['verified','closed'].includes(state)&&item.events.findLast(event=>event.action==='verify')?.finding;
  const mismatch=f&&(f.contradiction||!old&&f.fresh&&f.state==='stopped'&&info.sample&&(
    info.sample.state==='running'||info.sample.rpm>0||info.sample.feedMmMin>0));
  const held=f?.state==='moving'&&info.observations?.guard?.runs.some(r=>r.id===item.ref&&r.action==='hold'&&r.verified);
  const assessment=!f?'尚无设备反馈':mismatch?'信号矛盾，待核实':!f.fresh?'反馈已过期':held?'进给已保持，主轴仍在转动':feedbackText[f.state];
  return `<article class="fx-device-record" data-case-id="${esc(item.ref||item.id)}">
    <header>${tag(caseState[state],state==='closed'?'neutral':'warn')}<strong>${monitorKinds[item.category]}</strong>
      <span>${esc(item.ref||'现场上报')} · ${esc(when(signal?.capturedAt||item.openedAt))}</span>
    </header>
    <p>${esc(signal?.incident?.detail||item.events[0]?.note)}${old?' · 原安装设备':''}</p>
    ${finding?`<p>现场核验 · <b>${findings[finding]}</b></p>`:''}
    <div class="fx-evidence-line"><span>${icon('sliders')}${esc(signal?.incident?.source||e.source)}
      ${signal?' · '+esc(signal.incident?.policy||'上报时最近采样')+' · #'+signal.seq+' '+sampleText(signal):''}</span>
      <span>${icon('tasks')}${task?esc(task.batchNo+' · '+task.name):'影响范围待核实'}</span>
      <span>${icon('machine')}${esc(assessment)}${f?' · '+esc(f.source)+' · '+timeLabel(f.capturedAt):''}</span>
    </div>
    ${signal?`<div class="fx-signal-values">转速 ${esc(signal.rpm??'—')} r/min　负载 ${esc(signal.loadPct??'—')}%　功率 ${esc(signal.powerKw??'—')} kW</div>`:''}
    ${e.conflict?`<p class="fx-signal-conflict">首次矛盾反馈 · ${esc(when(e.conflict.capturedAt))} · #${e.conflict.seq}，请核实反馈来源及实际运动状态。</p>`:''}
    ${e.feedbackChanges?.length?`<details class="fx-device-trail" data-evidence="changes-${esc(id)}"><summary>近期反馈变化 ${icon('chevron')}</summary>
      ${e.feedbackChanges.map(change=>`<p>${esc(when(change.capturedAt))}　${esc(change.source)} · ${feedbackText[change.state]} · #${change.seq}</p>`).join('')}</details>`:''}
    ${trail(item.events,id)}
    ${bar(item.canReplay&&link('open-playback','回放事发时段',id),ctx.can('guard.review')&&btn('guard.act',decision,id,'clipboard','ui-secondary',action),
      ctx.can('guard.review')&&state==='verified'&&link('guard.act','重新核查',id,'reopen'),
      task&&link('open-task','核对工序',task.id))}
  </article>`;
}

export function guardPanel(ctx,info){
  const rows=info.observations?.incidents||[];
  const open=rows.filter(r=>r.state!=='closed'),archived=rows.filter(r=>r.state==='closed');
  const can=ctx.can('tasks.read');
  const source=info.channel?monitorProtocol(info.channel)+' · '+signalLabel(info.station):'未开通采集';
  return head('shield','加工监护','只读 · 不能下发控制指令',ctx.can('guard.report')?
    btn('guard.report','上报事件',info.station.id,'plus','ui-secondary'):'')+
    labPanel(ctx,info)+
    `<div class="fx-monitor-banner">${icon('machine')}<span>${esc(source)}</span>
      <span>${can?'未归档 '+(info.station.openCases||0)+' 项':'无处置记录查看权限'}</span>
      ${can?gotoTab('events','异常与质量'):''}</div>
      <p class="monitor-note">仅记录监护来源、现场核验与设备反馈。工序暂停、人工结论和停止信号均不能证明设备已安全停机。</p>`+
    (info.station.openCases>open.length?'<p class="monitor-note">先显示最近 50 项，核查归档后可查看更早的待办。</p>':'')+
    open.map(r=>incident(ctx,info,r)).join('')+
    (can&&!open.length?'<p class="monitor-note">暂无待核查记录。没有事件记录不能作为加工正常的依据。</p>':'')+
    `<details class="monitor-attachment" data-evidence="guard"><summary>${icon('sliders')}监护与自适应调节 <small>控制未启用</small>${icon('chevron')}</summary>
      ${details([['01　信号来源',monitorProtocol(info.channel),'网关上报或现场记录'],
        ['02　策略动作','未启用','不发送控制指令'],['03　独立反馈',rows.some(r=>r.feedback)?'按事件核对':'无停机回执','不推断停机'],
        ['04　现场复核',can?(info.station.openCases||0)+' 项待办':'—','保留处置记录']])}
    </details>`+
    (archived.length?`<details class="monitor-attachment" data-evidence="archived"><summary>${icon('history')}已归档 · ${archived.length}${icon('chevron')}</summary>
      ${archived.map(r=>incident(ctx,info,r)).join('')}</details>`:'');
}

const active=['prepared','retrieved','received'];
const unresolved=item=>active.includes(item.state)||item.state==='different';
const currentIssue=({task,asset},item)=>!!task&&!!asset&&item.taskId===task.id&&item.assetId===asset.id&&
  (!task.files?!item.fileId:task.files.some(file=>file.kind==='program'&&file.id===item.fileId));
export function programEvidence(ctx,info){
  if(!ctx.can('programs.receive'))return [['人工交接',null,'无查看权限'],['回传比对',null,'无查看权限']];
  const {observations,task,asset}=info;
  const rows=(observations?.issues||[]).filter(r=>currentIssue(info,r));
  const pending=rows.filter(r=>active.includes(r.state));
  const returned=rows.filter(r=>r.returned);
  const different=returned.filter(r=>r.state==='different');
  const stage=pending.length===1?(pending[0].expired?'交接已过期':issued[pending[0].state]):
    pending.length?pending.length+' 单待办':returned.length?'已人工回传':rows.length?'已撤销':'—';
  const caption=!task?'暂无所选工序':!asset?'未安装设备':!observations?'等待读取':
    rows.length?'本工序可见 '+rows.length+' 单':'暂无可见交接单';
  const result=different.length?different.length+' 份待复核':returned.length===1?
    issued[returned[0].state]:returned.length?returned.length+' 份已核对':'—';
  return [['人工交接',stage,caption],['回传比对',result,returned.length?
    '一致 '+returned.filter(r=>r.state==='matched').length+' 份 · 差异 '+returned.filter(r=>r.comparison?.match===false).length+' 份':
    observations?'暂无可见回传件':'等待读取']];
}

function issueCard(ctx,info,item){
  const {state,id,target,returned,expired,comparison}=item;
  const authorized=ctx.can('programs.issue');
  const task=lookup(ctx.d.tasks,item.taskId);
  const selected=currentIssue(info,item);
  const blocked=expired||!selected||!task||task.technicalHold||!['running','ready'].includes(task.state)||info.occupied;
  const take=authorized&&!blocked&&['prepared','retrieved'].includes(state);
  const step=expired?'撤销过期交接单后可重新建单':!selected?'':({
    prepared:'取件后线下交给现场人员',retrieved:'现场核对实物与文件后签收',received:'可上传现场取回的文件进行比对',
    different:'请复核差异并记录处理结论',reviewed:'已记录差异处理结论，批准版保持不变',matched:'回传件与批准版逐字节一致'
  })[state];
  return `<article class="fx-device-record">
    <header>${tag(expired?'交接已过期':issued[state],expired?'warn':state==='different'?'danger':state==='matched'?'ok':'info')}
      <strong>${esc(target.name)} · ${esc(target.fileVersion)}</strong><span>${esc(when(item.createdAt))}</span></header>
    <p>${esc([target.batch,target.operation,target.station,target.machine,'图版 '+target.drawing,'工艺 '+target.version].join(' · '))}</p>
    ${step?`<p class="mw-step">${icon('forward')}${esc(step)}</p>`:''}
    ${['prepared','retrieved'].includes(state)?`<p>取件与签收截止 · ${esc(when(item.expiresAt))}${expired?' · 请撤销原单后重新核对':''}</p>`:''}
    ${comparison&&!comparison.match?`<p class="fx-signal-conflict">批准版 ${target.size} 字节 · 回传件 ${returned.size} 字节　
      首处差异在第 ${comparison.firstByte} 字节（按 LF 计第 ${comparison.line} 行）${comparison.onlyLineEndings?' · 仅 CRLF / LF 换行不同，仍需复核':''}</p>`:''}
    <details class="fx-device-trail" data-evidence="hash-${esc(id)}"><summary>${icon('file')}文件校验 · SHA-256 ${icon('chevron')}</summary>
      <p>批准版 <code>${esc(target.sha256)}</code></p>
      ${returned?`<p>回传件 · ${esc(returned.name)} <code>${esc(returned.sha256)}</code></p>`:''}</details>
    ${trail(item.events,id)}
    ${bar(take&&btn('program-take',state==='retrieved'?'再次取件':'取批准版',id,'download','ui-secondary'),
      !blocked&&state==='retrieved'&&link('program.act','人工签收',id,'receive'),
      selected&&state==='received'&&link('program.return','上传回传件',id),
      authorized&&returned&&link('program-return-file','下载回传件',id),
      authorized&&state==='different'&&link('program.act','复核差异',id,'review'),
      authorized&&active.includes(state)&&link('program.act','撤销交接',id,'revoke'))}
  </article>`;
}

export function handoffPanel(ctx,info,files){
  if(!ctx.can('programs.receive'))return '';
  const {task,asset,station,observations}=info;
  const issues=observations?.issues||[];
  const current=issues.filter(i=>currentIssue(info,i));
  const history=issues.filter(i=>!currentIssue(info,i));
  const elsewhere=history.filter(i=>i.taskId===task?.id&&unresolved(i));
  const allowed=ctx.can('programs.issue');
  const reason=!task?'尚未选择生产任务':!asset?'请先在资源库登记设备并选择安装工位':
    info.occupied?'工位正由其他批次占用':task.technicalHold?'所选批次处于技术暂停':
    !['running','ready'].includes(task.state)?'仅待开工或执行中的工序可新建交接单':
      !files.length?'当前工序没有可见的批准版程序附件':!observations?'正在读取交接记录':'';
  const ready=allowed&&!reason?files.filter(file=>!issues.some(item=>item.taskId===task.id&&item.fileId===file.id&&unresolved(item))):[];
  const pending=current.filter(unresolved);
  const closed=current.filter(i=>!unresolved(i));
  return head('clipboard','程序交接',station.code+' · '+(asset?.code||'未安装设备')+(pending.length?' · '+pending.length+' 单待处理':''))+
    (reason?`<p class="monitor-note">${esc(reason)}。</p>`:'')+
    (elsewhere.length?'<p class="monitor-note" data-tone="warn">本工序还有其他设备或旧附件的未结单，请在下方历史交接中核对。</p>':'')+
    (!allowed&&!current.length&&!reason?'<p class="monitor-note">暂无分配给你的程序交接单。</p>':'')+
    (issues.length===50?'<p class="monitor-note">仅展示 50 条可见记录，优先列出未完交接及待复核差异。</p>':'')+
    pending.map(item=>issueCard(ctx,info,item)).join('')+
    (closed.length?issueCard(ctx,info,closed[0]):'')+
    ready.map(file=>`<div class="fx-program-ready"><b>${esc(file.name)} · ${esc(file.version)}</b>
      ${btn('program.issue','建立交接单',file.id,'clipboard','ui-secondary')}</div>`).join('')+
    (closed.length>1?`<details class="monitor-attachment" data-evidence="closed-${esc(task.id)}"><summary>${icon('history')}更早的已处理记录 · ${closed.length-1}${icon('chevron')}</summary>
      ${closed.slice(1).map(item=>issueCard(ctx,info,item)).join('')}</details>`:'')+
    (history.length?`<details class="monitor-attachment" data-evidence="other-issues"><summary>${icon('history')}历史交接 · 其他工序或设备 ${history.length}${icon('chevron')}</summary>
      ${history.map(item=>issueCard(ctx,info,item)).join('')}</details>`:'');
}
