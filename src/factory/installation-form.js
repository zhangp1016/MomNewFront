import {esc,fields,icon,input,items,listOptions,lookup,select} from './ui.js';
import {activeAreas,canInArea,fullArea,stationLabel} from './areas.js';
import {confirmation,equipmentOptions,machineKey,machineName,matchingProfiles,originName,presetOf,profileName,suggestedType,withMachineType} from './type-data.js';
import {binding,machines} from './station-data.js';
import {installationChoices,placementAreas} from './layout-resources.js';
import {equipmentPosition,placement} from './installation.js';
import {appliedModel,assignmentLabel,compatible,familyHint,intendedModel,modelLabel,thumbnail} from './appearance-data.js';
import {impactError} from './appearance-editor.js';

const preview='<div class="fx-wide ri-install" data-install-preview aria-live="polite"></div>';
const locationNote=(d,station)=>({true:'布局已摆放',false:'布局待摆放'})[placement(d,station)]||'布局待确认';
const pointLabel=(d,id)=>id==='shared'?'全厂共享':lookup(d.areas,id)?.name||'待选车间';
const modes={store:'暂存',install:'安装到工位',keep:'保持安装',move:'移机',remove:'卸下设备'};
const isTarget=mode=>mode==='install'||mode==='move';
const isStorage=mode=>mode==='store'||mode==='remove';

// Keep old labels editable. A text match is a hint, never evidence of a binding.
export function storagePointHint(d,point){
  const key=point.trim().toUpperCase();
  if(!key)return '';
  if(key.endsWith('车间')||d.areas.some(a=>[a.name,a.code].some(v=>v?.toUpperCase()===key)))
    return '这里看起来只填了车间名称或编号。建议核对存放范围，并补充具体区域或库位。';
  if(d.stations.some(st=>st.code.toUpperCase()===key))
    return '此处填写工位编号只记录存放点，不会建立安装关系。';
  return '';
}

export function stationTargets(d,spec,asset,areaId,stations=d.stations){
  const occupied=new Set(machines(d).map(m=>m.asset.stationId));
  return stations.filter(st=>st.active&&st.areaId===areaId&&!st.machineInstalled&&!occupied.has(st.id)&&
    st.id!==asset?.stationId&&compatible(d,spec,asset,st));
}

function route(d,asset,next){
  const before=asset&&equipmentPosition(d,asset);
  const line=(key,value)=>`<div><span>${key}</span><b>${esc(value)}</b></div>`;
  return '<div class="ri-route">'+(before?line('当前位置',before):'')+
    (next&&before!==next?line(asset?'保存后':'登记后',next):'')+'</div>';
}

function impact(change){
  return `<div class="rs-binding">${change.model?thumbnail(change.model):''}<div>
    <small>${esc(change.visual)}</small><small data-install-info data-error="${!!change.problem}">${esc(change.problem||change.message)}</small>
    ${change.warning?`<small class="rs-caution">${esc(change.warning)}</small>`:''}</div></div>`;
}

// A draft storage point belongs only to its own scope. Hidden fields never take
// part in validation or get sent alongside a station binding.
export function machineDestination(ctx,spec,asset,{scope='',point='',removing=false}={}){
  const {d,can}=ctx,installed=!!(asset?.active&&asset.stationId);
  const current=installed&&lookup(d.stations,asset.stationId);
  if(installed&&!current)throw Error('当前范围内无法核对原安装工位，请切换车间或联系管理员。');
  const areas=activeAreas(d).filter(a=>canInArea(ctx,a.id,'assets.edit'));
  const shops=items(areas),stores=[...(d.factory.factoryWide?[['shared','全厂共享']]:[]),...shops];
  if(!stores.length)throw Error('没有可用的存放范围，请核对车间权限。');
  const stations=d.stations.filter(st=>canInArea(ctx,st.areaId,'assets.edit'));
  const initial=removing?'remove':installed?'keep':'store';
  const choices=removing?[]:installed?['keep','move','remove']:['store','install'];
  const actions=choices.map(key=>`<button type="button" data-destination="${key}" aria-pressed="${key===initial}">
    ${icon(({store:'layers',install:'machine',keep:'check',move:'locate',remove:'undo'})[key])}${modes[key]}</button>`).join('');
  const suggested=!machineKey(spec)&&suggestedType(d,spec,familyHint(d,spec).type);
  const retire=current&&d.typeCatalog&&fullArea(d,current.areaId)&&canInArea(ctx,current.areaId,'layout.edit');
  const rooms=asset&&!installed&&spec.active?placementAreas(ctx,asset):[];
  const html=`<section class="fx-wide ri-destination">
      <input type="hidden" name="placementMode" value="${initial}">
      ${actions?`<div class="ri-modes" role="group" aria-label="设备去向">${actions}</div>`:''}
      <div class="ri-dest-pair">
        ${select('areaId','存放范围',[['','请选择存放范围'],...stores],scope)}
        ${input('location','具体存放点',point,'text','required maxlength="120" placeholder="例如 待装区 03 号位"')}
        ${!spec.stationType?select('confirmStationType','确认设备类型',[['','请选择设备类型'],...equipmentOptions(d)]):''}
        ${select('stationId','目标工位',[],'',!spec.stationType)}
      </div>
      ${retire?`<div class="ri-retire" data-retire hidden>${select('retireStation','卸下后的工位处理 · '+current.code,
        [['keep','保留空工位，供下次安装'],['retire','同时停用工位并移出布局']],'keep',true)}
        <small>${esc([profileName(d,current),originName(current)].filter(Boolean).join(' · '))}。停用后仍保留工位编号和历史。</small></div>`:''}
      <div class="ri-location-hint"><small data-location-hint></small>
        <button type="button" class="ui-link" data-reuse-point hidden>使用上次存放点</button>
        ${rooms.length?`<button type="button" class="ui-link" data-do="asset-place" data-id="${esc(asset.id)}" hidden>在车间新建工位并摆放 ${icon('arrow')}</button>`:''}
        ${suggested?`<button type="button" class="ui-link" data-suggest-type hidden>选用建议类型 · ${esc(machineName(d,withMachineType(d,spec,suggested)))}</button>`:''}
      </div>
      ${preview}
    </section>`;
  function bind(form,prior){
    const v=form.elements,{areaId,location,stationId,placementMode,confirmStationType:confirm}=v;
    const container=form.querySelector('.ri-destination'),pair=container.querySelector('.ri-dest-pair');
    const controls=[...container.querySelectorAll('[data-destination]')];
    const button=form.querySelector('[type=submit]'),hint=container.querySelector('[data-location-hint]');
    const reuse=container.querySelector('[data-reuse-point]'),suggest=container.querySelector('[data-suggest-type]');
    const place=container.querySelector('[data-do="asset-place"]');
    const output=container.querySelector('[data-install-preview]');
    const previous=asset?.previousStorage,previousArea=previous?.areaId||'shared';
    const reusable=previous&&stores.some(([id])=>id===previousArea);
    if(reusable)reuse.textContent='使用上次存放点 · '+pointLabel(d,previousArea)+' / '+previous.location;
    const show=(field,on)=>{if(field)field.closest('label').hidden=field.disabled=!on;};
    let mode=choices.includes(prior?.placementMode)?prior.placementMode:initial;
    const points=new Map();
    if(!installed)points.set(scope,point);
    if(prior&&isStorage(mode))points.set(prior.areaId,prior.location||'');
    let storageArea=isStorage(mode)&&prior?prior.areaId:scope;
    let targetArea=isTarget(mode)&&prior?prior.areaId:scope;
    let station=isTarget(mode)&&prior?prior.stationId:'',lastOptions;
    function sync(){
      const enabled=v.active?.value!=='false',store=isStorage(mode),target=isTarget(mode);
      const type=machineKey(spec)||confirm?.value,scopeId=areaId.value;
      const typed=type?withMachineType(d,spec,type):spec;
      if(retire){
        container.querySelector('[data-retire]').hidden=v.retireStation.disabled=mode!=='remove';
        if(mode!=='remove')v.retireStation.value='keep';
      }
      const mayConfirm=can('resources.edit')&&(!scopeId||canInArea(ctx,scopeId,'resources.edit'));
      const limited=target&&!spec.stationType;
      const disabled=installed&&!enabled&&mode!=='remove';
      placementMode.value=mode;
      for(const b of controls){
        b.setAttribute('aria-pressed',String(b.dataset.destination===mode));
        b.disabled=!enabled&&isTarget(b.dataset.destination);
      }
      pair.hidden=mode==='keep';
      show(areaId,store||target);show(location,store);show(confirm,limited&&mayConfirm);
      areaId.closest('label').querySelector('span').textContent=target?'目标车间':mode==='remove'?'卸下后存放范围':'存放范围';
      location.placeholder=scopeId==='shared'?'例如 中心库 03 号位':'例如 待装区 03 号位';
      stationId.closest('label').classList.toggle('fx-wide',!!(limited&&mayConfirm));
      const candidates=target&&type&&scopeId&&(!limited||mayConfirm)?
        stationTargets(d,typed,asset,scopeId,stations):[];
      const empty=!scopeId?'请先选择目标车间':!type?'请先确认类型':'暂无匹配的空闲工位';
      const options=listOptions([['',candidates.length?'请选择空闲工位':empty],
        ...items(candidates,s=>[s.code,s.name,profileName(d,s),locationNote(d,s)].join(' · '))],station);
      if(lastOptions!==options){stationId.innerHTML=options;lastOptions=options;}
      const selected=lookup(candidates,station);
      if(target)station=selected?.id||'';
      stationId.value=target?station:'';
      show(stationId,target);
      stationId.disabled=!target||!candidates.length;
      const canReuse=mode==='remove'&&reusable&&(previousArea!==scopeId||previous.location!==location.value);
      reuse.hidden=!canReuse;
      if(suggest)suggest.hidden=!(limited&&mayConfirm&&!type);
      // A handoff may carry the explicit type choice, but must not discard other edits.
      const noRule=type&&d.typeCatalog&&!matchingProfiles(d,type).length;
      const canPlace=place&&target&&type&&enabled&&(!limited||mayConfirm)&&!noRule&&
        rooms.some(a=>a.id===scopeId)&&v.source.value.trim()===asset.source&&storageArea===scope&&points.get(scope)===point;
      if(place){
        place.hidden=!canPlace;
        place.dataset.extra=scopeId;
        place.dataset.confirmType=limited?type||'':'';
      }
      let note='',next='',warning='',problem='';
      let save=asset?'保存':'登记设备';
      const pointHint=store&&storagePointHint(d,location.value);
      if(store){
        note=pointHint||(mode==='remove'?'请确认卸下后的存放范围和具体存放点。':
          scopeId==='shared'?'填写仓库和库位，安装时再选择目标车间。':'填写区域或库位，无需重复车间名称。');
        next=scopeId?pointLabel(d,scopeId)+' / '+(location.value.trim()||'待填写存放点'):'待选存放范围';
      }
      if(target){
        save=mode==='move'?'确认移机':asset?'确认安装':'登记并安装';
        if(limited&&!mayConfirm)problem='请先由有规格编辑权限的人员确认设备类型。';
        else if(noRule)problem='暂无启用的匹配工位类型。请联系管理员在「类型与匹配」中配置。';
        else if(!scopeId)note='安装时请选择具体车间。';
        else if(!type)note='该规格尚未定型。确认安装后，所选类型将保存到规格，供同型号设备共用。';
        else if(!candidates.length)note=pointLabel(d,scopeId)+' 暂无匹配的空闲工位（'+machineName(d,typed)+'）。'+
          (canPlace?limited?'保存布局时将确认规格类型并安装。':'保存布局后完成安装。':
          installed?'可换车间或保持安装。':'可先暂存，再从车间布局添加资源。');
        else note='仅列出匹配的空闲工位。'+(limited?'本次确认的类型将同步到规格。':'布局状态仅表示工位是否摆放。');
        if(!canPlace&&limited&&type&&mayConfirm&&!candidates.length)note+='暂存不会修改规格类型。';
        if(selected)next=equipmentPosition(d,{active:true,stationId:selected.id});
      }
      if(disabled)problem='停用前请先选择「卸下设备」，并确认存放点。';
      const change=selected||installed?installationChange(d,typed,asset,selected||(!store&&!target?current:null),enabled):null;
      if(change&&(selected||mode==='remove'))save=change.save;
      if(mode==='remove'&&v.retireStation?.value==='retire'){
        save='卸下并停用工位';
        change.warning='工位 '+current.code+' 将停用并移出布局。若仍有任务、工艺或实物引用，需先处理或选择保留空工位。'+change.warning;
      }
      if(asset&&mode!=='keep'&&scopeId&&(asset.areaId||'shared')!==scopeId)
        warning='保存后将变更设备所在范围，请核对调拨去向。';
      if(target&&selected&&change.problem)problem=change.problem;
      hint.textContent=problem||note;
      hint.dataset.error=String(!!problem);
      hint.dataset.warning=String(!!pointHint);
      hint.parentElement.hidden=!hint.textContent&&reuse.hidden&&(!suggest||suggest.hidden);
      output.innerHTML=route(d,asset,next)+(warning?'<small class="rs-caution">'+esc(warning)+'</small>':'')+
        (change&&(selected||mode==='remove')?impact(change):'');
      button.textContent=save;
      button.disabled=!!problem||target&&!selected;
    }
    function rebuild(){
      const target=isTarget(mode),list=target?shops:stores;
      const id=target?targetArea:storageArea;
      areaId.innerHTML=listOptions([['',target?'请选择目标车间':'请选择存放范围'],...list],
        list.some(([k])=>k===id)?id:list.length===1?list[0][0]:'');
      if(isStorage(mode))location.value=points.get(areaId.value)||'';
      sync();
    }
    for(const b of controls)b.addEventListener('click',()=>{
      if(b.disabled||mode===b.dataset.destination)return;
      mode=b.dataset.destination;
      rebuild();
    });
    reuse.addEventListener('click',()=>{
      if(!previous||reuse.hidden)return;
      areaId.value=storageArea=previousArea;
      location.value=previous.location;location.dispatchEvent(new Event('input',{bubbles:true}));location.focus();
    });
    suggest?.addEventListener('click',()=>{
      confirm.value=suggested;confirm.dispatchEvent(new Event('change',{bubbles:true}));
    });
    location.addEventListener('input',()=>{points.set(areaId.value,location.value);sync();});
    if(place)v.source.addEventListener('input',sync);
    form.addEventListener('change',e=>{
      if(e.target===areaId){
        if(isStorage(mode)){
          if(!storageArea&&areaId.value&&location.value&&!points.has(areaId.value))points.set(areaId.value,location.value);
          storageArea=areaId.value;location.value=points.get(storageArea)||'';
          if(!installed&&storageArea!==targetArea){targetArea=storageArea;station='';}
        }else{targetArea=areaId.value;station='';}
      }else if(e.target===stationId)station=stationId.value;
      else if(e.target===confirm)station='';
      else if(e.target===v.active&&!installed&&v.active.value==='false'&&mode==='install'){
        mode='store';rebuild();return;
      }
      sync();
    });
    rebuild();
  }
  function read(form){
    const v=form.elements,mode=v.placementMode.value;
    if(![...choices,...(removing?['remove']:[])].includes(mode))throw Error('请确认设备去向。');
    if(v.active?.value==='false'&&(isTarget(mode)||installed&&mode!=='remove'))throw Error('请先确认设备存放点。');
    if(mode==='keep')return {areaId:current.areaId,stationId:current.id};
    const area=v.areaId.value;
    if(!area)throw Error('请选择存放范围或目标车间。');
    if(isStorage(mode)){
      const location=v.location.value.trim();
      if(!location)throw Error('请填写具体存放点。');
      return {areaId:area==='shared'?null:area,stationId:null,location,
        ...(retire&&mode==='remove'&&v.retireStation.value==='retire'?{retireStation:true}:{})};
    }
    const type=machineKey(spec)||v.confirmStationType?.value;
    const station=lookup(stationTargets(d,withMachineType(d,spec,type),asset,area,stations),v.stationId.value);
    if(!station)throw Error('请选择类型匹配的空闲工位。');
    return {areaId:station.areaId,stationId:station.id,...(!machineKey(spec)?confirmation(d,type):{})};
  }
  return {html,bind,read};
}

export function stationInstallation(ctx,stationId){
  const {d}=ctx,station=lookup(d.stations,stationId);
  if(!station?.active||!canInArea(ctx,station.areaId,'assets.edit'))throw Error('请核对工位状态及实物编辑权限。');
  const {asset,spec}=binding(d,stationId);
  const attrs=(r,a)=>({id:a.id,resourceId:r.id,code:a.code,source:a.source,active:true});
  if(asset){
    const dest=machineDestination(ctx,spec,asset,{scope:station.areaId,removing:true});
    const label=`<div class="fx-wide ri-summary">${icon('machine')}<div><b>${esc(spec.name)}</b>
      <small>${esc(asset.code)} · 卸下后保留设备档案，默认保留空工位</small></div></div>`;
    const model=fields('卸下设备 · '+station.code,'asset.save',label+dest.html,'','确认卸下',
      form=>({...attrs(spec,asset),...dest.read(form)}));
    return {...model,intake:'binding',symbol:'machine',bind:dest.bind,install:true};
  }
  const choices=installationChoices(d,station);
  if(!choices.length)throw Error('没有匹配的设备。请在资源库核对安装规则、存放范围和可用状态。');
  const chosen=form=>choices.find(m=>m.asset.id===form.elements.namedItem('asset').value);
  const control=select('asset','选择设备',[['','请选择资源库中未安装的设备'],
    ...choices.map(({asset:a,spec:r})=>[a.id,a.code+' · '+r.name+' · '+machineName(d,r)+' · '+equipmentPosition(d,a)])],'',true);
  const model=fields('安装设备 · '+station.code,'asset.save',control+preview,'','确认安装',form=>{
    const selected=chosen(form);
    if(!selected)throw Error('请选择要安装的设备。');
    return {...attrs(selected.spec,selected.asset),stationId,areaId:station.areaId};
  });
  return {...model,intake:'binding',symbol:'machine',install:true,bind(form){
    const field=form.elements.asset,output=form.querySelector('[data-install-preview]');
    const sync=()=>{
      const selected=chosen(form);
      const change=selected&&installationChange(d,selected.spec,selected.asset,station);
      field.setCustomValidity(change?.problem||'');
      output.innerHTML=selected?
        route(d,selected.asset,equipmentPosition(d,{stationId,active:true}))+impact(change):
        '<small>'+esc(stationLabel(d,station)+' · '+locationNote(d,station))+'。仅显示同车间或全厂共享、类型匹配的可用设备。</small>';
    };
    field.addEventListener('change',sync);sync();
  }};
}

export function installationReceipt(d,cmd){
  const asset=lookup(lookup(d.resources,cmd.resourceId)?.assets,cmd.id);
  const from=asset?.active&&lookup(d.stations,asset.stationId);
  const to=cmd.active&&lookup(d.stations,cmd.stationId);
  if(from?.id===to?.id)return '';
  const device='设备 '+cmd.code;
  if(!to)return device+' 已从 '+from.code+' 卸下'+(cmd.active?'':'并停用设备')+(cmd.retireStation?'，原工位已停用':'，原工位已保留');
  return device+(from?' 已从 '+from.code+' 移至 ':' 已安装到 ')+to.code;
}

export function installationChange(d,spec,asset,station,enabled=true){
  const old=asset?.active&&lookup(d.stations,asset.stationId);
  const same=old&&old.id===station?.id&&enabled;
  const intended=intendedModel(d,spec,asset)||(!spec.legacyType&&presetOf(d,machineKey(spec),{assigned:true}));
  const model=(same||old&&!station)&&appliedModel(d,old)||intended;
  const visual=model?(!asset?.appearanceId&&!spec.appearanceId&&model===intended?'类型推荐':assignmentLabel(spec,asset,model))+' · '+modelLabel(model):'未指定外观，安装时使用兼容的工位模型。';
  const result={model,visual,save:asset?'保存':'登记实物'};
  if(old&&!same){
    result.warning='原工位将腾空，原采集密钥和未完成的程序交接将失效。';
    if(!enabled||!station)return {...result,save:enabled?'确认卸下':'卸下并停用',
      message:'从 '+old.code+' 卸下设备，保留实物档案和历史记录。'};
  }
  if(!enabled)return {...result,message:'此实物将停用。'};
  if(same)return {...result,message:'保持在 '+station.code+' 的安装，工位布局和采集配置不变。'};
  if(!station)return {...result,message:'仅保存暂存位置。'};
  const target=(old?'从 '+old.code+' 移至 ':'安装到 ')+station.code;
  const layout=placement(d,station)===false?'工位仍待摆放。':'保留工位坐标与朝向。';
  return {...result,save:old?'确认移机':asset?'确认安装':'登记并安装',
    problem:intended?impactError(d,[station.id],intended,true):'',
    message:target+'，'+layout+(station.type==='qc'?'人工检验工位使用现场报工。':'联网需另行配置只读采集。')};
}
