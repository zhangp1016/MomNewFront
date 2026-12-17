import {allowed,requireGrant} from '../services/access.js';
import {localStore,namespaced} from '../services/local-store.js';
import {sourceEditor} from '../components/demo-profile.js';
import {byPerson,stationsOf} from './directory.js';
import {accountMenu,accountPicker,profileCards,peopleDetail,peopleView,personForm,stationForm,updatePermissions} from './view.js';

// Local preview only. API mode never imports this entry or reads the preview account.
const key=namespaced('minimom-account-v1');
export function localAccount(){
  try{return sessionStorage.getItem(key)??'admin';}catch{return 'admin';}
}
const destinations={workshop:'车间',orders:'订单',process:'产品库',resources:'资源库',operator:'现场任务'};
const emptyFilters={query:'',role:'',status:''};

export function personnelController({root,surfaces,get,navigate,showDrawer,hideDrawer,save,switchAccount,blocked}){
  const trigger=root.querySelector('[data-action="account"]');
  const menu=root.querySelector('#account-menu');
  const panel=root.querySelector('#people');
  const drawer=root.querySelector('#person-detail');
  const view={...emptyFilters,tab:'members',person:null,template:null,back:'workshop',backLabel:'车间'};
  const context=()=>({...get(),view});
  function closeMenu(focus=false){
    menu.hidden=true;
    trigger.setAttribute('aria-expanded','false');
    if(focus)trigger.focus({preventScroll:true});
  }
  function dismiss(event){
    if(!menu.hidden&&!menu.contains(event.target)&&!trigger.contains(event.target))closeMenu();
  }
  document.addEventListener('pointerdown',dismiss);
  document.addEventListener('focusin',dismiss);
  function selectMember(id=null,reset=false){
    if(reset)Object.assign(view,emptyFilters);
    Object.assign(view,{person:id,tab:'members',template:null});
  }
  function render(){
    const ctx=context();
    panel.hidden=ctx.page!=='people'||!allowed(ctx.profile,'people.manage');
    if(panel.hidden){
      panel.replaceChildren();
      hideDrawer(drawer);
      return;
    }
    const scroll=panel.scrollTop;
    panel.innerHTML=peopleView(ctx);
    const detail=peopleDetail(ctx);
    if(detail)showDrawer(drawer,detail.title,detail.symbol,detail.id,detail.body,detail.footer,'people-close',detail.code);
    else hideDrawer(drawer);
    panel.scrollTop=scroll;
  }
  function closeDetail(){
    const current=view.person||view.template;
    view.person=view.template=null;
    render();
    const previous=[...panel.querySelectorAll('.pm-name,.pm-presets button')].find(b=>b.dataset.id===current);
    previous?.focus({preventScroll:true});
    previous?.scrollIntoView({block:'nearest'});
  }
  function escape(){
    if(!menu.hidden){closeMenu(true);return true;}
    if(!drawer.hidden){closeDetail();return true;}
    if(!panel.hidden){navigate(view.back);return true;}
    return false;
  }
  function input(field){
    if(field.id==='account-query'){
      const term=field.value.toLowerCase().trim();
      const list=root.querySelector('#account-options');
      list.scrollTop=0;
      for(const row of list.querySelectorAll('button'))row.hidden=!(row.textContent+' '+row.dataset.alias).toLowerCase().includes(term);
      list.querySelector('p').hidden=!!list.querySelector('button:not([hidden])');
    }
    if(field.form?.id==='person-editor'&&field.name==='roles')updatePermissions(field.form);
    const name={'people-query':'query','people-status':'status','people-role':'role'}[field.id];
    if(!name||field.isComposing)return;
    const caret=field.selectionStart,top=panel.scrollTop;
    view[name]=field.value;
    selectMember();
    render();
    const next=root.querySelector('#'+field.id);
    next.focus({preventScroll:true});
    if(name==='query')next.setSelectionRange(caret,caret);
    panel.scrollTop=top;
  }
  function accountAction(action,id){
    const {directory,profile}=context();
    if(action==='account'&&!menu.hidden){closeMenu(true);return;}
    if(action!=='account-use'&&blocked()){
      surfaces.notify('请先完成当前编辑或等待保存结束，再打开账号菜单。',true);return;
    }
    if(action==='account'){
      menu.innerHTML=accountMenu(profile);
      menu.hidden=false;
      trigger.setAttribute('aria-expanded','true');
      menu.querySelector('button')?.focus({preventScroll:true});
      return;
    }
    closeMenu(action!=='account-use');
    if(action==='account-info'&&profile.id){
      const person=byPerson(directory,profile.id);
      const cards=profileCards(directory,get().machines,person);
      surfaces.openEditor('个人信息','user',`<form class="pm-profile"><div class="dialog-body">${cards}</div></form>`);
    }else if(action==='account-switch'){
      surfaces.openEditor('切换账号','switchUser',accountPicker(directory,profile));
    }else if(action==='account-data'){
      surfaces.openEditor('数据与示例','layers',sourceEditor());
    }else if(action==='account-use'||action==='account-admin'){
      localStore.check('people');
      const target=byPerson(directory,action==='account-admin'?'admin':id);
      if(!target?.active)throw new Error('该账号已停用，请重新选择。');
      if(action==='account-use')surfaces.closeEditor();
      try{sessionStorage.setItem(key,target.id);}catch{ /* Active for this page only. */ }
      selectMember(null,true);
      switchAccount(target.id);
      surfaces.notify(target.id==='admin'?'已返回管理员':'当前账号 · '+target.name+'（'+target.code+'）');
    }
  }
  async function click(control){
    const {action,id}=control.dataset;
    if(action.startsWith('account'))return accountAction(action,id);
    const ctx=context();
    requireGrant(ctx.profile,'people.manage');
    closeMenu();
    if(action==='people-open'){
      if(blocked())throw new Error('请先完成当前编辑后再打开人员管理。');
      if(ctx.page!=='people'){
        view.back=Object.hasOwn(destinations,ctx.page)?ctx.page:ctx.page==='order-workspace'||ctx.page==='quality'?'orders':'workshop';
        view.backLabel=destinations[view.back];
        selectMember(null,true);
      }
      navigate('people');
      if(drawer.hidden)panel.querySelector('h1')?.focus({preventScroll:true});
      return;
    }
    if(ctx.page!=='people')return;
    if(action==='people-back'){navigate(view.back);return;}
    if(action==='people-close'){closeDetail();return;}
    if(action==='people-tab'){
      view.tab=id;
      view.person=view.template=null;
      panel.scrollTop=0;
    }else if(action==='people-clear')selectMember(null,true);
    else if(action==='people-detail')selectMember(id);
    else if(action==='people-template')view.template=id;
    else if(action==='people-link')selectMember(id,true);
    else if(action==='people-by-role'){selectMember(null,true);view.role=id;}
    else if(action==='people-edit'||action==='people-add'){
      const edit=action==='people-edit';
      surfaces.openEditor(edit?'编辑人员':'新增人员','users',personForm(ctx,edit?id:'',edit?'':id));
      updatePermissions(root.querySelector('#person-editor'));
      return;
    }else if(action==='people-assign'){
      const machine=ctx.machines.find(m=>m.id===id);
      surfaces.openEditor('工位分配','machine',stationForm(ctx.directory,machine));
      return;
    }else if(action==='people-status'){
      const person=byPerson(ctx.directory,id);
      const stations=person.active?stationsOf(ctx.directory,ctx.machines,id):[];
      if(stations.length){
        surfaces.notify('请先移交或解除负责工位（'+stations.map(m=>m.id).join('、')+'），再停用账号。',true);
        return;
      }
      const label=person.active?'停用':'启用';
      if(!await surfaces.confirmAction(label+'账号',label+' '+person.name+'（'+person.code+'）后，'+
        (person.active?'不能再以此账号作业，历史记录会保留。':'原有角色权限将重新生效。'),'确认'+label))return;
      await save({type:'status',id});
      selectMember(id,true);
      surfaces.notify('账号已'+label);
    }
    render();
    if(action==='people-tab')panel.querySelector('.pm-tabs [aria-pressed=true]')?.focus({preventScroll:true});
  }
  async function submit(form){
    if(form.id==='account-picker'||form.id==='local-sources'||form.classList.contains('pm-profile'))return;
    if(form.getAttribute('aria-busy')==='true')return;
    const data=new FormData(form),id=form.dataset.id;
    const request=form.id==='station-editor'?{type:'station',station:id,id:data.get('person')}:
      {type:id?'edit':'create',id,name:data.get('name'),code:data.get('code'),roles:data.getAll('roles'),stations:data.getAll('stations')};
    const button=form.querySelector('[type=submit]');
    const error=form.querySelector('#edit-error');
    button.disabled=true;form.setAttribute('aria-busy','true');error.textContent='';
    try{
      const result=await save(request,changes=>surfaces.confirmAction('确认变更工位负责人',
        changes.join('、')+'。任务中已登记的执行人保持不变。','确认变更'));
      if(!result)return;
      surfaces.closeEditor();
      if(request.type!=='station')selectMember(result.selected,true);
      render();
      if(request.type==='station')panel.querySelector('[data-action=people-assign][data-id="'+id+'"]')?.focus();
      else panel.querySelector('[data-member="'+result.selected+'"]')?.scrollIntoView({block:'nearest'});
      surfaces.notify(result.action+'成功');
    }catch(err){error.textContent=err.message;}
    finally{button.disabled=false;form.removeAttribute('aria-busy');}
  }
  return {render,input,click,escape,submit,closeMenu};
}
