// node scripts/build-training-lathes.mjs — self-contained GLBs for the local training factory.
// Both front elevations face +Z. Keep inspection part tags on the exported meshes.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {Box3, Vector3} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {machineParts,assembleMachine} from '../src/machines/presets.js';
import {indexInspectionParts} from '../src/machines/part-index.js';

// The Three exporter uses only this FileReader method for untextured binary scenes.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob){
    this.result=await blob.arrayBuffer();
    this.onloadend();
  }
};

const porcelain=0xebeef0,scarlet=0xba2d2a,marine=0x13588c,graphite=0x202935;

// The chuck holds a short stepped shaft. The indexed tool turret is on the saddle.
function workZone({box,cyl,mark,chuck,ink,dark,silver,body},left,right,y,z){
  const width=right-left,c=(left+right)/2;
  box(body,c,1.4,-.55,width,1.12,.13);
  box(dark,c,.775,0,width,.20,1.37);
  for(let i=0;i<6;i++)box(silver,c,.89,-.28+i*.17,width,.037,.08,0);
  chuck(left+.01,z,y,width*.32);
  mark('spindle',cyl(silver,left+.36,y,z,.125,.206,'x'));
  const x=right-.42;
  mark('table',box(silver,x,y-.32,z,.57,.28,.61),box(dark,x,y-.12,z,.49,.27,.53));
  mark('tool',cyl(ink,x+.045,y+.08,z,.306,.32,'x'),cyl(silver,x-.135,y+.08,z,.265,.08,'x'));
  for(let j=0;j<10;j++){
    const a=j*Math.PI/5;
    const holder=box(dark,x-.193,y+.08+.225*Math.cos(a),z+.225*Math.sin(a),.16,.092,.085,.006);
    holder.rotation.x=a;
    mark('tool',holder);
  }
  mark('tool',box(ink,x-.333,y+.012,z+.225,.21,.054,.056,0),
    box(0xecad42,x-.433,y+.042,z+.225,.04,.012,.052,0));
}

function roof({box,cyl,ink,silver,dark},x,y,z,w){
  box(ink,x,y+.051,z,w,.11,.65,.04);
  for(let i=0;i<14;i++)box(dark,x-w*.46+i*w*.07,y+.116,z,.039,.026,.54,0);
  for(const side of [-1,1])cyl(silver,x+side*(w/2-.026),y+.115,z+.282,.014,.009);
}

// Raised lettering stays legible when a model is installed at a different station.
function badge({box,light},x,y,z){
  box(graphite,x,y,z,.489,.174,.024,.01);
  for(const dx of [-.14,.14]){
    box(light,x+dx-.045,y,z+.014,.021,.112,.006,0);
    for(const s of [-1,1])box(light,x+dx,y+s*.047,z+.014,.109,.021,.006,0);
  }
  for(const s of [-1,1])box(light,x+s*.046,y,z+.014,.021,.112,.006,0);
  box(light,x,y,z+.014,.022,.137,.006,0).rotation.z=.74;
}

function slant(m){
  const {box,cyl,panel,beacon,foot,vents,ink,dark,silver}=m;
  foot(3.57,1.76);
  box(porcelain,0,.6,0,3.58,.25,1.77,.041);
  box(ink,0,.73,0,3.55,.055,1.76);
  box(porcelain,0,1.41,-.717,3.58,1.47,.34,.045);
  box(porcelain,0,2.085,-.22,3.57,.185,1.316,.05);
  // Fixed headstock, right electrical cabinet and a single inclined sliding door.
  box(porcelain,-1.345,1.42,0,.89,1.525,1.77,.05);
  box(porcelain,1.283,1.42,0,1.013,1.525,1.77,.05);
  for(let i=0;i<10;i++)box(ink,-1.791,1.03+.049*i,-.252,.012,.021,.711,0);
  workZone(m,-.9,.776,1.338,.185);
  box(scarlet,-1.345,1.87,.886,.89,.51,.073,.018);
  badge(m,-1.34,1.89,.929);
  box(dark,-1.346,1.075,.896,.714,.009,.012,0);
  for(const side of [-1,1])box(ink,-1.341+side*.375,1.126,.891,.012,.739,.013,0);
  box(graphite,-1.35,1.36,.893,.571,.415,.032,.035);
  vents(-1.35,1.217,.911,.451,8);
  box(scarlet,0,.675,.89,3.529,.072,.069,.01);
  box(ink,-.062,.966,.838,1.662,.45,.108);
  box(scarlet,-.062,.916,.901,1.662,.33,.068);
  const tilt=-.356;
  function slope(color,x,v,d,w,h,depth,r){
    const y=1.589+v*Math.cos(tilt)-d*Math.sin(tilt);
    const z=.707+v*Math.sin(tilt)+d*Math.cos(tilt);
    const mesh=box(color,x,y,z,w,h,depth,r);
    mesh.rotation.x=tilt;
  }
  slope('window',-.062,0,-.025,1.423,.821,.02);
  for(const sign of [-1,1]){
    slope(scarlet,-.062+sign*.766,0,0,.144,1.193,.127);
    slope(scarlet,-.062,sign*.507,0,1.46,.204,.125);
    slope(ink,-.062+sign*.681,0,.022,.054,.824,.097);
    slope(ink,-.062,sign*.402,.022,1.367,.054,.097);
    slope(graphite,.676,sign*.283,.114,.073,.057,.204);
  }
  slope(graphite,.676,0,.192,.056,.635,.052);
  slope(silver,.676,0,.218,.034,.519,.017);
  box(scarlet,-.062,2.12,.458,1.679,.114,.18);
  for(const k of [-1,1])box(ink,-.062+k*.813,2.173,-.185,.019,.012,1.195,0);
  // Full-height recessed control console and service access.
  box(graphite,1.257,1.423,.895,.756,1.39,.124,.042);
  panel(1.257,1.536,1.015);
  vents(1.256,.816,.968,.45,3);
  for(let i=0;i<3;i++){
    const x=-1.516+i*.186;
    cyl(dark,x,.888,.894,.058,.023,'z');
    cyl(silver,x,.888,.911,.042,.015,'z');
    box(ink,x,.888,.922,.015,.062,.016,0).rotation.z=i*.67;
  }
  roof(m,-1.18,2.184,-.24,.921);
  beacon(1.425,2.18,.48);
}

function wide(m){
  const {box,cyl,panel,beacon,foot,vents,ink,dark,silver}=m;
  foot(4.03,1.8);
  box(marine,0,.656,0,4.05,.359,1.841,.052);
  box(graphite,0,.85,0,4.023,.127,1.82);
  box(porcelain,0,1.46,-.742,4.03,1.471,.339);
  box(porcelain,0,2.124,-.014,4.025,.244,1.829,.054);
  box(marine,-1.619,1.451,0,.789,1.474,1.84,.071);
  box(marine,1.515,1.451,0,.995,1.474,1.832,.071);
  box(graphite,0,2.04,.87,4.02,.239,.179,.036);
  badge(m,-1.609,2.056,.965);
  box(0x64c8d7,-.019,1.952,.963,3.894,.017,.022,0);
  workZone(m,-1.225,1.017,1.375,.356);
  // Full-height twin doors with individual seals, rails and grab handles.
  for(const dir of [-1,1]){
    const x=-.103+dir*.564;
    for(const side of [-1,1]){
      box(porcelain,x+side*.493,1.346,.931,.13,1.192,.154);
      box(ink,x+side*.42,1.413,.93,.047,.79,.099);
      box(ink,x,1.413+side*.382,.93,.83,.057,.098);
    }
    box(porcelain,x,1.877,.931,.887,.131,.15);
    box(porcelain,x,.875,.931,.889,.288,.151);
    box('window',x,1.411,.89,.789,.717,.021);
    const handle=-.103+dir*.096;
    for(const y of [1.156,1.642])box(dark,handle,y,1.047,.074,.063,.118);
    cyl(silver,handle,1.4,1.109,.026,.541);
  }
  box(graphite,-1.618,1.491,.92,.432,.611,.068,.027);
  box(silver,-1.618,1.086,.932,.25,.046,.038);
  box(ink,-1.267,1.353,.931,.015,1.097,.017,0);
  for(let i=0;i<7;i++)box(ink,.142,.576+i*.025,.926,1.464,.012,.013,0);
  for(let k=0;k<3;k++)box(marine,-1.724+k*.096,1.504,.958,.044,.279,.012,0).rotation.z=-.38;
  vents(-1.618,.822,.925,.483,5);
  vents(1.473,.622,.924,.514,4);
  for(const side of [-1,1]){
    box(porcelain,side*2.012,1.429,-.21,.042,1.2,1.184);
    for(let i=0;i<9;i++)box(dark,side*2.036,1.304+i*.044,-.207,.011,.018,.727,0);
  }
  // Independent swing arm with a forward-mounted pendant.
  box(graphite,1.476,1.401,.917,.537,.796,.08,.04);
  box(ink,1.082,1.326,.929,.012,1.156,.023,0);
  cyl(silver,1.62,2.38,.238,.063,.365);
  box(graphite,1.62,2.537,.676,.127,.118,1.031,.042);
  cyl(dark,1.62,2.316,1.133,.053,.481);
  box(marine,1.62,1.649,1.137,.605,1.045,.121,.047);
  panel(1.62,1.654,1.252);
  roof(m,-.482,2.246,-.249,1.498);
  beacon(-1.625,2.247,.46);
}

for(const [name,build,width,depth] of [
  ['cnc-slant',slant,3.60,2.10],['cnc-wide',wide,4.12,2.36]
]){
  const source=machineParts('');
  build(source);
  const root=assembleMachine(source.group,width,depth,true);
  assert.deepEqual(indexInspectionParts(root).ids,['spindle','table','tool','panel']);
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.geometry.deleteAttribute('uv');
    mesh.geometry=mergeVertices(mesh.geometry);
  });
  const size=new Box3().setFromObject(root).getSize(new Vector3());
  assert.ok(size.x<=width+.001&&size.z<=depth+.001);
  const binary=await new GLTFExporter().parseAsync(root,{binary:true});
  assert.ok(binary.byteLength<1024*1024);
  await writeFile(new URL('../backend/examples/experience/'+name+'.glb',import.meta.url),new Uint8Array(binary));
  console.log(name,binary.byteLength,'bytes',size.toArray().map(v=>v.toFixed(2)));
}
