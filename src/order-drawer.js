import {sameProduct,resolveProduct} from './product-identity.js';
import { cockpitContext } from './order-cockpit.js';
import { renderOrderItems } from './order-items-view.js';
import { escapeHtml as esc, filesFor, fileRows } from './workflow.js';
import { icon } from './surfaces.js';
import { card, field, activityLog } from './detail-cards.js';

function overview(order, context){
  const {stage,stageName,risks,operation,next,pending}=context;
  const due=risks.find(r=>r.type==='due');
  const issue=risks.find(r=>r.type==='exception');
  const complete=stage==='complete'||stage==='delivered';
  const tone=issue?'danger':complete?'success':'normal';
  const status=issue?.label??(stage==='register'?order.state:stageName);
  const tag=`<span class="detail-phase" data-tone="${tone}">
    ${issue?icon('alert'):complete?icon('done'):''}${esc(status)}</span>`;
  return card('overview','product',order.name,tag,`
    ${field('building','客户',`<b>${esc(order.customer)}</b>`)}
    ${order.customerNumber?field('order','客户订单号',`<b>${esc(order.customerNumber)}</b>`):''}
    ${field('calendar','要求交期',`<b>${esc(order.due)}</b>
      ${due?`<span class="due-hint" data-tone="${due.tone}">${esc(due.label)}</span>`:''}`)}
    <div class="detail-note" data-tone="${tone}">
      ${operation?.note?`<div>${icon('warning')}<strong>${operation.machine?esc(operation.machine)+' · ':''}${esc(operation.note)}</strong></div>`:''}
      ${order.quality?.reviews?`<div>${icon('shield')}<strong>实测冻结 ${order.quality.frozen} 件 · 已放行 ${order.good-order.quality.frozen} 件</strong></div>`:''}
      ${risks.filter(r=>r.type==='exception'&&r!==issue).map(r=>`<div>${icon('warning')}${esc(r.label)}</div>`).join('')}
      ${pending&&stage!=='prepare'?`<div>${icon('process')}${pending} 项产品待技术准备</div>`:''}
      <div>${icon('next')}<span>下一步</span>${esc(next)}</div>
    </div>
    ${order.remarks?`<p class="detail-remarks">${esc(order.remarks)}</p>`:''}`,true);
}

function operations(order, highlighted, report, {button,metric}){
  if(!order.operations.length)return '<p class="muted">尚未安排工序</p>';
  return `<table class="order-operations" aria-label="执行工序">
    <thead><tr><th>工序</th><th>工位</th><th>状态</th><th>累计处理</th></tr></thead>
    <tbody>${order.operations.map(op=>`<tr>
      <td>${esc(op.name)}</td>
      <td>${op.machine?button(esc(op.machine),'machine',esc(op.machine)):'待分配'}</td>
      <td><span class="operation-state" data-state="${esc(op.state)}">${esc(op.state)}</span></td>
      <td>${op.done} / ${order.quantity} 件</td>
    </tr>${op.note&&op!==highlighted?`<tr><td colspan="4">${esc(op.note)}</td></tr>`:''}`).join('')}</tbody>
  </table>
  ${order.batch&&report.phase!=='reported'?metric('本批待检',order.batch+' 件'):''}
  ${order.batch&&report.phase==='reported'?metric('最近报工 · QC-01','+'+report.good+' 件合格')+metric('待判定',order.hold+' 件'):''}`;
}

function production(order, context, options){
  const {orderLabel,progress,versions,report}=options;
  const body=order.items?renderOrderItems(order,versions,options,'drawer'):operations(order,context.operation,report,options);
  return card('production','chart','生产进度',
    `<span class="detail-brief">${orderLabel(order)}</span><b class="detail-percent">${order.percent}%</b>`,
    `<div class="detail-quantity"><span>合格数量</span><span><b>${order.good}</b> / ${order.quantity} 件</span></div>
      ${progress(order)}${body}`,true);
}

function preparation(order, {versions,button}){
  const available=versions.filter(v=>sameProduct(v,order)&&v.lifecycle==='已发布');
  return `<div class="order-preparation">
    <label class="review-note">选择已发布版本<select id="version-choice"><option value="">请选择</option>
      ${available.map(v=>`<option value="${esc(v.id)}" ${order.processVersionId===v.id?'selected':''}>${esc(v.version)} · ${v.operations.length} 道工序 · ${v.files.length} 份资料</option>`).join('')}
    </select></label>
    <div class="workflow-actions">${button('关联工艺','bind-process',order.id)}${button('新建工艺版本','order-process',order.id)}${button('复用工艺模板','order-template',order.id)}${button('编辑订单','edit-order',order.id)}</div>
    <p class="muted">${available.length?'选定版本后可直接发布生产。':'暂无已发布工艺，请新建并审核发布。'}</p>
    <p id="workflow-error" role="alert"></p>
    <div class="workflow-actions">${button('发布生产','publish',order.id)}</div>
  </div>`;
}

function documents(order, options){
  const {catalog,button}=options;
  const editable=!order.items&&order.lifecycle&&order.lifecycle!=='已发布';
  const groups=(order.items??[order]).map(item=>({item,files:filesFor(item)}));
  const count=groups.reduce((n,g)=>n+g.files.length+(g.item.batches??[]).reduce((a,b)=>a+(b.basis?.files.length??0),0),0);
  const version=order.processVersion?esc(order.processVersion)+' · ':editable?'待关联 · ':'';
  const rows=groups.map(({item,files})=>{
    const product=resolveProduct(item,catalog);
    if(item.requirement)return `<div class="detail-doc-group"><strong>${esc(item.name)} · ${esc(item.processVersion||'待准备')}</strong>
      <small>批次资料见生产进度</small>${product?button('查看产品档案'+icon('external'),'order-product',product.id):''}</div>`;
    return `<div class="detail-doc-group" ${order.items?`data-item="${esc(item.id)}"`:''}>
      ${order.items?`<strong>${esc(item.name)}${item.processVersion?' · '+esc(item.processVersion):''}</strong>`:''}
      ${fileRows(files)}
      ${product?button('查看产品档案'+icon('external'),'order-product',product.id):''}
    </div>`;
  }).join('');
  return card('documents','category','技术资料',`<span class="detail-value">${version}${count} 份文件</span>`,
    (editable?preparation(order,options):'')+rows);
}

function history(order){
  const logs=order.history??[];
  const summary=order.lifecycle||(logs.length?logs.length+' 条记录':'暂无记录');
  return card('history','history',order.items?'订单记录':'审核与发布',
    `<span class="detail-value" data-state="${esc(order.lifecycle)}">${esc(summary)}</span>`,
    activityLog(logs));
}

export function orderDrawer(order, options){
  const context=cockpitContext(order);
  return overview(order,context)+production(order,context,options)+documents(order,options)+history(order);
}
