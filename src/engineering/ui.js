import {escapeHtml as esc} from '../components/html.js';
import {icon,editorActions} from '../surfaces.js';
import {sectionTitle} from '../workbench.js';
import {filePreview,fileSize} from '../product-docs.js';
import {documentFor,originalFor,documentTypes,conflictStatus,byId} from './documents.js';

export const dateTime=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
export const option=(value,label,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`;
export const act=(action,id,label,style='ui-link',symbol='',attrs='')=>`<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}" ${attrs}>${symbol?icon(symbol):''}${esc(label)}</button>`;
export const tag=(value,tone='info')=>`<span class="eng-tag" data-tone="${tone}">${esc(value)}</span>`;
export const pane=(symbol,title,body,summary='')=>`<section class="work-card eng-card">${sectionTitle(symbol,title,summary)}${body}</section>`;
export const empty=message=>`<p class="eng-empty">${esc(message)}</p>`;
export const actions=(...items)=>`<div class="work-actions eng-actions">${items.join('')}</div>`;
export const form=(command,id,body,submit)=>`<form class="eng-form" data-engineering="${command}" data-id="${esc(id)}"><div class="dialog-body">${body}</div>
  ${editorActions(submit)}</form>`;
export const input=(name,title,value='',attrs='')=>`<label>${esc(title)}<input name="${name}" maxlength="80" value="${esc(value)}" ${attrs}></label>`;
export function table(heads,rows,none='暂无记录'){
  return rows.length?`<div class="table-wrap eng-table"><table class="data-table"><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>`<td data-label="${heads[i]}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty(none);
}
export const metrics=rows=>`<div class="eng-metrics">${rows.map(([title,value])=>`<div><small>${esc(title)}</small><strong>${esc(value??'—')}</strong></div>`).join('')}</div>`;

export function revisionActions(state,id,access){
  if(!access?.read)return tag('受限','muted');
  if(!documentFor(state,id))return tag('原件不可用','danger');
  return actions(act('eng-preview',id,'查看','ui-link','eye'),
    access.download?act('eng-download',id,'下载','ui-link','download'):'');
}
export function reference(state,id,access){
  const r=documentFor(state,id);
  if(!r)return tag('版本缺失','danger');
  const conflict=conflictStatus(state,id);
  return `<b>${esc(documentTypes[r.kind])} · ${esc(r.version)}</b>
    ${conflict?tag(conflict,conflict==='已核对'?'ok':'warn'):''}
    <small>${esc(access?.read?r.name:'文件受限')}</small>`;
}
export function previewOriginal(state,id,access){
  const file=access?.read&&originalFor(state,id);
  if(!file)throw new Error('原件不可用或没有查看权限。');
  const ref=documentFor(state,id),preview=filePreview(file);
  const content=preview.kind==='text'?`<pre>${esc(preview.text)}</pre>${preview.truncated?'仅显示前 24,000 字符':''}`:
    preview.kind==='image'?`<img alt="资料预览" src="data:${preview.mime};base64,${file.content}">`:
    preview.kind==='pdf'?`<object type="application/pdf" data="data:application/pdf;base64,${file.content}">当前浏览器不支持 PDF 预览</object>`:
      empty('该格式仅展示原件信息，请在专业软件中查看。');
  return `<form class="eng-form"><div class="dialog-body"><b>${esc(file.name)}</b>
    <small>${esc(ref.version)} · ${fileSize(file)} · ${esc(ref.source)}</small>
    <section class="eng-preview">${content}</section><small>SHA-256　${esc(ref.sha256)}</small></div>
    <footer class="panel-foot">${act('close-editor','','关闭','ui-secondary')}
    ${access.download?act('eng-download',id,'下载原件','ui-primary','download'):''}</footer></form>`;
}
export function revisionRows(state,revisions,access){
  return table(['用途与版次','资料编号','收件与来源','原件'],revisions.map(r=>[
    reference(state,r.id,access),esc(r.number)+(r.originalVersion?'':'<small>客户未标版</small>'),
    esc(dateTime(r.at))+`<small>${esc(r.source)}${access?.read?' · '+r.sha256.slice(0,10):''}</small>`,
    revisionActions(state,r.id,access)+(access?.read&&conflictStatus(state,r.id)==='同版异文'?act('eng-resolve',r.id,'选择此件'):'')
  ]),'尚未接收受控资料。');
}
export const customerFor=(state,drawingId)=>byId(state.relations,documentFor(state,drawingId)?.scope);
