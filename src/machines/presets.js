import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Generic shapes model the visible structure only. No simulated axis positions or telemetry.
export const hasPresetShape=shape=>['compact','flat','drill','gantry'].includes(shape);

export function presetShape(shape,id,width,depth,{inspection=false}={}){
  if(!hasPresetShape(shape))throw Error('未知预置结构');
  const parts=build(shape,id);
  const groups=new Map();
  // Batch static pieces by finish, keeping the same geometry for preview, layout and inspection.
  for(const mesh of parts.children){
    mesh.updateMatrix();
    const data=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry;
    const part=inspection?mesh.userData.minimomPart:null;
    const key=mesh.material.id+'-'+(part||'');
    if(!groups.has(key))groups.set(key,{material:mesh.material,part,pieces:[]});
    groups.get(key).pieces.push(data.applyMatrix4(mesh.matrix));
    if(data!==mesh.geometry)mesh.geometry.dispose();
  }
  const body=new T.Group();
  for(const {material,pieces,part} of groups.values()){
    const mesh=new T.Mesh(mergeGeometries(pieces),material);
    if(part)mesh.userData.minimomPart=part;
    mesh.castShadow=!material.isMeshBasicMaterial&&!material.transparent;
    mesh.receiveShadow=true;
    body.add(mesh);
    for(const part of pieces)part.dispose();
  }
  body.scale.copy(parts.scale);
  const bounds=new T.Box3().setFromObject(body),size=bounds.getSize(new T.Vector3());
  const center=bounds.getCenter(new T.Vector3());
  body.position.set(-center.x,-bounds.min.y,-center.z);
  const root=new T.Group();
  root.add(body);
  root.scale.setScalar(Math.min(width/size.x,depth/size.z));
  return root;
}

function build(type,id){
 const group=new T.Group()
 const body=0xdce6ee,silver=0x9caaba,light=0xeef3f6,base=0x213348,ink=0x111e2d,dark=0x35465a,warm=0xffa121
 const flat=type==='flat'
 const color=type==='compact'?0x0a847d:0x2870ad
 const mats=new Map()
 const mark=(part,...meshes)=>{for(const mesh of meshes)mesh.userData.minimomPart=part}
 function mat(key){
  if(!mats.has(key)){
   const m=new T.MeshStandardMaterial({color:key==='window'?0x72aece:key,roughness:key===silver?.25:.43,metalness:key===silver?.75:.23})
   if(key==='window'){m.color.set(0x72aece);m.transparent=true;m.opacity=.26;m.depthWrite=false;m.roughness=.12}
   mats.set(key,m)
  }
  return mats.get(key)
 }
 function add(geom,c,x,y,z){
  const m=new T.Mesh(geom,typeof c==='object'?c:mat(c))
  m.position.set(x,y,z);group.add(m);return m
 }
 const box=(c,x,y,z,w,h,d,r=.016)=>add(r>0?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d),c,x,y,z)
 const cyl=(c,x,y,z,r,l,axis='y')=>{
  const m=add(new T.CylinderGeometry(r,r,l,20),c,x,y,z)
  if(axis==='x')m.rotation.z=Math.PI*.5
  if(axis==='z')m.rotation.x=Math.PI*.5
  return m
 }
 const txt=(v,x,y,z,w,h)=>{
  if(typeof document==='undefined')return;
  const c=document.createElement('canvas'); c.width=512;c.height=96
  const g=c.getContext('2d');g.fillStyle='#172737';g.fillRect(0,0,512,96);g.textAlign='center';g.fillStyle='#f2f6f8';g.font='bold 66px Arial';g.fillText(id||v,256,75,480)
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace
  const label=new T.MeshBasicMaterial({map:tex});label.userData.ownMap=true
  return add(new T.PlaneGeometry(w,h),label,x,y,z)
 }
 const vents=(x,y,z,w,n)=>{for(let j=0;j<n;j++)box(ink,x,y+.038*j,z,w,.015,.008,0)}
 const panel=(x,y,z)=>{
  const start=group.children.length
  box(base,x-.06,y,z-.09,.14,.25,.22)
  box(ink,x,y,z,.475,.89,.153,.035)
  box(dark,x,y+.2,z+.08,.397,.35,.015)
  box(0x103258,x,y+.2,z+.09,.372,.295,.015)
  for(let i=0;i<5;i++)box(i===1?0x61d9d4:0x6590af,x-.083,y+.31-i*.042,z+.101,i%2?.147:.11,.012,.005,0)
  box(0x3788c2,x+.094,y+.212,z+.104,.12,.14,.006)
  for(let i=0;i<8;i++)for(let j=0;j<5;j++)box((i===7||j===4)?silver:light,x-.158+i*.045,y-.02-j*.049,z+.084,.033,.033,.018,0)
  cyl(warm,x-.12,y-.319,z+.1,.064,.033,'z')
  cyl(0xd33926,x-.12,y-.319,z+.131,.042,.071,'z')
  cyl(0x218660,x-.022,y-.322,z+.105,.024,.031,'z')
  cyl(silver,x+.111,y-.319,z+.09,.053,.05,'z')
  cyl(ink,x+.111,y-.319,z+.125,.045,.041,'z')
  const p=new T.CatmullRomCurve3([new T.Vector3(x-.13,y-.419,z),new T.Vector3(x-.12,y-.6,z+.022),new T.Vector3(x+.01,y-.68,z+.03),new T.Vector3(x+.116,y-.55,z+.025),new T.Vector3(x+.11,y-.42,z+.01)])
  add(new T.TubeGeometry(p,23,.011,7),ink,0,0,0)
  mark('panel',...group.children.slice(start))
 }
 const beacon=(x,y,z)=>{
  cyl(ink,x,y+.019,z,.068,.038)
  cyl(dark,x,y+.079,z,.025,.103)
  for(let i=0;i<3;i++){cyl([0x516765,0x847a63,0x865257][i],x,y+.158+.075*i,z,.048,.065);cyl(ink,x,y+.196+.075*i,z,.049,.009)}
 }
 const foot=(w,d)=>{
  for(let x of [-1,1])for(let z of [-1,1])cyl(ink,x*(w/2-.22),.065,z*(d/2-.16),.11,.13)
  box(ink,0,.151,0,w-.13,.13,d-.08);box(base,0,.34,0,w,.32,d,.038)
  box(dark,0,.46,0,w+.02,.05,d+.02)
  vents(-w/2+.48,.247,d/2+.007,.69,5)
 }
 const chuck=(x,z,h,len)=>{
  mark('spindle',cyl(dark,x,h,z,.24,.21,'x'),cyl(silver,x+.115,h,z,.224,.105,'x'),cyl(ink,x+.16,h,z,.125,.088,'x'))
  cyl(silver,x+.23+len/2,h,z,.082,len,'x')
  for(const a of [0,2.0944,4.1888]){
    const jaw=box(silver,x+.206,h+.148*Math.cos(a),z+.148*Math.sin(a),.085,.134,.07)
    jaw.rotation.x=a;mark('spindle',jaw)
  }
 }
 if(flat){
  foot(4,.995)
  box(body,0,.61,0,4.05,.3,1.08,.03)
  box(color,0,.54,.55,4.05,.045,.026)
  box(color,0,1.05,-.47,4.0,.97,.1)
  box(ink,0,.77,0,3.9,.15,.87)
  for(let j of [-1,1])box(silver,.1,.87,j*.205,3.78,.08,.08)
  box(body,-1.54,1.23,.01,.9,.95,1.1,.047)
  box(color,-1.54,1.36,.53,.91,.53,.146)
  txt('TURN',-1.54,1.52,.609,.42,.086)
  for(let j=0;j<3;j++){cyl(ink,-1.79+j*.22,1.26,.624,.068,.058,'z');cyl(silver,-1.79+j*.22,1.26,.657,.04,.041,'z')}
  box(dark,-1.56,1,.568,.62,.159,.023);vents(-1.56,.96,.586,.58,3)
  chuck(-1.04,.062,1.29,1.43)
  box(body,1.18,1.01,.033,.65,.26,.645)
  cyl(color,1.154,1.29,.05,.169,.68,'x');cyl(silver,.72,1.29,.053,.092,.223,'x')
  cyl(dark,1.69,1.29,.054,.164,.077,'x')
  box(silver,.12,1.035,.185,.58,.21,.757)
  box(color,.12,.959,.59,.599,.419,.112)
  mark('table',box(ink,.15,1.238,.375,.285,.224,.248),box(silver,.103,1.364,.382,.342,.035,.29))
  cyl(silver,-.007,.984,.712,.113,.13,'z');cyl(ink,-.007,.984,.803,.053,.1,'z')
  for(let i=0;i<2;i++){box(base,.48+i*.045,.708,.53,2.85,.025,.041);cyl(silver,.413,.72-i*.064,.566,.022,2.9,'x')}
  box(dark,1.779,1.46,-.3,.09,1.69,.117);box(dark,1.779,2.208,.074,.09,.09,.84)
  panel(1.778,1.87,.493)
  return group
 }
 if(type==='gantry'){
  foot(3.6,3.18)
  box(body,0,.69,0,3.61,.465,3.179)
  box(base,0,.98,0,2.303,.19,3.93)
  mark('table',box(silver,0,1.12,.13,2.334,.17,2.91))
  for(let k=0;k<13;k++)mark('table',box(ink,-1.03+k*.17,1.214,.13,.024,.015,2.84,0))
  for(let side of [-1,1]){
   box(color,side*1.681,1.795,-.481,.512,2.815,1.179,.04)
   box(body,side*1.68,1.78,.132,.41,2.454,.1)
  }
  box(ink,0,3.045,-.189,4.205,.612,1.11,.038)
  box(body,0,3.019,.37,4.128,.536,.16)
  for(let z of [2.92,3.12])box(silver,0,z,.492,3.95,.058,.099)
  box(base,-.38,2.718,.745,.873,1.605,.749,.029)
  box(color,-.38,2.882,1.126,.826,1.352,.101,.025)
  mark('spindle',cyl(silver,-.38,1.917,.734,.184,.395))
  mark('tool',cyl(ink,-.38,1.639,.734,.048,.205))
  panel(1.693,1.991,.658);beacon(1.71,3.36,-.295)
  txt('GMC',-1.466,3.055,.553,.49,.145)
  return group
 }
 if(type==='drill'){
  const teal=0x297a82
  box(base,0,.066,0,.83,.119,1.168,.049)
  box(teal,0,.154,0,.818,.116,1.129,.041)
  box(silver,0,.22,.17,.72,.032,.691)
  for(let j=-1;j<2;j++)box(ink,j*.164,.236,.17,.017,.005,.66,0)
  cyl(base,0,.242,-.317,.194,.106)
  cyl(silver,0,1.182,-.317,.097,1.921)
  cyl(teal,0,.926,-.317,.15,.296)
  box(teal,0,.88,-.113,.267,.119,.42,.029)
  mark('table',box(dark,0,.935,.199,.7,.065,.61,.016),box(silver,0,.975,.2,.706,.029,.603,.013))
  for(let i=-2;i<3;i++)mark('table',box(ink,i*.121,.992,.195,.012,.004,.55,0))
  for(let i=0;i<33;i++)box(dark,-.095,.355+i*.047,-.317,.039,.017,.048,0)
  box(teal,0,1.861,-.066,.386,.477,.922,.077)
  cyl(dark,0,1.838,.234,.184,.581)
  mark('spindle',cyl(silver,0,1.549,.24,.121,.265),cyl(ink,0,1.402,.24,.076,.141))
  mark('tool',cyl(silver,0,1.289,.24,.016,.153))
  box(base,.001,2.151,-.049,.485,.184,1.12,.072)
  box(teal,0,2.23,-.047,.49,.091,1.121,.038)
  mark('panel',box(teal,0,1.89,.412,.339,.387,.09,.026))
  txt('Z-32',0,1.994,.46,.264,.075)
  mark('panel',cyl(warm,-.066,1.816,.472,.063,.032,'z'),cyl(0xcb3c21,-.066,1.816,.509,.043,.051,'z'),
    cyl(0x16855e,.075,1.814,.466,.038,.051,'z'))
  cyl(base,0,1.799,-.562,.197,.505)
  for(let j=0;j<12;j++)cyl(dark,0,1.558+j*.036,-.562,.223,.016)
  cyl(silver,.203,1.793,.193,.116,.167,'x')
  for(let i=0;i<3;i++){
   const h=i*2.094+.04
   cyl(silver,.299,1.793+.187*Math.cos(h),.193+.187*Math.sin(h),.011,.396).rotation.x=h
   add(new T.SphereGeometry(.049,16,16),ink,.299,1.793+.396*Math.cos(h),.193+.396*Math.sin(h))
  }
  return group
 }
 // Short bed, enclosed sliding doors and an external pendant.
 const w=2.82,d=1.747,high=2.028
 foot(w,d)
 const front=d*.5
 const left=-w/2,right=w/2
 const l=left+.585,r=right-.64,mx=(l+r)/2,gap=r-l
 box(body,0,1.232,-front+.17,w,1.609,.335,.041)
 box(body,0,high-.077,0,w,.173,d,.045)
 box(color,0,.651,0,w,.291,d,.034)
 box(ink,0,.876,.018,w,.15,d*.983)
 box(body,(l+left)/2,1.334,0,l-left,1.692,d,.045)
 box(body,(r+right)/2,1.334,0,right-r,1.692,d,.045)
 for(let k=0;k<9;k++)box(ink,left-.006,1.28+k*.053,-.41,.013,.021,.516,0)
 box(base,0,high-.102,front-.043,w,.215,.152)
 box(color,left+(l-left)*.5,1.334,front-.012,l-left-.015,1.65,.12,.023)
 box(color,right-(right-r)*.5,1.324,front-.012,right-r-.012,1.652,.122,.023)
 box(color,0,high-.019,front-.031,w,.074,.139,.022)
 box(base,0,high+.065,-.28,1.49,.11,.882,.04)
 for(let j=0;j<12;j++)box(dark,-.622+j*.111,high+.126,-.28,.038,.012,.776,0)
 box(silver,mx,.955,.134,gap,.04,.72)
 for(let i=0;i<7;i++)box(dark,mx,.978,-.19+i*.108,gap,.012,.029,0)
 chuck(l+.039,.356,1.361,gap*.44)
 mark('table',cyl(silver,r-.12,1.35,.31,.26,.208,'x'),cyl(base,r-.268,1.35,.31,.222,.091,'x'))
 for(let j=0;j<10;j++)mark('table',box(dark,r-.35,1.36+.181*Math.sin(j*.6283),.31+.181*Math.cos(j*.6283),.138,.057,.053))
 for(const sign of [-1,1]){
  const x=mx+gap*.25*sign,frame=.071
  box(body,x,high-.341,front,gap*.496,.22,.15,.02)
  box(body,x,.85,front,gap*.497,.252,.16)
  box(base,x,.993,front+.042,gap*.441,.044,.065)
  for(let side of [-1,1])box(body,x+side*(gap*.247-frame/2),1.355,front,frame,1.027,.152)
  box('window',x,1.33,front-.032,gap*.5-.113,1.202,.045)
  box(silver,mx+sign*.066,1.308,front+.142,.037,.428,.043,.012)
  for(let y of [1.11,1.515])box(dark,mx+sign*.066,y,front+.1,.041,.032,.117)
 }
 box(ink,right-(right-r)*.48,1.42,front+.022,(right-r)*.81,1.167,.096,.046)
 panel(right-(right-r)*.48,1.449,front+.17)
 box(base,left+(l-left)*.5,1.319,front+.057,(l-left)*.483,.671,.02,.029)
 box(0x24416a,left+(l-left)*.5,1.356,front+.071,(l-left)*.387,.495,.015,.014)
 vents(left+(l-left)*.5,.669,front+.052,(l-left)*.61,4)
 txt('TC-20',left+(l-left)*.5,1.819,front+.071,(l-left)*.695,.091)
 group.scale.y=.927
 beacon(right-.282,high+.009,front-.22)
 return group
}
