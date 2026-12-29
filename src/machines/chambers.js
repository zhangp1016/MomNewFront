// All motion here illustrates the demo timeline. There is no machine calibration.
export function verticalMechanism(build,f,detail){
  const {box,drum,pipe}=build('column');
  box(f.casework,0,1.56,-.68,1.72,2.04,.3);
  for(const x of [-.49,.49]){
    box(f.raw,x,1.81,-.487,.16,1.9,.09);
    box(f.steel,x,1.81,-.431,.08,1.92,.027);
  }
  for(let i=0;i<16;i++)box(i%2?f.rubber:f.raw,0,.79+i*.084,-.45,.75,.081,.088);
  box(f.casework,0,.72,.03,2.22,.27,1.58,.04);
  for(const z of [-.43,.49])box(f.steel,0,.87,z,2.32,.068,.125);
  const saddle=build('table');
  saddle.box(f.raw,0,.93,.06,1.91,.108,1.15,.023);
  saddle.box(f.chrome,0,1.018,.06,1.92,.084,1.128,.017);
  for(let i=-3;i<=3;i++)saddle.box(f.seal,0,1.061,.06+i*.146,1.916,.009,.02);
  saddle.box(f.blue,0,1.105,.128,.998,.085,.59,.018);
  for(const x of [-.413,.413]){
    saddle.box(f.steel,x,1.214,.128,.14,.16,.568,.015);
    saddle.box(f.raw,x,1.306,.128,.14,.039,.568);
    if(detail)for(const z of [-.07,.31])saddle.drum(f.seal,x,1.329,z,.024,.008);
  }
  saddle.box(f.chrome,0,1.268,.128,.68,.233,.47,.015);
  for(const x of [-.219,0,.219]){
    saddle.drum(f.raw,x,1.267,.369,.048,.018,'z');
    saddle.drum(f.seal,x,1.267,.38,.035,.003,'z');
    saddle.drum(f.raw,x,1.386,.243,.041,.005);
  }
  const zHead=build('spindle');
  zHead.box(f.trim,0,2.324,-.098,.77,.626,.828,.052);
  zHead.box(f.ivory,0,2.32,.312,.76,.59,.156,.025);
  zHead.box(f.blue,0,2.249,.398,.677,.086,.024);
  for(let n=-2;n<=2;n++)zHead.box(f.raw,n*.089,2.373,.396,.043,.084,.018);
  zHead.box(f.black,0,2.16,.396,.75,.041,.018);
  zHead.drum(f.blue,0,1.99,.12,.325,.165);
  zHead.drum(f.steel,0,1.872,.12,.277,.098);
  zHead.drum(f.chrome,0,1.801,.12,.192,.06);
  zHead.drum(f.seal,0,1.753,.12,.176,.034);
  if(detail){
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      zHead.drum(f.seal,Math.sin(a)*.23,1.817,.12+.23*Math.cos(a),.015,.02);
    }
    for(const x of [-1,1]){
      pipe(f.blue,[[x*.51,2.15,.15],[x*.5,1.92,.28],[x*.394,1.78,.255],[x*.265,1.69,.22]],.029);
      drum(f.amber,x*.264,1.69,.22,.043,.064,'x');
    }
  }
  const rotor=build('rotor');
  rotor.drum(f.raw,0,1.676,0,.116,.128,'y',.085);
  rotor.drum(f.chrome,0,1.618,0,.088,.043);
  rotor.drum(f.brass,0,1.531,0,.037,.138);
  for(let i=0;i<3;i++){
    const angle=i*Math.PI*2/3;
    rotor.box(f.steel,Math.cos(angle)*.032,1.52,Math.sin(angle)*.032,.021,.124,.022,0,-angle,.088);
  }
  rotor.group.position.z=.12;
  zHead.group.add(rotor.group);
  return {
    pose([x,y,z],spin){
      saddle.group.position.set(x,0,y);
      zHead.group.position.y=z*.7;
      rotor.group.rotation.y=spin;
    },
    anchors:{
      work:[0,1.389,.128],spindle:[0,1.745,.12],table:[0,1.138,.128],tool:[0,1.54,.12]
    }
  };
}

export function turningMechanism(build,f,detail){
  const bed=build('bed');
  bed.box(f.casework,0,1,-.34,2.93,.28,1.33,0,.44);
  for(const [z,y] of [[-.78,1.39],[-.53,1.28],[-.28,1.17]]){
    bed.box(f.steel,0,y,z,2.92,.04,.104,0,.44);
  }
  bed.box(f.trim,-1.32,1.47,.01,.37,1.32,1.41,.054);
  bed.drum(f.black,-1.12,1.452,.29,.405,.173,'x');
  bed.drum(f.steel,-1.013,1.452,.29,.357,.075,'x');
  const chuck=build('chuck');
  chuck.group.position.set(-.91,1.452,.29);
  chuck.drum(f.raw,0,0,0,.317,.18,'x');
  chuck.drum(f.chrome,.107,0,0,.311,.041,'x');
  chuck.drum(f.steel,.137,0,0,.148,.072,'x');
  for(let j=0;j<3;j++){
    const a=j*Math.PI*2/3;
    const point=r=>[Math.cos(a)*r,Math.sin(a)*r];
    chuck.box(f.raw,.157,...point(.209),.093,.18,.104,a);
    chuck.box(f.chrome,.207,...point(.167),.091,.127,.085,a);
    chuck.drum(f.seal,.211,...point(.265),.022,.014,'x');
    if(detail)for(let k=0;k<4;k++)chuck.box(f.black,.256,...point(.124+.023*k),.006,.005,.081,a);
  }
  chuck.drum(f.chrome,.523,0,0,.114,.692,'x');
  chuck.drum(f.steel,.84,0,0,.091,.215,'x');
  chuck.drum(f.raw,.95,0,0,.049,.011,'x');
  const slide=build('table');
  slide.box(f.trim,1,1.36,-.235,.477,.727,1.074,.055);
  slide.drum(f.raw,.786,1.53,.201,.409,.292,'x');
  const turret=build('turret');
  turret.group.position.set(.634,1.53,.201);slide.group.add(turret.group);
  turret.drum(f.steel,0,0,0,.388,.159,'x');
  turret.drum(f.black,-.088,0,0,.226,.043,'x');
  turret.drum(f.chrome,-.127,0,0,.166,.056,'x');
  for(let j=0;j<12;j++){
    const a=j*Math.PI/6,y=.28*Math.cos(a),z=.28*Math.sin(a);
    turret.drum(f.seal,-.087,y,z,.044,.066,'x');
    if(detail)turret.drum(f.chrome,-.126,y,z,.023,.017,'x');
  }
  slide.box(f.blue,.389,1.57,.443,.429,.126,.115,.014);
  slide.box(f.brass,.165,1.558,.442,.105,.048,.075,0,0,.2);
  bed.box(f.raw,1.188,1.092,.596,.334,.482,.382,.045);
  bed.drum(f.steel,1.088,1.268,.571,.132,.31,'x');
  return {
    pose([x,,z],spin){
      chuck.group.rotation.x=spin;
      slide.group.position.set(x*.57,0,z*.62);
    },
    anchors:{work:[-.026,1.46,.303],spindle:[-.82,1.45,.29],table:[.584,1.47,.21],tool:[.212,1.565,.441]}
  };
}
