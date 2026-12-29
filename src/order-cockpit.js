import {shortcut} from './assistant/surface.js';
import {queryOrders,orderStates} from './services/order-query.js';
import { deliveryStatus } from './order-fulfillment.js';
import { escapeHtml as esc } from './components/html.js';
import { stages, orderStage, orderDates, orderRisks, localDay, isoDay } from './order-timeline.js';

import {icon} from './components/icons.js';
import {emptyState,viewSwitch,stepControls} from './components/controls.js';

const windowDays=14;
const controls=[
  ['open','未交付订单','clipboard'],
  ['prepare','待技术准备','process'],
  ['due','交期风险','clock'],
  ['exception','异常受阻','alert'],
  ['complete','完工待交付','truck']
];
const stageLabel=id=>stages.find(stage=>stage.id===id).label;
const activeOperation=order=>order.operations.find(op=>['异常','待判定'].includes(op.state))
  ??order.operations.find(op=>op.state==='执行中')
  ??order.operations.find(op=>['待领','待安排'].includes(op.state));

function riskLabels(risks){
  return risks.map(risk=>`<span class="cockpit-risk" data-tone="${risk.tone}">${esc(risk.label)}</span>`).join('');
}

export function cockpitContext(order){
  const stage=orderStage(order);
  const risks=orderRisks(order,stage,orderDates(order),localDay());
  const operation=activeOperation(order);
  const next=order.quality?.trace?'核对交付范围并记录追溯结果':order.quality?.reviews?'复核实测异常与冻结件数':
    !order.items&&order.hold?'预置终检仅供查看，可在现场任务重置演示':{
    register:'补齐基础信息并登记',
    prepare:'关联已发布的工艺版本',
    arrange:operation?.state==='待领'?'等待工位开工':operation?.state==='待安排'?'等待工位空闲后开工':
      order.items?'安排并下达生产批次':order.lifecycle&&order.lifecycle!=='已发布'?'核对工艺与工位后发布生产':'安排开工工位',
    production:operation?.state==='异常'?'确认异常原因并协调恢复':order.state==='待判定'?'处理待判定数量':'跟进批次与报工',
    complete:'等待交付',
    delivered:'交付完成'
  }[stage];
  const pending=order.items?.filter(item=>!item.processVersionId).length;
  return {stage,stageName:stageLabel(stage),risks,operation,next,pending};
}

const deliveryLine=order=>`<small class="cockpit-delivery">${esc(order.deliveryStage)}</small>`;
const shippedCount=order=>order.shipped??deliveryStatus(order).reduce((sum,line)=>sum+line.shipped,0);

function moreOrders(total,limit){
  return total>limit?`<button class="more-orders ui-secondary" data-action="more-orders" data-id="${limit}">显示更多 · 还有 ${total-limit} 单</button>`:'';
}
function board(rows,{selected,progress,orderLabel,badge,button,linked,stageFilter,limit,remote,locate,list}){
  return `<div class="cockpit-scroll" tabindex="0" role="region" aria-label="订单阶段"><div class="cockpit-board" aria-label="履约看板">${stages
    .filter(stage=>stageFilter==='all'||stage.id===stageFilter)
    .map(stage=>{
      const stageRows=rows.filter(row=>row.stage===stage.id);
      const card=({order,risks})=>`
          <article class="cockpit-card" data-selected="${selected===order.id}">
            <button class="cockpit-card-main" aria-current="${selected===order.id}" data-action="order" data-id="${esc(order.id)}">
              <span class="cockpit-card-top"><strong>${esc(order.number??order.id)}</strong>${badge(order.state)}</span>
              <b class="cockpit-product">${esc(order.name)}</b>
              <small class="cockpit-customer">${esc(order.customer)}</small>
              <span class="cockpit-card-meta"><span>交期</span><time>${esc(order.due||'待确认')}</time></span>
              <span class="cockpit-card-meta"><span>${orderLabel(order)}</span><b>${order.quantity?Math.round(order.good/order.quantity*100):0}%</b></span>
              ${progress(order)}
              ${order.deliveryStage?deliveryLine(order):shippedCount(order)?`<small>已交付 ${shippedCount(order)} / ${order.quantity} 件</small>`:''}
              ${order.balanceLine?`<small>${esc(order.balanceLine)}</small>`:''}
              ${order.attention?`<small>${esc(order.attention)}</small>`:''}
              ${risks.length?`<span class="cockpit-risks">${riskLabels(risks)}</span>`:''}
            </button>
            ${linked(order).length?`<div class="cockpit-card-foot"><small>${esc(linked(order).join(' · '))}</small>${remote?locate?.(order)||'':button(icon('locate')+'车间定位','locate',esc(order.id))}</div>`:''}
          </article>`;
      const cards=list?list.lane(stage.id,stageRows,card):stageRows.slice(0,limit).map(card).join('')+moreOrders(stageRows.length,limit);
      return `<section class="cockpit-lane" data-stage="${stage.id}"><h2>${stage.label}<b>${stageRows.length}</b></h2>
        <div class="cockpit-cards"${list?' tabindex="0" aria-label="'+stage.label+'"':''}>${cards||'<p class="cockpit-no-cards">暂无订单</p>'}</div></section>`;
    }).join('')}</div></div>`;
}

function orderTable(rows,{selected,progress,orderLabel,badge,button,linked,remote,locate}){
  return `<div class="table-wrap cockpit-scroll"><table class="cockpit-table data-table"><thead><tr>
    <th>订单 / 产品</th><th>客户</th><th>要求交期</th><th>履约阶段 / 状态</th><th>技术准备</th><th>合格进度</th><th>风险</th><th>关联工位</th><th>操作</th>
    </tr></thead><tbody>${rows.map(({order,stage,risks})=>`<tr data-selected="${selected===order.id}" data-action="order" data-id="${esc(order.id)}">
      <td>${button(`<strong>${esc(order.number??order.id)}</strong>`,'order',esc(order.id))}<small>${esc(order.name)}</small></td>
      <td>${esc(order.customer)}</td><td>${esc(order.due||'待确认')}</td><td>${badge(order.state)}<small>${stageLabel(stage)}</small></td>
      <td>${remote?esc(order.processVersion||'—'):order.items?order.items.filter(item=>item.processVersionId).length+' / '+order.items.length+' 项就绪':order.processVersion?esc(order.processVersion):order.lifecycle&&order.lifecycle!=='已发布'?'待关联':'已准备'}</td>
      <td class="table-progress">${orderLabel(order)}${progress(order)}${order.deliveryStage?deliveryLine(order):shippedCount(order)?`<small>已交付 ${shippedCount(order)} 件</small>`:''}${order.balanceLine?`<small>${esc(order.balanceLine)}</small>`:''}</td>
      <td><div class="cockpit-risks">${riskLabels(risks)||'—'}</div>${order.attention?`<small>${esc(order.attention)}</small>`:''}</td>
      <td>${esc(linked(order).join(' · ')||'待分配')}</td>
      <td class="row-actions">${button('查看详情','order',esc(order.id))}${remote?locate?.(order)||'':linked(order).length?button('车间定位','locate',esc(order.id)):''}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function dateTimeline(rows,{offset,today,selected,orderLabel,remote}){
  const start=today-4+offset;
  const days=Array.from({length:windowDays},(_,index)=>start+index);
  const end=days.at(-1);
  const pct=day=>100*(day-start)/windowDays+'%';
  const point=(day,kind,label)=>day!==null&&day>=start&&day<=end
    ?`<span class="cockpit-date-point ${kind}" style="--pos:${pct(day+.5)}" title="${label} ${isoDay(day)}" aria-label="${label} ${isoDay(day)}"></span>`:'';
  const bar=(from,to,kind,label)=>{
    if(from===null||to===null||to<from||from>end||to<start) return '';
    return `<span class="cockpit-date-bar ${kind}" style="--from:${pct(Math.max(from,start))};--to:${pct(Math.min(to,end)+1)}" title="${label} ${isoDay(from)} 至 ${isoDay(to)}" aria-label="${label} ${isoDay(from)} 至 ${isoDay(to)}"></span>`;
  };
  const todayBand=days.includes(today)?`<span class="cockpit-today-band" style="--pos:${pct(today)}" aria-hidden="true"></span>`:'';
  return `<div class="cockpit-date-controls"><strong>${isoDay(start)} 至 ${isoDay(end)}</strong><div class="cockpit-date-legend">
      <span class="plan">计划</span><span class="actual">实际生产</span><span class="forecast">预计交付</span><span class="due">要求交期</span><span class="delivered">实际交付</span>
    </div><div aria-label="时间窗口">
      <button data-action="order-date" data-id="prev">${icon('arrow')}前一周</button>
      <button data-action="order-date" data-id="today">回到今天</button>
      <button data-action="order-date" data-id="next">后一周${icon('arrow')}</button>
    </div></div>
    <div class="cockpit-scroll cockpit-date-wrap" role="region" aria-label="履约时间线" tabindex="0"><div class="cockpit-dates">
      <div class="cockpit-date-heading"><b>订单 / 产品</b><div>${days.map(day=>`<span class="${day===today?'today':''}" title="${isoDay(day)}">${isoDay(day).slice(5).replace('-','/')}${day===today?'<small>今天</small>':''}</span>`).join('')}</div></div>
      ${rows.map(({order,stage,dates,risks,running:active})=>{
        const running=(active??order.operations.some(op=>op.state==='执行中'))&&!risks.some(risk=>risk.type==='exception');
        const actualEnd=dates.actualEnd??(running?today:dates.lastOperation??dates.actualStart);
        const hasMarker=[dates.due,dates.registered,dates.forecast,dates.delivered,...dates.shipments].some(day=>day!==null&&days.includes(day));
        const overlaps=(from,to)=>from!==null&&to!==null&&from<=to&&from<=end&&to>=start;
        const hasWindowData=hasMarker||overlaps(dates.planStart,dates.planEnd)||overlaps(dates.actualStart,actualEnd);
        return `<div class="cockpit-date-row" data-action="order" data-id="${esc(order.id)}" data-selected="${selected===order.id}">
          <button data-action="order" data-id="${esc(order.id)}"><span><b>${esc(order.number??order.id)}</b><small>${stageLabel(stage)}</small></span>
          <span><span>${esc(order.name)}</span><small>${orderLabel(order)}</small></span><span><small>交期 ${esc(order.due||'待确认')}</small>${riskLabels(risks)}</span></button>
          <div class="cockpit-date-track" style="--days:${windowDays}">
            ${todayBand}${bar(dates.planStart,dates.planEnd,'plan','计划生产')}${bar(dates.actualStart,actualEnd,'actual','实际生产')}
            ${point(dates.registered,'registered','登记')}${point(dates.due,'due','要求交期')}${point(dates.forecast,'forecast','预计交付')}${dates.shipments.filter(day=>day!==dates.delivered).map(day=>point(day,'delivered','部分交付')).join('')}${point(dates.delivered,'delivered','交付完成')}
            ${hasWindowData?'':'<small class="cockpit-date-empty">本时间窗口无记录</small>'}
            ${dates.due!==null&&!days.includes(dates.due)?`<button class="cockpit-jump-due" data-action="order-due" data-id="${dates.due}">定位交期</button>`:''}
          </div></div>`;
      }).join('')}
    </div></div>
    <p class="cockpit-date-note">灰点表示登记。${remote?'按车间业务日期显示。':'日期来自订单记录与预置排期。'}尚未记录的日期留空。</p>`;
}

export function renderCockpit(orders,options,ui){
  const { filter,stageFilter,orderView,orderSort,metric,customer,offset }=options;
  const remote=options.readOnly===true;
  const model=remote?options.model:queryOrders(orders,options);
  const {today,visible,counts,total,matched,scopeCount,customers}=model;
  const statuses=[...Object.values(orderStates),'异常订单'];
  const limit=remote?visible.length:options.limit??36;
  const args={...ui,offset,today,stageFilter,limit,remote};
  const chunk=visible.slice(0,limit);
  const hasFilters=filter!=='全部'||stageFilter!=='all'||metric!=='all'||Boolean(customer||options.area||options.query);
  const heading=`<header class="page-title">
      <div><h1>订单履约驾驶舱</h1><p>${remote?esc(ui.scopeLabel||'车间授权范围')+' · '+scopeCount+' 单':scopeCount===total?'跟踪生产进度、交期风险与交付情况':'指标按当前筛选统计 · '+scopeCount+' 单'}</p></div>
      ${remote?(ui.actions??`<span class="api-locked">业务日期 ${isoDay(today)}</span>`):`<div class="cockpit-actions">${shortcut('生产摘要','查看今日生产关注')}<button class="ui-secondary" data-action="quality-queue" title="查看全部订单的质量与异常待办">${icon('shield')}质量待办 <b>${model.qualityCount}</b></button>
      <button class="ui-primary cockpit-new" data-action="new-order">${icon('plus')}新增订单</button></div>`}
    </header>
    <section class="cockpit-kpis" aria-label="订单指标">${controls.map(([id,label,symbol])=>`
      <button data-tone="${id}" data-action="order-metric" data-id="${id}" aria-pressed="${metric===id}">
        <span class="kpi-symbol">${icon(symbol)}</span>
        <span>${label}</span><strong>${counts[id]}</strong>
      </button>`).join('')}</section>
    <div class="page-filters cockpit-toolbar">${ui.search||''}
      <button class="order-filter-toggle ui-secondary" data-action="toggle-order-filters" aria-controls="order-filters" aria-expanded="${Boolean(options.filtersOpen)}">${icon('filter')}筛选与排序${hasFilters?' · 已筛选':''}</button>
      <div class="cockpit-filters" id="order-filters" data-open="${Boolean(options.filtersOpen)}">
        <label>阶段<select id="cockpit-stage"><option value="all">全部阶段</option>
          ${stages.map(stage=>`<option value="${stage.id}" ${stageFilter===stage.id?'selected':''}>${stage.label}</option>`).join('')}</select></label>
        <label>状态<select id="cockpit-state"><option>全部</option>
          ${statuses.map(state=>`<option ${filter===state?'selected':''}>${state}</option>`).join('')}</select></label>
        <label>客户<select id="cockpit-customer"><option value="">全部客户</option>
          ${customers.map(({id,name})=>`<option value="${esc(id)}" ${customer===id?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
        ${ui.extraFilters||''}
        <label>排序<select id="order-sort"><option value="due" ${orderSort==='due'?'selected':''}>交期优先</option>
          <option value="id" ${orderSort==='id'?'selected':''}>订单编号倒序</option></select></label>
      </div>
      ${viewSwitch('订单视图','order-view',[['board','履约看板','board'],['timeline','时间线','timeline'],['table','列表','list']],orderView)}
    </div>
    <div class="cockpit-results" aria-live="polite">
      <span>符合 <b>${matched}</b> / ${total} 单${remote&&!ui.list&&matched>visible.length?' · 已载入 '+visible.length+' 单':''}</span>
      ${metric!=='all'?`<span class="mode">${controls.find(([id])=>id===metric)[1]}</span>`:''}
      ${hasFilters?'<button class="ui-link" data-action="clear-order-filters">清除筛选</button>':''}
      ${ui.paging||''}${stepControls('滚动订单视图')}
    </div>`;
  const content=`${visible.length?(orderView==='board'?board(visible,args):(orderView==='timeline'?dateTimeline(chunk,args):orderTable(chunk,args))+moreOrders(visible.length,limit))
    :hasFilters?emptyState('当前筛选下暂无订单','请更换条件或查看全部订单','filter','<button class="ui-secondary" data-action="clear-order-filters">查看全部订单</button>')
    :emptyState('暂无订单',remote?'当前车间没有可查看的订单':'登记订单后即可跟踪履约进度','clipboard')}
    ${remote&&model.nextCursor?'<button class="more-orders ui-secondary" data-action="api-more">加载更多订单</button>':''}`;
  return ui.list?ui.list.wrap(heading,content):heading+content;
}
