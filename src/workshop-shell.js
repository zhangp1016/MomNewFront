import {visibleWall} from './workshop-camera.js';
import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {parts,paintedTexture,decal} from './workshop-graphics.js';

const metal=(color,metalness=.45,roughness=.42)=>new T.MeshStandardMaterial({color,metalness,roughness});
const paint=color=>new T.MeshBasicMaterial({color,toneMapped:false});

function epoxy(markings=true){
  return paintedTexture(2048,2048,(ctx,w,h)=>{
    // Grain, expansion joints and diffused high-bay light reflected in the finish.
    const pixels=ctx.createImageData(w,h);
    let seed=117;
    for(let i=0;i<pixels.data.length;i+=4){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const value=145+((seed>>>24)%33);
      pixels.data[i]=value;pixels.data[i+1]=value+3;pixels.data[i+2]=value+8;pixels.data[i+3]=255;
    }
    ctx.putImageData(pixels,0,0);
    // Multi-scale grain breaks up long specular streaks without a second floor pass.
    const noise=document.createElement('canvas');
    const nc=noise.getContext('2d');
    for(const [nx,ny,alpha] of [[370,760,.16],[72,95,.105],[19,23,.1]]){
      noise.width=nx;noise.height=ny;
      const data=nc.createImageData(nx,ny);
      for(let i=0;i<data.data.length;i+=4){
        seed=(Math.imul(1664525,seed)+1013904223)>>>0;
        const value=seed>>>24;
        data.data.set([value,value,value,255],i);
      }
      nc.putImageData(data,0,0);
      ctx.globalAlpha=alpha;ctx.drawImage(noise,0,0,w,h);
    }
    ctx.globalAlpha=1;
    ctx.scale(w/24,h/22);
    ctx.translate(12,11);
    for(let x=-12;x<12;x+=4)for(let z=-11;z<11;z+=5.5){
      ctx.strokeStyle='#33425840';ctx.lineWidth=.016;ctx.strokeRect(x,z,4,5.5);
      ctx.strokeStyle='#ffffff44';ctx.strokeRect(x+.02,z+.02,3.96,5.46);
    }
    for(const x of [-10,-5,0,5,10])for(const z of [-9,-3,4,9]){
      const g=ctx.createRadialGradient(x,z,0,x,z,3.2);
      g.addColorStop(0,'#e6f2ff56');g.addColorStop(.45,'#ddecff18');g.addColorStop(1,'#b8d1ec00');
      ctx.fillStyle=g;ctx.fillRect(x-3.2,z-3.2,6.4,6.4);
    }
    for(const [x,z,rx,rz,alpha] of [[.22,1,1.8,14,.21],[-3.5,3,1,8,.23],[4.4,-3,.9,7,.21],[9.6,2,.65,13,.27],[-10.4,0,.95,14,.19]]){
      ctx.save();ctx.translate(x,z);ctx.scale(rx,rz);
      const spill=ctx.createRadialGradient(0,0,0,0,0,1);
      spill.addColorStop(0,'#fff8e9');spill.addColorStop(.46,'#e3edfa96');spill.addColorStop(1,'#f1f7ff00');
      ctx.globalCompositeOperation='screen';ctx.globalAlpha=alpha;
      ctx.fillStyle=spill;ctx.fillRect(-1,-1,2,2);ctx.restore();
    }
    if(!markings)return;
    ctx.fillStyle='#23334409';ctx.fillRect(-2.18,-9,4.36,19);
    ctx.fillStyle='#ffbd2d';
    for(const x of [-2.2,2.1])ctx.fillRect(x,-8.5,.085,18.7);
    ctx.fillStyle='#f2f6f6';
    for(let i=0;i<9;i++)ctx.fillRect(-2.05+i*.48,-9.4,.28,.96);

    for(const side of [-1,1]){
      for(const z of [-5.5,6.8]){
        ctx.save();ctx.translate(side*1.13,z);ctx.scale(side,side);
        ctx.beginPath();ctx.moveTo(-.32,-.1);ctx.lineTo(0,-.45);ctx.lineTo(.32,-.1);
        ctx.lineWidth=.09;ctx.strokeStyle='#fafafaab';ctx.stroke();ctx.restore();
      }
      ctx.fillStyle='#d0d9dfaa';ctx.fillRect(side*10.95,-9,.045,19);
    }
    ctx.fillStyle='#17263342';
    for(const [x,z,dx,dz] of [[-12,0,2,0],[12,0,-2,0],[0,-11,0,2]]){
      const g=ctx.createLinearGradient(x,z,x+dx,z+dz);
      g.addColorStop(0,'#1829389c');g.addColorStop(1,'#13203800');ctx.fillStyle=g;
      ctx.fillRect(-12,-11,24,22);
    }
  });
}

// A baked highlight under the ceiling lights, separate from live object reflections.
// Its broken edge follows the stipple of the epoxy without requiring a post-process.
function overheadHighlights(){
  return paintedTexture(640,1024,(ctx,w,h)=>{
    ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);
    ctx.scale(w/24,h/22);ctx.translate(12,11);
    ctx.globalCompositeOperation='lighter';
    let seed=2137;
    const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
    for(const [x,z,r,l,shade] of [[0,-1,1.26,15,'#b6c3dd'],[-3.85,1,.83,12,'#efc893'],[4.06,-2,.65,12,'#ccc2b8'],[-9.8,2,.66,14,'#b3c2d4'],[9.6,.4,.53,13,'#c9d5df']]){
      ctx.save();ctx.translate(x,z);ctx.scale(r,l);
      for(let i=0;i<860;i++){
        const y=(i+random())*2/860-1;
        const width=.45+random()*.62;
        ctx.save();ctx.translate((random()-.5)*.46,y);ctx.scale(width,.003+random()*.011);
        const g=ctx.createRadialGradient(0,0,0,0,0,1);
        g.addColorStop(0,shade);g.addColorStop(1,'#000');
        ctx.fillStyle=g;ctx.globalAlpha=(1-y*y)*(.05+random()*.105);
        ctx.fillRect(-1,-1,2,2);ctx.restore();
      }
      ctx.restore();
    }
  });
}

// Use a gradual falloff at the edge of the site instead of a square horizon.
function siteGrid(){
  const vertices=[],colors=[];
  function vertex(x,z,axis){
    vertices.push(x,-.78,z);
    const alpha=1-T.MathUtils.smoothstep(Math.hypot(x,z),16,47);
    colors.push(.35,.58,.84,alpha*(axis?1:.68));
  }
  for(let i=-46;i<=46;i+=2)for(let j=-46;j<46;j+=2){
    vertex(i,j,i===0);vertex(i,j+2,i===0);
    vertex(j,i,i===0);vertex(j+2,i,i===0);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,4));
  const material=new T.LineBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,toneMapped:false});
  return new T.LineSegments(geometry,material);
}

// Complete the room only for the eye-level camera. Overhead views retain the cutaway.
function encloseAisle({graphite,panels,panes,trim,light,ochre,black}){
  const room=new T.Group();
  const {box,finish}=parts(room);
  box(panels,0,5.79,0,24.25,.18,22.24);
  for(let i=0;i<=4;i++){
    const z=-11+i*5.5;
    box(graphite,0,5.55,z,24,.3,.18);
    box(trim,0,5.42,z,24,.06,.32);
    if(i===4)continue;
    for(const x of [-8,-3,3,8]){
      box(black,x,5.46,z+2.75,.55,.19,3.35);
      box(light,x,5.345,z+2.75,.45,.06,3.2);
    }
  }
  for(const x of [-10,-6,0,6,10])box(trim,x,5.61,0,.15,.13,22);
  finish();
  {
    const wall=new T.Group();room.add(wall);
    const length=24;
    wall.position.set(0,0,10.96);
    wall.rotation.y=Math.PI;
    const row=parts(wall);
    row.box(graphite,0,2.85,0,length,5.7,.2);
    row.box(black,0,.27,.13,length,.54,.16);
    for(let i=0;i<=4;i++){
      const x=-length/2+i*length/4;
      row.box(graphite,x,2.85,.24,.33,5.7,.34);
      row.box(ochre,x,.74,.26,.37,.28,.39);
      if(i===4)continue;
      for(let j=0;j<6;j++){
        const px=x+(j+.5)*length/24;
        row.box(panels,px,2.22,.12,length/24-.02,3.55,.06);
        row.box(panes,px,4.79,.12,length/24-.055,1.13,.08);
      }
    }
    for(const y of [4.15,4.77,5.37])row.box(trim,0,y,.21,length,.07,.08);
    {
      for(const x of [-1.02,1.02]){
        row.box(trim,x,1.72,.48,2,3.44,.22);
        row.box(panes,x,2.07,.602,1.7,1.33,.05);
        row.box(black,x*.31,1.34,.67,.42,.07,.11);
      }
      row.box(black,0,3.51,.5,4.35,.2,.5);
      row.box(light,0,3.53,.76,2.15,.06,.035);
    }
    row.finish();
  }
  room.traverse(part=>{part.castShadow=false;});
  return room;
}

export function buildWorkshop(scene,renderer){
  const room=new T.Group();
  scene.add(room);
  let sides=['left','back','right'];
  const deck=metal('#a4b4c3',.24,.41);
  deck.map=epoxy();
  deck.emissiveMap=overheadHighlights();deck.emissive.set('#ffffff');
  const graphite=metal('#292e39'),trim=metal('#56616e',.58,.36);
  function slab(mat,w,d,h,y){
    const mesh=new T.Mesh(new RoundedBoxGeometry(w,h,d,2,.075),mat);
    mesh.position.y=y;mesh.receiveShadow=true;room.add(mesh);
  }
  slab(graphite,24.36,22.36,.32,-.53);
  slab(trim,24.45,22.45,.16,-.31);
  slab(graphite,24.22,22.22,.24,-.13);
  const plane=new T.Mesh(new T.PlaneGeometry(24,22),deck);
  plane.rotation.x=-Math.PI/2;plane.receiveShadow=true;room.add(plane);
  const markers=parts(room),inset=paint('#3fdef5');
  for(const x of [-10.4,-3.6,3.6,10.4]){
    markers.box(inset,x,-.28,11.238,.96,.063,.016);
    markers.box(inset,12.23,-.28,x,.01,.04,.68);
  }
  markers.finish();
  // The world background is supplied by the themed CSS gradient below the WebGL canvas.
  const grid=siteGrid();scene.add(grid);
  const hemi=new T.HemisphereLight('#e6efff','#8e9baa',1.25);
  const sun=new T.DirectionalLight('#fff2de',2.2);
  sun.position.set(9,21,9);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-18,right:18,top:18,bottom:-18,near:1,far:54});
  sun.shadow.normalBias=.022;sun.shadow.bias=-.00018;sun.shadow.radius=2.2;
  const rim=new T.DirectionalLight('#afdaff',1.32);rim.position.set(-10,9,-14);
  scene.add(hemi,sun,rim);
  const panels=metal('#617083',.3,.65),steel=metal('#a1adbb',.68,.29);
  const black=metal('#152638'),ochre=metal('#e69519',.39,.38);
  const panes=metal('#6c94b4',.32,.17);panes.emissive.set('#588ed0');
  panes.emissiveMap=paintedTexture(16,128,ctx=>{
    const sky=ctx.createLinearGradient(0,0,0,128);
    sky.addColorStop(0,'#2f4b7c');sky.addColorStop(.43,'#7899c6');sky.addColorStop(.62,'#dbeafe');sky.addColorStop(.85,'#879cbe');sky.addColorStop(1,'#c9e8ff');
    ctx.fillStyle=sky;ctx.fillRect(0,0,16,128);
  });
  const light=paint('#fff8e7'),signal=paint('#ffc15d');
  const diffuser=paintedTexture(192,64,ctx=>{
    ctx.scale(3,1);
    const glow=ctx.createRadialGradient(32,32,0,32,32,32);
    glow.addColorStop(0,'#ffeace96');glow.addColorStop(.6,'#ffe8cb32');glow.addColorStop(1,'#ffe8cb00');
    ctx.fillStyle=glow;ctx.fillRect(0,0,64,64);
  });
  const groups=[];
  let zone,zoneCode;
  function setZone(code='A01'){
    if(zoneCode===code)return;
    zoneCode=code;
    const texture=zone.material.map;
    const ctx=texture.image.getContext('2d');
    ctx.clearRect(0,0,768,320);
    ctx.fillStyle='#e9e9e9';
    ctx.font='bold 240px Arial, sans-serif';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.fillText(code.length>12?code.slice(0,11)+'…':code,376,176,700);
    texture.needsUpdate=true;
  }
  function wallSection(side,start,end){
    const rear=side==='back',left=side==='left';
    const group=new T.Group();
    group.name='wall-'+side+'-'+start;
    group.position.set(rear?0:left?-11.96:11.96,0,rear?-10.96:(start+end)/2);
    group.rotation.y=rear?0:left?Math.PI/2:-Math.PI/2;
    room.add(group);
    groups.push({group,side,start,end});
    const {box,drum,finish}=parts(group);
    const length=end-start,half=length/2;
    // Local Z faces the room. Window frames, pipe supports and lamps cut away with the bay.
    box(graphite,0,2.83,0,length,5.66,.18);
    box(black,0,.28,.11,length,.56,.17);
    box(trim,0,.55,.17,length,.07,.15);
    box(trim,0,5.62,.1,length,.18,.35);
    const count=rear?32:8;
    for(let i=0;i<count;i++){
      const x=-half+length*(i+.5)/count;
      box(panels,x,rear?3:2.32,.12,length/count-.014,rear?5.02:3.62,.072);
      for(const dx of [-.23,0,.23]){
        box(panels,x+dx,rear?3:2.32,.177,.045,rear?5:3.61,.054);
      }
      if(!rear)box(panes,x,4.78,.133,length/count-.05,1.18,.078);
    }
    for(let i=0;i<=(rear?4:1);i++){
      const x=-half+i*(rear?6:length);
      if(rear&&i===2)continue;
      if(!rear&&i===1&&(left?start!==-11:end!==11))continue;
      box(graphite,x,2.79,.23,.25,5.58,.37);
      box(trim,x,2.79,.43,.32,5.58,.06);
      box(black,x,.34,.28,.47,.68,.53);
      for(const y of [.34,.6])box(ochre,x,y,.555,.38,.112,.022,.34);
      box(steel,x,4.105,.45,.37,.118,.56);
    }
    // Cold clerestory light, service pipework, junction cabinets and paired bracing.
    if(!rear){
      for(const y of [4.16,4.77,5.41])box(trim,0,y,.2,length,.064,.115);
      for(let i=0;i<=4;i++)box(trim,-half+i*length/4,4.78,.224,.052,1.25,.08);
      for(const [y,r,m] of [[3.60,.069,steel],[3.82,.035,ochre],[3.98,.047,trim]]){
        drum(m,0,y,.51,r,length,Math.PI/2);
        for(const x of [-1.8,1.8])drum(graphite,x,y,.51,r*1.24,.073,Math.PI/2);
      }
      for(const x of [-1.55,0,1.55])box(graphite,x,3.78,.53,.067,.58,.17);
      const cabinetX=left?1.75:-1.75;
      box(trim,cabinetX,1.62,.28,.66,1.03,.29);
      box(steel,cabinetX,1.62,.436,.61,.978,.046);
      box(signal,cabinetX,1.76,.467,.165,.139,.019);
      box(black,cabinetX+.19,1.53,.469,.045,.2,.017);
      for(const side of [-1,1]){
        drum(steel,cabinetX+.155*side,2.86,.28,.03,1.48);
        drum(black,cabinetX+.155*side,.86,.27,.032,.53);
        if(start===-5.5||start===0)box(graphite,side*length*.26,2.25,.235,.082,4.23,.102,side*.596);
      }
    }
    for(const x of (rear?[-7.9,0,7.9]:[0])){
      box(black,x,5.43,.72,.094,.108,1.35);
      box(black,x,5.296,1.31,1.92,.15,.37);
      box(trim,x,5.353,1.31,1.79,.08,.4);
      box(light,x,5.196,1.34,1.78,.066,.31);
      box(light,x,5.237,1.498,1.75,.041,.02);
      const bloom=decal(group,diffuser,x,5.185,1.521,3.8,.99);
      bloom.material.blending=T.AdditiveBlending;
      bloom.rotation.x=Math.PI/5;
    }
    if(rear){
      const sign=paintedTexture(768,320,()=>{});
      zone=decal(group,sign,0,2.72,.49,4.8,2);
      setZone();
      box(black,-4.18,1.3,.21,1.52,2.6,.18);
      box(trim,-4.18,1.29,.308,1.38,2.54,.05);
      box(panes,-4.18,1.72,.348,1.08,.84,.05);
      box(steel,-3.64,1.04,.38,.22,.06,.12);
      // Girder, hoist drum, safety walkway, end carriages and block.
      for(const y of [4.05,4.61])box(ochre,0,y,1.67,23.4,.095,.78);
      box(ochre,0,4.33,1.67,23.34,.51,.36);
      box(black,0,4.66,1.68,23.26,.054,.55);
      for(let x=-11.3;x<11.6;x+=1.4){
        box(ochre,x,4.33,1.89,.046,.5,.115);
        drum(ochre,x,4.93,1.97,.024,.53);
      }
      for(const y of [4.94,5.21])drum(ochre,0,y,1.97,.021,22.7,Math.PI/2);
      for(const x of [-11.37,11.37]){
        box(graphite,x,4.01,1.66,.49,.4,2.18);
        box(ochre,x,4.39,1.66,.52,.35,1.86);
      }
      const hoist=2.9;
      box(black,hoist,4.03,1.93,1.15,.46,.81);
      box(ochre,hoist,4.1,2.348,.79,.24,.06);
      drum(steel,hoist,3.78,1.95,.149,.77,Math.PI/2);
      for(const x of [hoist-.142,hoist+.142])drum(black,x,3.27,1.94,.018,1.02);
      box(ochre,hoist,2.77,1.96,.43,.41,.29);
      drum(black,hoist,2.77,2.119,.111,.045,0,Math.PI/2);
      drum(black,hoist,2.48,1.97,.042,.22);
      const hook=new T.Mesh(new T.TorusGeometry(.145,.045,7,16,Math.PI*1.52),ochre);
      hook.rotation.z=1.54;hook.position.set(hoist,2.26,1.97);group.add(hook);
    }
    finish();
  }
  wallSection('back',-12,12);
  for(const side of ['left','right'])for(let z=-11;z<11;z+=5.5)wallSection(side,z,z+5.5);
  let enabled=true,aisle;
  function cutaway(camera,target,walking=false,editing=false){
    if(enabled&&walking&&!aisle){
      aisle=encloseAisle({graphite,panels,panes,trim,light,ochre,black});scene.add(aisle);
    }
    if(aisle)aisle.visible=enabled&&walking;
    grid.visible=!walking;
    const eye=camera.position.clone().divide(room.scale),aim=target.clone().divide(room.scale);
    for(const {group,side,start,end} of groups){
      const visible=sides.includes(side)&&visibleWall({side,start,end,eye,target:aim,wasVisible:group.visible,enabled,walking,editing});
      if(group.visible!==visible){group.visible=visible;renderer.shadowMap.needsUpdate=true;}
    }
  }
  function theme(day){
    scene.background=null;
    scene.fog=new T.FogExp2(day?'#cfdfeb':'#0c2036',.004);
    grid.material.opacity=day?.17:.23;
    grid.material.color.set(day?'#698394':'#9cbada');
    deck.color.set(day?'#abb5bf':'#6a6a76');
    deck.emissiveIntensity=day?.35:1.12;
    zone.material.color.set(day?'#273c56':'#ffffff');
    panels.color.set(day?'#abb5c1':'#5b5b64');
    panes.emissiveIntensity=day?.85:.74;
    scene.environmentIntensity=day?.59:.44;
    hemi.intensity=day?1.08:.59;
    sun.intensity=day?2.08:1.59;
    rim.intensity=day?.92:1.22;
    renderer.toneMappingExposure=day?1:.96;
  }
  function markings(visible){
    deck.map.dispose();deck.map=epoxy(visible);
  }
  function setRoom({width,depth,walls}){
    sides=walls;
    // Leave the area code visible below the crane from the raised overview.
    zone.position.y=2.3;
    room.scale.set(width/24,1,depth/22);
    const size=Math.max(18,Math.hypot(width,depth)/2+1);
    sun.position.set(9,21,9).multiplyScalar(size/18);
    Object.assign(sun.shadow.camera,{left:-size,right:size,top:size,bottom:-size,far:size*3});
    sun.shadow.camera.updateProjectionMatrix();
  }
  return {cutaway,theme,markings,setZone,setRoom,setWalls(value){enabled=value;},sun,deck};
}
