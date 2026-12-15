import { icon } from './components/icons.js';
import { sectionTitle } from './workbench.js';
import { escapeHtml as esc } from './workflow.js';
import { inspectionPending, inspectionReports } from './inspection-records.js';
import { isoDay, localDay } from './order-timeline.js';

export const measurementRow=(row={})=>`<div class="inspection-measurement">
  <label>单件编号<input name="serial" maxlength="80" value="${esc(row.serial)}"></label>
  <label>检验项目<input name="measureItem" maxlength="80" value="${esc(row.item)}" required></label>
  <label>要求 / 公差<input name="requirement" maxlength="100" value="${esc(row.requirement)}" required></label>
  <label>实测值<input name="actual" maxlength="100" value="${esc(row.actual)}" required></label>
  <label>判定<select name="result">${['合格','不合格','待判定'].map(result=>
    `<option ${result===row.result?'selected':''}>${result}</option>`).join('')}</select></label>
  <button type="button" data-action="remove-inspection-row" aria-label="移除实测明细">${icon('trash')}</button></div>`;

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

export function renderInspection(order,exceptions,button,legacyHistory){
  const batches=order.items?.flatMap(item=>item.batches.filter(batch=>batch.released).map(batch=>({item,batch})))??[];
  const reports=batches.flatMap(({item,batch})=>inspectionReports(batch).map(entry=>({item,batch,...entry})));
  const batchAttrs=(item,batch,index)=>`data-id="${esc(order.id)}" data-item="${esc(item.id)}" data-batch="${esc(batch.id)}" data-report="${index}"`;
  const actions=batches.flatMap(({item,batch})=>[
    ...inspectionReports(batch).filter(entry=>entry.pending>0),
    {index:-1,pending:inspectionPending(batch,-1)}
  ].filter(entry=>entry.pending>0).map(({index,pending})=>
    decisionForm(batchAttrs(item,batch,index),`${item.name} · 批次 ${batch.number} · ${recordName(index)}`,pending)));
  const dispositions=batches.flatMap(({item,batch})=>(batch.dispositions??[]).map(entry=>
    `<li><small>${esc(entry.time)}</small><div><b>${esc(item.name)} · 批次 ${batch.number} · ${recordName(entry.report)}</b>
      <span>${entry.decision==='accept'?'确认合格':'返工后复检'} ${entry.quantity} 件 · ${esc(entry.reason)}</span></div></li>`));
  const today=isoDay(localDay());
  const previousReports=order.items?[]:inspectionReports(order);
  const previousRecords=previousReports.map(({report})=>`<p class="muted">${esc(report.time??'时间未记录')}
    · ${esc(order.name)} · ${esc(report.operation)} · ${esc(report.machine??'工位未记录')} · 实检 ${report.quantity} 件
    ${report.hold!==undefined?` · 报工合格 ${report.quantity-report.hold} 件 · 报工待判定 ${report.hold} 件`:''}</p>`).join('');
  return `<div class="order-work-stack"><article class="work-card">${sectionTitle('clipboard','检验记录',reports.length+previousReports.length+' 条')}
    ${reports.map(({item,batch,report,index,pending})=>{
      const attrs=batchAttrs(item,batch,index), details=report.details;
      const drawings=(item.files??[]).filter(file=>file.kind==='drawing').map(file=>file.name+' '+file.version).join('、');
      const inspectionDate=Number.isFinite(report.recordedAt)?isoDay(localDay(new Date(report.recordedAt))):today;
      const hasOriginalCounts=report.hold!==undefined;
      return `<details class="inspection-record"><summary>${icon('chevron')}<b>${esc(item.name)} · 批次 ${batch.number} · ${recordName(index)}</b>
        <span>${details?.sent?`送检 ${details.sent} 件 · `:''}实检 ${report.quantity} 件${hasOriginalCounts?` · 报工合格 ${report.quantity-report.hold} 件 · ${report.inspection?'待判定 '+pending:'报工待判定 '+report.hold} 件`:''}</span>
        <span class="inspection-state" data-done="${Boolean(details)}">${details?'已补录':'待补录'} · ${esc(details?.date??report.time??'时间未记录')}</span></summary>
        <p class="muted">${esc(report.operation)} · ${esc(report.machine??'工位未记录')} · 批次计划 ${batch.quantity} 件 · 工艺 ${esc(item.processVersion??'未记录')} · 图纸 ${esc(drawings||'未关联')}</p>
        ${report.reinspection?.length?`<p>含复检 ${report.reinspection.map(entry=>recordName(entry.report)+' '+entry.quantity+' 件').join('、')}</p>`:''}
        <form class="inspection-record-form fulfillment-form" ${attrs} data-revision="${details?.revision??0}">
          <label>检验员<input name="inspector" maxlength="80" value="${esc(details?.inspector)}" required></label>
          <label>检验日期<input name="date" type="date" value="${esc(details?.date??inspectionDate)}" max="${today}" required></label>
          <label>本次送检数<input name="sent" type="number" min="${report.quantity}" max="${report.available??batch.quantity}" step="1" value="${details?.sent??report.quantity}" required></label>
          <label>检验报告编号<input name="document" maxlength="80" value="${esc(details?.document)}"></label>
          <label class="inspection-file">检验报告附件（最大 1 MB）<input name="attachment" type="file" accept=".pdf,.png,.jpg,.jpeg,.txt,.csv"></label>
          ${details?.attachment?`<button type="button" data-action="download-inspection" ${attrs}>下载 ${esc(details.attachment.name)}</button>`:''}
          <div class="inspection-measurements">
            <div>${(details?.measurements??[]).map(measurementRow).join('')}</div>
            <button type="button" data-action="add-inspection-row">${icon('plus')}添加实测明细</button>
          </div>
          <button type="submit" class="workflow-button">保存检验记录</button><p class="fulfillment-error" role="alert"></p>
        </form></details>`;
    }).join('')||previousRecords||'<p class="muted">暂无批次终检记录。末道工序报工后可补录检验明细。</p>'}
    </article><article class="work-card">${sectionTitle('warning','异常与待判定',order.hold?order.hold+' 件待判定':'')}
    ${exceptions.length?`<ul>${exceptions.map(op=>`<li>${esc(op.productName??order.name)} · ${esc(op.name)} ·
      ${esc(op.note??op.state)} ${op.machine?button(esc(op.machine),'locate-machine',esc(op.machine)):''}</li>`).join('')}</ul>`:''}
    ${order.hold?`<p>${order.hold} 件待判定</p>`:(!exceptions.length?'<p class="muted">暂无异常</p>':'')}
    ${actions.join('')}
    ${order.hold&&!actions.length?'<p class="muted">预置终检记录可在现场任务查看。</p>':''}
    </article><article class="work-card">${sectionTitle('history','处理记录')}
      ${dispositions.length?`<ol class="work-events">${dispositions.reverse().join('')}</ol>`:''}
      ${legacyHistory||(!dispositions.length?'<p class="muted">暂无处理记录</p>':'')}
    </article></div>`;
}
