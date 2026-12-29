import {guardPanel,handoffPanel,programEvidence,runStats,incident} from './device-records.js';
import {guardArchive,guardWorkspace} from './guard-workspace.js';
import {analytics} from './collection.js';
import {monitorProtocol,signalLabel,sampleText} from './measurements.js';
import {cell,head as section,facts,link as gotoTab} from '../monitor/sections.js';
import {areaName} from './areas.js';
import {appearanceSource,assignmentLabel,families,modelLabel} from './appearance-data.js';
import {ledger,measured} from './orders.js';
import {orderAction} from './station-detail.js';
import {qualityRecords,stationAlerts,visibleHistory,waitingList} from './station-events.js';
import {pauseReason,stateOf,workStatus} from './station-data.js';
import {btn,esc,filesHtml,icon,link,when,hint,tag} from './ui.js';
import {tooling} from './machine-service.js';

const empty=text=>`<div class="monitor-empty">${esc(text)}</div>`;
const note=text=>`<p class="monitor-note">${esc(text)}</p>`;
const cells=rows=>facts(rows.map(args=>cell(...args)));
const stationTasks=info=>[...info.work,...info.past];
export const recordsOf=(info,jobs=stationTasks(info))=>jobs.flatMap(task=>task.records.map(r=>({...r,task})))
  .sort((a,b)=>b.at.localeCompare(a.at)||b.revision-a.revision);

export function counts(info,options){
  const {work,past,manual}=info;
  const total=state=>work.filter(t=>stateOf(t)===state).length;
  return (manual?'':info.channel?analytics(info,options):runStats(info))+
    section('chart',manual?'检验作业统计':'工序执行统计','按当前可见工序统计')+
    cells([['执行中',total('running')],['暂停',total('blocked')],['待判定',total('pendingInspection')],
      [manual?'已完成检验':'已完成工序',past.length]]);
}

// The workspace grants attachments for the locked process version. It does
// not indicate which attachment was transferred or executed on this machine.
const programs=task=>task?.files.filter(f=>f.kind==='program')??[];
const programTitle=files=>files.length===1?files[0].name:files.length?files.length+' 份程序附件':'无关联程序';

export function programPosition(task,info){
  if(info?.sample?.block)return `<div class="monitor-empty"><b>${sampleText(info.sample)}</b>
    来自机床信号，未与工序附件核版。${gotoTab('program','程序与版本')}</div>`;
  return `<div class="monitor-empty"><b>${esc(programTitle(programs(task)))}</b>
    未采集程序段位置，无法与趋势联动。${gotoTab('program','程序与版本')}</div>`;
}

function program(ctx,info){
  const {task,manual,sample,channel}=info;
  const files=programs(task);
  const latest=task?.state==='completed'?'最近完成':'所选工序';
  const label=task?latest+' · '+task.batchNo+' · '+task.name:'暂无已下达的工艺版本';
  const reference=task?label+' · 工艺 '+task.version+' · 图纸 '+task.drawing:label;
  const head=manual?section('process','检验依据',reference):
    `<div class="monitor-section-head"><h3>${icon('program')}${esc(programTitle(files))}</h3>
      <span>${esc(reference)}</span>
      <button data-action="monitor-joint">${icon('timeline')}程序与趋势</button>
      ${task?link('open-task','查看现场任务',task.id):''}</div>`;
  const version=files.length===1?files[0].version:files.length?files.length+' 份':null;
  const evidence=manual?'':cells([
    ['批次锁定程序',version,files.length?'工艺发布版附件':'无可见程序附件'],
    ...programEvidence(ctx,info),['机床反馈程序号',sample?.program,sample?.block?'程序段 '+sample.block:channel?'未采集程序段':'未接入采集']
  ])+note((sample?.program?'机床反馈的程序号不能确认执行版次。':'未采集数控系统正在执行的程序。')+
    '回传比对仅核对人工上传的文件，尚未接入机床回读。');
  if(!task)return head+evidence+(manual?'':handoffPanel(ctx,info,files));
  const locked=manual?cells([['生产批次',task.batchNo,task.product],['图纸版次',task.drawing],
    ['工艺版本',task.version,'批次锁定'],['检验资料',task.files.filter(f=>f.kind==='inspection').length+' 份']]):'';
  const material=manual?task.files:task.files.filter(f=>f.kind!=='program');
  const attachments=section('drawing',manual?'随工资料':'其他随工资料',material.length+' 份文件',manual?link('open-task','查看现场任务',task.id):'')+
    (task.legacyPrograms?hint('历史程序适用工序待核对，请联系工艺员。'):'')+
    `<div class="monitor-files">${filesHtml(ctx,material,task.id)}</div>`;
  if(manual)return head+locked+attachments;
  const transfer=handoffPanel(ctx,info,files);
  const sources=section('file','批准版程序',files.length+' 份')+`<div class="monitor-files">${files.length?
    filesHtml(ctx,files,task.id):note('该工序没有可见的程序附件。')}</div>`;
  return head+evidence+`<div class="mw-panes">${transfer?`<section class="mw-box">${transfer}</section>`:''}
    <section class="mw-box">${sources}${material.length||task.legacyPrograms?attachments:''}</section></div>`;
}

function archive(ctx,{manual,station,asset,spec,model,pose,channel}){
  const area=areaName(ctx.d,station.areaId);
  const access=ctx.can('resources.read');
  const heading=section('category',manual?'工位档案':'设备档案',area,
    asset?btn('open-resource','查看资源档案',spec.id,'layers',''):'');
  const position=pose?.placed?pose.x+' , '+pose.z+' m · '+pose.angle+'°':'待摆放';
  return heading+cells([
    ['已安装设备',asset?.code??(access?'未安装设备':'—'),asset?.location||area],
    [manual?'工位类型':'设备类型',station.name,manual?'人工检验':families[station.type]],
    [manual?'检验仪器':'控制系统',channel?.controller||'待登记',manual?'型号与校准信息':channel?.serial||'型号与序列号'],
    ['数据来源',manual?'人工记录':monitorProtocol(channel),manual?'现场报工':signalLabel(station)]
  ])+(channel?`<p class="monitor-note">只读采集 · ${channel.staleSeconds} 秒过期 · 最近采样 <time data-read-time>—</time>
    ${ctx.can('devices.configure')?link('mc-check','采集诊断',channel.id):''}</p>`:
      note(manual?'检验结果以现场报工记录为准。':'可在资源库的机床实物档案配置只读采集。'))+
    note('三维外观 · '+(model?[modelLabel(model),appearanceSource(model),asset&&ctx.can('models.read')&&assignmentLabel(spec,asset,model)].filter(Boolean).join(' · '):'MiniMOM 分件模型')+'　结构仅供展示。')+
    cells([['工位编号',station.code,area],['默认负责人',station.owner||'未分配'],['布局位置',position,model?.code],
      ['设备规格',spec?.code,spec?.specification||spec?.name]])+
    (!access?note('当前账号无实物查看权限。'):!asset?note('可在车间布局选中工位后安装资源库中的设备。'):note('实物来源 · '+asset.source));
}



function queue(info,history){
  const tasks=history?info.past:info.work;
  return section('tasks','工位任务',tasks.length+' 项',
    `<button data-do="eq-list" data-id="${history?'current':'history'}">${history?'未完成 '+info.work.length:'已完成 '+info.past.length} ${icon('arrow')}</button>`)+
    (tasks.map(t=>`<div class="monitor-event"><b>${esc(t.batchNo)}</b><span>${esc(workStatus(t))}</span>
      <span>${esc(t.product)} · ${esc(t.name)} · ${t.done} / ${t.quantity} 件</span>
      ${!history&&info.task!==t?link('eq-job','切换任务',t.id):link('open-task','查看任务',t.id)}</div>`).join('')||note('暂无对应工序。'));
}

// Use the entire batch only when the workspace includes the authorized order detail.
export function timelineOf(d,{order,task}){
  if(!task)return [];
  const jobs=d.tasks.filter(t=>t.batchId===task.batchId);
  const batch=order?.items?.flatMap(line=>line.batches).find(b=>b.id===task.batchId);
  const entries=batch?.records??jobs.flatMap(t=>t.records);
  const byId=new Map(jobs.map(t=>[t.id,t]));
  return entries.map(e=>({...e,task:byId.get(e.taskId)}))
    .sort((a,b)=>a.revision-b.revision||a.at.localeCompare(b.at));
}
function timeline({d},info){
  const entries=timelineOf(d,info);
  if(!entries.length)return empty('当前批次暂无可见记录。');
  return note(info.task.batchNo+' · 按现场记录的发生顺序排列。时间为业务操作时间，不代表设备运行时长。')+
    '<div class="fx-batch-line">'+entries.map(e=>{
      const task=e.task;
      return `<div class="eq-event" data-kind="${esc(e.kind)}">${task?
        link('open-task',task.step+' · '+task.stationCode+' / '+task.name,task.id):'<strong>批次</strong>'}
        ${ledger([e],entries)}</div>`;
    }).join('')+'</div>';
}
function recordRow(e,records){
  const task=e.task;
  const owner=task?link('open-task',[task.batchNo,task.stationCode,task.name].filter(Boolean).join(' · '),task.id):
    `<strong>${esc(e.batchNo)} · 批次记录</strong>`;
  const values=e.measurements||[];
  const outside=values.filter(m=>m.outside).length;
  const checks=values.length?`<details class="mw-readings" data-evidence="measure-${esc(e.id)}">
    <summary>查看 ${values.length} 项实测值 ${outside?tag(outside+' 项超差','danger'):''}</summary>
    ${values.map(measured).join('')}</details>`:'';
  return `<div class="eq-event" data-kind="${esc(e.kind)}"><div class="mw-origin">
    ${e.related?tag('同批工序','neutral'):''}${owner}</div>
    <div>${ledger([{...e,measurements:[]}],records)}${checks}</div></div>`;
}

function quality(ctx,info,options){
  const {issues,manual,task}=info;
  const cases=info.observations?.incidents||[];
  const waiting=cases.filter(item=>item.state!=='closed');
  const total=Math.max(waiting.length,info.station.openCases||0)+issues.length;
  const groups=[['pending','待处理 '+total],...manual?[]:[['alerts','报警与监护']],
    ['quality','异常与检验'],['runtime','作业记录'],['batch','批次时间线'],['tasks','工位任务']];
  const filter=groups.some(([id])=>id===options.filter)?options.filter:'pending';
  const list=filter==='quality'||filter==='runtime';
  const history=list&&visibleHistory(ctx,info);
  const filters=`<div class="monitor-records-head"><div class="monitor-scenarios" role="group" aria-label="事件筛选">
    ${groups.map(([id,title])=>`<button data-do="eq-filter" data-id="${id}" aria-pressed="${id===filter}">${title}</button>`).join('')}</div>
    ${list?history.scope:`<small>${filter==='batch'?'当前批次 · 已授权范围':'本工位可见记录'}</small>`}</div>`;
  let rows;
  if(filter==='batch')rows=timeline(ctx,info);
  else if(filter==='tasks')rows=queue(info,options.history);
  else if(filter==='alerts')rows=stationAlerts(ctx,info,cases);
  else if(filter==='pending')rows=waitingList(ctx,info,waiting)||empty('暂无待处理事件');
  else{
    const entries=filter==='runtime'?recordsOf(info,history.jobs):qualityRecords(ctx,history.jobs);
    const measurements=entries.flatMap(e=>e.measurements||[]);
    const outside=measurements.filter(m=>m.outside).length;
    const limit=options.recordLimit||20;
    const summary=`<div class="mw-record-summary">${history.loading?'已读取 ':''}${entries.length} 条记录 ${measurements.length?
      ` · ${measurements.length} 项实测 ${outside?`<b data-tone="warn">${outside} 项超差</b>`:''}`:''}</div>`;
    rows=(entries.length?summary+entries.slice(0,limit).map(e=>recordRow(e,entries)).join(''):
      history.loading?'':empty('暂无记录。'))+
      (entries.length>limit?`<div class="mw-more">${link('eq-more-records','继续查看 · 还有 '+(entries.length-limit)+' 条')}</div>`:'')+history.foot;
  }
  const actions=task?btn('open-task','查看现场任务',task.id,'external','')+orderAction(info,true):'';
  const issue=issues.includes(task);
  const message=issue?pauseReason(task)||workStatus(task):manual?'检验工位 · 人工记录':info.channel?'机床 · '+signalLabel(info.station):'无机床信号，设备状态未知';
  const hold=info.order?.hold;
  const detail=task?[task.name,info.stage,task.batchNo,hold>0?'订单待判定 '+hold+' 件':''].filter(Boolean).join(' · '):'暂无在制任务';
  const notice=`<div class="monitor-notice" data-tone="${issue?'warn':''}">${icon(issue?'alert':'clipboard')}
    <b>${esc(message)}</b><span>${esc(detail)}</span></div>`;
  const origin=filter==='quality'?'本工位异常与同批检验结果':manual?'现场作业':filter==='pending'?
    `监护 ${Math.max(waiting.length,info.station.openCases||0)} 项 · 工序 ${issues.length} 项`:'按记录来源追溯';
  return section(manual?'clipboard':'history',manual?'检验与质量':'异常与质量',origin,actions)+
    (filter==='batch'||filter==='runtime'?notice:'')+filters+rows;
}

export function analysis(ctx,info,options){
  const {tab}=options;
  const canRead=ctx.can('tasks.read');
  let html;
  if(!info.manual&&info.observations?.guard&&canRead){
    if(tab==='archive')return guardArchive(ctx,info,archive(ctx,info));
    if(tab==='guard')return guardWorkspace(ctx,info,incident);
  }
  if(tab==='archive')html=archive(ctx,info);
  else if(tab==='guard'&&!info.manual)html=guardPanel(ctx,info);
  else if(!canRead)html=empty('当前账号无任务查看权限。');
  else if(tab==='program')html=program(ctx,info);
  else if(tab==='tools')html=tooling(ctx,info);
  else html=quality(ctx,info,options);
  return `<div class="monitor-section">${html}</div>`;
}
