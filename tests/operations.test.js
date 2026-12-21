import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPage,pageOf,prepareIndex} from '../src/factory/operation-pages.js';

function state(){
  const tasks=Array.from({length:78},(_,i)=>({id:'T'+i,orderId:'O'+i,batchId:'B'+i}));
  const orders=tasks.map(t=>({id:t.orderId,items:[{batches:[{id:t.batchId,taskKeys:[t.id]}]}]}));
  return {d:prepareIndex({tasks,orders,revision:42,productionIndex:{pageSize:36}}),s:{view:'tasks',q:''}};
}

test('任务页按筛选重新分页，点击的批次优先读取，跨版本不共用详情',async()=>{
  const ctx=state(),{d,s}=ctx;
  assert.equal(d.orders[63].items[0].batches[0].tasks[0],d.tasks[63]);
  assert.equal(pageOf(ctx,d.tasks,t=>t.id).items.length,36);
  s.paging.page=3;
  const page=pageOf(ctx,d.tasks,t=>t.id);
  assert.equal(page.items[0].id,'T72');
  assert.match(page.bar,/73–78/);
  assert.equal(loadPage(ctx,null,assert.fail,assert.fail,assert.fail),false,'仅浏览列表不下载工艺和流水');
  s.id='T63';
  let updates=0;
  let params;
  const fetch=async query=>{
    params=query;
    return {revision:42,tasks:[{id:'T63',files:[{name:'A.nc'}]}]};
  };
  assert.ok(loadPage(ctx,null,fetch,()=>updates++,assert.fail));
  assert.ok(loadPage(ctx,null,assert.fail,assert.fail,assert.fail));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(updates,1);
  assert.equal(d.tasks[63].files[0].name,'A.nc');
  assert.deepEqual(params,{revision:42,orderIds:['O63']});
  assert.equal(loadPage(ctx,null,assert.fail,assert.fail,assert.fail),false);
  assert.equal(state().d.tasks[63].files,undefined);
  s.q='精铣';
  assert.equal(pageOf(ctx,d.tasks.slice(0,39),t=>t.id).items[0].id,'T0');
});

test('过期的生产明细不能覆盖新数据',async()=>{
  const ctx=state();ctx.s.id='T4';
  const rejected=new Promise(resolve=>{
    loadPage(ctx,null,async()=>({revision:41,tasks:[{id:'T4',note:'过期'}]}),assert.fail,resolve);
  });
  assert.match((await rejected).message,/刷新/);
  assert.equal(ctx.d.tasks[4].note,undefined);
});
