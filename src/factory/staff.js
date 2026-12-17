import {bar,btn,check,choices,confirm,data,esc,fields,filter,find,group,hint,input,items,link,lookup,match,primary,row,section,select,stationTypes,table,tag,text,title,tools,when} from './ui.js';
import {rights} from '../services/access.js';

const roleName=(d,k)=>lookup(d.roles,k)?.label||'管理员';
const roleList=(d,p)=>p.roles.map(k=>roleName(d,k));
const scope=(d,p)=>p.stationIds===null?'全部工位':p.stationIds.map(id=>lookup(d.stations,id)?.code).filter(Boolean).join('、')||'无工位';
const status=p=>tag(p.active?'启用':'已停用',p.active?'ok':'neutral');
const grants={...rights,'orders.read':'查看订单','orders.detail':'订单明细','products.read':'查看产品','stations.read':'查看工位','tasks.read':'查看任务','versions.read':'工艺版本','engineering.read':'工程资料','packages.read':'生产资料包','setups.read':'装夹方案','manifests.read':'工程清单','resources.read':'资源台账','snapshots.read':'使用追溯','models.read':'模型版本','tasks.assign':'任务分派','audit.read':'操作记录'};
export function staff(ctx){
  const {d,s}=ctx;
  const visible=d.people.filter(p=>(!s.filter||p.roles.includes(s.filter))&&match(s.q,p.name,p.code,p.login,...roleList(d,p)));
  const count=d.people.filter(p=>p.active).length;
  const p=lookup(d.people,s.id);
  return {
    body:title('users','人员与权限',`${count} 人启用 · ${d.people.filter(p=>p.roles.length>1).length} 人兼岗 · ${d.roles.length} 个预置岗位`,
      bar(btn('view','工位管理','stations','layout'),primary('person.save','新增人员')))+
      tools(find(s.q,'搜索姓名、工号或账号'),filter('岗位',[['','全部岗位'],...items(d.roles,r=>r.label),['admin','管理员']],s.filter))+
      table(['人员 / 工号','登录账号','岗位','工位权限','状态'],visible.map(p=>[p.id,text(p.name,p.code),esc(p.login),
        roleList(d,p).map(n=>tag(n,'info')).join(' '),esc(scope(d,p)),status(p)]),s.id,'没有符合条件的人员'),
    drawer:p&&{title:'人员详情',ref:p.code,symbol:'user',body:section('user',p.name,p.active?'启用':'已停用',row('登录账号',p.login)+row('岗位',roleList(d,p).join('、'))+row('工位权限',scope(d,p)))+
      section('shop','默认负责工位','',d.stations.filter(st=>st.ownerId===p.id).map(st=>row(st.code,st.name)).join('')||hint('未分配默认工位'))+
      section('shield','岗位权限','',p.roles.map(id=>group(roleName(d,id),'','',
        hint(id==='admin'?'管理本车间的人员和全部业务。':lookup(d.roles,id).grants.map(g=>grants[g]||g).join('、')))).join('')),
      actions:!p.roles.includes('admin')?bar(btn('person.status',p.active?'停用账号':'启用账号',p.id),primary('person.save','编辑人员',p.id,'edit')):''}
  };
}
export function stations({d,s,can,p}){
  const visible=d.stations.filter(a=>match(s.q,a.code,a.name,a.owner,stationTypes[a.type]));
  const st=lookup(d.stations,s.id);
  const machine=id=>(d.resources||[]).filter(r=>r.type==='machine').flatMap(r=>r.assets).find(a=>a.active&&a.stationId===id);
  const pending=d.tasks?.filter(t=>t.stationId===s.id&&t.state!=='completed')||[];
  return {
    body:title('shop',p.workshop.name,'工位管理 · '+d.stations.length+' 个工位',
      bar(can('workshop.edit')&&btn('workshop.rename','车间名称','','edit'),btn('view','返回车间','workshop','shop'),can('layout.edit')&&p.stationIds===null&&primary('station.save','新增工位')))+
      tools(find(s.q,'搜索工位、设备类型或负责人'))+
      table(['工位 / 名称','类型','默认负责人','绑定设备','布局坐标','状态'],visible.map(a=>[a.id,text(a.code,a.name),esc(stationTypes[a.type]),esc(a.owner||'未分配'),esc(machine(a.id)?.code||'—'),a.x+' , '+a.z, status(a)]),s.id,'暂无工位','按车间实际位置添加工位，然后在资源库绑定设备实物。'),
    drawer:st&&{title:'工位详情',symbol:'machine',ref:st.code,body:
      section('machine',st.name,st.active?'启用':'已停用',row('工位类型',stationTypes[st.type])+row('默认负责人',st.owner||'未分配')+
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
    const all=person?person.stationIds===null:false;
    return fields(person?'编辑人员':'新增人员',kind,
      input('name','姓名',person?.name)+input('code','工号',person?.code,'text','required maxlength="40"')+
      input('login','登录账号',person?.login,'text','required autocomplete="off" minlength="2" maxlength="64" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]*"')+
      input('password',person?'重设密码 · 留空保留原密码':'初始密码 · 10–128 位','','password',(person?'':'required ')+'minlength="10" maxlength="128" autocomplete="new-password"')+
      choices('岗位 · 可多选',d.roles.map(r=>check('roles',r.label,r.id,person?.roles.includes(r.id))).join(''))+
      choices('工位范围',check('all','全部工位（含未来新增）','yes',all)+
        '<div data-stations '+(all?'hidden':'')+'>'+d.stations.filter(st=>st.active).map(st=>check('stations',st.code,st.id,person?.stationIds?.includes(st.id))).join('')+'</div>')+
      hint('未选工位表示无工位权限。账号或授权修改后，员工需要重新登录。'),id,'保存人员',form=>{
        const {name,code,login,password}=data(form),fd=new FormData(form);
        const roles=fd.getAll('roles');
        if(!roles.length)throw Error('请至少选择一个岗位。');
        return {name,code,login,roles,stationIds:fd.has('all')?null:fd.getAll('stations'),...(password?{password}:{})};
      });
  }
  const station=lookup(d.stations,id);
  if(kind==='station.assign'){
    const ops=d.operators.filter(v=>v.stationIds.includes(id));
    return fields('分配工位负责人',kind,select('personId','默认负责人',[['','未分配'],...items(ops)],station.ownerId,true,false)+
      hint('仅列出已授权此工位的操作工。更改默认负责人不会转移在制任务。'),id,'确认分配',form=>({personId:data(form).personId||null}));
  }
  if(kind==='station.save'){
    const slots=[-6,6,0,-9,9].flatMap(x=>[0,-6,6,-3,3,9,-9].map(z=>[x,z]));
    const [x,z]=slots.find(([x,z])=>d.stations.every(st=>!st.active||Math.hypot(st.x-x,st.z-z)>=2))||[0,0];
    return fields(id?'编辑工位':'新增工位',kind,input('code','工位编号',station?.code,'text','required maxlength="40" placeholder="如 MC-101"')+
      input('name','工位名称',station?.name,'text','required maxlength="120" placeholder="立式加工中心"')+
      select('type','设备结构',Object.entries(stationTypes),station?.type)+select('active','启用状态',[['true','启用'],['false','停用']],station?.active??true)+
      input('x','横向 X · 米',station?.x??x,'number','required min="-10.5" max="10.5" step="0.1"')+
      input('z','纵向 Z · 米',station?.z??z,'number','required min="-9.5" max="9.5" step="0.1"')+
      input('angle','朝向 · 度',station?.angle??(x<0?30:-15),'number','required min="-360" max="360" step="1"')+
      hint('以车间中心为原点，坐标用于三维展示。绑定实物请前往资源库。'),id,'保存工位',form=>({...data(form),active:data(form).active==='true'}));
  }
}
