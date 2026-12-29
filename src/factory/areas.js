import {exercise} from '../services/site.js';
import {pageOf} from './list-pages.js';
import {bar,btn,confirm,data,esc,fields,find,group,hint,icon,input,items,link,listOptions,lookup,match,primary,row,section,select,table,tag,text,title,tools} from './ui.js';
import {terminal} from './api.js';

export const areaTypes={machining:'机加工',quality:'共享质检',assembly:'装配',support:'辅助生产'};
export const activeAreas=d=>(d.areas||[]).filter(a=>a.active);
export const isPlant=d=>Boolean(d.factory?.factoryWide&&d.factory.multi&&!d.factory.areaId);
export const areaName=(d,id)=>lookup(d.areas,id)?.name||(id?'授权车间':'全厂');
export const currentArea=d=>d.factory?.areaId||(isPlant(d)?null:activeAreas(d)[0]?.id);
export const areaLabel=d=>!d.factory?.factoryWide&&!activeAreas(d).length?'未分配工位':areaName(d,currentArea(d));
export function taskAreaFilter(ctx){
  const {d,s}=ctx;
  const areas=activeAreas(d).filter(a=>canInArea(ctx,a.id,'tasks.read'));
  if(areas.length<2&&!s.areaFilter)return '';
  return `<select data-area-filter aria-label="车间筛选">${listOptions([['','全部车间'],...items(areas)],s.areaFilter)}</select>`;
}
export const stationLabel=(d,st)=>[d.factory.multi&&areaName(d,st.areaId),st.code,st.name].filter(Boolean).join(' · ');
export const placeLabel=(d,asset)=>asset.areaId?areaName(d,asset.areaId):'全厂共享';
const mode=d=>d.factory.handoffMode==='strict'?'严格交接':'简易交接';

// The scene is a local view preference. It never changes the authenticated workspace.
export const areaAccess=(d,id)=>d.factory?.areaAccess?.find(a=>a.areaId===id);
export const canInArea=({d,can},id,right)=>{
  if(!can(right))return false;
  return !d.factory?.areaAccess?.length||!!areaAccess(d,id)?.grants.includes(right);
};
export const canEditAsset=(ctx,asset)=>asset.areaId?canInArea(ctx,asset.areaId,'assets.edit'):
  ctx.d.factory.factoryWide&&ctx.can('assets.edit');
export const fullArea=(d,id)=>areaAccess(d,id)?.full??d.factory?.areaFull;
export const canAt=(ctx,stationId,right)=>canInArea(ctx,lookup(ctx.d.stations,stationId)?.areaId,right);
export const canForSteps=(ctx,steps,right)=>ctx.can(right)&&
  (!ctx.d.factory?.areaAccess?.length||steps.every(t=>canAt(ctx,t.stationId,right)));
export const canForOrder=(ctx,order,right)=>ctx.can(right)&&
  (!ctx.d.factory?.areaAccess?.length||order?.items?.every(l=>l.batches.every(b=>b.tasks.every(t=>canAt(ctx,t.stationId,right)))));
export function homeArea(d,choice){
  const list=activeAreas(d);
  if(list.some(a=>a.id===choice))return choice;
  return d.factory.factoryWide&&list.length>1?null:list[0]?.id||null;
}
// Preserve the existing preference on both original sites. Each practice has its own copy of those IDs.
const key=p=>['minimom.home',exercise,p.workshop.id,p.id].filter(Boolean).join('.');
export function rememberArea(p,id){
  try{localStorage.setItem(key(p),id||'');}catch{/* Optional preference. */}
}
export function restoreArea(d,p,terminal){
  let last;
  try{last=localStorage.getItem(key(p));}catch{/* Private browser. */}
  const selected=activeAreas(d).find(a=>a.id===terminal?.areaId);
  return homeArea(d,selected?.id??last);
}
export function areaPicker(d,choice=null){
  if(activeAreas(d).length<2)return '';
  const entry=(id,label,code,symbol)=>`<button type="button" data-do="scope" data-id="${esc(id)}" aria-pressed="${(choice||'')===id}">
    ${icon(symbol)}<span>${esc(label)}<small>${esc(code)}</small></span>${(choice||'')===id?icon('check'):''}</button>`;
  return `<div class="fx-picker">
    <button type="button" class="fx-scope" data-do="work-area" aria-expanded="false" aria-controls="area-list" title="切换车间视图" aria-label="切换车间视图，当前${esc(choice?areaName(d,choice):'全厂总览')}">
      <span>${esc(choice?areaName(d,choice):'切换车间')}</span>${icon('chevron')}</button>
    <section class="fx-picker-menu" id="area-list" aria-label="车间视图" hidden><b>${esc(d.factory.name)}</b>
      ${d.factory.factoryWide?entry('','全厂总览','各车间生产概况','building'):''}
      ${activeAreas(d).map(a=>entry(a.id,a.name,a.code+' · '+areaTypes[a.type],a.type==='quality'?'shield':'shop')).join('')}
    </section></div>`;
}

// Count and list the same active people. A multi-role employee only shows
// the roles granted in this workshop, including legacy station assignments.
function areaPeople(d,area){
  if(!area.active)return [];
  const stations=d.stations.filter(st=>st.areaId===area.id);
  return d.people.flatMap(person=>{
    if(!person.active)return [];
    const grant=person.assignments.find(g=>g.areaId===area.id);
    if(person.assignments.length&&!grant)return [];
    const ids=grant?grant.stationIds:person.stationIds;
    const codes=ids===null?null:stations.filter(st=>ids.includes(st.id)).map(st=>st.code);
    if(!grant&&codes?.length===0)return [];
    const roles=(grant?.roles||person.roles).map(id=>id==='admin'?'管理员':lookup(d.roles,id)?.label).filter(Boolean);
    return [{person,roles,scope:codes?codes.join('、')||'未分配工位':grant?'车间全部工位':'全厂授权'}];
  });
}

export function settings(ctx){
  const {d,s}=ctx;
  const a=lookup(d.areas,s.id);
  const areas=d.areas.filter(a=>match(s.q,a.code,a.name,areaTypes[a.type]));
  const stations=id=>d.stations.filter(st=>st.areaId===id);
  const people=new Map(d.areas.map(area=>[area.id,areaPeople(d,area)]));
  const active=activeAreas(d).length;
  const current=a&&stations(a.id);
  const assigned=a&&d.people.filter(p=>p.assignments.some(g=>g.areaId===a.id));
  const canRemove=a&&(!a.active||active>1);
  const page=pageOf(ctx,areas);
  return {body:page.wrap(title('building','工厂与车间',d.factory.name+' · '+active+' 个启用车间',bar(
    btn('factory.save','工厂设置','','sliders'),primary('area.save','新增车间')))+
    tools(find(s.q,'搜索车间名称、编号或类型')),
    table(['车间 / 编号','类型','启用工位','可访问人员','状态'],page.items.map(a=>[a.id,text(a.name,a.code),esc(areaTypes[a.type]),
      stations(a.id).filter(t=>t.active).length,a.active?people.get(a.id).length:'—',tag(a.active?'启用':'已停用',a.active?'ok':'neutral')]),s.id,'未找到车间')),
    drawer:a&&{title:'车间详情',ref:a.code,symbol:'shop',
      body:section('building',a.name,areaTypes[a.type],row('状态',a.active?'启用':'已停用')+row('交接方式',mode(d)))+
        section('users','可访问人员',people.get(a.id).length+' 人',people.get(a.id).map(({person,roles,scope})=>
          group(person.name,person.code+' · '+scope,'',bar(...roles.map(label=>tag(label,'info'))))).join('')||
          hint(a.active?'暂无可访问该车间的人员。':'车间已停用。'),false)+
        section('layout','工位布局',current.length+' 个',current.map(st=>group(st.code,st.name,st.active?link('locate','车间定位',st.id):tag('已停用'),'')).join('')||
          hint('车间启用后可在车间内添加工位。'))+
        section('sliders','车间维护','',hint(!canRemove?'至少保留一个启用车间。':'停用前请完成在制工序，调整人员授权，并处理工位和实物。已有业务记录的车间请保留历史。')+
          bar((canRemove||!a.active)&&btn('area.status',a.active?'停用车间':'启用车间',a.id,'','ui-secondary',a.active?'disable':'enable'),
            canRemove&&!current.length&&!assigned.length&&btn('area.status','删除空车间',a.id,'trash','ui-link','delete')),false),
      actions:bar(btn('area.save','编辑车间',a.id,'edit'),a.active&&primary('scope','进入车间',d.factory.multi?a.id:'','forward'))}};
}

export function terminalStations(d,areaId,selected=''){
  return listOptions([['','进入车间首页'],...items(d.stations.filter(x=>x.active&&x.areaId===areaId))],selected);
}

export function areaForm({d},kind,id,extra){
  if(kind==='factory.save')return fields('工厂设置',kind,
    input('name','工厂名称',d.factory.name,'text','required maxlength="120"',true)+
    (d.areas.some(a=>a.name===d.factory.name)?hint('当前工厂和车间同名。可在这里填写厂名，原车间名称会保留。'):'')+
    select('handoffMode','跨车间交接方式',[['simple','简易交接'],['strict','严格交接']],d.factory.handoffMode,true)+
    hint('简易交接在完工时自动转出，收方可在领取时确认。严格交接需要独立登记转出及接收。')+
    hint('同一车间内的连续工序自动衔接。变更仅对之后生成的交接单生效。'),'','保存设置');
  if(kind==='area.save'){
    const area=lookup(d.areas,id);
    return fields(area?'编辑车间':'新增车间',kind,
      input('name','车间名称',area?.name,'text','required maxlength="120" placeholder="如 二号精加工车间"',true)+
      input('code','车间编号',area?.code,'text','required maxlength="40" placeholder="如 B02"')+
      select('type','车间类型',Object.entries(areaTypes),area?.type)+
      hint('每个车间有独立的工位布局。全厂共用产品、工艺和订单，生产批次通过工序流转。'),id,'保存车间');
  }
  if(kind==='area.status'){
    const label=({enable:'启用车间',disable:'停用车间',delete:'删除空车间'})[extra];
    return confirm(label,kind,id,label,lookup(d.areas,id).name+' · '+({enable:'恢复车间入口，工位和人员授权单独管理。',disable:'关闭车间入口并保留历史。',delete:'仅能删除无工位、人员授权和业务引用的空车间。删除后无法恢复。'})[extra],{action:extra});
  }
  if(kind==='terminal'){
    const pref=terminal(),selected=activeAreas(d).find(a=>a.id===pref.areaId)?.id||'';
    return fields('本机首页',kind,
      select('areaId','本浏览器的默认首页',[['','自动 · 上次车间视图'],...items(activeAreas(d))],selected,true,false)+
      `<label class="fx-field fx-wide"><span>定位工位</span><select name="stationId">${terminalStations(d,selected,pref.stationId)}</select></label>`+
      hint('适用于车间共用终端。仅在本浏览器保存车间与工位偏好，每位员工仍需用个人账号登录。未获授权时自动忽略。此选项仅影响首页显示。'),
      '','保存到本机',data);
  }
}
