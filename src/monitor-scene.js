import { createLatheAsset } from './lathe-asset.js';
import { createMillAsset } from './mill-asset.js';
import { motionAt, duration } from './demo-motion.js';
import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
export function mountMonitorModel(root,kind,onPart){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));root.append(renderer.domElement);
  const scene=new T.Scene();
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
  const room=new RoomEnvironment(),pmrem=new T.PMREMGenerator(renderer);
  const environment=pmrem.fromScene(room,.05);scene.environment=environment.texture;room.dispose();pmrem.dispose();
  scene.environmentIntensity=.6;
  const camera=new T.PerspectiveCamera(40,1,.05,100);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.minDistance=1.2;controls.maxDistance=14;
  scene.add(new T.HemisphereLight(0xf5fcff,0x45566a,1.35));
  const light=new T.DirectionalLight(0xffffff,2.2);light.position.set(4,7,5);light.castShadow=true;light.shadow.mapSize.set(1024,1024);scene.add(light);
  const body=new T.Group();scene.add(body);
  const material=(color,metalness=.25)=>new T.MeshStandardMaterial({color,metalness,roughness:.38});
  const white=material(0xaebdc8,.32),metal=material(0x9aabb4,.75),dark=material(0x223041),blue=material(0x237da7);
  function box(parent,mat,x,y,z,w,h,d){const mesh=new T.Mesh(new RoundedBoxGeometry(w,h,d,2,Math.min(.045,w/5,h/5,d/5)),mat);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;}
  function cylinder(parent,mat,x,y,z,r,h){const mesh=new T.Mesh(new T.CylinderGeometry(r,r,h,32),mat);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;}
  const platform=box(scene,dark,0,-.11,0,4.65,.22,3.25);
  const accent=new T.MeshBasicMaterial({color:0x46b8e8});
  box(scene,accent,0,.01,1.625,4.65,.024,.028);
  box(scene,accent,-2.325,.01,0,.028,.024,3.25);
  box(scene,accent,2.325,.01,0,.028,.024,3.25);
  box(body,dark,0,.2,0,3.7,.4,2.3);box(body,white,0,1.6,-.8,3.5,2.4,.6);
  box(body,white,-1.5,1.6,0,.5,2.4,2.1);box(body,white,1.5,1.6,0,.5,2.4,2.1);
  box(body,white,0,2.65,0,3.5,.4,2.1);box(body,blue,0,.5,1.1,3.5,.12,.1);
  box(body,dark,1.7,1.6,1.1,.5,.9,.22);box(body,blue,1.7,1.77,1.23,.35,.33,.03);
  const trim=material(0x526575,.42);
  // Decorative panels and seams make the enclosure legible at normal viewing distance.
  for(const x of [-1.765,1.765]){
    box(body,trim,x,1.58,-.15,.026,1.49,1.06);
    box(body,white,x*1.009,1.58,-.15,.024,1.40,.97);
    box(body,dark,x*1.02,1.55,.22,.035,.29,.055);
    for(let i=0;i<6;i++)box(body,trim,x*1.02,.72+i*.076,-.52,.035,.024,.45);
  }
  for(const x of [-1.28,1.28])for(const z of [-.75,.75])cylinder(body,metal,x,.025,z,.13,.12);
  box(body,trim,0,.33,1.18,3.3,.12,.035);
  box(body,dark,0,2.52,1.065,2.24,.14,.055);
  const plaque=document.createElement('canvas');plaque.width=512;plaque.height=96;
  const ink=plaque.getContext('2d');ink.fillStyle='#253b4d';ink.fillRect(0,0,512,96);
  ink.fillStyle='#d4e6f1';ink.font='bold 46px sans-serif';ink.textAlign='center';ink.fillText(kind==='lathe'?'CNC LATHE':'VERTICAL CNC',256,63);
  const plaqueTexture=new T.CanvasTexture(plaque);plaqueTexture.colorSpace=T.SRGBColorSpace;
  box(body,new T.MeshBasicMaterial({map:plaqueTexture}),0,2.52,1.102,1.3,.115,.02);
  const shell=new T.Group();body.add(shell);
  const glazed=new T.MeshStandardMaterial({color:0x51768d,metalness:.22,roughness:.18,transparent:true,opacity:.38});
  box(shell,white,0,2.39,1.08,2.5,.36,.16);
  for(const x of [-1.14,1.14])box(shell,white,x,1.33,1.08,.22,1.78,.18);
  for(const x of [-.56,.56]){
    for(const dx of [-.51,.51])box(shell,dark,x+dx,1.43,1.15,.08,1.65,.09);
    for(const y of [.65,2.21])box(shell,dark,x,y,1.15,1.10,.09,.09);
    box(shell,glazed,x,1.55,1.21,.94,1.24,.035);
    box(shell,metal,x+(x<0?.32:-.32),1.13,1.29,.05,.31,.06);
  }
  box(body,white,0,2.92,-.52,1.6,.19,.78);
  for(let i=0;i<7;i++)box(body,dark,-.58+i*.17,3.025,-.52,.06,.015,.54);
  for(let row=0;row<5;row++)for(let col=0;col<4;col++)box(body,metal,1.54+col*.09,1.51-row*.078,1.235,.055,.045,.025);
  const lamp=new T.MeshStandardMaterial({color:0x29b68f,emissive:0x178968,emissiveIntensity:.8});
  cylinder(body,metal,1.25,2.95,-.65,.04,.24);cylinder(body,lamp,1.25,3.13,-.65,.085,.14);
  const moving=new T.Group(), table=new T.Group(), toolSpin=new T.Group();body.add(moving,table);
  if(kind==='lathe'){
    const chuck=cylinder(body,metal,-.95,1.28,.05,.28,.25);chuck.rotation.z=Math.PI/2;
    moving.position.set(-.45,1.28,.05);const stock=cylinder(moving,metal,0,0,0,.15,.7);stock.rotation.z=Math.PI/2;
    box(table,metal,.7,.9,.05,1.3,.15,.65);box(table,blue,.7,1.15,.05,.45,.3,.45);
  }else{
    box(table,metal,0,.8,0,2,.25,1.35);box(body,metal,0,2.25,0,.7,.5,.65);
    cylinder(moving,metal,0,1.85,0,.18,.5);moving.add(toolSpin);toolSpin.position.y=1.42;box(toolSpin,blue,0,0,0,.12,.24,.12);
    box(table,metal,0,1.05,0,.85,.25,.65);
    for(let i=-4;i<=4;i++)box(table,dark,i*.19,.935,0,.037,.017,1.24);
    for(const x of [-.57,.57]){box(table,dark,x,1.13,0,.12,.22,.75);box(table,metal,x,1.27,0,.15,.07,.75);}
    cylinder(moving,metal,0,1.66,0,.23,.19);
  }
  const markers=[
    {id:'spindle',position:kind==='lathe'?[-.95,1.28,.05]:[0,1.8,0]},
    {id:'table',position:kind==='lathe'?[-.45,1.28,.05]:[0,1.05,0]},
    {id:'panel',position:[1.7,1.77,1.23]}
  ].map(part=>{
    const marker=new T.Mesh(new T.SphereGeometry(.075,16,16),new T.MeshBasicMaterial({color:0x54dcff,depthTest:false}));
    marker.position.set(...part.position);marker.renderOrder=10;scene.add(marker);
    return {...part,marker};
  });
  const ray=new T.Raycaster(),pointer=new T.Vector2();
  let down;
  renderer.domElement.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY];});
  renderer.domElement.addEventListener('pointerup',e=>{
    if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;
    const rect=renderer.domElement.getBoundingClientRect();
    pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    ray.setFromCamera(pointer,camera);
    const hit=ray.intersectObjects(markers.filter(p=>p.marker.visible).map(p=>p.marker))[0];
    if(hit)onPart?.(markers.find(p=>p.marker===hit.object).id);
  });
  const grid=new T.GridHelper(8,16,0x325b71,0x234154);grid.position.y=-.24;grid.material.transparent=true;grid.material.opacity=.42;scene.add(grid);
  let frontView=false,focused=null,trajectoryEnabled=false;
  let modelBounds=new T.Box3().setFromObject(body);
  modelBounds.expandByObject(platform);
  let center=modelBounds.getCenter(new T.Vector3());
  
  function view(front=false){
    focused=null;frontView=front;
    const vf=T.MathUtils.degToRad(camera.fov);
    const hf=2*Math.atan(Math.tan(vf/2)*camera.aspect);
    const direction=new T.Vector3(front?0:4.0,front?.35:2.25,6.5).normalize();
    const right=new T.Vector3().crossVectors(new T.Vector3(0,1,0),direction).normalize();
    const up=new T.Vector3().crossVectors(direction,right).normalize();
    let distance=0;
    for(const x of [modelBounds.min.x,modelBounds.max.x])for(const y of [modelBounds.min.y,modelBounds.max.y])for(const z of [modelBounds.min.z,modelBounds.max.z]){
      const corner=new T.Vector3(x,y,z).sub(center);
      distance=Math.max(distance,corner.dot(direction)+Math.max(Math.abs(corner.dot(right))/Math.tan(hf/2),Math.abs(corner.dot(up))/Math.tan(vf/2))*1.06);
    }
    camera.position.copy(center).addScaledVector(direction,distance);
    controls.target.copy(center);controls.maxDistance=Math.max(20,distance*2);controls.update();
  }
  let previousAspect=0;
  function anchor(id){
    if(imported)return imported.anchor(id);
    if(id==='work')return new T.Vector3(kind==='lathe'?-.35:0,1.32,.05);
    const marker=markers.find(p=>p.id===id);return new T.Vector3(...(marker?.position??[0,1.4,0]));
  }
  function focus(id='work'){
    focused=id;
    const target=anchor(id);
    const distance=id==='panel'?2.6:3.05;
    const direction=new T.Vector3(.12,.10,1).normalize();
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(direction,distance);
    controls.update();
  }
  const pathPoints=Array.from({length:121},(_,i)=>motionAt(kind,Math.min(duration-.001,i*duration/120)).pose);
  const pathGeometry=new T.BufferGeometry(),completedGeometry=new T.BufferGeometry();
  const pathLine=new T.Line(pathGeometry,new T.LineBasicMaterial({color:0x87acc1,transparent:true,opacity:.55,depthTest:false}));
  const completedLine=new T.Line(completedGeometry,new T.LineBasicMaterial({color:0x36d9bc,depthTest:false}));
  const pathDot=new T.Mesh(new T.SphereGeometry(.035,12,10),new T.MeshBasicMaterial({color:0xfed274,depthTest:false}));
  const pathGroup=new T.Group();pathGroup.add(pathLine,completedLine,pathDot);pathGroup.visible=false;scene.add(pathGroup);
  pathGroup.traverse(o=>o.renderOrder=8);
  function pathPosition(pose){
    const base=anchor('work');
    return base.add(new T.Vector3(pose[0]*.65,kind==='lathe'?.08:pose[2]*.55+.08,kind==='lathe'?pose[2]*.65:pose[1]*.65));
  }
  let pathDirty=true;
  function updatePath(cycle,pose){
    if(pathDirty){
      const points=pathPoints.map(pathPosition);
      pathGeometry.setFromPoints(points);
      completedGeometry.setFromPoints(points);
      pathGeometry.computeBoundingSphere();completedGeometry.computeBoundingSphere();
      pathDirty=false;
    }
    completedGeometry.setDrawRange(0,Math.max(1,Math.min(pathPoints.length,Math.floor(cycle/duration*120)+1)));
    pathDot.position.copy(pathPosition(pose));
  }
  const resize=()=>{
    if(!root.clientWidth||!root.clientHeight)return;
    const aspect=root.clientWidth/root.clientHeight;
    camera.aspect=aspect;camera.updateProjectionMatrix();renderer.setSize(root.clientWidth,root.clientHeight);
    if(!previousAspect||Math.abs(previousAspect-aspect)>.08){if(focused)focus(focused);else view(frontView);}
    previousAspect=aspect;
  };
  const observer=new ResizeObserver(resize);observer.observe(root);resize();
  let inView=true;
  const visibility=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;});
  visibility.observe(root);
  let visible=true,playing=true,last=performance.now(), sample=null, sinceSample=0, spin=0;
  let imported=null,disposed=false,currentMode='outside';
  (kind==='lathe'?createLatheAsset({motion:true,height:3.15}):createMillAsset({motion:true,height:3.15})).then(asset=>{
    if(disposed){asset.dispose();return;}
    imported=asset;scene.add(asset.root);body.visible=false;pathDirty=true;
    modelBounds=new T.Box3().setFromObject(asset.root);modelBounds.expandByObject(platform);center=modelBounds.getCenter(new T.Vector3());
    if(focused)focus(focused);else view(frontView);
    markers.forEach(p=>{p.marker.position.copy(anchor(p.id));p.marker.visible=currentMode!=='outside'||p.id==='panel';});
    asset.mode(currentMode==='detail'?'透视':currentMode);root.dataset.assetSource='Grab3D · CC0';
    root.parentElement.querySelector('#monitor-asset-source').textContent=kind==='lathe'?'Grab3D · CC0 · 车床改编模型':'Grab3D · CC0 · 分部件运动';
  }).catch(()=>{root.dataset.assetSource='内置示意模型';});
  renderer.setAnimationLoop(now=>{const delta=Math.min((now-last)/1000,.05);last=now;if(!visible||!inView||document.hidden)return;if(playing&&sample)sinceSample=Math.min(1,sinceSample+delta);
    if(sample){
      const cycle=Math.min(59.999,sample.cycle+sinceSample);
      const pose=motionAt(kind,cycle).pose;
      if(playing&&sample.moving)spin+=delta*8;
      if(kind==='lathe'){
        moving.rotation.x=spin;table.position.set(pose[0],0,pose[2]);
      }else{
        table.position.set(pose[0],0,pose[1]);moving.position.y=pose[2];toolSpin.rotation.y=spin;
      }
      markers[0].marker.position.set(...markers[0].position);if(kind!=='lathe')markers[0].marker.position.y+=pose[2];
      markers[1].marker.position.set(...markers[1].position);if(kind!=='lathe')markers[1].marker.position.add(table.position);
      lamp.color.set(sample.state==='报警'?0xff5d62:sample.state==='暂停'?0xe1ae59:sample.state==='执行中'?0x29b68f:0x64748b);
      lamp.emissive.copy(lamp.color);
      imported?.pose(pose,spin,sample.state,delta);
      if(imported)markers.forEach(p=>p.marker.position.copy(anchor(p.id)));
      pathGroup.visible=trajectoryEnabled&&currentMode!=='outside';
      if(pathGroup.visible)updatePath(cycle,pose);
    }
    controls.update();renderer.render(scene,camera);
  });
  return {view,focus,visible(value){visible=value;},trajectory(value){trajectoryEnabled=value;pathGroup.visible=value&&currentMode!=='outside';},sample(value,history=false){sample=value;sinceSample=0;if(history)spin=value.elapsed*8;},selectPart(id){markers.forEach(p=>{p.marker.material.color.set(p.id===id?0xffcb6c:0x54dcff);p.marker.scale.setScalar(p.id===id?1.35:.75);});},mode(value){currentMode=value;imported?.mode(value==='detail'?'透视':value);markers.forEach(p=>p.marker.visible=value!=='outside'||p.id==='panel');if(value==='detail')focus('work');else if(focused)view(frontView);shell.visible=value!=='inside'&&value!=='detail';shell.traverse(o=>{if(o.isMesh&&o.material===glazed){o.material.opacity=value==='透视'?.15:.38;}});if(value==='透视')shell.children.forEach(o=>{if(o.material!==glazed)o.visible=false;});else shell.children.forEach(o=>o.visible=true);},play(value){playing=value;},dispose(){disposed=true;imported?.dispose();renderer.setAnimationLoop(null);observer.disconnect();visibility.disconnect();controls.dispose();scene.traverse(o=>{o.geometry?.dispose();if(o.material&&!Array.isArray(o.material)){o.material.map?.dispose();o.material.dispose();}});environment.dispose();renderer.dispose();renderer.domElement.remove();}};
}
