import { autoDensity, placeLabels } from './label-placement.js';
import { createLatheAsset } from './lathe-asset.js';
import { createMillAsset } from './mill-asset.js';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function mountScene(root, machines, select, onMove) {
  const renderer = new T.WebGLRenderer({antialias:true});
  let dirty=true,density='auto',width=0,height=0,obstacles=[],refreshBounds=true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  root.append(renderer.domElement);
  const scene = new T.Scene();
  scene.background = new T.Color('#071221');
  scene.fog = new T.FogExp2('#071221', .005);
  const room = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, .05).texture;
  scene.environmentIntensity = .8;
  room.dispose();
  pmrem.dispose();
  const camera = new T.PerspectiveCamera(41, 1, .15, 160);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = false;
  controls.panSpeed = 1.2;
  controls.minDistance = 7;
  controls.maxDistance = 65;
  controls.maxPolarAngle = Math.PI * .46;
  scene.add(new T.HemisphereLight('#e2edff','#5a606a',1.55));
  const sun = new T.DirectionalLight('#fff1df',2.45);
  sun.position.set(-12,25,6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-19,right:19,top:19,bottom:-19,near:1,far:65});
  sun.shadow.normalBias = .03;
  scene.add(sun);
  const mat = (color, metalness=0, roughness=.55) => new T.MeshStandardMaterial({color,metalness,roughness});
  const white=mat('#dde4e8',.27), steel=mat('#8e9eaa',.75,.32), dark=mat('#29343f',.44),
    blue=mat('#17628e',.45), yellow=mat('#d9aa29',.15), wall=mat('#738799',.2), glass=mat('#354c62',.58,.18),
    display=new T.MeshStandardMaterial({color:'#4bc5ee',emissive:'#155d91',emissiveIntensity:1});
  function box(p,m,x,y,z,a,b,c, shadow=true) {
    const mesh=new T.Mesh(new T.BoxGeometry(a,b,c),m);
    mesh.position.set(x,y,z);
    mesh.castShadow=shadow; mesh.receiveShadow=true; p.add(mesh);
    return mesh;
  }
  function cylinder(p,m,x,y,z,r,h) {
    const mesh=new T.Mesh(new T.CylinderGeometry(r,r,h,20),m);
    mesh.position.set(x,y,z); mesh.castShadow=true; p.add(mesh); return mesh;
  }
  const surface=document.createElement('canvas');
  surface.width=surface.height=256;
  const ctx=surface.getContext('2d');
  const pixels=ctx.createImageData(256,256);
  let seed=17;
  for(let i=0;i<pixels.data.length;i+=4){
    seed=(1664525*seed+1013904223)>>>0;
    const shade=144+((seed>>>24)%12);
    pixels.data.set([shade,shade+5,shade+9,255],i);
  }
  ctx.putImageData(pixels,0,0);
  const texture=new T.CanvasTexture(surface);
  texture.colorSpace=T.SRGBColorSpace;
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.repeat.set(6,6);
  const floor=mat('#8999a3',.37,.49);
  floor.map=texture;
  const grid = new T.GridHelper(110, 55, '#325f7c', '#18324a');
  grid.position.y=-.58;
  scene.add(grid);
  box(scene,floor,0,-.14,0,24,.28,22,false);
  const edge = new T.MeshBasicMaterial({color:'#2c8fb6'});
  for(const x of [-12.1,12.1]) box(scene,edge,x,-.23,0,.055,.045,22.15,false);
  for(const z of [-11.1,11.1]) box(scene,edge,0,-.23,z,24.2,.045,.055,false);
  for(let x=-1.92;x<2;x+=.49) box(scene,white,x,.014,-8.9,.27,.016,1.1,false);
  for(const z of [-6,0,6]) box(scene,wall,0,.005,z,24,.013,.019,false);

  box(scene,dark,0,-.4,0,24.25,.3,22.25,false);
  for(const x of [-2.2,2.2]) box(scene,yellow,x,.012,.4,.09,.015,19,false);
  for(let z=-9;z<=9;z+=3) box(scene,white,0,.012,z,.09,.014,1,false);
  for(const x of [-9.5,9.5]) box(scene,wall,x,.01,0,.025,.01,21,false);
  // A cutaway workshop: full rear/left facades and low near-side walls keep the machine view unobstructed.
  const plaster=mat('#d4dce0',.08,.72), frame=mat('#607585',.58,.42), sash=mat('#b5c7d0',.42,.48);
  const glazing=mat('#8baab9',.36,.24);
  const lightPanel=new T.MeshStandardMaterial({color:'#edfbff',emissive:'#b4e4ff',emissiveIntensity:.65});
  const facade=new T.Group();scene.add(facade);
  function bay(x,z,rotation,width){
    const p=new T.Group();p.position.set(x,0,z);p.rotation.y=rotation;facade.add(p);
    box(p,plaster,0,.65,0,width,1.3,.28);
    box(p,plaster,0,4.4,0,width,1.5,.28);
    box(p,glazing,0,2.55,0,width-.25,2.4,.16);
    for(const dx of [-width/2+.08,0,width/2-.08]) box(p,frame,dx,2.55,.03,.10,2.5,.23);
    for(const y of [1.36,2.55,3.76])box(p,sash,0,y,.07,width-.1,.085,.22);
    box(p,frame,-width/2,2.55,.12,.19,5.1,.31);
    box(p,frame,width/2,2.55,.12,.19,5.1,.31);
  }
  for(let x=-9;x<=9;x+=6)bay(x,-10.85,0,6);
  for(let z=-7.5;z<=7.5;z+=5)bay(-11.85,z,Math.PI/2,5);
  for(const x of [-12,12]){
    box(facade,plaster,x,.38,1,.28,.76,20);
    box(facade,frame,x,.78,1,.35,.12,20);
  }
  box(facade,plaster,0,.35,10.88,24,.7,.25);
  box(facade,frame,0,.73,10.88,24,.10,.31);
  // Steel structure, crane rail, roller-shutter door and electrical fixtures.
  for(const x of [-11.6,-5.8,0,5.8,11.6]){
    box(facade,frame,x,2.45,-10.4,.28,4.9,.38);
    box(facade,frame,x,4.86,-10.4,.32,.2,.65);
  }
  box(facade,frame,0,5.1,-10.75,24,.28,.28);
  box(facade,yellow,0,4.75,-9.5,24,.32,.42);
  box(facade,yellow,-11,4.75,0,.32,.32,21);
  box(facade,dark,1.5,4.45,-9.5,.75,.35,.65);
  cylinder(facade,steel,1.5,3.9,-9.5,.035,.85);
  box(facade,frame,6,1.9,-10.45,3.35,3.8,.39);
  for(let y=.17;y<3.7;y+=.19)box(facade,sash,6,y,-10.21,3.04,.16,.09);
  box(facade,dark,-6,1.13,-10.43,1.15,2.26,.32);
  box(facade,glazing,-6,1.57,-10.22,.74,.75,.09);
  for(const x of [-9,-3,3,9]){
    box(facade,frame,x,4.85,-9.8,.82,.12,.26);
    box(facade,lightPanel,x,4.76,-9.8,.7,.07,.19);
  }
  for(const z of [-7,0,7]){
    box(facade,frame,-11.35,3.4,z,.36,.9,.67);
    box(facade,yellow,-11.1,3.4,z,.025,.23,.25);
  }
  const sign=document.createElement('canvas');sign.width=512;sign.height=128;
  const signCtx=sign.getContext('2d');signCtx.fillStyle='#1a3b58';signCtx.fillRect(0,0,512,128);
  signCtx.fillStyle='#d9f1ff';signCtx.font='bold 55px sans-serif';signCtx.textAlign='center';signCtx.fillText('精密机加车间',256,82);
  const signTexture=new T.CanvasTexture(sign);signTexture.colorSpace=T.SRGBColorSpace;
  box(facade,new T.MeshBasicMaterial({map:signTexture}),-2,4.42,-10.25,3.8,.9,.04,false);
  function rack(p){
    for(const dx of [-.78,.78])for(const dz of [-.35,.35])box(p,blue,dx,1.05,dz,.08,2.1,.08);
    for(const y of [.32,.88,1.43,2]){
      box(p,dark,0,y,0,1.65,.075,.78);
      for(const dx of [-.53,0,.53])box(p,dx===0?dark:blue,dx,y+.16,0,.36,.25,.52);
    }
  }
  function workbench(p){
    box(p,steel,0,.87,0,1.4,.12,.78);
    for(const dx of [-.61,.61])for(const dz of [-.31,.31])box(p,dark,dx,.42,dz,.085,.85,.085);
    box(p,blue,0,.39,0,1.3,.08,.72);
    for(const dx of [-.42,0,.42]){
      cylinder(p,steel,dx,1.02,0,.14,.19);
      cylinder(p,dark,dx,1.122,0,.078,.015);
    }
  }
  function cart(p){
    box(p,blue,0,.46,0,.75,.8,1);
    box(p,steel,0,.89,0,.84,.08,1.06);
    for(let i=0;i<3;i++)cylinder(p,steel,-.22+i*.22,.99,0,.07,.15);
    for(const x of [-.27,.27])for(const z of [-.36,.36]){
      const wheel=cylinder(p,dark,x,.12,z,.1,.075);wheel.rotation.z=Math.PI/2;
    }
  }
  function bench(p) {
    box(p,steel,0,1,0,3,.16,1.25);
    box(p,blue,0,.42,0,2.45,.17,1);
    for(const x of [-1.35,1.35]) for(const z of [-.5,.5]) box(p,dark,x,.51,z,.12,1,.12);
    box(p,dark,.96,1.49,-.25,.62,.43,.1);
    box(p,display,.96,1.49,-.193,.52,.32,.016);
    box(p,steel,-.65,1.24,0,.95,.35,.7);
    box(p,white,-.65,1.76,-.23,.15,1,.15);
    box(p,white,-.65,2.23,.03,.16,.12,.68);
  }
  function machine(p, lathe) {
    const w=lathe?3.45:2.7;
    box(p,dark,0,.28,0,w+.17,.55,2.04);
    box(p,white,0,1.45,-.32,w,1.86,1.39);
    box(p,white,-w/2+.27,1.39,.47,.54,1.72,.4);
    box(p,white,w/2-.33,1.39,.47,.66,1.72,.4);
    box(p,white,0,2.15,.49,w,.38,.4);
    box(p,dark,0,1.26,.65,w-1.1,1.25,.09);
    box(p,glass,0,1.39,.706,w-1.29,.82,.026);
    const window = mat('#233743',.53,.2);
    if(lathe){
      box(p,window,-.2,1.43,.728,w-1.37,.65,.028);
      const chuck=cylinder(p,steel,-.68,1.42,.77,.23,.11);
      chuck.rotation.z=Math.PI/2;
      const bar=cylinder(p,steel,-.34,1.42,.77,.093,.59);
      bar.rotation.z=Math.PI/2;
      box(p,blue,.49,1.34,.773,.49,.14,.095);
    }else{
      box(p,window,-.16,1.44,.728,1.03,.65,.028);
      box(p,steel,-.16,1.63,.766,.26,.28,.095);
      cylinder(p,steel,-.16,1.45,.772,.065,.16);
      box(p,steel,-.16,1.22,.77,.65,.08,.11);
    }
    for(let i=0;i<5;i++) box(p,dark,-w/2+.5+i*.14,2.392,-.46,.095,.02,.3);
    box(p,dark,-w/2-.12,.57,-.23,.32,.25,1.21);
    box(p,steel,w/2+.095,.9,-.29,.19,.68,.82);
    box(p,steel,0,.94,.73,w-1.31,.08,.09);
    box(p,steel,-.18,1.36,.743,.055,.35,.05);
    box(p,blue,0,.65,.74,w,.085,.055);
    box(p,dark,w/2-.3,1.5,.76,.47,.82,.21);
    box(p,display,w/2-.3,1.69,.875,.33,.24,.02);
    for(let row=0;row<4;row++) for(let col=0;col<4;col++)
      box(p,steel,w/2-.45+col*.09,1.44-row*.07,.878,.045,.035,.02);
    box(p,dark,-.54,2.48,-.28,.54,.22,.47);
    cylinder(p,steel,.68,2.42,-.25,.04,.28);
    for(const [i,color] of ['#3a936e','#bc993f','#a64545'].entries())
      cylinder(p,mat(color),.68,2.56+i*.081,-.25,.075,.08);
  }
  const entries=[];
  let editing=false, editSelected=null, drag=null;
  let lastStates=null,lastIds=[],lastSelected=null;
  function createEntry(item){
    const p=new T.Group();scene.add(p);
    if(item.type==='qc')bench(p);
    else if(item.type==='mill'||item.type==='lathe'){
      const fallback=new T.Group();p.add(fallback);machine(fallback,item.type==='lathe');
      (item.type==='mill'?createMillAsset():createLatheAsset()).then(asset=>{
        if(!p.parent){asset.dispose();return;}
        fallback.traverse(o=>o.geometry?.dispose());fallback.removeFromParent();p.add(asset.root);p.userData.importedAsset=asset;
        asset.pose([0,0,0],0,p.userData.runtime??'待机',1);
        renderer.shadowMap.needsUpdate=true;dirty=true;
      }).catch(()=>{});
    }
    else if(item.type==='rack')rack(p);
    else if(item.type==='cart')cart(p);
    else workbench(p);
    if(item.device){
      const boundary=new T.MeshBasicMaterial({color:'#e3bd4e'});
      for(const dx of [-2.05,2.05])box(p,boundary,dx,.018,0,.045,.018,3.5,false);
      for(const dz of [-1.75,1.75])box(p,boundary,0,.018,dz,4.1,.018,.045,false);
    }
    const radius=item.device?2.05:item.type==='rack'?1.05:.85;
    const ring=new T.Mesh(new T.RingGeometry(radius-.065,radius,64),new T.MeshBasicMaterial({color:'#56dcff',side:T.DoubleSide}));
    ring.rotation.x=-Math.PI/2;ring.position.y=.035;ring.visible=false;p.add(ring);
    const tag=document.createElement('button');tag.className='machine-tag';tag.type='button';tag.onclick=()=>select(item.id);root.append(tag);
    const outline=new T.BoxHelper(p,0x66dcff);outline.visible=false;scene.add(outline);
    return {item,p,tag,ring,outline,priority:0};
  }
  function removeEntry(entry){
    entry.tag.remove();entry.p.userData.importedAsset?.dispose();scene.remove(entry.p);scene.remove(entry.outline);
    entry.p.traverse(o=>{if(o.geometry)o.geometry.dispose();});
    entry.ring.material.dispose();entry.outline.geometry.dispose();entry.outline.material.dispose();
  }
  function setLayout(items){
    for(let i=entries.length-1;i>=0;i--){
      if(!items.some(item=>item.id===entries[i].item.id)){removeEntry(entries[i]);entries.splice(i,1);}
    }
    for(const item of items){
      let entry=entries.find(e=>e.item.id===item.id);
      if(!entry){entry=createEntry(item);entries.push(entry);}
      entry.item={...item};entry.p.position.set(item.x,0,item.z);entry.p.rotation.y=T.MathUtils.degToRad(item.angle);
      entry.p.updateMatrixWorld(true);entry.outline.update();
    }
    renderer.shadowMap.needsUpdate=true;dirty=true;
    if(lastStates)update(lastStates,lastIds,lastSelected);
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
  let down;
  renderer.domElement.addEventListener('pointerdown',event=>{
    down=[event.clientX,event.clientY];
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
    if(!drag||event.pointerId!==drag.pointer)return;
    if(Math.hypot(event.clientX-down[0],event.clientY-down[1])<3)return;
    rayFor(event);const point=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!point)return;
    point.add(drag.offset);
    const x=Math.max(-10.5,Math.min(10.5,point.x)),z=Math.max(-9.5,Math.min(9.5,point.z));
    drag.entry.p.position.set(x,0,z);drag.entry.item.x=x;drag.entry.item.z=z;
    drag.entry.p.updateMatrixWorld(true);drag.entry.outline.update();renderer.shadowMap.needsUpdate=true;dirty=true;
  });
  function endDrag(event){
    if(!drag||event.pointerId!==drag.pointer)return false;
    const {entry,x,z}=drag;drag=null;controls.enabled=true;
    if(event.type!=='pointercancel'&&Math.hypot(event.clientX-down[0],event.clientY-down[1])>=3){
      onMove(entry.item.id,entry.item.x,entry.item.z);
    }else{
      entry.item.x=x;entry.item.z=z;entry.p.position.set(x,0,z);
      entry.p.updateMatrixWorld(true);entry.outline.update();renderer.shadowMap.needsUpdate=true;dirty=true;
    }
    if(renderer.domElement.hasPointerCapture(event.pointerId))renderer.domElement.releasePointerCapture(event.pointerId);
    return true;
  }
  renderer.domElement.addEventListener('pointercancel',endDrag);
  renderer.domElement.addEventListener('pointerup',event=>{
    if(endDrag(event))return;
    if(!down||event.button!==0||Math.hypot(event.clientX-down[0],event.clientY-down[1])>5)return;
    const entry=hitEntry(event);if(entry&&(editing||entry.item.device))select(entry.item.id);
  });
  let goal=null;
  function view(mode, ids=[]) {
    const group=entries.filter(e=>ids.includes(e.item.id));
    const focused=group.length && innerWidth>700;
    const center=focused ? group.reduce((v,e)=>v.add(e.p.position),new T.Vector3()).multiplyScalar(1/group.length) : new T.Vector3();
    if(focused) center.x+=group.length===1?3.0:3.8;
    const offset=mode==='top'?new T.Vector3(0,43,.02):focused?new T.Vector3(5,21,24):new T.Vector3(4,23,25);
    goal={target:center,position:center.clone().add(offset.multiplyScalar(focused?1:Math.min(1.75,Math.max(1.1,.85/camera.aspect))))};dirty=true;
  }
  controls.addEventListener('start',()=>{goal=null;dirty=true;});
  controls.addEventListener('change',()=>{dirty=true;});
  camera.position.set(4.4,25.3,27.5);
  controls.update();
  const obstacleNodes=[...document.querySelectorAll('.top,.workshop-info,.view-controls,.legend,#detail,#layout-toolbar,#model-library,#layout-editor,.scene-settings')];
  const observer=new ResizeObserver(()=>{refreshBounds=true;dirty=true;});
  obstacleNodes.forEach(node=>observer.observe(node));
  const resize=()=>{
    if(!root.clientWidth||!root.clientHeight)return;
    width=root.clientWidth;height=root.clientHeight;refreshBounds=true;
    camera.aspect=width/height;
    camera.fov=camera.aspect<1?56:41;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height);dirty=true;
  };
  new ResizeObserver(resize).observe(root);
  resize();
  if(camera.aspect<.8)view('angle');
  const projected=new T.Vector3();
  let active=true;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)dirty=true;});
  renderer.setAnimationLoop(()=>{
    if(!active||document.hidden)return;
    if(goal){
      dirty=true;camera.position.lerp(goal.position,.12);
      controls.target.lerp(goal.target,.12);
      if(camera.position.distanceTo(goal.position)<.025){
        camera.position.copy(goal.position); controls.target.copy(goal.target); goal=null;
      }
    }
    controls.update();
    if(!dirty)return;
    dirty=false;renderer.render(scene,camera);
    if(refreshBounds){
      obstacles=obstacleNodes.map(node=>node.getBoundingClientRect()).filter(r=>r.width&&r.height);
      refreshBounds=false;
    }
    const anchors=[];
    for(const {item,p,tag,priority} of entries){
      if(tag.hidden)continue;
      projected.set(p.position.x,item.type==='qc'?2.42:item.device?2.91:item.type==='rack'?2.15:1.15,p.position.z).project(camera);
      if(projected.z< -1||projected.z>1)continue;
      anchors.push({id:item.id,x:(projected.x*.5+.5)*width,y:(.5-projected.y*.5)*height,priority,editing});
    }
    const positions=placeLabels(anchors,{width,height,obstacles,
      density:density==='auto'?autoDensity(width,camera.position.distanceTo(controls.target)):density});
    for(const {item,tag} of entries){
      if(tag.hidden)continue;
      const r=positions.get(item.id);
      tag.style.visibility=r?'visible':'hidden';
      if(!r)continue;
      if(tag.dataset.size!==r.kind){
        tag.dataset.size=r.kind;
        tag.style.width=r.w+'px';tag.style.height=r.h+'px';
      }
      tag.style.transform=`translate3d(${r.left.toFixed(1)}px,${r.top.toFixed(1)}px,0)`;
      tag.style.setProperty('--link-x',r.offsetX+'px');
      tag.style.setProperty('--link-y',r.offsetY+'px');
      tag.style.setProperty('--link-length',Math.hypot(r.dx,r.dy)+'px');
      tag.style.setProperty('--link-angle',Math.atan2(r.dy,r.dx)+'rad');
    }
  });
  function update(states,ids,selected){
    lastStates=states;lastIds=ids;lastSelected=selected;dirty=true;refreshBounds=true;
    for(const entry of entries){
      const {item,p,tag,ring,outline}=entry;
      const machineItem=machines.find(m=>m.id===item.id);
      const data=item.device&&machineItem?states(machineItem):null;
      const dimmed=!editing&&data?.dimmed&&!ids.includes(item.id);
      tag.hidden=(!item.device&&!editing)||!!dimmed;
      p.userData.runtime=data?.state==='运行'?'执行中':data?.state==='告警'?'报警':'待机';
      p.userData.importedAsset?.pose([0,0,0],0,p.userData.runtime,1);
      if(editing)tag.textContent=item.id+' · '+item.name;else tag.innerHTML=data?.html??'';
      tag.title=item.id+' · '+item.name+(data?' · '+data.state:'');
      tag.setAttribute('aria-label',tag.title+(data?.task?' · '+data.task:''));
      entry.priority=editing?(item.id===editSelected?4:item.device?1:0):
        item.id===selected?4:ids.includes(item.id)?3:
        data?.state==='告警'||data?.task==='待判定'?2:data?.task==='执行中'?1:0;
      tag.dataset.state=data?.state??'';
      tag.dataset.active=String(editing?item.id===editSelected:ids.includes(item.id));
      ring.visible=(!dimmed&&item.device)||editing&&item.id===editSelected;
      outline.visible=editing&&item.id===editSelected;
      ring.material.color.set(item.id===editSelected&&editing?'#97eeff':data?.state==='告警'?'#ff646a':
        data?.task==='待判定'?'#ffb75b':ids.includes(item.id)?'#43cdff':data?.state==='运行'?'#5fdba9':'#7597ae');
    }
  }
  return {view,setLayout,setActive(value){if(active!==value)dirty=refreshBounds=true;active=value;controls.enabled=value&&!drag;},
  setDensity(value){density=value;dirty=true;},
  setQuality(value){
    renderer.setPixelRatio(value==='performance'?1:Math.min(devicePixelRatio,value==='high'?2:1.5));
    renderer.shadowMap.enabled=value!=='performance';renderer.shadowMap.needsUpdate=true;resize();
  },
  setWalls(value){facade.visible=value;renderer.shadowMap.needsUpdate=true;dirty=true;},groundPoint(event){rayFor(event);const p=ray.ray.intersectPlane(plane,new T.Vector3());return p?[p.x,p.z]:null;}, setEditing(enabled,id){
    editing=enabled;editSelected=id;
    if(lastStates)update(lastStates,lastIds,lastSelected);
  },setTheme(light){
    const color=light?'#dce7ef':'#071221';
    scene.background.set(color);scene.fog.color.set(color);
    grid.material.opacity=light?.25:.45;grid.material.transparent=true;
    renderer.toneMappingExposure=light?1.10:1.04;dirty=true;
  },setPan(enabled){
    controls.mouseButtons.LEFT=enabled?T.MOUSE.PAN:T.MOUSE.ROTATE;
    controls.touches.ONE=enabled?T.TOUCH.PAN:T.TOUCH.ROTATE;
  },update};
}
