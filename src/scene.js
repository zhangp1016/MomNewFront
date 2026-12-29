import {adaptiveQuality,renderProfile} from './workshop-quality.js';
import {floorReflection} from './workshop-reflection.js';
import {routeLayer} from './route-layer.js';
import {stationVisual,signalTexture,advanceStation,bindSignalLamps} from './workshop-motion.js';
import {createMachine} from './machines/machine.js';
import {hasPresetShape,presetShape} from './machines/presets.js';
import {equipmentFrame,fitEquipment} from './workshop-equipment.js';
import {contactTexture,decal,disposeParts,stationFootprint} from './workshop-graphics.js';
import { frameWorkshop,blocksFocus } from './workshop-camera.js';
import { buildWorkshop } from './workshop-shell.js';
import { autoDensity,placeLabels } from './label-placement.js';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function mountScene(root, machines, select, onMove, loadModel) {
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true});
  let dirty=true,density='auto',width=0,height=0,obstacles=[],refreshBounds=true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  // Three sets display:block inline. Let the scene-state CSS hide a lost canvas.
  renderer.domElement.style.removeProperty('display');
  root.append(renderer.domElement);
  const scene = new T.Scene();
  let environment;
  function bakeEnvironment(){
    const room=new RoomEnvironment();
    const pmrem=new T.PMREMGenerator(renderer);
    environment?.dispose();
    environment=pmrem.fromScene(room,.05);
    scene.environment=environment.texture;
    room.dispose();
    pmrem.dispose();
  }
  bakeEnvironment();
  const camera = new T.PerspectiveCamera(41, 1, .15, 160);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = false;
  controls.panSpeed = 1.2;
  controls.minDistance = 7;
  controls.maxPolarAngle = Math.PI * .46;
  const shell=buildWorkshop(scene,renderer);
  let room,editGrid;
  function setRoom(value){
    if(JSON.stringify(value)===JSON.stringify(room))return;
    if(room?.markings!==value.markings&&(!value.markings||room))shell.markings(value.markings);
    room=structuredClone(value);
    shell.setRoom(room);reflection.setRoom(room);
    const size=Math.max(30,room.width,room.depth);
    camera.far=size*9;camera.updateProjectionMatrix();controls.maxDistance=size*6;
    if(editGrid)disposeParts(editGrid);
    const w=room.width/2,d=room.depth/2,points=[];
    for(let x=Math.ceil(-w);x<=w;x++)points.push(x,.026,-d,x,.026,d);
    for(let z=Math.ceil(-d);z<=d;z++)points.push(-w,.026,z,w,.026,z);
    const lines=new T.BufferGeometry();
    lines.setAttribute('position',new T.Float32BufferAttribute(points,3));
    editGrid=new T.LineSegments(lines,new T.LineBasicMaterial({color:'#367398',transparent:true,opacity:.34,depthWrite:false}));
    editGrid.visible=editing;scene.add(editGrid);
    fit=dirty=refreshBounds=renderer.shadowMap.needsUpdate=true;
  }
  const routes=routeLayer(scene);
  const reflection=floorReflection(scene,renderer);
  const adaptive=adaptiveQuality();
  let quality='auto',profile;
  let showWalls=true;
  const layers={fixtures:true,markings:true,route:true};
  const tip=document.createElement('div');
  tip.className='machine-peek';tip.hidden=true;tip.setAttribute('aria-hidden','true');root.append(tip);
  let hover=null;
  function preview(tag){
    hover=tag;dirty=true;
    if(!tag)tip.hidden=true;
  }
  const shadowMap=contactTexture(),glowMap=signalTexture();
  const workLight=new T.PointLight(0xffefd2,0,2.05,1.65);
  scene.add(workLight);
  const entries=[];
  let editing=false, browsing=false, editSelected=null, drag=null;
  let lastStates=null,lastIds=[],lastSelected=null,lastRoute=null;
  function createEntry(item){
    const p=new T.Group();scene.add(p);
    const {appearance,width:w,depth:d}=equipmentFrame(item.type,item.modelWidth,item.modelDepth);
    p.add(appearance);
    const shadow=decal(p,shadowMap,0,.008,0,w*1.48,d*1.54,true);
    shadow.material.opacity=item.type==='manual'?0:item.device?.68:.46;
    shadow.raycast=()=>{};
    let signal=null;
    if(item.reserved){
      // An independent bay has a pickable footprint, never a simulated machine.
      shadow.visible=false;
      appearance.scale.setScalar(1);
      const slab=new T.Mesh(new T.BoxGeometry(w,.045,d),new T.MeshBasicMaterial({color:0x69b8db,transparent:true,opacity:.22,depthWrite:false}));
      const outline=new T.LineSegments(new T.EdgesGeometry(slab.geometry),new T.LineDashedMaterial({color:0x42c4fa,dashSize:.22,gapSize:.13}));
      outline.computeLineDistances();
      slab.add(outline);slab.position.y=.04;appearance.add(slab);
    }else if(hasPresetShape(item.shape||item.type)){
      appearance.scale.setScalar(1);
      appearance.add(presetShape(item.shape||item.type,item.label||item.id,w,d));
    }else if(item.type==='mill'||item.type==='lathe'){
      const asset=createMachine({kind:item.type,id:item.label||item.id,glow:glowMap});
      appearance.add(asset.root);p.userData.importedAsset=asset;
      signal=asset.signal;
      signal.quality(quality==='high');
    }else{
      const housing=new T.Group();appearance.add(housing);
      fitEquipment(housing,item.label?{...item,id:item.label}:item);
      if(item.type==='qc')housing.scale.setScalar(1.16);
    }
    const footprint=stationFootprint(p,item);
    const tag=document.createElement('button');tag.className='machine-tag';tag.type='button';tag.onclick=()=>select(item.id);root.append(tag);
    if(item.reserved)tag.dataset.reserved='true';
    else if(item.modelId){tag.dataset.modelId=item.modelId;tag.dataset.shape=item.shape||item.type;}
    // The compact open beds and enclosed machines can differ greatly in height.
    // Measure once in local space, before the scene camera or drag can move them.
    const attachLabel=model=>{
      if(!item.modelId||!item.device)return;
      const top=new T.Box3().setFromObject(model).max.y;
      if(Number.isFinite(top)&&top>0)p.userData.labelHeight=top*.95;
    };
    attachLabel(appearance);
    const entry={item,p,tag,...footprint,signal,priority:0,spin:0};
    if(!item.reserved&&hasPresetShape(item.shape||item.type))entry.lamps=bindSignalLamps(appearance);
    if(!item.reserved&&item.custom)tag.dataset.appearance='loading';
    if(!item.reserved&&item.custom&&loadModel)loadModel(item).then(model=>{
      if(!p.parent){disposeParts(model);return;}
      appearance.visible=false;
      tag.dataset.appearance='glb';
      attachLabel(model);
      entry.lamps=bindSignalLamps(model);
      entry.lamps?.(entry.visual);
      p.add(model);
      renderer.shadowMap.needsUpdate=dirty=true;
    }).catch(()=>{
      if(!p.parent)return;
      tag.dataset.appearance='builtin';
      root.dispatchEvent(new CustomEvent('model-fallback',{detail:item.label}));
    });
    tag.onpointerenter=e=>{if(e.pointerType==='mouse')preview(tag);};
    tag.onpointerleave=tag.onblur=()=>{if(hover===tag)preview(null);};
    tag.onfocus=()=>{if(tag.matches(':focus-visible'))preview(tag);};
    tag.onpointerdown=()=>preview(null);
    const height=item.type==='manual'?.2:item.type==='rack'?2.46:item.type==='mill'?3.46:item.device?3.1:item.type==='bench'?1.92:1.28;
    const bounds=new T.Box3(new T.Vector3(-w*.54,0,-d*.58),new T.Vector3(w*.54,height,d*.58));
    const outline=new T.Box3Helper(bounds,0x66dcff);
    outline.visible=false;outline.raycast=()=>{};p.add(outline);
    entry.outline=outline;
    return entry;
  }
  function toneDown(p,muted){
    muted=Boolean(muted);
    if(Boolean(p.userData.muted)===muted)return;
    p.userData.muted=muted;
    p.traverse(obj=>{
      const m=obj.material;
      if(!m?.color||m.transparent||m.emissive?.getHex())return;
      if(muted&&!m.userData.baseColor){
        m.userData.baseColor=m.color.clone();m.color.multiplyScalar(.29);
      }else if(!muted&&m.userData.baseColor){
        m.color.copy(m.userData.baseColor);delete m.userData.baseColor;
      }
    });
  }
  function removeEntry(entry){
    if(hover===entry.tag)preview(null);
    entry.tag.remove();
    disposeParts(entry.p);
  }
  function setLayout(items){
    for(let i=entries.length-1;i>=0;i--){
      const old=entries[i].item;
      if(!items.some(item=>item.id===old.id&&item.type===old.type&&item.modelId===old.modelId&&item.fileId===old.fileId&&
        item.modelWidth===old.modelWidth&&item.modelDepth===old.modelDepth&&item.shape===old.shape&&
        item.reserved===old.reserved&&(!item.device||item.label===old.label))){
        removeEntry(entries[i]);entries.splice(i,1);
      }
    }
    for(const item of items){
      let entry=entries.find(e=>e.item.id===item.id);
      if(!entry){entry=createEntry(item);entries.push(entry);}
      entry.item={...item};entry.p.position.set(item.x,0,item.z);entry.p.rotation.y=T.MathUtils.degToRad(item.angle);
      entry.p.updateMatrixWorld(true);
    }
    renderer.shadowMap.needsUpdate=true;dirty=true;
    if(lastStates)update(lastStates,lastIds,lastSelected,lastRoute);
  }
  const ray=new T.Raycaster(), mouse=new T.Vector2(), plane=new T.Plane(new T.Vector3(0,1,0),0);
  function rayFor(event){
    const r=renderer.domElement.getBoundingClientRect();
    mouse.set((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2);ray.setFromCamera(mouse,camera);
  }
  function hitEntry(event){
    rayFor(event);
    const hit=ray.intersectObjects(entries.map(e=>e.p),true).find(h=>{
      for(let node=h.object;node;node=node.parent)if(!node.visible)return false;
      return !!h.object.material;
    });
    if(!hit)return;
    for(let node=hit.object;node;node=node.parent){
      const entry=entries.find(e=>e.p===node);if(entry)return entry;
    }
  }
  let down,looking=null,presenting=false,onOrbit=()=>{},onTurn=()=>{};
  renderer.domElement.addEventListener('pointerdown',event=>{
    down=[event.clientX,event.clientY];
    if(request.walk&&event.button===0){
      looking={x:event.clientX,y:event.clientY,pointer:event.pointerId};
      renderer.domElement.setPointerCapture(event.pointerId);return;
    }
    if(!editing||event.button!==0)return;
    const entry=hitEntry(event);
    if(!entry)return;
    const point=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!point)return;
    if(select(entry.item.id)===false)return;
    drag={entry,x:entry.item.x,z:entry.item.z,offset:entry.p.position.clone().sub(point),pointer:event.pointerId};
    controls.enabled=false;
    renderer.domElement.setPointerCapture(event.pointerId);
    event.preventDefault();event.stopImmediatePropagation();
  },true);
  renderer.domElement.addEventListener('pointermove',event=>{
    if(looking&&looking.pointer===event.pointerId){
      onTurn(event.clientX-looking.x,event.clientY-looking.y);
      looking.x=event.clientX;looking.y=event.clientY;return;
    }
    if(!drag||event.pointerId!==drag.pointer)return;
    if(Math.hypot(event.clientX-down[0],event.clientY-down[1])<3)return;
    rayFor(event);const point=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!point)return;
    point.add(drag.offset);
    const limitX=room?room.width/2:10.5,limitZ=room?room.depth/2:9.5;
    const x=Math.max(-limitX,Math.min(limitX,point.x)),z=Math.max(-limitZ,Math.min(limitZ,point.z));
    drag.entry.p.position.set(x,0,z);drag.entry.item.x=x;drag.entry.item.z=z;
    drag.entry.p.updateMatrixWorld(true);renderer.shadowMap.needsUpdate=true;dirty=true;
  });
  function endDrag(event){
    if(!drag||event.pointerId!==drag.pointer)return false;
    const {entry,x,z}=drag;drag=null;controls.enabled=true;
    const targetX=entry.item.x,targetZ=entry.item.z;
    // Revert the temporary transform first, including moves that snap back to the original point.
    entry.item.x=x;entry.item.z=z;entry.p.position.set(x,0,z);
    entry.p.updateMatrixWorld(true);renderer.shadowMap.needsUpdate=true;dirty=true;
    if(event.type!=='pointercancel'&&Math.hypot(event.clientX-down[0],event.clientY-down[1])>=3)
      onMove(entry.item.id,targetX,targetZ);
    if(renderer.domElement.hasPointerCapture(event.pointerId))renderer.domElement.releasePointerCapture(event.pointerId);
    return true;
  }
  renderer.domElement.addEventListener('pointercancel',e=>{looking=null;endDrag(e);});
  renderer.domElement.addEventListener('pointerup',event=>{
    looking=null;
    if(endDrag(event))return;
    if(!down||event.button!==0||Math.hypot(event.clientX-down[0],event.clientY-down[1])>5)return;
    const entry=hitEntry(event);if(entry&&(editing||browsing||entry.item.device))select(entry.item.id);
  });
  let goal=null,request={mode:'angle',ids:[]},fit=true,initial=true,previous=null;
  let offsetX=0,offsetY=0,manual=false;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  function pose(){
    return {position:camera.position.clone(),target:controls.target.clone(),offsetX,offsetY};
  }
  function view(mode,ids=[]){
    if(ids.length&&!request.ids.length)previous={...pose(),manual,mode:request.mode,width,height};
    if(!ids.length)previous=null;
    request={mode,ids};manual=false;fit=true;dirty=refreshBounds=true;
  }
  function restore(mode){
    if(!previous||!previous.manual||previous.width!==width||previous.height!==height){
      view(mode);return;
    }
    request={mode:previous.mode,ids:[]};
    goal=previous;previous=null;manual=true;fit=false;dirty=refreshBounds=true;
  }
  let beforeShow=null;
  function present(step){
    if(!presenting)beforeShow={...pose(),width,height,manual,previous};
    presenting=true;
    controls.enabled=!step.walk;
    request={mode:'angle',ids:step.ids,walk:step.walk,immediate:step.immediate};
    manual=false;fit=dirty=refreshBounds=true;
    camera.fov=step.walk?62:width<height?48:35;
    shift();
  }
  function endPresentation(mode,ids){
    presenting=false;looking=null;controls.enabled=true;
    camera.fov=width<height?48:35;
    shift();view(mode,ids);
    if(beforeShow?.width===width&&beforeShow.height===height){
      previous=beforeShow.previous;
      if(beforeShow.manual){manual=true;fit=false;goal=beforeShow;}
    }
    beforeShow=null;
  }
  controls.addEventListener('start',()=>{goal=null;manual=true;fit=false;dirty=true;onOrbit();});
  controls.addEventListener('change',()=>{dirty=true;});
  camera.position.set(13,22,32);
  controls.maxDistance=180;
  controls.update();
  const regions={header:'.top',overview:'.workshop-info',footer:'.bottom',drawer:'#detail',studioFooter:'#studio-footer',
    toolbar:'#layout-toolbar,#studio-bar',library:'#model-library',editor:'#layout-editor'};
  const panels=Object.fromEntries(Object.entries(regions).map(([name,selector])=>[name,document.querySelector(selector)]));
  const showPanels={header:document.querySelector('.showcase-head'),footer:document.querySelector('.showcase-bottom')};
  const extras=[...document.querySelectorAll('.scene-settings,#results')];
  const observer=new ResizeObserver(changes=>{
    refreshBounds=true;dirty=true;
    if(!manual&&changes.some(c=>!extras.includes(c.target)))fit=true;
  });
  for(const node of [...Object.values(panels),...Object.values(showPanels),...extras])if(node)observer.observe(node);
  function measure(){
    const rects={};
    for(const [name,node] of Object.entries(presenting?showPanels:panels)){
      if(!node)continue;
      const rect=node.getBoundingClientRect();
      if(rect.width&&rect.height)rects[name]=rect;
    }
    obstacles=[...Object.values(rects),...extras.map(node=>node.getBoundingClientRect()).filter(r=>r.width&&r.height)];
    if(fit){
      if(rects.studioFooter)rects.footer=rects.studioFooter;
      const items=entries.filter(e=>request.ids.includes(e.item.id)).map(e=>e.item);
      if(request.walk){
        const {yaw,pitch,z}=request.walk;
        const position=new T.Vector3(0,1.74,z);
        const target=position.clone().add(new T.Vector3(Math.sin(yaw),Math.tan(pitch),-Math.cos(yaw)).multiplyScalar(9));
        goal={target,position,offsetX:0,offsetY:0};
      }else goal=frameWorkshop({width,height,fov:camera.fov,mode:request.mode,items,layout:machines,editing,walls:showWalls,regions:rects,room});
      fit=false;
    }
    refreshBounds=false;
  }
  function shift(){
    camera.setViewOffset(width,height,offsetX,offsetY,width,height);
  }
  function applyQuality(){
    const next=renderProfile(quality,width,height,devicePixelRatio,adaptive.reduced);
    if(profile?.dpr!==next.dpr)renderer.setPixelRatio(next.dpr);
    if(profile?.shadow!==next.shadow){
      const shadow=shell.sun.shadow;
      shadow.map?.dispose();shadow.map=null;
      if(next.shadow)shadow.mapSize.set(next.shadow,next.shadow);
      renderer.shadowMap.enabled=Boolean(next.shadow);
      renderer.shadowMap.needsUpdate=true;
    }
    reflection.enable(next.reflections);
    profile=next;dirty=true;
  }
  const resize=()=>{
    if(!root.clientWidth||!root.clientHeight)return;
    width=root.clientWidth;height=root.clientHeight;refreshBounds=dirty=fit=true;manual=false;
    camera.fov=request.walk?62:width<height?48:35;
    shift();
    applyQuality();
    renderer.setSize(width,height);
  };
  new ResizeObserver(resize).observe(root);
  resize();
  const projected=new T.Vector3();
  let active=true,interrupted=false,onContext=()=>{};
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();interrupted=true;
    preview(null);onContext(true);
  });
  renderer.domElement.addEventListener('webglcontextrestored',()=>{
    // Generated light probes and reflection targets only exist on the GPU.
    bakeEnvironment();
    reflection.enable(false);
    applyQuality();
    interrupted=false;
    renderer.shadowMap.needsUpdate=refreshBounds=dirty=true;
    onContext(false);
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)dirty=true;});
  let lastFrame=0,lastMotion=0,seconds=0,animation=true,settling=false;
  let animated=[];
  reduce.addEventListener('change',()=>{dirty=true;});
  function refreshWorkLight(){
    const entry=entries.find(e=>e.p.visible&&e.visual?.moving&&e.signal);
    workLight.intensity=entry&&!editing&&quality!=='performance'?3.2:0;
    if(entry){
      workLight.position.set(-.46,2.267,.718).applyQuaternion(entry.p.quaternion).add(entry.p.position);
    }
  }
  renderer.setAnimationLoop(time=>{
    if(!active||interrupted||document.hidden||!profile)return;
    const ms=time-lastFrame;
    const elapsed=Math.min(.08,ms/1000);lastFrame=time;
    const moving=animation&&!editing&&!reduce.matches&&profile.fps>0&&(animated.length>0||routes.animated);
    if(quality==='auto'&&(dirty||moving)&&adaptive.sample(ms))applyQuality();
    const tick=moving&&time-lastMotion>=1000/profile.fps;
    if(!dirty&&!tick&&!goal&&!fit&&!refreshBounds&&!settling)return;
    if(refreshBounds||fit)measure();
    if(goal){
      dirty=true;
      const speed=request.walk?12:presenting?4.7:10;
      const blend=initial||reduce.matches||request.immediate?1:1-Math.exp(-speed*elapsed);
      camera.position.lerp(goal.position,blend);
      controls.target.lerp(goal.target,blend);
      offsetX+=(goal.offsetX-offsetX)*blend;offsetY+=(goal.offsetY-offsetY)*blend;
      if(camera.position.distanceTo(goal.position)<.012&&Math.abs(offsetX-goal.offsetX)+Math.abs(offsetY-goal.offsetY)<.3){
        camera.position.copy(goal.position);controls.target.copy(goal.target);
        offsetX=goal.offsetX;offsetY=goal.offsetY;goal=null;
      }
      initial=false;
      shift();
    }
    if(request.walk){camera.lookAt(controls.target);settling=false;}
    else settling=controls.update();
    if(!dirty&&!tick)return;
    if(tick){
      const delta=Math.min((time-lastMotion)/1000,.15);
      lastMotion=time;seconds+=delta;
      routes.advance(seconds);
      for(const entry of animated)advanceStation(entry,seconds,delta);
    }
    // The near-vertical camera sees little of the machines in the floor.
    const overhead=camera.position.y-controls.target.y>=camera.position.distanceTo(controls.target)*.955;
    reflection.update(time,dirty,!editing&&camera.position.y>0&&!overhead);
    if(!dirty){renderer.render(scene,camera);return;}
    shell.cutaway(camera,controls.target,Boolean(request.walk),editing);
    const focus=request.ids.length===1&&!editing?entries.find(e=>e.item.id===request.ids[0])?.item:null;
    for(const {p,item} of entries){
      const visible=(editing||item.device||layers.fixtures)&&(!focus||!blocksFocus(camera.position,focus,item));
      if(p.visible!==visible){p.visible=visible;renderer.shadowMap.needsUpdate=true;}
    }
    refreshWorkLight();
    dirty=false;renderer.render(scene,camera);
    const anchors=[];
    for(const {item,p,tag,priority,reason} of entries){
      if(tag.hidden||!p.visible||focus&&focus.id!==item.id||(!presenting&&!editing&&density==='off'))continue;
      const y=p.userData.labelHeight??(item.type==='qc'||item.type==='lathe'?2.77:item.device?3.15:item.type==='rack'?2.45:1.15);
      projected.set(p.position.x,y,p.position.z).project(camera);
      if(projected.z< -1||projected.z>1)continue;
      anchors.push({id:item.id,x:(projected.x*.5+.5)*width,y:(.5-projected.y*.5)*height,priority,editing,placement:item.reserved||item.pending,reason,side:focus?0:Math.sign(p.position.x)});
    }
    const distance=camera.position.distanceTo(controls.target);
    const zoomed=manual&&!focus&&width>=760&&distance<25;
    const automatic=zoomed?autoDensity(width,distance):'pin';
    const positions=placeLabels(anchors,{width,height,obstacles,
      density:presenting?'pin':density==='auto'?automatic:density});
    for(const {item,tag} of entries){
      if(tag.hidden)continue;
      const r=positions.get(item.id);
      tag.style.visibility=r?'visible':'hidden';
      if(!r)continue;
      if(tag.dataset.size!==r.kind||tag.style.width!==r.w+'px'){
        tag.dataset.size=r.kind;
        tag.style.width=r.w+'px';tag.style.height=r.h+'px';
      }
      tag.style.transform=`translate3d(${r.left.toFixed(1)}px,${r.top.toFixed(1)}px,0)`;
      tag.style.setProperty('--link-x',r.offsetX+'px');
      tag.style.setProperty('--link-y',r.offsetY+'px');
      tag.style.setProperty('--link-length',Math.hypot(r.dx,r.dy)+'px');
      tag.style.setProperty('--link-angle',Math.atan2(r.dy,r.dx)+'rad');
      tag.style.setProperty('--pin-x',(r.offsetX+r.dx)+'px');
      tag.style.setProperty('--pin-y',(r.offsetY+r.dy)+'px');
    }
    tip.hidden=true;
    if(hover&&!editing&&!hover.hidden&&hover.style.visibility==='visible'&&['pin','compact'].includes(hover.dataset.size)){
      const r=hover.getBoundingClientRect();
      const x=(r.left+r.right)/2;
      const t=placeLabels([{id:'tip',x,y:r.top,priority:6}],{width,height,density:'detailed',obstacles:[...obstacles,r]}).get('tip');
      if(t&&t.kind==='detailed'){
        if(tip.innerHTML!==hover.innerHTML)tip.innerHTML=hover.innerHTML;
        tip.style.transform=`translate3d(${t.left}px,${t.top}px,0)`;tip.hidden=false;
      }
    }
  });
  function update(states,ids,selected,route=null){
    preview(null);
    lastRoute=route;
    routes.set(editing||!layers.route?null:route,entries.map(entry=>entry.item));
    lastStates=states;lastIds=ids;lastSelected=selected;dirty=true;refreshBounds=true;
    animated=[];
    for(const entry of entries){
      const {item,p,tag,outline,focus,accent}=entry;
      entry.markings.visible=editing||layers.markings;
      const machineItem=machines.find(m=>m.id===item.id);
      const data=item.device&&machineItem?states(machineItem):null;
      const dimmed=!editing&&data?.dimmed&&!ids.includes(item.id);
      tag.hidden=(!item.device&&!editing)||!!dimmed;
      toneDown(p,dimmed);
      entry.visual=stationVisual(data?.state,data?.task);
      // A gateway status is sufficient to light a beacon. It contains no axis pose.
      if(data?.observed)entry.visual.moving=false;
      p.userData.runtime=entry.visual.state;
      entry.signal?.set(entry.visual);
      entry.lamps?.(entry.visual);
      if(entry.signal&&(entry.visual.moving||entry.visual.light==='red'))animated.push(entry);
      if(!entry.visual.moving||entry.previousState!==entry.visual.state)p.userData.importedAsset?.pose([0,0,0],0,entry.visual.state);
      entry.previousState=entry.visual.state;
      const placement=item.pending?'待保存':item.reserved?'预留':'';
      tag.dataset.placement=placement;
      if(editing){
        tag.textContent=(item.label||item.id)+(placement?' · '+placement:'');
        tag.title=tag.textContent+' · '+item.name;
      }else{
        tag.removeAttribute('title');
        tag.innerHTML=data?.html??'';
      }
      entry.reason=tag.querySelector('.tag-reason')?.textContent;
      tag.setAttribute('aria-label',[item.label||item.id,item.name,editing&&placement,!editing&&data?.state,!editing&&data?.task,entry.reason].filter(Boolean).join(' · '));
      entry.priority=editing?(item.id===editSelected?4:item.device?1:0):
        item.id===selected?4:ids.includes(item.id)?3:
        entry.visual.alert?2:data?.task==='执行中'?1:0;
      tag.dataset.issue=entry.visual.alert&&data?.state!=='告警'?data.task:'';
      tag.dataset.state=data?.state??'';
      tag.dataset.active=String(editing?item.id===editSelected:ids.includes(item.id));
      tag.dataset.invalid=String(!!item.invalid);
      focus.visible=editing?item.id===editSelected||!!item.invalid:(item.device||browsing)&&ids.includes(item.id);
      outline.visible=editing&&item.id===editSelected;
      accent.color.set(editing?(item.invalid?'#ff4141':'#63dfff'):data?.state==='告警'||data?.task==='异常'?'#ff606c':
        data?.task==='待判定'?'#ffb75b':'#31d5ff');
    }
  }
  return {
    view,restore,setLayout,setRoom,present,endPresentation,update,
    onContextChange(listener){onContext=listener;},
    onCameraInput(orbit,turn){onOrbit=orbit;onTurn=turn;},
    setActive(value){
      if(active!==value)dirty=refreshBounds=true;
      active=value;
      controls.enabled=value&&!drag&&!request.walk;
    },
    setDensity(value){density=value;dirty=true;},
    setLayer(name,value){
      if(!Object.hasOwn(layers,name)||layers[name]===value)return;
      layers[name]=value;
      if(name==='markings')shell.markings(value);
      if(lastStates)update(lastStates,lastIds,lastSelected,lastRoute);
      renderer.shadowMap.needsUpdate=dirty=true;
    },
    setAnimation(value){
      animation=value;
      for(const e of animated)e.signal.animate(0);
      dirty=true;
    },
    setQuality(value){
      quality=value;
      for(const entry of entries)entry.signal?.quality(value==='high');
      applyQuality();
    },
    setWalls(value){
      showWalls=value;
      shell.setWalls(value);
      fit=!manual;dirty=true;
    },
    groundPoint(event){
      rayFor(event);
      const point=ray.ray.intersectPlane(plane,new T.Vector3());
      return point?[point.x,point.z]:null;
    },
    setEditing(enabled,id,browse=false){
      editing=enabled;browsing=browse;editSelected=id;
      if(editGrid)editGrid.visible=editing;
      if(lastStates)update(lastStates,lastIds,lastSelected,lastRoute);
    },
    setTheme(light){shell.theme(light);dirty=true;},
    setZone(code){shell.setZone(code);dirty=true;},
    setPan(enabled){
      controls.mouseButtons.LEFT=enabled?T.MOUSE.PAN:T.MOUSE.ROTATE;
      controls.touches.ONE=enabled?T.TOUCH.PAN:T.TOUCH.ROTATE;
    }
  };
}
