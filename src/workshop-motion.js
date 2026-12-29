import * as T from 'three';
import {motionAt,duration} from './demo-motion.js';
import {decal,paintedTexture} from './workshop-graphics.js';

// Equipment telemetry and work-order progress are different signals. Unknown telemetry
// must never start the simulation, even when a task is recorded as in progress.
export function stationVisual(runtime,task){
  const running=runtime==='运行';
  const alarm=runtime==='告警';
  const blocked=task==='异常'||task==='待判定';
  return {
    state:alarm?'报警':running?'执行中':runtime||'未采集',
    moving:running&&!blocked,
    light:alarm?'red':running?'green':runtime==='待机'?'amber':null,
    alert:alarm||blocked
  };
}

export function signalTexture(){
  return paintedTexture(128,128,ctx=>{
    const glow=ctx.createRadialGradient(64,64,0,64,64,64);
    glow.addColorStop(0,'#fff');glow.addColorStop(.18,'#ffffffa8');
    glow.addColorStop(.55,'#ffffff38');glow.addColorStop(1,'#ffffff00');
    ctx.fillStyle=glow;ctx.fillRect(0,0,128,128);
  });
}

const lamps={green:0x20f299,amber:0xffbd51,red:0xff483e};
// Only explicit lens materials follow the read-only machine state. Geometry,
// colours and CAD node names are insufficient to identify a tower light.
export function bindSignalLamps(root){
  const lenses=new Map();
  root.traverseVisible(node=>{
    if(!node.isMesh)return;
    for(const material of [].concat(node.material)){
      const name=material?.userData.minimomLamp;
      if(material?.emissive&&typeof name==='string'&&Object.hasOwn(lamps,name))lenses.set(material,name);
    }
  });
  if(!lenses.size)return null;
  return visual=>{
    for(const [material,name] of lenses)material.emissive.setHex(name===visual?.light?lamps[name]:0);
  };
}

export function fitSignal(parent,kind,texture,point){
  const lathe=kind==='lathe';
  const stack=new T.Group();
  stack.position.set(...(point??[lathe?1.22:1,lathe?2.5:2.31,lathe?-.39:-.65]));
  parent.add(stack);
  const metal=new T.MeshStandardMaterial({color:'#243041',metalness:.5});
  function cylinder(y,h,r,mat){
    const piece=new T.Mesh(new T.CylinderGeometry(r,r,h,16),mat);
    piece.position.y=y;stack.add(piece);
    return piece;
  }
  cylinder(.12,.24,.062,metal);
  cylinder(.025,.05,.105,metal);
  const lenses=Object.keys(lamps).map((name,n)=>{
    const y=.274+n*.128;
    cylinder(y-.067,.028,.089,metal);
    const material=new T.MeshBasicMaterial({toneMapped:false});
    cylinder(y,.11,.086,material);
    return {name,y,material};
  });
  cylinder(.599,.032,.09,metal);
  const halo=new T.Sprite(new T.SpriteMaterial({map:texture,depthWrite:false,transparent:true,toneMapped:false}));
  halo.scale.set(.9,.9,1);halo.raycast=()=>{};stack.add(halo);
  const pool=decal(parent,texture,1.21,.031,1.46,2.79,3.2,true);
  pool.raycast=()=>{};
  let current=null;
  function set(visual){
    current=visual;
    for(const {name,y,material} of lenses){
      const lit=name===visual.light;
      material.color.set(lit?lamps[name]:'#34404b');
      if(lit)halo.position.y=y;
    }
    halo.visible=pool.visible=Boolean(visual.light&&visual.light!=='amber');
    halo.material.color.set(lamps[visual.light]??0);
    pool.material.color.copy(halo.material.color);
    animate(0);
  }
  function animate(t){
    const pulse=current?.light==='red'?.62+.34*Math.cos(t*3.2):.61;
    halo.material.opacity=pulse;
    pool.material.opacity=pulse*.68;
  }
  return {set,animate,quality(high){halo.scale.setScalar(high?1.3:1.07);}};
}

export function advanceStation(entry,seconds,delta){
  const {visual,item,p,signal}=entry;
  if(!visual)return;
  signal?.animate(seconds);
  const model=p.userData.importedAsset;
  if(!model||!visual.moving)return;
  const {pose,stage}=motionAt(item.type,(seconds+14)%duration);
  entry.spin=(entry.spin+delta*stage.scale*8)%(2*Math.PI);
  model.pose(pose,entry.spin,visual.state,delta);
}
