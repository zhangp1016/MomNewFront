import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPlan,canDesign,defaultRoom,draftPlan,freePosition,newElement,planCommand,point,problems,restorePlan,sceneItems,unchangedLayout} from '../src/factory/floor-plan.js';
import {palette,inspector} from '../src/factory/studio-panels.js';
import {planMap} from '../src/factory/workshop.js';

const mill={id:'m',code:'VMC',name:'立式加工中心',type:'mill',active:true,width:3.5,depth:2.3};
const rack={id:'r',code:'R',name:'料架',type:'rack',active:true,width:4,depth:1};
const bench={...rack,id:'b',name:'工具桌',type:'bench',active:false};
const data=()=>({
  factory:{areaFull:true},areas:[{id:'A',active:true},{id:'B',active:true}],
  sceneModels:[mill,rack,bench],
  stations:[{id:'a',areaId:'A',type:'mill',code:'VMC-001',name:'铣床',active:true},
    {id:'b',areaId:'B',type:'mill',code:'VMC-002',name:'立加',active:true}],
  layouts:[{areaId:'A',revision:4,history:[],room:structuredClone(defaultRoom),
    stations:[{id:'a',modelId:'m',x:0,z:0,angle:0,placed:true}],fixtures:[]}]
});

test('布局只包含所选车间的工位，对已存在的工位只提交位置和模型引用',()=>{
  const d=data(),p=buildPlan(d,'A');
  assert.equal(p.items.length,1);
  const another=newElement(d,p,mill,'two',p.items[0]);
  assert.equal(another.code,'VMC-003');
  p.items[0].placed=false;
  p.items.push(another,newElement(d,p,rack,'storage'));
  const saved=planCommand('A',p);
  assert.deepEqual(saved.stations[0],{id:'a',modelId:'m',x:0,z:0,angle:0,placed:false});
  assert.equal(saved.stations[1].name,'铣床');
  assert.equal(saved.stations[1].id,undefined);
  assert.equal(saved.fixtures[0].id,'storage');
  assert.equal(sceneItems(d,p).length,2);
  assert.equal(d.layouts[0].stations[0].placed,true);
  assert.equal(canDesign({d,can:()=>true}),true);
  d.factory.areaFull=false;
  assert.equal(canDesign({d,can:()=>true}),false);
});

test('占地按旋转后的长宽计算，允许贴边，移至空位后再做完整校验',()=>{
  const d=data(),p=buildPlan(d,'A');
  const item=newElement(d,p,rack,'rack');
  item.z=2;
  p.items.push(item);
  assert.equal(problems(d,p).size,0);
  item.angle=90;
  assert.equal(problems(d,p).size,2);
  Object.assign(item,freePosition(d,p,item));
  assert.equal(problems(d,p).size,0);
  Object.assign(item,{x:11.5,z:-5});
  assert.equal(problems(d,p).size,0);
  item.angle=45;
  assert.match(problems(d,p).get(item.key),/边界/);
  assert.deepEqual(point(p,2.24,-2.31,true),{x:2,z:-2.5});
  assert.deepEqual(point(p,2.24,-2.31,false),{x:2.2,z:-2.3});
  assert.deepEqual(point(p,300,-290,true),{x:12,z:-11});
});

test('只授权一个车间也使用车间前缀，复制时顺延工位编号',()=>{
  const d=data(),plan=buildPlan(d,'A');
  d.factory={areaId:'A',multi:false,factoryWide:false};
  d.areas[0].code='A-01';
  const added=newElement(d,plan,mill,'one');
  assert.equal(added.code,'A-01-VMC-001');
  plan.items.push(added);
  assert.equal(newElement(d,plan,mill,'two',added).code,'A-01-VMC-002');
  assert.equal(d.stations[0].code,'VMC-001');
});

test('小型工位仍保持中心间距，历史版本不覆盖已改变的工位或模型',()=>{
  const d=data(),p=buildPlan(d,'A');
  d.sceneModels[0]={...mill,width:0.8,depth:0.8};
  p.items.push({...newElement(d,p,mill,'next'),x:1.5});
  assert.equal(problems(d,p).size,2);
  p.items[1].x=2;
  assert.equal(problems(d,p).size,0);
  p.items[1].code='VMC-001';
  assert.match(problems(d,p).get('n-next'),/编号重复/);
  d.sceneModels[0].active=false;
  assert.throws(()=>buildPlan(d,'A'),/模型/);
  d.stations=[];
  assert.throws(()=>buildPlan(d,'A'),/工位清单/);
});

test('连续键入只占一步撤销，分支编辑清空重做，撤回到初始布局后不再提示未保存',()=>{
  const d=data(),draft=draftPlan(buildPlan(d,'A'));
  draft.change(p=>{p.room.width=12;},'width');
  draft.change(p=>{p.room.width=12.5;},'width');
  assert.equal(draft.dirty,true);
  draft.endGroup();
  draft.undo();
  assert.equal(draft.value.room.width,24);
  assert.equal(draft.dirty,false);
  assert.equal(draft.canUndo,false);
  draft.redo();
  assert.equal(draft.value.room.width,12.5);
  draft.undo();
  draft.change(p=>{p.items[0].placed=false;});
  assert.equal(draft.canRedo,false);
  assert.equal(d.layouts[0].stations[0].placed,true);
});

test('资源库提供可用模型，平面图遵循实际比例，模型名称以纯文本显示',()=>{
  const d=data(),plan=buildPlan(d,'A');
  const object=newElement(d,plan,rack,'rack');
  Object.assign(object,{name:'<svg onload="alert()">',angle:90,x:6});
  plan.items.push(object);
  const state={tab:'models',areaId:'A',editing:true,inactive:[],plan,errors:new Map(),selected:object.key,search:''};
  const html=palette(d,state);
  assert.equal((html.match(/data-model-key=/g)||[]).length,2);
  assert.doesNotMatch(html,/工具桌/);
  assert.match(inspector(d,state),/&lt;svg/);
  assert.match(planMap(d,plan,'',new Map(),true),/left:75%;top:50%.*--rot:-90deg/);
  assert.doesNotMatch(planMap(d,plan,'',new Map(),true),/<svg onload/);
});

test('仅与当前布局无关的业务更新可以重试保存',()=>{
  const old=data(),command=planCommand('A',buildPlan(old,'A'));
  const next=structuredClone(old);
  next.revision=95;next.stations.reverse();
  next.stations[0].name='另一车间';next.sceneModels[1].active=false;
  assert.ok(unchangedLayout(old,next,command));
  for(const fn of [
    d=>d.layouts[0].revision++,d=>d.layouts[0].stations[0].x++,
    d=>d.stations[1].active=false,d=>d.sceneModels[0].width++,
    d=>d.areas[0].active=false,d=>d.layouts.pop()
  ]){
    const changed=structuredClone(next);fn(changed);
    assert.equal(unchangedLayout(old,changed,command),false);
  }
});

test('旧版本仅还原兼容工位，保留新增工位的业务标识，不重新启用已经停用的工位',()=>{
  const d=data(),old=structuredClone(d.layouts[0]);
  old.stations[0].x=4;
  old.stations.push({...old.stations[0],id:'gone'});
  d.stations.push({...d.stations[0],id:'new',code:'VMC-003'});
  d.layouts[0].stations.push({...d.layouts[0].stations[0],id:'new',x:4});
  const {pending,skipped,plan}=restorePlan(d,'A',old);
  assert.equal(pending,1);
  assert.equal(skipped,1);
  assert.deepEqual(planCommand('A',plan).stations.map(i=>[i.id,i.x,i.placed]),[['a',4,true],['new',4,false]]);
  assert.equal(problems(d,plan).size,0);
});
