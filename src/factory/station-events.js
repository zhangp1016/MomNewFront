import {caseEvidence,reviewLink,stateName} from './inspection-panel.js';
import {findings,monitorKinds} from './measurements.js';
import {stationHistory} from './operation-pages.js';
import {clockAt,makeTrace,sampleTarget} from './run-trace.js';
import {pauseReason,workStatus} from './station-data.js';
import {btn,esc,icon,link,tag,when} from './ui.js';

const localKinds=new Set(['block','resume','transfer.difference','transfer.resolve','report.correct']);
const batchKinds=new Set(['pass','rework','scrap','freeze','unfreeze','release','first.accept','first.reject',
  'technical.hold','technical.retain','technical.release','delivery.return','redirect','replacement','replace.issue']);

// Quality decisions are usually recorded on the final inspection task. Keep
// their actual origin and only join authorised operations by immutable batch ID.
export function qualityRecords(ctx,jobs){
  const batches=new Map(jobs.filter(t=>t.batchId).map(t=>[t.batchId,t]));
  const local=new Set(jobs.map(t=>t.id));
  const records=[];
  for(const task of ctx.d.tasks||[]){
    if(!batches.has(task.batchId))continue;
    for(const row of task.records||[]){
      if(batchKinds.has(row.kind)||row.measurements?.length||local.has(task.id)&&localKinds.has(row.kind)){
        records.push({...row,task,batchNo:task.batchNo,related:!local.has(task.id)});
      }
    }
  }
  if(ctx.can('orders.detail'))for(const order of ctx.d.orders||[]){
    for(const line of order.items||[])for(const batch of line.batches||[]){
      const job=batches.get(batch.id);
      if(!job)continue;
      for(const row of batch.records||[]){
        if(!row.taskId&&batchKinds.has(row.kind))records.push({...row,batchNo:job.batchNo});
      }
    }
  }
  return records.sort((a,b)=>b.revision-a.revision||b.at.localeCompare(a.at));
}

export function visibleHistory(ctx,info){
  const archive=stationHistory(ctx,info.task?.id);
  const jobs=archive?.jobs||[...info.work,...info.past];
  const only=info.task&&ctx.s.monitor?.batchOnly;
  const more=archive?.missing.length?'正在读取作业明细…':!only&&archive?.more?
    link('eq-more-orders','更早订单 · 还有 '+archive.more+' 单'):'';
  const scope=info.task?`<div class="mw-scope" role="group" aria-label="作业记录范围">
    <button data-do="eq-scope" data-id="station" aria-pressed="${!only}">本工位</button>
    <button data-do="eq-scope" data-id="batch" aria-pressed="${!!only}">当前批次</button></div>`:'';
  return {jobs:only?jobs.filter(t=>t.batchId===info.task.batchId):jobs,scope,
    foot:more?`<div class="mw-more">${more}</div>`:'',loading:!!archive?.missing.length};
}

// A sliding window can lose an event even when the latest value is unchanged.
// Recompute only the visible list and share the result with the next render.
const windows=new WeakMap();
export function samplesFor(ctx,info,kind){
  const payload=info.observations;
  if(!payload)return [];
  const key=kind+':'+ctx.can('engineering.read');
  let saved=windows.get(payload);
  if(!saved){saved=new Map();windows.set(payload,saved);}
  if(!saved.has(key))saved.set(key,eventRows(makeTrace(payload,ctx.can('engineering.read')),kind));
  return saved.get(key);
}
function eventRows(trace,kind){
  return trace.events.filter(e=>e.kind===kind).reverse().map(e=>{
    const row=trace.rows[e.index];
    const context=[row.program,row.block,kind!=='tool'&&row.tool].filter(Boolean).join(' · ');
    return {time:clockAt(e.time,trace.subsecond),detail:e.detail,context,
      target:sampleTarget({capturedAt:new Date(e.time).toISOString(),seq:row.seq})};
  });
}

export function windowChanged(ctx,previous,next){
  const {tab,filter}=ctx.s.monitor;
  const kind=tab==='tools'?'tool':tab==='events'&&filter==='alerts'?'alarm':null;
  if(!kind)return false;
  const before=samplesFor(ctx,{observations:previous},kind),after=samplesFor(ctx,{observations:next},kind);
  return before.length!==after.length||after.some((e,i)=>e.target!==before[i].target||e.detail!==before[i].detail);
}

export function signalRows(events){
  return events.map(e=>`<div class="mw-signal"><time>${e.time}</time>
    <div><b>${esc(e.detail)}</b>${e.context?`<small>${esc(e.context)}</small>`:''}</div>
    ${link('eq-trace','查看时刻',e.target)}</div>`).join('');
}

export function caseRow(ctx,info,item){
  const {stamp,context,title,jump,source}=caseEvidence(info,item,ctx.can('engineering.read'));
  const task=item.taskId&&[...info.work,...info.past].find(t=>t.id===item.taskId);
  const old=item.assetId&&info.asset&&item.assetId!==info.asset.id;
  const finding=['closed','verified'].includes(item.state)&&item.events?.findLast(e=>e.action==='verify')?.finding;
  const subtitle=[source?'机床监护':'现场上报',old&&'原安装设备',task?task.batchNo+' · '+task.name:'影响批次待核实',
    finding&&findings[finding]].filter(Boolean).join(' · ');
  const label=monitorKinds[item.category]||'监护事件';
  return `<article class="mw-event" data-case-state="${esc(item.state)}">
    <div>${tag(stateName[item.state]||'待核查',item.state==='closed'?'neutral':item.state==='verified'?'info':'warn')}
      <small>${stamp?esc(when(stamp)):''}</small></div>
    <div><b>${esc(label===title?label:label+' · '+title)}</b><small>${esc(subtitle)}${context?' · '+context:''}</small></div>
    <div class="mw-actions">${jump}${reviewLink(item.ref||item.id,item.state==='closed'?'查看记录':'查看监护')}</div>
  </article>`;
}

export function stationAlerts(ctx,info,items){
  const alarms=samplesFor(ctx,info,'alarm');
  return `<div class="mw-panes"><section class="mw-box"><h3>${icon('alert')}数控报警 <small>当前采样窗口 · ${alarms.length} 次</small></h3>
    ${signalRows(alarms)||'<p class="monitor-note">采样窗口内没有可见报警。</p>'}</section>
    <section class="mw-box"><h3>${icon('shield')}监护记录 <small>${items.length===50?'最近可见 ':''}${items.length} 项</small></h3>
    ${items.map(item=>caseRow(ctx,info,item)).join('')||'<p class="monitor-note">暂无监护记录。</p>'}</section></div>`;
}

export function waitingList(ctx,info,items){
  const {task,issues}=info;
  const sorted=issues.includes(task)?[task,...issues.filter(t=>task!==t)]:issues;
  const rest=Math.max(0,(info.station.openCases||0)-items.length);
  const notice=rest?`<div class="mw-more">${rest} 项未归档监护记录${!info.observations?'正在读取…':'未列出'}</div>`:'';
  const signal=info.sample?.alarm|| (info.sample?.state==='alarm'?'数控系统未提供报警内容':'');
  const alarm=signal?`<div class="mw-alarm">${icon('alert')}<b>当前数控报警</b><span>${esc(signal)}</span>
    ${link('eq-filter','查看报警记录','alerts')}</div>`:'';
  return alarm+items.map(item=>caseRow(ctx,info,item)).join('')+notice+sorted.map(t=>{
    const reason=pauseReason(t)||(t.state==='pendingInspection'?'请核对报工数量和检验结果。':'请核实暂停原因。');
    const hold=t===task&&info.order?.hold>0?' · 订单待判定 '+info.order.hold+' 件':'';
    return `<article class="mw-event">
      <div>${tag(workStatus(t),'warn')}<small>${esc(t.batchNo)}</small></div>
      <div><b>${esc([t.product,t.name].filter(Boolean).join(' · '))}</b><small>${esc(reason+hold)}</small></div>
      <div class="mw-actions">${task!==t?link('eq-job','切换至此任务',t.id):''}${btn('open-task','查看任务',t.id,'arrow','ui-link')}</div>
    </article>`;
  }).join('');
}
