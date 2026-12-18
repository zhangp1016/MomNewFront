import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../components/icons.js';

export function launcher(){
  return `<button type="button" class="ask-launch" data-ask aria-label="问助手" title="问助手" aria-haspopup="dialog">
    ${icon('spark')}<span>问助手</span></button>`;
}
export function shortcut(label,question){
  return `<button type="button" class="ask-shortcut" data-ask="${esc(question)}" aria-haspopup="dialog">
    ${icon('spark')}${esc(label)}</button>`;
}
const prompts=items=>items.map(q=>`<button type="button" data-prompt="${esc(q)}">${esc(q)}${icon('arrow')}</button>`).join('');
const heading=title=>`<div class="ask-section-title">${esc(title)}</div>`;
export function resultCard(result){
  const {subtitle,title,metrics=[],rows=[],sources=[],links=[],note,tone='normal'}=result;
  return `<article class="ask-card" data-tone="${esc(tone)}">
    ${subtitle?`<div class="ask-sub">${esc(subtitle)}</div>`:''}<h3>${esc(title)}</h3>
    ${metrics.length?`<div class="ask-metrics">${metrics.map(m=>`<div data-tone="${esc(m.tone)}">
        <small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`).join('')}</div>`:''}
    ${rows.length?`<dl>${rows.map(r=>`<div><dt>${esc(r.label)}</dt><dd>${esc(r.value)}
      ${r.caption?`<small>${esc(r.caption)}</small>`:''}</dd></div>`).join('')}</dl>`:''}
    ${note?`<div class="ask-note">${icon(tone==='notice'?'alert':'clipboard')}<span>${esc(note)}</span></div>`:''}
    ${sources.map(source=>`<div class="ask-source">${icon('clock')}${esc(source)}</div>`).join('')}
    ${links.length?`<div class="ask-links">${links.map((a,i)=>`<button type="button" data-link="${i}">${esc(a.label)}
      ${icon(a.kind==='copy'?'copy':'forward')}</button>`).join('')}</div>`:''}
  </article>`;
}

export function mountAssistant({context,answer,act,resetSession}){
  const panel=document.createElement('dialog');
  panel.id='mom-assistant';
  panel.className='ask-panel';
  panel.setAttribute('aria-labelledby','ask-name');
  panel.innerHTML=`<header class="ask-header">
    <i>${icon('spark')}</i><h2 id="ask-name">MiniMOM 助手</h2><span class="ask-source-mode"></span>
    <button type="button" data-new title="清空本次问答" aria-label="清空本次问答">${icon('reset')}</button>
    <button type="button" data-close aria-label="关闭助手">${icon('close')}</button>
  </header>
  <div class="ask-context"></div>
  <div class="ask-scroll" tabindex="0" aria-label="问答结果"><div class="ask-content"></div></div>
  <footer><label class="ask-model" hidden><input type="checkbox"><span></span></label><p class="ask-live" role="status"></p>
    <form class="ask-compose">
      <textarea rows="2" aria-label="向助手提问" placeholder="输入问题，可带订单号或工位编号" maxlength="360"></textarea>
      <button type="submit" aria-label="发送问题" title="发送问题">${icon('send')}</button>
    </form><small class="ask-footnote"></small>
  </footer>`;
  document.body.append(panel);
  const el=s=>panel.querySelector(s);
  const content=el('.ask-content'),scroll=el('.ask-scroll'),input=el('textarea'),live=el('.ask-live');
  let request=null,key='',anchor=null,result=null,question='',issue='';
  const sync=()=>{
    const busy=!!request;
    el('.ask-model input').disabled=busy;
    el('.ask-compose button').disabled=!input.value.trim()&&!busy;
    el('.ask-compose button').innerHTML=icon(busy?'stop':'send');
    el('.ask-compose button').setAttribute('aria-label',busy?'取消查询':'发送问题');
    el('.ask-compose button').title=busy?'取消查询':'发送问题';
    content.setAttribute('aria-busy',String(busy));
    live.classList.toggle('show-feedback',!!issue);
    live.textContent=issue;input.readOnly=busy;
  };
  function cancel(){
    request?.abort();
    request=null;
  }
  function wipe(){
    el('.ask-model input').checked=false;
    cancel();anchor=result=null;question=issue=input.value='';
    content.replaceChildren();key='';
    sync();
  }
  function render(){
    const c=context();
    if(key&&c.key!==key)wipe();
    key=c.key;
    el('.ask-context').innerHTML=icon('locate')+`<b>${esc(c.caption)}</b><span>${esc(c.scope)}</span>`;
    el('.ask-source-mode').textContent=c.source;
    el('.ask-model').hidden=!c.model;
    el('.ask-model span').textContent=c.model?'本轮使用'+(c.model==='deepseek'?' DeepSeek 公网':'内网模型')+'识别意图':'';

    el('.ask-footnote').textContent=c.hint;
    const follow=result?.follow?.length?result.follow:c.prompts;
    if(!question)content.innerHTML=`<div class="ask-start"><h3>想先核对什么？</h3>
      <p>结合当前页面查询，保留原来的工作进度。</p></div>
      ${heading('常用问题')}<div class="ask-questions">${prompts(c.prompts)}</div>`;
    else content.innerHTML=`<div class="ask-question">${esc(question)}</div>${request?
      `<div class="ask-loading">${icon('clock')}正在核对记录…</div>`:
      result?resultCard(result)+`<div class="ask-follow">${prompts(follow.slice(0,3))}</div>`:''}`;
    scroll.scrollTop=0;
    sync();
  }
  function clear(){wipe();if(panel.open)panel.close();}
  async function ask(value){
    const q=value.trim().slice(0,360);
    if(!q)return;
    const c=context();
    if(c.disabled||key!==c.key){clear();return;}
    cancel();
    const controller=new AbortController();
    request=controller;question=q;input.value='';issue='';result=null;
    const consent=el('.ask-model input').checked?c.model:null;
    el('.ask-model input').checked=false;
    render();live.textContent='正在核对记录';
    const timeout=setTimeout(()=>controller.abort(),10000);
    try{
      const next=await answer(q,anchor,controller.signal,consent);
      if(controller!==request)return;
      if(next.reset){clear();resetSession?.();return;}
      if(c.key!==context().key){clear();return;}
      if(controller.signal.aborted)throw new Error();
      result=next;anchor=next.anchor??null;
    }catch(error){
      if(controller!==request)return;
      if(['forbidden','session','scope_changed','session_required'].includes(error.code)){clear();resetSession?.();return;}
      result={title:'这次查询未完成',tone:'notice',note:'请稍后重试，或关闭助手使用原页面。没有修改业务记录。',follow:[q]};
    }finally{
      clearTimeout(timeout);
      if(controller===request){
        request=null;render();
        if(result)live.textContent=result.title;
      }
    }
  }
  function open(q=''){
    const c=context();
    if(c.disabled)return;
    wipe();render();
    if(!panel.open)panel.showModal();
    if(q)ask(q);
    if(matchMedia('(min-width:701px)').matches)input.focus();
    else el('[data-close]').focus();
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-ask]');
    if(!button||button.disabled)return;
    e.preventDefault();open(button.dataset.ask);
  });
  panel.addEventListener('cancel',e=>{e.preventDefault();clear();});
  panel.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.target===input&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();if(!request)ask(input.value);
    }
  });
  input.addEventListener('input',sync);
  el('form').addEventListener('submit',e=>{
    e.preventDefault();
    if(request){cancel();input.value=question;question='';issue='查询已取消。';render();return;}
    ask(input.value);
  });
  panel.addEventListener('click',async e=>{
    if(e.target===panel){
      const rect=panel.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientY<rect.top||e.clientX>rect.right||e.clientY>rect.bottom)clear();
      return;
    }
    const button=e.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-close'))return clear();
    if(button.hasAttribute('data-new')){wipe();render();input.focus();return;}
    if(button.dataset.prompt)return ask(button.dataset.prompt);
    if(!button.hasAttribute('data-link'))return;
    const action=result?.links?.[Number(button.dataset.link)];
    if(!action||key!==context().key||context().disabled){clear();return;}
    if(action.kind==='copy'){
      try{await navigator.clipboard.writeText(action.value);button.textContent='已复制';}
      catch{issue='无法使用剪贴板，可选中内容手动复制。';sync();}
      return;
    }
    clear();await act(action);
  });
  return {open,clear};
}
