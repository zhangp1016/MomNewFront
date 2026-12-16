import {setupController} from '../resources/setup-controller.js';
import {configureResources} from '../resources/usage.js';
import {requirementForm,requestedSpecs,useForm} from '../resources/usage-view.js';
import {resourceController} from '../resources/controller.js';
import {impactForm,controlForm,impactTotals} from './change-view.js';
import {packageControl} from './changes.js';
import {choiceForm} from './batch-view.js';
import {prepareCard,submitPlan,reviewPlan,reviewRights} from './approval.js';
import {submitForm,decisionForm} from './review-view.js';
import {planForm,operationForm,attachmentForm} from './route-view.js';
import {createPlan,updatePlan,revisePlan,changeOperation,moveOperation,attach} from './routes.js';
import {allowed} from '../services/access.js';
import {downloadFile} from '../workflow.js';
import {productIndex,receiveForm,receiptMatch,resolutionForm} from './product.js';
import {originalFor,readOriginal,receiveDrawing,resolveConflict,byId,ensure} from './documents.js';
import {previewOriginal} from './ui.js';

export function documentAccess(profile){
  return {read:allowed(profile,'documents.read'),download:allowed(profile,'documents.download')};
}

export function engineeringController({context,openResources,readTask,saveUsage,surfaces,save,openProduct,openReview,confirmChoice,applyImpact,reorder,refresh,register}){
  const view={planId:null,operationId:null,reviewId:null};
  const {openEditor,closeEditor,notify}=surfaces;
  const get=()=>{
    const data=context();
    return {...data,access:documentAccess(data.profile),index:productIndex(data.state,data.catalog,data.current)};
  };

  const setups=setupController({get,view,save,surfaces,refresh});
  const resources=resourceController({get,surfaces,save,openResources});
  async function click(control){
    if(setups.handles(control.dataset.action))return setups.click(control);
    if(resources.click(control))return;
    const {action,id}=control.dataset;
    const ctx=get();
    const {catalog,state,access,index,machines}=ctx;
    const plan=byId(state.plans,id);
    const op=plan?.operations.find(o=>o.operationId===control.dataset.operation);
    if(action==='eng-requirements')return openEditor('工序资源要求','layers',requirementForm(state,plan,op));
    if(action==='eng-acquire'||action==='eng-exchange'){
      const replace=action==='eng-exchange';
      const {actor,task}=readTask(id,replace);
      return openEditor(replace?'更换同规格实物':'开工与领用确认','wrench',useForm(ctx,task,actor,replace));
    }
    if(action==='eng-impact'){
      const order=byId(ctx.current,control.dataset.order);
      return openEditor('确认换版范围','layers',impactForm(state,order,byId(order.items,id)));
    }
    if(action==='eng-disable'||action==='eng-enable')
      return openEditor('资料使用控制','shield',controlForm(ctx,byId(state.packages,id),action==='eng-disable'));
    if(action==='eng-reorder')return reorder(byId(ctx.current,id));
    if(action==='eng-choose'){
      const order=byId(ctx.current,control.dataset.order);
      const item=byId(order.items,control.dataset.itemRef);
      const batch=byId(item.batches,id);
      return openEditor('核对批次生产依据','layers',choiceForm(state,order,item,batch,machines));
    }
    if(action==='eng-submit')return openEditor('送审前核对','clipboard',submitForm(state,plan));
    if(action==='eng-review'||action==='eng-back'){
      view.reviewId=id||null;return openReview();
    }
    if(action==='eng-continue'){
      view.planId=id;view.reviewId=null;return openProduct(plan.productId,'route');
    }
    if(action.startsWith('eng-decide-')){
      const decision=control.dataset.decision;
      return openEditor('记录审批意见','clipboard',decisionForm(state,id,decision));
    }
    if(action==='eng-create'||action==='eng-revise'||action==='eng-edit-plan'){
      const base=action==='eng-revise'?byId(state.packages,id):null;
      const product=byId(catalog,base?.productId??plan?.productId??id);
      ensure(product,'请选择产品。');
      const drawingId=control.dataset.drawing;
      return openEditor(plan?'编辑工艺要求':base?'发起技术变更':'按图编制工艺','process',planForm(ctx,product,plan,base,drawingId));
    }
    if(action==='eng-step'){
      view.planId=id;view.operationId=control.dataset.operation;refresh();
      const button=document.querySelector('.eng-steps button[aria-pressed="true"]');
      button?.focus({preventScroll:true});
      if(matchMedia('(max-width:800px)').matches)document.querySelector('.eng-route>section:last-child')?.scrollIntoView({block:'nearest'});
      return;
    }
    if(action==='eng-operation')return openEditor(op?'修改工序':'添加工序','process',operationForm(plan,op,machines));
    if(action==='eng-attach')return openEditor('关联工序资料','file',attachmentForm(state,plan,op,control.dataset.kind));
    if(['eng-up','eng-down','eng-remove'].includes(action)){
      const direction={'eng-up':-1,'eng-down':1,'eng-remove':0}[action];
      if(!direction&&!await surfaces.confirmAction('移除工序','仅解除草稿中本工序与资料的关联，原件保留。','移除'))return;
      await save('products.edit',(state,person)=>moveOperation(state,id,op.operationId,direction,person));
      view.planId=id;view.operationId=op.operationId;refresh();return;
    }
    if(action==='eng-receive')return openEditor('接收客户来图','drawing',receiveForm(catalog,id,index));
    if(action==='eng-match'){
      const form=control.form;
      form.elements.productId.value=id;
      receiptMatch(form,catalog,index,'productId');
      return;
    }
    if(action==='eng-register'){
      const start=()=>register(Object.fromEntries(new FormData(control.form)));
      if(control.form.elements.file.files.length)surfaces.confirmDiscard('建立档案后需重新选择原件，客户与图号会带入新档案。',start);
      else start();
      return;
    }
    if(action==='eng-preview')return openEditor('受控原件','file',previewOriginal(state,id,access));
    if(action==='eng-download'){
      const file=access.download&&originalFor(state,id);
      ensure(file,'无法下载，请核对原件及权限。');
      return downloadFile(file);
    }
    if(action==='eng-resolve')return openEditor('确认同版原件','shield',resolutionForm(state,id));
    throw new Error('当前操作不可用，请刷新重试。');
  }

  function change(field){
    resources.change(field);setups.change(field);
    const form=field.form;
    if(form?.dataset.engineering==='impact')impactTotals(form);
    if(form?.dataset.engineering==='choose-package'&&field.name==='drawingId'){
      const {state,machines,current}=get();
      const order=byId(current,form.dataset.id),item=byId(order.items,form.elements.itemId.value);
      openEditor('核对批次生产依据','layers',choiceForm(state,order,item,null,machines,field.value));
      return;
    }
    if(field.id==='eng-plan-select'){view.setupPage=null;view.planId=field.value;view.operationId=null;refresh();return;}
    if(form?.dataset.engineering==='attach'&&field.name==='reuse'){
      const group=form.querySelector('fieldset');
      group.hidden=group.disabled=!!field.value;
    }
    if(form?.dataset.engineering==='receive'){
      const {catalog,index}=get();
      receiptMatch(form,catalog,index,field.name);
    }
  }

  async function execute(form,submitter){
    const {id,engineering:command}=form.dataset;
    const fields=Object.fromEntries(new FormData(form));
    const {catalog,machines}=get();
    if(command==='setup'||command==='check')return setups.execute(command,id,fields);
    if(resources.handles(command))return resources.execute(command,id,fields);
    if(command==='acquire'||command==='exchange'){
      await saveUsage(id,fields,command==='exchange');
      closeEditor();refresh();return command==='acquire'?'开工与资源领用已记录':'替换与归还已记录';
    }
    if(command==='requirements'){
      const selected=requestedSpecs(get().state,fields,form);
      await save('products.edit',(state,person)=>updatePlan(state,id,person,p=>{
        const op=p.operations.find(o=>o.operationId===fields.operationId);
        ensure(op,'工序已变化，请重新打开。');
        configureResources(state,op,selected);
      }));
      view.planId=id;view.operationId=fields.operationId;
      closeEditor();refresh();return '已保存工序资源要求';
    }
    if(command==='impact'){
      await applyImpact(id,fields);
      closeEditor();refresh();return '已记录客户依据和批次用版范围';
    }
    if(command==='package-control'){
      await save('versions.publish',(state,person)=>packageControl(state,id,fields.mode==='disable',fields.note,person,get().current));
      closeEditor();refresh();return fields.mode==='disable'?'关联批次已标记技术暂停':'已登记处置记录';
    }
    if(command==='choose-package'){
      await confirmChoice(id,fields);
      closeEditor();refresh();return '已核对生产依据，下达时将锁定';
    }
    if(command==='submit'){
      const plan=byId(get().state.plans,id);
      const card=await prepareCard(plan);
      ensure(form.isConnected,'送审窗口已关闭。');
      await save('products.edit',(state,person)=>submitPlan(state,id,card,person,machines,{cosign:!!fields.cosign}));
      closeEditor();view.reviewId=id;openReview();
      return '已送审，清单已冻结';
    }
    if(command==='review'){
      const record=await save(reviewRights[fields.action],(state,person)=>
        reviewPlan(state,id,fields.action,fields.note,person,machines,fields.target));
      closeEditor();refresh();
      return record?'已发布归档 · '+record.code:fields.action==='reject'?'已退回编制':'已保存审批记录';
    }
    if(['create-plan','edit-plan','attach','operation'].includes(command)){
      const file=command==='attach'&&!fields.reuse?await readOriginal(fields.file):null;
      ensure(form.isConnected,'资料窗口已关闭。');
      const plan=await save('products.edit',(state,person)=>{
        if(command==='create-plan')return createPlan(state,{...fields,productId:id},person);
        if(command==='edit-plan')return revisePlan(state,id,fields,person);
        if(command==='operation')return changeOperation(state,id,fields.operationId,person,fields,machines);
        attach(state,id,fields,file,person);
        return byId(state.plans,id);
      });
      view.planId=plan.id;
      view.operationId=fields.operationId||(command==='operation'?plan.operations.at(-1).operationId:null);
      closeEditor();openProduct(plan.productId,'route');
      return command==='attach'?'资料已关联，未改变已发布内容':'工艺草稿已保存';
    }
    if(command==='receive'){
      const product=byId(catalog,fields.productId);
      ensure(product,'请选择要收图的产品。');
      const file=await readOriginal(fields.file);
      ensure(form.isConnected,'收件窗口已关闭。');
      const result=await save('drawings.receive',(state,person)=>receiveDrawing(state,fields,file,person));
      closeEditor();
      openProduct(product.id,'documents');
      return result.duplicate?'已记录重复收件，沿用同一份原件':result.conflict?'已保留两份原件，请核对同版内容':'来图已归档，待技术确认';
    }
    if(command==='resolve'){
      await save('products.edit',(state,person)=>resolveConflict(state,id,fields.note,person));
      closeEditor();refresh();
      return '已记录选用依据，历史原件保留';
    }
    throw new Error('未识别的资料操作。');
  }

  async function submit(form,submitter){
    if(form.getAttribute('aria-busy')==='true')return;
    form.setAttribute('aria-busy','true');
    const buttons=[...form.querySelectorAll('button:not(:disabled)')];
    buttons.forEach(el=>el.disabled=true);
    try{
      const message=await execute(form,submitter);
      if(message)notify(message);
    }catch(error){
      const output=form.querySelector('#edit-error,[data-eng-error]');
      if(!form.isConnected||!output)notify(error.message,true);
      else {output.textContent=error.message;output.scrollIntoView({block:'nearest'});}
    }finally{
      buttons.forEach(el=>el.disabled=false);
      form.removeAttribute('aria-busy');
    }
  }
  return {view,resources,click,change,submit};
}
