import './tokens.css';
import './style.css';
import './surfaces.css';
import './order-cockpit.css';
import './styles/controls.css';
import './styles/navigation.css';
import './styles/readonly.css';
import './assistant/surface.css';
import {mountAssistant} from './assistant/surface.js';
import {apiContext,askApi} from './assistant/readonly.js';
import {createReader,apiError,ApiError} from './services/http.js';
import {changeSession} from './services/session.js';
import {canRead,createApiRepository} from './services/api-repository.js';
import {updateSteps} from './components/controls.js';
import {recordTitles} from './pages/engineering-readonly.js';
import {modules,header,scopeBar,loading,sessionEntry,errorState,renderList,renderRecord} from './pages/readonly.js';

export function mountApi({source,locked}){
  const app=document.querySelector('#app');
  document.querySelector('#world')?.remove();
  document.title='MiniMOM · '+(source==='sample'?'只读接口样例':'只读接口预览');
  document.body.dataset.page='readonly';
  let sessionMode=null,authenticated=false,loginWarning='',changing=false;
  const displaySource=()=>sessionMode==='preview'?'preview':source;
  const api=createApiRepository(createReader({samples:source==='sample',onIdentity(mode,ok){
    sessionMode=mode;authenticated=!!mode&&ok;
  }}));
  const compact=matchMedia('(max-width:1030px)');
  const filters=()=>({filter:'全部',stageFilter:'all',metric:'all',customer:'',orderSort:'due'});
  let options={...filters(),offset:0,orderView:compact.matches?'table':'board',filtersOpen:false};
  let person=null,view='orders',page=null,stack=[],failed=null,retry=null,loadingText='';
  let stale=false,controller=null,light=matchMedia('(prefers-color-scheme:light)').matches,viewChosen=false;

  const body=()=>app.querySelector('.api-content');
  const board=()=>body()?.querySelector('.cockpit-scroll');
  const place=()=>({top:body()?.scrollTop??0,left:board()?.scrollLeft??0,focus:document.activeElement?.dataset.id});
  const steps=()=>{if(body())updateSteps(body(),board());};
  const active=()=>stack.at(-1);
  const assistantScope=()=>apiContext({person,view,active:active(),page,source:displaySource(),stale,busy:!!loadingText||!!failed});
  const assistant=mountAssistant({
    context:assistantScope,
    answer:(q,anchor,signal)=>askApi({person,api,view,options,orderId:assistantScope().orderId},q,anchor,signal),
    resetSession:start,
    act:({kind,id})=>{
      if(kind==='order'){if(active()?.kind!=='order'||active().item.id!==id)open('order',id);return;}
      if(!canRead(person,id))return;
      if(kind==='exceptions')Object.assign(options,filters(),{metric:'exception'});
      if(['exceptions','module'].includes(kind)){view=id;loadList();}
    }
  });
  function restore(position){
    if(!position)return;
    body().scrollTop=position.top;
    const scroller=board();
    if(scroller)scroller.scrollLeft=position.left;
    if(position.focus){
      const element=[...body().querySelectorAll('button[data-id]')].find(el=>el.dataset.id===position.focus);
      element?.focus({preventScroll:true});
    }
  }
  function render(position){
    document.documentElement.dataset.theme=light?'light':'dark';
    document.querySelector('meta[name="theme-color"]').content=getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim();
    const busy=Boolean(loadingText);
    const root=header({person,view,source:displaySource(),locked,light,managed:authenticated&&!changing});
    const context=person?scopeBar(person,busy||failed?null:active()?.asOf??page?.asOf,busy):'';
    const current=modules.find(([id])=>id===view);
    const list=!busy&&!failed&&!active();
    const content=busy?loading(loadingText):
      failed?.code==='session'&&sessionMode?sessionEntry(sessionMode,loginWarning):failed?errorState(failed,{
      back:page&&person?(active()?'返回'+recordTitles[active().kind]:'返回列表'):'',
      clearFilters:person&&view==='orders'&&!page&&Object.entries(filters()).some(([key,value])=>options[key]!==value),
      offerSample:import.meta.env.DEV&&!locked&&source==='api'&&!person
    }):active()?renderRecord(active(),stack.length>1?recordTitles[stack.at(-2).kind]:current[2],person):renderList({view,person,page,options});
    const warning=stale&&!busy&&!failed?'<div class="api-stale" role="status">刷新未完成，正在显示上次成功读取的快照。请核对数据时间并重试。</div>':'';
    app.innerHTML=root+`<main class="api-shell">${context}${warning}<section ${list&&view==='orders'?'id="orders"':''}
      tabindex="-1" class="api-content glass" aria-busy="${busy}">${content}</section></main>`;
    if(list&&view==='orders'&&!canRead(person,'order')){
      for(const element of body().querySelectorAll('[data-action="order"]')){
        element.removeAttribute('data-action');
        if(element.matches('button'))element.disabled=true;
      }
      body().querySelectorAll('.row-actions').forEach(el=>el.replaceChildren());
    }
    for(const button of app.querySelectorAll('[data-ask]'))button.disabled=busy||stale||!!failed;
    restore(position);
    steps();
    board()?.addEventListener('scroll',steps,{passive:true});
  }

  // A response belongs to one selection. Even transports that ignore AbortSignal
  // cannot replace a newer view or a different identity.
  async function request(label,read,apply,retryAction,position){
    controller?.abort();
    const current=new AbortController();
    controller=current;
    failed=null;retry=null;loadingText=label;
    render();
    try{
      const data=await read(current.signal);
      if(controller!==current)return;
      apply(data);
    }catch(error){
      if(controller!==current)return;
      failed=apiError(error);
      retry=retryAction;
      if(['session','forbidden'].includes(failed.code)){
        clearScope();retry=start;
        if(failed.code==='session'){
          authenticated=false;
          loginWarning=changing?'登录码无效、已使用或已过期，请重新获取。':'';
        }
      }
    }
    if(controller!==current)return;
    controller=null;loadingText='';
    render(failed?null:position);
    if(!position||failed)body().focus({preventScroll:true});
  }
  function clearScope(){
    assistant.clear();
    stale=false;person=page=null;stack=[];
    options={...options,...filters(),type:'',offset:0};
  }
  function start(){
    const prior=person,priorPage=page,priorStack=stack,filtersBefore=options;
    const position=priorPage?place():null;
    clearScope();
    return request('身份与车间权限',async signal=>{
      const user=await api.me(signal);
      if(signal.aborted)return;
      const next=canRead(user,view)?view:modules.find(([id])=>canRead(user,id))?.[0];
      if(!next)throw new ApiError('forbidden');
      const same=prior?.id===user.id&&prior.workshop.id===user.workshop.id&&prior.scopeRevision===user.scopeRevision&&
        JSON.stringify(prior.stationIds)===JSON.stringify(user.stationIds)&&JSON.stringify(prior.grants)===JSON.stringify(user.grants);
      const criteria=same?filtersBefore:options;
      // A partially deployed backend may serve tasks before orders. Keep the other
      // authorized modules reachable even during the initial list request.
      person=user;view=next;options=criteria;
      loadingText=modules.find(([id])=>id===view)[3];
      render();
      try{
        const result=await api.list(user,next,criteria,signal);
        const records=[];
        if(same)for(const entry of priorStack){
          const data=await api.get(user,entry.kind,entry.selector??entry.item.id,signal);
          records.push({...data,kind:entry.kind,selector:entry.selector,position:entry.position});
        }
        return {user,next,result,criteria,records};
      }catch(error){
        // Never restore a snapshot when identity or permissions could not be validated.
        if(!same||!priorPage||prior.workshop.businessDate!==user.workshop.businessDate||
          prior.workshop.timeZone!==user.workshop.timeZone||
          !['offline','timeout','busy','server'].includes(error.code))throw error;
        return {user,next,result:priorPage,criteria,records:priorStack,previous:true};
      }
    },({user,next,result,criteria,records,previous=false})=>{
      person=user;view=next;page=result;stack=records;options=criteria;stale=previous;
    },start,position);
  }
  // A different tab can replace the HttpOnly session. Discard its predecessor's data first.
  const channel=source==='api'&&typeof BroadcastChannel==='function'?new BroadcastChannel('minimom-session-v1'):null;
  channel?.addEventListener('message',()=>{
    if(!sessionMode||changing)return;
    clearScope();start();
  });
  async function authenticate(method,code){
    if(!sessionMode||changing)return;
    changing=true;loginWarning='';
    clearScope();
    try{
      await request(method==='POST'?'登录信息':'退出结果',
        signal=>changeSession(method,sessionMode,code,signal),()=>{
          authenticated=false;
          channel?.postMessage('refresh');
          start();
        },method==='DELETE'?()=>authenticate('DELETE'):start);
    }finally{
      changing=false;
      if(!loadingText){
        render();app.querySelector('#session-entry input')?.focus();
      }
    }
  }
  app.addEventListener('submit',event=>{
    if(event.target.id!=='session-entry')return;
    event.preventDefault();
    const input=event.target.elements.ticket;
    const code=input?.value.trim();
    if(input)input.value='';
    if(sessionMode==='ticket'&&!code){input.focus();return;}
    authenticate('POST',code);
  });
  function loadList(more=false){
    const previous=more?page:null;
    const position=more?place():null;
    const label=modules.find(([name])=>view===name)[3];
    page=null;stack=[];stale=false;
    return request(label,signal=>api.list(person,view,options,signal,previous),
      result=>{page=result;},()=>loadList(),position);
  }
  function open(kind,id,position=place()){
    if(!canRead(person,kind))return;
    return request(recordTitles[kind],signal=>api.get(person,kind,id,signal),
      data=>stack.push({kind,...data,selector:id,position}),()=>open(kind,id,position));
  }

  function back(){
    if(!page||loadingText)return;
    const position=failed?null:stack.pop()?.position;
    failed=null;retry=null;
    render(position);
  }
  function rerender(control,position){
    render(position);
    const current=[...body().querySelectorAll('[data-action]')].find(el=>
      el.dataset.action===control.dataset.action&&el.dataset.id===control.dataset.id);
    current?.focus({preventScroll:true});
  }
  const controls={'cockpit-stage':'stageFilter','cockpit-state':'filter','cockpit-customer':'customer','order-sort':'orderSort'};
  app.addEventListener('change',event=>{
    if(event.target.id==='api-resource-type'&&view==='resources'&&person&&!loadingText){
      options.type=event.target.value;loadList();return;
    }
    const key=controls[event.target.id];
    if(!key||view!=='orders'||!person||loadingText)return;
    options[key]=event.target.value;
    loadList();
  });
  app.addEventListener('click',event=>{
    const control=event.target.closest('[data-action]');
    if(!control||control.disabled)return;
    const {action,id}=control.dataset;
    if(action==='sign-out'){authenticate('DELETE');return;}
    if(action==='theme'){light=!light;render(place());app.querySelector('[data-action=theme]').focus();return;}
    if(action==='retry'){retry?.();return;}
    if(action==='refresh'){start();return;}
    if(action==='module'&&canRead(person,id)){
      view=id;loadList();return;
    }
    if(!person||loadingText)return;
    if(action==='back'){back();return;}
    if(action==='clear-order-filters'&&view==='orders'){Object.assign(options,filters());loadList();return;}
    if(failed)return;
    if(Object.hasOwn(recordTitles,action)){open(action,id);return;}
    if(action==='api-more'){loadList(true);return;}
    if(action==='order-metric'){options.metric=options.metric===id?'all':id;loadList();return;}
    if(action==='step-scroll'){board()?.scrollBy({left:(id==='next'?1:-1)*Math.max(190,board().clientWidth*.72)});return;}
    const position=place();
    if(action==='order-view'){options.orderView=id;viewChosen=true;rerender(control);return;}
    if(action==='order-date'){
      options.offset=id==='today'?0:options.offset+(id==='prev'?-7:7);
    }else if(action==='order-due'){
      options.offset=Number(id)-page.model.today;
      position.left=0;
    }else if(action==='toggle-order-filters'){
      options.filtersOpen=!options.filtersOpen;
    }else return;
    rerender(control,position);
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!document.querySelector('#mom-assistant[open]')&&(stack.length||failed))back();
  });
  window.addEventListener('resize',steps);
  compact.addEventListener('change',event=>{
    if(viewChosen)return;
    options.orderView=event.matches?'table':'board';
    if(view==='orders'&&page&&!active()&&!loadingText&&!failed)render();
  });
  start();
}
