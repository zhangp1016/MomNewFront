import {basisFor} from '../engineering/batches.js';
import {readPreference,savePreference} from '../services/local-store.js';
import {demoProgram,filesFor} from '../workflow.js';
import {assignment} from '../data.js';
import {taskOwner} from '../shop-duty.js';
import {motionAt,duration} from '../demo-motion.js';
import {collectEvents,seedExample} from './journal.js';
import {metrics,demoTelemetry} from './telemetry.js';
export {metrics,metricOrder} from './telemetry.js';

export function monitorStatus(machine,orders){
  const {order,operation}=assignment(machine.id,orders);
  const executing=operation?.state==='执行中',fault=operation?.state==='异常';
  const active=executing||fault;
  const item=order?.items?.find(item=>item.id===operation.itemId);
  const route=operation?.batchId?order.operations.filter(op=>op.batchId===operation.batchId):order?.operations;
  const batchQuantity=operation?.batchQuantity??order?.quantity;
  const seed=['MO-0248','MO-0249','MO-0250'].includes(order?.id);
  const batch=item?.batches?.find(b=>b.id===operation.batchId);
  const basis=basisFor(item,batch,operation);
  const program=operation?.program??(seed&&machine.kind!=='qc'?demoProgram(order.id,order.operations.indexOf(operation)):null);
  const attachment=!basis.legacy?basis.files.find(f=>f.kind==='program'&&f.revisionId===program?.revisionId):program&&order?filesFor(item??order).find(f=>f.kind==='program'&&f.name===program.name&&f.version===program.version):null;
  const manual=machine.kind==='qc';
  const connected=!manual&&['运行','待机','告警'].includes(machine.runtime);
  const running=connected&&machine.runtime==='运行';
  const remainingCount=operation&&Number.isFinite(batchQuantity)?Math.max(0,batchQuantity-operation.done):null;
  const remaining=running&&executing&&seed?remainingCount*2:null;
  const reports=(batch?.reports??order?.reports??[]).filter(r=>r.machine===machine.id);
  const tool=machine.id==='CNC-02'&&running&&seed?'T06 · 立铣刀':machine.id==='CNC-04'&&fault&&seed?'T03 · 钻头':null;
  return {order,operation,route,routeIndex:route?.indexOf(operation),batchQuantity,remainingCount,program,attachment,remaining,executing,fault,manual,connected,running,
    operator:active?taskOwner(operation)??'待确认':operation?.operator??'—',reports,tool,seed,batchId:operation?.batchId,
    programNumber:seed?attachment?.text?.match(/^O\d+$/m)?.[0]:null,
    packageId:batch?.packageId,basisLabel:basis.legacy?null:basis.description,basisReason:basis.reason,
    processVersion:basis.legacy?item?.processVersion??order?.processVersion??(seed?'A.1':null):basis.route,
    source:'本地模拟 · 实际设备未连接'};
}

// Read-only examples. A request and its independent feedback are separate facts.
// There is intentionally no command transport or policy evaluator in this module.
export const scenarios=[
  {id:'normal',name:'正常加工',mode:'演示中',summary:'当前无模拟预警',finding:'无模拟预警',action:'未触发',feedback:'无需等待反馈',next:'继续监测'},
  {id:'chip',name:'疑似崩刃',mode:'仅预警',summary:'疑似崩刃 · 已预警',finding:'疑似崩刃',action:'已发预警',feedback:'未请求停机',next:'待现场检查'},
  {id:'break',name:'疑似断刀',mode:'等待反馈',summary:'已请求停机 · 状态待核实',finding:'疑似断刀',action:'已请求停机',feedback:'等待机床反馈',next:'待现场核实'},
  {id:'stopped',name:'停机反馈',mode:'已反馈',summary:'收到停止反馈 · 待现场处置',finding:'疑似断刀',action:'已请求停机',feedback:'机床反馈已停止',next:'待现场检查'}
];

export function guardState(status,scenario,paused=false,disconnected=false){
  if(disconnected)return {id:'lost',mode:'不可用',summary:'采集中断 · 机床状态未知'};
  if(!status.connected)return {id:'offline',mode:'不可用',summary:'无有效信号 · 控制状态未知'};
  if(!status.running||paused)return {id:'observe',mode:'仅监测',summary:paused?'演示暂停':status.operation?.note||'无在制任务'};
  return scenarios.find(item=>item.id===scenario)??scenarios[0];
}

export function readings(machine,status,tick,paused=false){
  const phase=tick*.37, variation=Math.sin(tick*1.94)*1.3+Math.cos(tick*.87);
  const values=[
    Math.round(2400+85*Math.sin(phase)+variation*9),
    +(3.6+.22*Math.sin(phase+.7)+.04*variation).toFixed(1),
    Math.round(320+18*Math.sin(phase+1)+variation*2),
    Math.round(41+5*Math.sin(phase+2)+variation)
  ];
  return metrics.map((metric,i)=>({...metric,value:!status.connected?null:status.running&&!paused?values[i]:0}));
}

// Keep the displayed job tied to its sample. Never keep an order's binary
// attachments or a mutable reference to the live assignment in replay history.
function captureTask(status){
  const {order,operation,route,batchQuantity,remainingCount,remaining,operator,fault,programNumber,tool,seed,batchId,
    program,processVersion,attachment}=status;
  if(!order)return {operator,tool,seed};
  const current={taskId:operation.taskId,operationId:operation.operationId,itemId:operation.itemId,machine:operation.machine,name:operation.name,state:operation.state,done:operation.done,note:operation.note,productName:operation.productName};
  return {order:{id:order.id,name:order.name,quantity:order.quantity,good:order.good,hold:order.hold},operation:current,
    route:route.map(op=>op===operation?current:{name:op.name,state:op.state,done:op.done}),
    routeIndex:status.routeIndex,batchQuantity,remainingCount,remaining,operator,fault,programNumber,tool,seed,batchId,processVersion,
    packageId:status.packageId,basisLabel:status.basisLabel,basisReason:status.basisReason,
    program:program?{name:program.name,version:program.version,revisionId:program.revisionId}:null,
    // Custom attachments never enter the sample stream. Only retain built-in demo evidence.
    demoText:seed?attachment?.text:undefined};
}

// Rebuild a view from the selected sample only. Never let a later document,
// report, operator or program appear in an earlier job (including trials).
export function statusAt(frame){
  const task=frame.task;
  const attachment=task.demoText?{...task.program,text:task.demoText}:null;
  return {...task,attachment,reports:[],manual:false,connected:frame.quality!=='unavailable',
    running:frame.state==='执行中',executing:task.operation?.state==='执行中',historical:true};
}

function snapshot(machine,status,tick,elapsed,paused,options,task,time=Date.now()){
  const guard=guardState(status,options.scenario,paused,options.disconnected);
  const uncertain=guard.id==='break', stopped=guard.id==='stopped';
  const available=status.connected&&!uncertain&&!options.disconnected;
  const active=status.running&&!paused&&available&&!stopped;
  const cycle=status.running?((elapsed%duration)+duration)%duration:0;
  const {stage,pose}=motionAt(machine.kind,cycle);
  const state=status.manual?'人工工位':options.disconnected?'采集中断':uncertain?'待核实':!available?'未采集':stopped?'已停机':
    machine.runtime==='告警'?'报警':!status.running?'待机':paused?'暂停':'执行中';
  const values=readings(machine,status,tick,!active).map(m=>available?m.value*stage.scale:null);
  // A labelled training example, never a detector. Reference and event share the
  // same machine, tool, stage and fixture, and are not inferred from a live trace.
  const reference=active&&task.seed&&task.programNumber&&stage.scale>0?
    [2400,3.7,320,42].map(v=>v*stage.scale):null;
  if(reference&&guard.id==='chip'){
    const intensity=options.intensity??1;
    values[1]=+(reference[1]+2.1*intensity).toFixed(1);
    values[3]=Math.round(reference[3]+44*intensity);
  }
  const hasProgramPosition=active&&status.executing&&!!task.programNumber;
  const quality=status.manual?'manual':options.disconnected?'disconnected':uncertain?'unconfirmed':available?'valid':'unavailable';
  const frame=demoTelemetry(machine.id,tick,time,values,quality,options.profile);
  if(reference)frame.values.forEach((v,i)=>{if(v===null)reference[i]=null;});
  const issuedAt=(options.started??time)-210000;
  return {...frame,session:options.started,profile:options.profile??'full',task,tick,elapsed,cycle,stage,reference,issuedAt,readbackAt:options.versionTime??issuedAt+15000,
    pose:hasProgramPosition?pose:[0,0,0],state,
    moving:active&&stage.scale>0,
    advancing:hasProgramPosition,available,hasProgramPosition,guard,versionScenario:options.versionScenario??'match'};
}

function shiftKey(machine,time){
  const date=new Date(time), hour=date.getHours();
  if(hour<8)date.setDate(date.getDate()-1);
  return 'workshop-shift-v2:'+machine.id+':'+date.getFullYear()+'-'+(date.getMonth()+1)+'-'+date.getDate()+':'+(hour>=8&&hour<20?'day':'night');
}
function emptyStats(){return {expected:0,observed:0,complete:0,cutting:0,preparing:0,paused:0,idle:0,alarm:0,cycles:0};}
function accumulate(stats,sample,delta=1){
  stats.expected+=(1+(sample.skipped??0))*delta;
  if(!sample.available)return;
  stats.observed+=delta;
  if(sample.quality==='valid')stats.complete+=delta;
  stats[sample.state==='报警'?'alarm':sample.state==='暂停'||sample.state==='已停机'?'paused':sample.moving?'cutting':sample.state==='执行中'?'preparing':'idle']+=delta;
  if(sample.state==='执行中'&&sample.cycle===0)stats.cycles+=delta;
}
export function windowStats(samples){
  const stats=emptyStats();
  samples.forEach((s,i)=>accumulate(stats,i?s:{...s,skipped:0}));
  return stats;
}
function shiftStats(machine,sample,options,previous){
  if(sample.quality==='manual'||sample.quality==='unavailable')return;
  const key=shiftKey(machine,sample.time);
  if(options.shiftKey!==key){
    options.shiftKey=key;
    options.shiftStats=emptyStats();
    try{const saved=JSON.parse(readPreference(key));if(saved&&Object.keys(options.shiftStats).every(k=>Number.isFinite(saved[k])&&saved[k]>=0))options.shiftStats=saved;}catch{}
  }
  if(previous&&key===shiftKey(machine,previous.time))accumulate(options.shiftStats,previous,-1);
  accumulate(options.shiftStats,sample);
  options.sessionOnly=!savePreference(key,JSON.stringify(options.shiftStats));
}

export function selectReplay(options,step=0){
  const samples=options.lockedSeries??options.samples??[];
  if(!samples.length)return;
  delete options.selectedRevision;
  const index=options.selectedTick==null? samples.length-1:Math.max(0,samples.findIndex(s=>s.tick===options.selectedTick));
  options.selectedTick=samples[Math.max(0,Math.min(samples.length-1,index+step))].tick;
}
export function sampleMonitor(machine,status,tick,paused,options={}){
  const task=captureTask(status);
  if(!options.samples){
    options.elapsed=status.running?16:0;
    options.stats=emptyStats();
    options.changes=[];
    // The initial chart shows a labelled simulation window. Only ticks observed
    // after the page opened contribute to session and shift statistics.
    const now=Date.now();options.started=now;
    // A separate, unlinked trial run demonstrates crossing a job boundary
    // without attributing the current order or its parts to the earlier job.
    const trial={trial:true,operator:'—',seed:true};
    const seeded=options.journal&&machine.id==='CNC-02'&&status.order?.id==='MO-0249'&&status.running&&status.executing;
    const showCase=seeded&&!options.journal.seeded;
    const count=seeded?180:120;
    options.samples=Array.from({length:count},(_,i)=>{
      const age=count-i;
      const prior=age>count/2&&machine.id==='CNC-02'&&status.seed&&status.running?trial:task;
      const time=now-age*1000;
      const delta=Math.abs(age-60);
      const demo=showCase&&delta<2?{scenario:'chip',intensity:delta===0?1:.45}:{};
      return {...snapshot(machine,status,tick-age,options.elapsed+1-age,false,{...demo,started:now},prior,time),seeded:true};
    });
    if(showCase)seedExample(options,options.samples[count-60]);
  }
  const last=options.samples.at(-1);
  const signature=[machine.runtime,status.order?.id,status.operation?.state,status.batchId,status.operation?.done,
    status.order?.good,paused,options.scenario,options.versionScenario,options.disconnected,options.profile].join('/');
  if(last?.tick!==tick||options.signature!==signature){
    const replacement=last?.tick===tick?last:null;
    if(!replacement&&status.running&&!paused&&!options.disconnected&&!['break','stopped'].includes(options.scenario))options.elapsed++;
    const sample=snapshot(machine,status,tick,options.elapsed,paused,options,task,replacement?.time);
    options.signature=signature;
    if(replacement){
      // Statistics use one value per tick. Keep intermediate status changes
      // separately so a request and its acknowledgement can both be reviewed.
      options.changes.push(replacement);
      if(options.changes.length>120)options.changes.shift();
      sample.revision=(replacement.revision??0)+1;
      sample.receivedAt=Date.now();
      accumulate(options.stats,replacement,-1);
      options.samples.pop();
    }
    const prev=options.samples.at(-1);
    sample.skipped=Math.max(0,Math.round((sample.time-(prev?.time??sample.time))/1000)-1);
    sample.since=prev?.state===sample.state?prev.since??sample.time:sample.time;
    if(!sample.advancing&&prev&&prev.task?.order?.id===task.order?.id)sample.pose=prev.pose;
    sample.channels.forEach((channel,i)=>{
      channel.lastValid=channel.quality==='valid'?channel.time:prev?.channels[i]?.lastValid??
        (prev?.channels[i]?.quality==='valid'?prev.channels[i].time:null);
    });
    sample.lastValid=sample.available?sample.time:prev?.lastValid??(prev?.available?prev.time:null);
    options.samples.push(sample);
    collectEvents(options,sample,last);
    accumulate(options.stats,sample);
    shiftStats(machine,sample,options,replacement);
    if(options.samples.length>360){
      options.samples.shift();
      while(options.changes[0]?.tick<options.samples[0].tick)options.changes.shift();
    }
  }
  const live=options.samples.at(-1);
  const window=options.lockedSeries??options.samples;
  if(options.selectedTick!=null&&options.selectedTick<window[0].tick){
    options.selectedTick=window[0].tick;
    delete options.selectedRevision;
  }
  if(options.replayPlaying&&options.replayAdvance){
    selectReplay(options,options.replaySpeed??1);
    const end=options.replayEnd??window.at(-1).tick;
    if(options.selectedTick>=end){
      options.selectedTick=Math.max(window[0].tick,end);
      options.replayPlaying=false;
    }
  }
  const history=options.selectedTick!=null;
  const event=history&&!options.lockedSeries&&options.selectedRevision!=null?
    options.changes.find(s=>s.tick===options.selectedTick&&(s.revision??0)===options.selectedRevision):null;
  const selected=event??(history?window.find(s=>s.tick===options.selectedTick):live)??live;
  const series=event?window.map(s=>s.tick===event.tick?event:s):window;
  options.displaySample=selected;
  return {live,history,selected,series};
}
