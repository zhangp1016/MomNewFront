// Camera-space bounds let a perspective view fill the usable canvas even with a drawer open.
import {Vector3,MathUtils} from 'three';

function corners(x,z,rx,rz,h){
  const points=[];
  for(const dx of [-rx,rx])for(const dz of [-rz,rz])for(const y of [0,h]){
    points.push(new Vector3(x+dx,y,z+dz));
  }
  return points;
}

// A third row can hide the machine fronts behind it in the low oblique view.
// Count only stations in the same sightline, ignoring perimeter furniture.
function overviewElevation(layout){
  const stations=layout.filter(item=>item.device&&item.modelWidth>0&&item.modelDepth>0).map(item=>{
    const a=MathUtils.degToRad(item.angle||0);
    const halfWidth=(item.modelWidth*Math.abs(Math.cos(a))+item.modelDepth*Math.abs(Math.sin(a)))/2;
    return {x:item.x,z:item.z,halfWidth};
  });
  for(const center of stations){
    let front=false,back=false;
    for(const other of stations){
      if(Math.abs(center.x-other.x)>=center.halfWidth+other.halfWidth)continue;
      if(other.z>center.z)front=true;
      if(other.z<center.z)back=true;
      if(front&&back)return 40;
    }
  }
  return 28;
}

export function frameWorkshop({width,height,fov,mode,items=[],layout=[],editing=false,walls=true,regions={},room={width:24,depth:22}}){
  const top=mode==='top';
  const single=items.length===1&&!editing;
  const elevation=MathUtils.degToRad(top?89.97:single?23:width<600?54:items.length?44:editing?42:overviewElevation(layout));
  const azimuth=MathUtils.degToRad(top?0:single?items[0].angle+(items[0].angle<0?-9:9):width<760?3:items.length||editing?4:0);
  const normal=new Vector3(Math.sin(azimuth)*Math.cos(elevation),Math.sin(elevation),Math.cos(azimuth)*Math.cos(elevation));
  const right=new Vector3(Math.cos(azimuth),0,-Math.sin(azimuth));
  const up=new Vector3().crossVectors(normal,right);
  const target=new Vector3();
  const points=[];
  if(items.length){
    for(const {x,z} of items){
      target.add(new Vector3(x,1.4,z));
      points.push(...corners(x,z,2.3,2.1,3.25));
    }
    target.divideScalar(items.length);
  }else{
    points.push(...corners(0,0,room.width/2+.2,room.depth/2+.2,editing?2.8:.1));
    if(!top&&walls&&!editing){
      for(const x of [-room.width/2,room.width/2])for(const z of [-room.depth/2,room.depth/2])points.push(new Vector3(x,5.8,z));
    }
  }
  const gap=Math.max(9,Math.min(width,height)*.017);
  let left=gap, edge=width-gap;
  let y0=(regions.header?.bottom||0)+gap;
  let y1=(regions.footer?.top||height)-gap;
  if(regions.drawer?.left>300)edge=regions.drawer.left-gap;
  if(editing||regions.toolbar){
    if(regions.library)left=regions.library.right+gap;
    if(regions.editor)edge=regions.editor.left-gap;
    if(regions.toolbar)y0=Math.max(y0,regions.toolbar.bottom+gap);
  }else if(regions.overview){
    const overview=regions.overview;
    if(width<760)y0=Math.max(y0,Math.min(overview.bottom+gap,height*.3));
    else if(!items.length&&overview.width>240)left+=Math.min(overview.right*.26,width*.055);
  }
  if(edge-left<240){left=gap;edge=width-gap;}
  if(y1-y0<160){y0=gap;y1=height-gap;}
  // Leave a little more room over selected equipment for its anchor.
  if(items.length)y0+=Math.min(45,(y1-y0)*.08);
  const focal=height*.5/Math.tan(MathUtils.degToRad(fov*.5));
  const projected=points.map(point=>{
    point.sub(target);
    return {x:point.dot(right),y:-point.dot(up),z:point.dot(normal)};
  });
  function extents(distance){
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for(const {x,y,z} of projected){
      const k=focal/(distance-z);
      minX=Math.min(minX,x*k);maxX=Math.max(maxX,x*k);
      minY=Math.min(minY,y*k);maxY=Math.max(maxY,y*k);
    }
    return {minX,maxX,minY,maxY};
  }
  let lo=Math.max(single?9:7,...projected.map(p=>p.z+1)),hi=Math.max(180,room.width*6,room.depth*6);
  for(let n=0;n<18;n++){
    const d=(lo+hi)/2;
    const {minX,maxX,minY,maxY}=extents(d);
    if(maxX-minX>edge-left||maxY-minY>y1-y0)lo=d;
    else hi=d;
  }
  const {minX,maxX,minY,maxY}=extents(hi);
  return {
    target,position:target.clone().addScaledVector(normal,hi),
    offsetX:(width-left-edge+minX+maxX)/2,offsetY:(height-y0-y1+minY+maxY)/2
  };
}

// Cut away only nearer objects that cross the line of sight to the selected machine.
export function blocksFocus(eye,focus,item){
  const vx=eye.x-focus.x,vz=eye.z-focus.z;
  const d=Math.hypot(vx,vz);
  if(d<.01||item.id===focus.id)return false;
  const dx=item.x-focus.x,dz=item.z-focus.z;
  const along=(dx*vx+dz*vz)/d;
  const across=Math.abs(dx*vz-dz*vx)/d;
  const radius=item.device?2.1:item.type==='rack'?1:.8;
  const h=item.device?3.25:item.type==='rack'?2.4:item.type==='bench'?1.9:1.15;
  return along>.25&&along<d+radius&&across<radius+1.65*(1-along/d)&&
    (along-radius)*eye.y/d<h;
}

// A wall's inward normal points into the room. The front is intentionally open.
// Keep the two side walls for a frontal view and peel away the nearest bays first.
export function visibleWall({side,eye,target,start,end,wasVisible=true,enabled=true,editing=false,walking=false}){
  if(!enabled)return false;
  if(walking)return true;
  if(editing)return false;
  const dx=eye.x-target.x,dy=eye.y-target.y,dz=eye.z-target.z;
  const length=Math.hypot(dx,dz,dy)||1;
  if(dy/length>.97)return false;
  const rear=side==='back';
  const sign=side==='left'?-1:1;
  const outside=rear?-eye.z-10.96:eye.x*sign-11.96;
  const facing=(rear?-dz:dx*sign)/length;
  if(outside<0||facing<=0)return true;
  // Check the ray from the camera to the inspection point at table height.
  const t=outside/(facing*length);
  const crossing=rear?eye.x-dx*t:eye.z-dz*t;
  const height=eye.y+(Math.max(target.y,1.1)-eye.y)*t;
  if(height<5.75&&crossing>=start-.55&&crossing<=end+.55)return false;
  const near=rear?0:Math.sign(dz)*(start+end)/22;
  const limit=(rear?.08:.29-near*.19)+(wasVisible?.025:-.025);
  return facing<limit;
}
