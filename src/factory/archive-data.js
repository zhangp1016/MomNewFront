import {lookup,fileTypes} from './ui.js';
import {effectiveVersions,orderLines} from './order-book.js';

// File identity, operation identity and the production lot travel together. Never
// infer applicability from a filename, the newest upload, or a station code.
export const opCode=(step,i)=>step.code||'OP'+(i+1)*10;
export function sortRoutes(routes){
  return [...routes].sort((a,b)=>(b.decisions?.at(-1)?.at||'').localeCompare(a.decisions?.at(-1)?.at||'')||
    b.version.localeCompare(a.version,undefined,{numeric:true}));
}
// Unchanged references may be kept. Carrying a program or inspection instruction
// into a different setup needs a reason for review, independently of the filename.
export function reuseIndex(versions){
  const refs=new Map();
  for(const v of versions.filter(v=>['published','archived'].includes(v.state))){
    v.operations.forEach((op,i)=>{
      for(const id of [...(v.commonFileIds||[]),...(op.fileIds||[])]){
        if(!refs.has(id))refs.set(id,new Set());
        refs.get(id).add(contextKey(v.drawing,opCode(op,i),op.stationId));
      }
    });
  }
  return refs;
}
const contextKey=(drawing,code,station)=>JSON.stringify([drawing,code.toLowerCase(),station]);
export function reusedFiles(refs,files,drawing,code,station){
  const key=contextKey(drawing,code,station);
  return files.filter(f=>['program','inspection'].includes(f.kind)&&refs.has(f.id)&&!refs.get(f.id).has(key));
}
export function requiredGaps(v,files,versions=[]){
  if(v.restrictedFiles)return [];
  const prior=reuseIndex(versions);
  const byId=new Map(files.map(f=>[f.id,f]));
  return [...new Set(v.operations.flatMap((op,i)=>{
    const selected=[...(v.commonFileIds||[]),...(op.fileIds||[])].map(id=>byId.get(id)).filter(Boolean);
    const found=new Set(selected.map(f=>f.kind));
    const missing=(op.requiredTypes||[]).filter(k=>!found.has(k));
    const code=opCode(op,i);
    const issues=[];
    if(missing.length)issues.push(code+' 缺少'+missing.map(k=>fileTypes[k]).join('、'));
    if(selected.some(f=>f.kind==='drawing'&&f.version!==v.drawing))issues.push('图纸原件与标注图版不符');
    if(!op.reuseNote&&reusedFiles(prior,selected,v.drawing,code,op.stationId).length)issues.push(code+' 需确认沿用依据');
    return issues;
  }))];
}
export function scopeFiles(product,v){
  const byId=new Map(product.files.map(f=>[f.id,f]));
  const common=(v.commonFileIds||[]).map(id=>byId.get(id)).filter(f=>f&&f.kind!=='program');
  const steps=v.operations.map((op,i)=>({op,code:opCode(op,i),files:(op.fileIds||[]).map(id=>byId.get(id)).filter(Boolean)}));
  const ids=new Set([...common,...steps.flatMap(s=>s.files)]);
  const files=[...ids];
  const drawing=files.find(f=>f.kind==='drawing'&&f.version===v.drawing);
  return {common,steps,files,drawing};
}
export function productLots(d,p){
  return orderLines(d,p).flatMap(({order,line})=>line.batches.map(b=>({order,line,b})));
}
export function lockedRoute(versions,b){
  if(!b?.versionId||!b.packageId||b.inspectionOnly)return null;
  const v=lookup(versions,b.versionId);
  if(!v||!['published','archived'].includes(v.state)||b.packageId!==v.packageId||
    (b.packageCode&&b.packageCode!==v.version)||(b.drawing&&b.drawing!==v.drawing))return null;
  return v;
}
export function archiveBasis(d,p,choice=''){
  const versions=sortRoutes((d.versions||[]).filter(v=>v.productId===p.id));
  const ready=sortRoutes(effectiveVersions(d,p.id));
  const lots=productLots(d,p);
  const lot=lots.find(({b})=>'batch:'+b.id===choice);
  // A reference that became unavailable must never silently show another revision.
  const route=lot?lockedRoute(versions,lot.b):
    choice?versions.find(v=>'version:'+v.id===choice||('new:'+v.id===choice&&ready.includes(v))):
      ready.length===1?ready[0]:null;
  const current=!choice||choice.startsWith('new:');
  const valid=!!route;
  const options=[
    ...(ready.length>1?[['','请选择新批工艺'],...ready.map(v=>['new:'+v.id,'新批 · 图纸 '+v.drawing+' / 工艺 '+v.version])]:[['','新批适用']]),
    ...lots.map(({b,order})=>['batch:'+b.id,order.orderNo+' · '+b.batchNo+' · '+b.quantity+' 件']),
    ...versions.map(v=>['version:'+v.id,'查阅 · 图纸 '+v.drawing+' / 工艺 '+v.version])
  ];
  if(choice&&!options.some(([k])=>k===choice))options.push([choice,valid?'新批 · 工艺 '+route.version:'原选择不可用']);
  return {versions,ready,lots,lot,choice,options,current,route:valid?route:null,
    ...(valid?scopeFiles(p,route):{files:[],steps:[],common:[],drawing:null})};
}
export function fileUsage(versions){
  const refs=new Map();
  const add=(id,ref)=>{if(!refs.has(id))refs.set(id,[]);refs.get(id).push(ref);};
  for(const v of versions){
    for(const id of v.commonFileIds||[])add(id,{v,scope:'共用'});
    v.operations.forEach((op,i)=>{for(const id of op.fileIds||[])add(id,{v,scope:opCode(op,i)+' '+op.name,op});});
  }
  return refs;
}
// A single original can appear in a current version, a pending version and a past lot.
export function referenceState(v,ready){
  return ready.includes(v)?'current':['published','archived'].includes(v.state)?'history':'pending';
}
export function matchesReference(filter,uses,ready){
  if(filter==='all')return true;
  if(filter==='loose')return !uses?.length;
  if(filter==='linked')return !!uses?.length;
  return !!uses?.some(({v})=>referenceState(v,ready)===filter);
}
export function docTitle(file,compact=false){
  if(file.kind==='program')return file.name.match(/(?:^|[^a-z0-9])(O\d{2,})(?:[^a-z0-9]|$)/i)?.[1].toUpperCase()||file.name;
  return ({route:'工艺路线卡',drawing:'零件图',process:compact?'工艺文件':'工序工艺文件',part:'零件模型',inspection:'检验资料'})[file.kind]||fileTypes[file.kind]||file.name;
}
export const firstFile=set=>set.drawing||set.files.find(f=>f.kind==='route')||set.files[0];
export const archiveState=(s,p)=>s.archive?.product===p.id?s.archive:{product:p.id};
export const newArchive=(product,basis='',file='')=>({product,basis,file});
