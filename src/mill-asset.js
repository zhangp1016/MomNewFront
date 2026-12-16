import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import millUrl from './assets/models/grab3d-cnc.glb?url';
import parts from './assets/models/mill-parts.json';

let assetPromise;
function load(){
  assetPromise??=new GLTFLoader().loadAsync(millUrl);
  return assetPromise;
}
export async function createMillAsset({motion=false,height=2.65}={}){
  const gltf=await load();
  const model=gltf.scene.clone(true);
  model.traverse(o=>{
    if(!o.isMesh)return;
    o.geometry=o.geometry.clone();
    o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone();
    o.castShadow=!o.material.transparent;o.receiveShadow=true;
  });
  const bounds=new T.Box3().setFromObject(model),center=bounds.getCenter(new T.Vector3());
  const scale=height/(bounds.max.y-bounds.min.y);
  model.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale);
  model.scale.setScalar(scale);
  const root=new T.Group();root.add(model);
  const door=model.getObjectByName('cnc-machine_door'),doorX=door.position.x;
  const bodyMesh=model.getObjectByName('cnc-machine_body');
  const lamp=model.getObjectByName('cnc-machine_stack_light_lens');
  // Keep the source texture's seams and caution stickers, neutralize the mint paint.
  bodyMesh.material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      float enamel = smoothstep(0.015,0.085,diffuseColor.g-diffuseColor.r);
      float value = dot(diffuseColor.rgb,vec3(.21,.72,.07));
      diffuseColor.rgb = mix(diffuseColor.rgb,value*vec3(.87,.92,.98),enamel);
    `);
  };
  for(const part of [door,bodyMesh]){
    part.material.roughness=.83;
    if(part===door)part.material.color.set('#435266');
  }
  model.traverse(o=>{
    if(o.isMesh&&o.name.includes('glass')){
      o.material.color.set('#1c3449');o.material.opacity=.42;o.material.depthWrite=false;
    }
  });
  let table,spindle,tool;
  if(motion){
    const shell=bodyMesh;
    const geometry=shell.geometry;
    const copyPart=indices=>{
      const g=geometry.clone();g.setIndex(new T.BufferAttribute(new Uint16Array(indices),1));
      const m=new T.Mesh(g,shell.material.clone());m.castShadow=true;m.receiveShadow=true;return m;
    };
    table=copyPart(parts.table);
    spindle=copyPart(parts.spindle);
    tool=new T.Group();tool.position.set(-.25,1.3,0);
    const cutter=copyPart(parts.tool);cutter.position.copy(tool.position).multiplyScalar(-1);tool.add(cutter);
    shell.add(table,spindle);spindle.add(tool);
    geometry.setIndex(new T.BufferAttribute(new Uint16Array(parts.body),1));
  }
  let doorTarget=doorX;
  function mode(value){
    doorTarget=doorX+(value==='outside'?0:-.9);
    model.traverse(o=>{
      if(o.isMesh&&o.name.includes('glass')){
        o.material.opacity=value==='透视'?.045:.12;
      }
    });
  }
  function pose(values,spin,state,delta){
    door.position.x=T.MathUtils.lerp(door.position.x,doorTarget,Math.min(1,delta*7));
    if(table){table.position.set(values[0]*.55,0,values[1]*.55);spindle.position.y=values[2]*.55;tool.rotation.y=spin;}
    lamp?.traverse(o=>{
      if(o.isMesh&&o.material.emissive){
        const name=o.material.name;
        const active=state==='报警'?name.includes('coral'):state==='暂停'?name.includes('butter'):state==='执行中'?name.includes('mint'):false;
        o.material.emissiveIntensity=active?2.2:.12;
      }
    });
  }
  function dispose(){
    root.traverse(o=>{
      if(!o.isMesh)return;
      o.geometry.dispose();
      for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();
    });
    root.removeFromParent();
  }
  function anchor(id){
    if(id==='panel')return bodyMesh.localToWorld(new T.Vector3(1.02,1.8,1.16));
    if(id==='spindle')return (spindle??bodyMesh).localToWorld(new T.Vector3(-.25,1.65,0));
    if(id==='table')return (table??bodyMesh).localToWorld(new T.Vector3(-.25,1.17,0));
    return bodyMesh.localToWorld(new T.Vector3(-.25,1.38,.05));
  }
  return {root,mode,pose,dispose,anchor};
}
