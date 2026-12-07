import { deliveryStatus } from './order-fulfillment.js';
import { escapeHtml as esc } from './workflow.js';
import { stages, orderStage, orderDates, orderRisks, localDay, isoDay } from './order-timeline.js';

const windowDays=14;
const controls=[
  ['open','未交付订单'],
  ['prepare','待技术准备'],
  ['due','交期风险'],
  ['exception','异常受阻'],
  ['complete','完工待交付']
];
const stageLabel=id=>stages.find(stage=>stage.id===id).label;
const activeOperation=order=>order.operations.find(op=>['异常','待判定'].includes(op.state))
  ??order.operations.find(op=>op.state==='执行中')
  ??order.operations.find(op=>['待领','待安排'].includes(op.state));

function matchesMetric(row,metric){
  if(metric==='all') return true;
  if(metric==='open') return row.stage!=='delivered';
  if(metric==='prepare'&&row.order.items) return row.order.items.some(item=>!item.processVersionId);
  if(metric==='due'||metric==='exception') return row.risks.some(risk=>risk.type===metric);
  return row.stage===metric;
}
function riskLabels(risks){
  return risks.map(risk=>`<span class="cockpit-risk" data-tone="${risk.tone}">${risk.label}</span>`).join('');
}

export function cockpitContext(order){
  const stage=orderStage(order);
  const risks=orderRisks(order,stage,orderDates(order),localDay());
  const operation=activeOperation(order);
  const next={
    register:'补齐基础信息并登记',
    prepare:'关联已发布的工艺版本',
    arrange:order.lifecycle&&order.lifecycle!=='已发布'?'核对工艺与工位后发布生产':operation?.state==='待领'?'等待工位开工':'安排开工工位',
    production:operation?.state==='异常'?'确认异常原因并协调恢复':order.state==='待判定'?'处理待判定数量':'跟进批次与报工',
    complete:'等待交付',
    delivered:'交付完成'
  }[stage];
  const pending=order.items?.filter(item=>!item.processVersionId).length;
  return `<section class="cockpit-context"><div>${riskLabels(risks)}<span class="mode">${stageLabel(stage)}</span></div>
    ${operation?.note?`<p>${esc(operation.machine)} · ${esc(operation.note)}</p>`:''}
    ${pending&&stage!=='prepare'?`<p>${pending} 项产品待技术准备</p>`:''}
    <p><small>下一步</small> ${next}</p></section>`;
}

const shippedCount=order=>deliveryStatus(order).reduce((sum,line)=>sum+line.shipped,0);

function board(rows,{selected,progress,orderLabel,badge,button,linked,stageFilter}){
  return `<div class="cockpit-scroll"><div class="cockpit-board" aria-label="履约看板">${stages
    .filter(stage=>stageFilter==='all'||stage.id===stageFilter)
    .map(stage=>{
      const stageRows=rows.filter(row=>row.stage===stage.id);
      return `<section class="cockpit-lane"><h2>${stage.label}<b>${stageRows.length}</b></h2>
        <div class="cockpit-cards">${stageRows.map(({order,risks})=>`
          <article class="cockpit-card" data-selected="${selected===order.id}">
            <button class="cockpit-card-main" data-action="order" data-id="${esc(order.id)}">
              <span class="cockpit-card-top"><strong>${esc(order.id)}</strong>${badge(order.state)}</span>
              <b class="cockpit-product">${esc(order.name)}</b>
              <small>${esc(order.customer)}</small>
              <span class="cockpit-card-meta"><span>交期 ${esc(order.due)}</span><span>${orderLabel(order)}</span></span>
              ${progress(order)}
              ${shippedCount(order)?`<small>已交付 ${shippedCount(order)} / ${order.quantity} 件</small>`:''}
              ${risks.length?`<span class="cockpit-risks">${riskLabels(risks)}</span>`:''}
            </button>
            ${linked(order).length?`<div class="cockpit-card-foot"><small>${esc(linked(order).join(' · '))}</small>${button('车间定位','locate',esc(order.id))}</div>`:''}
          </article>`).join('')||'<p class="cockpit-no-cards">暂无订单</p>'}</div></section>`;
    }).join('')}</div></div>`;
}

function orderTable(rows,{selected,progress,orderLabel,badge,button,linked}){
  return `<div class="table-wrap cockpit-scroll"><table class="cockpit-table"><thead><tr>
    <th>订单 / 产品</th><th>客户</th><th>要求交期</th><th>履约阶段 / 状态</th><th>技术准备</th><th>合格进度</th><th>风险</th><th>关联工位</th><th>操作</th>
    </tr></thead><tbody>${rows.map(({order,stage,risks})=>`<tr data-selected="${selected===order.id}" data-action="order" data-id="${esc(order.id)}">
      <td>${button(`<strong>${esc(order.id)}</strong>`,'order',esc(order.id))}<small>${esc(order.name)}</small></td>
      <td>${esc(order.customer)}</td><td>${esc(order.due)}</td><td>${badge(order.state)}<small>${stageLabel(stage)}</small></td>
      <td>${order.items?order.items.filter(item=>item.processVersionId).length+' / '+order.items.length+' 项就绪':order.processVersion?esc(order.processVersion):order.lifecycle&&order.lifecycle!=='已发布'?'待关联':'已准备'}</td>
      <td class="table-progress">${orderLabel(order)}${progress(order)}${shippedCount(order)?`<small>已交付 ${shippedCount(order)} 件</small>`:''}</td>
      <td><div class="cockpit-risks">${riskLabels(risks)||'—'}</div></td>
      <td>${esc(linked(order).join(' · ')||'待分配')}</td>
      <td class="row-actions">${button('查看详情','order',esc(order.id))}${linked(order).length?button('车间定位','locate',esc(order.id)):''}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function dateTimeline(rows,{offset,today,selected,orderLabel}){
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
  return `<div class="cockpit-date-controls"><div class="cockpit-date-legend">
      <span class="plan">计划</span><span class="actual">实际生产</span><span class="forecast">预计交付</span><span class="due">要求交期</span><span class="delivered">实际交付</span>
    </div><div aria-label="时间窗口">
      <button data-action="order-date" data-id="prev">‹ 前一周</button>
      <button data-action="order-date" data-id="today">回到今天</button>
      <button data-action="order-date" data-id="next">后一周 ›</button>
    </div></div>
    <div class="cockpit-scroll cockpit-date-wrap"><div class="cockpit-dates">
      <div class="cockpit-date-heading"><b>订单 / 产品</b><div>${days.map(day=>`<span class="${day===today?'today':''}" title="${isoDay(day)}">${isoDay(day).slice(5).replace('-','/')}${day===today?'<small>今天</small>':''}</span>`).join('')}</div></div>
      ${rows.map(({order,stage,dates,risks})=>{
        const running=order.operations.some(op=>op.state==='执行中')&&!risks.some(risk=>risk.type==='exception');
        const actualEnd=dates.actualEnd??(running?today:dates.lastOperation??dates.actualStart);
        const hasMarker=[dates.due,dates.registered,dates.forecast,dates.delivered,...dates.shipments].some(day=>day!==null&&days.includes(day));
        const overlaps=(from,to)=>from!==null&&to!==null&&from<=to&&from<=end&&to>=start;
        const hasWindowData=hasMarker||overlaps(dates.planStart,dates.planEnd)||overlaps(dates.actualStart,actualEnd);
        return `<div class="cockpit-date-row" data-selected="${selected===order.id}">
          <button data-action="order" data-id="${esc(order.id)}"><span><b>${esc(order.id)}</b><small>${stageLabel(stage)}</small></span>
          <span><span>${esc(order.name)}</span><small>${orderLabel(order)}</small></span><span><small>交期 ${esc(order.due)}</small>${riskLabels(risks)}</span></button>
          <div class="cockpit-date-track" style="--days:${windowDays}">
            ${todayBand}${bar(dates.planStart,dates.planEnd,'plan','计划生产')}${bar(dates.actualStart,actualEnd,'actual','实际生产')}
            ${point(dates.registered,'registered','登记')}${point(dates.due,'due','要求交期')}${point(dates.forecast,'forecast','预计交付')}${dates.shipments.filter(day=>day!==dates.delivered).map(day=>point(day,'delivered','部分交付')).join('')}${point(dates.delivered,'delivered','交付完成')}
            ${hasWindowData?'':'<small class="cockpit-date-empty">本时间窗口无记录</small>'}
            ${dates.due!==null&&!days.includes(dates.due)?`<button class="cockpit-jump-due" data-action="order-due" data-id="${dates.due}">定位交期</button>`:''}
          </div></div>`;
      }).join('')}
    </div></div>
    <p class="cockpit-date-note">灰点表示登记。日期来自订单记录与预置排期，尚未记录的日期留空。</p>`;
}

export function renderCockpit(orders,options,ui){
  const { filter,stageFilter,orderView,orderSort,metric,customer,offset }=options;
  const today=localDay();
  const rows=orders.map(order=>{
    const stage=orderStage(order);
    const dates=orderDates(order);
    return {order,stage,dates,risks:orderRisks(order,stage,dates,today)};
  });
  const visible=rows.filter(row=>
    (filter==='全部'||(filter==='异常订单'?matchesMetric(row,'exception'):row.order.state===filter))&&
    (stageFilter==='all'||row.stage===stageFilter)&&matchesMetric(row,metric)&&(!customer||row.order.customer===customer))
    .sort((a,b)=>orderSort==='due'
      ?(a.dates.due??Infinity)-(b.dates.due??Infinity)||a.order.id.localeCompare(b.order.id)
      :b.order.id.localeCompare(a.order.id));
  const customers=[...new Set(orders.map(order=>order.customer))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  const statuses=['已登记','草稿','待审核','已审核','已退回','待开工','生产中','受阻','待判定','已完成','异常订单'];
  const args={...ui,offset,today,stageFilter};
  const hasFilters=filter!=='全部'||stageFilter!=='all'||metric!=='all'||Boolean(customer);
  return `<header class="list-head"><h1>订单履约驾驶舱</h1><button class="workflow-button cockpit-new" data-action="new-order">＋ 新增订单</button></header>
    <section class="cockpit-kpis" aria-label="订单指标">${controls.map(([id,label])=>`
      <button data-tone="${id}" data-action="order-metric" data-id="${id}" aria-pressed="${metric===id}">
        <span>${label}</span><strong>${rows.filter(row=>matchesMetric(row,id)).length}</strong>
      </button>`).join('')}</section>
    <div class="cockpit-toolbar">
      <div class="cockpit-filters">
        <label>阶段<select id="cockpit-stage"><option value="all">全部阶段</option>
          ${stages.map(stage=>`<option value="${stage.id}" ${stageFilter===stage.id?'selected':''}>${stage.label}</option>`).join('')}</select></label>
        <label>状态<select id="cockpit-state"><option>全部</option>
          ${statuses.map(state=>`<option ${filter===state?'selected':''}>${state}</option>`).join('')}</select></label>
        <label>客户<select id="cockpit-customer"><option value="">全部客户</option>
          ${customers.map(name=>`<option value="${esc(name)}" ${customer===name?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
        <label>排序<select id="order-sort"><option value="due" ${orderSort==='due'?'selected':''}>交期优先</option>
          <option value="id" ${orderSort==='id'?'selected':''}>订单编号倒序</option></select></label>
      </div>
      <div class="switch-view" aria-label="订单视图">${[['board','履约看板'],['timeline','时间线'],['table','列表']].map(([id,label])=>`<button data-action="order-view" data-id="${id}" aria-pressed="${orderView===id}">${label}</button>`).join('')}</div>
    </div>
    <div class="cockpit-results" aria-live="polite">
      <span>显示 <b>${visible.length}</b> / ${rows.length} 单</span>
      ${metric!=='all'?`<span class="mode">${controls.find(([id])=>id===metric)[1]}</span>`:''}
      ${hasFilters?'<button data-action="clear-order-filters">清除筛选</button>':''}
    </div>
    ${visible.length||orderView==='board'?(orderView==='board'?board(visible,args):orderView==='timeline'?dateTimeline(visible,args):orderTable(visible,args))
    :'<div class="order-empty">当前筛选下暂无订单 <button data-action="clear-order-filters">查看全部订单</button></div>'}`;
}
