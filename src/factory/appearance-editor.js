import {newUuid} from './uuid.js';
import {esc,icon,lookup,tag,listOptions} from './ui.js';
import {buildPlan,modelOf,problems} from './floor-plan.js';
import {appearanceSource,canConfigure,canSync,descriptions,displayName,families,familyHint,footprint,installations,intendedModel,modelLabel,presets,recommendation,shapeOf,thumbnail} from './appearance-data.js';
import {createPreview} from './appearance-preview.js';
import {allowsShape,machineKey} from './type-data.js';

const button=(key,label,value='',style='ui-secondary',symbol='',attributes='')=>
  `<button type="button" data-rs="${key}" data-value="${esc(value)}" class="${style}" ${attributes}>${symbol?icon(symbol):''}${esc(label)}</button>`;
const fileInput=(name,title)=>`<label class="fx-field rs-file"><span>${title}</span>
  <span class="rs-file-control">${icon('upload')}<b>选择文件</b><span data-filename>未选择文件</span>
  <input type="file" name="${name}" aria-label="${title}" accept=".glb,model/gltf-binary"></span></label>`;
const field=(key,label,value,attrs='')=>`<label class="fx-field"><span>${label}</span>
  <input required name="${key}" value="${esc(value)}" ${attrs}></label>`;
const options=(key,label,list,value)=>`<label class="fx-field"><span>${label}</span>
  <select name="${key}">${listOptions(list,value)}</select></label>`;
const pressed=value=>'aria-pressed="'+Boolean(value)+'"';
const metric='type="number" min="0.3" max="12" step="0.01"';

// Preview the same oriented rectangles the layout editor and server validate. A failed
// check blocks just this selection. The default can still be saved for future installs.
export function impactError(d,stations,model,installing=false){
  if(!stations.length||!model)return '';
  const test={...d,sceneModels:[{...model,active:true},...d.sceneModels]};
  const ids=new Set(stations);
  for(const layout of d.layouts){
    if(!layout.stations.some(st=>ids.has(st.id)))continue;
    const plan=buildPlan(d,layout.areaId);
    for(const item of plan.items){
      if(!ids.has(item.stationId))continue;
      const station=lookup(d.stations,item.stationId);
      if(!installing&&station.type!==model.type)return station.code+' 的工位类型不匹配';
      item.modelId=model.id;
    }
    const errors=problems(test,plan);
    for(const item of plan.items)if(ids.has(item.stationId)&&errors.has(item.key))
      return item.code+' · '+errors.get(item.key);
  }
  return '';
}

function localForm(spec,base,archived,canUpload){
  const next=spec.models.filter(m=>m.purpose==='display');
  let n=1;
  while(next.some(m=>m.version==='V'+n))n++;
  const formats=[['new','上传新的 GLB'],...archived.map(m=>[m.id,m.version+' · '+m.fileName])];
  return `<div class="rs-inputs" data-local>
    ${archived.length?options('archive','文件来源',formats,'new'):''}
    <div class="rs-inputs" data-files>
      ${fileInput('light','车间外观 · GLB')}
      <small>自包含贴图，每份不超过 10 MB。</small>
      <label class="rs-check"><input type="checkbox" name="shared" checked>设备全景共用这份文件</label>
      <div data-detail hidden>${fileInput('detail','全景精细版 · GLB')}</div>
    </div>
    <div data-linked hidden>${options('linkedDetail','全景精细版',[['','共用车间文件']],'')}</div>
    ${field('name','外观名称',spec.name+'外观','maxlength="120"')}
    <div class="rs-inline">${field('version','外观版本','V'+n,'maxlength="40"')}
      ${options('front','原文件正面朝向',[[0,'+Z'],[270,'+X'],[180,'−Z'],[90,'−X']],0)}</div>
    <div class="rs-inline">${field('width','占地宽度 · m',base?.width||3,metric)}${field('depth','占地深度 · m',base?.depth||2,metric)}</div>
    <small>按底面中心落地，等比缩放。仅发布允许车间人员浏览的展示文件。</small>
    ${!canUpload?'<small>发布文件需原件权限。</small>':''}
  </div>`;
}

export function editAppearance(ctx,rid,extra,onSave,onClose){
  const {d,can,p}=ctx,spec=lookup(d.resources,rid);
  const [aid,restore]=extra.split('|'),asset=lookup(spec?.assets,aid);
  if(!canConfigure(ctx)||!spec?.active||spec.type!=='machine'||aid&&(!asset?.active||!can('assets.edit')))
    throw Error('当前规格或实物不能配置外观。');
  const startUpload=restore==='upload'&&can('documents.download');
  const history=asset||spec,chosen=modelOf(d,startUpload?history.appearanceId:restore||history.appearanceId);
  if(chosen?.hidden&&history.appearanceId!==chosen.id)throw Error('该预置已隐藏，请恢复选用后再关联。');
  const hint=familyHint(d,spec),all=presets(d,history.appearanceId).filter(m=>m.type!=='manual'),refs=installations(d,spec);
  const suited=m=>!!family&&m.type===family&&allowsShape(machineKey(spec),m);
  const fixed=asset?.stationId?lookup(d.stations,asset.stationId)?.type:hint.fixed?hint.type:null;
  const defaults=intendedModel(d,spec);
  const suggested=recommendation(d,spec);
  const preferred=chosen||(!defaults?.hidden&&defaults)||suggested;
  let family=fixed||preferred?.type||hint.type||'';
  const own=d.sceneModels.filter(m=>m.active&&!m.builtin&&families[m.type]&&(!m.custom||m.resourceId===rid));
  const archived=spec.models.filter(m=>m.purpose==='display'&&m.validation!=='revoked'&&m.fileId&&/\.glb$/i.test(m.fileName));
  const canUpload=can('documents.download');
  let tab=startUpload||preferred&&!preferred.builtin?'owned':'system';
  let selected=preferred?.id||all.find(suited)?.id||'';
  let uploading=startUpload,follow=false,quality='shop',showAll=false,dirty=false,saving=false,ready=false;
  let previewKey=0,nonce=newUuid(),timer,previewError='';
  const activeStations=new Set(),preview=createPreview();
  const dialog=document.createElement('dialog');
  dialog.className='rs-editor';
  dialog.setAttribute('aria-labelledby','rs-title');
  const typeChoices=[['','请选择设备结构'],...Object.entries(families)];
  dialog.innerHTML=`<form novalidate><header class="fx-heading">
    <div class="fx-heading-title"><span>${icon('product')}</span><div>
      <h1 id="rs-title">${asset?'配置单机外观':'配置三维外观'}</h1>
      <small>${esc([spec.code,spec.name,asset?.code,!asset&&d.factory.multi&&'全厂规格'].filter(Boolean).join(' · '))}</small>
    </div></div>
    <div class="rs-head">${options('type','设备结构',typeChoices,family)}
      ${button('cancel',ctx.s.resourceTab==='visuals'?'返回三维外观':'返回资源详情','','ui-link','undo')}</div>
  </header>
  <div class="rs-work">
    <section class="rs-options">
      <div class="fx-segment" role="group" aria-label="外观来源">
        ${button('tab','系统预置','system','','layers')}${button('tab','企业自有','owned','','product')}
      </div>
      <div data-choices></div>
      ${localForm(spec,preferred||all.find(suited),archived,canUpload)}
      <div data-rule></div>
    </section>
    <section class="rs-view">
      <div class="fx-pair"><h2 data-name></h2><span data-origin></span></div>
      <div class="rs-preview">
        <div class="rs-canvas" data-host></div>
        <div class="rs-view-actions">${button('camera','斜视','angle','','product',pressed(true))}${button('camera','正视','front','','top',pressed(false))}</div>
      </div>
      <div class="rs-facts"></div>
      <small data-part-count hidden></small>
      <div data-impact></div>
    </section>
  </div>
  <div class="rs-all" hidden></div>
  <footer class="rs-footer">
    <div role="status" data-status></div>
    <div class="fx-actions">
      ${asset?.appearanceId?button('follow','恢复沿用规格','','ui-link'):''}
      ${button('cancel','取消')}
      <button type="submit" class="ui-primary" disabled>${icon('check')}<span data-save></span></button>
    </div>
  </footer>
  <div class="rs-footer rs-discard" role="alertdialog" aria-modal="true" aria-labelledby="rs-discard-title" hidden>
    <span id="rs-discard-title">放弃未保存的修改？</span>
    <div class="fx-actions">
      ${button('continue','继续编辑','','ui-primary')}
      ${button('discard','放弃修改')}
    </div>
  </div></form>`;
  document.body.append(dialog);
  const $=selector=>dialog.querySelector(selector);
  const form=$('form'),control=name=>form.elements.namedItem(name);
  const save=$('[type=submit]'),status=$('[data-status]');
  const confirmation=$('.rs-discard');
  let returnFocus;
  const file=key=>control(key).files[0];
  const source=()=>archived.find(m=>m.id===control('archive')?.value);
  const base=()=>suggested&&suited(suggested)?suggested:all.find(suited);
  const newModel=()=>({id:'new',custom:true,type:family,active:true,name:control('name').value.trim(),version:control('version').value.trim(),
    width:control('width').valueAsNumber,depth:control('depth').valueAsNumber,front:Number(control('front').value),
    detailed:source()?!!control('linkedDetail').value:!control('shared').checked});
  const candidate=()=>follow?defaults||base():uploading?newModel():modelOf(d,selected);
  const affected=()=>asset?(asset.stationId?[asset.stationId]:[]):[...activeStations];
  const message=(value,error=false)=>{
    status.textContent=value;
    status.dataset.error=error;
  };
  control('type').disabled=!!fixed||!!asset&&!!defaults;
  const card=(m,grid=false)=>{
    const compatible=suited(m);
    const active=!uploading&&!follow&&selected===m.id;
    const desc=m.hidden?'已隐藏 · 当前使用':m.builtin?descriptions[shapeOf(m)]:m.version||footprint(m);
    return `<button type="button" class="rs-option" data-rs="pick" data-value="${m.id}" ${pressed(active)} ${compatible?'':'disabled'}>
      <span>${thumbnail(m)}</span><span><b>${esc(displayName(m))}</b><small>${esc(desc)}</small></span>
      ${active?icon('check'):grid&&!compatible?'<small>不适用</small>':''}</button>`;
  };
  function menu(){
    $('.rs-work').hidden=showAll;
    $('.rs-all').hidden=!showAll;
    $('footer').hidden=showAll;
    if(showAll){
      $('.rs-all').innerHTML=`<div class="fx-pair"><div><h2>全部预置 · ${all.length} 款</h2>
        <small>${family?'适用于当前结构的外观有 '+all.filter(suited).length+' 款':'请先选择设备结构'} · 辅助设施可在车间布局中添加</small></div>${button('back','返回选择','','ui-secondary','undo')}</div>
        <div class="rs-grid">${all.map(m=>card(m,true)).join('')}</div>`;
      return;
    }
    $('[data-local]').hidden=!uploading;
    for(const b of dialog.querySelectorAll('[data-rs=tab]'))b.setAttribute('aria-pressed',String(b.dataset.value===tab&&!follow));
    const system=tab==='system',choices=(system?all:own).filter(suited);
    $('[data-choices]').innerHTML=`<div class="fx-pair"><b>${uploading?'上传或复用外观':esc(families[family]||'选择设备结构')+' · '+choices.length+' 款'}</b>
      ${system?button('all','全部预置 '+all.length+' 款','','ui-link','layers'):
        canUpload&&!uploading?button('new','上传或复用 GLB','','ui-link','plus'):''}</div>
      <div class="rs-list">${choices.map(m=>card(m)).join('')}</div>`;
    $('[data-rule]').textContent=follow?'保存后此实物重新沿用规格。':uploading?'':
      !system&&!canUpload?'新增外观需原件权限。':!family?'选择设备结构后可查看兼容外观。':
      system?'通用示意外观，请按实物核对结构和占地。':'更换外观不会改变工程原件。';
  }
  function check(){
    const m=candidate(),ids=affected();
    let issue='';
    if(hint.mixed&&!asset)issue='同一规格安装了多种结构，请先核对实物与工位。';
    else if(!family||!m)issue='请选择设备结构和一款外观。';
    else if(!suited(m))issue='外观与设备类型不匹配。';
    else if(asset?.stationId&&!canSync(ctx))issue='更新已安装设备需要布局编辑权限。';
    else if(uploading&&!source()&&(!file('light')||m.detailed&&!file('detail')))issue='请补齐展示文件。';
    else if(uploading&&(!form.checkValidity()||!m.name||!m.version))issue='请核对名称、版本和占地尺寸。';
    else if(uploading&&!source()&&spec.models.some(v=>v.purpose==='display'&&v.version===m.version&&
      (v.target==='车间外观'||m.detailed&&v.target==='全景外观')))issue='此版本已有展示文件，请更换版本或复用原文件。';
    else if(!ready)issue=previewError||'正在校验外观…';
    else issue=impactError(d,ids,m);
    const same=!uploading&&!follow&&history.appearanceId===selected;
    save.disabled=!!issue||saving||same&&!activeStations.size;
    $('[data-save]').textContent=follow?'确认沿用规格':asset?'设为单机外观':same?'同步所选工位':restore&&selected===restore?'恢复此版':'设为默认外观';
    const caption=asset?(asset.stationId?'仅更新此实物及所在工位。':'仅更新此实物，新安装时应用。'):
      ids.length?'将同步 '+ids.length+' 个工位，其余工位保留原外观。':same?'当前默认外观已生效。':'新安装的设备将自动沿用，已安装设备保留原外观。';
    message(issue||caption,!!issue&&!!family&&!!m&&(ready||!!previewError));
  }
  function facts(){
    const m=candidate();
    $('[data-name]').textContent=m?modelLabel(m):'外观预览';
    $('[data-origin]').innerHTML=tag(follow?'沿用规格':appearanceSource(m),m?.builtin?'info':'owned');
    $('.rs-facts').innerHTML=m?`<span>参考占地 <b>${esc(footprint(m))}</b></span>
      ${m.detailed?`<div class="rs-view-actions">${button('quality','车间版','shop','','',pressed(quality==='shop'))}
        ${button('quality','全景版','detail','','',pressed(quality==='detail'))}</div>`:'<span>车间与全景共用</span>'}`:'';
    const installs=asset?refs.filter(i=>i.asset.id===aid):refs;
    $('[data-impact]').innerHTML=
      (installs.length?`<div class="fx-pair"><b>已安装设备 · ${installs.length} 台</b>
       ${asset?'':tag('默认保留原外观','warn')}</div>
       ${installs.map(({station,asset:a,model})=>{
         const aligned=m&&m.id===(model?.baseId||model?.id);
         const fixed=asset||a.appearanceId||!canSync(ctx)||!m||aligned;
         const label=[lookup(d.areas,station.areaId)?.name,'工位 '+station.code,'设备 '+a.code].filter(Boolean).join(' · ');
         const note=asset?'随本次更新':a.appearanceId?'单机指定':!canSync(ctx)?'无同步权限':aligned?'已一致':'同步更新';
         return `<label class="rs-sync">${asset?'':`<input type="checkbox" data-sync="${station.id}" ${fixed?'disabled':''} ${activeStations.has(station.id)?'checked':''}>`}
           <span>${esc(label)}<small>当前 · ${esc(modelLabel(model))}</small></span><b>${note}</b></label>`;
       }).join('')}`:'<small>尚未安装，保存外观不会创建工位或实物。</small>');
  }
  async function show(){
    const token=++previewKey;
    ready=false;previewError='';
    const m=candidate(),host=$('[data-host]');
    const parts=$('[data-part-count]');
    parts.hidden=true;
    preview.clear();
    host.innerHTML='';
    for(const b of dialog.querySelectorAll('[data-rs=camera]'))b.setAttribute('aria-pressed',String(b.dataset.value==='angle'));
    facts();check();
    if(!m||!family||m.type!==family){host.textContent='选择兼容外观后在这里预览';return;}
    const archivedSource=uploading&&source();
    if(uploading&&!archivedSource&&(!file('light')||m.detailed&&!file('detail'))){
      host.textContent='选择自包含的 GLB 文件后可预览';return;
    }
    if(uploading&&(!Number.isFinite(m.width)||!Number.isFinite(m.depth)||m.width<=0||m.depth<=0)){
      message('请核对占地尺寸。',true);return;
    }
    try{
      host.textContent='正在加载…';
      if(uploading&&m.detailed){
        // Validate the other level as well. Either failing must leave the ledger unchanged.
        const {loadAppearance,parseAppearance}=await import('./display-glb.js');
        const {disposeParts}=await import('../workshop-graphics.js');
        const second=quality==='shop';
        const other=archivedSource?await loadAppearance(p,{...m,fileId:second?lookup(archived,control('linkedDetail').value).fileId:archivedSource.fileId}):
          await parseAppearance(file(second?'detail':'light'),m);
        disposeParts(other);
        if(token!==previewKey)return;
      }
      let visual=m;
      if(archivedSource)visual={...m,id:null,fileId:quality==='detail'?lookup(archived,control('linkedDetail').value).fileId:archivedSource.fileId};
      const mainFile=uploading&&!archivedSource?file(quality==='detail'?'detail':'light'):null;
      const actual=await preview.show(host,p,visual,quality,mainFile);
      if(token!==previewKey)return;
      for(const b of dialog.querySelectorAll('[data-rs=camera]'))b.disabled=!actual;
      if(actual&&m.custom&&m.type!=='qc'&&(!m.detailed||quality==='detail')){
        parts.hidden=false;
        parts.textContent=preview.parts.length?'设备全景可定位 '+preview.parts.length+' 个已标注部件。':'未识别部件标注，设备全景将展示整机。';
      }
      ready=true;check();
    }catch(e){
      if(token!==previewKey)return;
      host.textContent='预览不可用';
      previewError=e.code||e.message?.includes('请')?e.message:'文件无法解析，请检查几何、贴图和格式。';
      message(previewError,true);
    }
  }
  function reset(){
    activeStations.clear();quality='shop';preview.clear();showAll=false;
    menu();show();
  }
  function chooseTab(next){
    tab=next;follow=false;
    const pick=tab==='system'?all:own;
    selected=pick.find(m=>m.id===preferred?.id&&suited(m))?.id||pick.find(suited)?.id||'';
    uploading=tab==='owned'&&!selected&&canUpload;
    reset();
  }
  function continueEditing(){
    confirmation.hidden=true;
    $('header').inert=$('.rs-work').inert=$('footer').hidden=false;
    const target=returnFocus?.isConnected?returnFocus:$('footer [data-rs=cancel]');
    target.focus({preventScroll:true});
  }
  function close(){
    if(saving)return;
    if(!confirmation.hidden)return continueEditing();
    if(showAll){showAll=false;menu();return;}
    if(!dirty)return dialog.close();
    returnFocus=form.contains(document.activeElement)?document.activeElement:null;
    $('header').inert=$('.rs-work').inert=$('footer').hidden=true;
    confirmation.hidden=false;
    $('[data-rs=continue]').focus({preventScroll:true});
  }
  function markDirty(){dirty=true;nonce=newUuid();}
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('[data-rs]');
    if(!b||saving)return;
    const {rs,value}=b.dataset;
    if(rs==='cancel')return close();
    if(rs==='discard'||rs==='refresh')return dialog.close();
    if(rs==='continue')return continueEditing();
    if(rs==='camera'){
      preview.angle(value==='front');
      for(const el of dialog.querySelectorAll('[data-rs=camera]'))el.setAttribute('aria-pressed',String(el===b));
      return;
    }
    if(rs==='quality'){quality=value;return show();}
    if(rs==='all'||rs==='back'){showAll=rs==='all';return menu();}
    markDirty();
    if(rs==='tab')return chooseTab(value);
    if(rs==='follow'){follow=true;uploading=false;family=defaults?.type||family;return reset();}
    if(rs==='pick'){selected=value;follow=uploading=false;return reset();}
    if(rs==='new'){uploading=true;follow=false;return reset();}
  });
  dialog.addEventListener('input',e=>{
    if(saving)return;
    markDirty();
    const el=e.target;
    if(el.type==='file')el.parentElement.querySelector('[data-filename]').textContent=file(el.name)?.name||'未选择文件';
    if(el.dataset.sync){
      if(el.checked)activeStations.add(el.dataset.sync);else activeStations.delete(el.dataset.sync);
      check();return;
    }
    if(el.name==='type'){
      family=el.value;
      if(base())for(const key of ['width','depth'])control(key).value=base()[key];
      return chooseTab(tab);
    }
    if(el.name==='archive'){
      const doc=source();
      $('[data-files]').hidden=!!doc;
      $('[data-linked]').hidden=!doc;
      control('version').readOnly=!!doc;
      control('version').value=doc?.version||control('version').defaultValue;
      control('linkedDetail').innerHTML=listOptions([['','共用车间文件'],...archived.filter(m=>m.id!==doc?.id&&m.version===doc?.version).map(m=>[m.id,m.fileName])],'');
      control('name').value=doc?doc.fileName.replace(/\.glb$/i,''):control('name').defaultValue;
    }
    if(el.name==='shared')$('[data-detail]').hidden=el.checked;
    if(el.name==='light'&&file('light'))control('name').value=file('light').name.replace(/\.glb$/i,'').slice(0,120);
    if(['name','version'].includes(el.name)){facts();check();return;}
    quality='shop';ready=false;previewKey++;clearTimeout(timer);save.disabled=true;
    if(['width','depth'].includes(el.name)){timer=setTimeout(show,300);return;}
    activeStations.clear();show();
  });
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!confirmation.hidden||save.disabled||saving||showAll||!ready)return;
    const target={resourceId:rid,assetId:aid||null,stationIds:[...activeStations]};
    const m=candidate(),doc=source();
    let cmd={kind:'appearance.save',...target,modelId:follow?null:m.id};
    if(uploading){
      const {name,type,width,depth,front,version}=m;
      const visual={...target,name,type,width,depth,front};
      const light=file('light'),detail=m.detailed?file('detail'):null;
      cmd=doc?{...visual,kind:'appearance.link',sourceId:doc.id,detailId:control('linkedDetail').value||null}:
        {...visual,kind:'appearance.upload',version,fileName:light.name,fileSize:light.size,detailName:detail?.name||null,file:detail?new Blob([light,detail]):light};
    }
    saving=true;form.inert=true;message('正在保存并核对工位…');
    try{
      await onSave(cmd,d.revision,nonce);
      dirty=false;dialog.close();
    }catch(e){
      message(e.message,true);
      if(['scope_changed','revision_conflict'].includes(e.code)){
        save.disabled=true;
        status.insertAdjacentHTML('beforeend',button('refresh','关闭并刷新','','ui-link'));
      }
    }finally{saving=false;form.inert=false;}
  });
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  const unload=e=>{if(dirty){e.preventDefault();e.returnValue=true;}};
  window.addEventListener('beforeunload',unload);
  dialog.addEventListener('close',()=>{
    clearTimeout(timer);previewKey++;preview.clear();dialog.remove();window.removeEventListener('beforeunload',unload);
    onClose();
  },{once:true});
  dialog.showModal();
  reset();
}
