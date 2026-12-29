import * as T from 'three';
import {disposeParts} from '../workshop-graphics.js';
import {loadAppearance} from './display-glb.js';

// Render one frame of the lightweight shop file. No animation or user controls.
export function createCardStudio(){
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
  const width=256,height=208,aspect=width/height;
  renderer.setSize(width,height,false);
  renderer.toneMapping=T.ACESFilmicToneMapping;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-aspect,aspect,1,-1,.01,200);
  const key=new T.DirectionalLight(0xfff7ee,2.1),rim=new T.DirectionalLight(0xcadfff,1.65);
  key.position.set(-4,7,5);rim.position.set(4,3,-2);
  scene.add(key,rim,new T.HemisphereLight(0xffffff,0xb9cbdd,2.1));
  camera.position.z=80;
  async function capture(person,model,signal){
    const mesh=await loadAppearance(person,{...model,modelId:model.id},'shop',signal);
    try{
      if(signal.aborted||renderer.getContext().isContextLost())return;
      const group=new T.Group();
      group.add(mesh);
      group.rotation.set(.28,.48,0);
      const bounds=new T.Box3().setFromObject(group);
      const size=bounds.getSize(new T.Vector3());
      group.position.copy(bounds.getCenter(new T.Vector3())).negate();
      camera.zoom=1.92/Math.max(size.x/aspect,size.y);
      camera.updateProjectionMatrix();
      scene.add(group);
      try{renderer.render(scene,camera);}finally{scene.remove(group);}
      const image=document.createElement('canvas');
      image.className='rs-thumb';image.setAttribute('aria-hidden','true');
      image.width=width;image.height=height;
      image.getContext('2d').drawImage(renderer.domElement,0,0);
      return image;
    }finally{disposeParts(mesh);}
  }
  return {capture,dispose(){renderer.dispose();renderer.forceContextLoss();}};
}
