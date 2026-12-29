import test from 'node:test';
import assert from 'node:assert/strict';
import {delivery,draft,inspection,kindOf,changedTarget,stations,tasks} from '../src/factory/assistant.js';
import {actionsFor,explicitTarget,sameObject,sensitive,snapshot,suggested,threadTitle} from '../src/factory/assistant-actions.js';
import {plannedAnswer} from '../src/factory/model-answers.js';
import {conversation,historyList,intro} from '../src/factory/assistant-views.js';

const p={id:'own',workshop:{timeZone:'Asia/Shanghai'},stationIds:null,
  grants:['orders.read','orders.plan','orders.detail','engineering.read','resources.read','quality.decide','tasks.read','models.read','stations.read']};
const product={id:'part',code:'VA-01',name:'阀体',active:true,currentDrawing:'B',customer:'甲厂'};
const batch=(n,drawing,qty,extra={})=>({id:'b'+n,batchNo:'LOT-0'+n,drawing,quantity:qty,
  released:qty,good:qty,frozen:0,hold:0,available:qty,shipped:0,tasks:[],...extra});
const line={productId:'part',productName:'阀体',batches:[
  batch(1,'B',40,{shipped:32,available:8,hold:8,tasks:[{id:'test'}]}),batch(2,'B',8),batch(3,'C',80)]};
const order={id:'one',orderNo:'MO-100',items:[line],customer:{name:'甲厂'}};
const d={orders:[order],products:[product],factory:{multi:true},stations:[{id:'s',code:'CNC-01',active:true,type:'mill',quality:'stale',state:'idle',
  areaId:'A',capturedAt:'2026-12-05T12:12:22Z'}],channels:[{stationId:'s',source:'模拟采集'}],
  tasks:[{id:'test',state:'pendingInspection',batchId:'b1',stationId:'s',areaId:'A',name:'终检',operatorId:'own',stationCode:'QC-01',batchNo:'LOT-01'}]};
const anchor={orderId:'one',objectCode:'MO-100',drawing:'B'};

test('分明细、分图版查证交付，追问沿用图版且定位本批终检',()=>{
  const answer=delivery(d,p,'B 图还能交 20 件吗？',{orderId:'one'});
  assert.match(answer.title,/可交 16 件，还差 4 件/);
  assert.equal(answer.metrics[0].value,'48 件');
  assert.equal(answer.rows.length,2);
  assert.equal(answer.drawing,'B');
  assert.match(delivery(d,p,'还能交 20 件吗？',anchor).title,/还差 4 件/);
  assert.equal(kindOf('差在哪？'),'inspection');
  const pending=inspection(d,p,'差在哪？',anchor);
  assert.equal(pending.rows.length,1);
  assert.equal(pending.links[0].id,'test');
  assert.equal(inspection(d,p,'C 图待检批次？',anchor).rows.length,0);
  const same={orders:[{...order,items:[line,{...line,batches:[batch(4,'B',9)]}]}]};
  const result=delivery(same,p,'还能交 20 件吗？',anchor);
  assert.deepEqual(result.metrics,[]);
  assert.equal(result.rows.length,2);
  assert.match(result.rows[1].caption,/缺 11 件/);
  assert.doesNotMatch(result.title,/25 件/);
  assert.equal(kindOf('再发 2 件可以吗？'),'delivery');
  assert.equal(kindOf('可交多少件？'),'delivery');
});

test('订单草稿只带入唯一匹配的客户和产品，新数量和交期需另填',()=>{
  const next=draft(d,p,'按这单同款再开一单',anchor);
  const form=next.links[0];
  assert.equal(form.kind,'prefill');
  assert.equal(form.values.customer,'甲厂');
  const repeat=draft(d,p,'按这款阀体给同一客户再开一单',anchor).links[0];
  assert.equal(repeat.values.customer,'甲厂');
  assert.equal(repeat.values.items[0].productId,'part');
  assert.equal(kindOf('哪些订单有交付风险？'),'orders');
  assert.equal(form.values.due,'');
  assert.deepEqual(form.values.items,[{productId:'part',quantity:null}]);
  const multiple=draft({...d,orders:[{...order,items:[line,{...line,productId:'other'}]}]},p,'返单',anchor);
  assert.match(multiple.title,/多个产品/);
  assert.ok(!multiple.links.some(link=>link.kind==='prefill'));
  assert.equal(draft(d,{...p,stationIds:[]},'返单',anchor).links.length,0);
  assert.equal(draft(d,p,'预填订单，产品 VA-01，数量 10，交期 2027-09-09',{}).links[0].values.items[0].quantity,10);
});

test('可用动作按授权去重，个人偏好不能变成权限',()=>{
  const limited={...p,grants:['tasks.read','stations.read'],stationIds:['s']};
  const actions=actionsFor({p:limited,d});
  const list=suggested(actions,{view:'orders',pins:['draft','tasks','tasks','stations'],anchor});
  assert.deepEqual(list.map(a=>a.id),['tasks','stations','transfers']);
  const available=actionsFor({p,d}).map(a=>a.id);
  assert.equal(new Set(available).size,13);
  assert.ok(['today','risk','brief'].every(k=>available.includes(k)&&!list.some(a=>a.id===k)));
  assert.equal(tasks(d,p,'我的待办',{}).links[0].id,'test');
  assert.equal(inspection(d,limited,'待检',anchor).links.length,0);
  assert.equal(threadTitle(actionsFor({p,d}),{action:'delivery'},anchor),'MO-100 · 核对可交量');
});

test('旧图版、已删除工位或同号新记录不能替代快照对象',()=>{
  assert.equal(changedTarget(d,anchor),null);
  assert.match(changedTarget(d,{...anchor,drawing:'A'}).title,/图版/);
  assert.match(changedTarget(d,{...anchor,orderId:'deleted'}).title,/已变化/);
  assert.match(changedTarget(d,{stationId:'missing'}).title,/已变化/);
  assert.match(changedTarget(d,{productId:'part',drawing:'A'}).title,/图版/);
  assert.ok(sameObject(explicitTarget(d,'请查 MO-100 的进度'),anchor));
  assert.ok(!sameObject(explicitTarget(d,'CNC-01 能接下一批吗？'),anchor));
  assert.equal(explicitTarget(d,'MO-1000'),null);
});

test('设备断采只显示信号和来源，不能将过期的待机状态解释为当前可用',()=>{
  const reply=stations(d,p,'哪些工位采集异常？',{});
  assert.equal(reply.rows[0].value,'采集过期');
  assert.match(reply.rows[0].caption,/模拟采集.*20:12:22/);
  assert.equal(reply.links[0].kind,'monitor');
  assert.doesNotMatch(reply.title+reply.rows[0].value,/待机|已停机/);
  assert.match(stations(d,p,'CNC-011 能接单吗？',{}).title,/未找到/);
});

test('预留工位保留工序核对和工位链接，不计入设备采集异常',()=>{
  const empty={...d,stations:[{...d.stations[0],machineInstalled:false}]};
  const reply=stations(empty,p,'CNC-01 能接下一批吗？',{});
  assert.match(reply.title,/未安装设备/);
  assert.equal(reply.links[0].kind,'station');
  assert.doesNotMatch(JSON.stringify(reply),/全景|采集过期|模拟采集/);
  const impact=stations(empty,p,'CNC-01 影响哪些订单？',{});
  assert.equal(impact.subtitle,'未安装设备');
  assert.equal(impact.links.at(-1).kind,'station');
  assert.equal(stations(empty,p,'哪些工位采集异常？',{}).rows.length,0);
});

test('快照与历史只显示转义后的内容，无原业务链接或表单',()=>{
  const answer=snapshot({...draft(d,p,'返单',anchor),title:'<script>alert(1)</script>',secret:'bad'});
  assert.ok(!('links' in answer)&&!('secret' in answer));
  const row={question:'<img onerror="run()">',recordedAt:1234567890,answer:{...answer,links:[{kind:'order',id:'x',label:'查看'}]}};
  const html=conversation([row],null,p.workshop.timeZone,'');
  assert.match(html,/历史快照/);
  assert.match(html,/重新查询/);
  assert.doesNotMatch(html,/data-link|<script|<img/);
  assert.doesNotMatch(historyList({items:[{title:'<iframe>',updatedAt:1234567890,id:'x'}]},'Asia/Shanghai'),/<iframe>/);
  assert.ok(sensitive('api_key: private-value'));
  assert.ok(sensitive('sk-abcdefghijk'));
  assert.ok(!sensitive('哪些批次还差 10 件？'));
});

test('按完整工位和车间范围查现场，未指明车间时仍给出全部授权任务',()=>{
  const stage={...d,areas:[{id:'A',active:true,name:'车削'},{id:'B',active:true,name:'铣削'}],tasks:[
    ...d.tasks,{...d.tasks[0],id:'other',batchNo:'LOT-02',stationId:'s2',stationCode:'MC-02',areaId:'B'}]};
  assert.equal(kindOf('这台设备有哪些现场任务？'),'tasks');
  assert.equal(tasks(stage,p,'本车间的任务',{areaId:'A'}).rows.length,1);
  assert.equal(tasks(stage,p,'现场任务',{areaId:'A'}).rows.length,2);
  assert.equal(tasks(stage,p,'这台设备有哪些现场任务？',{stationId:'s2'}).links[0].id,'other');
  assert.match(stations(stage,p,'本车间 CNC-01 的采集状态',{areaId:'B'}).title,/不在指定车间/);
  const html=intro({view:'monitor',actions:actionsFor({p,d})},{pins:[]},{stationId:'s',objectCode:'CNC-01'},true,false,false);
  assert.match(html,/核对本机采集/);
  assert.doesNotMatch(html,/哪些工位采集异常/);
});

test('质检员只读授权任务也能定位首件，历史待机读数不代表设备可用',()=>{
  const qc={...p,grants:['tasks.read','quality.decide']};
  const first={...d.tasks[0],firstArticle:'pending',done:1,orderNo:'SO-101',drawing:'B'};
  const result=inspection({tasks:[first],factory:{}},qc,'SO-101 哪些批次待检？');
  assert.equal(result.rows[0].value,'首件待验');
  assert.deepEqual(result.links.map(l=>l.id),['test']);
  assert.equal(inspection({tasks:[first],factory:{}},qc,'LOT-01 待检批次？').rows.length,1);
  assert.match(inspection({tasks:[first],factory:{}},qc,'SO-999 待检批次？').title,/核对订单/);
  const reply=plannedAnswer(p,'设备采集',{operation:'listStations',mode:'intranet',facts:{items:d.stations,total:1,asOf:'2026-10-12T00:00:00Z'}});
  assert.equal(reply.rows[0].value,'已过期');
  assert.doesNotMatch(reply.rows[0].value,/待机/);
});
