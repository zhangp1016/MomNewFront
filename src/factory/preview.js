import {previewPage} from './api.js';
import {bar,btn,esc,hint,lookup,previewable} from './ui.js';

export function canPreview({can},file){
  if(!can('documents.read')||!can('engineering.read'))return false;
  return previewable(file)||(file.kind==='program'&&can('documents.download')&&
    /\.(nc|cnc|mpf|spf|tap|gcode|txt)$/i.test(file.name));
}

function content(paper,result,alt){
  const node=document.createElement(result.image?'img':'pre');
  if(result.image){
    node.src='data:image/jpeg;base64,'+result.image;
    node.alt=alt;
  }else node.textContent=result.text;
  paper.replaceChildren(node);
  paper.scrollTo(0,0);
}

// The preview endpoint checks the original, scope and file hash for every page.
// Keep both sides of a comparison independent and stop work when leaving a record.
export function mountPreviews({d,p},root,handle){
  const scope=new AbortController();
  for(const panel of root.querySelectorAll('[data-arc-preview]')){
    const id=panel.dataset.arcPreview;
    const file=d.products?.flatMap(item=>item.files).find(f=>f.id===id);
    if(!file)continue;
    const holder=panel.closest('details');
    const load=()=>{
      if(holder&&!holder.open)return;
      holder?.removeEventListener('toggle',load);
      panel.innerHTML=`<div class="pa-content"></div><div class="pa-pager" hidden>
        <button type="button" class="ui-secondary">上一页</button><span></span><button type="button" class="ui-secondary">下一页</button></div>`;
      const [paper,pager]=panel.children;
      const [prev,label,next]=pager.children;
      let page=1,total=1;
      async function show(n){
        prev.disabled=next.disabled=true;
        paper.innerHTML=hint('正在读取原件…');
        try{
          const result=await previewPage(p,id,'',n,scope.signal);
          if(scope.signal.aborted||!panel.isConnected)return;
          page=n;
          total=result.pages;
          content(paper,result,file.name+' · 第 '+page+' 页');
          pager.hidden=total<2;
          label.textContent=page+' / '+total;
        }catch(error){
          if(scope.signal.aborted)return;
          if(error.status===401||error.code==='scope_changed')return handle(error);
          paper.innerHTML=hint(error.message);
        }finally{
          prev.disabled=page<=1;
          next.disabled=page>=total;
        }
      }
      prev.onclick=()=>show(page-1);
      next.onclick=()=>show(page+1);
      show(1);
    };
    if(holder)holder.addEventListener('toggle',load,{signal:scope.signal});
    load();
  }
  return ()=>scope.abort();
}

export function openDocument({d,p},id,taskId,handle){
  const task=lookup(d.tasks,taskId);
  const file=taskId?lookup(task?.files,id):d.products?.flatMap(product=>product.files).find(f=>f.id===id)||d.receipts?.find(r=>r.file.id===id)?.file;
  if(!file)throw Error('文件已变化，请刷新并核对授权。');
  const dialog=document.createElement('dialog');
  const control=(key,label,symbol)=>btn(key,label,'',symbol);
  dialog.setAttribute('aria-label','资料预览');
  dialog.className='fx-preview';
  dialog.innerHTML=`<header><div><b>${esc(file.name)}</b><small>受控预览 · ${esc(file.version)}${task?' · '+esc(task.batchNo)+' · '+esc(task.name):''}</small></div>
    ${control('end-preview','关闭','close')}</header>
    <div class="fx-paper" aria-live="polite"></div>
    <footer>${bar(control('prev','上一页','undo'),control('next','下一页','arrow'))}
    <span></span>${control('zoom','放大缩小','plus')}</footer>`;
  document.body.append(dialog);
  let page=1,pages=1,active;
  const paper=dialog.querySelector('.fx-paper');
  const button=name=>dialog.querySelector('[data-do='+name+']');
  function display(current,total,loading){
    button('prev').disabled=loading||current<=1;
    button('next').disabled=loading||current>=total;
    dialog.querySelector('footer>span').textContent=current+' / '+total;
  }
  async function show(n){
    active?.abort();
    const controller=active=new AbortController();
    display(page,pages,true);
    paper.innerHTML=hint('正在生成预览…');
    try{
      const result=await previewPage(p,id,taskId,n,controller.signal);
      if(controller.signal.aborted||!dialog.open)return;
      page=n;pages=result.pages;
      content(paper,result,file.name+' · 第 '+page+' 页');
    }catch(e){
      if(controller.signal.aborted)return;
      if(e.status===401||e.code==='scope_changed'){dialog.close();handle(e);return;}
      paper.innerHTML=hint(e.message);
    }finally{if(!controller.signal.aborted)display(page,pages,false);}
  }
  button('prev').onclick=()=>show(page-1);
  button('next').onclick=()=>show(page+1);
  button('zoom').onclick=()=>paper.classList.toggle('is-zoomed');
  button('end-preview').onclick=()=>dialog.close();
  dialog.onclose=()=>{active?.abort();dialog.remove();};
  dialog.showModal();show(1);
}
