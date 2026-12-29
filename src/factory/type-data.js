import {lookup,stationTypes} from './ui.js';

// Keep the family-only adapter for cached workspaces and the pre-0020 demo.
export const machineKey=spec=>spec?.equipmentTypeId||spec?.stationType;
export const profileKey=station=>station?.stationProfileId||station?.type;
export const machineType=(d,id)=>lookup(d.typeCatalog?.equipment,id);
export const profile=(d,id)=>lookup(d.typeCatalog?.stations,id);
export const machineName=(d,spec)=>machineType(d,machineKey(spec))?.name||stationTypes[spec?.stationType]||'设备类型待确认';
export const profileName=(d,st)=>profile(d,profileKey(st))?.name||stationTypes[st?.type]||'未确认';
export const originName=st=>({equipment:'随设备创建',independent:'独立创建',template:'布局模板',legacy:'历史工位'})[st?.creationSource];
export const manualStation=st=>['manual','qc'].includes(st?.type);
export const canEditTypes=({d,can})=>!!d.typeCatalog&&d.factory?.factoryWide&&!d.factory.areaId&&can('workshop.edit');
export const equipmentOptions=(d,current)=>d.typeCatalog?
  d.typeCatalog.equipment.filter(e=>e.active||e.id===current).map(e=>[e.id,e.name+(e.active?'':'（已停用）')]):
  Object.entries(stationTypes);
export function matchesType(d,key,station){
  if(!station||!key)return false;
  if(!d.typeCatalog)return key===station.type;
  const slot=profile(d,profileKey(station));
  return !!(machineType(d,key)?.active&&slot?.active&&slot.accepts.includes(key));
}
export function matchingProfiles(d,key){
  return (d.typeCatalog?.stations||[]).filter(s=>matchesType(d,key,{stationProfileId:s.id}))
    .sort((a,b)=>Number(b.id===key)-Number(a.id===key)||a.accepts.length-b.accepts.length);
}
export function profileList(d,spec){
  const key=machineKey(spec);
  if(!d.typeCatalog)return stationTypes[key]||'待确认';
  if(!key)return '待确认设备类型';
  if(!machineType(d,key)?.active)return '设备类型已停用';
  return matchingProfiles(d,key).map(s=>s.name).join('、')||'尚未配置匹配工位';
}
export function withMachineType(d,spec,key){
  return {...spec,equipmentTypeId:key,stationType:machineType(d,key)?.family||key};
}
export const confirmation=(d,key)=>d.typeCatalog?{confirmEquipmentTypeId:key}:{confirmStationType:key};
// A saved type still defines the installation footprint when its preset is
// hidden. Only fresh appearance selections must exclude that preset.
export function presetOf(d,key,{assigned=false}={}){
  const shape=machineType(d,key)?.shape;
  return shape&&d.sceneModels?.find(m=>m.builtin&&m.active&&(assigned||!m.hidden)&&(m.shape||m.type)===shape);
}
export function allowsShape(key,model){
  if((!model?.builtin&&!model?.templateId)||!['vmc','hmc','gantry'].includes(key))return true;
  return ['generic',({vmc:'mill',hmc:'horizontal',gantry:'gantry'})[key]].includes(model.shape||model.type);
}
export function suggestedType(d,spec,family){
  if(!d.typeCatalog)return family;
  const label=[spec.name,spec.specification].join(' ');
  const exact=d.typeCatalog.equipment.filter(t=>t.active&&label.includes(t.name)).sort((a,b)=>b.name.length-a.name.length)[0];
  const id=exact?.id||(/龙门/i.test(label)?'gantry':/卧式加工中心|卧加|HMC/i.test(label)?'hmc':
    /立式加工中心|立加|VMC/i.test(label)?'vmc':family);
  return machineType(d,id)?.active?id:undefined;
}
