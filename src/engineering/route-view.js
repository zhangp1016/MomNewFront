import {setupEntry,setupPage} from '../resources/setup-view.js';
import {routeResources} from '../resources/usage-view.js';
import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../surfaces.js';
import {byId,productDocuments,documentTypes,conflictStatus,documentFor} from './documents.js';
import {act,tag,form,option,input,reference,revisionActions,actions,pane,empty,table} from './ui.js';
import {editable,sequence,gaps,needsFor,routeCard} from './routes.js';

const kinds={mill:'立式加工中心',lathe:'数控车床',qc:'检验工位'};
const data=(op,kind='')=>`data-operation="${esc(op?.operationId)}" data-kind="${kind}"`;
const pick=(list,selected,label)=>list.map(row=>option(row.id,label(row),selected)).join('');
export function planForm(ctx,product,existing,basis,drawingId){
  const {state,index,catalog}=ctx;
  const info=index(product),base=existing??basis;
  const selected=drawingId??base?.drawingId??info.pending?.id??info.drawings.at(-1)?.id;
  const changed=basis&&basis.drawingId!==selected;
  const route=changed?basis.route.replace(/(\d+)$/,n=>String(Number(n)+1)):base?.route??'A.1';
  const label=d=>[d.number,d.version,d.sha256.slice(0,8),conflictStatus(state,d.id)].filter(Boolean).join(' · ');
  return form(existing?'edit-plan':'create-plan',existing?.id??product.id,`
    <input type="hidden" name="basisId" value="${esc(basis?.id??existing?.basisId)}">
    <div class="eng-hint"><b>${esc(product.code)} · ${esc(product.name)}</b>
      ${basis?'继承 '+esc(basis.code)+' 的指定资料，仅替换变更项':'共用图纸直接引用收件原件'}</div>
    <label>客户来图<select name="drawingId" required>${pick(info.drawings.toReversed(),selected,label)}</select></label>
    ${!base?`<label>工序模板<select name="template">
      <option value="mill">铣削 → 终检</option><option value="lathe">车削 → 终检</option><option value="inspect">人工终检</option>
      ${pick(state.packages,'',p=>[byId(catalog,p.productId)?.code,p.title,p.route,'只复制工序要求'].join(' · '))}</select></label>`:''}
    <div class="editor-fields">${input('title','工艺方案',base?.title??'标准方案','required')}
      ${input('route','工艺版次',route,'required')}
      ${input('material','材料要求',base?.material??product.material)}
      <label class="eng-inline"><input name="externalCard" type="checkbox" ${base?.externalCard?'checked':''}>需要外来受控工艺卡</label></div>
    <label>编制或变更依据<textarea name="note" rows="2" maxlength="400" placeholder="说明客户要求或技术变更的原因">${esc(existing?.note)}</textarea></label>
    ${input('scope','适用范围',existing?.scope??'','placeholder="如 本客户指定图版的新订单及确认换版的未下达批次"')}
    <small>草稿允许缺项。送审前请核对材料、工序、适用范围和全部必需资料。</small>`,existing?'保存修改':'保存草稿');
}
export function operationForm(plan,op,machines){
  return form('operation',plan.id,`<input name="operationId" type="hidden" value="${esc(op?.operationId)}">
    ${input('name','工序名称',op?.name,'required')}
    <label>适用工位<select name="machine" required>${pick(machines,op?.machine,m=>[m.id,m.name].join(' · '))}</select></label>
    <label>工序要求<textarea name="instruction" maxlength="500" rows="3">${esc(op?.instruction)}</textarea></label>
    <label><input type="checkbox" name="fixtureRequired" ${op?.fixtureRequired!==false?'checked':''}>机加工需要装夹示意</label>
    <small>人工终检按检验规范执行。调整工位类型时会移除不适用的工序引用，原件保留。</small>`,'保存工序');
}
export function attachmentForm(state,plan,op,kind){
  const used=op?op.references[kind]:plan.cardId;
  const docs=productDocuments(state,plan.productId,kind);
  const current=byId(docs,used);
  const number=current?.number??(op?sequence(plan.operations.indexOf(op))+' · ':'')+documentTypes[kind];
  return form('attach',plan.id,`<input name="operationId" type="hidden" value="${esc(op?.operationId)}">
    <input type="hidden" name="kind" value="${kind}">
    <div class="eng-hint"><b>${esc(op?.name||'共用资料')} · ${documentTypes[kind]}</b>${current?'当前 '+esc(current.version)+' · '+esc(current.name):'必需资料'}</div>
    ${docs.length?`<label>资料来源<select name="reuse">${option('','上传新原件')}
      ${pick(docs.toReversed(),null,d=>[d.name,d.version,d.sha256.slice(0,8),conflictStatus(state,d.id)].filter(Boolean).join(' · '))}</select></label>`:''}
    <fieldset class="eng-upload"><legend>新原件</legend>
      <div class="editor-fields">${input('number','资料编号',number,'required') }${input('version','独立版次','','required')}</div>
      ${input('source','编制或接收来源','内部编制','required')}
      <label>文件<input type="file" name="file" required></label></fieldset>
    <small>每个原件最多 2 MB，历史批次继续引用原始资料。</small>`,'关联资料');
}

function line(state,plan,op,kind,access){
  const id=op?op.references[kind]:plan.cardId;
  const label=id?'替换或复用':'添加资料';
  const conflict=conflictStatus(state,id)==='同版异文';
  return `<div class="eng-requirement">
    <span class="eng-kind">${icon(kind==='program'?'program':kind==='fixture'?'drawing':'clipboard')}</span>
    <div>${id?reference(state,id,access):`<b>${documentTypes[kind]}</b><small>必需 · 待补充</small>`}</div>
    ${id?revisionActions(state,id,access):''}
    ${conflict?act('workspace-tab','documents','核对原件'):''}
    ${editable(plan)?act('eng-attach',plan.id,label,'ui-secondary',id?'':'plus',data(op,kind)):''}</div>`;
}

export function routeView(product,{engineering:state,info,access,view,machines},tab){
  const plans=state.plans.filter(p=>p.productId===product.id).toReversed();
  const plan=byId(plans,view.planId)??info.plan??plans[0];
  if(!plan)return pane('process','工艺编制',empty('选用已收图纸，按模板建立受控工序。')+
    actions(act('eng-create',product.id,'按此图编制','ui-primary','plus')));
  const issues=gaps(state,plan,machines);
  const selected=plan.operations.find(o=>o.operationId===view.operationId)??plan.operations[0];
  const tools=`<div class="work-version">
    <label>编制记录<select id="eng-plan-select">${pick(plans,plan.id,p=>p.drawing+' 图 · '+p.title+' · '+p.route+' · '+p.status)}</select></label>
    ${tag(plan.status,plan.status==='已发布'?'ok':'info')}
    ${editable(plan)?act('eng-edit-plan',plan.id,'编辑要求','ui-secondary','edit'):''}
    ${plan.status==='已发布'?act('eng-revise',plan.packageId,'发起变更','ui-primary','copy'):''}
    ${act('eng-create',product.id,'新建方案','ui-secondary','plus')}</div>`;
  if(tab==='route'&&view.setupPage===plan.id)return setupPage(state,plan,selected,view,access,editable(plan));
  if(tab==='programs'){
    const entries=plan.operations.filter(op=>op.kind!=='qc');
    return tools+pane('program','工序指定程序',table(['工序','适用工位','程序版次','资料'],entries.map((op,i)=>[
      esc(sequence(plan.operations.indexOf(op))+' · '+op.name),esc(op.machine),reference(state,op.references.program,access),
      revisionActions(state,op.references.program,access)+(editable(plan)?act('eng-attach',plan.id,'替换程序','ui-link','',data(op,'program')):'')
    ]),'人工工序无需加工程序。'));
  }
  const summary=`<div class="eng-hint">${icon('drawing')} <b>${esc(documentFor(state,plan.drawingId)?.number)} · ${esc(plan.drawing)}</b>
    <span>${esc(plan.material||'材料待确认')}</span> ${revisionActions(state,plan.drawingId,access)}
    <span>${esc(plan.scope||'适用范围待明确')}</span></div>`;
  const check=`<div class="eng-check">
    ${issues.length?tag(issues.length+' 项待补','warn'):tag('资料齐备','ok')}
    <div>${issues.map(issue=>act(issue.operationId?'eng-step':'eng-edit-plan',plan.id,issue.message,'ui-link','',`data-operation="${esc(issue.operationId)}"`)).join('')||
      '<small>按当前清单复核。实际机床执行仍需现场确认。</small>'}</div>
    ${editable(plan)?act('eng-submit',plan.id,'提交技术审核','ui-primary','send',issues.length?'disabled':''):
      act('eng-review',plan.id,'查看审批','ui-secondary','clipboard')}</div>`;
  const steps=plan.operations.map((op,i)=>{
    const missing=issues.filter(item=>item.operationId===op.operationId).length;
    return `<button data-action="eng-step" data-id="${plan.id}" ${data(op)} aria-pressed="${op===selected}">
      <span>${sequence(i)}</span><div><b>${esc(op.name)}</b><small>${esc(op.machine)}</small></div>
      ${missing?tag('缺 '+missing,'warn'):icon('done')}</button>`;
  }).join('');
  const list=pane('process','工序路线',`<div class="eng-steps">${steps}</div>`+
    (editable(plan)?actions(act('eng-operation',plan.id,'添加工序','ui-link','plus')):''),plan.operations.length+' 道');
  const i=plan.operations.indexOf(selected);
  const controls=editable(plan)?actions(
    act('eng-operation',plan.id,'修改工序','ui-secondary','edit',data(selected)),
    i>0?act('eng-up',plan.id,'上移','ui-link','',data(selected)):'',
    i<plan.operations.length-1?act('eng-down',plan.id,'下移','ui-link','',data(selected)):'',
    plan.operations.length>1?act('eng-remove',plan.id,'移除','ui-link','',data(selected)):''):'';
  const detail=pane('layers',sequence(i)+' · '+selected.name,
    `<p class="muted">${esc(selected.instruction||'按工艺卡与工序资料执行')}</p>`+controls+
    needsFor(selected).map(kind=>line(state,plan,selected,kind,access)).join('')+
    (plan.externalCard?line(state,plan,null,'process',access):'')+
    routeResources(state,plan,selected,editable(plan))+
    setupEntry(state,plan,selected,editable(plan))+
    `<details class="eng-detail"><summary>结构化工艺卡 · ${esc(plan.route)}</summary><pre>${esc(routeCard(plan))}</pre></details>`,
    selected.machine+' · '+kinds[selected.kind]);
  return tools+summary+check+`<div class="eng-route">${list}${detail}</div>`;
}
