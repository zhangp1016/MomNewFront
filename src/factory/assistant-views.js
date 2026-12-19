import {esc,icon} from './ui.js';
import {resultCard} from '../assistant/surface.js';
import {planBody,reviewBody} from './decision-plan.js';
import {reportBody} from './decision-reports.js';
import {suggested} from './assistant-actions.js';

export const control=(name,symbol,label,full=false)=>`<button type="button" data-${name} title="${label}" aria-label="${label}">${icon(symbol)}${full?'<span>'+label+'</span>':''}</button>`;
export const frame=`<header class="ask-header"><i>${icon('spark')}</i><h2 id="ask-name">问助手</h2>
  ${control('history','history','历史',true)}${control('new','plus','新会话',true)}
  ${control('expand','expand','展开助手')}${control('close','close','关闭助手')}</header>
  <div class="ask-context"></div><div class="ai-confirm" hidden></div>
  <div class="ask-scroll" tabindex="0" aria-label="问答结果"><div class="ask-content"></div></div>
  <footer><div class="ai-hints"></div>
  <label class="ask-model" hidden><input type="checkbox"><span></span></label>
  <p class="ask-live" role="status"></p>
  <form class="ask-compose">
    <textarea rows="2" aria-label="向助手提问" placeholder="输入问题，可带订单号或工位编号" maxlength="360"></textarea>
    <button type="submit" aria-label="发送问题" title="发送问题">${icon('send')}</button>
  </form><small class="ask-footnote"></small></footer>`;

export const time=(seconds,zone,short=false)=>new Intl.DateTimeFormat('zh-CN',{timeZone:zone,...(short?{}:{month:'2-digit',day:'2-digit'}),
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(seconds*1000);

function contextual(actions,anchor){
  const byStation=anchor.stationId&&{
    stations:['核对本机采集','这台设备采集正常吗？','查看当前工位的信号质量与最近采样'],
    risk:['本机影响订单','这台设备影响哪些订单？','区分当前工序、后续等待和交付影响'],
    tasks:['本机现场任务','这台设备有哪些现场任务？','查看当前工位的未完成工序'],
    readiness:['本机备料','这台设备有哪些备料缺口？','核对当前工位的工序需求与库存']
  };
  return actions.map(a=>{
    const fields=byStation?.[a.id];
    return fields?{...a,label:fields[0],prompt:fields[1],description:fields[2]}:a;
  });
}

function prompt(action,compact=false){
  return `<button type="button" data-prompt="${esc(action.prompt)}" data-kind="${action.id}">${compact?esc(action.label):
    '<i>'+icon(action.icon)+'</i><span><b>'+esc(action.label)+'</b><small>'+esc(action.description)+'</small></span>'+icon('arrow')}</button>`;
}

export function intro(c,prefs,anchor,temporary,all,training){
  const actions=all?c.actions:suggested(c.actions,{view:c.view,pins:prefs.pins,anchor});
  return `<div class="ask-start"><h3>${anchor.objectCode?esc(anchor.objectCode)+'，先核对哪一项？':'想先核对什么？'}</h3>
    <p>按账号授权范围查询，结果可回到原记录核实。</p></div>
    <div class="ai-section"><b>${all?'全部动作':'常用动作'}</b>
    ${c.actions.length>actions.length||all?'<button type="button" data-all>'+(all?'收起':'全部动作')+icon('chevron')+'</button>':''}</div>
    <div class="ask-questions">${contextual(actions,anchor).map(a=>prompt(a)).join('')}</div>
    ${training?'<p class="ai-muted">体验身份仅使用临时会话。</p>':
      '<label class="ai-temp"><input type="checkbox" data-temp '+(temporary?'checked':'')+'>临时会话，结束后不保存</label>'}`;
}

export function follow(c,prefs,anchor,action,all){
  const actions=all?c.actions:suggested(c.actions,{view:c.view,anchor,last:action,limit:2,pins:prefs.pins});
  if(!all&&action==='transfers'&&c.actions.some(a=>a.id==='transfers')){
    actions.splice(0,1,{id:'transfers',prompt:'哪些批次待交接？',label:'查看待交接批次'});
  }
  return `<div class="ask-follow">${contextual(actions,anchor).map(a=>prompt(a,true)).join('')}
    ${actions.length<c.actions.length||all?'<button type="button" data-all>'+icon('grid')+(all?'收起':'常用')+'</button>':''}</div>`;
}

const bubble=q=>'<div class="ask-question">'+esc(q)+'</div>';
function inert(t,i,zone){
  // History contains display data only. Never revive actions from saved content.
  return `<div class="ai-past">${bubble(t.question)}
    <div class="ai-section"><span>历史快照 · ${time(t.recordedAt,zone)}</span>
    <button type="button" data-requery="${i}">${icon('reset')}重新查询</button></div>
    ${resultCard({...t.answer,links:[]}).replace('class="ask-card"','class="ai-snapshot"')}</div>`;
}

export function conversation(turns,live,zone,busyQuestion){
  const previous=busyQuestion?turns:turns.slice(0,-1);
  const past=previous.length?`<details class="ai-earlier"><summary>查看上文 · ${previous.length} 轮${icon('chevron')}</summary>
    ${previous.map((t,i)=>inert(t,i,zone)).join('')}</details>`:'';
  if(busyQuestion)return past+bubble(busyQuestion)+'<div class="ask-loading">'+icon('clock')+'正在核对记录…</div>';
  const last=turns.at(-1);
  if(!live)return past+inert(last,turns.length-1,zone);
  let card;
  if(live.plan?.edit||live.plan?.modified)card='<article class="ask-card"><div class="da-report">'+planBody(live)+'</div></article>';
  else if(live.report||live.plan||live.review){
    const body=live.report?reportBody(live):'<div class="da-report">'+(live.plan?planBody(live):reviewBody(live))+'</div>';
    card=resultCard({...live,rows:[],links:[]}).replace('</article>',()=>body+'</article>');
  }else card=resultCard(live);
  return past+bubble(last.question)+card;
}

export function draftFields(link){
  const {due,items:[item]}=link.values;
  if(!item.productId||item.quantity&&due)return '';
  return `<div class="ai-fields"><label>数量（件）<input type="number" data-qty min="1" max="10000000" inputmode="numeric" value="${esc(item.quantity||'')}" placeholder="在表单补充"></label>
    <label>要求交期<input type="date" data-due value="${esc(due)}"></label></div>`;
}

const groupDay=(seconds,zone)=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(seconds*1000);
export function historyFrame(){
  return `<div class="ai-section"><b>我的会话</b><button type="button" data-back>${icon('undo')}返回对话</button></div>
    <div class="ai-filter"><label class="ai-search">${icon('search')}<input type="search" data-search maxlength="120" aria-label="搜索我的会话" placeholder="搜索标题、编号或提问"></label>
    <input type="date" data-day title="按最后提问日期筛选" aria-label="按最后提问日期筛选"></div>
    <div class="ai-list" aria-live="polite"></div>`;
}

export function historyList({items,more,term,day},zone){
  const today=groupDay(Date.now()/1000,zone);
  let label='';
  if(!items.length)return '<p class="ai-empty">'+(term||day?'没有匹配的会话。':'暂无保存的会话。')+'</p>';
  return items.map(item=>{
    const ago=(Date.parse(today)-Date.parse(groupDay(item.updatedAt,zone)))/86400000;
    const group=ago===0?'今天':ago===1?'昨天':'更早';
    const heading=label!==group?'<h3>'+group+'</h3>':'';
    label=group;
    return heading+`<div class="ai-thread" data-id="${esc(item.id)}">
      <button type="button" data-thread><b>${esc(item.title)}</b><small>${esc([item.anchor?.objectCode,time(item.updatedAt,zone,ago===0)].filter(Boolean).join(' · '))}</small></button>
      ${control('rename','edit','重命名')}${control('remove','trash','删除会话')}</div>`;
  }).join('')+(more?'<button type="button" data-more>加载更多</button>':'');
}
