import test from 'node:test';
import assert from 'node:assert/strict';
import {orderRoutes,routeSegments} from '../src/workshop-route.js';
import {floorPlan} from '../src/pages/floor-plan.js';
import {routeStrip} from '../src/pages/route.js';
import {machines,snapshot} from '../src/data.js';
import {defaultLayout} from '../src/layout.js';

test('预置订单按粗加工、精车、终检顺序连接，保留各工序累计处理量',()=>{
  const order=snapshot({phase:'ready'}).find(o=>o.id==='MO-0248');
  const [route]=orderRoutes(order,machines);
  assert.deepEqual(route.ids,['CNC-01','CNC-03','QC-01']);
  assert.deepEqual(route.steps.map(op=>op.tone),['done','active','next']);
  assert.deepEqual(route.steps.map(op=>op.done),[100,80,60]);
  const lines=routeSegments(route,defaultLayout());
  assert.equal(lines.length,2);
  assert.equal(lines[0].tone,'active');
  assert.equal(lines[1].tone,'next');
  const qc=machines.find(m=>m.id==='QC-01');
  assert.deepEqual(lines[1].points.at(-1),[qc.x,qc.z]);
  assert.match(routeStrip([route],route,'machine'),/返回路线/);
});
test('只使用已下达快照，产品和批次之间不能拼接，暂缺工位时保持断点',()=>{
  const batch=(id,released=true)=>({id,quantity:2,good:0,released,operations:[
    {machine:'CNC-01',name:'<粗加工>',state:'已完成'},
    {name:'精车',state:'待安排'},
    {machine:'QC-01',name:'终检',state:'待流转'}]});
  const item=id=>({id,name:'工件'+id,batches:[batch('B-1'),batch('B-2'),batch('B-3',false)]});
  const order=snapshot({phase:'ready'},[{id:'A',items:[item('01'),item('02')]}]).at(-1);
  const routes=orderRoutes(order,machines);
  assert.equal(routes.length,4);
  assert.equal(new Set(routes.map(r=>r.key)).size,4);
  for(const route of routes){
    assert.deepEqual(routeSegments(route,defaultLayout()),[]);
    assert.equal(route.steps.length,3);
    const html=routeStrip(routes,route,'order');
    assert.match(html,/route-batch/);
    assert.ok(html.includes('&lt;粗加工&gt;')&&!html.includes('<粗加工>'));
    assert.match(html,/disabled/);
  }
  assert.deepEqual(orderRoutes({lifecycle:'草稿',operations:batch('B').operations},machines),[]);
  assert.deepEqual(orderRoutes(order,[]),[]);
});
test('布局变化更新路线，异常使用独立样式，同机相邻工序不生成零长度连线',()=>{
  const [route]=orderRoutes({operations:[{machine:'CNC-01'},{machine:'CNC-01',state:'异常'},{machine:'CNC-02'}]},machines);
  const layout=defaultLayout();
  const to=layout.find(i=>i.id==='CNC-02');to.x=2;to.z=3;
  const lines=routeSegments(route,layout);
  assert.equal(lines.length,1);
  assert.deepEqual(lines[0].points.at(-1),[2,3]);
  assert.equal(lines[0].tone,'alert');
});

test('二维回退保留可定位工序间的连线，编辑模式和缺失工位不画连线',()=>{
  const order=snapshot({phase:'ready'}).find(o=>o.id==='MO-0248');
  const [route]=orderRoutes(order,machines);
  const items=defaultLayout().filter(item=>route.ids.includes(item.id));
  const params={route,linked:route.ids,interrupted:true,card:item=>item.id};
  const plan=floorPlan(items,params);
  assert.equal(plan.match(/<polyline/g).length,2);
  assert.match(plan,/恢复后自动切回/);
  assert.doesNotMatch(plan,/scene-retry/);
  assert.doesNotMatch(floorPlan(items,{...params,editing:true}),/plan-route/);
  assert.doesNotMatch(floorPlan(items.filter(i=>i.id!=='CNC-03'),params),/plan-route/);
});

test('同侧同一排的两个工位直接相连，路线不折返',()=>{
  const [route]=orderRoutes({operations:[{machine:'CNC-01'},{machine:'CNC-02'}]},machines);
  assert.deepEqual(routeSegments(route,[{id:'CNC-01',x:-6,z:4},{id:'CNC-02',x:-9,z:4}])[0].points,[[-6,4],[-9,4]]);
});
