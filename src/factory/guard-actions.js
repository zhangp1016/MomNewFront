import {newUuid} from './uuid.js';
import {request,sitePath} from './api.js';
import {draftFor,guardState,sameRule,templates} from './guard-policy.js';
import {adaptivePlots,rulePlot} from './guard-chart.js';

function draft(state,guard,changes){
  const {key}=state;
  const current=guard.templates[key];
  const entry=state.drafts[key]||{base:current,rule:current};
  entry.rule={...entry.rule,...changes};
  state.confirm=null;
  if(sameRule(entry.rule,current))delete state.drafts[key];
  else state.drafts[key]=entry;
}

function setField(state,guard,key,value){
  if(['floor','target','condition'].includes(key)){
    state.adaptive[key]=key==='condition'?value:Number(value);
  }else if(['threshold','count'].includes(key))draft(state,guard,{[key]:Number(value)});
  else if(['response','sample'].includes(key))state[key]=value;
}

export function guardInput(ctx,el){
  const state=guardState(ctx);
  if(!state)return;
  const guard=ctx.d.observations.guard,field=el.dataset.mg;
  setField(state,guard,field,el.value);
  const region=el.closest('.mg');
  const amount=region.querySelector('[data-mg-amount="'+field+'"]');
  amount.textContent=el.value+(field==='count'?templates[state.key].unit:'%');
  const adaptive=region.querySelector('.mg-adaptive');
  if(adaptive)adaptive.innerHTML=adaptivePlots(state.adaptive,null,guard.templates.overload);
  const test=region.querySelector('.mg-test');
  if(test){
    const old=test.querySelector('.mg-chart');
    old.nextElementSibling.remove();
    old.outerHTML=rulePlot(state.key,draftFor(state,guard).rule,state.sample);
  }
}

export function guardChange(ctx,el,render){
  const state=guardState(ctx);
  if(!state)return;
  setField(state,ctx.d.observations.guard,el.dataset.mg,el.value);
  render();
}

export async function guardAction(ctx,el,{render,toast,feed}){
  const {s,p,d}=ctx,state=guardState(ctx);
  if(!state||el.disabled)return;
  const guard=d.observations.guard;
  const {id,do:op}=el.dataset;
  const {rule,dirty,stale}=draftFor(state,guard);
  const key=state.key;
  const open=tab=>{state.tab=tab;state.confirm=null;s.monitor.view='analysis';};
  const submit=async(command,notice,done)=>{
    const body={stationId:s.id,channelId:state.channel,revision:guard.revision,nonce:newUuid(),command};
    feed.stop();
    try{
      const result=await request(sitePath(p)+'/device-guard',{method:'POST',person:p,body});
      if(s.view!=='monitor'||s.id!==body.stationId||s.monitor.guard!==state)return;
      state.confirm=null;state.permit=null;
      done?.(result);
      toast(notice);
    }finally{
      feed.sync();
    }
  };
  switch(op){
    case 'mg-tab':open(id);if(id==='review')state.focus='';break;
    case 'mg-rule':open('templates');state.key=id;state.tune=false;break;
    case 'mg-tune':state.tune=!state.tune;break;
    case 'mg-level':{
      const [threshold,count]=templates[key].levels[Number(id)];
      draft(state,guard,{threshold,count});
      break;
    }
    case 'mg-mode':
      draft(state,guard,{mode:id,action:id==='alert'?null:rule.action||'hold',enabled:id==='alert'?rule.enabled:true});
      break;
    case 'mg-action':
      if(rule.mode==='alert'||!['hold','stop'].includes(id))return;
      draft(state,guard,{action:id});
      break;
    case 'mg-toggle':{
      const current=guard.templates[id];
      const next={...current,enabled:!current.enabled,action:null,mode:'alert'};
      return submit({type:'template',key:id,rule:next},templates[id].name+(next.enabled?'已开启，仅报警。':'已关闭。'),
        ()=>{delete state.drafts[id];});
    }
    case 'mg-reset':delete state.drafts[key];state.confirm=null;break;
    case 'mg-save-permit':
      if(!state.permit||state.permit.key!==id)return;
      return submit({type:'permit',action:id,level:state.permit.level},
        state.permit.level==='off'?'许可已撤销，无法再发起该动作。':'已授权，尚需应用模板或启动演练。');
    case 'mg-archive':
      state.from={tab:state.tab,key:id,mode:state.tab==='adaptive'?'manual':rule.mode};
      s.monitor.view='analysis';s.monitor.tab='archive';
      state.permit=guard.rights.authorize&&!guard.permits[id]?{key:id,level:'manual'}:null;
      break;
    case 'mg-back':s.monitor.tab='guard';state.permit=null;state.from=null;break;
    case 'mg-permit':case 'mg-revoke':state.permit={key:id,level:op==='mg-revoke'?'off':'manual'};break;
    case 'mg-level-permit':if(state.permit)state.permit.level=id;break;
    case 'mg-cancel':state.confirm=null;state.permit=null;break;
    case 'mg-apply':
      if(!dirty||stale)return;
      if(rule.mode==='auto'&&(id!=='yes'||state.confirm!=='template')){state.confirm='template';break;}
      return submit({type:'template',key,rule},'模板已应用，仅在本机模拟演练中请求动作。',
        ()=>{delete state.drafts[key];});
    case 'mg-exercise':
      if(dirty||stale)return;
      return submit({type:'exercise',key,response:rule.action?state.response:'normal'},'演练已开始，等待采样分析。',result=>{
        state.focus=result.id;state.response='normal';
      });
    case 'mg-record':open('review');state.focus=id;break;
    case 'mg-accept':case 'mg-decline':
      return submit({type:'decide',id,accept:op==='mg-accept'},op==='mg-accept'?'已确认请求，等待独立反馈。':'本次仅记录。');
    case 'mg-exit':return submit({type:'exit',id},'演练已结束。');
    case 'mg-start':
      return submit({type:'adaptive',settings:{...state.adaptive}},'本轮演练已启动。',result=>{state.round=result.id;});
    case 'mg-preview':state.round='';break;
    case 'mg-round':state.round=id;open('adaptive');break;
    default:return;
  }
  render();
  if(op==='mg-archive'||op==='mg-back'){
    const target=el.ownerDocument.querySelector(op==='mg-archive'?
      '#monitor .mg-grant[data-target=true]':'#monitor .mg-access');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  }
}
