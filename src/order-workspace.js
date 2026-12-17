import {shortcut} from './assistant/surface.js';
import {table} from './engineering/ui.js';
import {versionsDelivery,drawingField,deliveryTrace} from './engineering/change-view.js';
import { icon } from './surfaces.js';
import { stageTracker, sectionTitle, workspaceHeader, workspaceTabs, activityList } from './workbench.js';
import { renderArrangement } from './production-arrangement.js';
import { releaseSummary,qualityNotice } from './quality-view.js';
import { renderInspection } from './inspection-view.js';
import { deliveryStatus } from './order-fulfillment.js';
import { escapeHtml as esc, renderFiles } from './workflow.js';
import { orderItems, itemPhase } from './order-items.js';
import { orderStage, stages, orderDates, orderRisks, localDay, isoDay } from './order-timeline.js';

const tabs=[
  ['overview','订单概览'],['technical','产品与技术准备'],['plan','生产安排'],
  ['execution','生产执行'],['quality','质量与异常'],['delivery','交付记录'],['history','履约记录']
];
const phaseLabels={prepare:'待技术准备',arrange:'生产安排',production:'生产执行',complete:'已完工'};
const datesLabel=day=>day===null?'—':isoDay(day);

export function showArrangement(order,canPlan){
  const dates=orderDates(order);
  return canPlan||[dates.planStart,dates.planEnd,dates.forecast].some(day=>day!==null);
}

export function orderWorkspace(order,tab,{badge,button,linked,progress,orderLabel,canPlan,canDeliver,canRegisterDelivery=true,itemControls,current,gauges=[],fromQueue=false}){
  const items=orderItems(order);
  const stage=orderStage(order);
  const dates=orderDates(order);
  const risks=orderRisks(order,stage,dates,localDay());
  const operations=order.operations;
  const exceptions=operations.filter(op=>['异常','待判定'].includes(op.state));
  const pending=order.items?.filter(item=>!item.processVersionId).length??Number(stage==='prepare');
  const history=[...(order.history??[])].reverse();
  const steps=stageTracker(stages.map(({id,label})=>[id,label]),stage);
  const phaseName=stages.find(({id})=>id===stage)?.label;
  const firstOp=operations.find(op=>op.state==='执行中'&&op.machine);
  const waitingOp=operations.find(op=>op.state==='待安排')??operations.find(op=>op.state==='待领');
  const readableArrangement=showArrangement(order,canPlan);
  const demoWaiting=!canPlan&&stage==='arrange';
  const waitingHint=waitingOp
    ?`${esc(waitingOp.name)} · ${waitingOp.machine?esc(waitingOp.machine)+' · '+esc(waitingOp.state):'待分配工位'}`
    :'';
  const reports=tab!=='execution'?[]:order.items?items.flatMap(item=>item.batches.flatMap(batch=>(batch.reports??[]).map(report=>({...report,product:item.name,batch:batch.number})))):order.reports??[];
  const recent=history.slice(0,4);

  const records=entries=>activityList(entries,'暂无履约记录');
  const risksMarkup=risks.length?risks.map(risk=>`<span class="cockpit-risk" data-tone="${risk.tone}">${esc(risk.label)}</span>`).join(' '):'<span class="muted">暂无交期或执行风险</span>';
  const productRows=tab!=='overview'?'':items.map(item=>{
    const phase=item.batches?phaseLabels[itemPhase(item)]:phaseName;
    return `<tr><td><b>${esc(item.name)}</b></td><td>${badge(phase)}</td>
      <td>${esc(item.processVersion??(item.batches||stage==='prepare'?'待关联':'—'))}</td>
      <td class="table-progress"><span>${orderLabel(item)}</span>${progress(item)}</td>
      <td>${item.batches?item.batches.length:'—'}</td></tr>`;
  }).join('');
  const editableDates=(fields,label)=>`<form id="order-schedule" data-id="${esc(order.id)}">
    ${fields.map(([field,name])=>`<label>${name}<input type="date" name="${field}" value="${esc(order.schedule?.[field])}"></label>`).join('')}
    <button type="submit" class="workflow-button">${label}</button><p id="schedule-status" role="status"></p></form>`;
  const waitingQuantity=order.items?.reduce((total,item)=>total+item.quantity-item.batches
    .reduce((sent,batch)=>sent+(batch.released?batch.quantity:0),0),0)??0;
  const overview=()=>`<div class="order-work-grid"><div class="order-work-stack">
    <article class="work-card">${sectionTitle('process','履约阶段')} ${steps}</article>
    <article class="work-card">${sectionTitle('chart','产品进度',items.length+' 项')} <div class="table-wrap"><table><thead><tr>
      <th>产品</th><th>阶段</th><th>工艺版本</th><th>合格件数</th><th>加工批次</th>
      </tr></thead><tbody>${productRows}</tbody></table></div></article>
    <article class="work-card">${sectionTitle('history','近期动态',recent.length?'最近 '+recent.length+' 条':'')} ${records(recent)}</article></div>
    <aside class="order-work-stack"><article class="work-card">${sectionTitle('calendar','交期与风险')}
      <dl><dt>要求交期</dt><dd>${datesLabel(dates.due)}</dd><dt>预计交付（人工）</dt><dd>${datesLabel(dates.forecast)}</dd></dl>
      <div class="work-risks">${risksMarkup}</div>
      ${canPlan?editableDates([['forecast','预计交付日期']],'保存预计交付'):''}
      ${exceptions.length?`<ul>${exceptions.map(op=>`<li>${esc(op.machine??'')} ${esc(op.note??op.name+' · '+op.state)}</li>`).join('')}</ul>`:''}
      </article><article class="work-card">${sectionTitle('clipboard','待跟进')}
      ${stage==='register'?button('编辑并登记','edit-order',order.id):pending?`<p>${pending} 项产品待技术准备</p>${button('查看技术准备','order-work-tab','technical')}`:''}
      ${qualityNotice(order,button)}
      ${firstOp?`<p>${esc(firstOp.name)} · ${button(esc(firstOp.machine),'locate-machine',esc(firstOp.machine))}</p>`:''}
      ${stage==='complete'&&!order.quality?.reviews?'<p>生产完工，待交付</p>'+button('查看交付记录','order-work-tab','delivery'):''}
      ${canPlan&&waitingQuantity?`<p>${waitingQuantity} 件未下达</p>${button('查看生产安排','order-work-tab','plan')}`:''}
      ${waitingHint?`<p>${waitingHint}</p>`:''}
      ${demoWaiting?`<p class="muted">预置订单仅供查看。</p>
        ${readableArrangement?button('查看生产安排','order-work-tab','plan'):''}`:''}
      ${waitingOp?.machine&&!demoWaiting?button('查看生产执行','order-work-tab','execution'):''}
      ${stage!=='register'&&!pending&&!order.hold&&!order.quality?.reviews&&!exceptions.length&&!firstOp&&!waitingQuantity&&!waitingOp&&!demoWaiting&&stage!=='complete'?'<p class="muted">暂无当前待跟进事项</p>':''}
      </article></aside></div>`;

  const dateRows=[
    ['开工',dates.planStart,dates.actualStart],['完工',dates.planEnd,dates.actualEnd],
    ['交付',dates.forecast,dates.delivered]
  ];
  const plan=()=>`<div class="order-work-stack">
    ${canPlan?(order.items?renderArrangement(order,current,{button,badge}):`<article class="work-card">
      ${sectionTitle('process','批次安排与下达')} <p>历史订单按整批执行。${linked(order).length?' 关联工位 '+esc(linked(order).join(' · ')):''}</p>
      ${order.lifecycle&&order.lifecycle!=='已发布'?button('查看技术准备与下达','order',order.id):''}</article>`):demoWaiting?`<article class="work-card">
      ${sectionTitle('clipboard','开工准备')} <p>${waitingHint||'等待开工'}</p>
      <p class="muted">${order.processVersion?'':'工艺版本未登记。'} 预置订单仅供查看，新建订单可关联已发布工艺并下达批次。</p>
      ${button('查看工序','order-work-tab','execution')}</article>`:''}
    <article class="work-card">
      ${sectionTitle('calendar','计划与实际')} <div class="table-wrap"><table><thead><tr><th>里程碑</th><th>计划 / 预计（人工）</th><th>实际</th></tr></thead><tbody>
      ${dateRows.map(([label,planned,actual])=>`<tr><td>${label}</td><td>${datesLabel(planned)}</td><td>${datesLabel(actual)}</td></tr>`).join('')}
      </tbody></table></div>
      ${canPlan?`<details class="arrangement-split"><summary>${icon('chevron')}维护生产计划日期</summary>
        <p class="muted">用于比较计划与实际。预计交付可在订单概览维护。</p>
        ${editableDates([['planStart','计划开工'],['planEnd','计划完工']],'保存计划日期')}</details>`:''}
    </article></div>`;

  const route=(ops,quantity)=>ops.length?`<ol class="order-work-route">${ops.map((op,i)=>`<li data-state="${esc(op.state)}">
      <header><span class="work-index">${String(i+1).padStart(2,'0')}</span><b>${esc(op.name)}</b>${badge(op.state)}</header>
      <div>${op.machine?button(esc(op.machine),'locate-machine',esc(op.machine)):'<small>待分配工位</small>'}
      <span>${op.done} / ${quantity} 件</span></div>
      <progress value="${op.done}" max="${quantity}" aria-label="${esc(op.name)}处理进度"></progress>
      ${op.note?`<small>${esc(op.note)}</small>`:''}</li>`).join('')}</ol>`:'<p class="muted">暂无执行工序</p>';
  const execution=()=>`<div class="order-work-stack"><article class="work-card">${sectionTitle('process','批次与工序流转')}
    ${order.items?items.map(item=>`<section class="order-work-product"><h3>${esc(item.name)}</h3>
      ${item.batches.length?item.batches.map((batch,i)=>`<details class="order-work-batch" ${i===0||(batch.released&&batch.good<batch.quantity)?'open':''}>
        <summary>批次 ${batch.number} <small>${batch.good} / ${batch.quantity} 件合格</small>${badge(!batch.released?'待下达':batch.operations.find(op=>op.state!=='已完成')?.state??'已完成')}</summary>
        ${batch.released?route(batch.operations,batch.quantity):'<p class="muted">待下达</p>'}</details>`).join(''):'<p class="muted">暂无加工批次</p>'}
      </section>`).join(''):route(operations,order.quantity)}</article>
    <article class="work-card">${sectionTitle('history','报工记录',reports.length+' 条')} ${reports.length?`<div class="table-wrap"><table><thead><tr>
      <th>时间</th><th>产品 / 批次</th><th>工序</th><th>工位</th><th>操作人</th><th>处理件数</th><th>待判定</th>
      </tr></thead><tbody>${reports.slice().sort((a,b)=>(b.recordedAt??0)-(a.recordedAt??0)).map(report=>`<tr>
      <td>${esc(report.time??'时间未记录')}</td><td>${esc(report.product??order.name)}${report.batch?' · '+report.batch:''}</td>
      <td>${esc(report.operation)}</td><td>${esc(report.machine??'—')}</td><td>${esc(report.operator??'未记录')}</td><td>${report.quantity}</td><td>${report.hold??'—'}</td></tr>`).join('')}</tbody></table></div>`:
      '<p class="muted">暂无逐笔报工记录。已有加工数量可在工序中查看。</p>'}</article></div>`;
  const technical=()=>`<article class="work-card">${sectionTitle('category','产品与技术准备')}${order.items?itemControls():`
    <p>${esc(order.name)} · ${esc(order.processVersion??'工艺版本未登记')}</p>${renderFiles(order)}
    ${button('打开快捷详情','order',order.id)}`}</article>`;
  const legacyQualityHistory=history.filter(entry=>entry.action.startsWith('质量判定')&&!entry.inspectionRecord);
  const quality=tab==='quality'?renderInspection(order,exceptions,button,
    legacyQualityHistory.length?records(legacyQualityHistory):'',gauges):'';
  const status=tab==='delivery'?deliveryStatus(order):[];
  const shippable=status.filter(row=>row.available);
  const completed=status.reduce((total,row)=>total+row.shipped,0);
  const delivery=()=>`<div class="order-work-stack">${releaseSummary(order,status)}${versionsDelivery(status)}<article class="work-card">${sectionTitle('truck','交付进度',completed+' / '+order.quantity+' 件')}
    ${qualityNotice(order,button)}
    ${table(['产品','要求数量','报工合格','实测冻结','已放行','已交付','可交付'],status.map(({item,shipped,available,released,frozen})=>
      [esc(item.name),item.quantity,item.good,frozen,released,shipped,'<strong>'+available+'</strong>']))}
    ${canDeliver&&shippable.length&&!canRegisterDelivery?'<p class="muted">当前角色可核对放行数量。请由计划员登记交付。</p>':canDeliver&&shippable.length?`<form id="order-delivery" class="fulfillment-form" data-id="${esc(order.id)}">
      <label>交付产品<select name="itemId">${shippable.map(({item,available})=>`<option value="${esc(item.id)}" data-available="${available}">${esc(item.name)} · 可交付 ${available} 件</option>`).join('')}</select></label>
      ${drawingField(shippable[0])}
      <label>本次交付<input name="quantity" type="number" min="1" step="1" max="${shippable[0].available}" placeholder="最多 ${shippable[0].available} 件" required></label>
      <label>实际日期<input name="date" type="date" value="${isoDay(localDay())}" max="${isoDay(localDay())}" required></label>
      <label>交付单号<input name="reference" placeholder="选填" maxlength="80"></label>
      <button type="submit" class="workflow-button">登记交付</button><p class="fulfillment-error" role="alert"></p>
    </form>`:canDeliver?'<p class="muted">'+(order.deliveredOn?'已完成全部交付。':'暂无可交付的已放行件。')+'</p>':'<p class="muted">'+(order.lifecycle==='草稿'?'请先登记订单。':'预置订单仅供查看。')+'</p>'}
    </article><article class="work-card">${sectionTitle('history','历次交付')}
    ${table(['日期','交付单号','产品','交付批次','数量'],(order.deliveries??[]).toReversed().map(entry=>
      [esc(entry.date),esc(entry.reference||'—'),esc(entry.product),esc(entry.allocations?.map(a=>'批次 '+a.number+(a.drawing?' · '+a.drawing+' 图 · '+a.packageCode:'')+' · '+a.quantity+' 件').join('、'))||'未分批',entry.quantity]),'暂无交付记录')}
    </article>${deliveryTrace(order)}</div>`;
  const panels={overview,technical,plan,execution,quality:()=>quality,delivery,history:()=>`<article class="work-card">${sectionTitle('history','履约记录',history.length+' 条')} ${records(history)}</article>`};

  const header=workspaceHeader({
    back:fromQueue?'返回质量与异常待办':'返回订单驾驶舱',action:'order-work-back',caption:'订单详情',title:order.id+' · '+order.name,
    visual:`<span class="work-emblem">${icon('clipboard')}</span>`,status:badge(order.state),
    meta:`<p>${esc(order.customer)}${order.customerNumber?' · '+esc(order.customerNumber):''}</p>
      ${order.remarks?`<p>${esc(order.remarks)}</p>`:''}`,
    tools:`<div class="order-work-header-progress"><span>${order.items?'报工合格':'合格进度'}</span><strong>${orderLabel(order)}</strong>${progress(order)}</div>
      ${shortcut('分析交付','这单还能交付多少件？')}
      ${order.items?.some(i=>i.requirement)?`<button class="ui-secondary" data-action="eng-reorder" data-id="${esc(order.id)}">${icon('copy')}返单</button>`:''}
      ${linked(order).length?`<button class="ui-secondary" data-action="locate" data-id="${esc(order.id)}">${icon('locate')}车间定位</button>`:''}`
  });
  const sections=tabs.filter(([id])=>id!=='plan'||readableArrangement);
  return header+workspaceTabs('订单详情视图','order-work-tab',sections,tab)+panels[tab]();
}
