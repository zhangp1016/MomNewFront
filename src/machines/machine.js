import * as T from 'three';
import {assembly,finishes} from './assembly.js';
import {verticalMechanism,turningMechanism} from './chambers.js';
import {enclosure} from './enclosure.js';
import {disposeParts} from '../workshop-graphics.js';
import {fitSignal} from '../workshop-motion.js';

// Both views use the same dimensions, names and pivots. High-frequency details
// and the second work light are reserved for inspection at close range.
export function createMachine({id,kind,detail=false,glow}){
  const root=new T.Group();
  root.name=id;
  const f=finishes(),groups=new Map();
  function build(name){
    const group=new T.Group();group.name=name;root.add(group);
    const batch={group,...assembly(group,detail)};
    groups.set(name,batch);
    return batch;
  }
  const lathe=kind==='lathe';
  const body=enclosure(build,f,{lathe,detail,id});
  const mechanism=lathe?turningMechanism(build,f,detail):verticalMechanism(build,f,detail);
  for(const batch of groups.values())batch.finish();
  const get=name=>groups.get(name).group;
  const signal=glow?fitSignal(root,kind,glow,body.light):null;
  let light;
  if(detail){
    light=new T.PointLight(0xffcc85,4.2,2.63,1.8);
    light.position.set(-.55,body.height-.46,.724);root.add(light);
  }
  function anchor(id){
    const base=id==='panel'?body.panel:mechanism.anchors[id]??mechanism.anchors.work;
    const p=new T.Vector3(...base);
    if(id==='table'||id==='tool'&&lathe)p.add(get('table').position);
    if((id==='spindle'||id==='tool')&&!lathe)p.add(get('spindle').position);
    return p;
  }
  function mode(next){
    const cut=next==='透视';
    get('enclosure').visible=get('hood').visible=!cut;
    for(const [key,direction] of [['leftDoor',-1],['rightDoor',1]]){
      get(key).visible=!cut&&next!=='detail';
      get(key).position.x=next==='inside'?direction*(lathe?1.13:.884):0;
    }
  }
  let state;
  function pose(position,spin,next){
    mechanism.pose(position,spin);
    if(next!==state){
      state=next;
      const active=state==='执行中';
      f.lining[0].emissiveIntensity=active?.97:.43;
      if(light)light.intensity=active?5.35:3.1;
    }
  }
  return {root,anchor,pose,mode,signal,dimensions:body,dispose:()=>disposeParts(root)};
}
