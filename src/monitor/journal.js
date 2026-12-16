import {namespaced} from '../services/local-store.js';
// A case belongs to an equipment ID, not a row in the rolling chart. Keep only
// local demo evidence in this tab. Nothing here writes to production orders.
const journals=new Map();
const keyFor=id=>namespaced('minimom-monitor-demo-v1:'+id);
export function newJournal(deviceId){
  return {deviceId,entries:[],seeded:false,revision:0};
}

export function openJournal(deviceId){
  if(journals.has(deviceId))return journals.get(deviceId);
  const journal=newJournal(deviceId);
  try{
    const saved=JSON.parse(globalThis.sessionStorage.getItem(keyFor(deviceId)));
    if(saved?.deviceId===deviceId&&Array.isArray(saved.entries)){
      journal.seeded=saved.seeded===true;
      journal.entries=saved.entries.map(entry=>{
        const {frames,table,...rest}=entry;
        const samples=frames.map(({ref,...frame})=>({...table[ref],...frame}));
        if(typeof entry.id!=='string'||!entry.id.startsWith(deviceId+'-')||!Number.isFinite(entry.time)||
          !samples.length||!samples.every(s=>s.deviceId===deviceId&&s.source==='demo'&&s.task&&s.guard&&s.stage&&Number.isSafeInteger(s.tick)&&
          Array.isArray(s.values)&&s.values.length===4&&Array.isArray(s.channels)&&s.channels.length===4&&s.channels.every(ch=>ch?.key)&&Number.isFinite(s.time))||
          !samples.some(s=>s.tick===entry.tick)||!Array.isArray(entry.steps))throw Error('无效演示记录');
        return {...rest,samples};
      });
    }
  }catch{journal.sessionOnly=true;journal.seeded=false;}
  journals.set(deviceId,journal);
  return journal;
}

// Task snapshots, stages and policies rarely change within one incident.
// Deduplicate them so a time window does not copy the same document each second.
function pack({samples,...entry}){
  const refs=new Map(),table=[];
  const frames=samples.map(({task,guard,stage,...frame})=>{
    const value={task,guard,stage},key=JSON.stringify(value);
    if(!refs.has(key)){refs.set(key,table.length);table.push(value);}
    return {...frame,ref:refs.get(key)};
  });
  return {...entry,frames,table};
}
export function saveJournal(journal){
  if(!journal)return;
  try{
    const {deviceId,entries,seeded}=journal;
    globalThis.sessionStorage.setItem(keyFor(deviceId),JSON.stringify({deviceId,seeded,entries:entries.map(pack)}));
    journal.sessionOnly=false;
  }catch{journal.sessionOnly=true;}
}
function commit(journal){
  journal.revision++;
  if(journals.get(journal.deviceId)===journal)saveJournal(journal);
}

export function incidentFrame(entry){
  return entry.samples.find(s=>s.tick===entry.tick);
}
export const pendingCases=options=>options.journal?.entries.filter(e=>!e.closed)??[];
export const selectedCase=options=>options.journal?.entries.find(e=>e.id===options.caseId);
export const caseTitle={chip:'疑似崩刃',break:'疑似断刀',stopped:'收到停止反馈',signal:'采集中断',
  stale:'负载数据过期',partial:'主轴功率缺失',first:'换刀后首件待确认',quality:'待质量判定',
  content:'同版内容不同',mismatch:'程序版本不同',missing:'缺少回读'};

function record(options,sample,kind,category,initialSteps,title=caseTitle[kind]){
  const {journal,samples}=options;
  const entry={
    id:[sample.deviceId,options.started,sample.tick,sample.revision??0,kind].join('-'),
    tick:sample.tick,session:sample.session,time:sample.receivedAt,kind,title,category,steps:initialSteps,closed:false,
    samples:samples.filter(s=>Math.abs(sample.tick-s.tick)<=30).map(s=>s.tick===sample.tick?sample:s)
  };
  journal.entries.unshift(entry);
  commit(journal);
  return entry;
}
export function seedExample(options,sample){
  options.journal.seeded=true;
  record(options,sample,'chip','加工监护',[
    {time:sample.time,label:'主轴负载异常预警'},
    {time:sample.time+8000,label:'已关联现场任务'}
  ]);
}

// Suppress duplicates on refresh, not separate transitions in the same second.
export function collectEvents(options,frame,previous){
  const {journal,started}=options;
  if(!journal)return;
  const {guard,task,versionScenario:version}=frame;
  let completed=false;
  for(const entry of journal.entries){
    if(entry.session!==started)continue;
    const delta=frame.tick-entry.tick;
    if(delta<=0||delta>30)continue;
    if(entry.samples.at(-1)?.tick===frame.tick)entry.samples.pop();
    entry.samples.push(frame);
    completed||=delta===30;
  }
  if(completed)commit(journal);
  const step=label=>({time:frame.receivedAt,label});
  const issue=task.operation?.state;
  if(issue==='异常'||issue==='待判定'){
    const title=task.operation.note??(issue==='异常'?'工序异常':'待质量判定');
    if(!journal.entries.some(e=>e.category==='工序与质量'&&e.title===title&&
      incidentFrame(e).task.order?.id===task.order.id&&incidentFrame(e).task.batchId===task.batchId)){
      record(options,frame,issue==='异常'?'first':'quality','工序与质量',[step('工序记录 · '+title)],title);
    }
  }
  if(guard.id!==previous?.guard.id){
    if(guard.id==='lost'){
      record(options,frame,'signal','采集质量',[step('失去采样 · 设备状态未知')]);
    }else{
      if(previous?.guard.id==='lost'){
        const signal=journal.entries.find(e=>e.kind==='signal'&&!e.closed);
        if(signal){signal.steps.push(step('已恢复模拟采集'));signal.closed=true;commit(journal);}
      }
      if(['chip','break','stopped'].includes(guard.id)&&options.lastScenario!==guard.id){
        const prior=journal.entries.find(e=>e.id===options.activeGuardId&&!e.closed);
        if(guard.id==='stopped'&&prior?.kind==='break'){
          addDemoFeedback(journal,prior.id,frame.receivedAt);
        }else{
          const steps=guard.id==='chip'?[step('模拟预警 · 疑似崩刃')]:
            [step('疑似断刀 · 模拟请求停机')];
          if(guard.id==='stopped')steps.push(step('收到独立停止反馈'));
          const entry=record(options,frame,guard.id,'加工监护',steps);
          options.activeGuardId=entry.id;
        }
      }
      if(guard.id==='normal')delete options.activeGuardId;
      options.lastScenario=guard.id;
    }
  }
  if(frame.quality==='partial'&&(frame.quality!==previous?.quality||frame.profile!==previous?.profile)){
    const kind=frame.channels[3].quality==='stale'?'stale':'partial';
    record(options,frame,kind,'采集质量',[step(caseTitle[kind])]);
  }
  if(version!=='match'&&version!==previous?.versionScenario){
    record(options,frame,version,'程序核验',[step('回读样例 · '+caseTitle[version])]);
  }
}

export function reviewCase(options,entry){
  options.caseId=entry.id;
  options.replayPlaying=false;
  options.lockedSeries=entry.samples.slice();
  options.selectedTick=entry.tick;
  options.range=60;
  delete options.selectedRevision;
}

export const awaitingFeedback=entry=>entry.kind==='break'&&!entry.feedbackAt;

// Late feedback may belong to an earlier visit. Match the exact request only,
// never a different pending entry or the latest status of the equipment.
export function addDemoFeedback(journal,id,now=Date.now()){
  const entry=journal.entries.find(e=>e.id===id);
  if(!entry||entry.closed||!awaitingFeedback(entry)||now<entry.time)return false;
  entry.feedbackAt=now;
  entry.steps.push({time:now,label:'收到独立停止反馈'});
  commit(journal);
  return true;
}

export function resolveCase(journal,id,{person,outcome,note},now=Date.now()){
  const entry=journal.entries.find(e=>e.id===id);
  if(!entry||entry.closed||!person?.trim()||!outcome?.trim()||!note?.trim())return false;
  if(!['继续跟进','已核实异常','误报','检查完成'].includes(outcome))return false;
  if(awaitingFeedback(entry)&&outcome!=='继续跟进')return false;
  entry.steps.push({time:now,label:outcome,person:person.trim(),note:note.trim()});
  entry.closed=outcome!=='继续跟进';
  commit(journal);
  return true;
}
