import {pageOf} from './list-pages.js';
import {profile,profileKey} from './type-data.js';
import {bar,btn,check,choices,confirm,data,esc,fields,filter,find,group,hint,icon,input,items,link,lookup,match,primary,row,section,select,stationTypes,table,tag,text,title,tools,when} from './ui.js';
import {rights} from '../services/access.js';
import {areaName,activeAreas} from './areas.js';
import {roomPlan} from './floor-plan.js';

const roleName=(d,k)=>lookup(d.roles,k)?.label||'管理员';
const roleIds=p=>[...new Set([...p.roles,...p.assignments.flatMap(g=>g.roles)])];
const roleList=(d,p)=>roleIds(p).map(k=>roleName(d,k));
const range=(d,ids)=>ids===null?'全部工位':ids.map(id=>lookup(d.stations,id)?.code).filter(Boolean).join('、')||'无工位';
const scope=(d,p)=>p.assignments.length?p.assignments.map(g=>areaName(d,g.areaId)+' · '+range(d,g.stationIds)).join(' / '):
  p.stationIds===null?'全厂 · 全部工位':range(d,p.stationIds);
const status=p=>tag(p.active?'启用':'已停用',p.active?'ok':'neutral');
const grants={...rights,'wallboard.read':'只读生产大屏','workshop.edit':'工厂设置','people.manage':'人员管理','orders.read':'查看订单','orders.detail':'订单明细','products.read':'查看产品','stations.read':'查看工位','tasks.read':'查看任务','versions.read':'工艺版本','engineering.read':'工程资料','packages.read':'生产资料包','setups.read':'装夹方案','manifests.read':'工程清单','resources.read':'资源台账','snapshots.read':'使用追溯','models.read':'模型版本','tasks.assign':'任务分派','audit.read':'操作记录',
  'devices.configure':'管理只读采集','programs.issue':'签发、取件与复核程序','programs.receive':'程序签收与回传',
  'guard.report':'上报监护事件','guard.review':'复核监护事件','guard.configure':'配置监护模板',
  'maintenance.record':'登记设备维保和换刀',
  'guard.operate':'确认监护请求与启停自适应演练','guard.authorize':'管理单机控制许可'};
export function previewRights(d,roles,byArea){
  const assigned=new Set(d.roles.filter(r=>roles.includes(r.id)).flatMap(r=>r.grants));
  return [...assigned].filter(k=>!byArea||!d.factoryRights.includes(k)).sort();
}
function describe(d,effective,area,stationIds){
  if(!effective.length)return hint('暂无有效权限。');
  const restricted=area&&(d.areas.length>1||stationIds!==null)||stationIds?.length===0;
  if(effective.includes('wallboard.read'))return hint(effective.length===1?
    '仅显示生产大屏，不能进入工作台。请为电视单独创建账号。':'大屏专用账号不能兼任其他岗位。');
  const restrictions=[];
  if(restricted&&effective.includes('orders.plan'))restrictions.push('新建订单和保存草稿需要全厂计划权限。');
  if(stationIds!==null&&effective.includes('layout.edit'))restrictions.push('限工位授权不允许修改整间布局。');
  if(effective.includes('documents.read')&&!effective.includes('documents.download'))restrictions.push('可按任务或资料授权预览，不能下载原件。');
  if(area&&d.areas.length>1)restrictions.push('本组岗位仅对该车间授权工位生效。');
  return ['业务操作','查阅权限'].map((label,i)=>{
    const list=effective.filter(k=>Number(k.endsWith('.read')||k==='orders.detail')===i);
    return list.length?`<div class="fx-grants-list"><strong>${label}</strong><span>${list.map(g=>esc(grants[g]||g)).join('、')}</span></div>`:'';
  }).join('')+restrictions.map(hint).join('');
}
function currentRights(d,p){
  if(!p.active)return hint('账号停用中，当前没有有效权限。');
  const groups=p.assignments.length?p.assignments:[p];
  return groups.map(g=>group(g.areaId?areaName(d,g.areaId):'全厂',range(d,g.stationIds),
    tag(g.effective.length+' 项','info'),describe(d,g.effective,!!g.areaId,g.stationIds))).join('');
}
function preview(d,roles,byArea,all){
  return describe(d,previewRights(d,roles,byArea),byArea,all?null:[]);
}
const previewBox=html=>`<div class="fx-effective"><strong>岗位权限预览</strong><div data-effective aria-live="polite">${html}</div></div>`;
export function staff(ctx){
  const {d,s}=ctx;
  const visible=d.people.filter(p=>(!s.filter||roleIds(p).includes(s.filter))&&match(s.q,p.name,p.code,p.login,scope(d,p),...roleList(d,p)));
  const page=pageOf(ctx,visible);
  const count=d.people.filter(p=>p.active).length;
  const p=lookup(d.people,s.id);
  const changes=p&&d.changes?.filter(e=>e.id===p.id&&e.kind.startsWith('person.'));
  return {
    body:page.wrap(title('users','人员与权限',`${count} 人启用 · ${d.people.filter(p=>roleIds(p).length>1).length} 人兼岗 · ${d.roles.length} 个预置岗位`,
      primary('person.save','新增人员'))+
      tools(find(s.q,'搜索姓名、工号、账号或车间'),filter('岗位',[['','全部岗位'],...items(d.roles,r=>r.label),['admin','管理员']],s.filter)),
      table(['人员 / 工号','登录账号','岗位','车间及工位','状态'],page.items.map(p=>[p.id,text(p.name,p.code),esc(p.login),
        roleList(d,p).map(n=>tag(n,'info')).join(' '),esc(scope(d,p)),status(p)]),s.id,'没有符合条件的人员')),
    drawer:p&&{title:'人员详情',ref:p.code,symbol:'user',body:section('user',p.name,p.active?'启用':'已停用',row('登录账号',p.login)+
      (p.assignments.length?p.assignments.map(g=>group(areaName(d,g.areaId),range(d,g.stationIds),'',
        bar(...g.roles.map(k=>tag(roleName(d,k),'info'))))).join(''):row('岗位',roleList(d,p).join('、'))+row('授权范围',scope(d,p))))+
      section('shop','默认负责工位','',d.stations.filter(st=>st.ownerId===p.id).map(st=>row(st.code,st.name)).join('')||hint('未分配默认工位'))+
      section('shield','有效权限','按授权范围',currentRights(d,p))+
      (changes?section('history','授权与账号记录',changes.length+' 条',hint('来自最近 100 笔业务操作。')+
         changes.map(e=>group(e.actor,when(e.at),tag('#'+e.revision),hint(e.description))).join(''),false):''),
      actions:!p.roles.includes('admin')?bar(btn('person.status',p.active?'停用账号':'启用账号',p.id),primary('person.save','编辑人员',p.id,'edit')):''}
  };
}

function permissions(d,person){
  const areas=activeAreas(d);
  const all=person?.stationIds===null&&!person.assignments.length;
  const legacy=person&&!person.assignments.length&&person.stationIds?.length===0;
  const roles=(selected,name='roles')=>d.roles.map(r=>check(name,r.label,r.id,selected?.includes(r.id))).join('');
  const options=[['area','按车间授权'],['factory','全厂统一授权（含未来车间）']];
  if(legacy)options.push(['none','保留原岗位，不分配工位']);
  const blocks=areas.map(a=>{
    const stations=d.stations.filter(st=>st.areaId===a.id&&st.active);
    const grant=person?.assignments.find(g=>g.areaId===a.id);
    const previous=stations.filter(st=>person?.stationIds?.includes(st.id)).map(st=>st.id);
    const enabled=Boolean(grant||previous.length||areas.length===1);
    const whole=grant?.stationIds===null||(!stations.length&&!grant);
    return `<section class="fx-grant" data-access="${a.id}">
      <header>${check('areas',a.name,a.id,enabled)}${tag(a.code)}</header>
      <div data-permissions ${enabled?'':'hidden'}>
      ${choices('岗位 · 可多选',roles(grant?.roles||(previous.length?person.roles:[])))}
      ${choices('工位范围',check('all','车间全部工位（含未来新增）','yes',whole)+
        '<div data-stations '+(whole?'hidden':'')+'>'+stations.map(st=>check('stations',st.code,st.id,(grant?.stationIds||previous).includes(st.id))).join('')+'</div>')}
      ${previewBox(preview(d,grant?.roles||(previous.length?person.roles:[]),true,whole))}
      </div></section>`;
  }).join('');
  return select('accessMode','授权方式',options,all?'factory':legacy?'none':'area',true)+
    `<div class="fx-wide" data-by-area ${all||legacy?'hidden':''}>${hint('按车间设置岗位和工位。登录后可同时查看获授权的业务，操作权限按目标工位核对。')}${blocks}</div>
    <div class="fx-wide" data-by-factory ${all||legacy?'':'hidden'}>${choices('全厂岗位 · 可多选',roles(person?.roles,'globalRoles'))}
    ${hint('全厂授权涵盖所有车间及后续新增的车间。适用于经营负责人、跨车间计划员等岗位。')}
    ${previewBox(preview(d,person?.roles||[],false,all))}</div>`+
    hint('修改人员或授权后，该员工需要重新登录。');
}
export function changeDirectory(el,dialog,d){
  const grant=el.closest('[data-access]');
  if(el.name==='accessMode'){
    dialog.querySelector('[data-by-area]').hidden=el.value!=='area';
    dialog.querySelector('[data-by-factory]').hidden=el.value==='area';
  }
  if(grant&&el.name==='all')grant.querySelector('[data-stations]').hidden=el.checked;
  if(grant&&el.name==='areas')grant.querySelector('[data-permissions]').hidden=!el.checked;
  if(['roles','globalRoles','all','accessMode'].includes(el.name)){
    const container=grant||dialog.querySelector('[data-by-factory]');
    if(el.checked&&['roles','globalRoles'].includes(el.name)){
      for(const other of container.querySelectorAll('input[name=roles],input[name=globalRoles]')){
        if(el!==other&&(el.value==='display'||other.value==='display'))other.checked=false;
      }
    }
    const roles=[...container.querySelectorAll('input[name=roles]:checked,input[name=globalRoles]:checked')].map(el=>el.value);
    const all=grant?grant.querySelector('[name=all]').checked:dialog.querySelector('[name=accessMode]').value==='factory';
    container.querySelector('[data-effective]').innerHTML=preview(d,roles,!!grant,all);
  }
}
function readPerson(form){
  const {name,code,login,password,accessMode}=data(form);
  const record={name,code,login,...(password?{password}:{})};
  if(accessMode!=='area'){
    const roles=new FormData(form).getAll('globalRoles');
    if(!roles.length)throw Error('请至少选择一个岗位。');
    return {...record,roles,stationIds:accessMode==='none'?[]:null};
  }
  const assignments=[];
  for(const group of form.querySelectorAll('[data-access]')){
    const read=name=>[...group.querySelectorAll(`input[name="${name}"]:checked`)].map(el=>el.value);
    if(!read('areas').length)continue;
    const roles=read('roles'),stationIds=read('all').length?null:read('stations');
    const label=group.querySelector('header label').textContent.trim();
    if(!roles.length)throw Error(label+' 请至少选择一个岗位。');
    if(stationIds?.length===0)throw Error(label+' 请选择工位，或勾选车间全部工位。');
    assignments.push({areaId:group.dataset.access,roles,stationIds});
  }
  if(!assignments.length)throw Error('请至少选择一个车间。');
  const assignedRoles=new Set(assignments.flatMap(a=>a.roles));
  if(assignedRoles.has('display')&&assignedRoles.size>1)throw Error('大屏专用账号在所有车间均只能选择大屏专用岗位。');
  return {...record,assignments};
}
function usageReport(report){
  if(!report)return '';
  const {attempts,mode,day,perMinute,daily}=report;
  const count=(match={})=>attempts.reduce((n,a)=>n+(Object.keys(match).every(k=>a[k]===match[k])?a.count:0),0);
  const state=mode==='off'?'仅本地规则，模型调用已关闭':mode==='intranet'?'按需使用内网模型':'按需使用 DeepSeek';
  return `<section class="fx-heading fx-usage" aria-label="助手调用统计">
    <div><b>${state}</b>${hint(day+' · UTC 统计日 · 全厂 '+count()+' / '+daily+' 次 · 每人每分钟最多 '+perMinute+' 次')}</div>
    ${bar(tag('内网 '+count({mode:'intranet'})),tag('DeepSeek '+count({mode:'deepseek'})),
      tag('已查证 '+count({status:'verified'}),'ok'),tag('已降级 '+count({status:'unavailable'}),'warn'),
      tag('已拒绝 '+count({status:'rejected'})),tag('未完成 '+count({status:'pending'})))}
    ${hint('仅统计进入模型流程的尝试，含未成功连接的请求。规则查询和额度拒绝不计入。')}
  </section>`;
}
export function audit(ctx){
  const {d,s}=ctx;
  const page=ctx.auditPage||pageOf(ctx,d.changes.filter(e=>match(s.q,e.actor,e.description)),e=>String(e.revision));
  const status=page.error?hint(page.error)+link('retry-audit','重新加载'):page.loading?hint('正在查找操作记录…'):
    page.items.length?'':hint('暂无记录');
  return {body:page.wrap(title('history','操作记录','按提交顺序展示业务操作，最新记录在前',
      bar(btn('assistant-usage',d.modelUsage?'刷新统计':'助手调用统计','', 'history'),d.modelUsage&&link('assistant-hide','收起统计')))+
    usageReport(d.modelUsage)+tools(find(s.q,'搜索操作人或记录内容').replace('data-search','data-search maxlength="120"')),
    `<div class="table-wrap"><table><thead><tr><th>修订</th><th>时间</th><th>操作人</th><th>业务记录</th></tr></thead><tbody>${page.items.map(e=>
      `<tr data-id="${e.revision}"><td>#${e.revision}</td><td>${when(e.at)}</td><td>${esc(e.actor)}</td><td>${esc(e.description)}</td></tr>`).join('')}</tbody></table>${status}</div>`)};
}
export function directoryForm({d,p},kind,id){
  if(kind==='password')return fields('修改密码',kind,
    input('previous','当前密码','','password','required autocomplete="current-password"',true)+
    input('password','新密码 · 10–128 位','','password','required minlength="10" maxlength="128" autocomplete="new-password"',true)+
    input('repeat','确认新密码','','password','required autocomplete="new-password"',true)+
    hint('修改后所有设备都将退出，请使用新密码重新登录。'),'','修改并退出',form=>{
      const {previous,password,repeat}=data(form);
      if(password!==repeat)throw Error('两次输入的新密码不一致。');
      return {previous,password};
    });
  if(kind==='workshop.rename')return fields('修改车间名称',kind,input('name','车间名称',p.workshop.name,'text','required maxlength="120"',true));
  const person=lookup(d.people,id);
  if(kind==='person.status')return confirm(person.active?'停用账号':'启用账号',kind,id,'确认',
    person.active?`停用 ${person.name} 后所有登录会话会失效，默认工位分配将被移除。在制任务须先交接。`:'恢复 '+person.name+' 登录和原有岗位权限。',{active:!person.active});
  if(kind==='person.save'){
    return fields(person?'编辑人员':'新增人员',kind,
      input('name','姓名',person?.name)+input('code','工号',person?.code,'text','required maxlength="40"')+
      input('login','登录账号',person?.login,'text','required autocomplete="off" minlength="2" maxlength="64" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]*"')+
      input('password',person?'重设密码 · 留空保留原密码':'初始密码 · 10–128 位','','password',(person?'':'required ')+'minlength="10" maxlength="128" autocomplete="new-password"')+
      permissions(d,person),id,'保存人员',readPerson);
  }
  const station=lookup(d.stations,id);
  if(kind==='station.assign'){
    const ops=d.operators.filter(v=>v.stationIds.includes(id));
    return fields('分配工位负责人',kind,select('personId','默认负责人',[['','未分配'],...items(ops)],station.ownerId,true,false)+
      hint('仅列出有此工位作业权限的人员。更改默认负责人不会转移在制任务。'),id,'确认分配',form=>({personId:data(form).personId||null}));
  }
  if(kind==='station.save'&&station){
    const {areaId,x,z,angle,active}=station;
    const plan=roomPlan(d,areaId);
    const profiles=d.typeCatalog?.stations.filter(t=>t.active||t.id===profileKey(station));
    const maxX=plan?.revision?plan.room.width/2:10.5,maxZ=plan?.revision?plan.room.depth/2:9.5;
    // Active stations move only on the plan. On reactivation the old footprint may be occupied.
    const placement=active?'':input('x','横向 X · 米',x,'number',`required min="-${maxX}" max="${maxX}" step="any"`)+
      input('z','纵向 Z · 米',z,'number',`required min="-${maxZ}" max="${maxZ}" step="any"`)+
      input('angle','朝向 · 度',angle,'number','required min="-360" max="360" step="1"');
    return fields('编辑工位',kind,hint('所属车间 · '+areaName(d,areaId))+
      input('code','工位编号',station.code,'text','required maxlength="40"')+
      input('name','工位名称',station.name,'text','required maxlength="120"')+
      (profiles?select('stationProfileId','工位类型',profiles.map(t=>[t.id,t.name+(t.active?'':'（已停用）')]),profileKey(station)):
        select('type','工位类型',Object.entries(stationTypes),station.type))+
      select('active','启用状态',[['true','启用'],['false','停用']],active)+placement+
      hint(active?'在布局中调整坐标和朝向。更改类型前，请先处理工艺引用、未完成任务和已安装设备。':
        '启用前请核对原位置是否仍可使用。'),id,'保存工位',form=>{
        const values=data(form);
        if(profiles)values.type=values.stationProfileId===profileKey(station)?station.type:profile(d,values.stationProfileId).family;
        return {x,z,angle,...values,active:values.active==='true'};
      });
  }
}
