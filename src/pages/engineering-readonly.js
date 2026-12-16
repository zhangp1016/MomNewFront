import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../components/icons.js';
import {resourceTypes} from '../services/engineering-api.js';
import {canRead} from '../services/api-repository.js';

export const recordTitles={order:'订单详情',version:'工艺版本',model:'模型修订',usage:'实际资源使用',productFiles:'受控资料',
  package:'生产资料包',setups:'工序装夹',setupInput:'装夹输入',archive:'历史输入清单'};
const action=(type,key,label)=>`<button class="api-link" data-action="${type}" data-id="${esc(Array.isArray(key)?JSON.stringify(key):key)}">
    ${esc(label)}${icon('forward')}</button>`;
const title=(name,caption)=>`<header class="page-title"><div><h1>${esc(name)}</h1><p>${esc(caption)}</p></div></header>`;
const card=(symbol,name,body)=>`<article class="api-card"><header><h2>${icon(symbol)}${esc(name)}</h2></header>${body}</article>`;
const list=(rows,none='暂无记录')=>`<div class="api-rows">${rows.map(row=>`<div>${row}</div>`).join('')||`<small>${esc(none)}</small>`}</div>`;
const pair=(name,value)=>`<b>${esc(name)}</b><span>${esc(value??'—')}</span>`;
const text=values=>values.filter(Boolean).join(' · ');
export function resourceCard(row,person){
  return card('layers',row.name,`<small>${esc(row.code+' · '+row.type)}</small>`+
    list(row.assets.map(a=>pair(a.code,text([a.status,a.available==null?'数量待核实':a.available+' '+row.unit,a.source]))),'尚无授权实物')+
    (canRead(person,'model')?list(row.models.map(m=>action('model',[m.id,row.id],m.version+' · '+m.purpose)+
      `<small>${esc(m.status)}</small>`),'未提供模型修订'):''));
}
export function typeFilter(value){
  return `<label>资源类别 <select id="api-resource-type"><option value="">全部类别</option>
      ${Object.entries(resourceTypes).map(([id,label])=>`<option value="${id}" ${value===id?'selected':''}>${label}</option>`).join('')}</select></label>`;
}
export function engineeringRecord(kind,row,person){
  const files=()=>card('file','受控资料',list(row.files.map(f=>pair(f.kind+' · '+f.version,
    f.restricted?'文件受限':f.name+' · '+f.sha256.slice(0,12))),'暂无授权资料'));
  let meta='',body='';
  if(kind==='model'){
    meta=row.version+' · '+row.purpose;
    body=card('layers',row.status,list([pair('单位',row.unit),pair('来源',row.source),
      pair('授权',row.license),pair('适配目标',row.target),pair('摘要',row.sha256)]));
  }
  if(kind==='productFiles'){
    meta='客户图号与修订';
    body=card('drawing','客户要求',list(row.relations.map(r=>pair(r.customer,text([r.drawingNo,r.partNo])))))+files()+
      (canRead(person,'package')?card('layers','生产资料包',list(row.packages.map(p=>action('package',p.id,text([p.code,p.drawing+' 图',p.route]))+esc(p.state)))):'');
  }
  if(kind==='package'){
    meta=text([row.code,row.drawing+' 图',row.route,row.state]);
    body=card('clipboard','适用范围',list([pair('发布',row.publishedAt),pair('范围',row.scope)]))+files()+
      (canRead(person,'order')?card('order','使用去向',list(row.batches.map(b=>action('order',b.orderId,'批次 '+b.batchNo)+b.quantity+' 件'))):'');
  }
  if(kind==='setups'){
    meta='工序 '+row.id;
    body=row.setups.map(s=>card('grid',s.name+' · '+s.version,
      `<small>${esc(text([s.status,s.reason]))}</small>`+
      (canRead(person,'setupInput')?list([s.camTarget?action('setupInput',[s.id,'cam',s.camTarget],'CAM 编程清单'):'',
        s.simulationTarget?action('setupInput',[s.id,'nc-simulation',s.simulationTarget],'加工仿真清单'):''].filter(Boolean),'未提供读取目标'):''))).join('')||'<p>此工序尚未登记装夹。</p>';
  }
  if(kind==='archive'||kind==='setupInput'){
    meta=text([row.label,row.target,row.status,row.reason]);
    body=card('machine','装夹与配置',list([pair('实机',row.machineId),pair('配置',row.configId),pair('工件',row.partId),pair('毛坯',row.stockId),
      ...row.fixtures.map(f=>pair('夹具',f.modelId)),...row.tools.map(t=>pair(t.slot||'组合刀具',t.assemblyId)),pair('输入摘要',row.digest)]))+files();
  }
  if(kind==='usage'){
    meta='任务 '+row.id+' · 批次 '+row.batchId;
    body=card('layers','计划规格',list(row.requirements.map(r=>pair(r.code,r.resourceId))))+
      card('history','实际使用',list(row.uses.map(u=>pair(u.code,text([u.quantity+' '+u.unit,u.source,u.started,u.ended,u.reason])))))+
      (row.packageId||row.manifestId?card('file','执行依据',list([row.packageId?action('package',row.packageId,'锁定资料包'):'',
        row.manifestId?action('archive',row.manifestId,'当时的输入清单'):''].filter(Boolean))):'');
  }
  return title(recordTitles[kind],meta)+`<div class="api-grid">${body}</div>`;
}
