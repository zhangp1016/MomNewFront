import assert from 'node:assert/strict';
import test from 'node:test';
import {matches} from '../src/factory/find.js';
import {areaPicker,settings} from '../src/factory/areas.js';
import {accountMenu} from '../src/factory/navigation.js';
import {factoryTotals} from '../src/factory/overview.js';
import {ledger,productionForm,quality,tasks,orderFocus} from '../src/factory/orders.js';
import {table} from '../src/factory/ui.js';

const batch=(id,batchNo,hold)=>({
  id,batchNo,quantity:hold,hold,good:0,released:0,frozen:0,shipped:0,available:0,
  tasks:[{id:'task-'+id,stationId:'s1',stationCode:'MC-01',name:'复检',state:'pendingInspection'}],
  records:[{kind:'report',actor:'操作员',quantity:hold,at:'2026-12-14T12:30:15Z'}]
});
const d={
  stations:[{id:'s1',code:'MC-01',name:'铣削',active:true}],
  resources:[{id:'r1',name:'夹具',code:'FIX-A',assets:[{code:'F77',location:'工装库'}]}],
  orders:[{
    id:'order',orderNo:'PO-100',customer:{name:'机加厂'},productName:'阀块',due:'2027-01-01',
    items:[
      {id:'line1',productId:'product',productName:'阀块',quantity:4,batches:[batch('first','OP-10',1),batch('second','OP-20',3)]},
      {id:'line2',productId:'product',productName:'阀块',quantity:8,batches:[batch('third','OP-30',8)]}
    ]
  }]
};

test('首页单车间隐藏选择器，管理页按权限集中到账号菜单并标记当前位置',()=>{
  const data={factory:{name:'工厂',multi:true,areaId:'a',factoryWide:true,roles:['admin']},
    areas:[{id:'a',name:'车削',code:'A',type:'machining',active:true}],asOf:'2026-12-17T12:00:00Z'};
  const ctx={d:data,p:{name:'管理员'},s:{view:'stations'},can:k=>['stations.read','layout.edit','people.manage','workshop.edit'].includes(k)};
  assert.equal(areaPicker(data),'');
  const menu=accountMenu(ctx);
  assert.equal(menu.match(/工厂与车间/g).length,1);
  assert.match(menu,/data-do="view" data-id="staff"/);
  assert.match(menu,/data-id="stations" aria-current="page"/);
  const limited=accountMenu({...ctx,d:{...data,factory:{...data.factory,roles:['operator'],factoryWide:false}},can:k=>k==='stations.read'});
  assert.match(limited,/车间布局/);
  assert.doesNotMatch(limited,/工厂管理|工厂与车间|人员与权限|工位管理|操作记录/);
});

test('车间名单包含全厂与旧版工位授权，只显示当前车间生效的岗位',()=>{
  const data={factory:{name:'工厂'},areas:[{id:'a',name:'车削',code:'A',type:'machining',active:true}],
    stations:[{id:'s1',code:'S1',areaId:'a',active:true},{id:'s2',code:'S2',areaId:'b',active:true}],
    roles:[{id:'operator',label:'操作工'},{id:'lead',label:'主管'}],
    people:[
      {name:'管理员',active:true,stationIds:null,roles:['admin'],assignments:[]},
      {name:'李工',active:true,stationIds:['s1'],roles:['operator'],assignments:[]},
      {name:'陈师傅',active:true,assignments:[{areaId:'a',stationIds:null,roles:['operator']},{areaId:'b',stationIds:['s2'],roles:['lead']}]},
      {name:'王工',active:true,stationIds:['s2'],roles:['operator'],assignments:[]},
      {name:'已停用员工',active:false,stationIds:null,roles:['lead'],assignments:[]}
    ]};
  const page=settings({d:data,s:{id:'a',q:''}});
  assert.match(page.body,/data-label="可访问人员">3</);
  assert.match(page.drawer.body,/3 人/);
  assert.match(page.drawer.body,/全厂授权/);
  assert.match(page.drawer.body,/李工/);
  assert.match(page.drawer.body,/陈师傅/);
  assert.doesNotMatch(page.drawer.body,/王工|已停用员工|主管|data-do="view"/);
});

test('待检任务直达对应批次，当前交接单只提供一次操作并保留历史单入口',()=>{
  const task={...d.orders[0].items[0].batches[1].tasks[0],batchId:'second',orderId:'order',orderNo:'PO-100',
    done:3,quantity:3,requirements:[],files:[],records:[],uses:[]};
  const ctx={d:{...d,tasks:[task]},s:{filter:'',q:'',id:task.id},can:()=>true,p:{id:'p'}};
  const inspection=tasks(ctx).drawer;
  assert.match(inspection.actions,/data-do="open-quality" data-id="second"/);
  assert.doesNotMatch(inspection.actions,/data-do="open-order"/);
  assert.match(inspection.body,/data-do="open-order" data-id="order"/);
  task.state='waiting';
  ctx.d.tasks.push({...task,id:'earlier',state:'completed'});
  ctx.d.transfers=[{id:'old',batchId:'second',targetTaskId:'earlier',state:'received',sourceArea:'粗车',targetArea:'精车'},
    {id:'move',batchId:'second',targetTaskId:task.id,state:'transit',sourceArea:'精车',targetArea:'终检'}];
  const {body,actions}=tasks(ctx).drawer;
  assert.match(body,/精车 → 终检/);
  assert.match(body,/data-do="open-transfer" data-id="old"/);
  assert.doesNotMatch(body,/data-do="open-transfer" data-id="move"/);
  assert.match(actions,/data-do="open-transfer" data-id="move"/);
});

test('质量待办精确区分同一订单内的明细和批次',()=>{
  const ctx={d,can:k=>k==='quality.decide',s:{filter:'',id:'second',q:''}};
  const view=quality(ctx);
  assert.match(view.body,/data-id="second" data-selected="true"/);
  assert.equal((view.body.match(/data-selected="true"/g)||[]).length,1);
  assert.equal(view.drawer.ref,'OP-20');
  assert.match(view.drawer.body,/data-do="batch.decide" data-id="second"/);
  assert.doesNotMatch(view.drawer.body,/OP-10|OP-30/);
  const form=productionForm(ctx,'batch.decide','second','pass');
  assert.match(form.html,/max="3"/);
  assert.equal(form.id,'second');
  assert.doesNotMatch(quality({...ctx,can:()=>false}).drawer.body,/data-do="batch.decide"/);
});

test('搜索仅在本次回读结果中查找，并支持批号和实物编号',()=>{
  assert.equal(matches(d,'op-20')[0].id,'order');
  assert.equal(matches(d,'F77 夹具')[0].id,'r1');
  assert.equal(matches(d,'mc-01')[0].view,'workshop');
  assert.deepEqual(matches({stations:[]},'mc-01'),[]);
  assert.deepEqual(matches({},'admin'),[]);
});

test('全厂指标按订单和在制批次去重，待交接与差异归到当前处理方',()=>{
  const data={
    stations:[{id:'S',active:true,areaId:'A'},{id:'Q',active:false,areaId:'B'}],
    areas:[{id:'A',active:true,name:'车削',code:'AA'},{id:'B',active:true,name:'检验',code:'BB'}],
    orders:[{id:'1'},{id:'1'},{id:'2',deliveredOn:'2026-12-15'},{id:'3',stage:'delivered'}],
    tasks:[
      {id:'1',areaId:'A',batchId:'x',state:'completed',done:10},
      {id:'2',areaId:'B',batchId:'x',state:'waiting'},
      {id:'3',areaId:'A',batchId:'y',state:'completed',done:9},
      {id:'4',areaId:'B',batchId:'y',state:'waiting'},
      {id:'5',areaId:'A',batchId:'z',state:'running',done:3},
      {id:'6',areaId:'B',batchId:'z',state:'waiting'},
      {id:'7',areaId:'A',batchId:'u',state:'ready',step:1},
      {id:'8',areaId:'B',batchId:'v',state:'ready',step:2}
    ],
    transfers:[
      {batchId:'x',state:'transit',sourceTaskId:'1',targetTaskId:'2'},
      {batchId:'y',state:'discrepancy',sourceTaskId:'3',targetTaskId:'4'},
      {batchId:'old',state:'received'}
    ]
  };
  const m=factoryTotals(data);
  assert.equal(m.openOrders,1);
  assert.deepEqual(m.wipIds,new Set(['x','y','z','v']));
  assert.equal(m.running,1);
  assert.equal(m.pending.length,2);
  assert.equal(m.disputes.length,1);
  assert.deepEqual(m.areas.map(a=>[a.stations.length,a.outgoing,a.incoming]),[[1,1,0],[0,0,1]]);
  assert.equal(matches({areas:data.areas},'车削').length,0);
  assert.equal(matches({areas:data.areas},'车削',right=>right==='workshop.edit')[0].view,'settings');
});

test('返工显示材料已扣减、器具已归还，受限工位不提供越权整单入口',()=>{
  const at='2026-12-17T00:00:00Z';
  const task={id:'op',state:'running',operatorId:'p',orderId:'outside',name:'终检',stationId:'qc',stationCode:'QC-01',
    done:4,quantity:5,requirements:[],files:[],records:[{kind:'rework',quantity:1,at,actor:'张工'}],
    uses:['material','gauge'].map(resourceId=>({resourceId,assetCode:resourceId,source:'采购',quantity:1,unit:'件',startedAt:at,endedAt:at}))};
  const ctx={d:{orders:[],stations:[{id:'qc',type:'qc',active:true}],tasks:[task],resources:[{id:'material',type:'material'},{id:'gauge',type:'gauge'}]},
    s:{filter:'',id:'op',q:''},p:{id:'p'},can:()=>true};
  const view=tasks(ctx);
  assert.match(view.drawer.body,/返工沿用/);
  assert.match(view.drawer.body,/已扣库存/);
  assert.match(view.drawer.body,/已归还/);
  task.state='pendingInspection';
  const limited=tasks(ctx);
  assert.match(limited.drawer.body,/整单权限/);
  assert.doesNotMatch(limited.drawer.body+limited.drawer.actions,/data-do="open-order"/);
});

test('订单定位跟随交接责任方和当前工序，排除其他订单与停用工位',()=>{
  const tasks=[{id:'src',stationId:'S',state:'completed'},{id:'dst',stationId:'T',state:'waiting'}];
  const order={items:[{batches:[{tasks}]}]};
  const move={sourceTaskId:'src',targetTaskId:'dst',state:'pending'};
  const data={stations:[{id:'S',active:true},{id:'T',active:true}],transfers:[{state:'discrepancy',sourceTaskId:'unrelated'},move]};
  assert.equal(orderFocus(data,order).id,'S');
  move.state='transit';
  assert.equal(orderFocus(data,order).id,'T');
  move.state='discrepancy';
  assert.equal(orderFocus(data,order).id,'S');
  move.state='received';tasks[1].state='running';
  assert.equal(orderFocus(data,order).id,'T');
  data.stations[1].active=false;
  assert.equal(orderFocus(data,order).id,'S');
});

test('批次记录的数值保留小数位，名称和字段标签按纯文本处理',()=>{
  const html=ledger([{kind:'pass',actor:'<img>',quantity:2,at:'2026-12-17T00:00:00Z',
    measurements:[{feature:'<孔距>',value:'24.010',unit:'mm',lower:'24.00',upper:'24.02',gaugeCode:'Q-1',validUntil:'2027-02-18'}]}]);
  assert.match(html,/24.010 mm/);
  assert.match(html,/范围内/);
  assert.match(html,/Q-1/);
  assert.doesNotMatch(html,/<img>|<孔距>/);
  assert.doesNotMatch(table(['<编号>'],[['A','1']],'A'),/<编号>/);
});
