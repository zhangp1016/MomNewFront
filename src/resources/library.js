import {audit,byId,ensure,required,uid} from '../engineering/documents.js';

export const groups={
  machine:{name:'制造设备',icon:'machine',unit:'台',fields:{capability:'加工能力与行程',control:'控制系统'}},
  fixture:{name:'工装夹具',icon:'wrench',unit:'套',fields:{drawing:'图号与版次',datum:'定位基准及适用范围'}},
  tool:{name:'刀具与刀柄',icon:'sliders',unit:'套',fields:{holder:'刀柄与装配版本',cutting:'切削部与伸出量'}},
  material:{name:'材料与毛坯',icon:'layers',unit:'件',fields:{grade:'牌号与标准',supply:'供货状态与规格'}},
  gauge:{name:'检测与量具',icon:'shield',unit:'件',fields:{range:'量程',precision:'精度或分辨力'}}
};
export const modes={serial:'逐件追溯',lot:'按批管理',stock:'按数量管理'};
export const assetsOf=(state,id)=>state.assets.filter(a=>a.resourceId===id);
export const configOf=(state,id)=>state.configurations.findLast(c=>c.assetId===id);
export const specs=(state,type)=>state.resources.filter(s=>!s.disabled&&s.type===type);
export const usesOf=orders=>orders.flatMap(order=>(order.items??[]).flatMap(item=>
  (item.batches??[]).flatMap(batch=>(batch.uses??[]).map(use=>({...use,orderId:order.id,batchId:batch.id,number:batch.number,product:item.name})))));
export function onHand(asset,uses){
  return asset.quantity==null?null:+(asset.quantity-uses.filter(u=>u.assetId===asset.id&&u.consumed)
    .reduce((sum,u)=>sum+u.quantity,0)).toFixed(6);
}

function dateValue(value){
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
export function localDate(value=new Date()){
  return new Date(value.getTime()-value.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
export function calibrationAt(state,id,day){
  if(!dateValue(day))return {reason:'测量日期无效'};
  const record=state.calibrations.filter(c=>c.assetId===id&&c.from<=day)
    .sort((a,b)=>a.from.localeCompare(b.from)).at(-1);
  const reason=!record?'缺少校准记录':record.to<day?'校准已过期':!record.pass?'校准未通过':!record.certificate?'缺少校准证书':'';
  return {record,reason};
}
export function availability(state,asset,uses,day=localDate()){
  const spec=byId(state.resources,asset.resourceId);
  const active=uses.find(u=>u.assetId===asset.id&&!u.endedAt&&!u.consumed);
  const balance=onHand(asset,uses);
  if(asset.disabled||spec?.disabled||!spec)return {label:'已停用',tone:'muted',active,balance};
  if(spec.mode!=='serial'){
    if(balance===null)return {label:'数量待确认',tone:'warn',balance};
    if(balance<=0)return {label:'已用完',tone:'muted',balance};
    return {label:'可用 '+balance+' '+spec.unit,tone:'ok',balance};
  }
  if(active)return {label:'占用 · '+active.orderId,tone:'info',active};
  if(spec.type==='gauge'){
    const {reason}=calibrationAt(state,asset.id,day);
    if(reason)return {label:reason,tone:'warn'};
  }
  if(spec.type==='machine'&&!asset.station)return {label:'未关联工位',tone:'warn'};
  return {label:'可用',tone:'ok'};
}

function recordEvent(state,action,resourceId,assetId,person,note='',previous){
  state.events.push({id:uid('resource'),action,resourceId,assetId,...audit(person),note,previous});
}
export function saveSpec(state,id,fields,person){
  const spec=id&&byId(state.resources,id);
  const type=spec?.type||fields.type;
  ensure(Object.hasOwn(groups,type)&&(!id||spec),'请选择有效的资源分类。');
  const mode=spec?.mode||(type==='material'?'lot':type==='tool'&&fields.mode==='stock'?'stock':'serial');
  const code=required(fields.code,'规格编号').toUpperCase();
  ensure(!state.resources.some(r=>r.code===code&&r.id!==id),'该规格编号已存在。');
  const properties=Object.fromEntries(Object.entries(groups[type].fields).map(([key,label])=>[key,required(fields[key],label)]));
  const result={...spec,id:id||uid('spec'),code,type,mode,properties,name:required(fields.name,'规格名称'),
    unit:spec?.unit||fields.unit?.trim()||groups[type].unit,source:required(fields.source,'规格来源'),...audit(person)};
  if(id)state.resources[state.resources.indexOf(spec)]=result;
  else state.resources.push(result);
  recordEvent(state,id?'修改规格':'建立规格',result.id,null,person,result.code,spec||null);
  return result;
}
export function saveAsset(state,specId,id,fields,person,machines,uses){
  const spec=byId(state.resources,specId);
  const old=id&&byId(state.assets,id);
  ensure(spec&&!spec.disabled&&(!id||old?.resourceId===spec.id),'规格已停用或实物已变化。');
  const code=required(fields.code,'编号').toUpperCase();
  ensure(!state.assets.some(a=>a.code===code&&a.id!==id),'实物或批号已存在。');
  const quantity=spec.mode==='serial'||!String(fields.quantity??'').trim()?null:Number(fields.quantity);
  ensure(quantity==null||Number.isFinite(quantity)&&quantity>=0,'请填写有效数量。');
  const station=['machine','gauge'].includes(spec.type)?fields.station||'':'';
  ensure(!station||byId(machines,station)||old?.station===station,'找不到该工位。');
  if(station&&spec.type==='machine')ensure(!state.assets.some(a=>a.resourceId&&a.id!==id&&a.station===station&&!a.disabled&&
    byId(state.resources,a.resourceId)?.type==='machine'),'该工位已关联其他设备，请先解除关联。');
  const result={...old,id:id||uid('asset'),resourceId:specId,code,location:required(fields.location,'存放位置'),station,quantity,
    certificate:fields.certificate?.trim()||'',source:required(fields.source,'来源'),...audit(person)};
  if(id){
    const related=uses.filter(u=>u.assetId===id);
    if(related.some(u=>!u.endedAt&&!u.consumed))ensure(old.station===station&&old.code===code,'占用期间不能更改工位或实物编号。');
    if(related.some(u=>u.consumed))ensure(quantity!==null&&onHand(result,related)>=0,'批次登记总量不能少于已领用数量。');
    state.assets[state.assets.indexOf(old)]=result;
  }else state.assets.push(result);
  if(spec.type==='machine'){
    const version=required(fields.configVersion,'实机配置版本');
    const details=required(fields.config,'配置与控制系统');
    const existing=configOf(state,result.id);
    if(!existing||version!==existing.version||details!==existing.details){
      ensure(!state.configurations.some(c=>c.assetId===result.id&&c.version===version),'实机配置变更需使用新的版本号。');
      ensure(!uses.some(u=>u.assetId===id&&!u.endedAt),'设备占用中，请先归还再改配置。');
      state.configurations.push({id:uid('config'),assetId:result.id,version,details,...audit(person)});
    }
  }
  recordEvent(state,id?'更新实物或批次':'登记实物或批次',specId,result.id,person,code,old||null);
  return result;
}
export function toggleResource(state,id,note,person,uses){
  const asset=byId(state.assets,id);
  const spec=byId(state.resources,asset?.resourceId||id);
  ensure(spec,'资源不存在。');
  const row=asset||spec;
  if(row.disabled&&spec.type==='machine'){
    const active=state.assets.filter(a=>a.station&&(a===row||!a.disabled)&&
      byId(state.resources,a.resourceId)?.type==='machine');
    ensure(new Set(active.map(a=>a.station)).size===active.length,'工位已绑定其他实机，请先核对工位。');
  }
  if(!row.disabled)ensure(!uses.some(u=>(asset?u.assetId===id:u.resourceId===id)&&!u.endedAt&&!u.consumed),'资源仍在占用中，请先变更或归还。');
  row.disabled=!row.disabled;
  recordEvent(state,row.disabled?'停用':'恢复',spec.id,asset?.id,person,required(note,'原因'));
  return spec;
}
export function calibrate(state,assetId,fields,person){
  const asset=byId(state.assets,assetId);
  ensure(asset&&byId(state.resources,asset.resourceId)?.type==='gauge','请选择实际量具。');
  const {from,to,verdict}=fields;
  ensure(dateValue(from)&&dateValue(to)&&from<=to,'校准生效和截止日期无效。');
  ensure(['pass','fail'].includes(verdict),'请选择校准结论。');
  const certificate=required(fields.certificate,'证书或报告编号');
  ensure(!state.calibrations.some(c=>c.assetId===assetId&&c.certificate===certificate),'该量具已登记此证书。');
  const record={id:uid('cal'),assetId,from,to,certificate,pass:verdict==='pass',...audit(person)};
  state.calibrations.push(record);
  recordEvent(state,'登记校准',asset.resourceId,assetId,person,certificate);
  return record;
}


export function registerModel(state,id,fields,person){
  const spec=byId(state.resources,id);
  ensure(spec&&!spec.disabled,'请先选择有效规格。');
  const version=required(fields.version,'模型修订');
  const {purpose,units}=fields;
  ensure(['display','engineering'].includes(purpose)&&['m','mm'].includes(units),'模型用途或单位不正确。');
  ensure(!state.models.some(m=>m.resourceId===id&&m.purpose===purpose&&m.version===version),'同用途模型修订不能重复。');
  let parameters;
  try{parameters=JSON.parse(fields.parameters);}catch{throw new Error('请核对参数的 JSON 格式。');}
  ensure(parameters&&typeof parameters==='object'&&!Array.isArray(parameters)&&Object.keys(parameters).length,'请填写几何参数或受控文件引用。');
  const model={id:uid('model'),resourceId:id,name:required(fields.name,'模型名称'),purpose,version,units,parameters,
    source:required(fields.source,'来源'),license:required(fields.license,'授权范围'),...audit(person)};
  state.models.push(model);
  recordEvent(state,'登记模型修订',id,null,person,model.name+' · '+version);
  return model;
}
export function revokeModel(state,id,note,person){
  const m=byId(state.models,id);
  ensure(m&&!m.revoked,'该模型已不可用。');
  m.reason=required(note,'撤销原因');
  m.revoked=audit(person);
  recordEvent(state,'撤销模型修订',m.resourceId,null,person,m.name+' · '+m.version+' · '+m.reason);
  return m;
}
