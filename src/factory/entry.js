import {icon,input,esc} from './ui.js';
import {hasTraining,training,siteRoot,demoDay,exercise,templateDay,development,siteTitle} from '../services/site.js';
import {demoClock,openExercises,practiceLabel} from './exercises.js';
import {enter,request} from './api.js';
import {toggleTheme} from './theme.js';

const scope=training?(exercise?'练习':'体验'):'';
const trialTag=development
  ?'<span class="fx-dev-tag" title="本机开发环境 · 8200">开发<span>'+(scope||'8200')+'</span></span>'
  :scope?'<small class="fx-trial-tag">'+scope+'</small>':'';
export const logo=`<span class="fx-logo">${icon('brand')} MiniMOM${trialTag}</span>`;

// First path to try in a newly created experience database. Records remain editable.
const trialSteps={
  admin:'在订单中打开 SO-1018，对照 SO-1021 查看返工、补投和交付记录。',
  plan:'在订单中打开 SO-1015，为已放行的 16 件产品登记交付。',
  tech:'在产品库打开 F-301，对照 A、B 两版的安装孔尺寸和工序文件。',
  turn:'在现场任务中选择“我负责”，打开在制批次，核对工序文件和已报工数量。',
  mill:'在现场任务的车间交接中找到 SO-1011，核对 24 件法兰再接收。',
  qa:'在现场任务中选择“待检验”，打开首件任务，核对公差和量具后记录结论。'
};

const showcaseSteps={
  admin:'在订单中对照 SO-1060 和 SO-1052，查看放行、部分交付与发货余量。',
  plan:'打开 SO-1052，核对 A 版剩余 6 件，再登记交付。',
  mill:'打开 SO-1054。首件复验通过后，接续剩余 15 件报工。',
  qa:'在现场任务中搜索 SO-1054，核对油口直径及量具，完成 1 件首件复验。'
};

const productTitle='轻量化生产运营管理系统';

function entryPage(app,content){
  const version=document.querySelector('meta[name=application-version]').content.replace(/\.0$/,'');
  app.innerHTML=`<main class="fx-welcome"><div class="fx-entry">
    <header class="fx-entry-header">
      <span class="fx-entry-brand">MiniMOM${trialTag}</span>
      <button type="button" data-do="theme"></button>
      ${hasTraining?`<a class="fx-trial-entry" href="/experience/">${icon('shop')}进入体验工厂${icon('external')}</a>`:''}
    </header>
    <div class="fx-entry-hero">
      <h1>${productTitle}</h1>
      <p>从接单到交付，跟踪每张订单的加工进度和检验结果。</p>
      <div class="fx-entry-shop" aria-hidden="true"></div>
    </div>
    ${content}
    <footer>MiniMOM <span>/</span> V${esc(version)}<span role="status"></span></footer>
  </div></main>`;
  const button=app.querySelector('[data-do=theme]');
  function updateButton(){
    const light=document.documentElement.dataset.theme==='light';
    const target=light?'深色':'浅色';
    button.title='切换到'+target+'主题';
    button.setAttribute('aria-label',button.title);
    button.innerHTML=icon(light?'moon':'sun')+'<span>'+target+'</span>';
  }
  button.onclick=()=>{
    app.querySelector('[role=status]').textContent=toggleTheme()?'':'当前主题仅在本页生效。';
    updateButton();
  };
  updateButton();
}

function accountFields(needsFactory){
  return `<div><h2>登录 MiniMOM</h2>
    <p>${needsFactory?'使用工厂标识和个人账号登录。':'使用账号或工号登录，按权限进入工作区。'}</p></div>
    ${needsFactory?input('workshop','工厂标识','','text','required autocomplete="organization"'):''}
    <div class="fx-credential">${icon('user')}
      ${input('login','账号或工号','','text','required maxlength="64" autocomplete="username" placeholder="请输入账号或工号"')}
    </div>
    <div class="fx-credential">${icon('lock')}
      ${input('password','密码','','password','required autocomplete="current-password" placeholder="请输入密码"')}
      <button type="button" data-password aria-label="显示密码" title="显示密码">${icon('eye')}</button>
    </div>`;
}

function setupFields(){
  return `<div><h2>初始化工厂</h2><p>创建管理员和首个车间，后续可继续添加。</p></div>
    <div class="fx-setup-fields">
      ${input('factoryName','工厂名称','精密制造厂')+input('name','首个车间','一号机加车间')+input('manager','管理员姓名','管理员')}
      ${input('login','管理员账号','admin','text','required minlength="2" maxlength="64" autocomplete="username"')}
      ${input('password','设置密码 · 10–128 位','','password','required minlength="10" maxlength="128" autocomplete="new-password"',true)}
      ${input('repeat','再次输入密码','','password','required autocomplete="new-password"',true)}
    </div>`;
}

function trainingFields(profiles){
  return `<div><h2>进入体验工厂</h2>
    <p>${demoDay?esc(practiceLabel())+' · 星桥精密 · 进度自动保存':'星桥精密 · 精密车削与数控铣削。操作保存在独立体验库中。'}</p>
    ${demoDay?`<small data-demo-clock>${demoClock()}</small>`:''}</div>
    <label class="fx-field">体验身份<select name="profile" required>${Object.entries(profiles).map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></label>
    <aside class="fx-trial-note"><b>建议试用</b><p aria-live="polite" data-trial-step></p></aside>
    <small>仅供练习，程序禁止上机。请勿录入真实业务信息。</small>`;
}

export async function login(app,message=''){
  document.body.dataset.page='signin';
  if(!training)document.title=siteTitle('MiniMOM · '+productTitle);
  document.querySelector('#world').hidden=true;
  let setup,needsFactory,profiles;
  try{
    if(training)({profiles}=await request('/experience'));
    else ({setup,needsFactory}=await request('/access'));
  }
  catch(error){
    entryPage(app,`<section class="fx-login"><h2>无法连接工厂</h2><p role="alert">${esc(error.message)}</p>
      <button type="button" class="ui-secondary">重新连接</button></section>`);
    app.querySelector('.fx-login button').onclick=()=>location.reload();
    return;
  }
  entryPage(app,`<form class="fx-login${setup||training?' fx-login-extended':''}">
      ${training?trainingFields(profiles):setup?setupFields():accountFields(needsFactory)}
      <div role="alert">${esc(message)}</div>
      <button type="submit" class="ui-primary">${training?'进入体验工厂':setup?'创建并进入工厂':'登录'} ${icon('forward')}</button>
      ${templateDay?'<button type="button" class="ui-secondary" data-exercises>独立练习 · 新建或继续</button>':''}
      ${exercise?'<a class="ui-link" href="/experience/">返回共享体验</a>':''}
      ${training?'<a class="ui-link fx-trial-entry" href="/">返回本机工厂</a>':`<small class="fx-login-notice">${icon('shield')}${setup?'请妥善保管管理员账号。':'在共用终端上使用后请退出账号。'}</small>`}
    </form>`);
  const form=app.querySelector('form');
  const reveal=form.querySelector('[data-password]');
  if(reveal)reveal.onclick=()=>{
    const password=form.elements.namedItem('password');
    const show=password.type==='password';
    password.type=show?'text':'password';
    reveal.title=show?'隐藏密码':'显示密码';
    reveal.setAttribute('aria-label',reveal.title);
    reveal.innerHTML=icon(show?'hide':'eye');
  };
  if(training){
    const field=form.elements.namedItem('profile');
    const clock=form.querySelector('[data-demo-clock]');
    if(clock){
      const tick=setInterval(()=>{
        if(clock.isConnected)clock.textContent=demoClock();
        else clearInterval(tick);
      },15000);
    }
    form.querySelector('[data-exercises]')?.addEventListener('click',openExercises);
    const suggest=()=>{form.querySelector('[data-trial-step]').textContent=(demoDay&&showcaseSteps[field.value])||trialSteps[field.value]||'';};
    field.addEventListener('change',suggest);suggest();
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const {repeat,...values}=Object.fromEntries(new FormData(form));
    const alert=form.querySelector('[role=alert]'),button=form.querySelector('[type=submit]');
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
