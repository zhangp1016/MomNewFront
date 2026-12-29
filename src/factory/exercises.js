import {demoDay,exercise,practiceKey,templateDay} from '../services/site.js';
import {request} from './api.js';
import {esc,icon} from './ui.js';

const localKey='minimom.practice.history.v1';
const address=id=>'/experience/p/'+id+'/';
const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const demoClock=()=>demoDay?'样板基准日 '+demoDay+' · 北京时间 '+time.format(new Date()):'';
export const practiceLabel=()=>exercise?'独立练习 '+exercise.slice(-6).toUpperCase():'共享体验';

function recent(){
  try{
    return JSON.parse(localStorage.getItem(localKey)||'[]')
      .filter(r=>practiceKey(r?.id)&&Number.isSafeInteger(r.created)&&Math.abs(r.created)<8e15).slice(0,12);
  }catch{return [];}
}

export function openExercises(){
  if(!templateDay||document.querySelector('.fx-exercises'))return;
  const dialog=document.createElement('dialog'),history=recent();
  dialog.className='fx-exercises';
  dialog.setAttribute('aria-labelledby','exercise-title');
  dialog.innerHTML=`<header><strong id="exercise-title">独立练习</strong>
    <button type="button" class="ui-link" aria-label="关闭">${icon('close')}</button></header>
    <section><b>从样板开始 · ${esc(templateDay)}</b>
      <p>每份练习从同一组订单开始，单独保存操作。可切换身份接续练习，不影响共享体验和本机工厂。交期按实际日期计算。</p>
      <button type="button" class="ui-primary" data-start>${icon('plus')}新建独立练习</button>
      <small>本机最多保留 12 份。仅供演示，请勿录入真实资料。</small>
      <p role="alert"></p>
    </section>
    ${history.length?`<section><b>本浏览器创建的练习</b>
      ${history.map(({id,created})=>`<a href="${address(id)}">练习 ${id.slice(-6).toUpperCase()}<span>${time.format(created)} 创建 ${icon('arrow')}</span></a>`).join('')}
    </section>`:''}`;
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.querySelector('header button').onclick=()=>dialog.close();
  const start=dialog.querySelector('[data-start]');
  start.onclick=async()=>{
    if(start.disabled)return;
    start.disabled=true;
    try{
      const {practice:id}=await request('/account/practice',{method:'POST',body:{}});
      if(!practiceKey(id))throw new Error('请核对练习地址。');
      try{localStorage.setItem(localKey,JSON.stringify([{id,created:Date.now()},...recent()].slice(0,12)));}catch{/* Allow private browsing. */}
      if(dialog.open)location.assign(address(id));
    }catch(error){
      dialog.querySelector('[role=alert]').textContent=error.message;
      start.disabled=false;
    }
  };
  dialog.showModal();
}
