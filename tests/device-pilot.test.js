import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coverage,currentSample,plotFrames,valuesOf,signalLabel} from '../src/factory/measurements.js';
import {deviceFeed} from '../src/factory/device-feed.js';
import {exampleSignals,readRecording} from '../src/factory/playback.js';
import {guardPanel,handoffPanel,programEvidence} from '../src/factory/device-records.js';
import {plannedAnswer} from '../src/factory/model-answers.js';
import {delivery} from '../src/factory/assistant.js';

const at=ms=>new Date(1800000000000+ms).toISOString();
const row=(ms,state='running')=>({seq:ms,state,capturedAt:at(ms),rpm:1800});
test('回放样例固定且独立，JSON 和 NDJSON 有明确的边界',()=>{
  const demo=exampleSignals();
  assert.equal(demo.samples.length,90);
  assert.deepEqual(readRecording('\uFEFF'+JSON.stringify(demo)),demo);
  const a=row(1000),b=row(3000);
  assert.deepEqual(readRecording(JSON.stringify([a,b])),{samples:[a,b]});
  assert.deepEqual(readRecording(JSON.stringify(a)+'\r\n'+JSON.stringify(b)),{samples:[a,b]});
  assert.deepEqual(readRecording(JSON.stringify(a)),{samples:[a]});
  for(const input of [{},[],Array(601).fill(a),{samples:[a],channelId:'real'}]){
    assert.throws(()=>readRecording(JSON.stringify(input)));
  }
  demo.samples[5].rpm=100;
  assert.notEqual(exampleSignals().samples[5].rpm,100);
});

test('相邻采样跨过期边界时断线，缺值保持空白，信号覆盖时长只按实有区间计算',()=>{
  const rows=[row(0),row(1000,'idle'),row(3000),row(8000,'alarm'),row(9000,'unknown'),row(11000)];
  const frames=plotFrames(rows,5);
  assert.equal(frames.length,7);
  assert.equal(frames[3].time,Date.parse(at(5500)));
  for(const i of [3,5])assert.deepEqual(frames[i].values,[null,null,null,null]);
  assert.deepEqual(coverage(rows,5),{running:1,idle:2,alarm:1,unknown:7});
  assert.deepEqual(valuesOf({rpm:0,feedMmMin:5,powerKw:0}),[0,0,5,null]);
  assert.deepEqual(valuesOf(null),[null,null,null,null]);
  for(const state of ['offline','unknown'])assert.deepEqual(valuesOf(row(9,state)),[null,null,null,null]);
});

test('服务端时间过期时，即使表单占用或时区不同，也不继续展示旧读数或反馈',t=>{
  const channel={stationId:'one',staleSeconds:5};
  const first={id:'one',quality:'valid',state:'running',capturedAt:at(0)};
  const fb={fresh:true,capturedAt:at(0)};
  const d={asOf:at(5000),channels:[channel],stations:[first],
    observations:{channel,stationId:'one',samples:[row(0)],incidents:[{feedback:fb}]}};
  assert.equal(currentSample(d,first).rpm,1800);
  assert.equal(currentSample(d,{...first,id:'another'}),undefined);
  t.mock.method(globalThis.performance,'now',()=>1111);
  const prior=globalThis.document;
  globalThis.document={addEventListener(){}};
  try{
    const feed=deviceFeed({context:()=>({d,s:{view:'monitor'}}),blocked:()=>true});
    assert.equal(feed.expire(),true);
    assert.equal(fb.fresh,false);
    assert.equal(currentSample(d,first),null);
    assert.equal(signalLabel(first),'采集过期');
    assert.equal(first.state,'unknown');
    assert.equal(feed.expire(),false);
    feed.stop();
  }finally{
    if(prior===undefined)delete globalThis.document;
    else globalThis.document=prior;
  }
});

test('无交接权限不能建单，任务暂停或机床未绑定时授权用户也不能取件',()=>{
  const data={task:{id:'job',state:'running'},asset:{code:'M'},station:{code:'S'},observations:{issues:[]}};
  const files=[{id:'f',name:'文件 <x>',version:'A'}];
  assert.equal(handoffPanel({can:()=>false},data,files),'');
  assert.match(handoffPanel({can:()=>true},data,files),/建立交接单/);
  assert.match(handoffPanel({can:()=>true},data,files),/文件 &lt;x&gt;/);
  for(const fields of [{asset:null},{occupied:true},{task:{...data.task,technicalHold:true}},{task:null},{observations:null}]){
    assert.doesNotMatch(handoffPanel({can:()=>true},{...data,...fields},files),/建立交接单/);
  }
});

test('交接摘要仅计入当前任务、当前机床、获授权的回传件',()=>{
  const first={taskId:'a',assetId:'m',state:'different',returned:{},comparison:{match:false}};
  const info={task:{id:'a'},asset:{id:'m'},observations:{issues:[first,
    {...first,assetId:'old'},{...first,taskId:'previous'},{taskId:'a',assetId:'m',state:'prepared',expired:true}]}};
  const summary=programEvidence({can:()=>true},info);
  assert.deepEqual(summary[0],['人工交接','交接已过期','本工序可见 2 单']);
  assert.deepEqual(summary[1],['回传比对','1 份待复核','一致 0 份 · 差异 1 份']);
  assert.doesNotMatch(JSON.stringify(programEvidence({can:()=>false},info)),/待复核|过期/);
});

test('设备监护展示矛盾证据，不信任事件文案，不将工序动作解释为实机控制',()=>{
  const sample={...row(1),incident:{detail:'<script>bad</script>',source:'信号',policy:'v1'}};
  const incident={id:'id',category:'breakage',state:'open',events:[],evidence:{sample},
    feedback:{source:'现场',capturedAt:at(2),state:'stopped',fresh:true}};
  const markup=guardPanel({can:()=>true,d:{tasks:[]}},{station:{openCases:1},sample,observations:{incidents:[incident]}});
  assert.match(markup,/信号矛盾/);
  assert.match(markup,/请求现场核验/);
  assert.doesNotMatch(markup,/<script>|确认已停机|data-do="task.act"/);
  assert.match(markup,/&lt;script&gt;/);
});

test('模型建议只能在当前工厂内查证，分页或未匹配的结果不能推断全厂状态',()=>{
  const person={workshop:{id:'factory',name:'工厂',timeZone:'Asia/Shanghai'}};
  const facts={workshopId:'factory',asOf:at(0),total:27,hasMore:true,
    items:[{code:'CNC-02',state:'unknown',quality:'stale',capturedAt:at(1)}]};
  const query=q=>plannedAnswer(person,q,{mode:'intranet',operation:'listStations',facts});
  const answer=query('CNC-02 的采集情况');
  assert.match(answer.rows[0].value,/已过期/);
  assert.match(answer.note,/未做全厂汇总/);
  assert.match(query('CNC-020 的采集情况').title,/没有对应编号/);
  assert.match(query('MC012 的采集情况').title,/没有对应编号/);
  facts.workshopId='other';
  assert.deepEqual(query('CNC-02'),{reset:true});
});

test('助手核对多图版订单时不能挪用其他版次的放行件',()=>{
  const person={grants:['orders.detail'],workshop:{id:'factory',name:'工厂',timeZone:'Asia/Shanghai'}};
  const facts={workshopId:'factory',asOf:at(0),order:{id:'a',orderNo:'SO-031'},
    lines:[{productName:'底座',batches:['B','C'].map((drawing,i)=>({
      id:drawing,drawing,good:i?50:30,released:i?50:30,available:i?50:30,shipped:0,frozen:0
    }))}]};
  const answer=plannedAnswer(person,'SO-031 的 C 图能发 51 件吗？',
    {operation:'orderDetail',mode:'intranet',facts},delivery);
  assert.equal(answer.rows.length,1);
  assert.match(answer.rows[0].value,/50/);
  assert.match(answer.rows[0].caption,/缺 1 件/);
  const d={orders:[{...facts.order,items:facts.lines}]};
  for(const code of ['SO032','SO-032','订单号 802']){
    assert.match(delivery(d,person,code+' 的 C 图能发 51 件吗？',{orderId:'a'}).title,/请先定位/);
  }
});
