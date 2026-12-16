import {readPreference,savePreference} from '../services/local-store.js';
import {demoProgram,filesFor} from '../workflow.js';
import {assignment} from '../data.js';
import {taskOwner} from '../shop-duty.js';
import {motionAt,duration} from '../demo-motion.js';

export function monitorStatus(machine,orders){
  const {order,operation}=assignment(machine.id,orders);
  const executing=operation?.state==='执行中',fault=operation?.state==='异常';
  const active=executing||fault;
  const item=order?.items?.find(item=>item.id===operation.itemId);
  const route=operation?.batchId?order.operations.filter(op=>op.batchId===operation.batchId):order?.operations;
  const batchQuantity=operation?.batchQuantity??order?.quantity;
  const seed=['MO-0248','MO-0249','MO-0250'].includes(order?.id);
  const program=operation?.program??(seed&&machine.kind!=='qc'?demoProgram(order.id,order.operations.indexOf(operation)):null);
  const attachment=program&&order?filesFor(item??order).find(f=>f.kind==='program'&&f.name===program.name&&f.version===program.version):null;
  const manual=machine.kind==='qc';
  const connected=!manual&&['运行','待机','告警'].includes(machine.runtime);
  const running=connected&&machine.runtime==='运行';
  const remaining=running&&executing&&seed?Math.max(0,batchQuantity-operation.done)*2:null;
  const batch=item?.batches?.find(b=>b.id===operation.batchId);
  const reports=(batch?.reports??order?.reports??[]).filter(r=>r.machine===machine.id);
  const tool=machine.id==='CNC-02'&&running&&seed?'T06 · 立铣刀':machine.id==='CNC-04'&&fault&&seed?'T03 · 钻头':null;
  return {order,operation,route,batchQuantity,program,attachment,remaining,executing,fault,manual,connected,running,
    operator:active?taskOwner(operation)??'待确认':operation?.operator??'—',reports,tool,seed,batchId:operation?.batchId,
    programNumber:seed?attachment?.text?.match(/^O\d+$/m)?.[0]:null,
    processVersion:item?.processVersion??order?.processVersion??(seed?'A.1':null),
    source:'本地模拟 · 实际设备未连接'};
}

// Read-only examples. A request and its independent feedback are separate facts.
// There is intentionally no command transport or policy evaluator in this module.
export const scenarios=[
  {id:'normal',name:'正常加工',mode:'监测中',summary:'信号有效 · 未触发',finding:'未发现异常',action:'未触发',feedback:'无停机请求',next:'继续监测'},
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

export const metrics=[
  {label:'主轴转速',unit:'r/min',max:3000},
  {label:'主轴功率',unit:'kW',max:5,digits:1},
  {label:'进给速度',unit:'mm/min',max:500},
  {label:'主轴负载',unit:'%',max:100}
];
export const metricOrder=[0,3,2,1];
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
  const {order,operation,route,batchQuantity,remaining,operator,fault,programNumber,tool,seed,batchId}=status;
  if(!order)return {operator,tool,seed};
  const current={name:operation.name,state:operation.state,done:operation.done,note:operation.note,productName:operation.productName};
  return {order:{id:order.id,name:order.name,quantity:order.quantity,good:order.good},operation:current,
    route:route.map(op=>op===operation?current:{name:op.name,state:op.state}),
    batchQuantity,remaining,operator,fault,programNumber,tool,seed,batchId};
}

function snapshot(machine,status,tick,elapsed,paused,options,task){
  const guard=guardState(status,options.scenario,paused,options.disconnected);
  const uncertain=guard.id==='break', stopped=guard.id==='stopped';
  const available=status.connected&&!uncertain&&!options.disconnected;
  const active=status.running&&!paused&&available&&!stopped;
  const cycle=status.running?((elapsed%duration)+duration)%duration:0;
  const {stage,pose}=motionAt(machine.kind,cycle);
  const state=status.manual?'人工工位':options.disconnected?'采集中断':uncertain?'待核实':!available?'未采集':stopped?'已停机':
    machine.runtime==='告警'?'报警':!status.running?'待机':paused?'暂停':'执行中';
  const values=readings(machine,status,tick,!active).map(m=>available?m.value*stage.scale:null);
  const hasProgramPosition=active&&status.executing&&!!task.programNumber;
  const time=Date.now();
  const quality=status.manual?'manual':options.disconnected?'disconnected':uncertain?'unconfirmed':available?'valid':'unavailable';
  return {deviceId:machine.id,source:'demo',time,receivedAt:time,quality,task,
    tick,elapsed,cycle,stage,pose:hasProgramPosition?pose:[0,0,0],state,values,moving:active&&stage.scale>0,
    advancing:hasProgramPosition,available,hasProgramPosition,guard,versionScenario:options.versionScenario??'match'};
}

function shiftKey(machine,time){
  const date=new Date(time), hour=date.getHours();
  if(hour<8)date.setDate(date.getDate()-1);
  return 'workshop-shift-v1:'+machine.id+':'+date.getFullYear()+'-'+(date.getMonth()+1)+'-'+date.getDate()+':'+(hour>=8&&hour<20?'day':'night');
}
function emptyStats(){return {observed:0,cutting:0,preparing:0,paused:0,idle:0,alarm:0,cycles:0};}
function accumulate(stats,sample,delta=1){
  if(!sample.available)return;
  stats.observed+=delta;
  stats[sample.state==='报警'?'alarm':sample.state==='暂停'||sample.state==='已停机'?'paused':sample.moving?'cutting':sample.state==='执行中'?'preparing':'idle']+=delta;
  if(sample.state==='执行中'&&sample.cycle===0)stats.cycles+=delta;
}
function shiftStats(machine,sample,options,previous){
  const key=shiftKey(machine,sample.time);
  if(options.shiftKey!==key){
    options.shiftKey=key;
    options.shiftStats=emptyStats();
    try{const saved=JSON.parse(readPreference(key));if(saved&&Object.keys(options.shiftStats).every(k=>Number.isFinite(saved[k])&&saved[k]>=0))options.shiftStats=saved;}catch{}
  }
  if(previous&&key===shiftKey(machine,previous.time))accumulate(options.shiftStats,previous,-1);
  if(!sample.available&&!previous?.available)return;
  accumulate(options.shiftStats,sample);
  options.sessionOnly=!savePreference(key,JSON.stringify(options.shiftStats));
}

export function selectReplay(options,step=0){
  const samples=options.samples??[];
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
    options.samples=Array.from({length:120},(_,i)=>{
      const prior=i<60&&machine.id==='CNC-02'&&status.seed&&status.running?trial:task;
      const time=now-(120-i)*1000;
      return {...snapshot(machine,status,tick-120+i,options.elapsed+i-119,false,{},prior),time,receivedAt:time,seeded:true};
    });
  }
  const last=options.samples.at(-1);
  const signature=[machine.runtime,status.order?.id,status.operation?.state,status.batchId,status.operation?.done,
    status.order?.good,paused,options.scenario,options.versionScenario,options.disconnected].join('/');
  if(last?.tick!==tick||options.signature!==signature){
    const replacement=last?.tick===tick?last:null;
    if(!replacement&&status.running&&!paused&&!options.disconnected&&!['break','stopped'].includes(options.scenario))options.elapsed++;
    const sample=snapshot(machine,status,tick,options.elapsed,paused,options,task);
    options.signature=signature;
    if(replacement){
      // Statistics use one value per tick. Keep intermediate status changes
      // separately so a request and its acknowledgement can both be reviewed.
      options.changes.push(replacement);
      if(options.changes.length>120)options.changes.shift();
      sample.revision=(replacement.revision??0)+1;
      sample.time=replacement.time;
      accumulate(options.stats,replacement,-1);
      options.samples.pop();
    }
    const prev=options.samples.at(-1);
    sample.since=prev?.state===sample.state?prev.since??sample.time:sample.time;
    if(!sample.advancing&&prev&&prev.task?.order?.id===task.order?.id)sample.pose=prev.pose;
    sample.lastValid=sample.available?sample.time:prev?.lastValid??(prev?.available?prev.time:null);
    options.samples.push(sample);
    accumulate(options.stats,sample);
    shiftStats(machine,sample,options,replacement);
    if(options.samples.length>360){
      options.samples.shift();
      while(options.changes[0]?.tick<options.samples[0].tick)options.changes.shift();
    }
  }
  const live=options.samples.at(-1);
  if(options.selectedTick!=null&&options.selectedTick<options.samples[0].tick){
    options.selectedTick=options.samples[0].tick;
    delete options.selectedRevision;
  }
  if(options.replayPlaying&&options.replayAdvance){
    selectReplay(options,options.replaySpeed??1);
    const end=options.replayEnd??live.tick;
    if(options.selectedTick>=end){
      options.selectedTick=Math.max(options.samples[0].tick,end);
      options.replayPlaying=false;
    }
  }
  const history=options.selectedTick!=null;
  const event=history&&options.selectedRevision!=null?
    options.changes.find(s=>s.tick===options.selectedTick&&(s.revision??0)===options.selectedRevision):null;
  const selected=event??(history?options.samples.find(s=>s.tick===options.selectedTick):live)??live;
  const series=event?options.samples.map(s=>s.tick===event.tick?event:s):options.samples;
  options.displaySample=selected;
  return {live,history,selected,series};
}
