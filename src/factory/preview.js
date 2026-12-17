import {previewPage} from './api.js';
import {bar,btn,esc,hint,lookup} from './ui.js';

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
      if(result.image){
        const img=document.createElement('img');
        img.src='data:image/jpeg;base64,'+result.image;
        img.alt=file.name+' · 第 '+page+' 页';
        paper.replaceChildren(img);
      }else{
        const pre=document.createElement('pre');
        pre.textContent=result.text;
        paper.replaceChildren(pre);
      }
      paper.scrollTo(0,0);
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
