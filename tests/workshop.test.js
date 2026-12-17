import test from 'node:test';
import assert from 'node:assert/strict';
import {autoDensity,placeLabels} from '../src/label-placement.js';
import {addElement,defaultLayout,normalizeLayout,place,referencedDevice,registerDevices} from '../src/layout.js';

const overlaps=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
test('常用视窗的标签不越界，不与工具栏、抽屉或其他标签重叠',()=>{
  for(const width of [360,390,768,1024,1190,1280,1366,1440,1600,1920]){
    const height=width<768?844:900;
    const obstacles=[
      {left:0,top:0,right:width,bottom:78},
      {left:18,top:88,right:width<760?180:260,bottom:width<760?140:500},
      {left:width-300,top:height-86,right:width,bottom:height}
    ];
    for(const drawer of [false,true]){
      if(drawer&&width>=800)obstacles.push({left:width-410,top:88,right:width,bottom:height-98});
      for(const density of ['pin','compact','standard','detailed']){
        const anchors=Array.from({length:18},(_,i)=>({id:'C-'+i,x:width*(i%2?.72:.28),y:height*(.28+i*.035),priority:i===6?4:i%3}));
        const labels=placeLabels(anchors,{width,height,obstacles,density});
        assert.ok(labels.has('C-6'));
        const taken=[...obstacles];
        for(const rect of labels.values()){
          assert.ok(rect.left>=0&&rect.right<=width&&rect.top>=0&&rect.bottom<=height);
          assert.ok(taken.every(other=>!overlaps(rect,other)));
          taken.push(rect);
        }
      }
    }
  }
  assert.equal(autoDensity(390,23),'compact');
  assert.equal(autoDensity(1280,37),'standard');
  assert.equal(autoDensity(1920,37),'detailed');
});

test('屏外工位不生成悬空标签，同一位置优先标出被选工位',()=>{
  const result=placeLabels([{x:-5,y:50,id:'off',priority:1},{x:60,y:60,id:'normal',priority:0},
    {x:60,y:60,id:'selected',priority:4}],{width:120,height:65});
  assert.deepEqual([...result.keys()],['selected']);
});

test('布局编辑校验边界、吸附、重复编号以及未下达工艺对设备的引用',()=>{
  const start=defaultLayout();
  const item=addElement(start,'mill',[1.2,2.4]);
  assert.ok(!start.some(i=>i.id===item.id));
  assert.equal(place(item,1.2,2.4,0,true).x,1);
  assert.equal(place(item,-20,20,0,true).z,9.5);
  assert.throws(()=>place(item,NaN,2));
  assert.equal(normalizeLayout([...start,item,item]).length,start.length+1);
  const reserved=[{operations:[],items:[{operations:[{machine:item.id}],batches:[]}]}];
  assert.equal(referencedDevice(item.id,reserved,[]),true);
  assert.equal(referencedDevice('free',reserved,[]),false);
});

test('平面图可按设备筛选，编辑标记包含完整无障碍名称，空结果有说明',async()=>{
  const {floorPlan}=await import('../src/pages/floor-plan.js');
  const machine={...defaultLayout()[0],name:'样例 <A>'};
  const options={editing:true,selected:machine.id,linked:[],failed:true,card:()=>'<strong>设备任务</strong>'};
  const editing=floorPlan([machine],options);
  assert.match(editing,/aria-pressed="true"/);
  assert.match(editing,/aria-label="CNC-01 · 样例 &lt;A&gt;"/);
  assert.doesNotMatch(editing,/重试三维视图/);
  assert.match(editing,/plan-short-id">C01/);
  const view=floorPlan([machine],{...options,editing:false,linked:[machine.id]});
  assert.match(view,/重试三维视图/);
  assert.match(view,/设备任务/);
  assert.match(floorPlan([],{...options,editing:false}),/当前筛选下没有工位/);
});

test('兼容旧布局负责人并只读展示，新分配统一走人员管理，清除或删除后不再派工',async()=>{
  const {dutyOwner,taskOwner}=await import('../src/shop-duty.js');
  const {shopTasks,filterTasks}=await import('../src/shop-tasks.js');
  const {machines,demoOrder}=await import('../src/data.js');
  const {renderProperties}=await import('../src/layout-panels.js');
  const {dutyNotice}=await import('../src/order-items-view.js');
  const start=defaultLayout(),station=addElement(start,'mill');
  const op={name:'验收',state:'待领',done:0,machine:station.id};
  const task={id:'T1',name:'联动检查',operations:[op],quantity:2,lifecycle:'已发布'};
  const assigned=normalizeLayout([...start,{...station,demoOwner:'陈师傅'}]);
  try{
    assert.match(dutyNotice(task),/暂无负责人.*人员管理/);
    const panel=renderProperties(assigned.at(-1),true);
    assert.match(panel,/工位负责人 · 陈师傅.*人员管理/);
    assert.doesNotMatch(panel,/name="demoOwner"/);
    registerDevices(assigned);
    assert.equal(dutyOwner('CNC-01'),'李师傅');
    assert.equal(dutyOwner(station.id),'陈师傅');
    assert.equal(dutyNotice(task),'');
    const tasks=shopTasks([task],new Set(['T1']),demoOrder,{phase:'ready'});
    assert.equal(filterTasks(tasks,machines,'陈师傅',station.id,'').visible[0].group,'ready');
    assert.equal(filterTasks(tasks,machines,'李师傅',station.id,'').visible.length,0);
    assert.equal(taskOwner({...op,operator:'王师傅'}),'王师傅');
    registerDevices([...start,station]);
    assert.equal(dutyOwner(station.id),undefined);
    registerDevices(assigned);
  }finally{registerDevices(start);}
  assert.equal(dutyOwner(station.id),undefined);
  assert.equal(normalizeLayout([{...station,id:[station.id]}]).length,0);
});
