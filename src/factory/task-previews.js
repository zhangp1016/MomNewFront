import {request,sitePath} from './api.js';

// Only the mounted account and workspace revision own these reduced images.
// A filter, page turn or view change never needs to load full order details.
export function taskPreviews(){
  const cache=new Map();
  let workspace,controller,timer;
  function paint(art,entry){
    if(!entry)return;
    if(entry.code)art.parentNode.querySelector('[data-task-code]').textContent=' · '+entry.code;
    if(!entry.jpeg)return;
    const image=document.createElement('img');
    image.alt='';
    image.src='data:image/jpeg;base64,'+entry.jpeg;
    art.replaceChildren(image);
    art.title='本批次随工图片';
  }
  return (main,ctx,handle)=>{
    clearTimeout(timer);
    controller?.abort();
    if(workspace!==ctx?.d){
      cache.clear();
      workspace=ctx?.d;
    }
    if(!main||(!ctx.can('products.read')&&!ctx.can('documents.read')))return;
    const {p,d}=ctx;
    const missing=[];
    for(const art of main.querySelectorAll('[data-task-art]')){
      const id=art.dataset.taskArt;
      if(cache.has(id))paint(art,cache.get(id));
      else missing.push(art);
    }
    if(!missing.length)return;
    // Let the automatic page measurement settle before issuing a single batch request.
    const {signal}=controller=new AbortController();
    timer=setTimeout(async()=>{
      const body={revision:d.revision,taskIds:missing.map(el=>el.dataset.taskArt)};
      try{
        const page=await request(sitePath(p)+'/operations/task-previews',{method:'POST',person:p,body,signal});
        if(signal.aborted||page.revision!==d.revision)return;
        for(const art of missing){
          const id=art.dataset.taskArt,item=page.tasks[id];
          const entry={code:item?.code,jpeg:page.images[item?.image]};
          if(cache.size>=200)cache.delete(cache.keys().next().value);
          cache.set(id,entry);
          paint(art,entry);
        }
      }catch(error){
        // A missing image must not block reporting. Session changes still invalidate the view.
        if(!signal.aborted&&(error.status===401||error.code==='scope_changed'))handle(error);
      }
    },70);
  };
}
