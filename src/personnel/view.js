import {escapeHtml as esc} from '../components/html.js';
import {icon,editorActions} from '../surfaces.js';
import {field,card,activityLog,summary} from '../detail-cards.js';
import {option,tag,empty,dateTime} from '../engineering/ui.js';
import {workspaceHeader} from '../workbench.js';
import {rights,roleById,grantsFor} from '../services/access.js';
import {byPerson,canWork,nextCode,staffRoles,stationPerson,stationsOf,workshopName} from './directory.js';

const symbols={owner:'chart',reviewer:'shield',technician:'process',lead:'shop',planner:'calendar',
  operator:'machine',quality:'clipboard',metrology:'sliders',keeper:'layers',admin:'user'};
const kind=role=>['quality','metrology'].includes(role)?'quality':['technician','reviewer'].includes(role)?'tech':
  ['lead','operator'].includes(role)?'floor':'office';
const badge=id=>`<span class="pm-badge" data-group="${kind(id)}">${roleById(id).label}</span>`;
const badges=roles=>`<span class="pm-badges">${roles.map(badge).join('')}</span>`;
export const avatar=p=>`<span class="pm-avatar" data-group="${kind(p.roles[0])}" aria-hidden="true">${p.id==='admin'?icon('user'):esc(Array.from(p.name)[0])}</span>`;
const personLabel=p=>`<span class="pm-who">${avatar(p)}<span><b>${esc(p.name)}</b><small>${esc(p.code)}</small></span></span>`;
const state=p=>`<span class="pm-state" data-enabled="${p.active}">${p.active?'启用':'已停用'}</span>`;
const matches=(term,...fields)=>fields.join(' ').toLowerCase().includes(term.trim().toLowerCase());
const groups=[
  ['订单与履约',['orders.plan','deliveries.create','changes.manage']],
  ['技术与资料',['drawings.receive','products.edit','versions.review','versions.publish','documents.read','documents.download']],
  ['制造资源',['resources.edit','assets.edit','gauges.calibrate']],
  ['生产与质量',['tasks.report','quality.decide','layout.edit']],
  ['系统管理',['people.manage','demo.reset']]
];
function permissionList(grants){
  return `<div class="pm-grants"><p>业务数据浏览</p>${groups.map(([title,keys])=>{
    const actions=keys.filter(k=>grants.includes(k));
    return actions.length?`<div><span>${title}</span><b>${actions.map(k=>'<span>'+rights[k]+'</span>').join('')}</b></div>`:'';
  }).join('')}</div>`;
}
const countGrants=grants=>grants.length?grants.length+' 项操作':'仅浏览';
const roleSummary=roles=>roles.map(id=>roleById(id).label).join('、');
const aliases={owner:'老板',reviewer:'技术主管 审核员',technician:'编程员',planner:'跟单员 排产员',lead:'班组长',
  operator:'操作员 调机员',quality:'检验员',metrology:'校准员',keeper:'仓管员'};
const keywords=roles=>roles.map(id=>aliases[id]).join(' ');
const rolesOf=(roles)=>`<div class="pm-roles">${roles.map(id=>`<div>${badge(id)}<span>${roleById(id).description}</span></div>`).join('')}</div>`;
const ownerInfo=p=>p?personLabel(p):tag('未分配','warn');
const findStations=(directory,machines,id)=>stationsOf(directory,machines,id).map(m=>m.id).sort();
const sortedStations=machines=>[...machines].sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));

function memberList(directory,machines,members,view){
  const filtered=members.filter(p=>(!view.role||p.roles.includes(view.role))&&
    (!view.status||view.status==='multi'&&p.roles.length>1||view.status===(p.active?'active':'inactive'))&&
    matches(view.query,p.name,p.code,roleSummary(p.roles),keywords(p.roles),...findStations(directory,machines,p.id)));
  const statusOptions=[['','全部人员'],['active','已启用'],['inactive','已停用'],['multi','兼任多岗']];
  const filters=`<div class="pm-filters">
    <label>${icon('search')}<input type="search" id="people-query" aria-label="搜索人员" autocomplete="off" placeholder="搜索姓名、工号、角色或工位" value="${esc(view.query)}"></label>
    <select id="people-role" aria-label="按角色筛选">${option('','全部角色',view.role)}${staffRoles.map(r=>option(r.id,r.label,view.role)).join('')}</select>
    <select id="people-status" aria-label="按人员状态筛选">${statusOptions.map(([id,name])=>option(id,name,view.status)).join('')}</select>
    <small aria-live="polite">共 ${filtered.length} 人</small>
  </div>`;
  const list=filtered.map(p=>{
    const stations=findStations(directory,machines,p.id);
    return `<tr data-member="${p.id}" data-current="${view.person===p.id}">
      <td><button type="button" class="pm-name" data-action="people-detail" data-id="${p.id}" aria-pressed="${view.person===p.id}">${personLabel(p)}</button></td>
      <td>${badges(p.roles)}</td>
      <td class="pm-stations">${stations.length?stations.map(esc).join('、'):canWork(p)?'待分配':''}</td>
      <td>${state(p)}</td>
      <td><button type="button" class="ui-link pm-detail" data-action="people-detail" data-id="${p.id}" aria-label="查看${esc(p.name)}详情">查看${icon('arrow')}</button></td>
    </tr>`;
  }).join('');
  return filters+(list?`<table class="pm-table" aria-label="人员名册"><thead><tr><th>姓名 / 工号</th><th>所任角色</th><th>负责工位</th><th>账号状态</th><th>操作</th></tr></thead><tbody>${list}</tbody></table>`:
    `<div class="pm-empty">${empty('没有符合条件的人员')}<button class="ui-secondary" data-action="people-clear">清除筛选</button></div>`);
}

function roleList(members,view){
  return `<div class="pm-presets">${staffRoles.map(role=>{
    const count=members.filter(p=>p.active&&p.roles.includes(role.id)).length;
    return `<button data-action="people-template" data-id="${role.id}" aria-pressed="${view.template===role.id}">
      <span class="pm-role-top"><span class="pm-avatar" data-group="${kind(role.id)}">${icon(symbols[role.id])}</span><b>${role.label}</b>${icon('arrow')}</span>
      <span>${role.description}</span><small>${count} 人在岗<span>${countGrants(role.grants)}</span></small></button>`;
  }).join('')}</div>`;
}

function stationList(directory,machines){
  return machines.length?`<div class="pm-positions">${sortedStations(machines).map(m=>{
    const owner=stationPerson(directory,m);
    return `<div class="pm-position">
      <span class="pm-who"><span class="pm-avatar">${icon(m.kind==='qc'?'clipboard':'machine')}</span>
      <span><b>${esc(m.id)}</b><small>${esc(m.name)}</small></span></span>
      ${ownerInfo(owner)}
      <button class="ui-secondary" data-action="people-assign" data-id="${esc(m.id)}">${owner?'调整负责人':'分配负责人'}</button>
    </div>`;
  }).join('')}</div>`:empty('请先在车间布局中添加工位。');
}

export function peopleView({directory,machines,view}){
  const members=directory.people.filter(p=>p.id!=='admin');
  const active=members.filter(p=>p.active);
  const tabs=[['members','人员名册',members.length,'users'],['roles','预置角色',staffRoles.length,'shield'],['stations','工位分配',machines.length,'machine']];
  return workspaceHeader({back:'返回'+view.backLabel,action:'people-back',caption:'企业管理',title:'人员管理',
    visual:`<span class="work-emblem">${icon('users')}</span>`,
    meta:`<p>${workshopName} · ${active.length} 人在岗 · ${active.filter(p=>p.roles.length>1).length} 人兼岗</p>`,
    tools:`<div class="work-actions"><button class="ui-primary" data-action="people-add">${icon('plus')}新增人员</button></div>`})+
    `<div class="work-card pm-card">
      <nav aria-label="人员管理视图" class="pm-tabs">${tabs.map(([key,title,n,symbol])=>`<button data-action="people-tab" data-id="${key}" aria-pressed="${view.tab===key}">${icon(symbol)}${title}<small>${n}</small></button>`).join('')}</nav>
      ${view.tab==='members'?memberList(directory,machines,members,view):view.tab==='roles'?roleList(members,view):stationList(directory,machines)}
    </div>`;
}

export function profileCards(directory,machines,person){
  const stations=findStations(directory,machines,person.id);
  const grants=grantsFor(person.roles);
  return card('overview','user',person.name,state(person),
    field('person','工号 / 账号',`<b>${esc(person.code)}</b>`)+
    field('shop','所属车间',`<b>${workshopName}</b>`)+
    (canWork(person)?field('machine','负责工位',`<b>${stations.map(esc).join('、')||'待分配'}</b>`):''),true)+
    card('roles','users','所任角色',summary(person.roles.length+' 个'),rolesOf(person.roles),true)+
    card('grants','shield','有效权限',summary(person.active?countGrants(grants):'已停用'),
      person.active?permissionList(grants):empty('账号已停用，保留原角色配置。'),true);
}

export function peopleDetail({directory,machines,view}){
  if(view.tab==='roles'&&view.template){
    const role=roleById(view.template);
    const members=directory.people.filter(p=>p.active&&p.roles.includes(role.id));
    const people=members.map(p=>`<button data-action="people-link" data-id="${p.id}">${personLabel(p)}${icon('arrow')}</button>`).join('');
    return {id:role.id,title:'角色详情',symbol:'shield',code:role.label,
      body:card('template',symbols[role.id],role.label,summary('系统预置'),`<p>${role.description}</p>`,true)+
        card('permissions','key','角色权限',summary(countGrants(role.grants)),permissionList(role.grants),true)+
        card('members','users','在岗人员',summary(members.length+' 人'),people?`<div class="pm-linked">${people}</div>`:empty('暂无在岗人员'),true),
      footer:`<button class="ui-secondary" data-action="people-by-role" data-id="${role.id}">查看人员名册</button>
        <button class="ui-primary" data-action="people-add" data-id="${role.id}">${icon('plus')}新增人员</button>`};
  }
  const p=byPerson(directory,view.person);
  if(view.tab!=='members'||!p||p.id==='admin')return null;
  const history=directory.events.filter(e=>e.people.includes(p.id)).reverse().map(e=>({...e,time:dateTime(e.at)}));
  return {id:p.id,title:'人员详情',symbol:'user',code:p.code,
    body:profileCards(directory,machines,p)+card('events','history','变更记录',summary(history.length+' 条'),
      history.length?activityLog(history):empty('暂无人员变更记录')),
    footer:`<button class="ui-secondary" data-action="people-status" data-id="${p.id}">${p.active?'停用账号':'启用账号'}</button>
      <button class="ui-primary" data-action="people-edit" data-id="${p.id}">${icon('edit')}编辑人员</button>`};
}

export function personForm({directory,machines},id,preset){
  const existing=byPerson(directory,id);
  const person=existing??{name:'',code:nextCode(directory.people),roles:preset?[preset]:[],active:true};
  const checks=staffRoles.map(role=>`<label class="pm-check">
    <input type="checkbox" name="roles" value="${role.id}" ${person.roles.includes(role.id)?'checked':''}>
    <span>${role.label}</span></label>`).join('');
  const positions=sortedStations(machines).map(m=>{
    const owner=stationPerson(directory,m);
    return `<label class="pm-check"><input type="checkbox" name="stations" value="${esc(m.id)}" ${owner&&owner.id===id?'checked':''}>
      <span>${esc(m.id)}<small>${owner?esc(owner.name)+' · '+esc(owner.code):'未分配'}</small></span></label>`;
  }).join('');
  return `<form id="person-editor" data-id="${esc(id)}">
    <div class="dialog-body">
      <div class="editor-fields"><label>姓名<input name="name" required maxlength="30" value="${esc(person.name)}" placeholder="填写员工姓名" autocomplete="off"></label>
        <label>工号 / 账号<input name="code" required maxlength="20" value="${esc(person.code)}" ${existing?'readonly':''} autocomplete="off"></label></div>
      <div class="pm-factory">${icon('shop')}所属车间<b>${workshopName}</b></div>
      <fieldset><legend>分配角色 <small>可多选</small></legend><div class="pm-choices">${checks}</div></fieldset>
      <div id="pm-rights" aria-live="polite"></div>
      <fieldset id="pm-station-fields" ${canWork(person)?'':'hidden disabled'} data-active="${person.active}">
        <legend>负责工位 <small>可多选，变更负责人需确认</small></legend>
        <div class="pm-choices">${positions||'暂无可分配工位'}</div>
      </fieldset>
    </div>${editorActions(existing?'保存修改':'新增人员')}
  </form>`;
}
export function updatePermissions(form){
  const roles=new FormData(form).getAll('roles');
  const grants=grantsFor(roles);
  const positions=form.querySelector('#pm-station-fields');
  positions.disabled=positions.hidden=positions.dataset.active!=='true'||!roles.includes('operator');
  const box=form.querySelector('#pm-rights');
  const open=box.querySelector('details')?.open;
  box.innerHTML=roles.length?`<details ${open?'open':''}><summary>合并权限 · ${roles.length} 个角色 · ${countGrants(grants)}</summary>${permissionList(grants)}</details>`:'请选择至少一个角色';
}
export function stationForm(directory,machine){
  const owner=stationPerson(directory,machine);
  return `<form id="station-editor" data-id="${esc(machine.id)}"><div class="dialog-body">
    <div class="pm-factory">${icon('machine')}${esc(machine.id)}<b>${esc(machine.name)}</b></div>
    <label>工位负责人<select name="person">${option('','暂不分配',owner?.id??'')}
      ${directory.people.filter(canWork).map(p=>option(p.id,p.name+' · '+p.code,owner?.id)).join('')}</select></label>
    <p class="muted">任务中已登记的执行人保持不变。换人请在现场任务中办理交接。</p>
    </div>${editorActions('保存分配')}</form>`;
}

export function accountPicker(directory,profile){
  return `<form id="account-picker"><div class="dialog-body">
    <div class="pm-hint">本机开发环境 · 切换后按该员工的权限预览。</div>
    <input type="search" id="account-query" aria-label="搜索账号" autocomplete="off" placeholder="搜索姓名、工号或角色">
    <div class="pm-linked" id="account-options">${[...directory.people].sort((a,b)=>(b.id==='admin')-(a.id==='admin')).filter(p=>p.active).map(p=>
      `<button type="button" data-action="account-use" data-id="${p.id}" data-alias="${keywords(p.roles)}" ${p.id===profile.id?'disabled':''}>
        ${personLabel(p)}<span>${roleSummary(p.roles)}</span>${p.id===profile.id?tag('当前账号','info'):icon('arrow')}</button>`).join('')}
      <p class="muted" hidden>没有匹配的启用账号</p></div></div></form>`;
}
export function accountMenu(profile){
  const admin=profile.id==='admin';
  const top=profile.id?`${personLabel({id:profile.id,roles:profile.roleIds,name:profile.name,code:profile.code})}
    ${tag(admin?'本机开发':'账号预览',admin?'muted':'info')}`:tag('账号不可用','warn');
  const entry=(action,symbol,title)=>`<button data-action="${action}">${icon(symbol)}${title}${icon('arrow')}</button>`;
  return `<div class="pm-current">${top}</div>
    ${profile.id?entry('account-info','user','个人信息'):''}
    ${admin?entry('people-open','users','人员管理'):entry('account-admin','undo','返回管理员')}
    <hr>${entry('account-switch','switchUser','切换账号')}${entry('account-data','layers','数据与示例')}`;
}
