import {icon} from './icons.js';

// A recoverable storage issue remains visible until the user retries or hides it.
export function mountDataNotice(app,store,retry){
  const box=document.createElement('section');
  box.className='data-notice';
  box.setAttribute('aria-label','本地数据提醒');
  box.innerHTML=`${icon('warning')}<div role="status" aria-live="polite"></div>
    <button type="button" class="ui-secondary">重新读取</button>
    <button type="button" aria-label="收起数据提醒">${icon('close')}</button>`;
  app.append(box);
  const message=box.querySelector('[role=status]');
  const [refresh,close]=box.querySelectorAll('button');
  refresh.addEventListener('click',retry);
  close.addEventListener('click',()=>{box.hidden=true;});
  const update=()=>{
    const issues=store.problems();
    box.hidden=!issues.length;
    message.textContent=[...new Set(issues.map(entry=>entry.message))].join(' ');
    refresh.hidden=issues.length>0&&issues.every(entry=>entry.kind==='full');
    refresh.textContent=issues.some(entry=>entry.kind==='newer')?'读取更新':'重新读取';
  };
  store.observe(()=>queueMicrotask(update));
  update();
  return update;
}
