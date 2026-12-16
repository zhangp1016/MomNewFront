import {reviewWorkspace,techQueue} from './engineering/review-view.js';
import {routeView} from './engineering/route-view.js';
import {productArchive} from './engineering/product.js';
import { icon } from './surfaces.js';
import { escapeHtml as esc, processReadiness } from './workflow.js';
import { fileActions, documentRows, documentTable, documentKinds } from './product-docs.js';
import { stageTracker, sectionTitle, workspaceHeader, workspaceTabs, activityList } from './workbench.js';

const tabs=[['overview','产品概览'],['documents','图纸与技术资料'],['route','工艺与工序'],
  ['programs','加工程序'],['changes','版本与变更'],['approvals','审核与发布'],['orders','关联订单']];

const card=(symbol,title,content,summary)=>`<section class="work-card">${sectionTitle(symbol,title,summary)}${content}</section>`;
const action=(label,name,id,primary=false)=>`<button class="${primary?'ui-primary':'ui-secondary'}" data-action="${name}" data-id="${esc(id)}">${label}</button>`;
const metric=(label,value)=>`<dt>${label}</dt><dd>${esc(value)}</dd>`;
const empty=label=>`<p class="work-empty">${label}</p>`;

function readiness(version){
  if(!version)return empty('尚未建立工艺版本');
  return `<div class="detail-checks">${processReadiness(version).map(c=>
    `<span data-ready="${c.ok}">${icon(c.ok?'done':'alert')}${esc(c.label)}</span>`).join('')}</div>`;
}

function overview(product,{parent,category,latest,active,related,badge,inspected},orders){
  const basic=card('product','基本信息',`<dl>
    ${metric('来源产品',parent?.name??'基础产品')}${metric('分类',category)}
    ${metric('材料',product.material||'待维护')}${metric('已发布工艺',latest?.version??'待准备')}
    </dl>${product.description?`<p>${esc(product.description)}</p>`:''}
    ${product.difference?`<p class="work-note">${esc(product.difference)}</p>`:''}
    ${action('查看衍生关系','view-family',product.id)}`);
  const preparation=card('process','技术准备',`${readiness(active)}
    <div class="work-actions">${action('从已有工艺复用','choose-template',product.id)}
    ${active?action('查看工艺路线','workspace-tab','route'):''}</div>`,active?.version);
  const versions=card('category','工艺版本',related.map(v=>`<div class="work-version-row work-selectable" aria-current="${v.id===inspected}">
    <strong>${esc(v.version)}</strong>${badge(v.lifecycle)}
    <span>${v.operations.length} 道工序 · ${v.files.length} 份资料</span>${action('查看','view-process',v.id)}</div>
    ${v===active&&v.operations.length?`<div class="work-steps">${v.operations.map(op=>`<span>${esc(op.name)}</span>`).join(icon('forward'))}</div>`:''}`).join('')||empty('暂无工艺版本'),related.length+' 个');
  const published=orders.filter(({order,item})=>item.batches?item.batches.some(batch=>batch.released):!order.lifecycle||order.lifecycle==='已发布');
  const pending=orders.filter(({order,item})=>!item.processVersionId&&(order.items||order.lifecycle==='已登记'));
  const linked=card('order','关联订单',`<dl>${metric('订单总数',orders.length+' 单')}
    ${metric('已发布生产',published.length+' 单')}${metric('待技术准备',pending.length+' 单')}</dl>
    ${action('查看订单','workspace-tab','orders')}`);
  return `<div class="work-grid">${basic}${preparation}${versions}${linked}</div>`;
}

function documents({related,active,documentHistory,documentFilter,preview}){
  const available=documentRows(documentHistory?related:active?[active]:[]);
  const rows=available.filter(row=>documentFilter==='all'||row.file.kind===documentFilter);
  const filters=[['all','所有资料'],...Object.entries(documentKinds)];
  return card('category','图纸与技术资料',`<div class="work-filters">
    <div role="group" aria-label="文件类型">${filters.map(([id,label])=>`<button data-action="document-filter" data-id="${id}" aria-pressed="${documentFilter===id}">${label}<span>${id==='all'?available.length:available.filter(row=>row.file.kind===id).length}</span></button>`).join('')}</div>
    <label><input id="document-history" type="checkbox" ${documentHistory?'checked':''}>全部工艺版本</label>
    </div>${documentTable(rows)}${preview}`,rows.length+' 份文件');
}

function route({active,byMachine}){
  const steps=active?.operations??[];
  return card('process','工艺路线',steps.length?`<ol class="work-route">${steps.map((op,i)=>`<li>
    <span>${String(i+1).padStart(2,'0')}</span>
    <div><b>${esc(op.name)}</b><p>${esc(op.machine||'待分配')} ${esc(byMachine(op.machine)?.name)}</p>
    ${op.program?`<small>${icon('program')}${esc(op.program.name)} · ${esc(op.program.version)}</small>`:''}</div>
    </li>`).join('')}</ol>`:empty('暂无工艺路线'),steps.length+' 道工序');
}

function programs({active,preview}){
  const rows=active?.operations.map(op=>{
    const index=active.files.findIndex(f=>f.kind==='program'&&f.name===op.program?.name&&f.version===op.program?.version);
    return `<tr><td>${esc(op.name)}</td><td>${esc(op.machine||'待分配')}</td>
      <td>${esc(op.program?.name??'未关联')}</td><td>${esc(op.program?.version??'—')}</td>
      <td>${index>=0?fileActions(active,index):op.program?'<span class="work-warning">缺少匹配附件</span>':'—'}</td></tr>`;
  }).join('');
  return card('program','加工程序',rows?`<div class="table-wrap"><table><thead><tr>
    <th>工序</th><th>设备</th><th>程序文件</th><th>版本</th><th>附件</th></tr></thead>
    <tbody>${rows}</tbody></table></div>${preview}`:empty('暂无程序资料'));
}

function approvals({active}){
  if(!active)return card('clipboard','审核与发布',empty('暂无审核记录'));
  const returned=active.lifecycle==='已退回';
  const steps=['草稿','待审核',returned?'已退回':'已审核','已发布'];
  return `<div class="work-grid">${card('clipboard','审核进度',`${stageTracker(steps.map(step=>[step,step]),active.lifecycle)}
    ${returned?'<p class="work-warning">已退回，修改后可重新提交审核。</p>':''}${readiness(active)}`)}
    ${card('history','审核记录',activityList([...active.history].reverse(),'暂无审核记录'))}</div>`;
}

function linkedOrders(orders,{badge,orderLabel}){
  const rows=orders.map(({order:o,item})=>`<tr><td>${esc(o.id)}</td><td>${esc(o.customer)}</td><td>${badge(o.state)}</td>
    <td>${esc(item.processVersion??(o.items||o.lifecycle?'待关联':'A.1（预置）'))}</td>
    <td>${orderLabel(item)}</td><td>${action('查看订单','operator-order',o.id)}</td></tr>`).join('');
  return card('order','关联订单',rows?`<div class="table-wrap"><table><thead><tr><th>订单</th><th>客户</th><th>状态</th>
    <th>工艺版本</th><th>进度</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('暂无关联订单'),orders.length+' 单');
}

export function renderProductWorkspace(product,tab,options){
  const {active,latest,category,photo,related,state,badge,current,productItem,engineering,info,access}=options;
  const header=workspaceHeader({
    back:'返回产品库',action:'close-product-workspace',caption:'产品档案',
    title:product.name,visual:photo(product),status:info?.drawings.length?info.markup:badge(state),
    meta:`<p>${esc(product.code||'待补编号')} · ${esc(category)} · ${esc(product.material||'材料待维护')}</p>
      ${info?.drawings.length?'':`<p>当前发布工艺 <b>${esc(latest?.version??'待准备')}</b></p>`}`,
    tools:`<div class="work-actions">${action('编辑档案','edit-product',product.id)}
      ${action('接收来图','eng-receive',product.id)}${action('新增衍生','derive-product',product.id)}${info?.drawings.length?action('编制工艺','workspace-tab','route'):action('新建工艺版本','new-process',product.id)}
      ${action('创建订单','product-order',product.id,true)}</div>`
  });
  let body;
  const archive=()=>info?productArchive(engineering,product,info,access,tab):'';
  if(info?.drawings.length&&['route','programs'].includes(tab))body=routeView(product,options,tab);
  else if(tab==='changes'||tab==='overview'&&info?.drawings.length)body=archive();
  else if(info?.drawings.length&&tab==='approvals'){
    const list=engineering.plans.filter(p=>p.productId===product.id&&p.submissionId).toReversed();
    body=card('shield','技术审批',list.map(p=>`<div class="work-version-row"><b>${esc(p.drawing)} 图 · ${esc(p.route)}</b>
      <span>${esc(p.title)}　${badge(p.status)}</span>${action('查看审批','eng-review',p.id)}</div>`).join('')||'<p>尚无已提交的受控方案。</p>')+
      (active?card('history','历史工艺审批',approvals(options)):'');
  }
  else if(tab==='overview'||tab==='orders'){
    const orders=current.map(order=>({order,item:productItem(order,product)})).filter(row=>row.item);
    body=tab==='overview'?overview(product,options,orders):linkedOrders(orders,options);
  }else{
    const picker=`<div class="work-version">
      <label>${info?.drawings.length?'历史工艺版本':'工艺版本'}<select id="workspace-version" ${related.length?'':'disabled'}>
        ${related.map(v=>`<option value="${esc(v.id)}" ${v.id===active?.id?'selected':''}>${esc(v.version)} · ${esc(v.lifecycle)}</option>`).join('')||'<option>暂无版本</option>'}
      </select></label>
      ${active?action(active.lifecycle==='待审核'?'查看并审核':'查看版本详情','view-process',active.id):''}
      ${active?.lifecycle==='已发布'?action('新建修订','fork-process',active.id):''}
      ${action('从已有工艺复用','choose-template',product.id)}</div>`;
    body=(tab==='documents'?archive():'')+picker+({documents,route,programs,approvals})[tab](options);
  }
  return `<div class="workbench product-workspace">${header}${workspaceTabs('产品详情视图','workspace-tab',tabs,tab)}${body}</div>`;
}

const approvalFilters=[
  ['pending','待处理','clipboard'],['待审核','待审核','history'],['已审核','待发布','external'],
  ['已退回','已退回','alert'],['all','全部版本','category']
];
const isPending=v=>['待审核','已审核','已退回'].includes(v.lifecycle);
export function matchesApproval(v,filter){
  return filter==='all'||(filter==='pending'?isPending(v):v.lifecycle===filter);
}
export function renderApprovalQueue(versions,filter,badge,inspected,ctx){
  const candidates=ctx?.state.plans.filter(p=>p.submissionId).toReversed()??[];
  const filtered=id=>candidates.filter(p=>matchesApproval({lifecycle:p.status},id));
  if(ctx?.view.reviewId){
    const detail=reviewWorkspace(ctx,filtered(filter),ctx.view.reviewId);
    if(detail)return detail;
  }
  const header=workspaceHeader({
    back:'返回产品库',action:'close-approval-queue',caption:'工艺审核与发布',
    title:'技术审批工作台',visual:`<span class="work-emblem">${icon('process')}</span>`,
    meta:'<p>待处理包含待审核、待发布和已退回的工艺版本</p>'
  });
  const groups=approvalFilters.map(([id,label,symbol])=>({id,label,symbol,
    versions:versions.filter(v=>matchesApproval(v,id))}));
  const current=groups.find(g=>g.id===filter);
  const tiles=groups.map(g=>`<button data-action="approval-filter" data-id="${g.id}" aria-pressed="${filter===g.id}">
    ${icon(g.symbol)}<span>${g.label}</span><strong>${g.versions.length+filtered(g.id).length}</strong></button>`).join('');
  const rows=current.versions.map(v=>{
    const checks=processReadiness(v);
    const count=checks.filter(c=>c.ok).length;
    const source=esc(v.sourceProduct===v.name?'修订自 '+(v.sourceVersion??'原版本'):v.sourceProduct??'独立工艺');
    return `<tr class="work-selectable" aria-current="${v.id===inspected}"><td><b>${esc(v.name)}</b><small class="approval-source">${source}</small></td><td>${esc(v.version)}</td><td>${source}</td>
      <td><span class="work-ready" data-ready="${count===checks.length}" title="${count===checks.length?'资料齐备，实机适用性未验证':'待补齐 '+checks.filter(c=>!c.ok).map(c=>c.label).join('、')}">${icon(count===checks.length?'done':'alert')}${count} / ${checks.length}</span></td>
      <td>${badge(v.lifecycle)}</td><td>${action(({'待审核':'审核','已审核':'发布','已退回':'查看退回'})[v.lifecycle]??'查看详情','view-process',v.id)}</td></tr>`;
  }).join('');
  const table=rows?`<div class="table-wrap"><table class="approval-table"><thead><tr><th>产品</th><th>工艺版本</th><th>来源</th><th>资料完整性</th><th>状态</th><th>操作</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`:`<div class="work-empty">${icon('done')}
    <p>${filter==='all'?'暂无工艺版本':'暂无'+current.label+'的工艺版本'}</p>
    ${filter!=='all'&&versions.length?action('查看全部版本','approval-filter','all'):''}</div>`;
  return `<div class="workbench product-workspace">${header}
    <div class="work-counts" role="group" aria-label="按工艺状态筛选">${tiles}</div>
    ${filtered(filter).length?card('layers','受控生产资料',techQueue(filtered(filter),ctx),filtered(filter).length+' 个清单'):''}
    ${!filtered(filter).length||current.versions.length?card('clipboard',current.label+(candidates.length?' · 历史工艺':''),table,current.versions.length+' 个版本'):''}</div>`;
}
