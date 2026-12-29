import * as T from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createMachine} from './machines/machine.js';
import {indexInspectionParts} from './machines/part-index.js';
import {fitEquipment} from './workshop-equipment.js';
import {signalTexture,stationVisual,bindSignalLamps} from './workshop-motion.js';
import {contactTexture,decal,disposeParts,paintedTexture} from './workshop-graphics.js';

function studio(scene,manual){
  const grid=paintedTexture(1024,1024,ctx=>{
    ctx.strokeStyle='#91b4df';ctx.lineWidth=1.4;ctx.beginPath();
    for(let x=0;x<=1024;x+=32){
      ctx.moveTo(x,0);ctx.lineTo(x,1024);ctx.moveTo(0,x);ctx.lineTo(1024,x);
    }
    ctx.stroke();
    ctx.globalCompositeOperation='destination-in';
    const fade=ctx.createRadialGradient(512,512,0,512,512,505);
    fade.addColorStop(0,'#fff');fade.addColorStop(1,'transparent');
    ctx.fillStyle=fade;ctx.fillRect(0,0,1024,1024);
  });
  const floor=decal(scene,grid,0,-.003,0,16,16,true);
  floor.material.userData.ownMap=true;floor.material.opacity=.38;
  const shade=decal(scene,contactTexture(),0,.003,0,manual?4.46:5.43,manual?2.04:3.58,true);
  shade.material.userData.ownMap=true;shade.material.opacity=manual?.49:.68;
  const shadow=new T.Mesh(new T.PlaneGeometry(14,14),new T.ShadowMaterial({opacity:.25}));
  shadow.rotation.x=-Math.PI/2;shadow.receiveShadow=true;scene.add(shadow);
  const key=new T.DirectionalLight(0xffe9d8,2.43);
  key.position.set(-4,7,5);key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-3.7,right:3.7,top:4.4,bottom:-3,near:.1,far:20});
  key.shadow.normalBias=.011;key.shadow.bias=-.0004;
  const rim=new T.DirectionalLight(0x94c6ff,2.65);
  rim.position.set(3,4,-3);
  scene.add(key,rim,new T.HemisphereLight(0xd5e6ff,0x968675,.82));
  return key;
}

function toolTrace(scene,asset,kind,motionAt){
  const turning=kind==='lathe';
  const base=asset.anchor('work');
  function point([x,y,z]){
    return base.clone().add(new T.Vector3(turning?x*.57:-x,turning?.114:z*.7+.086,turning?z*.62:-y));
  }
  const points=Array.from({length:121},(_,i)=>point(motionAt(kind,i*.5).pose));
  const style={depthTest:false,depthWrite:false,transparent:true};
  const ahead=new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({...style,color:0xa0bfe2,opacity:.76}));
  const behind=new T.Line(ahead.geometry.clone(),new T.LineBasicMaterial({...style,color:0x36e1d0}));
  const dot=new T.Mesh(new T.SphereGeometry(.022,16,12),new T.MeshBasicMaterial({...style,color:0xffba4d}));
  const group=new T.Group();
  for(const [i,o] of [ahead,behind,dot].entries()){o.renderOrder=9+i;group.add(o);}
  scene.add(group);group.visible=false;
  return {group,update(cycle,pose){
    behind.geometry.setDrawRange(0,Math.floor(cycle*2)+1);
    dot.position.copy(point(pose));
    if(!turning)group.position.set(pose[0],0,pose[1]);
  }};
}

// The shop and the inspection camera share one set of pivots and materials.
// No model fetch, telemetry request, or action on a physical machine occurs here.
export function mountMonitorModel(root,machine,onPart,onLost,{appearance,simulation}={}){
  const {id,kind}=machine,manual=kind==='qc';
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.03;
  renderer.shadowMap.enabled=true;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  const canvas=renderer.domElement;
  root.append(canvas);
  canvas.addEventListener('webglcontextlost',onLost);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(28,1,.035,80);
  const generator=new T.PMREMGenerator(renderer),room=new RoomEnvironment();
  const env=generator.fromScene(room,.035);
  room.dispose();generator.dispose();scene.environment=env.texture;scene.environmentIntensity=.76;
  const key=studio(scene,manual);
  const glow=manual||appearance?null:signalTexture();
  const asset=manual||appearance?null:createMachine({kind,id,detail:true,glow});
  const body=appearance??asset?.root??new T.Group();
  if(manual&&!appearance)fitEquipment(body,{id,type:'qc'});
  const showSignal=asset?.signal?.set??(appearance&&!manual?bindSignalLamps(body):null);
  if(!simulation)showSignal?.(stationVisual('未采集'));
  let customSize;
  if(appearance){
    const size=new T.Box3().setFromObject(body).getSize(new T.Vector3());
    const k=Math.min(4.4/size.x,3.1/size.y,3.5/size.z);
    body.scale.multiplyScalar(k);
    customSize={width:size.x*k,height:size.y*k,depth:size.z*k};
  }
  scene.add(body);
  const mapped=appearance&&!manual?indexInspectionParts(body):null;
  const trace=asset&&simulation?toolTrace(scene,asset,kind,simulation.motionAt):null;
  const controls=new OrbitControls(camera,canvas);
  controls.minDistance=.54;controls.maxDistance=17;
  controls.maxPolarAngle=Math.PI*.498;controls.enableDamping=true;
  controls.enablePan=false;controls.zoomSpeed=.77;
  const marker=new T.Mesh(new T.SphereGeometry(.046,18,12),new T.MeshBasicMaterial({
    color:0x58e8f5,depthTest:false,transparent:true,opacity:.88
  }));
  marker.visible=false;marker.renderOrder=13;scene.add(marker);
  let active=true,inView=true,playing=false,dirty=true,front=false,frame=0;
  let mode='outside',focused=null,highlight=null,trajectory=false;
  let sample,history=false,spin=0,lastFrame=0,since=0,lastState;
  const callout=root.closest('#monitor')?.querySelector('#monitor-callout');
  const zoomLabel=root.closest('#monitor')?.querySelector('#monitor-zoom-label');
  const guide=root.closest('#monitor')?.querySelector('#monitor-zoom-guide');
  const projectTool=()=>{
    const deep=root.parentElement?.id==='monitor-zoom';
    if(!asset||!callout||(deep?zoomLabel?.hidden:callout.hidden))return;
    const projected=asset.anchor('tool').project(camera);
    const w=root.clientWidth,h=root.clientHeight;
    const x=Math.round((projected.x+1)*w/2),y=Math.round((1-projected.y)*h/2);
    if(deep){
      const end=zoomLabel.offsetLeft,base=zoomLabel.offsetTop+zoomLabel.offsetHeight/2;
      const fits=x>16&&x<end-20&&y>16&&y<h-16&&Math.abs(projected.z)<1;
      guide.style.visibility=fits?'visible':'hidden';
      if(fits){
        const ring=guide.querySelector('circle');
        ring.setAttribute('cx',x);ring.setAttribute('cy',y);
        guide.querySelector('path').setAttribute('d','M'+(x+13)+' '+(y+9)+' L'+(x+Math.min(end-x,Math.abs(base-y)+5))+' '+base+' H'+end);
      }
      return;
    }
    const fits=x>Math.max(180,Math.min(innerWidth*.175,326))+28&&x<w-72&&y>40&&y<h-62&&Math.abs(projected.z)<1;
    callout.style.visibility=fits?'visible':'hidden';
    if(fits){
      callout.style.left=Math.round(x)+'px';
      callout.style.top=Math.round(y)+'px';
    }
  };
  const anchor=part=>mapped?mapped.center(part):asset?.anchor(part)??new T.Vector3(...(part==='panel'?[.98,1.8,-.14]:[-.48,1.53,.16]));
  const invalidate=()=>{dirty=true;};
  controls.addEventListener('change',invalidate);
  function focus(part){
    const target=anchor(part);
    if(!target)return;
    focused=part;
    if(part==='panel'&&!manual&&!mapped)target.y-=.147;
    const direction=new T.Vector3(part==='panel'?.094:-.115,part==='table'?.246:.083,1).normalize();
    const extent=mapped?.extent(part);
    const range=extent?Math.max(1.55,Math.max(extent.x,extent.y)*2.45+extent.z*.5):
      part==='panel'?2.74:part==='work'?(kind==='lathe'?2.78:2.24):2.05;
    controls.target.copy(target);camera.position.copy(target).addScaledVector(direction,range*Math.max(1,1/camera.aspect));
    controls.update();invalidate();
  }
  function view(straight=false){
    focused=null;front=straight;
    const {width,depth,height}=customSize??asset?.dimensions??{width:3.26,depth:1.42,height:2.41};
    const target=new T.Vector3(0,(height+(asset ? .39 : 0))/2,.06);
    const direction=new T.Vector3(front?0:kind==='lathe'?.38:-.315,front?.04:.126,1).normalize();
    const right=new T.Vector3().crossVectors(camera.up,direction).normalize();
    const up=new T.Vector3().crossVectors(direction,right);
    const tangent=Math.tan(T.MathUtils.degToRad(camera.fov/2));
    let distance=0;
    // Fit the body corners and beacon independently to avoid empty headroom.
    function include(x,y,z){
      const v=new T.Vector3(x,y,z).sub(target);
      distance=Math.max(distance,v.dot(direction)+Math.max(Math.abs(v.dot(up)),Math.abs(v.dot(right))/camera.aspect)/tangent);
    }
    for(const x of [-width/2,width/2])for(const y of [0,height+.09])for(const z of [-depth/2,depth/2+.31])include(x,y,z);
    if(asset){
      const [x,y,z]=asset.dimensions.light;
      include(x,y+.644,z);include(-.84,height+.33,-.72);
    }
    controls.target.copy(target);camera.position.copy(target).addScaledVector(direction,distance*(front?1.024:1.005));
    controls.update();invalidate();
  }
  const resize=()=>{
    const w=root.clientWidth,h=root.clientHeight;
    if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);
    if(focused)focus(focused);else view(front);
  };
  const observer=new ResizeObserver(resize);observer.observe(root);resize();
  const visibility=new IntersectionObserver(([e])=>{inView=e.isIntersecting;invalidate();});
  visibility.observe(root);
  const ray=new T.Raycaster();
  let down;
  canvas.onpointerdown=e=>{down=[e.clientX,e.clientY];};
  canvas.onclick=e=>{
    if(root.parentElement?.id==='monitor-zoom'||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5||
      (!asset&&!mapped?.ids.length))return;
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height),camera);
    const names={panel:'panel',rotor:'spindle',spindle:'spindle',chuck:'spindle',table:'table',turret:'table'};
    for(const hit of ray.intersectObject(body)){
      if(mapped){
        const id=mapped.forMesh(hit.object);
        if(id){onPart(id);return;}
        if(!hit.object.material?.transparent)break;
        continue;
      }
      let node=hit.object;
      while(node&&node!==body){
        if(!node.visible)break;
        if(Object.hasOwn(names,node.name)){onPart(names[node.name]);return;}
        node=node.parent;
      }
      if(node===body&&!hit.object.material?.transparent)break;
    }
  };
  function setTrace(){
    if(trace)trace.group.visible=trajectory&&!['outside','panel'].includes(mode)&&!!sample?.hasProgramPosition;
    invalidate();
  }
  function loop(time){
    if(!active||!inView||document.hidden)return;
    const dt=Math.min(.1,(time-lastFrame)/1000);
    const turning=playing&&sample?.advancing&&!history;
    if(!dirty&&!turning&&frame===0)return;
    if(!dirty&&time-lastFrame<1000/30)return;
    lastFrame=time;dirty=false;
    frame=controls.update()?1:0;
    if(asset&&sample&&simulation){
      if(turning)since=Math.min(.999,since+dt);
      const cycle=(sample.cycle+since)%simulation.duration;
      const motion=turning?simulation.motionAt(kind,cycle):sample;
      if(turning)spin=(spin+dt*motion.stage.scale*8)%(2*Math.PI);
      asset.pose(motion.pose,spin,sample.state);
      if(trace.group.visible)trace.update(cycle,motion.pose);
      if(highlight)marker.position.copy(anchor(highlight));
    }
    renderer.render(scene,camera);
    projectTool();
  }
  renderer.setAnimationLoop(loop);
  return {
    view,focus,parts:mapped?.ids||[],
    visible(value){active=value;invalidate();},
    trajectory(value){trajectory=value;setTrace();},
    observed(state){
      if(simulation||state===lastState)return;
      showSignal?.(stationVisual(state));lastState=state;invalidate();
    },
    sample(value,review=false){
      if(!value||!simulation)return;
      if(sample!==value||history!==review){
        since=0;if(review)spin=value.elapsed*8;
        sample=value;history=review;
        if(lastState!==sample.state){
          const state=sample.state==='执行中'?'运行':sample.state==='报警'?'告警':sample.state==='暂停'||sample.state==='已停机'?'待机':sample.state;
          showSignal?.(stationVisual(state));lastState=sample.state;
        }
        setTrace();
      }
    },
    selectPart(part){
      const target=part&&anchor(part);
      highlight=target?part:null;marker.visible=!!target;
      if(target)marker.position.copy(target);
      invalidate();
    },
    mode(value){
      mode=value;asset?.mode(mode);
      renderer.shadowMap.needsUpdate=true;
      if(mode==='detail')focus('work');
      else if(mode==='panel')focus('panel');
      else view(mode==='inside');
      setTrace();
    },
    play(value){playing=value;invalidate();},
    dispose(){
      renderer.setAnimationLoop(null);
      canvas.removeEventListener('webglcontextlost',onLost);
      observer.disconnect();visibility.disconnect();controls.dispose();
      key.shadow.dispose();disposeParts(scene);glow?.dispose();env.dispose();
      renderer.dispose();
      if(!renderer.getContext().isContextLost())renderer.forceContextLoss();
      canvas.remove();
    }
  };
}
