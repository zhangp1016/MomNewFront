import {canInArea,fullArea} from './areas.js';
import {manualStation,matchesType,profile} from './type-data.js';
// The resource catalogue owns dimensions and appearance. Only references and poses are saved.
export const deviceKind=kind=>['mill','lathe','drill','qc','manual'].includes(kind);
export const defaultRoom={width:24,depth:22,walls:['left','back','right'],markings:true};
export const modelTypes={mill:'铣削与加工中心',lathe:'车床',drill:'立式钻床',qc:'检验工位',manual:'人工作业工位',facility:'辅助设施',rack:'物料货架',cart:'周转料车',bench:'工具工作台'};
export const roomPlan=(d,areaId)=>d.layouts?.find(p=>p.areaId===areaId);
export const modelOf=(d,id)=>d.sceneModels?.find(m=>m.id===id);
export const stationPose=(d,st)=>roomPlan(d,st.areaId)?.stations.find(p=>p.id===st.id);

// Render a suggested silhouette inside the saved bay. Planning, collision checks and
// planCommand always use the real modelId until an explicit appearance sync.
export function displayModel(d,item){
  const base=modelOf(d,item?.modelId);
  const hint=d.stationPreviews?.[item?.stationId||item?.id];
  if(!base||!hint||hint.baseId!==base.id||item.reserved||item.installAssetId||item.device===false)return base;
  const preview=modelOf(d,hint.modelId);
  return preview?{...preview,width:base.width,depth:base.depth,provisional:true,baseId:base.id}:base;
}

// The floor model still supplies a footprint when a station is vacant. The
// workspace reports actual installation even for roles without ledger access.
export function vacantStation(d,st,pose){
  if(manualStation(st))return false;
  if(st.machineInstalled!=null)return !st.machineInstalled;
  // Older workspaces have only explicit reservations and the visible ledger.
  if((pose??stationPose(d,st))?.reserved)return true;
  return Array.isArray(d.resources)&&!d.resources.some(r=>r.type==='machine'&&
    r.assets.some(a=>a.active&&a.stationId===st.id));
}
export const canMonitor=(d,st)=>!!st?.active&&st.type!=='manual'&&!vacantStation(d,st);
export const canDesign=(ctx,id=ctx.sceneArea)=>canInArea(ctx,id,'layout.edit')&&fullArea(ctx.d,id)&&ctx.d.layouts?.length>0;

// An unrelated task report can advance the factory revision mid-drag. Retry only
// when the workshop, existing positions and every referenced model are identical.
export function unchangedLayout(before,after,command){
  const area=command.areaId;
  const refs=new Set([...command.stations,...command.fixtures].map(i=>i.modelId));
  const installs=command.stations.filter(p=>p.installAssetId);
  const assets=new Set(installs.map(p=>p.installAssetId)),targets=new Set(installs.map(p=>p.id).filter(Boolean));
  const inputs=d=>{
    const layout=roomPlan(d,area);
    if(!layout)return null;
    const entities=d.stations.filter(s=>s.active&&s.areaId===area)
      .map(s=>[s.id,s.type,s.stationProfileId,s.name,s.code,s.machineInstalled]).sort(([a],[b])=>a.localeCompare(b));
    const bindings=installs.length?(d.resources||[]).filter(r=>r.type==='machine').flatMap(r=>
      r.assets.filter(a=>assets.has(a.id)||targets.has(a.stationId)).map(a=>
        [r.id,r.active,r.stationType,r.equipmentTypeId,r.appearanceId,a.id,a.code,a.active,a.areaId,a.location,a.stationId,a.state,a.appearanceId])):[];
    return JSON.stringify([layout.revision,layout.room,layout.stations,layout.fixtures,bindings,d.typeCatalog,
      d.areas.find(a=>a.id===area)?.active,entities,d.sceneModels.filter(m=>refs.has(m.id))]);
  };
  return !!roomPlan(after,area)&&inputs(before)===inputs(after);
}

export function buildPlan(d,areaId,snapshot=roomPlan(d,areaId)){
  const stations=d.stations.filter(st=>st.areaId===areaId&&st.active);
  const known=new Map(stations.map(st=>[st.id,st]));
  const models=new Map(d.sceneModels.map(m=>[m.id,m]));
  if(!snapshot||snapshot.stations.length!==known.size||new Set(snapshot.stations.map(s=>s.id)).size!==known.size)
    throw Error('工位清单已变化，请使用当前布局。');
  const items=[...snapshot.stations.map(p=>{
    const st=known.get(p.id),model=models.get(p.modelId);
    if(!st||!model?.active||st.type!==model.type)throw Error('工位或展示模型已经变化，无法直接恢复此版本。');
    return {...p,reserved:vacantStation(d,st,p),key:st.id,stationId:st.id,stationProfileId:st.stationProfileId,code:st.code,name:st.name,device:true};
  }),...snapshot.fixtures.map(f=>{
    if(!models.get(f.modelId)?.active)throw Error('此版本包含已停用的设施模型，请先在资源库启用。');
    return {...f,key:'f-'+f.id,device:false,placed:true};
  })];
  return {room:structuredClone(snapshot.room),items};
}

// A historical plan can move current stations, but may never recreate or retire business records.
export function restorePlan(d,areaId,snapshot){
  const current=roomPlan(d,areaId);
  const pinned=new Set((d.resources||[]).filter(r=>r.type==='machine').flatMap(r=>
    r.assets.filter(a=>a.active&&a.stationId).map(a=>a.stationId)));
  const old=new Map(snapshot.stations.map(i=>[i.id,i]));
  let pending=0,skipped=old.size;
  const stations=current.stations.map(st=>{
    const prev=old.get(st.id);
    if(prev){
      skipped--;
      const {id,modelId,placed,x,z,angle}=prev;
      if(!placed)return {...st,placed:false};
      return {...st,id,modelId:pinned.has(id)||st.reserved?st.modelId:modelId,placed,x,z,angle};
    }
    pending++;
    return {...st,placed:false};
  });
  return {pending,skipped,plan:buildPlan(d,areaId,{...snapshot,stations})};
}

export function sceneItems(d,plan,invalid=new Map()){
  return plan.items.filter(i=>i.placed).map(i=>{
    const m=displayModel(d,i);
    return {id:i.key,label:i.code||i.name,name:i.name,device:i.device,kind:m.type,type:m.type,
      reserved:!!i.reserved,pending:!!i.installAssetId,
      modelId:m.id,modelWidth:m.width,modelDepth:m.depth,fileId:m.fileId,custom:m.custom,shape:m.shape,front:m.front,
      x:i.x,z:i.z,angle:i.angle,invalid:invalid.has(i.key)};
  });
}

export function planCommand(areaId,plan){
  const position=({modelId,x,z,angle})=>({modelId,x,z,angle});
  return {kind:'layout.save',areaId,room:plan.room,
    stations:plan.items.filter(i=>i.device).map(i=>({...position(i),placed:i.placed,
      ...(i.installAssetId?{installAssetId:i.installAssetId}:i.reserved?{reserved:true}:{}),
      ...(i.installAssetId&&i.confirmStationType?{confirmStationType:i.confirmStationType}:{}),
      ...(i.installAssetId&&i.confirmEquipmentTypeId?{confirmEquipmentTypeId:i.confirmEquipmentTypeId}:{}),
      ...(!i.stationId&&i.stationProfileId?{stationProfileId:i.stationProfileId}:{}),
      ...(i.stationId?{id:i.stationId}:{code:i.code.trim(),name:i.name.trim()})})),
    fixtures:plan.items.filter(i=>!i.device).map(i=>({...position(i),id:i.id,name:i.name.trim()}))};
}

function box(i,m){
  const rad=i.angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
  return {...i,axes:[[c,-s,m.width/2],[s,c,m.depth/2]]};
}
const extent=(b,x,z)=>b.axes.reduce((sum,[u,v,r])=>sum+Math.abs(x*u+z*v)*r,0);
function touches(a,b){
  const dx=a.x-b.x,dz=a.z-b.z;
  if(a.device&&b.device&&dx*dx+dz*dz<4-1e-7)return true;
  return [...a.axes,...b.axes].every(([x,z])=>Math.abs(dx*x+dz*z)<extent(a,x,z)+extent(b,x,z)-1e-7);
}
const outside=(b,room)=>Math.abs(b.x)+extent(b,1,0)>room.width/2+1e-7||
  Math.abs(b.z)+extent(b,0,1)>room.depth/2+1e-7;
export function problems(d,plan){
  const errors=new Map(),boxes=[],codes=new Set(d.stations.map(s=>s.code)),assets=new Set();
  const set=(item,msg)=>{if(!errors.has(item.key))errors.set(item.key,msg);};
  const conflict=(item,other)=>{
    const name=other.code||other.name;
    if(item.installAssetId&&other.device){
      const type=modelOf(d,other.modelId).type;
      if(other.installAssetId)return name+' 已有待安装设备 · 占地冲突';
      if(d.typeCatalog&&item.equipmentTypeId){
        if(!matchesType(d,item.equipmentTypeId,other))return name+' 与设备类型不匹配 · 占地冲突';
      }else if(type!==modelOf(d,item.modelId).type)return name+' 为'+modelTypes[type]+'，类型不匹配 · 占地冲突';
    }
    return '与 '+name+' 占地冲突';
  };
  for(const item of plan.items){
    const model=modelOf(d,item.modelId);
    if(!item.name.trim())set(item,'请填写名称');
    if(!model?.active){set(item,'请更换已停用的模型');continue;}
    if(item.installAssetId){
      if(!item.placed||assets.has(item.installAssetId))set(item,'请检查设备的摆放和重复安装');
      if(d.typeCatalog&&!matchesType(d,item.equipmentTypeId,item))set(item,'设备与工位类型不匹配，请重新选择目标');
      assets.add(item.installAssetId);
    }
    if(!item.placed)continue;
    if(item.device&&!item.stationId){
      if(!item.code.trim())set(item,'请填写工位编号');
      if(codes.has(item.code.trim()))set(item,'工位编号重复');
      codes.add(item.code.trim());
    }
    const b=box(item,model);
    if(outside(b,plan.room))set(item,'超出车间边界');
    for(const other of boxes){
      if(!touches(b,other))continue;
      set(item,conflict(item,other));
      set(other,conflict(other,item));
    }
    boxes.push(b);
  }
  return errors;
}
export const round=(v,snap=false)=>Math.round(v*(snap?2:10))/(snap?2:10);
export function point({room},x,z,snap){
  const bound=(v,dim)=>round(Math.min(dim/2,Math.max(-dim/2,v)),snap);
  return {x:bound(x,room.width),z:bound(z,room.depth)};
}
export function freePosition(d,plan,item){
  const room=plan.room,m=modelOf(d,item.modelId);
  const b=box(item,m);
  const others=plan.items.filter(i=>i.placed&&i.key!==item.key).map(i=>box(i,modelOf(d,i.modelId)));
  // The floor texture has a 4.4 m aisle in the default 24 m room. Prefer its sides
  // for new machines, but keep the nearest valid position for crowded layouts.
  const half=extent(b,1,0),side=room.width*(2.2/24)+half+.25;
  const preferSide=item.installAssetId&&room.markings&&side+half<=room.width/2;
  let fallback=null;
  const fits=(x,z)=>{
    const next={...b,x,z};
    if(outside(next,room)||others.some(other=>touches(next,other)))return false;
    if(!preferSide||Math.abs(x)>=side)return true;
    fallback??={x,z};
    return false;
  };
  if(fits(item.x,item.z))return {x:item.x,z:item.z};
  // Try adjacent half-metre grid positions before moving to the other side of the room.
  const startX=round(item.x,true),startZ=round(item.z,true),max=Math.max(room.width,room.depth);
  for(let r=.5;r<=max;r+=.5){
    for(let n=-r;n<=r;n+=.5){
      for(const [dx,dz] of [[r,n],[-r,n],[n,r],[n,-r]]){
        if(fits(startX+dx,startZ+dz))return {x:startX+dx,z:startZ+dz};
      }
    }
  }
  return fallback;
}

export function newElement(d,plan,model,uid,source,areaId=d.factory?.areaId,slot){
  const device=deviceKind(model.type);
  const template=device&&(slot||profile(d,source?.stationProfileId||model.type));
  // Station codes are unique across the factory, even when the account sees only one workshop.
  const area=(d.factory?.multi||d.factory?.factoryWide===false)&&d.areas?.find(a=>a.id===areaId);
  const suffix=template?.prefix||({mill:'VMC',lathe:'CNC',drill:'DR',qc:'QC',manual:'OP'}[model.type]||'');
  const prefix=(area?.code?area.code.slice(0,33-suffix.length)+'-':'')+suffix;
  const used=new Set([...d.stations,...plan.items].flatMap(i=>[i.code,i.newSlot?.code]));
  let n=1;
  while(device&&used.has(prefix+'-'+String(n).padStart(3,'0')))n++;
  const serial=plan.items.filter(i=>i.modelId===model.id).length+1;
  return {key:(device?'n-':'f-')+uid,id:uid,device,modelId:model.id,placed:true,
    ...(template?{stationProfileId:template.id}:{}),
    code:device?prefix+'-'+String(n).padStart(3,'0'):undefined,
    name:device?(template?template.name+' '+String(n).padStart(3,'0'):source?.name||model.name):model.name+' '+serial,
    x:source?.x??0,z:source?.z??0,angle:source?.angle??0};
}

export function draftPlan(initial){
  let state=initial,group=null;
  const baseline=JSON.stringify(initial);
  const past=[],future=[];
  return {
    get value(){return state;},
    get dirty(){return JSON.stringify(state)!==baseline;},
    get canUndo(){return past.length>0;},
    get canRedo(){return future.length>0;},
    endGroup(){group=null;},
    change(fn,key=null){
      const next=structuredClone(state);
      fn(next);
      if(JSON.stringify(next)===JSON.stringify(state))return;
      if(!key||group!==key)past.push(state);
      group=key;
      if(past.length>60)past.shift();
      future.length=0;
      state=next;
    },
    undo(){group=null;if(past.length){future.push(state);state=past.pop();}},
    redo(){group=null;if(future.length){past.push(state);state=future.pop();}}
  };
}
