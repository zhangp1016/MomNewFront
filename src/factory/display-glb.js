import {Box3,Group,LoadingManager,MathUtils,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {disposeParts} from '../workshop-graphics.js';
import {request,sitePath} from './api.js';

export async function loadAppearance(person,item,level='shop',signal){
  const tail=item.modelId?'/scene-models/'+encodeURIComponent(item.modelId)+'/'+level:'/files/'+encodeURIComponent(item.fileId);
  const file=await request(sitePath(person)+tail,{person,binary:true,signal});
  return parseAppearance(file,item);
}

// Check local files before allocating WebGL resources. GLTFLoader must never fetch user URLs.
export async function parseAppearance(file,item){
  if(!file?.size||file.size>10485760)throw Error('请选择不超过 10 MB 的 GLB 文件。');
  const buffer=await file.arrayBuffer();
  const view=new DataView(buffer);
  if(buffer.byteLength<28||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||
     view.getUint32(8,true)!==buffer.byteLength||view.getUint32(16,true)!==0x4e4f534a)
    throw Error('请选择自包含的 GLB 2.0 文件。');
  const length=view.getUint32(12,true);
  if(length>2000000||length%4||length+28>buffer.byteLength||
     view.getUint32(20+length,true)!==buffer.byteLength-28-length||view.getUint32(24+length,true)!==0x004e4942)
    throw Error('文件结构无效或过于复杂。');
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
  if(json.buffers?.length!==1||'uri' in json.buffers[0]||json.images?.some(i=>'uri' in i||i.bufferView==null))
    throw Error('请将贴图和几何数据嵌入同一个 GLB。');
  if(json.asset?.version!=='2.0'||!json.meshes?.length||!json.nodes?.length||json.nodes.length>2500||
     !json.scenes?.[json.scene??0]?.nodes?.length||!json.accessors?.length||
     json.accessors.some(a=>!Number.isInteger(a.count)||a.count<=0)||json.accessors.reduce((n,a)=>n+a.count,0)>4000000)
    throw Error('缺少网格或模型过于复杂，请导出轻量展示版。');
  // Check every scene. The loader builds non-default scenes as well.
  let visits=0,vertices=0;
  const counts=json.meshes.map(m=>m.primitives.reduce((sum,p)=>sum+json.accessors[p.attributes.POSITION].count,0));
  for(const scene of json.scenes){
    const seen=new Set(),stack=(scene.nodes||[]).map(i=>[i,0]);
    while(stack.length){
      const [i,depth]=stack.pop(),node=json.nodes[i];
      if(!Number.isInteger(i)||!node||seen.has(i)||depth>=96||++visits>10000)
        throw Error('模型节点结构无效，请检查重复引用或嵌套层级。');
      seen.add(i);
      if(node.mesh!=null)vertices+=counts[node.mesh];
      if(!Number.isFinite(vertices)||vertices>4000000)throw Error('模型过于复杂，请导出轻量展示版。');
      for(const child of node.children||[])stack.push([child,depth+1]);
    }
  }
  const manager=new LoadingManager();
  manager.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw Error('模型包含外部引用');
    return url;
  });
  const {scene}=await new GLTFLoader(manager).parseAsync(buffer,'');
  let meshes=0;
  scene.traverse(node=>{
    if(node.isLight||node.isCamera)node.visible=false;
    if(!node.isMesh)return;
    meshes++;
    node.castShadow=node.receiveShadow=true;
    for(const material of [].concat(node.material))material.userData.sceneFile=true;
  });
  const pivot=new Group();
  pivot.add(scene);
  pivot.rotation.y=MathUtils.degToRad(item.front||0);
  const bounds=new Box3().setFromObject(pivot);
  const size=bounds.getSize(new Vector3()),center=bounds.getCenter(new Vector3());
  if(!meshes||![size.x,size.y,size.z].every(x=>Number.isFinite(x)&&x>0)){
    disposeParts(pivot);throw Error('模型没有可显示的三维实体，请检查尺寸。');
  }
  const scale=Math.min((item.modelWidth||item.width)/size.x,(item.modelDepth||item.depth)/size.z,5.4/size.y);
  pivot.position.set(-center.x,-bounds.min.y,-center.z);
  const root=new Group();root.add(pivot);root.scale.setScalar(scale);
  return root;
}
