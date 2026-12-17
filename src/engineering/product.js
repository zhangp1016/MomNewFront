import {shortcut} from '../assistant/surface.js';
import {eligible,packageStatus} from './approval.js';
import {packageHistory} from './review-view.js';
import {escapeHtml as esc} from '../components/html.js';
import {orderItems} from '../order-items.js';
import {resolveProduct} from '../product-identity.js';
import {productDocuments,conflictStatus,byId,documentFor} from './documents.js';
import {tag,act,option,form,input,metrics,actions,pane,reference,revisionActions,revisionRows,customerFor,dateTime,empty,table} from './ui.js';

export function productIndex(state,catalog,orders){
  const index=new Map();
  for(const product of catalog){
    const links=state.relations.filter(r=>r.productId===product.id);
    const related=orders.filter(o=>orderItems(o).some(item=>resolveProduct(item,catalog)?.id===product.id));
    const drawings=productDocuments(state,product.id,'drawing');
    const packages=state.packages.filter(p=>p.productId===product.id);
    const current=packages.findLast(p=>eligible(state,p));
    const pending=drawings.findLast(d=>!packages.some(p=>p.drawingId===d.id)&&conflictStatus(state,d.id)!=='未选用');
    const plan=state.plans.findLast(p=>p.productId===product.id&&p.status!=='已发布');
    const client=links.at(-1)??product;
    const customers=[...new Set([product.customer,...links.map(c=>c.customer),...related.map(o=>o.customer)].filter(Boolean))];
    const keywords=[product.name,product.code,product.material,...[product,...links].flatMap(r=>[r.customer,r.drawingNo,r.project,r.partNo]),
      ...related.flatMap(o=>[o.id,o.customerNumber,o.customer]),...drawings.map(d=>d.version)].join(' ');
    const status=pending&&conflictStatus(state,pending.id)==='同版异文'?'同版异文':plan?.status??(pending?'待确认':'');
    const description=[client.customer,client.drawingNo].filter(Boolean).join(' · ');
    const summary=[current?tag(current.drawing+' 图 · '+current.route+' 可生产','ok'):'',
      status?tag([pending?.version||plan?.drawing,status].filter(Boolean).join(' · '),status==='同版异文'?'danger':'warn'):''].join('');
    index.set(product.id,{links,drawings,related,customers,keywords,current,pending,plan,client,status,description,
      markup:(description?`<small>${esc(description)}</small>`:'')+(summary?`<span class="eng-summary">${summary}</span>`:'')});
  }
  return p=>index.get(p.id);
}

export function receiveForm(catalog,selected,index){
  const p=byId(catalog,selected),client=p?index(p).client:{};
  return form('receive',selected,`<label>核对产品
    <select name="productId" required>${option('','选择内部件号与产品') }${catalog.map(row=>option(row.id,[row.code||'待补编号',row.name,index(row).client.customer].filter(Boolean).join(' · '),selected)).join('')}</select></label>
    <div class="eng-hint" data-receipt-hint>${p?esc([p.material,client.customer,client.drawingNo].filter(Boolean).join(' · ')):'可按客户或图号核对候选产品。'}
    ${act('eng-register','','建立新档案','ui-link','plus')}</div>
    <div class="editor-fields">${input('customer','客户',client.customer,'required') }${input('drawingNo','客户图号',client.drawingNo,'required')}
    ${input('partNo','客户料号',client.partNo)}${input('project','所属项目',client.project)}
    ${input('version','客户原始版次','','required placeholder="如 B"')}
    <label class="eng-inline"><input type="checkbox" name="unmarked">客户未标版</label></div>
    <label>收件来源<input name="source" required maxlength="160" placeholder="客户邮件、送图单或项目编号"></label>
    <label>图纸原件<input type="file" name="file" required></label>
    <small>单个文件最大 2 MB。相同内容只保存一份，同版异文需确认。收件不会改变生产用版。</small>`,'确认收图');
}

export function receiptMatch(form,catalog,index,changed){
  const fields=form.elements,p=byId(catalog,fields.productId.value),client=p?index(p).client:{};
  if(changed==='productId'&&p){
    for(const name of ['customer','drawingNo','partNo','project'])fields[name].value=client[name]??'';
  }
  fields.version.disabled=fields.unmarked.checked;
  const query=[fields.customer,fields.drawingNo,fields.partNo].map(i=>i.value.trim().toLowerCase()).filter(Boolean);
  const matches=query.length?catalog.filter(row=>query.every(term=>index(row).keywords.toLowerCase().includes(term))):[];
  form.querySelector('[data-receipt-hint]').innerHTML=`<span>${matches.length?'匹配档案':'请核对内部件号与客户图号'}</span>
    ${matches.slice(0,5).map(row=>act('eng-match',row.id,row.code||row.name,'ui-link')).join('')}
    ${act('eng-register','','建立新档案','ui-link','plus')}`;
}

export function resolutionForm(state,id){
  const r=documentFor(state,id);
  return form('resolve',id,`<p>选用 ${esc(r.name)} · ${esc(r.version)}</p><small>SHA-256　${r.sha256}</small>
    <p>其他原件及已发布记录将保留。新生产依据仍需审核后生效。</p>
    <label>选用依据<textarea name="note" maxlength="320" required rows="3"></textarea></label>`,'确认选用');
}

export function receiptHistory(state,product,access){
  const receipts=state.receipts.filter(r=>r.productId===product.id).toReversed();
  return pane('history','收件记录',table(['时间','原件','来源','处理结果'],receipts.map(r=>[
    dateTime(r.at)+`<small>${esc(r.actor)}</small>`,esc(access.read?r.name:'文件受限')+`<small>${esc(documentFor(state,r.revisionId)?.version)}</small>`,
    esc(r.source),r.duplicate?'重复收件 · 沿用原件':r.conflict?'同版异文':'已接收'
  ])),receipts.length+' 次');
}

export function productArchive(state,product,info,access,tab){
  const {current,pending,plan,client,status,drawings,related}=info;
  const next=plan?act('workspace-tab','route','继续查看工艺','ui-primary','process'):
    current?act('eng-revise',current.id,pending?'按新图发起变更':'发起技术变更','ui-primary','copy',pending?`data-drawing="${pending.id}"`:''):
    pending?act('eng-create',product.id,'按此图编制','ui-primary','process',`data-drawing="${pending.id}"`):'';
  const docs=productDocuments(state,product.id).toReversed();
  if(tab==='documents')return pane('drawing','图纸与受控资料',
    revisionRows(state,docs,access)+actions(act('eng-receive',product.id,'接收来图','ui-secondary','plus'),next),docs.length+' 个修订');
  if(tab==='changes')return packageHistory(state,product,access,related)+receiptHistory(state,product,access);
  const identity=[client.customer,client.drawingNo,client.partNo,client.project].filter(Boolean).join(' · ');
  const packages=state.packages.filter(p=>p.productId===product.id);
  const history=packages.toReversed().slice(0,3).map(p=>{
    const version=kind=>p.manifest.find(m=>m.kind===kind)?.version;
    const active=packageStatus(state,p.id);
    return `<li><b>${act('eng-review',p.planId,p.code+' · '+p.drawing+' 图 · '+p.route)}</b>
      ${tag(active,active==='生效中'?'ok':active==='已禁用'?'danger':'muted')}
      <span>${esc([version('program'),version('fixture'),version('inspection')].filter(Boolean).join(' · '))}　${esc(byId(state.plans,p.planId)?.note)}</span></li>`;
  }).join('');
  const changes=drawings.toReversed().slice(0,packages.length?2:4).map(d=>{
    const conflicts=conflictStatus(state,d.id),client=customerFor(state,d.id);
    return `<li><b>${esc(d.number)} · ${esc(d.version)}</b>
      <small>${esc(client?.customer)} · ${dateTime(d.at)}</small><span>${esc(conflicts||d.source)}</span></li>`;
  }).join('');
  const left=pane('layers','当前生产资料',
    metrics([['客户图版',current?.drawing],['生效工艺',current?.route],['正式资料包',current?.code]])+
    shortcut('分析换图影响','换图影响哪些批次？')+
    (current?table(['受控资料','原件'],current.manifest.map(r=>[reference(state,r.revisionId,access),revisionActions(state,r.revisionId,access)])):empty('尚未发布受控资料。已有工艺和旧单按原始快照查阅。'))+
    (pending?`<div class="eng-hint">${tag(status,'warn')}<b>${esc(pending.number)} · ${esc(pending.version)}</b> ${esc(pending.originalVersion?'客户来图':'客户未标版')}</div>`:'')+
    actions(act('workspace-tab','documents','查看图纸与资料','ui-secondary','drawing'),next),identity);
  const eventsSummary=packages.length?packages.length+' 次发布':'已收图';
  const right=pane('history','变更动态',`<ol class="work-events">${history}${changes}</ol>
    <div class="eng-hint">${related.length} 笔关联订单 ${act('workspace-tab','orders','查看订单')}</div>
    ${actions(act('workspace-tab','changes','查看版本与变更','ui-link','forward'))}`,status||eventsSummary);
  const example=state.pilotOrder?.items[0]?.productId===product.id?
    `<div class="eng-hint pilot-links"><b>独立演示 · SO-080</b>
      <a href="?source=demo&case=valve-ready&view=delivery">按图版交付</a>
      <a href="?source=demo&case=valve-ready&view=resources">材料批次追溯</a>
      <a href="?source=demo&case=valve-ready&view=setup">装夹与仿真输入</a>
      <a href="?source=demo">返回普通演示</a></div>`:'';
  return example+`<div class="eng-overview">${left}${right}</div>`;
}
