import {Box3,Group,LoadingManager,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {request,sitePath} from './api.js';

// Reuse only authorized display originals. Never resolve a URL embedded in a file.
export async function loadAppearance(person,item){
  const file=await request(sitePath(person)+'/files/'+encodeURIComponent(item.fileId),{person,binary:true});
  const manager=new LoadingManager();
  manager.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw Error('模型包含外部引用');
    return url;
  });
  const {scene}=await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(),'');
  const bounds=new Box3().setFromObject(scene);
  const size=bounds.getSize(new Vector3()),center=bounds.getCenter(new Vector3());
  if(![size.x,size.y,size.z].every(x=>Number.isFinite(x)&&x>0))throw Error('模型尺寸无效');
  const scale=Math.min(item.modelWidth/size.x,item.modelDepth/size.z,5.4/size.y);
  scene.position.sub(new Vector3(center.x,bounds.min.y,center.z));
  scene.traverse(node=>{
    if(node.isLight||node.isCamera)node.visible=false;
    if(!node.isMesh)return;
    node.castShadow=node.receiveShadow=true;
    for(const material of [].concat(node.material))material.userData.sceneFile=true;
  });
  const root=new Group();root.add(scene);root.scale.setScalar(scale);
  return root;
}
