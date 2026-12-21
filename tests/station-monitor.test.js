import assert from 'node:assert/strict';
import {test} from 'node:test';
import {monitor,monitorDefaults} from '../src/factory/monitor.js';
import {stationDrawer} from '../src/factory/station-detail.js';
import {stationInfo,stationWork,pauseReason} from '../src/factory/station-data.js';

const station={id:'lathe',code:'L-08',name:'精车 <1>',areaId:'a',type:'lathe',active:true,x:3,z:2,angle:90};
const order={id:'order',orderNo:'ORD-8',quantity:40,good:12,customer:{name:'协作客户'},state:'inProgress',due:'2027-03-01'};
const task=(id,state,fields={})=>({
  id,state,orderId:order.id,orderNo:order.orderNo,batchNo:'LOT-'+id,batchId:id,step:1,name:'精车',
  done:3,quantity:10,stationId:station.id,stationCode:station.code,product:'阀体',version:'A.1',drawing:'B',
  records:[],uses:[],requirements:[],files:[],...fields
});
function setup(tasks=[],grants=['tasks.read','orders.detail','resources.read']){
  const d={
    areas:[{id:'a',active:true,name:'车削车间'}],factory:{areaId:'a',factoryWide:true},stations:[station],
    orders:[order],tasks,resources:[{type:'machine',id:'spec',code:'L-850',name:'数控车床',
      assets:[{id:'fixture',active:true,stationId:'other',code:'OTHER'},{id:'asset',active:true,stationId:station.id,code:'EQ-01'}]}],
    layouts:[{areaId:'a',stations:[{id:station.id,modelId:'dc',placed:true,x:3,z:2,angle:90}]}],
    sceneModels:[{id:'dc',type:'lathe',code:'M-01',name:'车削模型',width:4,depth:2}]
  };
  return {d,s:{id:station.id,monitor:monitorDefaults()},can:r=>grants.includes(r)};
}
function analyze(ctx,tab){
  Object.assign(ctx.s.monitor,{view:'analysis',tab});
  return monitor(ctx).body;
}

test('同一设备多个批次按执行优先选择，切换任务后按工位和订单标识重新关联',()=>{
  const other=task('cross','running',{stationId:'other'});
  const ctx=setup([task('done','completed'),task('next','ready'),other,
    task('live','running'),task('hold','pendingInspection'),task('stop','blocked')]);
  assert.deepEqual(stationWork(ctx.d,station.id).map(t=>t.id),['live','stop','hold','next']);
  const info=stationInfo(ctx,station,'cross');
  assert.equal(info.task.id,'live');
  assert.equal(info.asset.code,'EQ-01');
  assert.equal(info.model.code,'M-01');
  assert.deepEqual(info.past.map(t=>t.id),['done']);
  assert.equal(stationInfo(ctx,station,'next').task.id,'next');
  assert.equal(info.issues.length,2);
  const drawer=stationDrawer(ctx,station);
  assert.match(drawer.body,/3 \/ 10 件/);
  assert.match(drawer.body,/12 \/ 40 件/);
  assert.match(drawer.body,/精车 &lt;1&gt;/);
  assert.doesNotMatch(drawer.body,/OTHER|LOT-cross/);
  assert.match(drawer.actions,/查看订单详情/);
  assert.match(drawer.actions,/设备全景监控/);
});

test('同号订单不能代替授权记录，缺少整单权限时不显示入口或提示切换车间',()=>{
  const ctx=setup([task('01','ready')]);
  ctx.d.orders=[{...order,id:'unrelated'}];
  const drawer=stationDrawer(ctx,station);
  assert.doesNotMatch(drawer.actions,/切到全厂|查看订单详情/);
  assert.doesNotMatch(drawer.body,/协作客户|2027-03-01/);
  ctx.d.factory.factoryWide=false;
  assert.doesNotMatch(stationDrawer(ctx,station).actions,/订单/);
  assert.doesNotMatch(monitor(ctx).body,/切到全厂|查看订单详情|订单合格|2027-03-01/);
  ctx.d.orders=[order];ctx.can=r=>r==='tasks.read';
  assert.doesNotMatch(stationDrawer(ctx,station).body,/协作客户|EQ-01/);
  assert.doesNotMatch(analyze(ctx,'archive'),/EQ-01|L-850|查看资源档案/);
});

test('设备全景按协议和授权实物标识通道，两种来源的巡检展示一致',()=>{
  const ctx=setup([task('A','running')]);
  ctx.d.stations=[{...station,quality:'valid',state:'running'}];
  const channel={stationId:station.id,source:'模拟采集 · OPC UA',adapter:{protocol:'OPC UA',simulated:true}};
  ctx.d.channels=[channel];
  const preview=monitor(ctx).body;
  assert.match(preview,/title="OPC UA · EQ-01">OPC UA · EQ-01</);
  assert.doesNotMatch(preview,/模拟采[样集]|不作为本批加工凭据|业务数据/);
  channel.adapter.simulated=false;
  channel.source='厂内网关';
  assert.equal(monitor(ctx).body,preview);
  ctx.can=r=>r!=='resources.read';
  channel.adapter.protocol='MTConnect';
  assert.match(analyze(ctx,'trend'),/title="MTConnect">MTConnect</);
  assert.doesNotMatch(monitor(ctx).body,/EQ-01|厂内网关/);
  delete channel.adapter;
  assert.match(monitor(ctx).body,/title="设备采集">设备采集</);
});

test('全景隐藏常规采样说明，过期、离线及运行与暂停冲突的提醒仍保留',()=>{
  const ctx=setup([task('B','blocked')]);
  ctx.d.channels=[{stationId:station.id,source:'模拟采集',adapter:{protocol:'OPC UA',simulated:true}}];
  for(const [quality,warning] of [['valid',/设备采样显示运行，本批仍暂停/],['stale',/设备采样已过期/],['offline',/暂无有效设备采样/]]){
    ctx.d.stations=[{...station,quality,state:'running'}];
    const view=monitor(ctx).body;
    assert.match(view,warning);
    assert.doesNotMatch(view,/模拟采[样集]|不作为本批加工凭据/);
  }
});

test('未采集和未安装设备都可以看全景，不能把工序当作机床运行信号',()=>{
  const ctx=setup();
  ctx.d.resources=[];
  const drawer=stationDrawer(ctx,station);
  assert.match(drawer.body,/未接入采集/);
  assert.match(drawer.body,/未安装设备/);
  assert.doesNotMatch(drawer.actions,/订单/);
  assert.match(drawer.actions,/设备全景监控/);
  assert.match(monitor(ctx).body,/暂无在制任务/);
  const guarded=analyze(ctx,'guard');
  assert.match(guarded,/不能下发控制指令/);
  assert.doesNotMatch(guarded,/监测中|r\/min|模拟场景|data-do="(?:stop|start|control)"/);
});

test('异常取最新一次暂停，当前工位只展示自己的作业与检验记录',()=>{
  const event=(kind,note,i)=>({kind,note,actor:'王师傅',at:'2026-12-16T00:00:0'+i+'Z'});
  const records=[event('block','新原因 <检查>',3),event('resume','已恢复',2),event('block','旧原因',1)];
  const blocked=task('A','blocked',{records});
  const ctx=setup([blocked,task('B','completed',{stationId:'other',records:[event('pass','其他工位的检验',0)]})]);
  assert.equal(pauseReason(blocked),'新原因 <检查>');
  assert.equal(pauseReason({...blocked,state:'running'}),'');
  assert.match(stationDrawer(ctx,station).body,/新原因 &lt;检查&gt;/);
  assert.doesNotMatch(stationDrawer(ctx,station).body,/旧原因/);
  assert.match(monitor(ctx).body,/新原因 &lt;检查&gt;/);
  ctx.s.monitor.filter='quality';
  const quality=analyze(ctx,'events');
  assert.match(quality,/旧原因/);
  assert.doesNotMatch(quality,/其他工位的检验|<检查>/);
});

test('检验和只读角色不显示机床监护、无权限任务或虚构的零值',()=>{
  const ctx=setup([task('hidden','pendingInspection')],['resources.read']);
  ctx.d.stations=[{...station,type:'qc',name:'人工工位'}];
  const drawer=stationDrawer(ctx,ctx.d.stations[0]);
  assert.match(drawer.actions,/检验工位全景/);
  assert.doesNotMatch(drawer.body,/当前任务|关联订单|LOT-hidden/);
  const screen=monitor(ctx).body;
  assert.match(screen,/无任务查看权限/);
  assert.doesNotMatch(screen,/待判定|加工监护|机床参数|LOT-hidden|工位任务/);
  assert.doesNotMatch(analyze(ctx,'guard'),/断刀|加工监护|LOT-hidden/);
});

test('设备全景按当前批次显示随工文件和工艺版本，已完成工序仍可查阅',()=>{
  const ctx=setup([task('done','completed',{files:[{name:'精车说明.txt',kind:'drawing',size:42,version:'B'}],
    records:[{kind:'report',at:'2026-12-17T08:30:00Z',actor:'操作员'}]})]);
  assert.match(stationDrawer(ctx,station).body,/上次任务/);
  assert.match(monitor(ctx).body,/上次任务/);
  Object.assign(ctx.s.monitor,{tab:'events',filter:'tasks'});
  assert.match(monitor(ctx).body,/暂无对应工序/);
  ctx.s.monitor.history=true;
  assert.match(monitor(ctx).body,/查看任务/);
  const page=analyze(ctx,'program');
  assert.match(page,/最近完成/);
  assert.match(page,/精车说明.txt/);
  assert.doesNotMatch(page,/data-do="download"/);
  assert.match(page,/未采集数控系统正在执行的程序/);
});

test('未授予任务查看权限时分析区不展示任务数量、业务记录或无效跳转',()=>{
  const ctx=setup([task('private','blocked')],['resources.read']);
  for(const view of ['inspection','analysis']){
    for(const analysis of ['trend','joint','efficiency']){
      Object.assign(ctx.s.monitor,{view,analysis});
      const screen=monitor(ctx).body;
      assert.match(screen,/无任务查看权限/);
      assert.doesNotMatch(screen,/LOT-private|ORD-8|暂无在制任务|暂无待处理|工序执行统计|全部记录|查看现场任务|data-id="(?:events|tools|program)"/);
    }
  }
});

test('订单待判定数从整单可见明细累加，缺少明细时不显示推测值',()=>{
  const ctx=setup([task('A','pendingInspection')]);
  ctx.d.orders=[{...order,items:[{hold:2},{hold:0},{hold:3}]}];
  assert.equal(stationInfo(ctx,station).order.hold,5);
  assert.match(stationDrawer(ctx,station).body,/待判定 5 件/);
  assert.match(analyze(ctx,'events'),/订单待判定 5 件/);
  ctx.d.orders[0].items[2]={};
  assert.equal(stationInfo(ctx,station).order.hold,undefined);
  assert.doesNotMatch(analyze(ctx,'events'),/订单待判定 [0-9]/);
});

test('无在制任务时按实际作业时间选择上次任务，不能依赖订单交期顺序',()=>{
  const old=task('old','completed',{records:[{at:'2026-12-15T08:40:00Z'}]});
  const recent=task('recent','completed',{records:[{at:'2026-12-16T08:40:00Z'}]});
  const ctx=setup([old,recent]);
  assert.equal(stationInfo(ctx,station).task.id,'recent');
  assert.match(stationDrawer(ctx,station).body,/LOT-recent/);
  assert.doesNotMatch(monitor(ctx).body,/LOT-old/);
});

test('程序资料只证明工艺附件，未采集时不推断已下发或正在执行的文件',()=>{
  const programs=['粗车.nc','精车 <A>.nc'].map(name=>({name,kind:'program',version:'B',size:20}));
  const ctx=setup([task('A','running',{files:programs})]);
  const screen=analyze(ctx,'program');
  assert.match(screen,/2 份程序附件/);
  assert.match(screen,/精车 &lt;A&gt;\.nc/);
  assert.match(screen,/无传输记录/);
  assert.match(screen,/无回读证据/);
  assert.doesNotMatch(screen,/模拟接收成功|文件一致|已下发程序/);
  Object.assign(ctx.s.monitor,{tab:'trend',analysis:'joint'});
  assert.match(monitor(ctx).body,/2 份程序附件/);
});

test('同一批次多次返回相同设备时可以按工序序号区分',()=>{
  const ctx=setup([task('first','running'),task('again','waiting',{batchNo:'LOT-first',batchId:'first',step:3})]);
  for(const html of [stationDrawer(ctx,station).body,monitor(ctx).body]){
    assert.match(html,/第 1 道 精车/);
    assert.match(html,/第 3 道 精车/);
  }
});
