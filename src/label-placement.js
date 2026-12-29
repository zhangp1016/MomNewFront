// Sizes are shared with the DOM, so orbiting the camera needs no layout reads.
const sizes={
  detailed:[170,105],standard:[158,84],compact:[133,36],pin:[91,32],editing:[83,28]
};
export function autoDensity(width,distance){
  return width<760||distance>48?'compact':width>=1440&&distance<43||distance<29?'detailed':'standard';
}
function intersects(rect,other,gap){
  return rect.left<other.right+gap&&rect.right+gap>other.left&&
    rect.top<other.bottom+gap&&rect.bottom+gap>other.top;
}

export function placeLabels(anchors,{width,height,obstacles=[],density='standard'}){
  const placed=new Map();
  const reserved=obstacles.slice();
  const margin=8;
  const sorted=anchors.filter(a=>a.x>=0&&a.x<=width&&a.y>=0&&a.y<=height)
    .sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
  for(const a of sorted){
    const desired=a.editing?'editing':density==='pin'&&a.priority===2&&width>=600?'compact':a.priority>=3&&density==='standard'&&width>=900?'detailed':density;
    const variants={detailed:['detailed','standard','compact','pin'],standard:['standard','compact','pin'],
      compact:['compact','pin'],pin:['pin'],editing:['editing']}[desired];
    const maxDrift=a.priority>=2?172:125;
    let result;
    for(const kind of variants){
      const [w,h]=kind==='editing'&&a.placement?[134,28]:kind==='compact'&&a.reason?[142,53]:kind==='pin'&&width<600?[77,27]:sizes[kind];
      if(w>width-margin*2||h>height-margin*2)continue;
      const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
      const side=a.side&&width>=760&&['pin','compact'].includes(kind)?a.side:0;
      const left=clamp(Math.round(a.x-w/2+side*(w/2+24)),margin,width-margin-w);
      const top=clamp(Math.round(a.y-h-(side?15:12)),margin,height-margin-h);
      const base={left,top,right:left+w,bottom:top+h};
      const options=[[left,top]];
      // Try the nearest free edge of the obstructing element, then a slot below the anchor.
      for(const r of reserved){
        if(!intersects(base,r,margin))continue;
        options.push([r.right+margin,top],[r.left-w-margin,top],[left,r.top-h-margin],[left,r.bottom+margin]);
      }
      options.push([left,a.y+12],[a.x+14,a.y-h/2],[a.x-w-14,a.y-h/2]);
      let best=Infinity;
      for(const [x,y] of options){
        const rect={left:x,top:y,right:x+w,bottom:y+h};
        if(x<margin||y<margin||rect.right>width-margin||rect.bottom>height-margin)continue;
        const score=Math.hypot(x-left,y-top);
        if(score>=best||score>maxDrift||reserved.some(other=>intersects(rect,other,6)))continue;
        const dx=a.x-clamp(a.x,x,x+w),dy=a.y-clamp(a.y,y,y+h);
        if(Math.hypot(dx,dy)>maxDrift)continue;
        best=score;
        result={...rect,kind,w,h,dx,dy,offsetX:a.x-x-dx,offsetY:a.y-y-dy};
        if(!score)break;
      }
      if(result)break;
    }
    if(result){
      placed.set(a.id,result);
      reserved.push(result);
    }
  }
  return placed;
}
