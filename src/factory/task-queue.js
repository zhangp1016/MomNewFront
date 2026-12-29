import {areaName,canAt,taskAreaFilter} from './areas.js';
import {pageOf,quickFilters,viewSwitcher} from './list-pages.js';
import {preparation,readinessNote,reportLimit} from './preparation.js';
import {partIcon} from './product-catalog.js';
import {firstLabel,firstRetest} from './first-article.js';
import {pauseReason} from './station-data.js';
import {mayInspect,taskFilters,taskMatches,taskStage} from './task-query.js';
import {canExecute,claimable,pendingCount,pendingTransfer,waitingFor} from './transfers.js';
import {bar,btn,emptyState,esc,find,icon,items,listOptions,table,tag,text,title,tools} from './ui.js';

function shortcuts(ctx,total,view){
  const {main,more}=taskFilters(ctx),key=ctx.s.filter;
  const current=more.find(([id])=>id===key);
  const extra=`<label class="tk-more" data-active="${!!current}">
    <span>${current?current[1]+' <b>'+total+'</b>':'更多'}${icon('chevron')}</span>
    <select data-filter aria-label="更多任务筛选">${main.map(([id,label])=>
      `<option hidden value="${id}" ${key===id?'selected':''}>${label}</option>`).join('')}${listOptions(more,key)}</select>
  </label>`;
  return `<div class="tk-toolbar">${quickFilters('常用任务',main.map(([id,label])=>[id,label,key===id?total:null]),key,extra)}
    ${viewSwitcher('task-layout','任务显示方式',view,true)}</div>`;
}

function heading(ctx,visible,view){
  const {d,s,can,p}=ctx;
  const mine=visible.filter(t=>t.operatorId===p.id&&taskStage(d,t)==='running').length;
  const count=pendingCount(d,s.areaFilter);
  const stations=d.stations.filter(st=>!s.areaFilter||st.areaId===s.areaFilter);
  const scope=p.stationIds==null&&d.factory?.factoryWide?'全厂':'授权范围内';
  return title('tasks','现场任务',`${p.name} · ${scope} · 共 ${visible.length} 道工序`+
      (can('tasks.report')||can('quality.decide')?` · 我的执行中 ${mine} 项`:''),bar(
      can('orders.plan')&&can('orders.detail')&&p.stationIds===null&&btn('shift.confirm','班次核对','','clipboard'),
      (d.factory?.multi||d.transfers.length>0)&&btn('area-transfers','车间交接 · '+count,s.areaFilter||'','process',count?'ui-primary':'ui-secondary')))+
    tools(find(s.q,'搜索工位、订单、批次或产品'),taskAreaFilter(ctx),
      `<select data-station-filter aria-label="工位">${listOptions([['','全部工位'],...items(stations,st=>st.code)],s.taskStation||'')}</select>`)+
    shortcuts(ctx,visible.length,view);
}

// The card and the board open the same detail. Action hints never submit commands.
export function taskStatus(ctx,t){
  const {d}=ctx,stage=taskStage(d,t);
  const transfer=pendingTransfer(d,t.id);
  switch(stage){
    case 'blocked':return [t.technicalHold?'技术暂停':'已暂停','danger','pause'];
    case 'discrepancy':return ['交接差异','danger','alert'];
    case 'transfer':return [transfer.state==='pending'?'待转出':'待接收','info','truck'];
    case 'first':return [firstLabel(t),'warn','shield'];
    case 'pendingInspection':return ['待判定','warn','clipboard'];
    case 'running':return [firstLabel(t)||'执行中','ok','play'];
    case 'completed':return ['已完成','ok','check'];
    case 'waiting':return ['待流转','neutral','clock'];
    case 'queued':return ['待安排','neutral','clock'];
    default:return claimable(ctx,t)?['可领取','info','tasks']:['待开工','neutral','clock'];
  }
}

function guidance(ctx,t){
  const {d,p}=ctx,stage=taskStage(d,t),x=pendingTransfer(d,t.id);
  const mine=t.operatorId===p.id&&canExecute(ctx,t);
  if(stage==='completed')return ['本工序已完成','查看记录'];
  if(stage==='blocked')return [t.technicalHold||pauseReason(t)||'作业已暂停',t.technicalHold?'查看原因':mine?'恢复作业':'查看异常'];
  if(stage==='discrepancy')return ['交接数量不符，待复核','查看交接'];
  if(stage==='transfer')return [x.state==='pending'?'等待前道车间转出':'来自 '+x.sourceArea+' · '+x.quantity+' 件',claimable(ctx,t)?'接收并领取':'查看交接'];
  if(stage==='first')return [firstRetest(t)?'已重新送检 1 件，等待质检':'首件已报工，等待检验',mayInspect(ctx,t)?'首件检验':'查看首件'];
  if(stage==='pendingInspection'){
    const hold=ctx.lots.get(t.batchId)?.hold;
    return [hold?hold+' 件待判定':'等待检验判定',hold&&mayInspect(ctx,t)?'检验判定':'查看检验'];
  }
  if(stage==='waiting')return ['等待前道工序完成','查看详情'];
  if(stage==='running'){
    const remaining='剩余 '+(t.quantity-t.done)+' 件';
    if(!mine)return [remaining,'查看进度'];
    const limit=reportLimit(d,t);
    if(!limit)return ['请核对领用和量具状态','查看资源'];
    return [firstRetest(t)?'修复后重新报首件':t.firstArticle==='pending'?'先报首件':limit<t.quantity-t.done?'当前可报 '+limit+' 件':remaining,'去报工'];
  }
  const wait=waitingFor(d,t);
  if(wait)return [wait,'查看详情'];
  const action=claimable(ctx,t)?'领取任务':stage==='ready'&&canAt(ctx,t.stationId,'tasks.assign')&&!t.operatorId?'分派任务':'查看详情';
  const lack=preparation(d,t).find(r=>r.short||r.expired);
  return [lack?lack.code+' · '+lack.label:t.firstArticle==='pending'?'需首件检验':t.operator?'已分派，等待开工':'等待开工',action];
}

function operator(t){
  return t.operator||(t.state==='waiting'?'未分配':t.state==='ready'?'待领取':'—');
}
function stockHint(d,t){
  const note=readinessNote(d,t);
  return note?`<small class="tk-supply" title="已备及可领 / 需用 · ${esc(note)}">${esc(note)}</small>`:'';
}
function taskCard(ctx,t,board=false){
  const {d,s}=ctx,[label,tone,pic]=taskStatus(ctx,t),[note,action]=guidance(ctx,t);
  const station=ctx.taskStations.get(t.stationId),selected=s.id===t.id;
  const area=d.factory?.multi?areaName(d,t.areaId):'';
  const reference=t.orderNo+' · '+t.batchNo;
  const art=board?'':`<span class="tk-art" title="零件示意" data-task-art="${esc(t.id)}">${partIcon(t.product)}</span>`;
  return `<button type="button" data-do="select" data-id="${esc(t.id)}" ${board?'':'data-list-row'}
    class="tk-card${board?' fx-task-card':''}" data-selected="${selected}" aria-pressed="${selected}">
    <span class="tk-head">${icon(station.type==='qc'?'shield':'machine')}<strong title="${esc([t.stationCode,area].filter(Boolean).join(' · '))}">${esc(t.stationCode)}</strong><small title="${esc(area)}">${esc(area)}</small>
      <span class="fx-tag" data-tone="${tone}">${icon(pic)}${label}</span></span>
    <span class="tk-main">${art}<span><strong title="${esc(t.name)}">${esc(t.name)}</strong>
      <span title="${esc(t.product)}">${esc(t.product)}<span data-task-code></span></span></span></span>
    <span class="tk-reference"><span title="${esc(reference)}">${esc(reference)}</span>
      <span title="${esc(operator(t))}">${icon('person')}${esc(operator(t))}</span></span>
    <span class="tk-progress">已报工<progress max="${t.quantity}" value="${t.done}" aria-label="工序进度"></progress><b>${t.done} / ${t.quantity} 件</b></span>
    <span class="tk-foot" data-tone="${tone}"><span title="${esc(note)}">${esc(note)}${stockHint(d,t)}</span><b>${action}${icon('arrow')}</b></span>
  </button>`;
}

function board(ctx,visible,head){
  const lanes=[['mine','我的作业'],['issue','暂停与待判'],['ready','可领取'],['next','等待与协作'],['done','已完成']];
  const groups=new Map(lanes.map(([id])=>[id,[]]));
  for(const t of visible){
    const stage=taskStage(ctx.d,t);
    const key=stage==='completed'?'done':['first','pendingInspection','blocked','discrepancy'].includes(stage)?'issue':
      t.operatorId===ctx.p.id&&(stage==='running'||claimable(ctx,t))?'mine':claimable(ctx,t)?'ready':'next';
    groups.get(key).push(t);
  }
  const page=pageOf(ctx,[...groups.values()].flat(),t=>t.id,{layout:'lanes'});
  const content=lanes.map(([id,label])=>{
    const rows=groups.get(id);
    return rows.length?`<section data-stage="${id}"><h2>${label} ${tag(rows.length)}</h2>
      <div class="lp-track" tabindex="0" aria-label="${label}">${page.lane(id,rows,t=>taskCard(ctx,t,true))}</div></section>`:'';
  }).join('');
  return page.wrap(head,content?`<div class="fx-field-board">${content}</div>`:empty(ctx));
}
function empty({s,can}){
  if(s.q||s.areaFilter||s.taskStation)return emptyState('没有符合条件的任务','请调整搜索词、车间或工位。','tasks');
  if(s.filter==='work'&&can('tasks.report'))return emptyState('目前没有我负责的未完成任务','','tasks',btn('list-filter','查看可领取任务','claimable','arrow'));
  return emptyState(s.filter==='inspect'?'目前没有待检验的任务':'暂无符合条件的任务','仅显示授权范围内的工序。','tasks',
    s.filter!=='all'?btn('list-filter','查看全部任务','all','arrow'):'');
}

export function taskQueue(ctx){
  const {d,s}=ctx,view=s.taskView||'cards';
  const visible=d.tasks.filter(t=>taskMatches(ctx,t));
  const head=heading(ctx,visible,view);
  if(view==='board')return board(ctx,visible,head);
  const page=pageOf(ctx,visible,t=>t.id,{layout:view});
  if(!visible.length)return page.wrap(head,empty(ctx));
  if(view==='cards')return page.wrap(head,`<div class="lp-items tk-grid" aria-label="任务卡片">${page.items.map(t=>taskCard(ctx,t)).join('')}</div>`);
  return page.wrap(head,table(['工序 / 产品','工位','订单 / 批次','操作人','进度','状态'],page.items.map(t=>{
    const [label,tone]=taskStatus(ctx,t);
    const wait=t.state==='ready'?waitingFor(d,t):'';
    return [t.id,text(t.name,t.product),d.factory?.multi?text(t.stationCode,areaName(d,t.areaId)):esc(t.stationCode),
      text(t.orderNo,t.batchNo),esc(operator(t)),t.done+' / '+t.quantity,tag(label,tone)+(wait?'<small>'+esc(wait)+'</small>':'')+stockHint(d,t)];
  }),s.id));
}
