import { escapeHtml as esc, processReadiness, processImpact, compareVersions } from './workflow.js';
import { documentRows, documentKinds, fileSize } from './product-docs.js';
import { icon } from './surfaces.js';
import { card, field, summary, activityLog } from './detail-cards.js';

const value=(symbol,label,text)=>field(symbol,label,`<b>${esc(text)}</b>`);
const empty=text=>`<p class="muted">${text}</p>`;

export function machineDrawer(machine,{status,badge,orderLabel,progress}){
  const {operation,order}=status;
  const source=['未采集','人工工位'].includes(machine.runtime)?machine.runtime:'预置采集值';
  const overview=card('overview','machine','设备概况',badge(machine.runtime),
    value('building','设备名称',machine.name)+value('chart','状态来源',source),true);
  const task=card('production','clipboard','当前任务',operation?badge(operation.state):summary('暂无任务'),operation?`
    ${value('process','执行工序',operation.name)}
    ${value('person','操作人员',status.operator)}
    ${value('history','剩余时间',status.remaining===null?'—':status.remaining+' 分钟')}
    ${operation?.note?`<div class="detail-alert">${icon('warning')}${esc(operation.note)}</div>`:''}
    ${order?.hold?`<div class="detail-alert">${icon('alert')}待判定 ${order.hold} 件</div>`:''}`:empty('当前设备尚未分配工序'),true);
  const related=card('orders','order','关联订单',summary(order?.id??'无关联'),order?`
    ${field('product','产品名称',`<b>${esc(operation?.productName??order.name)}</b>`)}
    ${field('clipboard','订单状态',badge(order.state))}
    <div class="detail-quantity"><span>合格数量</span><b>${orderLabel(order)}</b></div>
    ${progress(order)}`:empty('当前设备暂无关联订单'));
  return overview+task+related;
}

function route(operations,showProgram=false){
  if(!operations.length)return empty('暂无工艺路线');
  return `<ol class="detail-route">${operations.map((op,i)=>`<li>
    <span>${String(i+1).padStart(2,'0')}</span><b>${esc(op.name)}</b><span>${esc(op.machine||'待分配')}</span>
    ${showProgram&&op.program?`<small>${icon('program')}${esc(op.program.name)} · ${esc(op.program.version)}</small>`:''}
  </li>`).join('')}</ol>`;
}

function linkedRow(action,id,title,subtitle,state,quantity=''){
  return `<button class="detail-link" data-action="${action}" data-id="${esc(id)}">
    <span><b>${esc(title)}</b><small>${esc(subtitle)}</small></span>
    <span>${state}${quantity?`<small>${quantity}</small>`:''}</span>${icon('chevron')}
  </button>`;
}

export function productDrawer(product,{info,photo,state,category,latest,related,orders,parent,children,family,button,badge,orderLabel,productItem}){
  const overview=card('overview','product',product.name,badge(state),`
    <div class="detail-thumbnail">${photo(product)}
      <dl><dt>分类</dt><dd>${esc(category)}</dd>
        <dt>材料</dt><dd>${esc(product.material||'待维护')}</dd>
        <dt>工艺</dt><dd>${esc(info?.current?.route??latest?.version??'待准备')}</dd></dl>
    </div>
    <div class="eng-drawer">${info?.markup??''}${button('接收来图','eng-receive',product.id)}</div>
    ${product.description?`<p class="detail-remarks">${esc(product.description)}</p>`:''}`,true);
  const versions=related.map(v=>linkedRow('view-process',v.id,v.version,
    v.operations.length+' 道工序 · '+v.files.length+' 份资料',badge(v.lifecycle))).join('');
  const process=card('production','process','工艺与资料',summary(related.length+' 个版本'),`
    ${info?.drawings.length?info.current?`<div class="detail-caption">受控工艺 · ${esc(info.current.route)}</div>${route(info.current.operations)}`:empty("当前无适用资料包"):latest?`<div class="detail-caption">已发布路线 · ${esc(latest.version)}</div>${route(latest.operations)}`:empty('暂无已发布工艺')}
    <div class="detail-caption">工艺版本${button(icon('plus')+'新建工艺版本','new-process',product.id)}</div>
    ${versions||empty('暂无工艺版本')}`,true);
  const relations=card('family','family','衍生关系',summary(children.length+' 个直接衍生'),`
    ${field('product','来源产品',parent?button(esc(parent.name),'select-product',parent.id):'<b>基础产品</b>')}
    ${value('family','产品族',family?.code||'待补编号')}
    ${product.difference?`<p class="detail-remarks">${esc(product.difference)}</p>`:''}
    ${children.map(child=>linkedRow('select-product',child.id,child.name,child.code||'待补编号','')).join('')}
    <div class="detail-actions">${button('新增衍生','derive-product',product.id)}${button('查看衍生关系','view-family',product.id)}</div>`);
  const list=orders.map(o=>linkedRow('operator-order',o.id,o.id,o.customer+' · '+o.due,
    badge(o.state),orderLabel(productItem(o,product)))).join('');
  return overview+process+relations+card('orders','order','关联订单',summary(orders.length+' 单'),list||empty('暂无关联订单'));
}

function versionDocuments(version){
  const rows=documentRows([version]);
  if(!rows.length)return '<p class="muted">暂无资料</p>';
  return rows.map(({file,index})=>{
    const ref=`data-id="${esc(version.id)}" data-file-index="${index}"`;
    return `<div class="doc-row">${icon('order')}
      <div><strong>${esc(file.name)}</strong>
        <small>${esc(documentKinds[file.kind]??'附件')} · ${esc(file.version)} · ${fileSize(file)}</small>
      </div>
      <button data-action="preview-product-file" ${ref}>预览</button>
      <button data-action="download-product-file" ${ref}>${icon('download')}下载</button>
    </div>`;
  }).join('');
}

function differences(source,version){
  if(!source)return '';
  const diff=compareVersions(source,version);
  const step=op=>op?[op.name,op.machine,op.program?.name,op.program?.version].filter(Boolean).join(' · '):'—';
  const changes=[
    ...diff.operations.map(r=>({name:'工序 '+r.index+'　'+step(r.before)+' → '+step(r.after),change:r.change})),
    ...diff.files.map(r=>({name:(r.after?.name??r.before?.name)+' · '+(r.before?.version??'—')+' → '+(r.after?.version??'—'),change:r.change}))
  ].filter(r=>r.change!=='未变化');
  return card('difference','family','版本差异',summary(changes.length+' 项'),`
    <div class="detail-caption">对比 ${esc(source.name)} · ${esc(source.version)}</div>
    <div class="version-diff">${changes.map(r=>`<div><span>${esc(r.name)}</span><b>${esc(r.change)}</b></div>`).join('')||empty('工序及资料均未变化')}</div>`);
}

export function versionDrawer(version,{source,preview,badge}){
  const reviewing=version.lifecycle==='待审核';
  const checks=processReadiness(version);
  const impact=processImpact(version,source);
  const changed=Boolean(impact.route||impact.files||impact.unknown);
  const warning=impact.unknown?'来源版本不可用':impact.route+' 项工序变更 · '+impact.files+' 项资料变更';
  const overview=card('overview','product',version.name,badge(version.lifecycle),`
    ${version.sourceVersionId?value('family','工艺来源',version.sourceProduct+' / '+version.sourceVersion):''}
    <div class="detail-caption">资料完整性<span>${checks.filter(c=>c.ok).length} / ${checks.length} 项齐备</span></div>
    <div class="detail-checks">${checks.map(c=>`<span data-ready="${c.ok}">${icon(c.ok?'done':'alert')}${esc(c.label)}</span>`).join('')}</div>
    ${changed?`<div class="work-impact"><b>${icon('alert')}${warning}</b>需核对工位、程序及附件的适用范围。资料匹配仅检查名称和版本，实机适用性未验证。</div>`:
    '<p class="work-scope">仅检查资料与登记信息。实机适用性未验证。</p>'}`,true);
  const steps=card('production','process','工艺路线',summary(version.operations.length+' 道工序'),route(version.operations,true),!reviewing);
  const documents=card('documents','category','技术资料',summary(version.files.length+' 份文件'),
    `<div class="detail-doc-group">${versionDocuments(version)}</div>${preview}`,Boolean(preview));
  const history=card('history','history','审核与发布',summary(version.history.length+' 条记录'),`
    ${reviewing?`<label class="review-note">审核意见${changed?' · 必填':''}<input id="review-note" maxlength="160" placeholder="${changed?'请说明变更的核对情况与适用范围':'退回修改时请填写原因'}"></label>`:''}
    ${activityLog(version.history)}`,reviewing||version.lifecycle==='已退回');
  return overview+steps+differences(source,version)+documents+history+'<p id="workflow-error" role="alert"></p>';
}
