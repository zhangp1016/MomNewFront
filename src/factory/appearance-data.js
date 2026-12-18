import {esc,icon,lookup} from './ui.js';
import {modelOf,roomPlan} from './floor-plan.js';

// A family is a compatibility rule. A shape only describes the geometry within that family.
export const families={lathe:'车床',mill:'铣削与加工中心',drill:'钻床',qc:'检验工位'};
export const descriptions={
  lathe:'全封闭 · 双移门',compact:'全封闭 · 短床身',flat:'开放式 · 长床身',
  mill:'立式 · 三轴',gantry:'双立柱 · 长工作台',drill:'立柱式 · 开放式',
  qc:'检验 · 测量台',rack:'分层收纳',cart:'移动周转',bench:'台面 · 抽屉'
};
export const shapeOf=m=>m?.shape||m?.type;
export const usesWholeModel=m=>!!m&&(m.custom||!['mill','lathe','qc'].includes(shapeOf(m)));
export const displayName=m=>m?.builtin&&shapeOf(m)==='lathe'?'标准数控车床':m?.builtin&&m.type==='qc'?'检验工作台':m?.name||'待选择';
export const appearanceSource=m=>!m?'待选择':m.builtin?'系统预置':m.custom?'企业自有':'自定义尺寸';
export const footprint=m=>Number(m.width).toFixed(2)+' × '+Number(m.depth).toFixed(2)+' m';
export const canConfigure=({can,d})=>can('resources.edit')&&can('models.read')&&d.factory.factoryWide;
export const canSync=({can,d})=>can('layout.edit')&&d.factory.areaFull;
export const appliedModel=(d,station)=>station&&modelOf(d,roomPlan(d,station.areaId)?.stations.find(i=>i.id===station.id)?.modelId);
export const intendedModel=(d,spec,asset)=>modelOf(d,asset?.appearanceId||spec.appearanceId);
export function assignmentLabel(spec,asset,applied){
  if(asset?.appearanceId)return '单机指定';
  if(!spec?.appearanceId)return '工位外观';
  return applied&&spec.appearanceId!==applied.id?'保留原版':'沿用规格';
}
export const compatible=(d,spec,asset,station)=>{
  const choice=intendedModel(d,spec,asset);
  return !choice||choice.type===station.type;
};
export function installations(d,r){
  return r.assets.filter(a=>a.active&&a.stationId).map(asset=>{
    const station=lookup(d.stations,asset.stationId);
    return {asset,station,model:appliedModel(d,station)};
  }).filter(i=>i.station?.active);
}
export function familyHint(d,r){
  const installed=[...new Set(installations(d,r).map(i=>i.station.type))];
  const selected=intendedModel(d,r);
  if(installed.length===1)return {type:installed[0],fixed:true};
  if(installed.length>1)return {mixed:true};
  if(selected)return {type:selected.type};
  const label=[r.name,r.specification].join(' ');
  if(/车床|车削|车铣|lathe|turning/i.test(label))return {type:'lathe'};
  if(/钻床|钻孔|drill/i.test(label))return {type:'drill'};
  if(/检验|测量台|质检|三坐标/i.test(label))return {type:'qc'};
  if(/加工中心|铣床|铣削|龙门|立加|VMC|mill/i.test(label))return {type:'mill'};
  return {};
}
export function presets(d){
  const order=Object.keys(descriptions);
  return (d.sceneModels||[]).filter(m=>m.builtin&&m.active)
    .sort((a,b)=>order.indexOf(shapeOf(a))-order.indexOf(shapeOf(b)));
}
export function recommendation(d,r){
  if(r.type!=='machine')return;
  const {type}=familyHint(d,r);
  return presets(d).find(m=>m.type===type);
}
export function thumbnail(m,alt=''){
  const shape=shapeOf(m);
  if(m?.custom||!Object.hasOwn(descriptions,shape))return icon(m?.custom?'product':'layers');
  const url=new URL(`../assets/presets/${shape}.webp`,import.meta.url);
  return `<img class="rs-thumb" draggable="false" src="${url.href}" alt="${esc(alt)}">`;
}
export function modelLabel(m){
  return [displayName(m),m?.version].filter(Boolean).join(' · ');
}
