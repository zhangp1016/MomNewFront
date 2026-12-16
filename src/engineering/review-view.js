import {setupReview} from '../resources/setup-view.js';
import {impactList} from './change-view.js';
import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../surfaces.js';
import {workspaceHeader,activityList} from '../workbench.js';
import {documentTypes,byId,documentFor} from './documents.js';
import {tag,act,option,form,metrics,actions,pane,table,empty,revisionActions,dateTime} from './ui.js';
import {reviewState,manifestDiff,operationDiff,packageStatus} from './approval.js';
import {routeCard} from './routes.js';

export function submitForm(state,plan){
  const base=byId(state.packages,plan.basisId);
  const quality=base&&(base.drawingId!==plan.drawingId||plan.operations.some(o=>o.kind==='qc'&&
    base.operations.find(s=>s.operationId===o.operationId)?.references.inspection!==o.references.inspection));
  return form('submit',plan.id,`<b>${esc(plan.drawing)} 图 · ${esc(plan.title)} · ${esc(plan.route)}</b>
    <div class="eng-hint">${esc(plan.note)}<br>${esc(plan.scope)}</div>
    <p>送审后冻结下列工序及其文件，退回后可重新编制。正式发布时自动归档。</p>
    ${plan.operations.map(op=>`<div><b>${esc(op.name)} · ${esc(op.machine)}</b>
      <small>${Object.entries(op.references).map(([k,id])=>esc(documentTypes[k]+' '+documentFor(state,id)?.version)).join('　')}</small></div>`).join('')}
    <label><input type="checkbox" name="cosign" ${quality?'checked disabled':''}>需要质量会签</label>
    <small>图版或检验规范变更时自动增加质量会签。</small>`,'确认送审');
}
const actionNames={review:'技术审核通过',cosign:'质量会签',reject:'退回修改',publish:'确认发布',both:'审核并发布'};
export function decisionForm(state,id,action){
  const sub=byId(state.submissions,id);
  const reject=action==='reject',publish=action==='publish';
  return form('review',id,`<input name="action" type="hidden" value="${action}">
    <div class="eng-hint"><b>${esc(sub.relation.drawingNo)} · ${esc(sub.plan.drawing)} · ${esc(sub.plan.route)}</b>
    ${sub.manifest.length} 项资料</div>
    <p>${esc(sub.plan.scope)}</p>
    ${reject?`<label>退回项目<select name="target">${option('','整体要求') }${sub.manifest.map(r=>option(r.revisionId,[r.sequence,documentTypes[r.kind],r.version].filter(Boolean).join(' · '))).join('')}</select></label>`:''}
    <label>${reject?'退回原因':publish?'发布说明':'复核意见、适用范围及依据'}
      <textarea name="note" rows="3" maxlength="500" ${publish?'':'required'}></textarea></label>
    ${publish||action==='both'?'<small>按送审清单生成正式包。已下达批次保留原始依据，换版范围须另外确认。</small>':''}`,actionNames[action]);
}

export function techQueue(plans,ctx,selected){
  const {catalog,state}=ctx;
  return `<div class="eng-inbox">${plans.map(plan=>{
    const product=byId(catalog,plan.productId);
    const sub=byId(state.submissions,plan.submissionId);
    const needs=sub?.qualityRequired&&!reviewState(state,sub).signed&&plan.status==='待审核';
    return `<button data-action="eng-review" data-id="${plan.id}" aria-current="${selected===plan.id}">
      <div><b>${esc(product?.name||'产品不可用')}</b><small>${esc(product?.code)} · ${esc(plan.drawing)} 图 · ${esc(plan.route)}</small></div>
      ${tag(needs?'待会签':plan.status,plan.status==='已发布'?'ok':plan.status==='已退回'?'danger':'warn')}${icon('arrow')}</button>`;
  }).join('')}</div>`;
}

export function manifestTable(state,manifest,access,base){
  const rows=manifestDiff(base?.manifest,manifest);
  return table(['范围','资料','来源版次','本次版次','处理','原件'],rows.map(({kind,before,after,status})=>{
    const row=after??before;
    const links=kind==='route'&&!documentFor(state,row.revisionId)?'见工艺卡':revisionActions(state,row.revisionId,access);
    return [esc(row.sequence??'共用'),esc(documentTypes[kind]),esc(before?.version??'—'),
      esc(after?.version??'—')+(after&&access.read?`<small>${esc(after.name)}</small>`:''),
      tag(status,status==='沿用'?'muted':status==='移除'?'danger':'info'),links];
  }));
}

export function reviewWorkspace(ctx,visible,focus){
  const {state,catalog,access}=ctx;
  const plan=byId(state.plans,focus);
  const sub=byId(state.submissions,plan?.submissionId);
  if(!plan||!sub)return '';
  const product=byId(catalog,plan.productId);
  const base=byId(state.packages,sub.plan.basisId),pkg=byId(state.packages,plan.packageId);
  const {reviewed,signed,returned}=reviewState(state,sub);
  const diffs=manifestDiff(base?.manifest,sub.manifest);
  const reused=diffs.filter(d=>d.status==='沿用').length;
  const button=(action,primary=false)=>act('eng-decide-'+action,sub.id,actionNames[action],primary?'ui-primary':'ui-secondary','',`data-decision="${action}"`);
  const tools=actions(
    plan.status==='待审核'||plan.status==='已审核'?button('reject'):'',
    !returned&&sub.qualityRequired&&!signed?button('cosign'):'',
    plan.status==='待审核'&&!reviewed?button('review'):'',
    plan.status==='待审核'&&!reviewed&&(!sub.qualityRequired||signed)?button('both',true):'',
    plan.status==='已审核'?button('publish',true):'',
    plan.status==='已退回'||plan.status==='草稿'?act('eng-continue',plan.id,'返回编制','ui-primary','edit'):'',
    pkg?act('eng-revise',pkg.id,'发起变更','ui-secondary','copy'):'');
  const header=workspaceHeader({back:'返回审批列表',action:'eng-back',caption:'技术审批',
    title:product?.name||'产品不可用',visual:`<span class="work-emblem">${icon('process')}</span>`,
    status:tag(pkg?pkg.code+' · '+packageStatus(state,pkg.id):plan.status,pkg?'ok':'info'),
    meta:`<p>${esc([product?.code,sub.relation.customer,sub.relation.drawingNo,sub.plan.title,sub.plan.route].join(' · '))}</p>`,tools});
  const events=state.events.filter(e=>e.planId===plan.id).toReversed().map(e=>({...e,time:dateTime(e.at)}));
  const info=metrics([['送审版本',sub.plan.drawing+' 图 · '+sub.plan.route],['变更项目',diffs.length-reused+' 项'],['沿用资料',reused+' 项'],
    ['技术复核',reviewed?'已通过':'待审核'],['质量会签',!sub.qualityRequired?'无需会签':signed?'已会签':'待会签']]);
  const process=operationDiff(base?.operations,sub.plan.operations);
  const route=`<details class="eng-detail"><summary>查看工序差异与结构化工艺卡</summary>
    ${table(['工序','原工位','本次工位','变化'],process.map(({from,to,status})=>[
      esc((to??from).name),esc(from?.machine??'—'),esc(to?.machine??'—'),status]))}
    <pre>${esc(routeCard(sub.plan))}</pre></details>`;
  const content=pane('layers',base?'技术变更清单':'首次送审清单',info+
    `<div class="eng-hint"><b>依据</b>${esc(sub.plan.note)}<b>适用范围</b>${esc(sub.plan.scope)}</div>`+
    (returned?`<p class="work-warning">退回 · ${esc(returned.note)}</p>`:'')+
    manifestTable(state,sub.manifest,access,base)+route,base?'来源 '+base.code:sub.manifest.length+' 项')+
    setupReview(state,{...sub.plan,setups:sub.setups,at:sub.at},access)+
    (base?pane('order','受影响的批次',impactList(ctx.current,plan.productId,base.relationId,base.id)||empty('暂无已引用批次。')):'')+
    pane('history','审核记录',activityList(events,'暂无审核记录'));
  const queue=visible.some(p=>p.id===focus)?visible:[plan,...visible];
  return `<div class="workbench product-workspace eng-review">${header}<div class="eng-split">
    <aside>${pane('clipboard','技术审批',techQueue(queue,ctx,focus),queue.length+' 项')}</aside>
    <div class="eng-review-content">${content}</div></div></div>`;
}

export function packageHistory(state,product,access,current){
  const records=state.packages.filter(p=>p.productId===product.id).toReversed();
  const submissions=state.submissions.filter(s=>s.plan.productId===product.id).toReversed();
  if(!records.length&&!submissions.length)return '';
  return pane('layers','正式资料包',records.map(pkg=>{
    const users=current.flatMap(o=>(o.items??[]).flatMap(i=>i.batches.filter(b=>b.packageId===pkg.id).map(b=>({o,b}))));
    return `<details class="eng-detail"><summary>${esc(pkg.code)} · ${esc(pkg.drawing)} 图 · ${esc(pkg.route)} · ${esc(pkg.title)}　
      ${tag(packageStatus(state,pkg.id),packageStatus(state,pkg.id)==='生效中'?'ok':'muted')}</summary>
      <p>${esc(pkg.actor)} · ${dateTime(pkg.at)}　${esc(pkg.scope)}</p>
      ${manifestTable(state,pkg.manifest,access,byId(state.packages,pkg.basisId))}
      ${actions(act('eng-review',pkg.planId,'查看审批','ui-link','history'),act('eng-revise',pkg.id,'发起变更','ui-secondary','copy'),
        packageStatus(state,pkg.id)==='已禁用'?act('eng-enable',pkg.id,'记录处置并恢复'):act('eng-disable',pkg.id,'紧急禁用','ui-link','alert'))}
      <div class="eng-hint">使用去向 ${users.length?users.map(({o,b})=>act('operator-order',o.id,o.id+' · 批次 '+b.number)).join(''):'暂无已下达批次'}</div></details>`;
  }).join('')||empty('尚未发布。'),records.length+' 套')+
    pane('history','历次送审',submissions.map(s=>{
      const audit=reviewState(state,s);
      return `<details class="eng-detail"><summary>${esc(s.plan.drawing)} 图 · ${esc(s.plan.route)} · ${dateTime(s.at)} · ${esc(s.actor)}
        ${audit.returned?tag('已退回','danger'):''}</summary>
        ${manifestTable(state,s.manifest,access,byId(state.packages,s.plan.basisId))}
        ${activityList(audit.events.map(e=>({...e,time:dateTime(e.at)})),'暂无审核')}</details>`;
    }).join(''));
}
