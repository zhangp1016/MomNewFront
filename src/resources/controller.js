import {byId} from '../engineering/documents.js';
import {form,input} from '../engineering/ui.js';
import {assetForm,calibrationForm,modelForm,specFields,specForm} from './forms.js';
import {saveAsset,calibrate,registerModel,revokeModel,saveSpec,toggleResource,usesOf} from './library.js';
import {resourceView} from './view.js';

export function resourceController({get,surfaces,save,openResources}){
  const view={type:'',query:'',filter:'',specId:null};
  const edits={
    'eng-spec':(ctx,id)=>[id?'编辑资源规格':'新增资源规格','layers',specForm(byId(ctx.state.resources,id),view.type)],
    'eng-asset':(ctx,id,el)=>[id?'更新台账':'登记实物或批次','clipboard',assetForm(ctx,el.dataset.spec,id)],
    'eng-toggle-resource':({state},id)=>{
      const row=byId(state.assets,id)||byId(state.resources,id);
      return ['使用状态','shield',form('toggle-resource',id,input('note','变更原因','','required'),row.disabled?'确认恢复':'确认停用')];
    },
    'eng-calibrate':({state},id)=>['登记校准记录','shield',calibrationForm(byId(state.assets,id))],
    'eng-model':({state},id)=>['登记模型修订','layers',modelForm(byId(state.resources,id))],
    'eng-revoke-model':(ctx,id)=>['撤销模型修订','alert',form('revoke-model',id,
      '<p>撤销后关联方案需要复核，已锁定的清单仍保留原修订。</p>'+input('note','撤销原因','','required'),'确认撤销')]
  };
  const changes={
    spec:(state,id,f,p)=>saveSpec(state,id,f,p).id,
    asset:(state,id,f,p)=>saveAsset(state,f.specId,id,f,p,get().machines,usesOf(get().current)).resourceId,
    'toggle-resource':(state,id,f,p)=>toggleResource(state,id,f.note,p,usesOf(get().current)).id,
    calibrate:(state,id,f,p)=>byId(state.assets,calibrate(state,id,f,p).assetId).resourceId,
    model:(state,id,f,p)=>registerModel(state,id,f,p).resourceId,
    'revoke-model':(state,id,f,p)=>revokeModel(state,id,f.note,p).resourceId
  };
  function click(el){
    const {action,id}=el.dataset;
    if(Object.hasOwn(edits,action)){surfaces.openEditor(...edits[action](get(),id,el));return true;}
    if(action==='eng-group'){view.type=id;view.specId=null;}
    else if(action==='eng-spec-detail'||action==='eng-resource-search'){
      view.specId=id;
      if(action==='eng-resource-search')Object.assign(view,{type:'',filter:'',query:''});
    }else if(action==='eng-spec-close')view.specId=null;
    else return false;
    openResources();
    if(action==='eng-spec-detail'||action==='eng-resource-search')
      document.querySelector('[data-action="eng-spec-close"]')?.focus({preventScroll:true});
    return true;
  }
  function render(panel){
    const main=panel.querySelector('.rs-main');
    const scroll=main?.scrollTop||0;
    panel.innerHTML=resourceView(get(),view);
    panel.querySelector('.rs-main').scrollTop=scroll;
  }
  function filter(el){
    const isQuery=el.id==='resource-query';
    if(!isQuery&&el.id!=='resource-filter')return false;
    const pos=el.selectionStart;
    view[isQuery?'query':'filter']=el.value;
    view.specId=null;
    render(document.getElementById('resources'));
    const next=document.getElementById(el.id);
    next.focus({preventScroll:true});
    if(isQuery)next.setSelectionRange(pos,pos);
    return true;
  }
  return {view,click,render,filter,change(field){
    if(field.form?.dataset.engineering==='spec'&&field.name==='type')
      field.form.querySelector('[data-spec-fields]').innerHTML=specFields(field.value);
  },handles:command=>Object.hasOwn(changes,command),async execute(command,id,fields){
    const specId=await save(command==='calibrate'?'quality.decide':'resources.edit',(s,p)=>changes[command](s,id,fields,p));
    Object.assign(view,{specId,type:byId(get().state.resources,specId).type,filter:'',query:''});
    surfaces.closeEditor();openResources();
    return '资源档案已更新';
  }};
}
