import test from 'node:test';
import assert from 'node:assert/strict';
import {machines} from '../src/data.js';
import {dispatchBatch} from '../src/engineering/batches.js';
import {confirmImpact} from '../src/engineering/changes.js';
import {planOrder,receive,released} from './fixtures/engineering.js';
import {addElement,defaultLayout} from '../src/layout.js';
import {allowed,commandRights,identityStamp,rights} from '../src/services/access.js';
import {createDemoRepository} from '../src/services/demo-repository.js';
import {keys} from '../src/services/local-store.js';
import {dutyOwner,setDutyDirectory,shopWorkers,taskOwner} from '../src/shop-duty.js';
import {actorFor,byPerson,changeDirectory,initialDirectory,nextCode,profileOf,staffRoles,
  stationPerson,stationsOf,validDirectory} from '../src/personnel/directory.js';

const admin=profileOf(initialDirectory(),'admin');
const apply=(directory,request,opts={})=>changeDirectory(directory,request,admin,{machines,...opts});
const create={type:'create',name:'王师傅',code:'g013',roles:['operator','planner','technician'],stations:['CNC-05']};

test('内置管理员独立于九个业务角色，经营负责人默认只读，账号未知时不授予权限',()=>{
  const dir=initialDirectory();
  assert.ok(validDirectory(dir));
  assert.deepEqual(admin.grants,Object.keys(rights));
  assert.equal(staffRoles.length,9);
  assert.equal(nextCode(dir.people),'G013');
  assert.equal(dir.people.filter(p=>p.roles.length>1).length,3);
  for(const role of staffRoles){
    assert.ok(!role.grants.includes('people.manage')&&!role.grants.includes('demo.reset'));
    assert.ok(role.grants.every(grant=>Object.hasOwn(rights,grant)));
  }
  assert.deepEqual(profileOf(dir,'p1').grants,[]);
  assert.deepEqual(profileOf(dir,'missing').grants,[]);
  assert.throws(()=>apply(dir,{type:'status',id:'admin'}),/受保护/);
  assert.throws(()=>apply(dir,{...create,roles:['admin']}),/有效的预置角色/);
  assert.throws(()=>changeDirectory(dir,create,profileOf(dir,'p5'),{machines}),/权限/);
  for(const change of [p=>p.roles.push('admin'),p=>p.roles.push(p.roles[0]),p=>p.code='G002',p=>p.name='']){
    const damaged=initialDirectory();
    change(damaged.people[0]);
    assert.equal(validDirectory(damaged),false);
  }
  byPerson(dir,'admin').active=false;
  assert.equal(validDirectory(dir),false);
});

test('同名人员使用不同工号，兼岗按操作合并，保存保留授权角色与人员标识',()=>{
  const original=initialDirectory();
  const {next,selected}=apply(original,create);
  const p=profileOf(next,selected);
  assert.equal(p.code,'G013');
  assert.equal(p.actor,'王师傅 · G013');
  assert.equal(profileOf(next,'p10').actor,'王师傅');
  assert.equal(new Set(p.grants).size,p.grants.length);
  for(const action of ['new-order','eng-receive','eng-asset','production-task'])assert.ok(allowed(p,commandRights[action]));
  for(const action of ['eng-decide-review','eng-calibrate','people-open'])assert.ok(!allowed(p,commandRights[action]));
  const stamp=identityStamp(p,'tasks.report');
  assert.equal(stamp.personId,selected);
  assert.equal(stamp.roleId,'operator');
  assert.deepEqual(stamp.roleIds,p.roleIds);
  assert.equal(next.events.length,1);
  assert.deepEqual(new Set(next.events[0].people),new Set([selected,'p8']));
  assert.deepEqual(original,initialDirectory());
  assert.throws(()=>apply(next,{...create,code:' g013 '}),/工号已存在/);
  assert.throws(()=>apply(next,{...create,type:'edit',id:selected,code:'G088'}),/不可更改/);
  for(const code of ['','admin','with space','_X','A'.repeat(21)])assert.throws(()=>apply(next,{...create,code}),/工号/);
  for(const roles of [[],['ghost'],['quality','quality']])assert.throws(()=>apply(original,{...create,roles}),/角色/);
  assert.throws(()=>apply(next,{...create,code:'G014',roles:['quality']}),/操作工/);
});

test('同一个人兼任工艺、计划和操作，批次锁定和客户换图记录归到有权执行的岗位',async()=>{
  const {state,p1}=await released();
  const {next,selected}=apply(initialDirectory(),create);
  const person=profileOf(next,selected);
  assert.equal(person.roleIds[0],'technician');
  const item=planOrder(state,p1).items[0];
  const [first,second]=item.batches;
  const assigned=dispatchBatch(state,item,first.id,p1.id,[],machines,person);
  const revision=await receive(state,'C');
  const changed=confirmImpact(state,assigned,{drawingId:revision.id,evidence:'客户通知 D-25',
    note:'首批保留，第二批换图',choices:{[first.id]:'keep',[second.id]:'change'}},person);
  for(const record of [assigned.batches[0].lock,changed.changes[0]]){
    assert.equal(record.personId,selected);
    assert.equal(record.roleId,'planner');
    assert.deepEqual(record.roleIds,person.roleIds);
  }
});

test('调岗只更换工位负责人，执行中的原任务需交接，停用后不能分配，重新启用不抢回工位',t=>{
  const initial=initialDirectory();
  t.after(()=>setDutyDirectory(initial));
  const {next,selected}=apply(initial,create);
  setDutyDirectory(next);
  const actor=profileOf(next,selected).actor;
  assert.equal(dutyOwner('CNC-05'),actor);
  assert.equal(taskOwner({machine:'CNC-05',operator:'张师傅'}),'张师傅');
  assert.equal(taskOwner({machine:'CNC-05'}),actor);
  assert.deepEqual(stationsOf(next,machines,'p8').map(m=>m.id),['CNC-03']);
  const status={type:'status',id:selected};
  assert.throws(()=>apply(next,status),/先移交/);
  const transfer={type:'station',id:'p8',station:'CNC-05'};
  const handed=apply(next,transfer,{busy:[actor]}).next;
  assert.throws(()=>apply(handed,status,{busy:[actor]}),/交接/);
  for(const edit of [{name:'新名称'},{roles:['planner']}]){
    assert.throws(()=>apply(handed,{...create,type:'edit',id:selected,stations:[],...edit},{busy:[actor]}),/交接/);
  }
  const inactive=apply(handed,status).next;
  assert.equal(profileOf(inactive,selected).id,null);
  assert.deepEqual(profileOf(inactive,selected).grants,[]);
  setDutyDirectory(inactive);
  assert.ok(!Object.hasOwn(shopWorkers,actor));
  for(const id of [selected,'p2','admin','unknown'])assert.throws(()=>apply(inactive,{...transfer,id}),/操作工/);
  const back=apply(inactive,status).next;
  assert.equal(stationPerson(back,{id:'CNC-05'}).id,'p8');
  assert.equal(profileOf(back,selected).actor,actor);
  assert.deepEqual(back.events.map(e=>e.action),['新增人员','调整工位分配','停用账号','启用账号']);
});

test('保留旧布局工位的原负责人，明确取消后不回退，新增设备不会继承删掉工位的权限',t=>{
  const original=initialDirectory();
  t.after(()=>setDutyDirectory(original));
  const legacy={id:'CNC-06',demoOwner:'张师傅'};
  const options={machines:[...machines,legacy]};
  assert.equal(stationPerson(original,legacy).id,'p8');
  const removed=apply(original,{type:'station',station:legacy.id,id:''},options).next;
  assert.equal(stationPerson(removed,legacy),undefined);
  const reassigned=apply(removed,{type:'station',station:legacy.id,id:'p9'},options).next;
  setDutyDirectory(reassigned);
  assert.equal(stationPerson(reassigned,legacy).id,'p9');
  assert.equal(addElement(defaultLayout(),'mill').id,'CNC-07');
  assert.throws(()=>apply(reassigned,{type:'station',id:'p9',station:'CNC-06'}),/工位已变化/);
});

test('旧页面的人员信息被更新后，过期业务和人员变更都不能覆盖新记录',async t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage=new Map();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)
  }});
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  });
  let profile=admin;
  const service=createDemoRepository(()=>profile);
  const dir=service.people.load();
  const canceled=await service.people.change(dir,create,{machines},moves=>{
    assert.match(moves[0],/CNC-05.*G008.*G013/);
    return false;
  });
  assert.equal(canceled,null);
  assert.equal(storage.size,0);
  const saved=await service.people.change(dir,create,{machines},()=>true);
  assert.deepEqual(JSON.parse(storage.get(keys.people)),saved.next);
  profile=profileOf(saved.next,saved.selected);
  const replacement=apply(saved.next,{...create,type:'edit',id:saved.selected,roles:['operator']}).next;
  storage.set(keys.people,JSON.stringify(replacement));
  assert.throws(()=>service.orders.change('orders.plan',{},()=>assert.fail()),/其他标签页/);
  profile=admin;
  await assert.rejects(()=>service.people.change(saved.next,{type:'status',id:'p1'},{machines}),/其他标签页/);
  assert.deepEqual(service.people.load(),replacement);
  profile=profileOf(replacement,saved.selected);
  assert.throws(()=>service.orders.change('orders.plan',{},()=>assert.fail()),/权限/);
  await assert.rejects(()=>service.people.change(replacement,{type:'status',id:'p1'},{machines}),/权限/);
});
