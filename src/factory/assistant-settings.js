import {icon,esc} from './ui.js';
import {request} from './api.js';
import {assistantCall,invalidSession} from './assistant-client.js';
import {time,control} from './assistant-views.js';

const names={off:'本地规则',intranet:'内网兼容服务',deepseek:'DeepSeek'};
const checked=on=>on?' checked':'';
const disabled=on=>on?' disabled':'';
const option=(value,label,current)=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;

function personal(c,prefs){
  return `<section><h3>新会话默认方式</h3>
    <label class="ai-choice"><input type="radio" name="mode" value="keep"${checked(!prefs.temporary)}>
      <span><b>保存到我的历史</b><small>仅本人可见，保留最近 ${prefs.days} 天的消息。</small></span></label>
    <label class="ai-choice"><input type="radio" name="mode" value="temp"${checked(prefs.temporary)}>
      <span><b>临时会话</b><small>结束会话即清除，适合车间共用终端。</small></span></label>
    </section>
    <section><div class="ai-section"><h3>常用动作</h3><span data-count></span></div>
    <p>最多置顶 4 项，未选时按所在页面推荐。</p>
    <div class="ai-pins">${c.actions.map(a=>`<label><input type="checkbox" name="pin" value="${a.id}"${checked(prefs.pins.includes(a.id))}>
      ${icon(a.icon)}${a.label}</label>`).join('')}</div></section>`;
}

function usage(report){
  if(!report)return '';
  let attempts=0,failed=0;
  for(const row of report.attempts){
    attempts+=row.count;
    if(['unavailable','rejected','test_failed'].includes(row.status))failed+=row.count;
  }
  return `<section class="ai-usage"><div class="ai-section"><h3>全厂调用</h3><span>${esc(report.day)} · UTC</span></div>
    <div><span>尝试 <b>${attempts} / ${report.daily}</b></span><span>失败 <b>${failed}</b></span>
    <span>平均耗时 <b>${report.averageMs==null?'—':report.averageMs+' ms'}</b></span></div>
    <small>含连接测试及中断请求。只统计调用结果，不含会话内容。</small></section>`;
}

function servicePage(cfg,report,zone){
  return `<section class="ai-current"><div><small>全厂当前使用</small><b>${names[cfg.effective]}${cfg.effective!=='off'?' · '+esc(cfg.model):''}</b></div>
    <div>${cfg.changedAt?'<small>更新于 '+time(cfg.changedAt,zone)+'</small>':''}
    ${cfg.mode!=='off'?'<button type="button" data-disable>停用并清除密钥</button>':''}</div></section>
    ${cfg.effective!==cfg.mode?'<p class="ai-warn">当前配置不满足部署要求，已回退到本地规则。</p>':''}
    <section><h3>选择服务</h3><div class="ai-providers">
      ${Object.entries(names).map(([id,name])=>`<label><input type="radio" value="${id}" name="mode"${checked(id===cfg.mode)}>${name}</label>`).join('')}
    </div><div data-provider></div></section>${usage(report)}`;
}

function provider(cfg,mode){
  if(mode==='off')return '<p>本地查询、常用动作和订单预填始终可用，问题不会发送到模型。</p>';
  const publicModel=mode==='deepseek';
  const address=publicModel?'<div class="ai-readonly">https://api.deepseek.com/chat/completions</div>':
    `<select name="url" required>${cfg.urls.map(url=>option(url,url,cfg.url)).join('')}</select>`;
  const previous=cfg.mode===mode?cfg.model:'';
  return `<div class="ai-form"><label>API 地址${address}</label>
    ${publicModel?'':'<small>仅列出部署时批准的地址。新增地址请在服务端配置 MINIMOM_AI_INTRANET_URLS。</small>'}
    <label>模型名称<input name="model" required maxlength="120" value="${esc(previous)}" placeholder="填写服务端提供的模型名" spellcheck="false" autocomplete="off"></label>
    <div data-key></div>
    <div class="ai-fields"><label>全厂每日调用上限<input name="daily" type="number" min="1" max="10000" required value="${cfg.daily}"></label>
    <label>每人每分钟上限<input name="perMinute" type="number" min="1" max="60" required value="${cfg.perMinute}"></label></div>
    ${publicModel?cfg.canExternal?`<label class="ai-temp"><input name="external" type="checkbox" required>允许全厂按次使用 DeepSeek 公网服务</label>`:
      '<p class="ai-warn">当前部署禁止公网外发。需先由部署人员开启 MINIMOM_AI_ALLOW_EXTERNAL。</p>':''}
    ${!publicModel?'<label class="ai-choice"><input type="checkbox" name="analysis"'+checked(cfg.mode===mode&&cfg.analysis)+'><span><b>允许内网模型分析生产和试算摘要</b><small>员工需另行逐次确认。仅发送匿名序号、件数、相对交期、岗位、卡点类别，或方案类型、时间差和判断结果。不含提问、文件和客户。</small></span></label>':''}
    <small>连接测试只使用合成问题，计入额度。意图识别只发送预定义意图词和工具说明。</small></div>`;
}

function keyOptions(cfg,mode,url){
  const reuse=cfg.hasKey&&mode===cfg.mode&&url===cfg.url;
  return `<label>API 密钥<select name="keyAction">
    ${reuse?'<option value="keep">已配置 · 保留当前密钥</option>':''}
    ${mode==='intranet'?'<option value="clear">'+(reuse?'清除密钥，改用免密服务':'不使用密钥')+'</option>':''}
    <option value="replace">${reuse?'更换密钥':'输入新密钥'}</option></select></label>
    <label data-secret hidden>新密钥<input type="password" name="apiKey" autocomplete="new-password" spellcheck="false" maxlength="2048" placeholder="仅写入服务端，保存后不可查看"></label>`;
}
export function assistantSettings({context,capabilities,resetSession,toast}){
  const dialog=document.createElement('dialog');
  dialog.className='ai-settings';
  dialog.setAttribute('aria-labelledby','ai-settings-title');
  dialog.innerHTML=`<header>${icon('spark')}<h2 id="ai-settings-title">AI 助手</h2>${control('close','close','关闭设置')}</header>
    <nav hidden aria-label="助手设置"><button type="button" data-tab="personal">个人偏好</button><button type="button" data-tab="service">全厂模型服务</button></nav>
    <form autocomplete="off"><div class="ai-content">正在读取个人设置…</div>
    <footer><div role="status"></div><div class="ai-inline"></div></footer></form>`;
  document.body.append(dialog);
  const el=s=>dialog.querySelector(s);
  const form=el('form'),content=el('.ai-content'),actions=el('footer .ai-inline');
  const lifetime=new AbortController(),c=context(),person=c.person;
  const call=(path,body)=>assistantCall(person,path,body,lifetime.signal);
  let prefs,cfg,report,ticket,page='personal',busy=false,confirming=false;
  const mode=()=>el('input[name=mode]:checked')?.value;
  const closed=()=>lifetime.signal.aborted;
  function close(){
    lifetime.abort();
    dialog.close();dialog.remove();
  }
  function message(text='',error=false){
    el('[role=status]').textContent=text;
    el('[role=status]').className=error?'ai-warn':'';
  }
  async function run(work){
    if(busy)return;
    busy=true;dialog.setAttribute('aria-busy','true');form.inert=true;
    try{await work();}
    catch(error){
      if(closed())return;
      if(invalidSession(error)){close();resetSession();return;}
      message(error.message,true);
    }finally{busy=false;form.inert=false;dialog.removeAttribute('aria-busy');}
  }
  function pins(){
    const count=form.querySelectorAll('[name=pin]:checked').length;
    el('[data-count]').textContent=count+' / 4';
    form.querySelectorAll('[name=pin]').forEach(v=>v.disabled=count>=4&&!v.checked);
  }
  function buttons(){
    const active=page==='service',test=active&&mode()!=='off'&&!ticket;
    const blocked=test&&(mode()==='deepseek'&&!cfg.canExternal||mode()==='intranet'&&!cfg.urls.length);
    if(confirming){
      actions.innerHTML='<button type="button" data-cancel>取消</button><button type="button" data-off class="ai-danger">确认停用</button>';
      return;
    }
    const label=test?'测试连接':!active?'保存偏好':mode()==='off'?'使用本地规则':'保存并启用';
    actions.innerHTML=`<button type="button" data-close>取消</button>
      <button type="submit" class="ai-primary"${disabled(blocked||active&&mode()==='off'&&cfg.mode==='off')}>${label}</button>`;
  }
  function secretField(){
    const visible=el('[name=keyAction]').value==='replace';
    const input=el('[name=apiKey]');
    input.value='';input.required=visible;input.disabled=!visible;
    el('[data-secret]').hidden=!visible;
  }
  function keyField(){
    el('[data-key]').innerHTML=keyOptions(cfg,mode(),el('[name=url]')?.value||'');
    secretField();
  }
  function fields(){
    el('[data-provider]').innerHTML=provider(cfg,mode());
    if(mode()!=='off')keyField();
  }
  function render(){
    message();ticket=null;confirming=false;
    el('nav').hidden=!prefs.manager;
    dialog.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===page)));
    content.innerHTML=page==='personal'?personal(c,prefs):servicePage(cfg,report,person.workshop.timeZone);
    if(page==='personal')pins();else fields();
    buttons();content.scrollTop=0;
  }
  function stop(){
    confirming=true;ticket=null;
    message('全厂立即改用本地规则，已保存的服务密钥将清除。',true);buttons();
    el('[data-cancel]').focus();
  }
  async function apply(off){
    await call('service/apply',off?{mode:'off',revision:cfg.revision}:{revision:cfg.revision,testId:ticket.testId});
    if(closed())return;
    capabilities(off?{mode:'client-rules',modelConnected:false}:{mode:mode(),revision:ticket.testId,optIn:true});
    close();toast(off?'全厂已切换到本地规则。':'模型服务已启用，每次提问可单独选择。');
  }
  form.addEventListener('input',event=>{
    if(page==='personal')return pins();
    const name=event.target.name;
    if(ticket&&el('[name=apiKey]'))el('[name=apiKey]').required=el('[name=keyAction]').value==='replace';
    ticket=null;confirming=false;message();
    if(name==='mode')fields();
    if(name==='url')keyField();
    if(name==='keyAction')secretField();
    buttons();
  });
  dialog.addEventListener('click',event=>{
    const btn=event.target.closest('button');
    if(!btn)return;
    if(btn.hasAttribute('data-close'))return close();
    if(busy)return;
    if(btn.hasAttribute('data-disable'))return stop();
    if(btn.hasAttribute('data-cancel')){confirming=false;message();buttons();return;}
    if(btn.hasAttribute('data-off'))return run(()=>apply(true));
    if(btn.dataset.tab&&btn.dataset.tab!==page&&prefs.manager)run(async()=>{
      if(btn.dataset.tab==='service'){
        [cfg,report]=await Promise.all([call('service'),person.grants.includes('audit.read')?call('usage'):null]);
      }
      page=btn.dataset.tab;render();
    });
  });
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!prefs||confirming)return;
    run(async()=>{
      if(page==='personal'){
        const selected=[...form.querySelectorAll('[name=pin]:checked')].map(v=>v.value);
        await call('preferences',{temporary:mode()==='temp',pins:selected});
        if(!closed()){close();toast('个人偏好已保存，新建会话时生效。');}
        return;
      }
      if(mode()==='off')return stop();
      if(ticket){
        if(ticket.expiresAt*1000<=Date.now()){ticket=null;keyField();buttons();message('测试已过期，请重新测试。',true);return;}
        return apply(false);
      }
      const key=el('[name=apiKey]'),keyAction=el('[name=keyAction]').value;
      const data={revision:cfg.revision,mode:mode(),url:el('[name=url]')?.value||'',model:el('[name=model]').value.trim(),
        keyAction,analysis:!!el('[name=analysis]')?.checked,external:!!el('[name=external]')?.checked,perMinute:el('[name=perMinute]').valueAsNumber,daily:el('[name=daily]').valueAsNumber};
      if(keyAction==='replace')data.apiKey=key.value;
      key.value='';
      message('正在测试连通性和只读工具…');
      ticket=await call('service/test',data);
      if(closed())return;
      key.required=false;
      if(keyAction==='replace')key.placeholder='已安全提交，修改配置后需重新输入';
      message('测试通过 · '+ticket.elapsedMs+' ms · 5 分钟内可启用');buttons();
    });
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{lifetime.abort();dialog.remove();});
  dialog.showModal();
  run(async()=>{prefs=await call('preferences');if(!closed())render();});
}
