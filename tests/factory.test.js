import assert from 'node:assert/strict';
import test from 'node:test';
import {matches} from '../src/factory/find.js';
import {ledger,productionForm,quality,tasks} from '../src/factory/orders.js';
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

test('返工显示材料已扣减、器具已归还，受限工位不提供越权整单入口',()=>{
  const at='2026-12-17T00:00:00Z';
  const task={id:'op',state:'running',operatorId:'p',orderId:'outside',name:'终检',stationCode:'QC-01',
    done:4,quantity:5,requirements:[],files:[],records:[{kind:'rework',quantity:1,at,actor:'张工'}],
    uses:['material','gauge'].map(resourceId=>({resourceId,assetCode:resourceId,source:'采购',quantity:1,unit:'件',startedAt:at,endedAt:at}))};
  const ctx={d:{orders:[],tasks:[task],resources:[{id:'material',type:'material'},{id:'gauge',type:'gauge'}]},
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

test('批次记录的数值保留小数位，名称和字段标签按纯文本处理',()=>{
  const html=ledger([{kind:'pass',actor:'<img>',quantity:2,at:'2026-12-17T00:00:00Z',
    measurements:[{feature:'<孔距>',value:'24.010',unit:'mm',lower:'24.00',upper:'24.02',gaugeCode:'Q-1',validUntil:'2027-02-18'}]}]);
  assert.match(html,/24.010 mm/);
  assert.match(html,/范围内/);
  assert.match(html,/Q-1/);
  assert.doesNotMatch(html,/<img>|<孔距>/);
  assert.doesNotMatch(table(['<编号>'],[['A','1']],'A'),/<编号>/);
});
