import {icon,input,esc} from './ui.js';
import {hasTraining,training,siteRoot} from '../services/site.js';
import {enter,request} from './api.js';

export const logo=`<span class="fx-logo">${icon('brand')} MiniMOM${training?'<small class="fx-trial-tag">体验</small>':''}</span>`;

// First path to try in a newly created experience database. Records remain editable.
const trialSteps={
  admin:'在订单中打开 SO-1018，对照 SO-1021 查看返工、补投和交付记录。',
  plan:'在订单中打开 SO-1015，为已放行的 16 件产品登记交付。',
  tech:'在产品库打开 F-301，对照 A、B 两版的安装孔尺寸和工序文件。',
  turn:'在现场任务里打开 SO-1008，核对更正记录，再报剩余的 8 件。',
  mill:'在现场任务的车间交接中找到 SO-1011，核对 24 件法兰再接收。',
  qa:'在现场任务中找到 SO-1009，检查 1 件首件并记录结论。'
};

// Isometric line drawing, independent of the live Three.js scene and all factory data.
const blueprint=`<svg class="fx-print" viewBox="0 0 460 265" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
  <defs><pattern id="keys" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="1.8" cy="1.8" r=".65" fill="currentColor" stroke="none"/></pattern></defs>
  <g stroke-dasharray="5 4" opacity=".5"><path d="M28 205 316 247 446 144 160 103Z"/><path d="M28 221 315 263M7 192 147 81M296 5 433 25"/></g>
  <g transform="translate(76 67) skewY(8)"><path fill="#173e75" d="M0 0h240v134H0z"/><path d="M0 116h240M0 125h240M4 134v6h19v-6m188 0v6h19v-6M18 0v116M208 0v116M42 12h159v100H42zM42 21h159M121 21v91M14 9h-8v49h8M27 37v53"/>
  <path fill="#102b57" d="M51 28h60v63H51zM131 28h60v63h-60z"/><path stroke-width="2" d="M116 45v33m10-33v33"/>
  <path d="M74 28v18h27V28M78 46v8h18v-8m-14 8v8h9v-8m-4 8v10m-36 7h60M51 86h60m20-7h60m-60 7h60M63 79v-7h38v7m36 0V41h38v38m-26-38v38M51 100h59m22 0h59"/>
  <path fill="#204c86" d="M213 26h34v68h-34z"/><path d="M217 31h26v20h-26z"/><path fill="url(#keys)" d="M217 57h26v21h-26z"/>
  <circle cx="222" cy="85" r="3" fill="#7fd9ff"/><circle cx="237" cy="85" r="3"/><path d="M220 94c0 31 17 30 17 0"/>
  <path fill="#1c477d" d="M0 0l79-69h240L240 0Z"/><path d="M240 0l79-69V65l-79 69m0-18 79-69m-65 32 49-43v-82l-49 43Z"/>
  <path fill="#25558c" d="M46-20 83-52h93l-37 32Z"/><path d="M46-20v-7h93v7m0-7 37-32v7m0-7H83L46-27m23-7h64M76-40h65M83-46h65M90-52h65"/>
  <path d="M229-22v-26m-5 0v-24h10v24Z"/><path stroke="#80e2ff" stroke-width="5" d="M229-70v18M45 116h58"/>
  </g>
  <g stroke="#81e2ff"><path d="M118 124H65L45 106H16m338-52h45l15-16h25"/><circle cx="118" cy="124" r="3"/><circle cx="354" cy="54" r="3"/></g>
</svg>`;
export async function login(app,message=''){
  document.body.dataset.page='signin';
  document.querySelector('#world').hidden=true;
  let setup,needsFactory,profiles;
  try{
    if(training)({profiles}=await request('/experience'));
    else ({setup,needsFactory}=await request('/access'));
  }
  catch(error){
    app.innerHTML=`<main class="fx-welcome"><section class="fx-start">${logo}<p role="alert">${esc(error.message)}</p>
      <button type="button" class="ui-secondary">重新连接</button></section></main>`;
    app.querySelector('button').onclick=()=>location.reload();
    return;
  }
  app.innerHTML=`<main class="fx-welcome"><section class="fx-entry">
    <div class="fx-blueprint">${logo}<div><h1>精密制造工作台</h1><p>从技术准备到生产交付</p></div>${blueprint}<div class="fx-caption">MANUFACTURING OPERATIONS <span>V${document.querySelector('meta[name=application-version]').content.replace(/\.0$/,'')}</span></div></div>
    <form class="fx-login">
      ${training?`<div>${icon('building')}<h2>进入体验工厂</h2>
        <p>星桥精密 · 2 个车间，12 种样件。操作保存在独立体验库中。</p></div>
        <label>体验身份<select name="profile" required>${Object.entries(profiles).map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></label>
        <aside class="fx-trial-note"><b>建议试用</b><p aria-live="polite" data-trial-step></p></aside>
        <small>仅供练习，程序禁止上机。请勿录入真实业务信息。</small>`:`
      <div>${icon(setup?'building':'key')}<h2>${setup?'初始化工厂':'登录 MiniMOM'}</h2>
      <p>${setup?'创建管理员和首个车间，后续可继续添加。':needsFactory?'使用工厂标识和个人账号登录。':'使用个人账号或工号登录，系统将按权限进入工作区。'}</p></div>
      ${setup?input('factoryName','工厂名称','精密制造厂')+input('name','首个车间','一号机加车间')+input('manager','管理员姓名','管理员'):
      needsFactory?input('workshop','工厂标识','','text','required autocomplete="organization"'):''}
      ${input('login',setup?'管理员账号':'账号或工号',setup?'admin':'','text','required maxlength="64" autocomplete="username"'+(setup?' minlength="2"':''))}
      ${input('password',setup?'设置密码 · 10–128 位':'密码','','password',setup?'required minlength="10" maxlength="128" autocomplete="new-password"':'required autocomplete="current-password"')}
      ${setup?input('repeat','再次输入密码','','password','required autocomplete="new-password"'):''}`}
      <div role="alert">${esc(message)}</div>
      <button type="submit" class="ui-primary">${training?'进入体验工厂':setup?'创建并进入工厂':'登录'} ${icon('forward')}</button>
      ${training?'<a class="ui-link fx-trial-entry" href="/">返回本机工厂</a>':`<small>${setup?'请妥善保管管理员账号。':'在共用终端上使用后请退出账号。'}</small>`}
      ${hasTraining?'<a class="ui-link fx-trial-entry" href="/experience/">进入体验工厂 '+icon('arrow')+'</a>':''}
    </form></section></main>`;
  const form=app.querySelector('form');
  if(training){
    const field=form.elements.namedItem('profile');
    const suggest=()=>{form.querySelector('[data-trial-step]').textContent=trialSteps[field.value]||'';};
    field.addEventListener('change',suggest);suggest();
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const {repeat,...values}=Object.fromEntries(new FormData(form));
    const alert=form.querySelector('[role=alert]'),button=form.querySelector('button');
    if(setup&&values.password!==repeat){alert.textContent='两次输入的密码不一致。';return;}
    alert.textContent='';button.disabled=true;
    try{
      if(training)await request('/account/experience',{method:'POST',body:values});
      else await enter(values,setup);
      const board=new URLSearchParams(location.search).get('screen')==='production';
      location.replace(siteRoot+'/'+(board?location.search:''));
    }
    catch(error){button.disabled=false;alert.textContent=error.message;}
  });
}
