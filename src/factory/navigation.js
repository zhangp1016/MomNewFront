import {training,hasTraining,demoDay,exercise,templateDay} from '../services/site.js';
import {demoClock,practiceLabel} from './exercises.js';
import {areaLabel} from './areas.js';
import {esc,icon,when} from './ui.js';

// All unfiltered administration pages are reached from one disclosure.
export function accountMenu({d,p,s,can}){
  const admin=d.factory.roles.includes('admin');
  const management=admin||can('people.manage')||can('layout.edit');
  const item=(symbol,label,action,view='',note='')=>`<button type="button" data-do="${action}" data-id="${view}"${view&&s.view===view?' aria-current="page"':''}>
    ${icon(symbol)}<span>${label}</span>${note?'<small>'+esc(note)+'</small>':''}</button>`;
  const group=(label,...links)=>links.some(Boolean)?`<div class="fx-menu-group" role="group" aria-label="${label}">
    <div class="fx-menu-heading" aria-hidden="true">${label}</div>${links.filter(Boolean).join('')}</div>`:'';
  const controls=group(admin?'工厂管理':management?'车间管理':'业务查询',
    can('workshop.edit')&&item('building','工厂与车间','plant-settings','settings'),
    can('people.manage')&&item('users','人员与权限','view','staff'),
    can('stations.read')&&item('layout','车间布局','view','stations'),
    d.changes&&item('history','操作记录','view','audit'));
  const active=['stations','staff','audit','settings'].includes(s.view);
  return `<button type="button" data-do="account" title="个人与设置" aria-label="${esc(p.name)}，个人与设置"
      aria-expanded="false" aria-controls="account-options" data-active="${active}">
      ${icon('user')}<span>${esc(p.name)}</span>${icon('chevron')}</button>
    <section class="fx-menu" id="account-options" aria-label="个人与设置" hidden>
      <div class="fx-menu-identity"><strong>${esc(p.name)}</strong><small>${esc([...new Set([d.factory.name,d.factory.factoryWide?'全厂授权':d.factory.multi?'多车间授权':areaLabel(d)])].join(' · '))}</small></div>
      ${demoDay?`<div class="fx-menu-group fx-sample"><b>${esc(practiceLabel())}</b><small data-demo-clock>${demoClock()}</small>
        ${templateDay?item('layers','独立练习 · 新建或继续','exercises'):''}${exercise?item('undo','返回共享体验','shared-training'):''}</div>`:''}
      ${controls}
      ${group('个人设置',!training&&item('spark','AI 助手','assistant-settings'),can('stations.read')&&item('locate','本机首页','terminal'),!training&&item('key','修改密码','password'),training?item('undo','返回本机工厂','switch-factory'):hasTraining&&item('building','进入体验工厂','switch-factory'))}
      <div class="fx-menu-group">${item('reset','刷新数据','refresh','',when(d.asOf))}${item('signout',training?'切换体验身份':'退出账号','exit')}</div>
    </section>`;
}

// The header is re-rendered in place. Resolve the live trigger on every interaction.
export function headerMenus(top){
  const triggers=()=>top.querySelectorAll('[data-do=account],[data-do=work-area]');
  function closeMenus(except,restore=false){
    for(const button of triggers()){
      const menu=top.querySelector('#'+button.getAttribute('aria-controls'));
      if(!menu||menu.hidden||button.contains(except)||menu.contains(except))continue;
      button.setAttribute('aria-expanded','false');
      menu.hidden=true;
      if(restore)button.focus();
      return true;
    }
    return false;
  }
  function toggle(button){
    closeMenus(button);
    const menu=top.querySelector('#'+button.getAttribute('aria-controls'));
    menu.hidden=!menu.hidden;
    button.setAttribute('aria-expanded',String(!menu.hidden));
  }
  document.addEventListener('pointerdown',e=>closeMenus(e.target));
  document.addEventListener('focusin',e=>closeMenus(e.target));
  return {toggle,close:()=>closeMenus(null),escape:()=>closeMenus(null,true)};
}
