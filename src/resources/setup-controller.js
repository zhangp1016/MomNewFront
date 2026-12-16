import {byId,ensure} from '../engineering/documents.js';
import {updatePlan} from '../engineering/routes.js';
import {downloadFile} from '../workflow.js';
import {packageStatus} from '../engineering/approval.js';
import {referencesChanged,storeSetup,manifest,recordCheck,setupIds,modelCandidates,setupRoles} from './setups.js';
import {checkForm,packetForm,setupForm} from './setup-view.js';

export function setupController({get,view,save,surfaces,refresh}){
  const commands=['eng-setups','eng-setup-back','eng-setup','eng-purpose','eng-packet','eng-packet-export','eng-check'];
  const resolve=(state,id,operationId,setupId)=>{
    const plan=byId(state.plans,id);
    const op=plan?.operations.find(o=>o.operationId===operationId);
    const setup=byId(state.setups,setupId);
    ensure(op&&(!setupId||setup&&setupIds(op).includes(setupId)),'未找到此工序的指定修订。');
    return {plan,op,setup};
  };
  function enter(plan,op,setup){
    Object.assign(view,{planId:plan.id,operationId:op.operationId,setupPage:plan.id,setupId:setup?.id,historyId:null,purpose:'cam'});
    refresh();
    document.querySelector('.product-workspace .work-version')?.scrollIntoView({block:'nearest'});
  }
  async function click({dataset:data}){
    const {action,id,purpose,operation,setup:setupId}=data;
    const {state,access}=get();
    if(action==='eng-setup-back'){view.setupPage=null;refresh();return;}
    if(action==='eng-purpose'){view.purpose=id;refresh();return;}
    const selected=resolve(state,id,operation,setupId);
    const {plan,setup}=selected;
    const pkg=data.package&&byId(state.packages,data.package);
    if(data.package)ensure(pkg?.planId===id&&pkg.setups?.some(s=>s.setupId===setupId&&s.operationId===operation),
      '锁定资料与装夹修订不匹配，无法显示原清单。');
    const op=pkg?pkg.operations.find(o=>o.operationId===operation):selected.op;
    if(action==='eng-setups')return enter(plan,op,setup);
    ensure(access.read,'没有装夹资料读取权限。');
    if(action==='eng-setup'){
      const missing=Object.keys(setupRoles).filter(type=>!modelCandidates(state,op,type).length);
      ensure(!missing.length,'请先在“配置资源要求”选用具有工程修订的规格。待补 '+missing.map(k=>setupRoles[k]).join('、'));
      return surfaces.openEditor(setup?'修订装夹方案':'建立装夹方案','layers',setupForm(state,plan,op,setup));
    }
    const packet=await manifest(state,setup,op,purpose);
    const warning=pkg&&(packageStatus(state,pkg.id)==='已禁用'?'资料已禁用':referencesChanged(state,pkg,op,setup));
    ensure(get().access.read,'资料权限已变化。');
    if(action==='eng-check')return surfaces.openEditor('登记外部验证','shield',checkForm(plan,op,setup,packet));
    if(action==='eng-packet-export'){
      ensure(!warning&&get().access.download,warning||'无清单下载权限。');
      return downloadFile({name:'SET-'+setup.number+'-'+setup.version+'-'+purpose+'-'+packet.digest.slice(0,10)+'.json',
        text:JSON.stringify(packet,null,2)});
    }
    surfaces.openEditor('输入清单 · '+setup.version,'file',packetForm(packet,plan,op,setup,access,pkg,warning));
  }
  async function execute(command,id,fields){
    if(command==='setup'){
      const setup=await save('products.edit',(state,person)=>{
        let row;
        updatePlan(state,id,person,plan=>{
          const op=plan.operations.find(o=>o.operationId===fields.operationId);
          row=storeSetup(state,plan,op,fields,person);
        });
        return row;
      });
      const current=resolve(get().state,id,fields.operationId,setup.id);
      surfaces.closeEditor();enter(current.plan,current.op,current.setup);
      return '已保存装夹修订 '+setup.version;
    }
    const state=get().state;
    const {setup,op}=resolve(state,id,fields.operationId,fields.setupId);
    const packet=await manifest(state,setup,op,fields.purpose);
    ensure(packet.digest===fields.digest,'输入已变更，请重新核对清单。');
    await save('products.edit',(state,person)=>{
      const row=resolve(state,id,fields.operationId,fields.setupId);
      recordCheck(state,row.plan,row.op,row.setup,packet,fields,person);
    });
    surfaces.closeEditor();refresh();return '已登记外部核验记录';
  }
  return {handles:action=>commands.includes(action),click,execute,change(field){
    if(field.id==='rs-setup'){view.setupId=field.value;view.historyId=null;refresh();}
    if(field.id==='rs-history'){view.historyId=field.value;refresh();}
  }};
}
