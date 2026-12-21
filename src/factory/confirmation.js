// Persist a receipt number in this tab. No order data, form fields or credentials survive reload.
import {account,commit,request,ServiceError,sitePath} from './api.js';
import {siteRoot} from '../services/site.js';

export function confirmation(identity){
  const key=JSON.stringify(['minimom.receipt.v1',siteRoot,identity.workshop.id,identity.id]);
  let pending='',checked='';
  try{
    const stored=sessionStorage.getItem(key);
    if(typeof stored==='string'&&/^[a-zA-Z0-9_-]{16,36}$/.test(stored))pending=stored;
  }catch{/* Private browsing may not retain a receipt on reload. */}
  function remember(value){
    pending=value;checked='';
    try{
      if(value)sessionStorage.setItem(key,value);
      else sessionStorage.removeItem(key);
    }catch{/* Keep the in-memory number until this tab closes. */}
  }
  async function check(){
    const nonce=pending;
    if(!nonce)return;
    const fresh=await account();
    if(fresh.id!==identity.id||fresh.workshop.id!==identity.workshop.id)throw new ServiceError('session_required',401);
    const reply=await request(sitePath(fresh)+'/receipts/'+nonce,{person:fresh});
    if(nonce!==pending)return;
    if(reply.recorded)remember('');
    else checked=nonce;
    return reply;
  }
  async function send(person,revision,nonce,cmd){
    if(pending&&(pending!==nonce||checked!==nonce))throw new ServiceError('check_receipt');
    const retry=!!pending;
    remember(nonce);
    try{
      const result=await commit(person,revision,nonce,cmd);
      remember('');
      return result;
    }catch(e){
      if(!retry&&e.status>=400&&e.status<500&&![408,409].includes(e.status))remember('');
      if(!retry&&e.status===409&&e.code!=='idempotency_conflict')remember('');
      if(pending&&e.status!==401)throw new ServiceError('check_receipt');
      throw e;
    }
  }
  return {send,check,get pending(){return pending;},get checked(){return !!pending&&checked===pending;},
    acknowledge(){if(pending&&checked===pending)remember('');}};
}
