import {ApiError} from './http.js';
import {ensure,detail,id,string,count,records,stationId,enumeration,optional,instant,object} from './contracts.js';

// Extension grants are opt-in. A legacy /me never starts a new request.
export const scopeGrants={
  resources:'resources.read',model:'models.read',productFiles:'engineering.read',package:'packages.read',
  setups:'setups.read',setupInput:'manifests.read',archive:'manifests.read',usage:'snapshots.read'
};
export const resourceTypes={machine:'制造设备',gauge:'检测与量具',fixture:'工装夹具',toolAssembly:'刀具与刀柄',material:'材料与毛坯'};
const purposes={engineering:'通用工程',cam:'CAM 编程','nc-simulation':'加工仿真',display:'仅展示'};
const proof={unverified:'待验证',verified:'已验证',stale:'待复核',revoked:'已撤销',failed:'未通过'};
const states={published:'已发布',disabled:'已禁用',superseded:'已替代',draft:'编制中',pending:'待核对'};
const fileKinds={drawing:'客户图纸',route:'结构化工艺卡',program:'加工程序',inspection:'检验规范',fixture:'装夹示意',part:'零件模型',process:'工艺资料'};
const digest=value=>{ensure(/^[0-9a-f]{64}$/.test(string(value)));return value;};
const amount=value=>{ensure(Number.isFinite(value)&&value>=0);return value;};
const grants=(p,kind)=>p.grants.includes(scopeGrants[kind]);
function file(f,person){
  const record={id:id(f.id),kind:enumeration(fileKinds,f.kind),version:string(f.version),operationId:optional(f.operationId,id)};
  if(!person.grants.includes('documents.read')||f.permitted!==true)return {...record,restricted:true};
  return {...record,name:string(f.name),fileId:id(f.fileId),sha256:digest(f.sha256),size:count(f.size)};
}
function modelRef(m){
  return {id:id(m.id),version:string(m.version),purpose:enumeration(purposes,m.purpose),
    status:enumeration(proof,m.validation),target:optional(m.target)};
}
export function resource(row,person){
  return {id:id(row.id),code:string(row.code),name:string(row.name),type:enumeration(resourceTypes,row.type),unit:string(row.unit),
    assets:records(row.assets,a=>({id:id(a.id),code:string(a.code),stationId:optional(a.stationId,v=>stationId(v,person)),
      available:optional(a.available,amount),source:string(a.source),status:enumeration({available:'可用',unconfirmed:'待核实',disabled:'已停用',inUse:'占用中'},a.state)})),
    models:grants(person,'model')?records(row.models,modelRef):[]};
}
function model(row){
  return {...modelRef(row),resourceId:id(row.resourceId),unit:enumeration({mm:'毫米',m:'米'},row.unit),
    source:string(row.source),license:string(row.license),sha256:digest(row.sha256)};
}
function productFiles(row,person){
  return {id:id(row.id),relations:records(row.relations,r=>({id:id(r.id),customer:string(r.customer),
    drawingNo:string(r.drawingNo),partNo:optional(r.partNo)})),packages:grants(person,'package')?records(row.packages,r=>({
      id:id(r.id),code:string(r.code),drawing:string(r.drawing),route:string(r.route),state:enumeration(states,r.state)})):[],
    files:records(row.revisions,f=>file(f,person))};
}
function packet(row,person){
  return {id:id(row.id),productId:id(row.productId),code:string(row.code),drawing:string(row.drawing),route:string(row.route),
    state:enumeration(states,row.state),publishedAt:instant(row.publishedAt),scope:string(row.scope),
    files:records(row.revisions,r=>file(r,person)),batches:person.grants.includes('orders.detail')?records(row.batches,b=>({
      id:id(b.id),orderId:id(b.orderId),batchNo:string(b.batchNo),quantity:count(b.quantity)})):[]};
}
function setups(row,person){
  return {id:id(row.id),processVersionId:id(row.processVersionId),stationId:stationId(row.stationId,person),
    setups:records(row.setups,s=>({id:id(s.id),name:string(s.name),version:string(s.version),camTarget:optional(s.camTarget),
      simulationTarget:optional(s.simulationTarget),engineeringTarget:optional(s.engineeringTarget),status:enumeration(proof,s.validation),reason:optional(s.reason)}))};
}
function input(row,person){
  const sim=row.purpose==='nc-simulation';
  ensure(sim||row.purpose==='cam'||row.purpose==='engineering');
  const machine=object(row.machine);
  const files=records(row.revisions,r=>file(r,person));
  if(sim){
    id(row.programRevisionId);id(row.controllerProfileVersionId);
    ensure(files.some(f=>f.id===row.programRevisionId&&f.kind===fileKinds.program));
    ensure(row.tools?.length>0);
  }
  return {id:id(row.id),setupId:id(row.setupRevisionId),operationId:id(row.operationId),processVersionId:id(row.processVersionId),
    purpose:row.purpose,label:purposes[row.purpose],target:string(row.target),digest:digest(row.digest),
    stationId:stationId(machine.stationId,person),machineId:id(machine.assetId),configId:id(machine.configRevisionId),
    modelId:id(machine.modelVersionId),stockId:id(row.stockVersionId),partId:id(row.partVersionId),
    controllerId:sim?id(row.controllerProfileVersionId):null,files,
    tools:records(row.tools,t=>({id:id(t.id),assemblyId:id(t.assemblyVersionId),slot:sim?string(t.slot):null})),
    fixtures:records(row.fixtures,f=>({id:id(f.id),modelId:id(f.modelVersionId)})),
    status:enumeration(proof,row.validation),reason:optional(row.reason)};
}
function snapshot(row,person){
  return {id:id(row.id),stationId:stationId(row.stationId,person),batchId:id(row.batchId),operationId:id(row.operationId),
    packageId:grants(person,'package')?optional(row.packageId,id):null,
    manifestId:grants(person,'archive')?optional(row.manifestId,id):null,
    requirements:records(row.requirements,r=>({id:id(r.id),resourceId:id(r.resourceId),code:string(r.code)})),
    uses:records(row.uses,u=>{
      const started=instant(u.startedAt),ended=optional(u.endedAt,instant);
      ensure(!ended||Date.parse(ended)>=Date.parse(started));
      return {id:id(u.id),resourceId:id(u.resourceId),code:string(u.assetCode),started,ended,
        quantity:amount(u.quantity),unit:string(u.unit),reason:string(u.reason),source:string(u.source)};
    })};
}

// Compound selectors remain distinct URL segments. Never use a server-provided URL.
export const engineeringReads={
  productFiles:{parts:key=>['products',key,'engineering'],parse:productFiles},
  package:{parts:key=>['packages',key],parse:packet},
  model:{compound:2,parts:(key,parent)=>['resources',parent,'model-versions',key],parse:model,parent:'resourceId'},
  setups:{compound:2,parts:(key,parent)=>['process-versions',parent,'operations',key,'setups'],parse:setups,parent:'processVersionId'},
  usage:{parts:key=>['tasks',key,'resource-snapshots'],parse:snapshot},
  archive:{parts:key=>['manifests',key],parse:input},
  setupInput:{compound:3,parts:key=>['setup-revisions',key,'manifest'],parse:input}
};
export async function readEngineering(read,scope,kind,selector,person,signal){
  if(!Object.hasOwn(engineeringReads,kind)||!grants(person,kind))throw new ApiError('forbidden');
  const def=engineeringReads[kind];
  let keys=[selector];
  if(def.compound){
    try{keys=JSON.parse(selector);}catch{throw new ApiError('format');}
    ensure(Array.isArray(keys)&&keys.length===def.compound);
  }
  keys.forEach(id);
  const [key,parent,target]=keys;
  if(kind==='setupInput')ensure(['cam','nc-simulation','engineering'].includes(parent));
  const query=kind==='setupInput'?{purpose:parent,target}:{};
  const data=await read([...scope,...def.parts(key,parent)],{signal,query});
  const result=detail(data,person,kind==='setupInput'?data?.item?.id:key,def.parse);
  if(def.parent)ensure(result.item[def.parent]===parent);
  if(kind==='setupInput')ensure(result.item.setupId===key&&result.item.purpose===parent&&result.item.target===target);
  return result;
}
