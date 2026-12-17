import {grantsFor,requireGrant,roleById,roleTemplates} from '../services/access.js';

export const workshopName='一号机加车间';
export const staffRoles=roleTemplates.filter(role=>role.id!=='admin');
const seeds=[
  ['刘总','owner'],['陈工','reviewer'],['王工','technician'],['李工','planner'],
  ['刘班长','lead','operator'],['周工','quality','metrology'],['孙师傅','keeper'],
  ['张师傅','operator'],['李师傅','operator'],['王师傅','operator'],['赵师傅','operator'],['陈师傅','operator','quality']
];
const defaultAssignments={'CNC-01':'p9','CNC-02':'p10','CNC-03':'p8','CNC-04':'p11','CNC-05':'p8','QC-01':'p12'};
export const nextCode=people=>{
  let number=1;
  const codes=new Set(people.map(person=>person.code));
  while(codes.has('G'+String(number).padStart(3,'0')))number++;
  return 'G'+String(number).padStart(3,'0');
};
export function initialDirectory(){
  const people=seeds.map(([name,...roles],index)=>({
    id:'p'+(index+1),code:'G'+String(index+1).padStart(3,'0'),name,roles,active:true
  }));
  people.push({id:'admin',code:'admin',name:'管理员',roles:['admin'],active:true});
  return {schema:1,people,assignments:{...defaultAssignments},events:[]};
}
export const byPerson=(directory,id)=>directory.people.find(person=>person.id===id);
export const canWork=person=>Boolean(person?.active&&person.roles.includes('operator'));
// Keep names used by existing work orders. New employees can share a name without sharing tasks.
const originalActors=new Map(initialDirectory().people.filter(canWork).map(p=>[p.id,p.name]));
export const actorFor=person=>originalActors.get(person.id)===person.name?person.name:person.name+' · '+person.code;
export function stationPerson(directory,machine){
  if(Object.hasOwn(directory.assignments,machine.id)){
    const person=byPerson(directory,directory.assignments[machine.id]);
    return canWork(person)?person:undefined;
  }
  return machine.demoOwner?directory.people.find(p=>canWork(p)&&actorFor(p)===machine.demoOwner):undefined;
}
export const stationsOf=(directory,machines,id)=>machines.filter(m=>stationPerson(directory,m)?.id===id);
export function profileOf(directory,id){
  const person=byPerson(directory,id);
  if(!person?.active)return {id:null,label:'账号不可用',actor:'未登录',grants:[],roleIds:[]};
  return {id:person.id,code:person.code,name:person.name,roleIds:[...person.roles],
    actor:person.id==='admin'?person.name:actorFor(person),
    label:person.roles.map(r=>roleById(r).label).join('、'),grants:grantsFor(person.roles)};
}

const validCode=code=>typeof code==='string'&&/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)&&code!=='ADMIN';
const validName=name=>typeof name==='string'&&name.trim()===name&&name.length>0&&name.length<=30&&!/[\u0000-\u001f]/.test(name);
const validRoles=roles=>Array.isArray(roles)&&roles.length>0&&roles.length===new Set(roles).size&&
  roles.every(id=>staffRoles.some(role=>role.id===id));
const validStation=id=>/^[A-Z]+-[0-9]+$/.test(id);
export function validDirectory(data){
  if(data?.schema!==1||!Array.isArray(data.people)||!data.assignments||typeof data.assignments!=='object'||
    Array.isArray(data.assignments)||!Array.isArray(data.events))return false;
  const ids=new Set(),codes=new Set(),actors=new Set();
  for(const person of data.people){
    if(!person||typeof person.id!=='string'||!/^[-a-z0-9]+$/.test(person.id)||ids.has(person.id)||
      codes.has(person.code)||typeof person.active!=='boolean')return false;
    if(person.id==='admin'){
      if(!person.active||person.name!=='管理员'||person.code!=='admin'||!Array.isArray(person.roles)||
        person.roles.length!==1||person.roles[0]!=='admin')return false;
    }else if(!validCode(person.code)||!validName(person.name)||!validRoles(person.roles))return false;
    if(actors.has(actorFor(person)))return false;
    ids.add(person.id);codes.add(person.code);actors.add(actorFor(person));
  }
  return ids.has('admin')&&Object.entries(data.assignments).every(([station,id])=>
    validStation(station)&&(id===null||canWork(byPerson(data,id))))&&
    data.events.every(e=>e&&typeof e.action==='string'&&typeof e.note==='string'&&typeof e.at==='string'&&
      typeof e.actor==='string'&&Array.isArray(e.people)&&e.people.every(id=>ids.has(id)));
}

export function changeDirectory(directory,request,actor,{machines,busy=[]}){
  requireGrant(actor,'people.manage');
  if(actor.id!=='admin'||!validDirectory(directory))throw new Error('当前账号不能修改人员信息。');
  const next=structuredClone(directory);
  // Preserve old layout ownership by person ID before changing a name or role.
  for(const machine of machines){
    if(!machine.demoOwner||Object.hasOwn(next.assignments,machine.id))continue;
    const owner=stationPerson(directory,machine);
    if(owner)next.assignments[machine.id]=owner.id;
  }
  const {type,id}=request;
  const person=byPerson(next,id);
  const affected=new Set();
  const changes=[],handovers=[];
  const label=person=>person?person.name+' · '+person.code:'未分配';
  let action,selected=id;
  function bind(machine,target){
    const previous=stationPerson(next,machine);
    if(previous?.id===target?.id)return;
    if(previous){
      affected.add(previous.id);
      handovers.push(machine.id+'（'+label(previous)+' → '+label(target)+'）');
    }
    if(target)affected.add(target.id);
    next.assignments[machine.id]=target?.id??null;
    changes.push(machine.id+' · '+label(previous)+' → '+label(target));
  }
  if(type==='station'){
    const machine=machines.find(m=>m.id===request.station);
    if(!machine||!validStation(machine.id))throw new Error('工位已变化，请重新选择。');
    if(id!==''&&!canWork(person))throw new Error('请选择启用且具有操作工角色的人员。');
    bind(machine,person);
    action='调整工位分配';
  }else{
    if(id==='admin')throw new Error('内置管理员账号受保护。');
    if((type==='create'&&id)||(type!=='create'&&!person))throw new Error('人员记录已变化，请刷新。');
    const assigned=person?stationsOf(next,machines,id):[];
    const checkBusy=()=>{
      if(person&&busy.includes(actorFor(person)))throw new Error('该人员有执行中的任务，请先完成或交接任务。');
    };
    if(type==='status'){
      if(person.active){
        checkBusy();
        if(assigned.length)throw new Error('请先移交或解除负责工位，再停用账号。');
        for(const station of Object.keys(next.assignments))if(next.assignments[station]===id)next.assignments[station]=null;
      }
      person.active=!person.active;
      action=person.active?'启用账号':'停用账号';
      changes.push(person.name+' · '+person.code);
    }else if(type==='create'||type==='edit'){
      const name=request.name?.trim(),code=request.code?.trim().toUpperCase();
      if(!validName(name))throw new Error('请填写姓名，最多 30 个字符。');
      if(!validCode(code))throw new Error('工号须以字母或数字开头，最多 20 位，可含短横线和下划线，不能使用 admin。');
      if(person&&person.code!==code)throw new Error('已有人员的工号不可更改。');
      if(next.people.some(p=>p.id!==id&&p.code===code))throw new Error('工号已存在，请使用其他工号。');
      if(!validRoles(request.roles))throw new Error('请至少选择一个有效的预置角色。');
      const roles=staffRoles.map(r=>r.id).filter(role=>request.roles.includes(role));
      const stations=request.stations??[];
      if(!Array.isArray(stations)||!stations.every(key=>machines.some(m=>m.id===key)&&validStation(key)))
        throw new Error('选择的工位已变化，请重新核对。');
      if(stations.length&&(!roles.includes('operator')||person?.active===false))
        throw new Error('负责工位需要启用账号并分配操作工角色。');
      if(person&&(person.name!==name||canWork(person)&&!roles.includes('operator')))checkBusy();
      const record=person??{id:crypto.randomUUID(),code,active:true};
      selected=record.id;
      action=person?'更新人员':'新增人员';
      if(!person||record.name!==name)changes.push((person?record.name+' → ':'')+name+' · '+code);
      for(const role of staffRoles)if(!!record.roles?.includes(role.id)!==roles.includes(role.id))
        changes.push((roles.includes(role.id)?'分配':'移除')+role.label);
      // Resolve existing owners before changing the name or removing the operator role.
      for(const machine of assigned)if(!stations.includes(machine.id))bind(machine,null);
      if(!roles.includes('operator'))for(const key of Object.keys(next.assignments))
        if(next.assignments[key]===id)next.assignments[key]=null;
      Object.assign(record,{name,roles});
      if(!person)next.people.push(record);
      for(const station of stations)bind(machines.find(m=>m.id===station),record);
    }else throw new Error('人员操作无效。');
    affected.add(selected);
  }
  if(!changes.length)throw new Error('信息没有变化。');
  next.events.push({at:new Date().toISOString(),actor:actor.actor,actorId:actor.id,action,note:changes.join('，'),people:[...affected]});
  if(!validDirectory(next))throw new Error('人员或工位信息异常，未保存。');
  return {next,selected,action,handovers};
}
