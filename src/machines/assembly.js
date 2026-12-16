import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Dimensions in local display metres, Y up, operator facing +Z. Small stationary
// details share one vertex-coloured batch per finish and per mechanical assembly.
export function assembly(group,fine){
  const batches=new Map();
  const rotation=new T.Euler();
  function add(geometry,finish,x,y,z,rx=0,ry=0,rz=0){
    const [surface,colour]=finish;
    const g=geometry.index?geometry.toNonIndexed():geometry;
    g.deleteAttribute('uv');
    const p=g.attributes.position,c=new T.Color(colour),rgb=new Float32Array(p.count*3);
    const h=geometry.parameters?.height;
    // Subtle baked falloff under deep painted panels without a full-screen pass.
    const falloff=h>.26&&!surface.transparent&&!surface.isMeshBasicMaterial&&geometry.type!=='CylinderGeometry';
    for(let i=0;i<p.count;i++){
      const shade=falloff ? .88+.24*p.getY(i)/h : 1;
      rgb[3*i]=c.r*shade;rgb[3*i+1]=c.g*shade;rgb[3*i+2]=c.b*shade;
    }
    g.setAttribute('color',new T.BufferAttribute(rgb,3));
    if(rx||ry||rz)g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(rotation.set(rx,ry,rz)));
    g.translate(x,y,z);
    if(!batches.has(surface))batches.set(surface,[]);
    batches.get(surface).push(g);
  }
  function box(f,x,y,z,w,h,d,r=0,rx=0,ry=0,rz=0){
    const shape=r>0?new RoundedBoxGeometry(w,h,d,fine&&r>.045?2:1,Math.min(r,w*.48,h*.48,d*.48)):new T.BoxGeometry(w,h,d);
    add(shape,f,x,y,z,rx,ry,rz);
  }
  function drum(f,x,y,z,r,h,axis='y',r2=r){
    add(new T.CylinderGeometry(r,r2,h,fine?32:r>.11?20:12),f,x,y,z,axis==='z'?Math.PI/2:0,0,axis==='x'?-Math.PI/2:0);
  }
  function pipe(f,points,r){
    const line=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
    add(new T.TubeGeometry(line,points.length*(fine?5:3),r,fine?10:6),f,0,0,0);
  }
  function finish(){
    for(const [surface,geometries] of batches){
      const geometry=mergeGeometries(geometries);
      const mesh=new T.Mesh(geometry,surface);
      mesh.castShadow=!surface.transparent&&!surface.isMeshBasicMaterial;
      mesh.receiveShadow=!surface.transparent;
      group.add(mesh);
      for(const g of geometries)g.dispose();
    }
    batches.clear();
  }
  return {box,drum,pipe,finish};
}

export function finishes(){
  const material=(metalness,roughness,extra)=>new T.MeshStandardMaterial({vertexColors:true,metalness,roughness,...extra});
  const powder=material(.24,.33),alloy=material(.81,.23),soft=material(.04,.67);
  const glass=material(.38,.12,{transparent:true,opacity:.19,depthWrite:false});
  const luminous=new T.MeshBasicMaterial({vertexColors:true,toneMapped:false});
  const interior=material(.51,.36,{emissive:'#85502c',emissiveIntensity:.57});
  return {
    ivory:[powder,'#c7c3bd'],trim:[powder,'#9a9ea2'],casework:[powder,'#272c36'],
    black:[powder,'#141a22'],blue:[powder,'#2e6282'],amber:[powder,'#eea432'],
    seal:[soft,'#12151b'],rubber:[soft,'#252832'],steel:[alloy,'#aeb8c2'],
    chrome:[alloy,'#e6eaee'],raw:[alloy,'#676f78'],brass:[alloy,'#d4a462'],
    pane:[glass,'#6a8ca8'],lamp:[luminous,'#fff2d7'],screen:[luminous,'#72c7ee'],
    red:[powder,'#bd3031'],green:[powder,'#258061'],lining:[interior,'#706a63']
  };
}
