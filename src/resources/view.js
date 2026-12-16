import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../surfaces.js';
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
function drawerPart(symbol,title,body,summary='',open=false){
  return `<details class="work-card rs-part" ${open?'open':''}><summary>${icon(symbol)}<strong>${title}</strong>
    <small>${esc(summary)}</small>${icon('chevron')}</summary><div>${body}</div></details>`;
}
function modelsFor(state,id){
  return state.models.filter(m=>m.resourceId===id);
}
function modelState(models){
  return models.some(m=>m.purpose==='engineering'&&!m.revoked)?tag('工程待验证','warn'):
    models.some(m=>m.purpose==='display')?tag('仅展示','muted'):tag('未登记','muted');
}
function assetRow(ctx,spec,a){
  const {state,machines,uses}=ctx;
  const config=configOf(state,a.id);
  const machine=byId(machines,a.station);
  const available=availability(state,a,uses);
  const assignment=spec.type==='machine'&&ctx.current.find(o=>o.operations.some(op=>op.machine===a.station&&['执行中','异常','待领'].includes(op.state)));
  const cal=state.calibrations.filter(c=>c.assetId===a.id).toReversed();
  return `<div class="rs-asset"><div><b>${esc(a.code)}</b>${tag(assignment&&!available.active&&available.tone==='ok'?'工位忙 · '+assignment.id:available.label,assignment?'info':available.tone)}</div>
    ${small([a.location,a.source,a.certificate].filter(Boolean).join(' · '))}
    ${a.station?`<div><span>工位　${esc(a.station)}</span>${machine?act('monitor-open',a.station,'设备全景','ui-link','external'):tag('已移出布局','muted')}</div>`:''}
    ${config?`<p>${esc(config.version)} · ${esc(config.details)}</p>`:''}
    ${spec.mode!=='serial'?small('登记总量 '+(a.quantity??'待确认')+' '+spec.unit):''}
    ${cal.length?`<details><summary>校准记录 · ${cal.length} 条</summary>${cal.map(c=>small([c.certificate,c.from+' 至 '+c.to,c.pass?'通过':'未通过',c.actor].join(' · '))).join('')}</details>`:''}
    ${actions(act('eng-asset',a.id,'编辑','ui-link','',`data-spec="${spec.id}"`),
      spec.type==='gauge'?act('eng-calibrate',a.id,'登记校准'):'',act('eng-toggle-resource',a.id,a.disabled?'恢复':'停用'))}</div>`;
}
function resourceDrawer(ctx,spec){
  const {state,current,uses,access}=ctx;
  const assets=assetsOf(state,spec.id);
  const models=modelsFor(state,spec.id).toReversed();
  const events=state.events.filter(e=>e.resourceId===spec.id).toReversed();
  const links=state.plans.flatMap(p=>p.operations.filter(o=>o.requirements.some(r=>r.resourceId===spec.id))
    .map(o=>[p,o]));
  const relevant=uses.filter(u=>u.resourceId===spec.id).toReversed();
  const inspections=current.flatMap(order=>(order.items||[]).flatMap(item=>item.batches.flatMap(b=>(b.reports||[]).flatMap(rep=>
    (rep.details?.measurements||[]).filter(r=>r.gauge?.resourceId===spec.id).map(r=>({order,b,r,test:rep.details}))))));
  const details=`<dl>${Object.entries(groups[spec.type].fields).map(([key,label])=>`<dt>${label}</dt><dd>${esc(spec.properties[key])}</dd>`).join('')}
      <dt>来源</dt><dd>${esc(spec.source)}</dd><dt>管理方式</dt><dd>${modes[spec.mode]} · ${esc(spec.unit)}</dd></dl>
    ${actions(act('eng-spec',spec.id,'编辑规格','ui-link','edit'),act('eng-toggle-resource',spec.id,spec.disabled?'恢复规格':'停用规格'))}`;
  const stock=spec.mode==='lot'?'材料批次':spec.mode==='stock'?'库存记录':'实物';
  const usage=relevant.map(u=>`<div class="rs-record">${act('operator-order',u.orderId,u.orderId+' · 批次 '+u.number)}
      <b>${esc(u.code)} · ${esc(u.consumed?u.quantity+' '+u.unit:u.endedAt?'已归还':'占用中')}</b>
      ${small([u.product,u.actor,dateTime(u.at),u.reason,u.endedAt&&('归还 '+dateTime(u.endedAt))].filter(Boolean).join(' · '))}</div>`).join('')+
    inspections.map(({order,b,r,test})=>`<div class="rs-record">${act('operator-order',order.id,order.id+' · 批次 '+b.number)}
      ${small([test.date,r.gauge.code,r.gauge.certificate,r.gauge.reason||'校准有效'].join(' · '))}</div>`).join('')+
    links.map(([plan,op])=>`<div class="rs-record">${act('eng-continue',plan.id,[plan.route,op.name,plan.status].join(' · '))}
      ${small([byId(ctx.catalog,plan.productId)?.name,op.machine].join(' · '))}</div>`).join('');
  const modelDetails=models.map(m=>`<details class="rs-record"><summary>${esc(m.name)} · ${esc(m.version)}
      ${m.revoked?tag('已撤销','danger'):modelState([m])}</summary>${small([m.source,m.units,m.license].join(' · '))}
      ${access.read?`<pre>${esc(JSON.stringify(m.parameters,null,2))}</pre>`:tag('参数受限','muted')}
      ${!m.revoked?act('eng-revoke-model',m.id,'撤销修订'):small(m.reason)}</details>`).join('');
  return `<aside class="rs-drawer" aria-label="资源详情">
    <header>${glyph(spec.type)}<div><strong>${esc(spec.name)}</strong>${small(spec.code+' · '+groups[spec.type].name)}</div>
      <button data-action="eng-spec-close" aria-label="关闭资源详情">${icon('close')}</button></header>
    <div class="rs-body">
      ${drawerPart('clipboard','规格档案',details,spec.disabled?'已停用':'',true)}
      ${drawerPart(groups[spec.type].icon,stock,assets.map(a=>assetRow(ctx,spec,a)).join('')+
        actions(act('eng-asset','','登记'+stock,'ui-secondary','plus',`data-spec="${spec.id}"`)),assets.length+' 项',true)}
      ${drawerPart('history','使用与引用',usage||empty('还没有关联记录'),relevant.length+inspections.length+' 条使用记录',!!usage)}
      ${drawerPart('layers','模型与文件',modelDetails+actions(act('eng-model',spec.id,'登记模型修订','ui-link','plus')),models.length+' 份')}
      ${drawerPart('clock','档案记录',events.map(e=>`<div class="rs-record"><b>${esc(e.action)} · ${esc(e.note)}</b>${small(e.actor+' · '+dateTime(e.at))}</div>`).join('')||empty('尚无变更'),events.length+' 条')}
    </div></aside>`;
}
export function resourceView(ctx,view){
  const {state,current}=ctx;
  const uses=usesOf(current);
  const selected=byId(state.resources,view.specId);
  const categories=[['','全部类别','grid'],...Object.entries(groups).map(([key,g])=>[key,g.name,g.icon])];
  const found=searchSpecs(state,view.query);
  const data=found.map(s=>{
    const assets=assetsOf(state,s.id);
    const models=modelsFor(state,s.id);
    const status=assets.map(a=>availability(state,a,uses));
    const ok=status.filter((row,i)=>row.tone==='ok'&&(s.type!=='machine'||!current.some(o=>o.operations.some(op=>
      op.machine===assets[i].station&&['执行中','异常','待领'].includes(op.state))))).length;
    const warn=status.filter(row=>row.tone==='warn').length;
    return {s,assets,models,ok,warn};
  });
  const filters={'':'全部状态',ready:'有可用资源',warn:'待核实',disabled:'已停用',model:'工程待验证',display:'仅展示'};
  const filtered=data.filter(({s,ok,warn,models,assets})=>{
    if(view.type&&s.type!==view.type)return false;
    const engineering=models.some(m=>m.purpose==='engineering'&&!m.revoked);
    return !view.filter||({ready:ok>0,warn:warn||!assets.length,disabled:s.disabled||assets.some(a=>a.disabled),
      model:engineering,display:!engineering&&models.some(m=>m.purpose==='display'&&!m.revoked)})[view.filter];
  });
  const rows=filtered.map(({s,assets,models,ok,warn})=>{
    const balance=assets.filter(a=>!a.disabled).reduce((sum,a)=>sum+(availability(state,a,uses).balance||0),0);
    const label=s.disabled?tag('规格停用','muted'):assets.length?
      (ok?tag(s.mode==='serial'?ok+' / '+assets.length+' 可用':+balance.toFixed(6)+' '+s.unit+' 可用','ok'):'')+
      (warn?tag(warn+' 待核实','warn'):'')+(!ok&&!warn?tag('暂无可用','muted'):''):tag('待登记','warn');
    const locations=[...new Set(assets.map(a=>a.station||a.location))];
    return [`<button class="rs-name" data-action="eng-spec-detail" data-id="${s.id}" aria-pressed="${selected===s}">${glyph(s.type)}
      <span><b>${esc(s.name)}</b>${small(s.code)}</span></button>`,
      esc(groups[s.type].name)+small(modes[s.mode]),`<div class="eng-summary">${label}</div>`,
      esc(locations.slice(0,2).join(' · ')||'—')+(locations.length>2?small('等 '+locations.length+' 处'):''),
      modelState(models.filter(m=>!m.revoked)),act('eng-spec-detail',s.id,'查看','ui-link','arrow')];
  });
  return `<div class="rs-library workbench" data-detail="${!!selected}">
    <main class="rs-main">
    <header class="work-header"><span class="work-emblem">${icon('layers')}</span>
      <div class="work-identity"><h1>制造资源库</h1>
        <p>${state.resources.length} 个规格 · ${state.assets.length} 项实物与批次 · ${uses.filter(u=>!u.endedAt&&!u.consumed).length} 项领用中</p></div>
      ${actions(act('eng-spec','','新增规格','ui-primary','plus'))}</header>
    <section class="work-card rs-list">
      <div class="rs-groups" role="group" aria-label="资源分类">${categories.map(([id,name,symbol])=>
        `<button data-action="eng-group" data-id="${id}" aria-pressed="${view.type===id}">${icon(symbol)}${name}
          <span>${found.filter(s=>!id||s.type===id).length}</span></button>`).join('')}</div>
      <div class="rs-search"><label>${icon('search')}<input type="search" aria-label="搜索资源" id="resource-query" value="${esc(view.query)}" placeholder="名称、规格、实物编号或批号"></label>
        <select id="resource-filter" aria-label="筛选资源状态">${Object.entries(filters).map(([id,label])=>option(id,label,view.filter)).join('')}</select>
        <small aria-live="polite">共 ${rows.length} 个规格</small></div>
      ${table(['名称与编号','分类','可用情况','工位 / 位置','模型','操作'],rows,'没有符合条件的规格，请调整筛选条件。')}
    </section></main>${selected?resourceDrawer({...ctx,uses},selected):''}</div>`;
}
