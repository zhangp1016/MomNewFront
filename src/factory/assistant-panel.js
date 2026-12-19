import {icon,esc} from './ui.js';
import {queryPlan} from './decision-plan.js';
import {decisionControls} from './decision-controls.js';
import {queryReport} from './decision-reports.js';
import {request,revision} from './api.js';
import {training} from '../services/site.js';
import {assistantCall,invalidSession} from './assistant-client.js';
import {frame,conversation,historyFrame,historyList,intro,follow,draftFields} from './assistant-views.js';
import {explicitTarget,sameObject,sensitive,snapshot,threadTitle} from './assistant-actions.js';

const temporaryPreferences={temporary:true,pins:[],maxTurns:50};
export function mountAssistant({context,resetSession,answer,act,capabilities}){
  const panel=document.createElement('dialog');
  panel.id='mom-assistant';
  panel.className='ask-panel ai-panel';
  panel.setAttribute('aria-labelledby','ask-name');
  panel.innerHTML=frame;
  document.body.append(panel);
  const el=selector=>panel.querySelector(selector);
  const content=el('.ask-content'),scroll=el('.ask-scroll'),input=el('textarea'),opt=el('.ask-model input'),notice=el('.ask-live');
  const confirmBox=el('.ai-confirm');
  const desktop=matchMedia('(min-width:1150px)');
  const docked=()=>panel.open&&panel.classList.contains('ai-docked');
  function setWide(wide){
    panel.classList.toggle('ai-wide',wide);
    const button=el('[data-expand]');
    button.innerHTML=icon(wide?'collapse':'expand');
    button.title=wide?'收起助手':'展开助手';
    button.setAttribute('aria-label',button.title);
  }
  function restoreModal(){
    if(!docked())return;
    panel.close();panel.classList.remove('ai-docked');panel.showModal();
    el('[data-close]').focus();
  }
  // Keep the task drawer actionable. Its own review form remains a modal dialog.
  function showBesideTask(){
    setWide(false);
    if(!panel.open||docked()||!desktop.matches)return;
    panel.close();panel.classList.add('ai-docked');panel.show();
    el('[data-close]').focus({preventScroll:true});
  }
  desktop.addEventListener('change',()=>{
    if(!desktop.matches&&!document.querySelector('dialog:modal'))restoreModal();
  });
  document.addEventListener('close',()=>{
    if(!desktop.matches&&!document.querySelector('dialog:modal'))restoreModal();
  },true);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&docked()&&!document.querySelector('dialog:modal')){
      event.preventDefault();event.stopPropagation();close();
    }
  },true);
  let session,live,liveRevision,key='',prefs=temporaryPreferences,temporary=false,anchor={},turns=[];
  let pending='',job,opening,all=false,history,searchTimer,searchJob,confirmation,guarded=false,unsaved='';
  const scope=()=>context().person;
  const zone=()=>scope().workshop.timeZone;
  function message(value=''){
    notice.textContent=value;
    notice.classList.toggle('show-feedback',!!value);
  }
  function compose(){
    const button=el('.ask-compose button'),busy=!!pending;
    button.disabled=!busy&&(!input.value.trim()||!!job);
    button.title=busy?'取消查询':'发送问题';
    button.setAttribute('aria-label',button.title);
    button.innerHTML=icon(busy?'stop':'send');
    input.readOnly=busy;
    opt.disabled=busy;
    content.setAttribute('aria-busy',String(busy));
  }
  function cancel(){
    job?.abort();job=null;pending='';
    searchJob?.abort();searchJob=null;
    clearTimeout(searchTimer);
  }
  function dismiss(){
    confirmation=null;confirmBox.hidden=true;confirmBox.replaceChildren();
    content.inert=false;el('footer').inert=false;
  }
  function confirm(text,label,run,{rename,danger=false}={}){
    confirmation=run;
    confirmBox.innerHTML=`<div>${esc(text)}</div>
      ${rename?'<input data-name maxlength="96" aria-label="会话名称" value="'+esc(rename)+'">':''}
      <div class="ai-inline"><button type="button" data-cancel>取消</button>
      <button type="button" data-confirm class="${danger?'ai-danger':'ai-primary'}">${esc(label)}</button></div>`;
    confirmBox.hidden=false;
    content.inert=true;el('footer').inert=true;
    if(rename)el('[data-name]').select();else el('[data-cancel]').focus();
  }
  function fresh(){
    cancel();dismiss();
    const c=context();
    session=live=history=null;anchor=c.anchor;key=c.key;turns=[];
    opt.checked=false;input.value='';all=false;unsaved='';
    temporary=training||prefs.temporary;
    message();
  }
  function hide(){
    opening?.abort();opening=null;
    cancel();dismiss();
    history=null;opt.checked=false;
    panel.close();panel.classList.remove('ai-wide','ai-docked');
    content.replaceChildren();
    if(temporary)fresh();
  }
  function clear(){hide();fresh();}
  function abandon(run){
    if(live?.plan?.dirty&&!temporary)return confirm('放弃未应用的试算设置？','放弃修改',()=>{
      live.plan.dirty=false;live.plan.edit=null;run();
    },{danger:true});
    if(!temporary||(!turns.length&&!pending&&!input.value.trim()))return run();
    confirm('结束后将清除本次临时会话。','结束并清除',()=>{fresh();run();},{danger:true});
  }
  function sessionError(error){
    if(!invalidSession(error))return false;
    clear();resetSession();return true;
  }
  function render(){
    const c=context();
    if(opening&&!training){
      el('.ask-context').innerHTML=icon('locate')+'<b>正在核对账号与偏好…</b>';
      content.replaceChildren();el('.ai-hints').replaceChildren();
      el('footer').hidden=false;el('.ask-model').hidden=true;el('.ask-footnote').textContent='';
      compose();return;
    }
    const title=anchor.objectCode?[anchor.objectCode,anchor.drawing&&anchor.drawing+' 图'].filter(Boolean).join(' · '):c.person.workshop.name;
    el('.ask-context').innerHTML=icon(history?'history':'locate')+'<b>'+esc(history?'最近 '+prefs.days+' 天':title)+'</b><span>'+
      (history?'仅本人可见':temporary?'临时会话':'仅本人可见')+'</span>';
    el('[data-history]').hidden=training;
    el('[data-history]').setAttribute('aria-pressed',String(!!history));
    el('footer').hidden=!!history;
    el('.ask-model').hidden=!c.model||training;
    el('.ask-model span').textContent=c.model?'本轮使用'+(c.model==='deepseek'?' DeepSeek 公网':'内网模型')+'识别意图':'';
    el('.ask-footnote').textContent=c.model?'勾选仅发送意图词。内网摘要分析需另行确认。':'本地规则 · 无外发 · 业务变更需在原页面确认';
    if(history){
      content.innerHTML=historyFrame();
      el('[data-search]').value=history.term;el('[data-day]').value=history.day||'';
    }else{
      const draft=live?.links?.find(a=>a.kind==='prefill');
      const fields=draft&&!pending?draftFields(draft):'';
      const card=fields?{...live,rows:live.rows.filter(r=>!['数量','交期'].includes(r.label))}:live;
      content.innerHTML=turns.length||pending?conversation(turns,card,zone(),pending):intro(c,prefs,anchor,temporary,all,training);
      if(fields)el('.ask-links')?.insertAdjacentHTML('beforebegin',fields);
      el('.ai-hints').innerHTML=turns.length&&!pending?follow(c,prefs,anchor,live?.action,all):'';
      if(turns.length&&!live&&!pending)input.placeholder='沿用上方对象追问，将重新读取当前数据';
      else input.placeholder='输入问题，可带订单号或工位编号';
    }
    compose();scroll.scrollTop=0;
  }
  function showHistory(){
    if(training)return;
    if(history)return back();
    cancel();dismiss();message();opt.checked=false;
    history={term:'',items:[],more:false};
    render();el('[data-search]').focus();search();
  }
  function back(){
    cancel();dismiss();history=null;render();input.focus();
  }
  async function search(more=false){
    searchJob?.abort();
    const task=searchJob=new AbortController();
    const list=el('.ai-list');
    const term=history.term=el('[data-search]').value.trim();
    history.day=el('[data-day]').value||null;
    if(!more)list.textContent='正在查询…';
    try{
      const page=await assistantCall(scope(),'history/search',{term,day:history.day,offset:more?history.items.length:0},task.signal);
      if(task.signal.aborted)return;
      if(!more)history.items=[];
      history.items.push(...page.items);history.more=page.more;
      list.innerHTML=historyList(history,zone());
    }catch(error){
      if(!task.signal.aborted&&!sessionError(error))list.textContent=error.message;
    }
  }
  async function threadAction(button){
    const item=history.items.find(t=>t.id===button.closest('.ai-thread')?.dataset.id);
    if(!item)return;
    const path='history/'+encodeURIComponent(item.id);
    if(button.hasAttribute('data-thread')){
      const next=await loadThread(path);
      if(!next)return;
      fresh();restore(next);back();return;
    }
    const rename=button.hasAttribute('data-rename');
    const change=async title=>{
      const body={revision:item.revision,...(rename?{title}:{})};
      const task=searchJob=new AbortController();
      try{
        const updated=await assistantCall(scope(),path+(rename?'/rename':'/delete'),body,task.signal);
        if(task.signal.aborted||!history)return;
        if(session?.id===item.id){
          if(rename)session=updated;
          else{const list=history;fresh();history=list;}
        }
        render();await search();
      }catch(error){
        if(!task.signal.aborted&&!sessionError(error))el('.ai-list').textContent=error.message;
      }
    };
    confirm(rename?'重命名会话':'删除「'+item.title+'」及其中的所有消息？',rename?'保存':'删除会话',change,
      {rename:rename&&item.title,danger:!rename});
  }
  async function loadThread(path){
    searchJob?.abort();
    const task=searchJob=new AbortController();
    try{
      const next=await assistantCall(scope(),path,undefined,task.signal);
      return task.signal.aborted?null:next;
    }catch(error){
      if(!task.signal.aborted&&!sessionError(error)){
        if(history)el('.ai-list').textContent=error.message;
        else{fresh();render();message(error.message);}
      }
      return null;
    }
  }
  function restore(thread){
    const {turns:past,...meta}=thread;
    session=meta;turns=past;anchor=thread.anchor;temporary=false;live=null;unsaved='';
  }
  async function send(value,{local=false,target=anchor,confirmed=false,replay=false,intranet=false,proposed=null}={}){
    const q=value.trim().slice(0,360);
    if(!q||job||history||!panel.open)return;
    if(live?.plan?.dirty&&!proposed&&!confirmed)return confirm('继续提问将放弃未应用的试算设置。','放弃并继续',()=>{
      live.plan.dirty=false;live.plan.edit=null;send(q,{local,target,replay,intranet});
    },{danger:true});
    if(opening){
      const boot=opening;
      await boot.ready;
      if(boot.signal.aborted||opening||!panel.open||history||job)return;
    }
    const c=context();
    if(c.disabled)return message('当前工作区尚未更新，请先关闭助手并刷新数据。');
    if(sensitive(q))return message('请移除问题中的密钥、密码或令牌。密钥由管理员在设置中维护。');
    if(turns.length>=prefs.maxTurns)return message('本次会话已达 '+prefs.maxTurns+' 轮，请新建会话。');
    const named=explicitTarget(c.workspace,q);
    const fromSnapshot=replay||(!live&&turns.length>0&&!confirmed);
    if(named&&!sameObject(named,target)){
      if(replay&&target.objectCode)return message('原对象编号发生变化，请先在业务页核对。');
      if(target.objectCode&&!confirmed)return confirm('本轮查询对象从 '+target.objectCode+' 切换到 '+named.objectCode+'？','切换并查询',
        ()=>send(q,{local,target:named,confirmed:true}));
      target=named;
    }
    if(/当前车间|本车间|这个车间/.test(q))target={...target,areaId:target.areaId||c.areaId||undefined};
    const task=job=new AbortController();
    const consent=!local&&opt.checked?c.model:null;
    opt.checked=false;all=false;pending=q;input.value='';message();render();
    const timeout=setTimeout(()=>task.abort(),20000);
    try{
      const reply=await queryPlan(c,q,{target,signal:task.signal,proposed,intranet})||await queryReport(c,q,{target,signal:task.signal,live,intranet,replay:fromSnapshot})||await answer(q,{...target,fromSnapshot},task.signal,consent);
      if(task!==job)return;
      if(reply.reset){clear();resetSession();return;}
      if(task.signal.aborted)throw new Error();
      if(reply.anchor){
        const order=c.workspace.orders?.find(o=>o.id===reply.anchor);
        target={orderId:reply.anchor,objectCode:order?.orderNo||target.objectCode||'',
          drawing:reply.drawing??(target.orderId===reply.anchor?target.drawing:'')};
      }else if(reply.target)target=reply.target;
      else if(['orders','stations','models','transfers'].includes(reply.action))target=target.areaId?{areaId:target.areaId}:{};
      if(reply.report)target={...target,reportKind:reply.report.kind};
      else if(target.reportKind){target={...target};delete target.reportKind;}
      const turn={question:q,anchor:target,answer:snapshot(reply),recordedAt:Math.floor(Date.now()/1000)};
      if(!temporary){
        const body={title:session?.title||threadTitle(c.actions,reply,target),question:q,anchor:target,
          threadId:session?.id,revision:session?.revision,snapshot:turn.answer};
        try{
          const stored=await assistantCall(c.person,'history/turn',body,task.signal);
          if(task!==job)return;
          session=stored;turn.recordedAt=stored.recordedAt;
        }catch(error){
          if(task!==job||sessionError(error))return;
          if(['conversation_missing','conversation_changed'].includes(error.code)){
            fresh();render();message(error.message);return;
          }
          // A failed save must not silently extend a different or partially saved thread.
          temporary=true;session=null;
          unsaved='本轮未确认保存，已转为临时会话。'+error.message;
        }
      }
      if(reply.plan||reply.review){restoreModal();setWide(true);}
      anchor=target;live=reply;liveRevision=c.workspace.revision;
      turns.push(turn);message(unsaved);
    }catch(error){
      if(task!==job||sessionError(error))return;
      input.value=q;message(error.code?error.message:'无法核实本次结果，请检查连接或刷新工作区后重试。');
    }finally{
      clearTimeout(timeout);
      if(task===job){
        job=null;pending='';render();
        if(!notice.textContent)notice.textContent=live?.title||'';
      }
    }
  }
  async function navigate(index,confirmed=false){
    if(guarded||job||!live)return;
    const choice=live.links?.[index];
    if(!choice)return;
    let action=choice;
    if(choice.kind==='prefill'&&el('[data-qty]')){
      const qty=el('[data-qty]'),due=el('[data-due]');
      if(!qty.reportValidity()||!due.reportValidity())return;
      const values=choice.values;
      action={...choice,values:{...values,items:[{...values.items[0],quantity:qty.value?Number(qty.value):null}],due:due.value}};
    }
    const locate=action.kind==='task'&&live.action==='inspection'&&desktop.matches;
    if(temporary&&!locate&&!confirmed){
      return confirm('打开业务页面后，将清除本次临时会话。','继续打开',()=>navigate(index,true));
    }
    guarded=true;
    const current=live;
    try{
      const latest=await revision(scope());
      if(current!==live||!panel.open||pending||history)return;
      if(latest.revision!==liveRevision||context().disabled){
        live=null;render();message('记录已有变化。请先刷新工作区并重新查询。');return;
      }
      if(locate){
        await act(action);key=context().key;
        if(current===live&&panel.open)showBesideTask();
      }else{
        hide();await act(action);
        if(!temporary)key=context().key;
      }
    }catch(error){
      if(!sessionError(error))message('无法核对权限或业务版本，请刷新后重试。');
    }finally{guarded=false;}
  }
  async function init(boot,c,keep){
    const before=Object.keys(c.anchor).length;
    try{
      const [info,features]=training?[temporaryPreferences,null]:await Promise.all([
        assistantCall(c.person,'preferences',undefined,boot.signal),
        request('/capabilities',{person:c.person,signal:boot.signal})]);
      if(boot.signal.aborted)return;
      if(features)capabilities(features.assistant);
      prefs=info;
      if(!keep)temporary=training||prefs.temporary;
      if(keep&&session){
        const current=await loadThread('history/'+encodeURIComponent(session.id));
        if(boot.signal.aborted)return;
        if(!current){opening=null;render();return;}
        if(current.revision!==session.revision||current.turns.length!==turns.length||liveRevision!==context().workspace.revision)restore(current);
      }
      if(boot.signal.aborted)return;
      opening=null;
      if(!history&&!pending){
        render();
        if(keep&&before&&!sameObject(c.anchor,anchor)&&turns.length)
          message('仍在上次会话中。要从当前页面开始，请点“新会话”。');
      }
    }catch(error){
      if(boot.signal.aborted||sessionError(error))return;
      opening=null;fresh();prefs=temporaryPreferences;temporary=true;session=null;
      capabilities({mode:'client-rules',modelConnected:false});render();
      message('个人设置读取失败，本次仅使用临时会话和本地规则。');
    }finally{
      if(boot===opening)opening=null;
    }
  }
  function open(q=''){
    const c=context();
    if(docked())return restoreModal();
    if(c.disabled||panel.open)return;
    const keep=key===c.key&&!temporary&&!q&&!!session;
    if(!keep)fresh();
    else{dismiss();message();all=false;}
    const boot=opening=new AbortController();
    setWide(false);
    render();panel.showModal();
    boot.ready=init(boot,c,keep);
    if(q)send(q,{local:true});
    if(matchMedia('(min-width:701px)').matches)input.focus();else el('[data-close]').focus();
  }
  function close(){
    if(confirmation)return dismiss();
    if(history)return back();
    abandon(hide);
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-ask]');
    if(!button||button.disabled)return;
    e.preventDefault();open(button.dataset.ask);
  });
  panel.addEventListener('cancel',e=>{e.preventDefault();close();});
  panel.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key!=='Enter'||e.isComposing||e.shiftKey)return;
    if(e.target===input){e.preventDefault();send(input.value);}
    if(e.target.matches('[data-name]')){e.preventDefault();el('[data-confirm]').click();}
  });
  panel.addEventListener('input',e=>{
    if(e.target===input)compose();
    if(e.target.matches('[data-temp]')){temporary=e.target.checked;el('.ask-context span').textContent=temporary?'临时会话':'仅本人可见';}
    if(e.target.matches('[data-name]'))el('[data-confirm]').disabled=!e.target.value.trim()||sensitive(e.target.value);
    if(e.target.matches('[data-search],[data-day]')){
      searchJob?.abort();clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>search(),180);
    }
  });
  el('.ask-compose').addEventListener('submit',e=>{
    e.preventDefault();
    if(job){input.value=pending;cancel();message('已停止查询。');render();return;}
    send(input.value);
  });
  const planControl=decisionControls(panel,{active:()=>history||pending?null:live,send,context,confirm,message,render,sessionError});
  panel.addEventListener('click',async e=>{
    const button=e.target.closest('button');
    if(!button||button.type==='submit')return;
    const a=button.dataset;
    if('cancel'in a)return dismiss();
    if('confirm'in a){
      const run=confirmation,value=el('[data-name]')?.value.trim();
      dismiss();return run?.(value);
    }
    if('close'in a){if(confirmation)return dismiss();return abandon(hide);}
    if(confirmation)return;
    if('expand'in a){
      restoreModal();setWide(!panel.classList.contains('ai-wide'));return;
    }
    if(opening)await opening.ready;
    if(!panel.open)return;
    if('new'in a)return abandon(()=>{fresh();render();input.focus();});
    if('history'in a)return abandon(showHistory);
    if('back'in a)return back();
    if('more'in a)return search(true);
    if(history)return threadAction(button);
    if('all'in a){
      all=!all;
      if(turns.length)el('.ai-hints').innerHTML=follow(context(),prefs,anchor,live?.action,all);
      else render();
      return;
    }
    if('plan'in a)return planControl(button);
    if('intranet'in a&&live?.intranet&&!job){
      if(live.plan&&!live.plan.modified&&!live.plan.edit)return confirm(
        '本轮仅发送最多 18 项匿名试算摘要，包括方案类型、件数、相对时间差和交期判断。不会发送原问题、工时明细、订单号或客户信息。','本轮允许',
        ()=>send(turns.at(-1).question,{intranet:true,local:true,proposed:live.plan,confirmed:true}));
      if(!live.report)return;
      return confirm('本轮将向已配置的内网模型发送最多 18 项卡点的类别、数量、岗位、相对交期和匿名工位。不会发送原问题、编号或客户信息。','本轮允许',
        ()=>send(turns.at(-1).question,{intranet:true,local:true}));
    }
    if('prompt'in a){
      const q=a.kind==='draft'&&anchor.orderId?'按这单同款再开一单':a.prompt;
      return send(q,{local:true});
    }
    if('requery'in a){
      const t=turns[Number(a.requery)];
      if(t)return send(t.question,{target:t.anchor,local:true,replay:true});
    }
    if('link'in a)return navigate(Number(a.link));
  });
  return {open,clear};
}
