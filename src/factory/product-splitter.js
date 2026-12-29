// The preferred width belongs to this user and browser. The available width
// can be smaller while reading a product. Never save that temporary limit.
export function createProductSplitter(main,key,schedule){
  const prop='--pc-directory-width';
  let preferred;
  try{preferred=Number(localStorage.getItem(key));}catch{}
  if(Number.isInteger(preferred)&&preferred>0)main.style.setProperty(prop,preferred+'px');

  return function bind(){
    const grip=main.querySelector('.pc-divider');
    if(!grip)return;
    const pane=grip.previousElementSibling;
    let drag;
    function refresh(){
      if(!pane.offsetWidth)return;
      const style=getComputedStyle(pane);
      grip.ariaValueMin=String(Math.round(parseFloat(style.minWidth)));
      grip.ariaValueMax=String(Math.round(parseFloat(style.maxWidth)));
      grip.ariaValueNow=String(pane.offsetWidth);
      grip.ariaValueText=pane.offsetWidth+' 像素';
    }
    function commit(width){
      if(width)main.style.setProperty(prop,width+'px');
      else main.style.removeProperty(prop);
      try{
        if(width)localStorage.setItem(key,String(width));
        else localStorage.removeItem(key);
      }catch{}
      refresh();schedule();
    }
    grip.onpointerdown=e=>{
      if(drag||!e.isPrimary||e.button!==0)return;
      grip.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,width:pane.offsetWidth};
      grip.classList.add('dragging');
    };
    grip.onpointermove=e=>{
      if(drag?.id===e.pointerId)pane.style.setProperty(prop,Math.max(0,drag.width+e.clientX-drag.x)+'px');
    };
    grip.onlostpointercapture=e=>{
      if(drag?.id!==e.pointerId)return;
      const width=pane.offsetWidth,changed=width!==drag.width;
      drag=null;
      grip.classList.remove('dragging');
      pane.style.removeProperty(prop);
      if(changed)commit(width);
      else schedule();
    };
    grip.onpointercancel=()=>pane.style.removeProperty(prop);
    grip.ondblclick=()=>commit(null);
    grip.onkeydown=e=>{
      if(drag)return;
      if(e.key==='Enter')return commit(null);
      const step=e.shiftKey?32:8;
      const width=({ArrowLeft:pane.offsetWidth-step,ArrowRight:pane.offsetWidth+step,
        Home:Number(grip.ariaValueMin),End:Number(grip.ariaValueMax)})[e.key];
      if(typeof width!=='number')return;
      e.preventDefault();
      const clamped=Math.max(Number(grip.ariaValueMin),Math.min(Number(grip.ariaValueMax),width));
      if(clamped!==pane.offsetWidth)commit(clamped);
    };
    refresh();
    // Auto pagination can replace the whole catalog. Defer it until release.
    return {refresh,get dragging(){return !!drag;}};
  };
}
