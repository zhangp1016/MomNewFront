import {audit,byId,documentFor,ensure,required,uid} from '../engineering/documents.js';
import {assetsOf,configOf} from './library.js';

export const setupIds=op=>op?.setupIds??(op?.setupId?[op.setupId]:[]);
export const setupRoles={machine:'机床',fixture:'夹具',tool:'组合刀具',material:'毛坯'};
export const purposes={cam:'CAM 编程','nc-simulation':'加工仿真'};
export const modelCandidates=(state,op,type)=>state.models.filter(m=>m.purpose==='engineering'&&m.units==='mm'&&!m.revoked&&
  op.requirements.some(r=>r.type===type&&r.resourceId===m.resourceId)&&!byId(state.resources,m.resourceId)?.disabled);
const algebra={lengthUnit:'mm',angleUnit:'degree',handedness:'right',matrix:'row-major',transform:'parentFromLocal',vectors:'column'};
export function rigid(x,y,z,angle=0){
  const a=angle*Math.PI/180;
  const c=+Math.cos(a).toFixed(12),s=+Math.sin(a).toFixed(12);
  return [c,-s,0,x,s,c,0,y,0,0,1,z,0,0,0,1];
}
function triple(value,label,positive=false){
  const parts=required(value,label).split(/[,，\s]+/);
  const a=parts.map(Number);
  ensure(parts.length===3&&parts.every(Boolean)&&a.every(n=>Number.isFinite(n)&&(!positive||n>0)),label+'需填写三个有效数值。');
  return a;
}
function finite(value,label,min=-Infinity){
  const number=Number(required(String(value??''),label));
  ensure(Number.isFinite(number)&&number>=min,label+'无效。');
  return number;
}
export function storeSetup(state,plan,op,fields,actor){
  ensure(['草稿','已退回'].includes(plan.status)&&plan.operations.includes(op)&&op.kind==='mill','当前仅支持可编辑的三轴铣削工序。');
  const ids=setupIds(op);
  const prior=fields.prior&&byId(state.setups,fields.prior);
  ensure(!fields.prior||prior&&ids.includes(prior.id),'装夹版本已变化，请重新打开。');
  const seriesId=prior?.seriesId||uid('SET');
  const number=prior?.number||ids.length+1;
  const refs=Object.entries(setupRoles).map(([type,name])=>{
    const model=byId(modelCandidates(state,op,type),fields[type]);
    ensure(model,'请选择'+name+'的毫米制工程模型。');
    const spec=byId(state.resources,model.resourceId);
    ensure(spec&&!(type==='tool'&&spec.mode!=='serial'),'请选择可追溯的组合刀具。');
    return {type,resourceId:spec.id,code:spec.code,modelVersionId:model.id,version:model.version};
  });
  const device=assetsOf(state,refs[0].resourceId).find(a=>a.station===op.machine&&!a.disabled);
  const config=device&&configOf(state,device.id);
  ensure(config,'请先绑定实际设备与配置。');
  const slot=fields.slot?.trim().toUpperCase()||'';
  ensure(!slot||/^T\d{1,4}$/.test(slot),'刀位请使用 T 加数字。');
  const offset=triple(fields.origin,'工件原点');
  const fixture=triple(fields.fixtureOrigin,'夹具位置');
  const angle=finite(fields.rotation,'夹具旋转角');
  const stock=triple(fields.stockSize,'毛坯尺寸',true);
  const part=triple(fields.partSize,'工件包络',true);
  ensure(part.every((n,i)=>n<=stock[i]),'工件包络不能超出毛坯尺寸。');
  const datum=required(fields.datum,'定位基准');
  const projection=finite(fields.extension,'刀具伸出量',0.001);
  const version='R'+(state.setups.filter(s=>s.seriesId===seriesId).length+1);
  const row={id:uid('SETREV'),seriesId,number,version,previousId:prior?.id||null,title:required(fields.title,'装夹名称'),
    planId:plan.id,processRevision:plan.revision+1,productId:plan.productId,drawingId:plan.drawingId,operationId:op.operationId,
    station:op.machine,models:refs,machineId:device.id,equipment:device.code,configId:config.id,
    configVersion:config.version,frame:required(fields.frame,'工件坐标系'),datum,offset,fixture,angle,slot,projection,stock,
    stockSource:required(fields.stockSource,'毛坯来源'),part,partVersion:required(fields.partVersion,'零件模型版本'),
    partSource:required(fields.partSource,'零件模型来源'),requireSimulation:!!fields.requireSimulation,
    cam:required(fields.cam,'编程软件及版本'),'nc-simulation':required(fields['nc-simulation'],'仿真软件及版本'),...audit(actor)};
  state.setups.push(row);
  op.setupIds=prior?ids.map(id=>id===prior.id?row.id:id):[...ids,row.id];
  op.setupId=op.setupIds[0];
  return row;
}
export function referencesChanged(state,plan,op,setup){
  if(!setup||!op||setup.operationId!==op.operationId||setup.productId!==plan.productId)return '装夹修订缺失或工序不匹配';
  if(plan.drawingId!==setup.drawingId)return '客户图版已变，请复核装夹';
  if(op.machine!==setup.station)return '工位已变，请复核装夹';
  const device=byId(state.assets,setup.machineId);
  if(!device||device.station!==op.machine||device.disabled||device.resourceId!==setup.models.find(m=>m.type==='machine')?.resourceId)return '装夹指定实机已不可用';
  if(configOf(state,device.id)?.id!==setup.configId)return '实机配置已变化，需复核装夹';
  for(const ref of setup.models){
    const model=byId(state.models,ref.modelVersionId);
    if(!model||model.revoked||model.resourceId!==ref.resourceId)return ref.code+' 模型已撤销或缺失，需复核';
    if(!modelCandidates(state,op,ref.type).includes(model))return ref.code+' 模型用途或工序规格已变化';
  }
  return '';
}
function fileRef(state,id,kind){
  const file=documentFor(state,id);
  ensure(file&&file.kind===kind,'缺少指定'+({program:'程序',drawing:'图版',fixture:'装夹图'})[kind]+'修订。');
  return {kind,id:file.fileId,revisionId:file.id,version:file.version,format:file.name.split('.').at(-1).toLowerCase(),
    size:file.size,sha256:file.sha256};
}
// Use only pinned IDs. Even after retirement the historical input can be read
// exactly as it was, accompanied by a separate applicability warning.
export function manifestInput(state,setup,op,purpose){
  ensure(Object.hasOwn(purposes,purpose),'不支持的清单用途。');
  ensure(setup&&op&&op.operationId===setup.operationId,'装夹与工序不匹配。');
  const simulation=purpose==='nc-simulation';
  const drawing=fileRef(state,setup.drawingId,'drawing');
  const program=simulation?fileRef(state,op.references.program,'program'):null;
  const configuration=byId(state.configurations,setup.configId);
  ensure(configuration?.assetId===setup.machineId,'缺少机床控制配置。');
  if(simulation)ensure(setup.slot,'仿真输入缺少刀位映射，请修订装夹。');
  const resources=setup.models.map(ref=>{
    const model=byId(state.models,ref.modelVersionId);
    ensure(model&&model.purpose==='engineering'&&model.units==='mm'&&model.resourceId===ref.resourceId,'工程模型不完整，请核对模型用途、版本和单位。');
    return {...ref,source:model.source,license:model.license,units:model.units,parameters:structuredClone(model.parameters)};
  });
  const ref=type=>resources.find(r=>r.type===type).modelVersionId;
  const frames=[
    {node:'fixture',parent:'table',matrix:rigid(...setup.fixture,setup.angle)},
    {node:'workpiece',parent:'fixture',matrix:rigid(...setup.offset)},
    {node:'stock',parent:'workpiece',matrix:rigid(0,0,0)},
    {node:'toolTip',parent:'holder',matrix:rigid(0,0,-setup.projection)}
  ];
  const input={schemaVersion:'1.0',purpose,target:setup[purpose],scope:'demo-reference',
    processVersionId:setup.planId,processRevision:setup.processRevision,operationId:setup.operationId,setupRevisionId:setup.id,
    machine:{assetId:setup.machineId,configRevisionId:setup.configId,modelVersionId:ref('machine')},
    fixtureModelVersionIds:[ref('fixture')],tools:[{assemblyVersionId:ref('tool'),projection:setup.projection,...(simulation?{slot:setup.slot}:{})}],
    part:{productId:setup.productId,drawingRevisionId:setup.drawingId,version:setup.partVersion,source:setup.partSource,envelope:setup.part},
    stock:{modelVersionId:ref('material'),size:setup.stock,source:setup.stockSource},
    coordinateSystem:{...algebra,offset:setup.frame,datum:setup.datum,frames},resources,
    files:[drawing,...(program?[program]:[])]};
  if(simulation)Object.assign(input,{ncFileId:program.id,programRevisionId:program.revisionId,
    controllerProfileVersionId:configuration.id,controller:configuration.details});
  return input;
}

export function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export async function manifest(state,setup,op,purpose){
  const input=manifestInput(state,setup,op,purpose);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(input)));
  const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  return {manifestId:'MF-'+digest,digest,...input};
}
export function comparison(state,plan,op,setup,purpose){
  const published=plan.packageId?byId(state.packages,plan.packageId):plan;
  const frozen=published?.setups?.find(s=>s.setupId===setup.id)?.checks;
  const active=state.checks.filter(c=>c.seriesId===setup.seriesId&&c.purpose===purpose);
  const last=frozen?active.findLast(c=>frozen.includes(c.id))||active.findLast(c=>c.setupId===setup.id&&c.at<=published.at):active.at(-1);
  const reason=referencesChanged(state,plan,op,setup);
  try{
    const input=manifestInput(state,setup,op,purpose);
    if(reason)return {last,reason,input};
    if(!last)return {reason:'尚无验证记录',input};
    if(last.setupId!==setup.id)return {last,reason:'装夹版本变化，待复核',input};
    if(last.target!==input.target)return {last,reason:'目标软件已变，待复核',input};
    if(last.programId!==input.programRevisionId)return {last,reason:'程序版本已变，待复核',input};
    if(last.input!==canonical(input))return {last,reason:'清单内容已变，待复核',input};
    return {last,reason:last.passed?'':'验证未通过',input,matched:true};
  }catch(error){return {last,reason:reason||error.message};}
}
export function recordCheck(state,plan,op,setup,packet,fields,person){
  ensure(['草稿','已退回'].includes(plan.status)&&setupIds(op).includes(setup.id),'请在当前装夹草稿上登记。');
  const {purpose,digest,manifestId,...body}=packet;
  const input=manifestInput(state,setup,op,purpose);
  ensure(!referencesChanged(state,plan,op,setup)&&canonical(input)===canonical({...body,purpose})&&
    manifestId==='MF-'+digest&&/^[0-9a-f]{64}$/.test(digest),'输入清单已变化，请重新核对。');
  ensure(['pass','fail'].includes(fields.verdict),'请选择验证结论。');
  const check={id:uid('CHECK'),seriesId:setup.seriesId,setupId:setup.id,operationId:op.operationId,
    purpose,target:input.target,input:canonical(input),digest,manifestId,programId:input.programRevisionId,
    passed:fields.verdict==='pass',report:required(fields.report,'报告编号或引用'),note:required(fields.note,'验证范围与依据'),
    ...audit(person)};
  state.checks.push(check);
  return check;
}
export function setupIssues(state,plan,op){
  return setupIds(op).flatMap(id=>{
    const setup=byId(state.setups,id);
    const issue=referencesChanged(state,plan,op,setup);
    if(issue)return [issue];
    if(setup.requireSimulation){
      const {reason}=comparison(state,plan,op,setup,'nc-simulation');
      if(reason)return [setup.title+' · 加工仿真 · '+reason];
    }
    return [];
  });
}
export function setupSnapshot(state,plan){
  return plan.operations.flatMap(op=>setupIds(op).map(id=>{
    const setup=byId(state.setups,id);
    const checks=Object.keys(purposes).flatMap(purpose=>{
      const proof=comparison(state,plan,op,setup,purpose);
      return proof.matched?[proof.last.id]:[];
    });
    return {setupId:id,operationId:op.operationId,checks,machineId:setup.machineId,configId:setup.configId,
      modelIds:setup.models.map(m=>m.modelVersionId),programId:op.references.program||null};
  }));
}
