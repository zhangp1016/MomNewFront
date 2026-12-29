import test from 'node:test';
import assert from 'node:assert/strict';
import {clamp,drawerSteps,filterKey,fitRows,pageOf,pageRange,pager} from '../src/factory/list-pages.js';

test('按屏只扣除固定表头和网格间距，保持原有行高，超高记录仍可单独查看',()=>{
  assert.equal(fitRows(514,45,[81,81,81,141]),5);
  assert.equal(fitRows(364,45,[76,76,76,76]),4);
  assert.equal(fitRows(400,0,[124,124,124],3,12),9);
  assert.equal(fitRows(50,45,[138]),1);
  assert.equal(fitRows(360,0,[]),null);
  assert.equal(fitRows(12000,0,[16]),100);
});
test('三维外观只取完整行，末页只有一张卡时仍按正常列数计算容量',()=>{
  const fit=height=>fitRows(height,0,[274],6,16);
  assert.equal(fit(854),18);
  assert.equal(fit(853),12);
  assert.equal(fit(120),6);
  assert.equal(fit(9000),96);
});
test('产品卡片只纳入完整行，兼顾末页、超高卡片和服务端上限',()=>{
  const size=fitRows(905,0,Array(10).fill(367),7,12);
  assert.equal(size,14);
  assert.deepEqual(pageRange(18,2,size),{total:18,page:2,size:14,pages:2,start:14,end:18});
  assert.equal(fitRows(24000,0,[150],7,12),98);
  assert.equal(fitRows(120,0,[300],1,12,{grid:true}),1);
  assert.equal(fitRows(600,0,[],3,12),null);
});
test('可变高度的卡片按行内最高项计算，剩余空间不足时不显示下一行',()=>{
  const fit=height=>fitRows(height,0,[160,180,300,170,150,150],2,12);
  assert.deepEqual([180,193,491,492,505,654].map(fit),[2,2,2,4,4,6]);
});
test('保留待审批和草稿队列的滚动预览策略',()=>{
  const rows=[160,180,300,170,150,150];
  const fit=height=>fitRows(height,0,rows,2,12,{includePartial:true});
  assert.equal(fit(180),2);
  assert.equal(fit(192),2);
  assert.equal(fit(193),4);
  assert.equal(fit(492),4);
  assert.equal(fit(504),4);
  assert.equal(fit(505),6);
});
test('筛选后剪裁过期页码，空数据也有固定禁用的导航',()=>{
  assert.deepEqual(pageRange(21,7,10),{total:21,page:3,size:10,pages:3,start:20,end:21});
  const empty=pageRange(0,9,8);
  assert.equal(empty.page,1);
  const html=pager(empty,{name:'tasks'});
  assert.match(html,/共 0 道工序/);
  assert.equal(html.match(/<button[^>]*disabled/g).length,2);
  assert.equal(clamp('xyz',2),1);
  assert.equal(clamp(-1,9),1);
  assert.equal(clamp(107.5,100),100);
});
test('按记录编号定位跨页详情，在授权筛选结果内形成连续的阅读顺序',()=>{
  const rows=Array.from({length:21},(_,i)=>({id:'t-'+i}));
  let active;
  const ctx={d:{},s:{view:'tasks',id:'t-20'},lists:{register:()=>({page:1,size:10}),use:info=>{active=info;}}};
  const page=pageOf(ctx,rows);
  assert.deepEqual(page.items,[rows.at(-1)]);
  assert.match(drawerSteps(active),/21 \/ 21/);
  assert.match(drawerSteps(active),/data-id="1"\s+disabled/);
  pageOf(ctx,rows.slice(0,9));
  assert.equal(drawerSteps(active),'');
  ctx.s.id='t-0';
  pageOf(ctx,rows);
  assert.match(drawerSteps(active),/data-id="-1"\s+disabled/);
});
test('看板按列惰性展开，统计全部记录，深链接能定位到第二批以后的卡片',()=>{
  const rows=Array.from({length:72},(_,i)=>({id:'o-'+i}));
  const ctx={d:{},s:{view:'orders',orders:{}}};
  const render=()=>{
    const page=pageOf(ctx,rows,r=>r.id,{layout:'lanes'});
    assert.equal(page.items.length,72);
    assert.equal(page.bar,'');
    return page.lane('production',rows,r=>'<p>'+r.id+'</p>');
  };
  assert.match(render(),/还有 48 条/);
  ctx.s.id='o-51';
  assert.match(render(),/<p>o-51<\/p>/);
});
test('调整时间窗口或展开筛选不重置页码，检索与排序变化会重置',()=>{
  const s={view:'orders',orders:{orderSort:'due',metric:'all',offset:0}};
  const key=filterKey(s);
  Object.assign(s.orders,{offset:7,filtersOpen:true});
  assert.equal(filterKey(s),key);
  s.orders.query='液压';
  assert.notEqual(filterKey(s),key);
  s.orders.query=undefined;s.orders.orderSort='id';
  assert.notEqual(filterKey(s),key);
});
test('各模块只记本页检索，其他页面的状态不影响当前页码',()=>{
  const s={view:'tasks',filter:'work',q:'',taskStation:'CNC-01',areaFilter:'A'};
  const key=filterKey(s);
  Object.assign(s,{availability:'inUse',modelState:'preferred'});
  assert.equal(filterKey(s),key);
  s.taskStation='';
  assert.notEqual(filterKey(s),key);
  const ledger=filterKey(s,'resources');
  s.modelPurpose='engineering';
  assert.equal(filterKey(s,'resources'),ledger);
  s.availability='empty';
  assert.notEqual(filterKey(s,'resources'),ledger);
});
