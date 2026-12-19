import test from 'node:test';
import assert from 'node:assert/strict';
import {kindOf,stations} from '../src/factory/assistant.js';
import {sampleBoundary,orderImpact,balanceLine,checkpoint} from '../src/factory/fulfillment-focus.js';
import {queryReport,reportIntent,reportAnswer,reportBody,meetingAgenda} from '../src/factory/decision-reports.js';
import {queryPlan,initialize,trialFor} from '../src/factory/decision-plan.js';
import {movable,readEdit,preset,checkEdit} from '../src/factory/decision-inputs.js';

const station={id:'s',active:true,type:'mill',state:'running',quality:'valid',code:'VMC-02'};
const channel={stationId:'s',adapter:{simulated:true}};
const task={id:'t',orderId:'o',orderNo:'SO-1010',batchId:'b',batchNo:'LOT-01',stationId:'s',
  name:'铣削',state:'blocked',done:1,records:[{kind:'block',note:'请确认刀具'}]};
const order={id:'o',orderNo:task.orderNo,outstanding:20,available:0,due:'2026-12-18',
  items:[{batches:[{id:'b',tasks:[task,{id:'end',stationCode:'Q',name:'终检'}]}]}]};
const workspace={orders:[order],stations:[station],channels:[channel],tasks:[task]};
const person={grants:['tasks.read','stations.read'],workshop:{businessDate:'2026-12-19',name:'测试',timeZone:'Asia/Shanghai'}};
const c={person,workspace,actions:['today','compare'].map(id=>({id}))};
const anchor={orderId:order.id,objectCode:order.orderNo};

test('追问沿用范围，明确日期和工位优先，原有预填、图版、任务和采集查询仍可使用',()=>{
  const last={report:{kind:'today'}};
  for(const [q,kind] of [
    ['今天到期的先交多少？','today'],['明天的订单，今天该盯哪一道？','tomorrow'],
    ['等质检处理完就都能交了吗？','today'],['那明天呢？','tomorrow'],['含逾期','through'],
    ['还有哪些订单没有下达？','unplanned'],['还没到三天提醒窗口的，会漏掉吗？','unplanned'],
    ['看看今天报工有多少','brief'],['昨天说能交，为什么今天少了？','brief'],['这班的报工情况','brief'],['QC-02 影响哪些订单？',''],['今天哪些设备采集过期？',''],
    ['今天怎么报工？',''],['明天给客户开个新订单',''],['预填订单，交期明天',''],
    ['今天 A 图能交多少件？',''],['今天能发 12 件吗？',''],['今天有哪些可领取任务？','']
  ])assert.equal(reportIntent(q,last),kind,q);
  assert.equal(reportIntent('找谁？',null,{reportKind:'tomorrow'}),'tomorrow');
  assert.equal(reportIntent('卡在哪？',null,anchor),'order');
  assert.equal(kindOf('明天给客户开个新订单'),'draft');
  assert.notEqual(kindOf('打开订单'),'draft');
  assert.equal(kindOf('QC-02 影响哪些订单？'),'stations');
});

test('歧义编号、无权、跨车间范围和失效引用在发起查询前收住',async()=>{
  const opts={target:anchor};
  assert.match((await queryReport(c,'SO-1010 和 SO-9999 交付卡点',opts)).title,/一个完整订单号/);
  assert.match((await queryReport({...c,actions:[]},'今天到期能交多少？',opts)).title,/权限/);
  assert.match((await queryReport(c,'本车间今天到期哪些能交？',opts)).title,/订单范围/);
  assert.match((await queryReport(c,'这单卡在哪？',{target:{...anchor,objectCode:'旧编号'}})).title,/重新选择/);
  assert.match((await queryPlan(c,'SO-1010 和 SO-9999 比较安排',opts)).title,/一张/);
  assert.match((await queryPlan({...c,actions:[]},'试算复盘',opts)).title,/全厂占用/);
  assert.match((await queryPlan(c,'立即发货，分批交付',opts)).title,/原业务/);
  assert.equal(await queryPlan(c,'预填一个订单，分批交付',opts),null);
  assert.equal(await queryReport(c,'明天 A 图能交多少件？',opts),null);
});

test('合并同岗讨论，保留冲销与退回细项，不把复检和下道工序提前计作放行',()=>{
  const actions=[['inspect','QC-02',16],['ship','',16],['return','QC-02',2],['correction','',1],['transit','VM',24]]
    .map(([code,station,quantity],i)=>({code,station,quantity,orders:['SO-'+i],role:'<质检>',label:code,next:'核实'}));
  const agenda=meetingAgenda(actions);
  assert.deepEqual(agenda.map(a=>a.index),[0,1,4]);
  assert.match(agenda[0].summary,/18 件/);
  assert.match(agenda[0].detail,/return 2 件/);
  assert.match(agenda[1].summary,/17 件/);
  const report={kind:'today',day:'2026-12-19',revision:11,actions,overdue:{orders:2,outstanding:32},
    totals:{orders:5,outstanding:59,available:17,inspection:18,handoff:24,short:42},
    rows:[{number:'<订单>',days:0,outstanding:16,available:0,quantity:16,shipped:0,id:'o',due:'2026-12-19',
      issues:[{...actions[0],taskId:'t',reason:'<img src=x>',product:'<a>'}]}]};
  const answer=reportAnswer(c,report,'等质检处理完就都能交了吗？');
  assert.match(answer.title,/最多可交 35 件/);
  assert.match(answer.note,/还差 24 件/);
  assert.deepEqual(answer.links.map(x=>x.kind),['order','task']);
  const body=reportBody(answer);
  assert.doesNotMatch(body,/<订单>|<img src=x>|<质检>/);
  assert.match(body,/&lt;img src=x&gt;/);
  assert.match(body,/查看工序/);
  assert.doesNotMatch(body,/data-intranet/);
  report.totals.conflicts=1;
  assert.match(reportAnswer(c,report,'检验完呢？').title,/需核实/);
});

test('站点采样与生产凭据分开，工序授权不会泄露整单数和交期',()=>{
  assert.match(sampleBoundary(station,task,channel),/模拟采样显示运行，本批仍暂停/);
  assert.match(sampleBoundary({...station,quality:'stale'},task,channel),/过期/);
  assert.equal(sampleBoundary({...station,type:'qc'},task,channel),'');
  assert.equal(checkpoint({code:'return'}),'复检判定后');
  assert.match(orderImpact(order,task),/整单欠交 20 · 可交 0 件 · 后续 Q 终检/);
  assert.equal(orderImpact(null,task),'');
  assert.equal(balanceLine({outstanding:20,available:0}),'');
  const limited=stations(workspace,person,'VMC-02 影响哪些订单？',{});
  assert.match(limited.note,/只展示授权任务/);
  assert.doesNotMatch(JSON.stringify(limited.rows),/交期|欠交 20/);
  assert.equal(stations(workspace,person,'VMC-02 影响今天到期的哪些订单？',{}).rows.length,0);
  const full=stations(workspace,{...person,grants:[...person.grants,'orders.read','orders.detail']},'VMC-02 影响哪些订单？',{});
  assert.match(full.rows[0].caption,/交期 2026-12-18 · 欠交 20 · 可交 0 件 · 请确认刀具/);
});

test('只提交当前试算方案的有效参数，开工、暂停、已报工工序不能调换',()=>{
  const opts={version:1,revision:10,at:100,orders:[{id:'o',batches:[{id:'b0',available:0},{id:'b',available:3}]}],
    tasks:[task,{...task,id:'r',state:'ready',done:0,technicalHold:true},{...task,id:'m',state:'waiting',done:0}]};
  const plan=initialize({opts,focus:'o',strategy:'alternate'});
  assert.equal(movable({...task,state:'ready'}),false);
  assert.equal(plan.taskId,'m');
  assert.equal(plan.batchId,'b');
  assert.equal(trialFor(plan).batchId,null);
  assert.equal(trialFor(plan).quantity,null);
  plan.strategy='split';
  assert.equal(trialFor(plan).taskId,null);
  assert.equal(trialFor(plan).quantity,1);
  plan.strategy='priority';
  assert.equal(trialFor(plan).quantity,null);
  assert.equal(trialFor(plan).taskId,null);
  assert.equal(trialFor(plan).batchId,null);
});

test('补班日期与备选工位额外准备分钟分别读取，示例参数不会修改保存值',()=>{
  const profile={extra:['2026-01-01'],dispatch:'15:00',alternates:[{extra:0}],pilot:true,keepDays:90,
    closures:[],rates:[],estimates:[],queue:[],targets:[],recoveries:[],closed:[],shifts:[]};
  const demo=preset({profile,stations:[{id:'a',kind:'qc',active:true},{id:'b',kind:'mill',active:false}]});
  assert.equal(profile.dispatch,'15:00');
  assert.equal(demo.dispatch,'17:00');
  assert.deepEqual(demo.rates.map(r=>r.stationId),['a']);
  const form={elements:[],querySelectorAll:()=>[
    {dataset:{field:'extra'},value:'2026-12-05、2026-12-12',type:'text',closest:()=>null},
    {dataset:{field:'extra'},value:'15',type:'number',valueAsNumber:15,closest:()=>({dataset:{list:'alternates',index:'0'}})}
  ]};
  const changed=readEdit(form,{edit:demo});
  assert.deepEqual(changed.extra,['2026-12-05','2026-12-12']);
  assert.equal(changed.alternates[0].extra,15);
  assert.equal(profile.alternates[0].extra,0);
  assert.ok(checkEdit(form,changed));
  changed.shifts.push({start:'09:30',end:'10:30'});
  assert.throws(()=>checkEdit(form,changed),/重叠/);
});
