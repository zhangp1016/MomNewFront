import {decal,paintedTexture} from '../workshop-graphics.js';

function plate(parent,w,h,x,y,z,painter,resolution=512){
  if(typeof document==='undefined')return;
  const texture=paintedTexture(resolution,Math.round(resolution*h/w),painter);
  const label=decal(parent,texture,x,y,z,w,h);
  label.material.userData.ownMap=true;
  label.raycast=()=>{};
}

function glazing(ctx,w,h){
  const tint=ctx.createLinearGradient(0,0,w,.38*h);
  for(const [stop,color] of [[0,'#26374f3b'],[.19,'#acc9e721'],[.20,'#c5e8ff38'],[.38,'#c5e8ff13'],[.39,'#2e4a690a'],[1,'#07111e32']])tint.addColorStop(stop,color);
  ctx.fillStyle=tint;ctx.fillRect(0,0,w,h);
  const shade=ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,'#050a1b91');shade.addColorStop(.12,'#030b1e09');
  shade.addColorStop(.79,'#11162407');shade.addColorStop(1,'#040d2483');
  ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
}

function monitor(ctx,w,h){
  ctx.fillStyle='#14243a';ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#6486a8';ctx.fillRect(0,0,w,38);
  ctx.fillStyle='#e8f4ff';ctx.font='bold 20px monospace';ctx.fillText('POSITION',14,27);
  ctx.fillText('DEMO',432,27);
  ctx.fillStyle='#2e435b';ctx.fillRect(14,54,307,212);
  ctx.font='bold 34px monospace';
  for(const [i,line] of ['X   ---.---','Y   ---.---','Z   ---.---'].entries()){
    ctx.fillStyle='#c5e6ff';ctx.fillText(line,24,101+58*i);
  }
  ctx.fillStyle='#4b7292';
  for(let i=0;i<8;i++)ctx.fillRect(339+i*21,64,1,183);
  for(let i=0;i<10;i++)ctx.fillRect(339,64+i*20,148,1);
  ctx.strokeStyle='#93dcff';ctx.lineWidth=3;
  ctx.beginPath();ctx.arc(412,154,39,0,2*Math.PI);ctx.stroke();
  ctx.fillStyle='#9ce8ea';ctx.fillRect(411,91,2,129);ctx.fillRect(352,153,122,2);
  ctx.fillStyle='#4b7292';
  for(let i=0;i<7;i++)ctx.fillRect(7+72*i,h-33,66,26);
}

export function consoleAssembly(build,f,x,z,detail){
  const {box,drum,pipe,group}=build('panel');
  const y=1.63;
  group.position.set(x,y,z);
  box(f.casework,0,.03,-.13,.526,.93,.295,.04);
  box(f.black,0,0,0,.584,1.13,.143,.038);
  box(f.rubber,0,.313,.077,.528,.383,.026,.01);
  plate(group,.451,.29,0,.317,.095,monitor);
  box(f.raw,0,.084,.079,.51,.047,.024);
  box(f.casework,0,-.166,.077,.505,.398,.019);
  const rows=detail?7:5,cols=detail?11:8;
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const key=j===rows-1&&i>cols-4?f.blue:i<3?f.trim:f.ivory;
    box(key,-.224+.447*i/(cols-1),.01-.345*j/(rows-1),.094,.354/cols,.255/rows,.021);
  }
  if(detail){
    for(let i=0;i<8;i++)box(f.seal,-.211+i*.06,.087,.097,.047,.019,.012);
    for(const x of [-.245,.245])for(const y of [-.515,.509])drum(f.steel,x,y,.077,.011,.01,'z');
    plate(group,.49,.402,0,-.162,.106,(ctx,w,h)=>{
      const keys=['1 2 3 A B C D E F G H','4 5 6 I J K L M N O P','7 8 9 Q R S T U V W X','- 0 . Y Z + - / % [ ]'];
      ctx.font='bold 21px monospace';ctx.fillStyle='#182235';ctx.textAlign='center';
      keys.forEach((row,j)=>row.split(' ').forEach((key,i)=>ctx.fillText(key,w*(.5+(-.224+.447*i/10)/.49),h*(.5-(.172-.345*j/6)/.402)+7)));
    });
  }
  drum(f.amber,-.159,-.45,.094,.075,.032,'z');
  drum(f.red,-.159,-.45,.135,.048,.066,'z');
  drum(f.raw,.143,-.443,.094,.072,.042,'z');
  drum(f.seal,.143,-.443,.132,.056,.045,'z');
  for(let i=0;i<2;i++)drum(i?f.amber:f.green,-.029,-.412-i*.074,.095,.025,.031,'z');
  pipe(f.seal,[[-.14,-.51,-.032],[-.134,-.86,-.032],[-.085,-1.015,-.021],[.099,-1.05,-.02],[.191,-.9,-.045],[.19,-.52,-.045]],.021);
  for(const dx of [-.14,.19])drum(f.raw,dx,-.575,-.042,.035,.096);
  if(detail)for(let i=0;i<14;i++)drum(f.rubber,-.139,-.635-i*.014,-.032,.024,.009);
  return [x,y+.14,z+.1];
}

export function enclosure(build,f,{lathe,detail,id}){
  const w=lathe?4.07:3.55,half=w/2,h=lathe?2.38:2.83;
  const opening=lathe?1.315:1.037;
  const z=lathe?1.04:1.17;
  const base=build('base'),side=build('enclosure'),hood=build('hood');
  const {box,drum}=side;
  for(const x of [-half+.25,half-.25])for(const p of [-z+.23,z-.27]){
    base.drum(f.seal,x,.063,p,.138,.103);
    base.drum(f.raw,x,.143,p,.086,.071);
  }
  base.box(f.black,0,.206,0,w-.14,.181,z*2-.11,.031);
  base.box(f.casework,0,.457,0,w,.47,z*2,.045);
  base.box(f.seal,0,.683,0,w-.015,.039,z*2-.021);
  base.box(f.raw,0,.252,z+.008,w-.09,.027,.022);
  base.box(f.black,0,.568,z+.008,w-.072,.02,.017);
  base.box(f.raw,0,.673,z+.014,w-.055,.009,.024);
  for(const x of [-half+.19,half-.19]){
    base.box(f.black,x,.375,z+.011,.195,.062,.022);
    base.box(f.raw,x,.396,z+.031,.168,.012,.018);
  }
  // Independent side and back mouldings leave a deep, glazed machining chamber.
  box(f.ivory,0,(h+.61)/2,-z+.155,w,h-.66,.31,.052);
  box(f.lining,0,(h+.72)/2,-z+.33,w-.41,h-.81,.054);
  for(const sign of [-1,1]){
    const x=sign*(half-.143);
    box(f.ivory,x,(h+.634)/2,0,.286,h-.68,z*2-.032,.041);
    box(f.ivory,sign*(half+opening)/2,(h+.606)/2,z-.195,half-opening-.01,h-.714,.346,.029);
    box(f.trim,sign*(half-.26),h-.08,0,.48,.142,z*2-.042,.041);
    // Flush inspection hatch, dark gasket, side window and louvred cooler cover.
    box(f.rubber,sign*(half+.006),1.554,.26,.022,1.258,1.156);
    box(f.ivory,sign*(half+.021),1.554,.26,.013,1.225,1.12);
    box(f.black,sign*(half+.034),1.642,.288,.026,.789,.722,.012);
    box(f.pane,sign*(half+.063),1.646,.291,.016,.68,.622);
    box(f.casework,sign*(half+.05),1.646,.291,.011,.677,.621);
    for(let j=0;j<6;j++)box(f.casework,sign*(half+.007),1.162+j*.071,-.633,.042,.03,.409);
    if(detail){
      for(const dz of [-.21,.717])for(const y of [1.016,2.09])drum(f.raw,sign*(half+.032),y,dz,.014,.023,'x');
      box(f.trim,sign*(half+.031),1.795,-.64,.021,.273,.324);
      box(f.amber,sign*(half+.046),1.859,-.64,.016,.085,.26);
      for(let j=0;j<4;j++)box(f.black,sign*(half+.048),1.779-j*.026,-.64,.015,.012,.23);
    }
    box(f.lining,sign*(opening+.046),1.47,.124,.086,1.575,z*1.23);
    for(let i=0;i<4;i++){
      box(f.raw,sign*(opening-.012),1.58,-.496+i*.324,.022,1.36,.025);
      box(f.steel,sign*(opening-.026),1.58,-.49+i*.324,.013,1.36,.008);
    }
    box(f.steel,sign*(opening-.044),1.027,.136,.068,.034,z*1.28);
    box(f.raw,sign*(opening-.034),1.098,.134,.044,.062,z*1.28);
    box(f.lamp,sign*(opening-.023),h-.467,.483,.029,.044,.757);
    box(f.black,sign*(opening-.005),h-.408,.483,.061,.064,.811);
  }
  box(f.ivory,0,h-.121,0,w-.433,.238,z*2-.111,.056);
  box(f.casework,0,h-.192,z-.073,2*opening+.01,.348,.179,.028);
  box(f.black,0,h-.355,z-.042,2*opening-.039,.034,.086);
  box(f.raw,0,h-.089,z+.019,opening*1.94,.013,.02);
  box(f.raw,0,h-.306,z+.021,opening*1.92,.019,.022);
  box(f.black,0,h-.326,z+.023,opening*1.92,.014,.02);
  if(!lathe){
    // Raised Z-axis cover and left tool magazine distinguish the vertical machine
    // even in an overhead layout. Keep all projections inside its original footprint.
    const azure=[f.blue[0],'#17639a'];
    box(azure,0,h-.165,z+.022,2*opening,.169,.029);
    for(const sign of [-1,1]){
      box(azure,sign*(opening+.077),1.765,z-.006,.117,1.956,.053,.009);
      box(azure,sign*(half+.015),h-.238,0,.036,.116,z*2-.088);
    }
    box(azure,-(half+opening)/2,1.48,z+.024,.251,.562,.018);
    for(let i=0;i<3;i++)box(f.steel,-(half+opening)/2,1.319+.123*i,z+.039,.141,.034,.015);
    hood.drum(f.casework,-1.234,h+.106,.398,.43,.202);
    hood.drum(azure,-1.234,h+.216,.398,.393,.048);
    hood.drum(f.raw,-1.234,h+.251,.398,.145,.043);
    if(detail)for(let n=0;n<12;n++){
      const theta=n*Math.PI/6;
      hood.drum(f.black,-1.234+.289*Math.cos(theta),h+.243,.398+.289*Math.sin(theta),.031,.012);
    }
    hood.box(f.casework,-.25,h+.124,-.31,1.23,.325,1.14,.087);
    hood.box(f.rubber,-.25,h+.289,-.31,1,.02,.89);
    for(let n=0;n<11;n++)hood.box(f.raw,-.68+n*.086,h+.304,-.31,.032,.025,.8);
    hood.box(azure,.577,h+.086,-.516,.361,.208,.77,.03);
    hood.pipe(f.raw,[[-.82,h+.16,-.45],[-1.056,h+.16,-.449],[-1.232,h+.065,-.45],[-1.232,h-.101,-.45]],.068);
  }else{
    hood.box(f.trim,-1.526,h+.042,-.27,.684,.153,.95,.055);
    hood.box(f.casework,-1.524,h+.122,-.233,.558,.021,.652);
    for(let i=0;i<8;i++)hood.box(f.raw,-1.524,h+.142,-.51+i*.078,.5,.026,.02);
    base.box(f.black,-1.459,.448,z+.023,.94,.25,.024);
    for(let i=0;i<5;i++)base.box(f.raw,-1.459,.371+i*.041,z+.044,.85,.015,.02);
  }
  box(f.black,0,.776,z-.017,opening*2,.187,.164,.023);
  box(f.raw,0,.874,z+.024,opening*2,.022,.086);
  const plateX=-(half+opening)/2;
  plate(side.group,.512,.127,plateX,h-.34,z-.013,(ctx,width,height)=>{
    ctx.fillStyle='#27303a';ctx.fillRect(0,0,width,height);
    ctx.fillStyle='#ffffff';ctx.font='bold 81px Arial';ctx.textAlign='center';ctx.fillText(id,256,96,470);
  });
  box(f.black,plateX,1.481,z-.007,.41,.687,.039,.016);
  box(f.casework,plateX,1.48,z+.014,.34,.601,.014);
  box(f.raw,plateX-.118,1.476,z+.028,.025,.518,.013);
  for(const sign of [-1,1]){
    const door=build(sign===-1?'leftDoor':'rightDoor'),y0=.892,y1=h-.353;
    const top=y1-.14,bottom=lathe?1.011:1.074;
    const x=sign*opening/2;
    const frame=lathe?f.trim:f.casework;
    door.box(frame,x,(y1+top)/2,z+.037,opening-.006,y1-top,.102,.015);
    door.box(frame,x,(bottom+y0)/2,z+.037,opening-.006,bottom-y0,.102,.015);
    for(const edge of [-1,1]){
      door.box(frame,x+edge*(opening/2-.053),(bottom+top)/2,z+.037,.101,top-bottom+.003,.102,.014);
      door.box(f.seal,x+edge*(opening/2-.112),(bottom+top)/2,z+.018,.026,top-bottom,.048);
    }
    for(const y of [bottom,top])door.box(f.seal,x,y,z+.018,opening-.183,.045,.063);
    door.box(f.pane,x,(bottom+top)/2,z+.031,opening-.222,top-bottom-.026,.012);
    if(detail)plate(door.group,opening-.223,top-bottom-.026,x,(bottom+top)/2,z+.041,glazing,128);
    door.box(f.raw,x,bottom-.036,z+.09,opening-.04,.014,.01);
    door.box(f.raw,x,top+.03,z+.09,opening-.04,.012,.01);
    if(detail){
      for(const edge of [-1,1])for(const y of [bottom+.026,top-.026]){
        door.drum(f.steel,x+edge*(opening/2-.054),y,z+.092,.011,.01,'z');
      }
    }
    const handleX=sign*.077,cy=lathe?1.44:1.654;
    for(const dy of [-.277,.277])door.drum(f.raw,handleX,cy+dy,z+.149,.035,.153,'z');
    door.drum(f.chrome,handleX,cy,z+.229,.029,.595);
  }
  const panel=consoleAssembly(build,f,(half+opening)/2,z+.16,detail);
  return {panel,height:h,light:[half-.294,h,-.125],width:w,depth:z*2};
}
