import {test} from 'node:test';
import assert from 'node:assert/strict';
import {equipmentPosition,installationState,installationStatus,channelFor} from '../src/factory/installation.js';
import {machineDestination,stationTargets,stationInstallation,installationChange,installationReceipt,storagePointHint} from '../src/factory/installation-form.js';
import {buildPlan,defaultRoom} from '../src/factory/floor-plan.js';
import {inspector} from '../src/factory/studio-panels.js';
import {binding} from '../src/factory/station-data.js';

function shop(){
  const station={id:'s',code:'che-001',name:'车削工区',areaId:'A',type:'lathe',active:true};
  const asset={id:'a',code:'001',areaId:'A',active:true,state:'available',source:'采购',location:'che-001'};
  const spec={id:'r',type:'machine',stationType:'lathe',name:'车床',code:'001',active:true,assets:[asset],appearanceId:'compact'};
  const model={id:'compact',code:'SYS-TC',type:'lathe',shape:'compact',name:'紧凑型数控车床',active:true,width:2.85,depth:2.10};
  const pose={id:'s',placed:true,modelId:model.id,x:-6,z:-6,angle:30};
  const d={factory:{areaId:'A',areaFull:true},areas:[{id:'A',name:'车削车间',code:'A01',active:true}],resources:[spec],channels:[],sceneModels:[model],stations:[station],
    layouts:[{areaId:'A',room:defaultRoom,stations:[pose],fixtures:[]}]};
  return {d,spec,asset,station,pose};
}

test('外观或存放位置相同不能推断安装，移出布局也不卸下设备',()=>{
  const {d,station,asset,pose}=shop();
  const state=()=>installationState(d,station,binding(d,station.id).asset);
  assert.equal(state().layout,'已摆放');
  assert.equal(state().equipment,'未安装');
  assert.equal(installationState(d,undefined,asset).layout,'无工位');
  asset.stationId=station.id;
  assert.equal(state().equipment,'已安装');
  assert.equal(state().network,'未联网');
  assert.equal(installationState(d,station,asset,false).layout,'待摆放');
  pose.placed=false;
  assert.equal(state().layout,'待摆放');
  assert.equal(state().equipment,'已安装');
  assert.equal(installationState(d,undefined,asset).equipment,'待确认');
  asset.active=false;
  assert.equal(state().equipment,'未安装');
});

test('旧暂存点等于车间名或工位编号时只给核对提示',()=>{
  const {d}=shop();
  for(const point of ['一车间','车削车间','a01'])assert.match(storagePointHint(d,point),/核对存放范围/);
  assert.match(storagePointHint(d,'CHE-001'),/不会建立安装关系/);
  assert.equal(storagePointHint(d,'精车车间 · 待装区 03 号位'),'');
});

test('只认当前工位当前实物的有效采样，待机与告警也能联网',()=>{
  const {d,station,asset}=shop();
  const network=()=>installationState(d,station,asset).network;
  asset.stationId=station.id;
  const channel={stationId:station.id,assetId:'old'};
  d.channels.push(channel);
  assert.equal(network(),'未联网');
  channel.assetId=asset.id;
  assert.equal(network(),'待采样');
  station.capturedAt='2026-12-16T04:00:00Z';
  assert.equal(network(),'信号未知');
  station.quality='valid';
  for(const state of ['idle','running','alarm']){
    station.state=state;
    assert.equal(network(),'已联网');
  }
  channel.stationId='other';
  assert.equal(network(),'未联网');
  channel.stationId=station.id;
  station.quality='stale';assert.equal(network(),'数据过期');
  station.quality='offline';assert.equal(network(),'已离线');
  station.type='qc';assert.equal(network(),'不适用');
  assert.equal(channelFor(d,station,asset),undefined);
});

test('从工位安装仅列出同车间空闲设备，正反向提交同一实物和工位标识',()=>{
  const {d,station,spec,asset}=shop();
  spec.assets.push(...[
    {id:'b',areaId:'B'},{id:'c',stationId:'other'},{id:'d',state:'inUse'},{id:'e',active:false}
  ].map(v=>({...asset,code:'禁止选择',...v})));
  const ctx={d,can:()=>true};
  const form=stationInstallation(ctx,station.id);
  assert.doesNotMatch(form.html,/禁止选择/);
  const cmd=form.read({elements:{namedItem:()=>({value:asset.id})}});
  assert.equal(form.kind,'asset.save');
  assert.deepEqual(cmd,{id:asset.id,resourceId:spec.id,areaId:'A',stationId:'s',active:true,code:'001',source:'采购'});
  assert.equal(installationReceipt(d,cmd),'设备 001 已安装到 che-001');
  asset.stationId=cmd.stationId;
  assert.equal(installationReceipt(d,cmd),'');
  const removal=stationInstallation(ctx,station.id);
  assert.equal(removal.save,'确认卸下');
  const unmount=value=>removal.read({elements:{placementMode:{value:'remove'},areaId:{value:'A'},location:{value}}});
  assert.throws(()=>unmount('  '),/具体存放点/);
  assert.deepEqual(unmount('二号库'),{...cmd,stationId:null,location:'二号库'});
  assert.equal(installationReceipt(d,unmount('二号库')),'设备 001 已从 che-001 卸下，原工位已保留');
  assert.equal(installationReceipt(d,{...unmount('二号库'),retireStation:true}),'设备 001 已从 che-001 卸下，原工位已停用');
  assert.deepEqual(stationTargets(d,spec,undefined,'A'),[]);
  assert.match(machineDestination(ctx,spec,asset).html,/卸下设备/);
});

test('无外观时仍按规格、车间、启用与占用状态匹配，安装后只显示真实工位',()=>{
  const {d,spec,asset,station}=shop();
  spec.appearanceId=null;
  d.stations.push(...[{id:'qc',type:'qc'},{id:'other',areaId:'B'},{id:'off',active:false},
    {id:'busy',machineInstalled:true}].map(values=>({...station,...values})));
  assert.deepEqual(stationTargets(d,spec,asset,'A'),[station]);
  assert.deepEqual(stationTargets(d,{...spec,stationType:null},asset,'A'),[]);
  assert.equal(equipmentPosition(d,asset),'车削车间 / che-001');
  asset.stationId=station.id;
  station.name='新工位名称';
  assert.equal(equipmentPosition(d,asset),'车削车间 / che-001 · 新工位名称');
  asset.stationId='missing';
  assert.equal(equipmentPosition(d,asset),'车削车间 / 安装待确认');
});

test('登记、安装、移机、停用和卸下的预览与占地校验使用同一规则',()=>{
  const {d,station,spec,asset,pose}=shop();
  assert.equal(installationChange(d,spec,undefined,station).save,'登记并安装');
  assert.equal(installationChange(d,spec,asset,station).save,'确认安装');
  const other={...station,id:'s2',code:'che-002'};
  d.stations.push(other);
  d.layouts[0].stations.push({...pose,id:other.id});
  assert.match(installationChange(d,spec,asset,station).problem,/冲突/);
  asset.stationId=station.id;
  assert.equal(installationChange(d,spec,asset,station).save,'保存');
  const move=installationChange(d,spec,asset,other);
  assert.equal(move.save,'确认移机');
  assert.equal(installationReceipt(d,{...asset,resourceId:spec.id,stationId:other.id}),'设备 001 已从 che-001 移至 che-002');
  assert.match(move.warning,/采集密钥/);
  assert.equal(installationChange(d,spec,asset,null).save,'确认卸下');
  assert.equal(installationChange(d,spec,asset,station,false).save,'卸下并停用');
});

test('布局浏览受权限约束，草稿中只读安装状态，辅助设施不显示安装操作',()=>{
  const {d,station,asset}=shop();
  const state={plan:buildPlan(d,'A'),selected:'s',inactive:[],draft:{dirty:false},can:()=>false};
  asset.stationId=station.id;asset.code='private-asset';
  assert.doesNotMatch(inspector(d,state),/private-asset|data-install-status|data-tool="binding"/);
  state.can=key=>key==='resources.read';
  assert.match(inspector(d,state),/已安装设备/);
  assert.doesNotMatch(inspector(d,state),/data-tool="binding"/);
  state.can=()=>true;
  assert.match(inspector(d,state),/卸下设备/);
  state.editing=true;state.errors=new Map();state.draft.dirty=true;
  assert.match(inspector(d,state),/data-tool="binding"[^>]*disabled/);
  state.plan.items[0].device=false;
  assert.doesNotMatch(inspector(d,state),/data-install-status|data-tool="binding"/);
  assert.doesNotMatch(installationStatus(d,station,asset),/绑定/);
});
