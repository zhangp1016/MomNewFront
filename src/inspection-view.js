import {option,tag} from './engineering/ui.js';
import {basisFor} from './engineering/batches.js';
import { icon } from './components/icons.js';
import {releaseSummary,reviewForms,reviewHistory} from './quality-view.js';
import {deliveryStatus} from './order-fulfillment.js';
import {openFindings} from './quality-release.js';
import { sectionTitle } from './workbench.js';
import { escapeHtml as esc } from './workflow.js';
import { inspectionPending, inspectionReports } from './inspection-records.js';
import { isoDay, localDay } from './order-timeline.js';

function gaugeSelect(gauges,value,defaultField=false){
  if(!gauges?.length&&!value)return '';
  return `<label>${defaultField?'默认量具':'本行量具'}
    <select name="${defaultField?'defaultGauge':'gauge'}">
    ${option('',defaultField?'未指定':'沿用默认量具')}
    ${value&&!gauges.some(g=>g.id===value)?option(value,'历史记录 · 实物已缺失',value):''}
    ${gauges.map(g=>option(g.id,g.code+' · '+g.name+(g.disabled?'（已停用）':''),value)).join('')}</select></label>`;
}
export const measurementRow=(row={},gauges=[])=>`<div class="inspection-measurement">
  <label>单件编号<input name="serial" maxlength="80" value="${esc(row.serial)}"></label>
  <label>检验项目<input name="measureItem" maxlength="80" value="${esc(row.item)}" required></label>
  <label>要求 / 公差<input name="requirement" maxlength="100" value="${esc(row.requirement)}" required></label>
  <label>实测值<input name="actual" maxlength="100" value="${esc(row.actual)}" required></label>
  <label>判定<select name="result">${['合格','不合格','待判定'].map(result=>
    `<option ${result===row.result?'selected':''}>${result}</option>`).join('')}</select></label>
  ${gaugeSelect(gauges,row.gaugeId)}
  <button type="button" data-action="remove-inspection-row" aria-label="移除实测明细">${icon('trash')}</button>
  ${row.gauge?`<small class="rs-calibration">上次保存　${esc(row.gauge.code)} · ${esc(row.gauge.certificate||'无证书')} · ${esc(row.gauge.measuredAt)}
    ${row.gauge.reason?tag(row.gauge.reason+' · 需复核','warn'):tag('校准有效','ok')}</small>`:''}</div>`;

const recordName=index=>index<0?'历史待判定':'终检记录 '+(index+1);

function decisionForm(attrs,title,quantity){
  return `<form class="inspection-form fulfillment-form" ${attrs}>
    <b>${esc(title)} · ${quantity} 件待判定</b>
    <label>处理数量<input name="quantity" type="number" min="1" max="${quantity}" value="${quantity}" step="1" required></label>
    <label>处理方式<select name="decision"><option value="accept">确认合格</option><option value="recheck">返工后复检</option></select></label>
    <label>判定说明<input name="reason" placeholder="填写判定依据" maxlength="160" required></label>
    <button type="submit" class="workflow-button">提交判定</button><p class="fulfillment-error" role="alert"></p>
  </form>`;
}

export function renderInspection(order,exceptions,button,legacyHistory,gauges=[]){
  const lines=deliveryStatus(order);
  const reviews=reviewForms(order,lines);
  const batches=order.items?.flatMap(item=>item.batches.filter(batch=>batch.released).map(batch=>({item,batch})))??[];
  const reports=batches.flatMap(({item,batch})=>inspectionReports(batch).map(entry=>({item,batch,...entry})));
  const batchAttrs=(item,batch,index)=>`data-id="${esc(order.id)}" data-item="${esc(item.id)}" data-batch="${esc(batch.id)}" data-report="${index}"`;
  const actions=batches.flatMap(({item,batch})=>[
    ...inspectionReports(batch).filter(entry=>entry.pending>0),
    {index:-1,pending:inspectionPending(batch,-1)}
  ].filter(entry=>entry.pending>0).map(({index,pending})=>
    decisionForm(batchAttrs(item,batch,index),`${item.name} · 批次 ${batch.number} · ${recordName(index)}`,pending)));
  const dispositions=batches.flatMap(({item,batch})=>(batch.dispositions??[]).map(entry=>
    `<li><small>${esc(entry.actor?entry.actor+' · ':'')}${esc(entry.time)}</small><div><b>${esc(item.name)} · 批次 ${batch.number} · ${recordName(entry.report)}</b>
      <span>${entry.decision==='accept'?'确认合格':'返工后复检'} ${entry.quantity} 件 · ${esc(entry.reason)}</span></div></li>`));
  dispositions.push(...reviewHistory(lines));
  const today=isoDay(localDay());
  const previousReports=order.items?[]:inspectionReports(order);
  const previousRecords=previousReports.map(({report})=>`<p class="muted">${esc(report.time??'时间未记录')}
    · ${esc(order.name)} · ${esc(report.operation)} · ${esc(report.machine??'工位未记录')} · 实检 ${report.quantity} 件
    ${report.hold!==undefined?` · 报工合格 ${report.quantity-report.hold} 件 · 报工待判定 ${report.hold} 件`:''}</p>`).join('');
  const faults=exceptions.filter(op=>op.state==='异常');
  return `<div class="order-work-stack">${releaseSummary(order,lines)}
    <article class="work-card quality-outstanding">${sectionTitle('warning','异常与待判定',order.hold?order.hold+' 件待判定':'')}
      ${reviews}
      ${faults.map(op=>`<div class="quality-note" tabindex="-1" data-batch="${esc(op.batchId)}" data-item="${esc(op.itemId)}" data-index="${order.operations.indexOf(op)}">
        ${icon('alert')}<span>${esc(op.productName??order.name)}${op.batchNumber?' · 批次 '+op.batchNumber:''} · ${esc(op.name)} · ${esc(op.note||'工序异常')}</span>
        ${op.machine?button(esc(op.machine),'locate-machine',esc(op.machine)):''}</div>`).join('')}
      ${actions.join('')}
      ${order.hold&&!actions.length?'<p class="muted" data-demo-hold tabindex="-1">预置终检示例仅供查看。可在现场任务重置演示，新建分批订单可提交判定。</p>':''}
      ${!faults.length&&!reviews&&!actions.length&&!order.hold?'<p class="muted">暂无待处理异常</p>':''}
    </article>
    <article class="work-card">${sectionTitle('clipboard','检验记录',reports.length+previousReports.length+' 条')}
    ${reports.map(({item,batch,report,index,pending})=>{
      const attrs=batchAttrs(item,batch,index), details=report.details;
      const basis=basisFor(item,batch,batch.operations.find(op=>op.taskId===report.taskId)??batch.operations.at(-1));
      const spec=basis.files?.find(f=>f.kind==='inspection');
      const drawings=(basis.files??[]).filter(file=>file.kind==='drawing').map(file=>file.name+' '+file.version).join('、');
      const inspectionDate=Number.isFinite(report.recordedAt)?isoDay(localDay(new Date(report.recordedAt))):today;
      const hasOriginalCounts=report.hold!==undefined;
      return `<details class="inspection-record"><summary>${icon('chevron')}<b>${esc(item.name)} · 批次 ${batch.number} · ${recordName(index)}</b>
        <span>${details?.sent?`送检 ${details.sent} 件 · `:''}实检 ${report.quantity} 件${hasOriginalCounts?` · 报工合格 ${report.quantity-report.hold} 件 · ${report.inspection?'待判定 '+pending:'报工待判定 '+report.hold} 件`:''}</span>
        <span class="inspection-state" data-done="${!!details&&!openFindings(report).length}">${openFindings(report).length?'待复核':details?'已补录':'待补录'} · ${esc(details?.date??report.time??'时间未记录')}</span></summary>
        <p class="muted">${esc(report.operation)} · ${esc(report.machine??'工位未记录')} · 批次计划 ${batch.quantity} 件 · 工艺 ${esc(basis.route??'未记录')} · 图纸 ${esc(drawings||basis.reason||'未关联')}</p>
        ${basis.legacy?'':`<div class="eng-hint">${esc(basis.description)} · 检验规范 ${spec?`<button class="ui-link" data-action="eng-preview" data-id="${esc(spec.revisionId)}">${esc(spec.version)} · ${esc(spec.name)}</button>`:esc(basis.reason||'未关联')}</div>`}
        ${report.reinspection?.length?`<p>含复检 ${report.reinspection.map(entry=>recordName(entry.report)+' '+entry.quantity+' 件').join('、')}</p>`:''}
        <form class="inspection-record-form fulfillment-form" ${attrs} data-revision="${details?.revision??0}">
          <label>检验员<input name="inspector" maxlength="80" value="${esc(details?.inspector)}" required></label>
          <label>检验日期<input name="date" type="date" value="${esc(details?.date??inspectionDate)}" max="${today}" required></label>
          <label>本次送检数<input name="sent" type="number" min="${report.quantity}" max="${report.available??batch.quantity}" step="1" value="${details?.sent??report.quantity}" required></label>
          <label>检验报告编号<input name="document" maxlength="80" value="${esc(details?.document)}"></label>
          ${gaugeSelect(gauges,details?.gaugeId,true)}
          ${batch.operations.at(-1).requirements?.some(r=>r.type==='gauge')?
            '<small class="rs-calibration">本工序要求量具追溯。按检验日期核对证书，过期、缺证或规格不符时保留实测并转复核。</small>':''}
          <label class="inspection-file">检验报告附件（最大 1 MB）<input name="attachment" type="file" accept=".pdf,.png,.jpg,.jpeg,.txt,.csv"></label>
          ${details?.attachment?`<button type="button" data-action="download-inspection" ${attrs}>下载 ${esc(details.attachment.name)}</button>`:''}
          <div class="inspection-measurements">
            <div>${(details?.measurements??[]).map(row=>measurementRow(row,gauges)).join('')}</div>
            <button type="button" data-action="add-inspection-row">${icon('plus')}添加实测明细</button>
          </div>
          <p class="inspection-warning" role="status" hidden>不合格或待判定项目将暂缓相关单件放行。未填单件编号时，暂缓整个批次。</p>
          <button type="submit" class="workflow-button">保存检验记录</button><p class="fulfillment-error" role="alert"></p>
        </form></details>`;
    }).join('')||previousRecords||'<p class="muted">暂无批次终检记录。末道工序报工后可补录检验明细。</p>'}
    </article><article class="work-card">${sectionTitle('history','处理记录')}
      ${dispositions.length?`<ol class="work-events">${dispositions.reverse().join('')}</ol>`:''}
      ${legacyHistory||(!dispositions.length?'<p class="muted">暂无处理记录</p>':'')}
    </article></div>`;
}
