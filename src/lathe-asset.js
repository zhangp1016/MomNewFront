import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import latheUrl from './assets/models/grab3d-lathe.glb?url';
import parts from './assets/models/lathe-parts.json';

let assetPromise;
export async function createLatheAsset({motion=false,height=2.65}={}){
  assetPromise??=new GLTFLoader().loadAsync(latheUrl);
  const gltf=await assetPromise;
  const model=gltf.scene.clone(true);
  model.traverse(o=>{
    if(!o.isMesh)return;
    o.geometry=o.geometry.clone();
    o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone();
    o.castShadow=true;o.receiveShadow=true;
  });
  const root=new T.Group();
  const scale=height/2.65;
  root.scale.setScalar(scale);
  model.scale.setScalar(1.14);
  root.add(model);
  const body=model.getObjectByName('lathe-machine_body');
  body.material.color.set('#a7afba');
  const chuck=model.getObjectByName('lathe-machine_chuck');
  let carriage;
  if(motion){
    const geometry=body.geometry.clone();
    geometry.setIndex(new T.BufferAttribute(new Uint16Array(parts.carriage),1));
    carriage=new T.Mesh(geometry,body.material.clone());
    carriage.castShadow=true;carriage.receiveShadow=true;body.add(carriage);
    body.geometry.setIndex(new T.BufferAttribute(new Uint16Array(parts.body),1));
  }
  // Custom visual enclosure surrounds the downloaded engine-lathe asset.
  const enclosure=new T.Group();root.add(enclosure);
  const enamel=new T.MeshStandardMaterial({color:'#cbd4db',metalness:.31,roughness:.38});
  const white=new T.MeshStandardMaterial({color:'#d8e2e4',metalness:.13,roughness:.5});
  const dark=new T.MeshStandardMaterial({color:'#263847',metalness:.28,roughness:.48});
  const glass=new T.MeshPhysicalMaterial({color:'#1a2937',metalness:0,roughness:.12,transparent:true,opacity:.34,depthWrite:false});
  const screen=new T.MeshStandardMaterial({color:'#223d50',emissive:'#236784',emissiveIntensity:.3,roughness:.22});
  const lamp=new T.MeshStandardMaterial({color:'#7acba0',emissive:'#7acba0',emissiveIntensity:.5});
  function box(parent,mat,x,y,z,w,h,d){
    const mesh=new T.Mesh(new RoundedBoxGeometry(w,h,d,2,Math.min(.035,w/6,h/6,d/6)),mat);
    mesh.position.set(x,y,z);mesh.castShadow=mat!==glass;mesh.receiveShadow=true;parent.add(mesh);return mesh;
  }
  box(enclosure,dark,0,.10,0,3.52,.20,1.64);
  box(enclosure,dark,0,.48,.61,3.42,.65,.16);
  box(enclosure,dark,0,1.43,-.71,3.4,2.12,.16);
  for(const x of [-1.61,1.61])box(enclosure,enamel,x,1.42,0,.2,2.1,1.43);
  box(enclosure,enamel,0,2.41,0,3.42,.20,1.48);
  box(enclosure,white,0,2.22,.65,3.35,.18,.20);
  box(enclosure,white,-1.40,1.54,.69,.30,1.18,.18);
  box(enclosure,white,1.24,1.54,.69,.58,1.18,.18);
  for(const x of [-.65,.65]){
    box(enclosure,dark,x,.47,.71,1.18,.018,.018);
    box(enclosure,white,x,.50,.74,.22,.04,.04);
  }
  const fixedWindow=new T.Group();fixedWindow.position.set(-.79,1.52,.70);enclosure.add(fixedWindow);
  const door=new T.Group();door.position.set(.20,1.52,.80);enclosure.add(door);
  for(const frame of [fixedWindow,door]){
    for(const x of [-.46,.46])box(frame,dark,x,0,0,.11,1.19,.09);
    for(const y of [-.54,.54])box(frame,dark,0,y,0,1.03,.132,.094);
    box(frame,glass,0,0,0,.82,.93,.025);
  }
  box(door,dark,.36,0,.1,.05,.30,.05);
  box(enclosure,dark,1.25,1.65,.83,.48,.79,.13);
  box(enclosure,screen,1.25,1.85,.91,.36,.28,.025);
  for(let row=0;row<4;row++)for(let col=0;col<4;col++)box(enclosure,white,1.10+col*.095,1.59-row*.085,.91,.055,.05,.025);
  box(enclosure,dark,1.22,2.55,-.39,.065,.15,.065);
  box(enclosure,lamp,1.22,2.66,-.39,.12,.15,.12);
  let doorTarget=door.position.x;
  function mode(value){
    doorTarget=value==='outside'?.20:-.72;
    glass.opacity=value==='透视'?.045:.22;
    door.visible=value!=='透视';fixedWindow.visible=value!=='透视';
  }
  function pose(values,spin,state,delta){
    door.position.x=T.MathUtils.lerp(door.position.x,doorTarget,Math.min(1,delta*7));
    if(motion){chuck.rotation.x=spin;carriage.position.set(values[0]*.52,0,values[2]*.35);}
    lamp.color.set(state==='报警'?'#ef686b':state==='暂停'?'#e8b75c':state==='执行中'?'#65df9c':'#78929e');
    lamp.emissive.copy(lamp.color);lamp.emissiveIntensity=state==='执行中'||state==='报警'?1.4:.3;
  }
  function dispose(){
    const materials=new Set();
    root.traverse(o=>{
      if(!o.isMesh)return;
      o.geometry.dispose();
      for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);
    });
    materials.forEach(m=>m.dispose());root.removeFromParent();
  }
  function anchor(id){
    if(id==='panel')return enclosure.localToWorld(new T.Vector3(1.25,1.85,.94));
    if(id==='spindle')return chuck.localToWorld(new T.Vector3(.15,0,0));
    if(id==='table')return (carriage??body).localToWorld(new T.Vector3(.02,1.30,.04));
    return body.localToWorld(new T.Vector3(.02,1.37,.02));
  }
  return {root,mode,pose,dispose,anchor};
}
