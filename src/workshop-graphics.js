import * as T from 'three';

// The static architecture and fixtures share a small set of draw calls.
export function parts(parent){
  const groups=new Map();
  const cube=new T.BoxGeometry(1,1,1),round=new T.CylinderGeometry(.5,.5,1,16);
  const scratch=new T.Object3D();
  function add(geometry,material,x,y,z,w,h,d,rz,ry,rx){
    scratch.position.set(x,y,z);scratch.scale.set(w,h,d);
    scratch.rotation.set(rx,ry,rz);scratch.updateMatrix();
    const key=geometry.id+'-'+material.id;
    if(!groups.has(key))groups.set(key,{geometry,material,matrices:[]});
    groups.get(key).matrices.push(scratch.matrix.clone());
  }
  function box(material,x,y,z,w,h,d,rz=0,ry=0,rx=0){
    add(cube,material,x,y,z,w,h,d,rz,ry,rx);
  }
  function drum(material,x,y,z,r,h,rz=0,rx=0){
    add(round,material,x,y,z,r*2,h,r*2,rz,0,rx);
  }
  function finish(){
    for(const {geometry,material,matrices} of groups.values()){
      const mesh=new T.InstancedMesh(geometry,material,matrices.length);
      matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
      mesh.castShadow=!material.isMeshBasicMaterial;
      mesh.receiveShadow=true;
      parent.add(mesh);
    }
    groups.clear();
  }
  return {box,drum,finish};
}

export function paintedTexture(width,height,paint){
  const sheet=document.createElement('canvas');
  sheet.width=width;sheet.height=height;
  paint(sheet.getContext('2d'),width,height);
  const texture=new T.CanvasTexture(sheet);
  texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}

export function decal(parent,map,x,y,z,w,h,ground=false){
  const mesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({
    map,transparent:true,depthWrite:false,toneMapped:false
  }));
  if(ground)mesh.rotation.x=-Math.PI/2;
  mesh.position.set(x,y,z);
  parent.add(mesh);
  return mesh;
}

// Keep the focus mark aligned with the equipment footprint at every rotation.
export function stationFootprint(parent,item){
  const depth=item.modelDepth?item.modelDepth/2+.06:item.device?1.75:item.type==='rack'?.58:.66;
  const width=item.modelWidth?item.modelWidth/2+.06:item.device?(item.type==='lathe'?2.32:2.06):item.type==='rack'?1.04:.84;
  const markings=new T.Group(),focus=new T.Group();
  parent.add(markings,focus);
  if(item.device){
    const border=parts(markings);
    const yellow=new T.MeshBasicMaterial({color:'#f1ba45',toneMapped:false});
    for(const sign of [-1,1]){
      border.box(yellow,sign*width,.018,0,.074,.018,depth*2);
      border.box(yellow,0,.018,sign*depth,width*2,.018,.074);
    }
    border.finish();
  }
  const accent=new T.MeshBasicMaterial({toneMapped:false});
  const corners=parts(focus),arm=Math.min(item.device?.76:.38,width,depth);
  for(const x of [-1,1])for(const z of [-1,1]){
    corners.box(accent,x*(width-arm/2),.042,z*depth,arm+.07,.032,.14);
    corners.box(accent,x*width,.042,z*(depth-arm/2),.14,.032,arm);
  }
  corners.finish();
  focus.visible=false;
  return {markings,focus,accent};
}

export function contactTexture(){
  return paintedTexture(128,128,ctx=>{
    ctx.shadowColor='#000';ctx.shadowBlur=17;
    ctx.fillStyle='#000';ctx.fillRect(27,27,74,74);
    ctx.shadowBlur=8;ctx.fillRect(29,29,70,70);
  });
}

export function disposeParts(parent){
  const materials=new Set(),geometries=new Set();
  parent.traverse(node=>{
    if(node.isInstancedMesh)node.dispose();
    if(node.geometry)geometries.add(node.geometry);
    if(node.material)for(const m of [].concat(node.material))materials.add(m);
  });
  for(const geometry of geometries)geometry.dispose();
  for(const material of materials){
    if(material.userData.ownMap)material.map?.dispose();
    if(material.userData.sceneFile)for(const t of Object.values(material))if(t?.isTexture)t.dispose();
    material.dispose();
  }
  parent.removeFromParent();
}
