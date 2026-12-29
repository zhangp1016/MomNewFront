import * as T from 'three';
import {parts,paintedTexture,decal} from './workshop-graphics.js';

const mat=(color,metalness=.27,roughness=.45)=>new T.MeshStandardMaterial({color,metalness,roughness});
const paint=color=>new T.MeshBasicMaterial({color,toneMapped:false});

const footprints={
  qc:[3,1.4],manual:[2,1.5],mill:[3.55,2.34],lathe:[4.07,2.08],drill:[.9,1.4],
  rack:[1.85,.9],bench:[1.55,.85],cart:[.92,1.1],facility:[1,1]
};

// A resized copy must have the same proportions here and in the workshop.
export function equipmentFrame(type,width,depth){
  const [baseWidth,baseDepth]=footprints[type];
  const w=width||baseWidth,d=depth||baseDepth;
  const appearance=new T.Group();
  appearance.scale.set(w/baseWidth,Math.min(1.5,Math.sqrt(w*d/baseWidth/baseDepth)),d/baseDepth);
  return {appearance,width:w,depth:d};
}

export function facilityAppearance(model){
  if(!['rack','cart','bench'].includes(model.type))return null;
  const {appearance}=equipmentFrame(model.type,model.width,model.depth);
  fitEquipment(appearance,model);
  return appearance;
}

function nameplate(parent,id,x,y,z,w){
  const texture=paintedTexture(384,96,ctx=>{
    ctx.fillStyle='#203349';ctx.fillRect(0,0,384,96);
    ctx.fillStyle='#42bed4';ctx.fillRect(0,0,12,96);
    ctx.font='bold 62px Arial, sans-serif';ctx.fillStyle='#f1f6fc';
    ctx.fillText(id,31,70,335);
  });
  const sign=decal(parent,texture,x,y,z,w,w/4);
  sign.material.userData.ownMap=true;
}

function display(parent,x,y,z,w){
  const map=paintedTexture(288,192,ctx=>{
    ctx.fillStyle='#0b2034';ctx.fillRect(0,0,288,192);
    ctx.strokeStyle='#26507b';ctx.lineWidth=1;
    ctx.beginPath();
    for(let x=2;x<288;x+=18){ctx.moveTo(x,0);ctx.lineTo(x,192);}
    for(let y=0;y<192;y+=16){ctx.moveTo(0,y);ctx.lineTo(288,y);}
    ctx.stroke();
    ctx.strokeStyle='#a1ecff';ctx.lineWidth=4;
    ctx.strokeRect(62,64,80,68);ctx.strokeRect(142,80,54,36);
    for(const x of [47,62,196]){
      ctx.beginPath();ctx.ellipse(x,98,13,x===196?18:34,0,0,Math.PI*2);ctx.stroke();
    }
    ctx.fillStyle='#65afd8';ctx.fillRect(9,11,113,7);
    for(let i=0;i<5;i++)ctx.fillRect(222,34+12*i,28+i*5,5);
    for(let i=0;i<8;i++)ctx.fillRect(9+35*i,170,25,10);
  });
  const screen=decal(parent,map,x,y,z,w,w*2/3);
  screen.material.userData.ownMap=true;
}

// Secondary structures are batched per movable object so the layout editor keeps one pivot.
export function fitEquipment(parent,item){
  const {box,drum,finish}=parts(parent);
  const black=mat('#151f2a'),steel=mat('#94a6b5',.72,.24),white=mat('#d6dede'),dark=mat('#344559');
  const blue=mat('#19669e'),silver=mat('#c8d0d6',.75,.29),brass=mat('#d0a25b',.67,.28);
  const yellow=paint('#e7ae46');
  const billet=(x,y,z,r=.105,h=.16)=>{
    drum(silver,x,y+h/2,z,r,h);
    drum(steel,x,y+h+.016,z,r*.78,.035);
    drum(black,x,y+h+.035,z,r*.5,.007);
  };
  switch(item.type){
    case 'rack':
      for(const x of [-.81,.81])for(const z of [-.39,.39]){
        box(blue,x,1.2,z,.066,2.4,.066);box(black,x,.045,z,.13,.09,.15);
      }
      for(const [i,y] of [.18,.73,1.28,1.83,2.37].entries()){
        box(dark,0,y,0,1.7,.058,.84);
        box(blue,0,y,.408,1.72,.09,.04);
        if(i===4)continue;
        for(let col=-1;col<=1;col++){
          const x=col*.52;
          if(i===3||i===2&&col===0){
            for(const dx of [-.11,.11])billet(x+dx,y+.03,.18,.095,.21+col*.032);
          }else{
            box(blue,x,y+.166,.015,.47,.27,.68);
            box(black,x,y+.306,.01,.41,.018,.61);
            box(blue,x,y+.295,.368,.49,.05,.04);
            box(white,x,y+.19,.36,.19,.081,.019);
            box(dark,x,y+.19,.372,.13,.027,.012);
          }
        }
      }
      for(const sign of [-1,1])box(steel,0,1.24,-.399,.047,2.79,.04,sign*.62);
      break;
    case 'cart':
    case 'bench': {
      const cart=item.type==='cart',w=cart?1.04:1.62,y=cart?.78:.94;
      for(const x of [-w/2+.076,w/2-.076])for(const z of [-.33,.33]){
        box(dark,x,y/2+.05,z,.075,y-.075,.075);
        if(cart){
          drum(black,x,.1,z,.103,.081,Math.PI/2);
          drum(steel,x,.1,z,.045,.09,Math.PI/2);
        }else box(black,x,.045,z,.1,.09,.1);
      }
      box(steel,0,y,0,w+.035,.082,.84);
      box(dark,0,y-.085,.36,w-.1,.11,.09);
      if(cart){
        box(steel,0,.255,0,w,.05,.81);
        for(const x of [-.223,.223]){
          box(blue,x,.398,0,.407,.23,.65);box(black,x,.52,0,.36,.02,.58);
          box(white,x,.417,.329,.18,.069,.012);
        }
        for(const z of [-.393,.393])box(silver,0,.844,z,w,.061,.046);
        for(const z of [-.34,.34])drum(steel,-.47,.82,z,.025,.52);
        drum(steel,-.47,1.07,0,.025,.73,0,Math.PI/2);
        for(let i=-1;i<=1;i++)for(const z of [-.17,.17])billet(i*.293,y+.042,z,.12,.176+.038*i);
      }else{
        // Drawer chests, a shadow board for hand tools, and a separate row of holders.
        box(dark,0,.48,0,w,.83,.79);
        for(const x of [-.394,.394])for(let i=0;i<5;i++){
          box(blue,x,.186+.151*i,.407,.739,.134,.043);
          box(steel,x,.224+.151*i,.438,.596,.024,.039);
        }
        box(dark,0,1.427,-.351,w,.885,.083);
        box(blue,0,1.867,-.33,w,.06,.14);
        for(let i=0;i<8;i++){
          const x=-.675+i*.192;
          box(steel,x,1.687,-.274,.023,.125,.024);
          drum(i%3===0?yellow:black,x,1.501,-.272,.038,.242+(i%3)*.064);
          drum(steel,x,1.32,-.272,.013,.196);
          drum(dark,x,1.024,.098,.066,.082);
          drum(silver,x,1.124,.098,.042,.125);
          drum(brass,x,1.216,.098,.018,.098);
        }
        box(steel,0,1.012,.098,1.534,.047,.252);
      }
      break;
    }
    case 'qc':
      // Recess the plinth and the drawer boxes. Coincident faces shimmer when
      // the camera moves in close to the inspection station.
      box(black,0,.113,0,2.88,.114,1.14);
      for(const x of [-1.31,1.31])for(const z of [-.473,.473]){
        drum(black,x,.023,z,.087,.044);
        drum(steel,x,.055,z,.055,.038);
      }
      for(const x of [-1.04,1.04]){
        box(white,x,.531,0,.89,.75,1.22);
        for(let j=0;j<4;j++){
          box(dark,x,.255+j*.184,.618,.82,.17,.045);
          box(black,x,.273+j*.184,.643,.598,.046,.012);
          box(steel,x,.288+j*.184,.654,.58,.024,.052);
          box(white,x-.287,.217+j*.184,.642,.114,.028,.008);
        }
      }
      box(dark,0,.98,0,3.26,.15,1.41);
      box(black,0,.904,0,3.19,.034,1.36);
      box(steel,0,1.04,.706,3.24,.01,.007);
      box(steel,-.48,1.113,0,1.68,.113,1.04);
      for(const x of [-1.16,.2]){
        box(black,x,1.182,0,.205,.031,1.007);
        box(silver,x,1.195,0,.166,.022,1.008);
        box(white,x,1.73,-.04,.17,1.1,.32);
        box(black,x,1.235,-.04,.23,.13,.48);
        box(steel,x,1.739,.125,.095,.83,.012);
        box(dark,x,1.74,.132,.012,.827,.005);
      }
      box(white,-.48,2.27,-.04,1.62,.23,.31);
      box(black,-.48,2.26,.12,1.59,.081,.018);
      box(silver,-.48,2.264,.135,1.58,.036,.019);
      box(blue,-.48,2.37,.122,1.594,.02,.014);
      box(dark,-.48,2.28,.17,.27,.4,.21);
      box(blue,-.48,2.28,.281,.205,.337,.016);
      box(white,-.48,2.375,.292,.147,.02,.012);
      drum(black,-.48,2.068,.16,.085,.051);
      drum(steel,-.48,1.856,.16,.049,.463);
      drum(black,-.48,1.612,.16,.067,.086);
      drum(silver,-.48,1.565,.16,.042,.048);
      drum(brass,-.48,1.489,.16,.012,.1);
      drum(paint('#d54a6b'),-.48,1.432,.16,.018,.024);
      billet(-.48,1.17,.16,.18,.2);
      for(const x of [-.83,-.68,-.28,-.13])for(const z of [-.282,-.117,.047,.211,.377])drum(dark,x,1.17,z,.014,.005);
      box(black,.98,1.077,-.25,.39,.04,.239);
      box(black,.98,1.46,-.25,.08,.8,.1);
      box(black,.98,1.8,-.2,.98,.68,.099);
      display(parent,.98,1.8,-.144,.89);
      box(black,.96,1.076,.35,.71,.041,.247);
      for(let j=0;j<4;j++)for(let i=0;i<13;i++)box(steel,.659+i*.05,1.099,.267+j*.049,.044,.01,.035);
      box(dark,1.443,1.076,.345,.092,.04,.145);
      box(black,1.443,1.1,.332,.008,.01,.071);
      nameplate(parent,item.id,-.48,.984,.71,.55);
      break;
  }
  finish();
}
