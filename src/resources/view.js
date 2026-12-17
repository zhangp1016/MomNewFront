import {shortcut} from '../assistant/surface.js';
import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../surfaces.js';
import {activityLog,card,field,summary} from '../detail-cards.js';
import {allowed} from '../services/access.js';
import {act,actions,dateTime,empty,option,table,tag} from '../engineering/ui.js';
import {byId} from '../engineering/documents.js';
import {assetsOf,availability,configOf,groups,modes,usesOf} from './library.js';

export function searchSpecs(state,query=''){
  const term=query.trim().toUpperCase();
  if(!term)return state.resources;
  return state.resources.filter(s=>[s.code,s.name,groups[s.type].name,s.source,...Object.values(s.properties),
    ...assetsOf(state,s.id).flatMap(a=>[a.code,a.station,a.location,a.certificate,a.source])]
    .join(' ').toUpperCase().includes(term));
}
const small=text=>`<small>${esc(text)}</small>`;
const glyph=type=>`<span class="rs-glyph" data-kind="${type}">${icon(groups[type].icon)}</span>`;
const attribute=(symbol,label,value)=>field(symbol,label,`<b>${esc(value)}</b>`);
function modelsFor(state,id){
  return state.models.filter(m=>m.resourceId===id);
}
function modelState(models){
  return models.some(m=>m.purpose==='engineering'&&!m.revoked)?tag('工程待验证','warn'):
    models.some(m=>m.purpose==='display')?tag('仅展示','muted'):tag('未登记','muted');
}
function assetStatus({state,uses,current},spec,asset){
  const status=availability(state,asset,uses);
  if(spec.type!=='machine'||status.tone!=='ok')return status;
  const busy=current.find(o=>o.operations.some(op=>op.machine===asset.station&&['执行中','异常','待领'].includes(op.state)));
  return busy?{label:'工位忙 · '+busy.id,tone:'info'}:status;
}
function assetRow(ctx,spec,a,status){
  const {state,machines,canEdit}=ctx;
  const config=configOf(state,a.id);
  const machine=byId(machines,a.station);
  const cal=state.calibrations.filter(c=>c.assetId===a.id).toReversed();
  const edits=ctx.canRegister&&!spec.disabled;
  const canCalibrate=spec.type==='gauge'&&allowed(ctx.profile,'gauges.calibrate');
  return `<div class="rs-asset" role="group" aria-label="${esc(a.code)}">
    <div class="rs-asset-head"><b>${esc(a.code)}</b>${tag(status.label,status.tone)}</div>
    ${a.station?`<div class="rs-station"><span>工位 <b>${esc(a.station)}</b></span>${machine?act('monitor-open',a.station,'设备全景','ui-link','external'):tag('已移出布局','muted')}</div>`:''}
    ${config?`<span>${esc(config.version)} · ${esc(config.details)}</span>`:''}
    ${small([a.location,a.source,a.certificate].filter(Boolean).join(' · '))}
    ${spec.mode!=='serial'?small('登记总量 '+(a.quantity??'待确认')+' '+spec.unit):''}
    ${cal.length?`<details><summary>校准记录 · ${cal.length} 条</summary>${cal.map(c=>small([c.certificate,c.from+' 至 '+c.to,c.pass?'通过':'未通过',c.actor].join(' · '))).join('')}</details>`:''}
    ${edits||canEdit||canCalibrate?actions(edits?act('eng-asset',a.id,'编辑','ui-link','edit',`data-spec="${esc(spec.id)}"`):'',
      canCalibrate?act('eng-calibrate',a.id,'登记校准'):'',
      canEdit?act('eng-toggle-resource',a.id,a.disabled?'恢复':'停用'):''):''}</div>`;
}
function resourceDrawer(ctx,{s:spec,assets,models,status,label}){
  const {state,current,uses,access,canEdit}=ctx;
  const events=state.events.filter(e=>e.resourceId===spec.id).toReversed();
  const links=state.plans.flatMap(p=>p.operations.filter(o=>o.requirements.some(r=>r.resourceId===spec.id))
    .map(o=>[p,o]));
  const relevant=uses.filter(u=>u.resourceId===spec.id).toReversed();
  const inspections=current.flatMap(order=>(order.items||[]).flatMap(item=>item.batches.flatMap(b=>(b.reports||[]).flatMap(rep=>
    (rep.details?.measurements||[]).filter(r=>r.gauge?.resourceId===spec.id).map(r=>({order,b,r,test:rep.details}))))));
  const group=groups[spec.type];
  const fields=Object.entries(group.fields).map(([key,label],i)=>
    attribute(i?'sliders':'drawing',label,spec.properties[key])).join('');
  const details=attribute('category','资源分类',group.name)+fields+
    attribute('clipboard','管理方式',modes[spec.mode]+' · '+spec.unit)+
    attribute('building','档案来源',spec.source)+
    field('shield','规格状态',`<b>${spec.disabled?'已停用':'已启用'}</b>`+
      (canEdit&&!spec.disabled?act('eng-toggle-resource',spec.id,'停用规格'):''));
  const stock=spec.mode==='lot'?'材料批次':spec.mode==='stock'?'库存记录':'实物';
  const usage=relevant.map(u=>`<div class="rs-record">${act('operator-order',u.orderId,u.orderId+' · 批次 '+u.number)}
      <b>${esc(u.code)} · ${esc(u.consumed?u.quantity+' '+u.unit:u.endedAt?'已归还':'占用中')}</b>
      ${small([u.product,u.actor,dateTime(u.at),u.reason,u.endedAt&&('归还 '+dateTime(u.endedAt))].filter(Boolean).join(' · '))}</div>`).join('')+
    inspections.map(({order,b,r,test})=>`<div class="rs-record">${act('operator-order',order.id,order.id+' · 批次 '+b.number)}
      ${small([test.date,r.gauge.code,r.gauge.certificate,r.gauge.reason||'校准有效'].join(' · '))}</div>`).join('')+
    links.map(([plan,op])=>`<div class="rs-record">${act('eng-continue',plan.id,[plan.route,op.name,plan.status].join(' · '))}
      ${small([byId(ctx.catalog,plan.productId)?.name,op.machine].join(' · '))}</div>`).join('');
  const modelDetails=models.toReversed().map(m=>`<details class="rs-record"><summary>${esc(m.name)} · ${esc(m.version)}
      ${m.revoked?tag('已撤销','danger'):modelState([m])}</summary>${small([m.source,m.units,m.license].join(' · '))}
      ${access.read?`<pre>${esc(JSON.stringify(m.parameters,null,2))}</pre>`:tag('参数受限','muted')}
      ${m.revoked?small(m.reason):canEdit?act('eng-revoke-model',m.id,'撤销修订'):''}</details>`).join('');
  const history=events.map(({action,actor,note,at})=>({action,actor,note,time:dateTime(at)}));
  const body=card('overview',group.icon,spec.name,`<span class="rs-status">${label}</span>`,details,true)+
    card('production','clipboard',stock==='实物'?'实物台账':stock,summary(assets.length+' 项'),
      assets.length?`<div class="rs-assets">${assets.map((a,i)=>assetRow(ctx,spec,a,status[i])).join('')}</div>`:empty('尚未登记'+stock),true)+
    card('usage','process','使用与引用',summary(relevant.length+inspections.length+links.length+' 条'),usage||empty('还没有关联记录'),!!usage)+
    card('documents','layers','模型与文件',summary(models.length+' 份'),(modelDetails||empty('尚未登记模型'))+
      (canEdit&&!spec.disabled?actions(act('eng-model',spec.id,'登记模型修订','ui-link','plus')):''))+
    card('history','history','档案记录',summary(events.length+' 条'),history.length?activityLog(history):empty('尚无变更'));
  const footer=(canEdit?act('eng-spec',spec.id,'编辑规格','ui-secondary','edit'):'')+
    (canEdit&&spec.disabled?act('eng-toggle-resource',spec.id,'恢复规格','ui-primary','reset'):'')+
    (ctx.canRegister&&!spec.disabled?act('eng-asset','','登记'+stock,'ui-primary','plus',`data-spec="${esc(spec.id)}"`):'');
  return {id:spec.id,code:spec.code,body,footer};
}
export function resourceView(ctx,view){
  const {state,current}=ctx;
  const uses=usesOf(current);
  const canEdit=allowed(ctx.profile,'resources.edit');
  const context={...ctx,uses,canEdit,canRegister:allowed(ctx.profile,'assets.edit')};
  const categories=[['','全部类别','grid'],...Object.entries(groups).map(([key,g])=>[key,g.name,g.icon])];
  const found=searchSpecs(state,view.query);
  const data=found.map(s=>{
    const assets=assetsOf(state,s.id);
    const models=modelsFor(state,s.id);
    const status=assets.map(a=>assetStatus(context,s,a));
    const ok=status.filter(row=>row.tone==='ok').length;
    const warn=status.filter(row=>row.tone==='warn').length;
    const balance=status.reduce((sum,row,i)=>sum+(assets[i].disabled?0:row.balance||0),0);
    const label=s.disabled?tag('规格停用','muted'):assets.length?
      (ok?tag(s.mode==='serial'?ok+' / '+assets.length+' 可用':+balance.toFixed(6)+' '+s.unit+' 可用','ok'):'')+
      (warn?tag(warn+' 待核实','warn'):'')+(!ok&&!warn?tag('暂无可用','muted'):''):tag('待登记','warn');
    return {s,assets,models,ok,warn,status,label};
  });
  const filters={'':'全部状态',ready:'有可用资源',warn:'待核实',disabled:'已停用',model:'工程待验证',display:'仅展示'};
  const filtered=data.filter(({s,ok,warn,models,assets})=>{
    if(view.type&&s.type!==view.type)return false;
    const engineering=models.some(m=>m.purpose==='engineering'&&!m.revoked);
    return !view.filter||({ready:ok>0,warn:warn||!assets.length,disabled:s.disabled||assets.some(a=>a.disabled),
      model:engineering,display:!engineering&&models.some(m=>m.purpose==='display'&&!m.revoked)})[view.filter];
  });
  const selected=filtered.find(({s})=>s.id===view.specId);
  const rows=filtered.map(({s,assets,models,label})=>{
    const locations=[...new Set(assets.map(a=>a.station||a.location))];
    return [`<button class="rs-name" data-action="eng-spec-detail" data-id="${esc(s.id)}" aria-pressed="${selected?.s===s}">${glyph(s.type)}
      <span><b>${esc(s.name)}</b>${small(s.code)}<small class="rs-kind">${esc(groups[s.type].name)} · ${esc(modes[s.mode])}</small></span></button>`,
      esc(groups[s.type].name)+small(modes[s.mode]),`<div class="eng-summary">${label}</div>`,
      esc(locations.slice(0,2).join(' · ')||'—')+(locations.length>2?small('等 '+locations.length+' 处'):''),
      modelState(models.filter(m=>!m.revoked)),act('eng-spec-detail',s.id,'查看','ui-link','arrow')];
  });
  const list=`<div class="rs-library workbench" data-detail="${!!selected}">
    <main class="rs-main">
    <header class="work-header"><span class="work-emblem">${icon('layers')}</span>
      <div class="work-identity"><h1>制造资源库</h1>
        <p>${state.resources.length} 个规格 · ${state.assets.length} 项实物与批次 · ${uses.filter(u=>!u.endedAt&&!u.consumed).length} 项领用中</p></div>
      ${actions(shortcut('检查准备情况','资源准备情况'),canEdit?act('eng-spec','','新增规格','ui-primary','plus'):'')}</header>
    <section class="work-card rs-list">
      <div class="rs-groups" role="group" aria-label="资源分类">${categories.map(([id,name,symbol])=>
        `<button data-action="eng-group" data-id="${id}" aria-pressed="${view.type===id}">${icon(symbol)}${name}
          <span>${found.filter(s=>!id||s.type===id).length}</span></button>`).join('')}</div>
      <div class="rs-search"><label>${icon('search')}<input type="search" aria-label="搜索资源" id="resource-query" value="${esc(view.query)}" placeholder="名称、规格、实物编号或批号"></label>
        <select id="resource-filter" aria-label="筛选资源状态">${Object.entries(filters).map(([id,label])=>option(id,label,view.filter)).join('')}</select>
        <small aria-live="polite">共 ${rows.length} 个规格</small></div>
      ${table(['名称与编号','分类','可用情况','工位 / 位置','模型','操作'],rows,'没有符合条件的规格，请调整筛选条件。')}
    </section></main></div>`;
  return {list,detail:selected?resourceDrawer(context,selected):null};
}
