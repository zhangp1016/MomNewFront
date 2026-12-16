import * as T from 'three';
import {disposeParts,paintedTexture} from './workshop-graphics.js';
import {routeSegments} from './workshop-route.js';

const colors={active:'#44e5ff',done:'#56dcad',next:'#bce4fc',alert:'#ff856f'};
function ribbon(points,tone){
  const curve=new T.CurvePath();
  const vertices=points.map(([x,z])=>new T.Vector3(x,.057,z));
  let start=vertices[0];
  for(let i=1;i<vertices.length-1;i++){
    const mid=vertices[i],end=vertices[i+1];
    const r=Math.min(.38,start.distanceTo(mid)*.38,end.distanceTo(mid)*.38);
    const a=mid.clone().lerp(start,r/mid.distanceTo(start));
    const b=mid.clone().lerp(end,r/mid.distanceTo(end));
    curve.add(new T.LineCurve3(start,a));curve.add(new T.QuadraticBezierCurve3(a,mid,b));start=b;
  }
  curve.add(new T.LineCurve3(start,vertices.at(-1)));
  const length=curve.getLength(),n=Math.max(8,Math.ceil(length*7));
  const positions=[],uv=[],indices=[];
  for(let i=0;i<=n;i++){
    const u=i/n,point=curve.getPoint(u),tangent=curve.getTangent(u);
    for(const side of [-.23,.23]){
      positions.push(point.x+side*tangent.z,point.y,point.z-side*tangent.x);
      uv.push(u,side>0?1:0);
    }
    const k=i*2;
    if(i)indices.push(k-2,k-1,k,k,k-1,k+1);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  const map=paintedTexture(256,64,ctx=>{
    ctx.strokeStyle=ctx.fillStyle=colors[tone];ctx.shadowColor=colors[tone];ctx.shadowBlur=9;
    ctx.lineWidth=10;
    if(tone==='done')ctx.fillRect(0,25,256,14);
    else {
      ctx.fillRect(7,25,54,14);ctx.fillRect(79,25,54,14);
      for(const x of [159,201]){
        ctx.beginPath();ctx.moveTo(x,9);ctx.lineTo(x+24,32);ctx.lineTo(x,55);ctx.stroke();
      }
    }
  });
  map.wrapS=T.RepeatWrapping;map.repeat.x=Math.max(1,Math.round(length/2.65));
  const material=new T.MeshBasicMaterial({map,side:T.DoubleSide,transparent:true,depthWrite:false,toneMapped:false});
  material.userData.ownMap=true;
  return new T.Mesh(geometry,material);
}

export function routeLayer(scene){
  let group,flow=[],key='';
  function set(route,items){
    const segments=routeSegments(route,items);
    const signature=JSON.stringify(segments);
    if(signature===key)return;
    key=signature;
    if(group)disposeParts(group);
    group=new T.Group();scene.add(group);flow=[];
    for(const segment of segments){
      const mesh=ribbon(segment.points,segment.tone);
      group.add(mesh);
      if(segment.tone==='active')flow.push(mesh.material.map);
    }
  }
  return {
    set,get animated(){return flow.length>0;},
    advance(seconds){for(const map of flow)map.offset.x=-(seconds*.46%1);}
  };
}
