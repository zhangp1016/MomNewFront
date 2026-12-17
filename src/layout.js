import { machines } from './data.js';
import { shopWorkers, managedStation, managedStationIds } from './shop-duty.js';
import { localStore, keys } from './services/local-store.js';
export const layoutKey=keys.layout;
export const types={mill:'立式加工中心',lathe:'数控车床',qc:'检验工位',rack:'物料货架',cart:'料车',bench:'工作台'};
const deviceTypes=['mill','lathe','qc'];
const originalMachines=machines.map(m=>({...m}));
const props=[
  ['RACK-01','rack',-10.5,-3.5,90],['RACK-02','rack',-10.5,2.9,90],['RACK-03','rack',10.5,-3.5,-90],['RACK-04','rack',10.5,2.9,-90],
  ['BENCH-01','bench',-10.5,7.8,90],['BENCH-02','bench',10.5,7.8,-90],['BENCH-03','bench',-2.5,-9.3],['BENCH-04','bench',2.5,-9.3],
  ['CART-01','cart',-6.9,9.1],['CART-02','cart',6.9,9.1]
];
export function defaultLayout(){
  return [...originalMachines.map(m=>({id:m.id,type:m.kind,name:m.name,x:m.x,z:m.z,angle:m.kind==='qc'?0:m.x<0?33:-13,device:true,model:''})),
    ...props.map(([id,type,x,z,angle=0])=>({id,type,name:types[type],x,z,angle,device:false,model:''}))];
}
export const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function place(item,x,z,angle=item.angle,snap=false){
  if(![x,z,angle].every(Number.isFinite))throw new Error('请输入有效坐标与角度。');
  const step=snap?.5:.1;
  return {...item,x:Math.round(clamp(x,-10.5,10.5)/step)*step,z:Math.round(clamp(z,-9.5,9.5)/step)*step,angle:Math.round(angle)%360};
}
export function normalizeLayout(value){
  if(!Array.isArray(value))return defaultLayout();
  const ids=new Set();
  return value.filter(i=>i&&typeof i.id==='string'&&/^[A-Z]+-[0-9]+$/.test(i.id)&&typeof i.type==='string'&&
    Object.hasOwn(types,i.type)&&[i.x,i.z,i.angle].every(Number.isFinite)&&!ids.has(i.id)&&ids.add(i.id)).map(i=>place({
    id:i.id,type:i.type,name:String(i.name||types[i.type]).slice(0,60),model:String(i.model||'').slice(0,60),device:deviceTypes.includes(i.type),
    ...(deviceTypes.includes(i.type)&&!managedStation(i.id)&&typeof i.demoOwner==='string'&&Object.hasOwn(shopWorkers,i.demoOwner)?{demoOwner:i.demoOwner}:{})
  },i.x,i.z,i.angle));
}
export function readLayout(){
  const value=localStore.read('layout',defaultLayout,rows=>Array.isArray(rows)&&normalizeLayout(rows).length===rows.length);
  return normalizeLayout(value);
}
export function saveLayout(items){localStore.write('layout',items,'orders','versions');}
export function registerDevices(items){
  const existing=new Map([...originalMachines,...machines].map(m=>[m.id,m]));
  machines.splice(0,machines.length,...items.filter(i=>i.device).map(i=>({...existing.get(i.id),id:i.id,name:i.name,kind:i.type,x:i.x,z:i.z,demoOwner:i.demoOwner,runtime:existing.get(i.id)?.runtime??(i.type==='qc'?'人工工位':'未采集')})));
}
export function addElement(items,type,position,source){
  if(!Object.hasOwn(types,type))throw new Error('请选择模型。');
  const prefix={mill:'CNC',lathe:'CNC',qc:'QC',rack:'RACK',cart:'CART',bench:'BENCH'}[type];
  // Removed stations may still have personnel records. A new machine must not inherit them.
  const ids=[...items,...defaultLayout()].map(item=>item.id).concat(managedStationIds());
  const number=Math.max(0,...ids.filter(id=>id.startsWith(prefix+'-')).map(id=>Number(id.split('-').at(-1))||0))+1;
  const candidate=position??[[-4,0],[4,0],[-4,-7],[4,7],[0,0]].find(([x,z])=>items.every(item=>Math.hypot(item.x-x,item.z-z)>1.7))??[0,0];
  return place({id:prefix+'-'+String(number).padStart(2,'0'),type,name:source?.name??types[type],model:source?.model??'',device:deviceTypes.includes(type)},candidate[0],candidate[1],source?.angle??0);
}
export function referencedDevice(id,orders,versions){
  const uses=record=>record.operations?.some(op=>op.machine===id);
  return [...orders,...versions].some(record=>uses(record)||record.items?.some(item=>uses(item)||item.batches?.some(uses)));
}
