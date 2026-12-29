import {activeAreas,canInArea} from './areas.js';
import {canDesign,deviceKind,displayModel,modelOf,newElement,roomPlan} from './floor-plan.js';
import {compatible,intendedModel,recommendation} from './appearance-data.js';
import {machines} from './station-data.js';
import {allowsShape,machineKey,machineType,matchesType,matchingProfiles,presetOf} from './type-data.js';

export const stationLabels={mill:'预留铣削工位',lathe:'预留车削工位',drill:'预留钻削工位',qc:'人工检验工位'};
export const stationModels=d=>d.sceneModels.filter(m=>m.active&&m.builtin&&deviceKind(m.type)&&(!m.shape||m.shape===m.type));

// These footprints are used for planning. An empty equipment bay never displays a machine.
export function stationTemplates(d){
  const models=stationModels(d);
  if(!d.typeCatalog)return models.map(m=>({key:m.id,label:stationLabels[m.type],model:m}));
  return d.typeCatalog.stations.filter(s=>s.active).map(slot=>{
    const preset=slot.accepts.length===1&&presetOf(d,slot.accepts[0],{assigned:true});
    const model=preset?.type===slot.family?preset:models.find(m=>m.type===slot.family);
    const label=(['manual','qc'].includes(slot.family)?'':'预留')+slot.name;
    return {key:slot.id,label,model,slot};
  }).filter(t=>t.model);
}

export function setDraftProfile(d,plan,item,areaId,id){
  if(!item?.installAssetId||item.originalSlot)throw Error('请选择新建工位。');
  const slot=matchingProfiles(d,item.equipmentTypeId).find(s=>s.id===id);
  if(!slot)throw Error('请选择匹配的工位类型。');
  const others={items:plan.items.filter(i=>i!==item)};
  const next=newElement(d,others,modelOf(d,item.modelId),item.id,null,areaId,slot);
  if(item.code===item.autoCode)item.code=next.code;
  if(item.name===item.autoName)item.name=next.name;
  Object.assign(item,{stationProfileId:id,autoCode:next.code,autoName:next.name});
}

export function installationChoices(d,station){
  return machines(d).filter(({asset,spec})=>spec.active&&!asset.stationId&&asset.state==='available'&&
    compatible(d,spec,asset,station)&&(asset.areaId===station.areaId||(!asset.areaId&&d.factory.factoryWide)));
}

// Shared machines require plant-wide authorization. An already installed machine can be
// placed with its own station without editing the installation a second time.
export function placementAreas(ctx,asset){
  const {d}=ctx;
  if(!asset.active||!asset.areaId&&!d.factory.factoryWide)return [];
  return activeAreas(d).filter(a=>(!asset.areaId||a.id===asset.areaId)&&roomPlan(d,a.id)&&canDesign(ctx,a.id)&&
    canInArea(ctx,a.id,'resources.read')&&(asset.stationId?
      roomPlan(d,a.id)?.stations.some(p=>p.id===asset.stationId&&!p.placed):
      asset.state==='available'&&canInArea(ctx,a.id,'assets.edit')));
}

export function equipmentRows(d,state){
  if(!state.can('resources.read'))return [];
  const {plan,areaId}=state;
  const stations=new Map(plan.items.filter(i=>i.stationId).map(i=>[i.stationId,i]));
  const pending=new Map(plan.items.filter(i=>i.installAssetId).map(i=>[i.installAssetId,i]));
  return machines(d).filter(({spec,asset})=>spec.active&&(!asset.areaId||asset.areaId===areaId))
    .map(({spec,asset})=>{
      const item=pending.get(asset.id)||stations.get(asset.stationId);
      const intended=intendedModel(d,spec,asset);
      // Another unit of the same spec may already have a confirmed type in this draft.
      const key=machineKey(spec)||spec.assets.map(a=>pending.get(a.id)).map(i=>i?.confirmEquipmentTypeId||i?.confirmStationType).find(Boolean);
      const type=machineType(d,key)?.family||key;
      const fallback=type?presetOf(d,key,{assigned:true})||stationModels(d).find(m=>m.type===type):recommendation(d,spec);
      const model=item?displayModel(d,item):intended||fallback;
      const row={spec,asset,model,item,intended,type,key};
      if(item){
        if(!item.placed)return {...row,action:'place',status:'待摆放'};
        return {...row,action:'locate',status:item.installAssetId?'待保存':'已摆放'};
      }
      if(asset.stationId)return {...row,status:'已安装'};
      if(!state.can('assets.edit'))return {...row,status:'无安装权限'};
      if(!asset.areaId&&!d.factory.factoryWide)return {...row,status:'需全厂授权'};
      if(asset.state!=='available')return {...row,status:asset.state==='inUse'?'领用中':'不可用'};
      if((asset.appearanceId||spec.appearanceId)&&!intended?.active)return {...row,status:'请核对外观'};
      if(!spec.stationType&&!state.can('resources.edit'))return {...row,status:'需先确认规格类型'};
      if(type&&(model?.type!==type||!allowsShape(key,model)))return {...row,status:'请核对设备类型与外观'};
      if(key&&d.typeCatalog&&!matchingProfiles(d,key).length)return {...row,status:'暂无匹配的工位类型'};
      return {...row,action:'install',status:type?'待安装':'待确认类型'};
    });
}

export const targetKey=i=>i.stationId||i.key;
export function vacantStations(d,plan,modelId,key){
  const type=modelOf(d,modelId)?.type;
  const occupied=new Set(machines(d).map(({asset})=>asset.stationId));
  for(const st of d.stations||[])if(!st.active||st.machineInstalled)occupied.add(st.id);
  return plan.items.filter(i=>i.device&&!i.installAssetId&&
    (i.stationId?!occupied.has(i.stationId):!!i.stationProfileId)&&
    (d.typeCatalog?matchesType(d,key||type,i):modelOf(d,i.modelId)?.type===type));
}

export function dropStation(d,plan,modelId,[x,z],key){
  return vacantStations(d,plan,modelId,key).find(i=>{
    if(!i.placed)return false;
    const m=modelOf(d,i.modelId),a=i.angle*Math.PI/180,dx=x-i.x,dz=z-i.z;
    return Math.abs(dx*Math.cos(a)-dz*Math.sin(a))<=m.width/2&&
      Math.abs(dx*Math.sin(a)+dz*Math.cos(a))<=m.depth/2;
  });
}

// Keep both poses in the draft only. Switching destinations or removing the pending
// installation must restore the empty station exactly as it was, including edits.
export function cancelPlacement(plan,item){
  const index=plan.items.indexOf(item);
  if(item.originalSlot)plan.items[index]=item.originalSlot;
  else plan.items.splice(index,1);
}

export function targetPlacement(d,plan,fromKey,stationId){
  const item=plan.items.find(i=>i.key===fromKey);
  if(!item?.installAssetId)throw Error('请重新选择设备。');
  if((item.originalSlot?targetKey(item):'')===stationId)return item.key;
  const fresh=item.newSlot||item;
  const target=stationId&&vacantStations(d,plan,item.modelId,item.equipmentTypeId).find(i=>targetKey(i)===stationId);
  if(stationId&&!target)throw Error('请选择当前车间内类型匹配的空闲工位。');
  cancelPlacement(plan,item);
  if(!target){
    plan.items.push(fresh);
    return fresh.key;
  }
  const originalSlot={...target};
  if(!target.placed)Object.assign(target,{x:item.x,z:item.z,angle:item.angle});
  Object.assign(target,{originalSlot,newSlot:fresh,installAssetId:item.installAssetId,
    equipmentTypeId:item.equipmentTypeId,modelId:item.modelId,placed:true,reserved:false});
  if(item.confirmStationType)target.confirmStationType=item.confirmStationType;
  if(item.confirmEquipmentTypeId)target.confirmEquipmentTypeId=item.confirmEquipmentTypeId;
  return target.key;
}
