import {canMonitor} from './floor-plan.js';
import {orderImpact,sampleBoundary} from './fulfillment-focus.js';
import {heading,modelPanel,taskPanel,telemetryPanel} from '../monitor/overview.js';
import {modelLabel,usesWholeModel} from './appearance-data.js';
import {analysisDock,monitorTabs,stationTabs} from '../monitor/dock.js';
import {trendPanel} from '../monitor/trend.js';
import {areaName} from './areas.js';
import {monitorProtocol} from './measurements.js';
import {eventName} from './orders.js';
import {firstHint,firstPending} from './first-article.js';
import {stationInfo,stateOf,workStatus,pauseReason} from './station-data.js';
import {orderAction,operationOf,runtime,stationSource,taskOptions,missingTask,occupation} from './station-detail.js';
import {bar,btn,esc,hint,icon,link,lookup,when} from './ui.js';
import {analysis,counts,programPosition,recordsOf} from './monitor-records.js';
import {runPanel} from './run-panel.js';
import {sampleOf,sampleTarget} from './run-trace.js';
import {inspectionTrend,livePanel} from './inspection-panel.js';

export const monitorDefaults=()=>({view:'inspection',tab:'trend',analysis:'trend',metrics:[3,1],inspectionMetrics:[3,2],range:180,filter:'pending',history:false});
const machine=st=>({value:st.id,id:st.code,name:st.name,kind:st.type,runtime:runtime(st.type==='qc',st)});
const qcTabs=[stationTabs[0],['program','drawing','随工资料'],['tools','wrench','量具与资源'],stationTabs[1]];
const taskButton=t=>btn('open-task','查看现场任务',t.id,'external','');
const issueTitle=t=>t.technicalHold?'技术暂停':t.state==='blocked'?'工序暂停':firstPending(t)?workStatus(t):'检验待判定';
const issueNote=t=>pauseReason(t)||(t.state==='blocked'?'请核实暂停原因':firstPending(t)?firstHint(t):'请核对检验记录');
const idleLabel=ctx=>ctx.can('tasks.read')?'暂无在制任务':'当前账号无任务查看权限';

function jobOptions(ctx,info,options){
  const {task,order,manual,transfer,work,station}=info;
  const noTasks=!ctx.can('tasks.read');
  const operation=operationOf(info);
  const impact=orderImpact(order,task);
  const sampling=sampleBoundary(station,task,info.channel,{alertsOnly:true});
  const route=task?ctx.d.tasks.filter(t=>t.batchId===task.batchId).sort((a,b)=>a.step-b.step)
    .map(t=>t.id===task.id?operation:{name:t.name,state:workStatus(t),done:t.done}):[];
  const batchPicker=work.length+(task?.state==='completed'?1:0)<2?'':`<dt><label for="monitor-batch">生产批次</label></dt>
    <dd><select id="monitor-batch" data-station-task aria-label="选择工位任务">
      ${taskOptions(info)}</select></dd>`;
  return {business:true,manual,noTasks,order,operation,route,operator:task?.operator||'待分配',
    batchQuantity:task?.quantity,batchId:task?.batchNo,batchPicker,
    remainingCount:task?Math.max(0,task.quantity-task.done):0,fault:stateOf(task)==='blocked',
    source:manual?areaName(ctx.d,station.areaId):info.channel?
      [monitorProtocol(info.channel),info.asset?.code].filter(Boolean).join(' · '):stationSource(ctx,info),
    jobLabel:manual?'检验任务':'生产任务',routeLabel:order?'工序路线':'可见工序',
    orderLink:orderAction(info,true)||(task?`<small>${esc(task.orderNo)}</small>`:''),
    taskLinks:task?occupation(info)+(impact?hint(impact):'')+(sampling?hint(sampling):'')+bar(!manual&&taskButton(task),transfer&&link('open-transfer','查看交接',transfer.id)):'',
    idle:idleLabel(ctx),idleHint:noTasks?'仅显示授权范围内的工位资料。':'任务下达后显示工序与订单进度',
    reports:manual?recordsOf(info).filter(r=>r.kind==='report'):[],
    taskAction:task?taskButton(task):btn('view','查看现场任务','tasks','tasks','')};
}

function pending({issues,task,station,observations}){
  const waiting=station.openCases||0,incident=observations?.incidents?.find(c=>c.state!=='closed');
  const issue=issues.includes(task)?task:issues[0];
  const title=`<div class="monitor-pending-title"><h3>待处理事件</h3><small class="monitor-count">${issues.length+waiting}</small>
    <button data-action="monitor-link" data-id="events">全部记录${icon('arrow')}</button></div>`;
  const trace=incident&&sampleOf(incident);
  if(waiting)return title+`<button class="monitor-pending-card" data-action="monitor-link" data-id="guard">
    <span class="monitor-pending-name">${icon('shield')}<b>监护待核查 · ${waiting} 项</b></span>
    <span>${esc(incident?.evidence?.sample?.incident.detail||incident?.events?.[0]?.note||'请核对现场和采集信号')}</span>
    <span>${issues.length?'另有 '+issues.length+' 项工序异常或待检':''}</span>
    <span class="monitor-case-open">查看监护 ${icon('forward')}</span></button>`+
    (trace?link('eq-trace','定位事发时刻',sampleTarget(trace)):'');
  return title+(issue?`<button class="monitor-pending-card" data-do="eq-issue" data-id="${esc(issue.id)}">
    <span class="monitor-pending-name">${icon('warning')}<b>${issueTitle(issue)}</b></span>
    <span>${esc(issue.batchNo)} · ${esc(issue.name)}</span>
    <span>${esc(issueNote(issue))}</span><span class="monitor-case-open">查看详情 ${icon('forward')}</span></button>`:
    `<div class="monitor-empty">${icon('clipboard')}暂无待处理记录</div>`);
}

function investigation(ctx,info){
  const {station,manual,task,issues,asset}=info;
  const issue=issues.includes(task);
  const last=task?.records?.[0];
  const label=issue?issueTitle(task):task?task.state==='completed'?'上次任务':task.name:idleLabel(ctx);
  const head=`<h2>${icon(issue?'shield':'machine')}${issue?'异常与质量':manual?'工位快照':'设备快照'}
    <small data-tone="${issue?'warn':''}">${issue?'待现场核实':runtime(manual,station)}</small></h2>
    <div class="monitor-case-section"><strong data-tone="${issue?'warn':''}">${esc(label)}</strong>
      <time>${last?esc(when(last.at)):''}</time></div>`;
  const fields=[[manual?'工位':'设备',station.code+' · '+station.name],['所在车间',areaName(ctx.d,station.areaId)]];
  if(asset)fields.push(['实物编号',asset.code]);
  if(task)fields.push(['生产任务',task.orderNo+' · '+task.product],['生产批次',task.batchNo],['工序状态',task.name+' · '+info.stage],
    ['操作人员',task.operator||'待分配']);
  const trail=task?.records?.slice(0,3)??[];
  const body=`<div class="monitor-case-fields">
    ${fields.map(([label,value])=>`<div><span>${label}</span><b>${esc(value)}</b></div>`).join('')}
    ${info.work.length>1?`<div><span>切换任务</span><select data-station-task aria-label="选择工位任务">
      ${taskOptions(info)}</select></div>`:''}
    ${info.channel?'<div><span>最近采样</span><b data-read-time>—</b></div><div><span>模式</span><b data-read-mode>—</b></div><div><span>设备计数</span><b data-observed="counter">—</b></div>':''}
  </div>
  ${issue?`<p class="monitor-note" data-tone="warn">${esc(issueNote(task))}</p>`:''}
  ${task?`<div class="monitor-case-section"><h3>工序进度</h3><span>${task.done} / ${task.quantity} 件</span></div>
    <progress value="${task.done}" max="${task.quantity||1}" aria-label="工序进度"></progress>`:''}
  ${trail.length?`<div class="monitor-case-section"><h3>最近作业</h3></div>
    <ol class="monitor-log">${trail.map(r=>`<li>${icon('done')}<div>${esc(eventName(r.kind))}<small>${esc(r.actor)}</small></div>
    <time>${esc(when(r.at))}</time></li>`).join('')}</ol>`:''}
  <div class="monitor-cta">${task?taskButton(task)+orderAction(info,true):
    '<button data-action="monitor-view" data-id="inspection">返回巡检</button>'}</div>`;
  return {head,body};
}

function offlinePanel(ctx,info){
  const {station,asset,spec,work,task}=info;
  const queue=work.filter(t=>t!==task);
  return '<aside class="monitor-card monitor-right monitor-manual fx-unlinked" aria-label="工位与任务">'+
    '<h2>'+icon('clipboard')+'工位与任务<small>未联网</small></h2><dl>'+
    '<dt>所在车间</dt><dd>'+esc(areaName(ctx.d,station.areaId))+'</dd><dt>设备实物</dt><dd>'+
    esc(asset?asset.code+' · '+spec.name:'已安装')+'</dd>'+
    (task?'<dt>锁定图版 / 工艺</dt><dd>'+esc(task.drawing+' / '+task.version)+'</dd>':'')+
    (ctx.can('tasks.read')?'<dt>在制与排队</dt><dd>'+work.length+' 项</dd>':'')+
    '</dl>'+queue.slice(0,3).map(t=>btn('open-task',t.batchNo+' · '+t.name,t.id,'tasks','')).join('')+
    hint('尚无机床采集通道。生产进度来自现场报工。')+
    '<button data-action="monitor-link" data-id="archive">'+icon('layers')+'设备档案'+icon('arrow')+'</button></aside>';
}

function trend(ctx,info,options){
  if(info.channel&&!options.expanded&&options.analysis==='trend')return inspectionTrend(ctx,info,options);
  const {task}=info;
  const canRead=ctx.can('tasks.read');
  const restricted='<div class="monitor-empty">当前账号无任务查看权限</div>';
  const focus=[task?.orderNo,task?.batchNo,task?.name,task?info.stage:idleLabel(ctx),info.channel?'机床观测 · 不归属批次':'未接入采集']
    .filter(Boolean).map(s=>`<span>${esc(s)}</span>`).join('');
  return trendPanel({...options,observed:true,unified:options.expanded&&!!info.channel},{offline:true,focus,pending:canRead?pending(info):restricted,
    program:options.analysis==='joint'?(canRead?programPosition(task,info):restricted):'',
    stats:options.analysis==='efficiency'?(canRead?counts(info,options):restricted):''});
}

export function monitor(ctx){
  const {s,d,can}=ctx;
  const station=lookup(d.stations,s.id);
  if(!station?.active)return {body:hint('当前工位已停用或不在授权范围内。')+bar(btn('view','返回车间','workshop','undo'))};
  if(!canMonitor(d,station))return {body:hint(station.type==='manual'?'人工作业工位无需设备监控。':'该工位尚未安装设备。')+bar(btn('locate','查看工位',station.id,'undo'))};
  const stations=d.stations.filter(a=>a.areaId===station.areaId&&canMonitor(d,a));
  const info=stationInfo(ctx,station,s.taskId);
  if(info.missing)return {body:hint(missingTask)+bar(btn('locate','查看当前工位',station.id))};
  const {manual,model}=info;
  const tabs=(manual?qcTabs:monitorTabs).filter(([id])=>can('tasks.read')||['trend','archive','guard'].includes(id));
  const tab=tabs.some(([id])=>id===s.monitor.tab)?s.monitor.tab:tabs[0][0];
  const expanded=s.monitor.view==='analysis';
  const timeline=expanded&&!manual&&info.channel&&tab==='trend'&&s.monitor.analysis!=='efficiency';
  const options={...s.monitor,expanded,tab};
  const device=machine(station);
  const status=jobOptions(ctx,info,options);
  const overview=expanded?'':`<div class="monitor-overview">
    ${taskPanel(status)}
    ${modelPanel(device,{readOnly:true,custom:usesWholeModel(model),phase:model?modelLabel(model):'结构示意'})}
    ${manual?telemetryPanel(status):info.channel?livePanel(ctx,info,options):offlinePanel(ctx,info)}</div>`;
  const content=timeline?runPanel(ctx):
    tab==='trend'&&!manual&&!info.channel&&!expanded&&!can('tasks.read')?
    '<div class="monitor-empty">当前账号无任务查看权限</div>':
    tab==='trend'&&options.analysis==='trend'&&!manual&&!info.channel&&!expanded?
    '<div class="fx-unlinked-log"><section id="monitor-pending">'+pending(info)+'</section><section><div class="monitor-pending-title"><h3>最近作业</h3>'+btn('open-playback','回放联调','','history','ui-link')+'</div>'+
    (recordsOf(info).slice(0,4).map(r=>'<p>'+esc(eventName(r.kind)+' · '+r.actor+' · '+when(r.at))+'</p>').join('')||hint('暂无作业记录。'))+'</section></div>':
    tab==='trend'?trend(ctx,info,options):analysis(ctx,info,options);
  const policies=info.observations?.guard&&['guard','archive'].includes(tab);
  const dock=analysisDock(tabs,options,{content,count:info.issues.length+(station.openCases||0),investigation:expanded&&!timeline&&!policies?investigation(ctx,info):null});
  return {body:`<section id="monitor" class="eq-page" data-view="${s.monitor.view}" data-guard="${station.openCases?'review':'offline'}"
    aria-label="${manual?'检验工位全景':'设备全景监控'}" data-manual="${manual}" data-expanded="${expanded}">
    ${heading(device,status,false,stations.map(machine),options)}${overview}${dock}</section>`,info};
}
