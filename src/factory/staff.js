import {bar,btn,check,choices,confirm,data,esc,fields,filter,find,group,hint,input,items,link,lookup,match,primary,row,section,select,stationTypes,table,tag,text,title,tools,when} from './ui.js';
import {rights} from '../services/access.js';
import {areaFilter,areaName,activeAreas,currentArea,areaLabel,isPlant} from './areas.js';

const roleName=(d,k)=>lookup(d.roles,k)?.label||'管理员';
const roleIds=p=>[...new Set([...p.roles,...p.assignments.flatMap(g=>g.roles)])];
const roleList=(d,p)=>roleIds(p).map(k=>roleName(d,k));
const range=(d,ids)=>ids===null?'全部工位':ids.map(id=>lookup(d.stations,id)?.code).filter(Boolean).join('、')||'无工位';
const scope=(d,p)=>p.assignments.length?p.assignments.map(g=>areaName(d,g.areaId)+' · '+range(d,g.stationIds)).join(' / '):
  p.stationIds===null?'全厂 · 全部工位':range(d,p.stationIds);
const status=p=>tag(p.active?'启用':'已停用',p.active?'ok':'neutral');
const grants={...rights,'orders.read':'查看订单','orders.detail':'订单明细','products.read':'查看产品','stations.read':'查看工位','tasks.read':'查看任务','versions.read':'工艺版本','engineering.read':'工程资料','packages.read':'生产资料包','setups.read':'装夹方案','manifests.read':'工程清单','resources.read':'资源台账','snapshots.read':'使用追溯','models.read':'模型版本','tasks.assign':'任务分派','audit.read':'操作记录'};
export function staff(ctx){
  const {d,s}=ctx;
  const visible=d.people.filter(p=>(!s.filter||roleIds(p).includes(s.filter))&&match(s.q,p.name,p.code,p.login,scope(d,p),...roleList(d,p)));
  const count=d.people.filter(p=>p.active).length;
  const p=lookup(d.people,s.id);
  return {
    body:title('users','人员与权限',`${count} 人启用 · ${d.people.filter(p=>roleIds(p).length>1).length} 人兼岗 · ${d.roles.length} 个预置岗位`,
      primary('person.save','新增人员'))+
      tools(find(s.q,'搜索姓名、工号、账号或车间'),filter('岗位',[['','全部岗位'],...items(d.roles,r=>r.label),['admin','管理员']],s.filter))+
      table(['人员 / 工号','登录账号','岗位','车间及工位','状态'],visible.map(p=>[p.id,text(p.name,p.code),esc(p.login),
        roleList(d,p).map(n=>tag(n,'info')).join(' '),esc(scope(d,p)),status(p)]),s.id,'没有符合条件的人员'),
    drawer:p&&{title:'人员详情',ref:p.code,symbol:'user',body:section('user',p.name,p.active?'启用':'已停用',row('登录账号',p.login)+
      (p.assignments.length?p.assignments.map(g=>group(areaName(d,g.areaId),range(d,g.stationIds),'',
        bar(...g.roles.map(k=>tag(roleName(d,k),'info'))))).join(''):row('岗位',roleList(d,p).join('、'))+row('授权范围',scope(d,p))))+
      section('shop','默认负责工位','',d.stations.filter(st=>st.ownerId===p.id).map(st=>row(st.code,st.name)).join('')||hint('未分配默认工位'))+
      section('shield','岗位权限','',roleIds(p).map(id=>group(roleName(d,id),'','',
        hint(id==='admin'?'管理全厂人员、车间与业务。':lookup(d.roles,id).grants.map(g=>grants[g]||g).join('、')))).join('')),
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
      </div></section>`;
  }).join('');
  return select('accessMode','授权方式',options,all?'factory':legacy?'none':'area',true)+
    `<div class="fx-wide" data-by-area ${all||legacy?'hidden':''}>${hint('勾选参与的车间，分别设置岗位和工位。跨车间切换后仅使用所在车间的权限。')}${blocks}</div>
    <div class="fx-wide" data-by-factory ${all||legacy?'':'hidden'}>${choices('全厂岗位 · 可多选',roles(person?.roles,'globalRoles'))}
    ${hint('全厂授权涵盖所有车间及后续新增的车间。适用于经营负责人、跨车间计划员等岗位。')}</div>`+
    hint('修改人员或授权后，该员工需要重新登录。');
}
export function changeDirectory(el,dialog){
  const grant=el.closest('[data-access]');
  if(el.name==='accessMode'){
    dialog.querySelector('[data-by-area]').hidden=el.value!=='area';
    dialog.querySelector('[data-by-factory]').hidden=el.value==='area';
  }
  if(grant&&el.name==='all')grant.querySelector('[data-stations]').hidden=el.checked;
  if(grant&&el.name==='areas')grant.querySelector('[data-permissions]').hidden=!el.checked;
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
  return {...record,assignments};
}
export function stations({d,s,can}){
  const visible=d.stations.filter(a=>(!s.areaFilter||s.areaFilter===a.areaId)&&match(s.q,a.code,a.name,a.owner,areaName(d,a.areaId),stationTypes[a.type]));
  const st=lookup(d.stations,s.id);
  const machine=id=>(d.resources||[]).filter(r=>r.type==='machine').flatMap(r=>r.assets).find(a=>a.active&&a.stationId===id);
  const pending=d.tasks?.filter(t=>t.stationId===s.id&&t.state!=='completed')||[];
  return {
    body:title('layout',can('layout.edit')?'工位管理':'工位台账',areaLabel(d)+' · '+visible.length+' 个工位',
      bar(can('layout.edit')&&d.factory.areaFull&&primary('station.save','新增工位')))+
      tools(find(s.q,'搜索工位、设备类型或负责人'),areaFilter(d,s))+
      table(['工位 / 名称','类型','默认负责人','绑定设备','布局坐标','状态'],visible.map(a=>[a.id,text(a.code,a.name),isPlant(d)?text(stationTypes[a.type],areaName(d,a.areaId)):esc(stationTypes[a.type]),esc(a.owner||'未分配'),esc(machine(a.id)?.code||'—'),a.x+' , '+a.z, status(a)]),s.id,'暂无工位','按车间实际位置添加工位，然后在资源库绑定设备实物。'),
    drawer:st&&{title:'工位详情',symbol:'machine',ref:st.code,body:
      section('machine',st.name,st.active?'启用':'已停用',row('所属车间',areaName(d,st.areaId))+row('工位类型',stationTypes[st.type])+row('默认负责人',st.owner||'未分配')+
        row('设备实物',machine(st.id)?.code)+row('坐标 / 朝向',`${st.x} , ${st.z} · ${st.angle}°`)+
        row('采集',st.type==='qc'?'人工工位':'未接入')+bar(st.active&&can('people.manage')&&link('station.assign','分配负责人',st.id),
          st.active&&link('locate','车间定位',st.id)))+
      section('tasks','在制任务',pending.length+' 项',pending.map(t=>group(t.orderNo,t.product+' · '+t.name,
        link('open-task','查看',t.id),row('已报工',t.done+' / '+t.quantity))).join('')||hint('当前无在制任务')),
      actions:bar(can('layout.edit')&&primary('station.save','编辑工位',st.id,'edit'))}
  };
}
export function audit({d,s}){
  const items=d.changes.filter(e=>match(s.q,e.actor,e.description));
  return {body:title('history','操作记录','按提交顺序展示最近 100 笔业务操作')+tools(find(s.q,'搜索操作人或记录内容'))+
    `<div class="table-wrap"><table><thead><tr><th>修订</th><th>时间</th><th>操作人</th><th>业务记录</th></tr></thead><tbody>${items.map(e=>
      `<tr><td>#${e.revision}</td><td>${when(e.at)}</td><td>${esc(e.actor)}</td><td>${esc(e.description)}</td></tr>`).join('')}</tbody></table>${items.length?'':hint('暂无记录')}</div>`};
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
  if(kind==='station.save'){
    const areaId=station?.areaId||currentArea(d)||activeAreas(d)[0].id;
    const slots=[-6,6,0,-9,9].flatMap(x=>[0,-6,6,-3,3,9,-9].map(z=>[x,z]));
    const [x,z]=slots.find(([x,z])=>d.stations.every(st=>st.areaId!==areaId||!st.active||Math.hypot(st.x-x,st.z-z)>=2))||[0,0];
    return fields(id?'编辑工位':'新增工位',kind,(!station&&isPlant(d)?select('areaId','所属车间',items(activeAreas(d)),areaId,true):hint('所属车间 · '+areaName(d,areaId)))+input('code','工位编号',station?.code,'text','required maxlength="40" placeholder="如 MC-101"')+
      input('name','工位名称',station?.name,'text','required maxlength="120" placeholder="立式加工中心"')+
      select('type','设备结构',Object.entries(stationTypes),station?.type)+select('active','启用状态',[['true','启用'],['false','停用']],station?.active??true)+
      input('x','横向 X · 米',station?.x??x,'number','required min="-10.5" max="10.5" step="0.1"')+
      input('z','纵向 Z · 米',station?.z??z,'number','required min="-9.5" max="9.5" step="0.1"')+
      input('angle','朝向 · 度',station?.angle??(x<0?30:-15),'number','required min="-360" max="360" step="1"')+
      hint('以车间中心为原点，坐标用于三维展示。绑定实物请前往资源库。'),id,'保存工位',form=>({...data(form),active:data(form).active==='true'}));
  }
}
