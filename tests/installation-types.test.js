import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowsShape,canEditTypes,matchingProfiles,matchesType,suggestedType} from '../src/factory/type-data.js';
import {assignmentLabel,appliedModel,recommendation} from '../src/factory/appearance-data.js';
import {canMonitor,buildPlan,defaultRoom,newElement,planCommand,problems,sceneItems,unchangedLayout} from '../src/factory/floor-plan.js';
import {installationChoices,setDraftProfile,stationTemplates,targetPlacement,vacantStations} from '../src/factory/layout-resources.js';
import {stationTargets} from '../src/factory/installation-form.js';
import {installationState} from '../src/factory/installation.js';

function factory(){
  const equipment=[['vmc','立式加工中心','mill'],['hmc','卧式加工中心','horizontal'],['mill','铣削与加工中心','generic'],
    ['own','精磨机','generic'],['lathe','数控车床','lathe']].map(([id,name,shape])=>({id,name,shape,active:true,family:id==='lathe'?'lathe':'mill'}));
  const profiles=[['mill','MC',['vmc','hmc','mill']],['vmc','VMC',['vmc']],['hmc','HMC',['hmc']],
    ['finish','FI',['own','lathe']],['manual','OP',[]]].map(([id,prefix,accepts])=>({id,name:prefix+'工位',prefix,
      accepts,active:true,family:id==='manual'?'manual':'mill'}));
  const sceneModels=['mill','horizontal','generic','lathe','manual'].map(shape=>({id:shape,shape,builtin:true,active:true,
    name:shape,type:['lathe','manual'].includes(shape)?shape:'mill',width:shape==='horizontal'?3.8:3.55,depth:shape==='horizontal'?4.2:2.34}));
  const station={id:'s',name:'机加工工位',code:'A02-VMC-001',type:'mill',areaId:'A',active:true,machineInstalled:false,stationProfileId:'mill'};
  const asset={id:'a',active:true,state:'available',areaId:'A'};
  const spec={id:'r',type:'machine',active:true,stationType:'mill',equipmentTypeId:'hmc',name:'卧式加工中心-LS1200',assets:[asset]};
  const pose={id:station.id,modelId:'mill',placed:true,x:-4,z:0,angle:15};
  const d={factory:{multi:true,factoryWide:true},areas:[{id:'A',code:'A02',name:'二车间',active:true}],
    sceneModels,typeCatalog:{equipment,stations:profiles},stations:[station],resources:[spec],
    layouts:[{areaId:'A',stations:[pose],room:defaultRoom,fixtures:[],revision:4}]};
  return {d,spec,asset,station,profiles,equipment};
}

test('设备按稳定类型标识匹配，旧工位编号和预置外观不决定工位类型',()=>{
  const {d,spec,station,profiles,equipment}=factory();
  assert.equal(canEditTypes({d,can:()=>true}),true);
  assert.equal(canEditTypes({d,can:()=>false}),false);
  assert.equal(suggestedType(d,spec,'mill'),'hmc');
  assert.equal(recommendation(d,spec).shape,'horizontal');
  assert.equal(allowsShape('hmc',d.sceneModels[0]),false);
  assert.equal(allowsShape('hmc',{...d.sceneModels[0],builtin:false}),true);
  assert.deepEqual(matchingProfiles(d,'hmc').map(p=>p.id),['hmc','mill']);
  assert.equal(stationTargets(d,spec,null,'A')[0],station);
  assert.equal(installationChoices(d,station).length,1);
  assert.equal(matchesType(d,'vmc',{stationProfileId:'hmc'}),false);
  profiles[0].active=false;
  assert.equal(stationTargets(d,spec,null,'A').length,0);
  assert.equal(installationChoices(d,station).length,0);
  equipment[1].active=false;
  assert.deepEqual(matchingProfiles(d,'hmc'),[]);
  assert.ok(!stationTemplates(d).some(t=>t.key==='mill'));
});

test('旧工位的待确认外观仅改变显示，保留布局占地、原始指向和历史',()=>{
  const {d,spec,station,asset}=factory();
  Object.assign(spec,{legacyType:true,equipmentTypeId:'mill'});
  station.machineInstalled=true;asset.stationId=station.id;
  d.stationPreviews={s:{modelId:'horizontal',baseId:'mill'}};
  const initial=structuredClone(d);
  const plan=buildPlan(d,'A'),render=sceneItems(d,plan)[0],shown=appliedModel(d,station);
  assert.equal(render.shape,'horizontal');
  assert.equal(render.modelDepth,2.34);
  assert.equal(assignmentLabel(spec,asset,shown),'按名称示意');
  assert.equal(recommendation(d,spec).shape,'horizontal');
  assert.equal(planCommand('A',plan).stations[0].modelId,'mill');
  assert.deepEqual(d,initial);
  plan.items[0].modelId='generic';
  assert.equal(sceneItems(d,plan)[0].shape,'generic');
  station.machineInstalled=false;
  assert.ok(sceneItems(d,buildPlan(d,'A'))[0].reserved);
});

test('布局可切换新建、复用草稿工位和已有工位，恢复原坐标并保留手填编号',()=>{
  const {d,profiles}=factory(),plan=buildPlan(d,'A');
  const saved=structuredClone(plan.items[0]);
  const independent=newElement(d,plan,d.sceneModels[1],'temp',null,'A',profiles[2]);
  Object.assign(independent,{reserved:true,x:6});
  plan.items.push(independent);
  const i=newElement(d,plan,d.sceneModels[1],'new',null,'A',profiles[2]);
  Object.assign(i,{equipmentTypeId:'hmc',installAssetId:'a',autoName:i.name,autoCode:i.code,x:0,z:6});
  plan.items.push(i);
  assert.equal(i.code,'A02-HMC-002');
  setDraftProfile(d,plan,i,'A','mill');
  assert.equal(i.code,'A02-MC-001');
  i.code='厂内-5';
  setDraftProfile(d,plan,i,'A','hmc');
  assert.equal(i.code,'厂内-5');
  assert.equal(vacantStations(d,plan,i.modelId,'hmc').length,2);
  const place=targetPlacement(d,plan,i.key,independent.key);
  assert.equal(place,independent.key);
  assert.equal(planCommand('A',plan).stations[1].stationProfileId,'hmc');
  const existing=targetPlacement(d,plan,place,'s');
  assert.equal(existing,'s');
  assert.deepEqual(plan.items[1].reserved,true);
  assert.equal(planCommand('A',plan).stations[0].id,'s');
  assert.equal(plan.items[0].x,-4);
  targetPlacement(d,plan,existing,'');
  assert.deepEqual(plan.items[0],saved);
  const command=planCommand('A',plan);
  assert.equal(command.stations[2].code,'厂内-5');
  assert.equal(problems(d,plan).size,0);
  const changed=structuredClone(d);
  changed.typeCatalog.stations[2].active=false;
  assert.equal(unchangedLayout(d,changed,command),false);
  assert.match(problems(changed,plan).get(i.key),/类型不匹配/);
});

test('混用工位的可安装设备由规则决定，人工作业工位不显示设备监控',()=>{
  const {d,spec,station}=factory();
  station.stationProfileId='finish';
  spec.equipmentTypeId='lathe';spec.stationType='lathe';
  assert.equal(installationChoices(d,station).length,1);
  spec.equipmentTypeId='hmc';spec.stationType='mill';
  assert.equal(installationChoices(d,station).length,0);
  const manual={...station,type:'manual',stationProfileId:'manual'};
  assert.equal(installationState(d,manual,null).equipment,'无需设备');
  assert.equal(canMonitor(d,manual),false);
  assert.equal(installationChoices(d,manual).length,0);
});
