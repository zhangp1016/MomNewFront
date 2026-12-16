import * as T from 'three';

// Retained if a machine asset cannot load. Signal lights and the equipment
// nameplate belong to the permanent housing, so the fallback has no second lamp.
const mat = (color, metalness=0, roughness=.55) => new T.MeshStandardMaterial({color,metalness,roughness});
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
export function fallbackMachine(p, lathe) {
  const white=mat('#dde4e8',.27), steel=mat('#8e9eaa',.75,.32), dark=mat('#29343f',.44),
    blue=mat('#17628e',.45), glass=mat('#354c62',.58,.18),
    display=new T.MeshStandardMaterial({color:'#4bc5ee',emissive:'#155d91',emissiveIntensity:1});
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
}
