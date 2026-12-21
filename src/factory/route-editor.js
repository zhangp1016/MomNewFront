import {featureEditor,planEditor,readPlan} from './inspection.js';
import {check,choices,count,esc,fields,fileTypes,formatSize,hint,icon,input,items,listOptions,lookup,note,select,tag} from './ui.js';
import {canAt,stationLabel} from './areas.js';
import {opCode,reuseIndex,reusedFiles} from './archive-data.js';

const all=(root,selector)=>[...root.querySelectorAll(selector)];
const control=(root,name)=>root.querySelector('[name="'+name+'"]');
const value=(root,name)=>control(root,name).value.trim();
const types=common=>Object.entries(fileTypes).filter(([kind])=>!(common&&kind==='program'));
const action=(key,label,symbol='',extra='')=>`<button type="button" class="ui-link" data-rt="${key}" title="${esc(label)}" ${extra}>${symbol?icon(symbol):''}${esc(label)}</button>`;
const flags=root=>all(root,'[name=requires]:checked').map(input=>input.value);
const selected=root=>all(root,'[data-ref]:not([hidden])').map(node=>node.dataset.ref);
// A pending replacement still owns its slot until saved or undone.
const reserved=root=>all(root,'[data-ref]').map(node=>node.dataset.ref);
const uploads=root=>all(root,'[data-upload]').map(node=>({
  type:value(node,'uploadKind'),version:value(node,'uploadVersion'),file:control(node,'original').files[0]
}));
const original=(f,canUpload)=>`<div class="rt-ref" data-ref="${esc(f.id)}">
  <input type="hidden" name="reference" value="${esc(f.id)}">
  ${tag(fileTypes[f.kind])}<span title="${esc(f.name)}">${esc(f.name)}</span><b>${esc(f.version)}</b>
  ${canUpload?action('replace','换版'):''}${action('unlink','移除')}</div>`;

function attachment(common,prior){
  const options=types(common);
  return `<div class="rt-upload" data-upload data-old="${esc(prior?.id||'')}">
    ${prior?`<small>换版后保留旧原件 · ${esc(prior.name)} ${esc(prior.version)}</small>`:''}
    ${prior?`<input type="hidden" name="uploadKind" value="${esc(prior.kind)}"><b>${esc(fileTypes[prior.kind])}</b>`:
      select('uploadKind','资料类型',options,common?'drawing':'process')}
    ${input('uploadVersion','文件版次','','text','required maxlength="40"')}
    ${input('original','原件','','file','required')}
    ${action('cancel-upload',prior?'撤销换版':'移除')}</div>`;
}

function references(product,ids,common,canUpload){
  const files=ids.map(id=>lookup(product.files,id)).filter(f=>f&&!(common&&f.kind==='program'));
  return `<div class="rt-refs" data-refs>
    <div class="rt-line"><strong>${common?'共用资料':'工序资料'}</strong>
      ${product.files.length?action('choose','引用已有','folder'):''}
      ${canUpload?action('upload','上传原件','upload'):''}</div>
    <div class="rt-selection">${files.map(f=>original(f,canUpload)).join('')}</div>
    <div class="rt-picker" hidden></div>
  </div>`;
}

function requirement(d,r){
  const options=items((d.resources||[]).filter(spec=>spec.active));
  if(r&&!options.some(([id])=>id===r.resourceId))options.unshift(['','原规格已停用，请调整']);
  return `<div class="rt-demand" data-req>${select('spec','需求规格',options,r?.resourceId)}
    ${count('amount','数量',r?.quantity)}${select('basis','用量口径',[['batch','每批'],['piece','每件']],r?.perPiece?'piece':'batch')}
    ${action('drop-demand','移除')}</div>`;
}

function operation({d,product,stations,reuse,edit,canUpload},op,code){
  const options=items(stations,st=>stationLabel(d,st));
  if(op&&!options.some(([id])=>id===op.stationId))options.unshift(['','原工位不可用，请重新指定']);
  const needs=op?.requiredTypes||[],resources=op?.requirements||[];
  return `<section class="rt-step" data-op>
    <div class="rt-line rt-actions"><b data-position></b>
      ${action('up','上移')}${action('down','下移')}${action('drop','删除工序')}</div>
    <div class="rt-line-fields">
      ${input('opCode','工序号',code,'text','required maxlength="40"')}
      ${input('step','工序名称',op?.name)}
      ${select('station','执行工位',options,op?.stationId)}
    </div>
    ${references(product,reuse?[]:op?.fileIds||[],false,canUpload)}
    <div data-alerts></div>
    <details class="rt-review" hidden>
      <summary>沿用核对</summary><small></small>${input('reuseNote','沿用核对依据',edit?op?.reuseNote||'':'','text','maxlength="240" placeholder="核对程序、检验要求与当前图版及工位的适用性"')}
    </details>
    <details class="rt-conditions"><summary>送审必备资料与资源需求 <span></span></summary>
      ${choices('送审时检查 · 共用资料和工序资料合并核对',types(false).map(([key,label])=>check('requires',label,key,needs.includes(key))).join(''))}
      <div data-requirements>${resources.map(r=>requirement(d,r)).join('')}</div>
      ${d.resources?.some(r=>r.active)?action('add-demand','资源需求','plus'):''}
    </details></section>`;
}

function readDraft(form,product){
  const steps=all(form,'[data-op]');
  const codes=new Set();
  const common=form.querySelector('.rt-common');
  const operations=steps.map(root=>{
    const code=value(root,'opCode');
    if(codes.has(code.toLowerCase()))throw Error('工序号 '+code+' 重复，请核对。');
    codes.add(code.toLowerCase());
    const requirements=all(root,'[data-req]').map(row=>({
      resourceId:value(row,'spec'),perPiece:value(row,'basis')==='piece',quantity:Number(value(row,'amount'))
    }));
    return {code,name:value(root,'step'),stationId:value(root,'station'),fileIds:selected(root),requiredTypes:flags(root),requirements,
      reuseNote:root.querySelector('.rt-review').hidden?'':value(root,'reuseNote')};
  });
  const files=[...uploads(common),...steps.flatMap((step,operation)=>uploads(step).map(item=>({...item,operation})))];
  if(files.length+new Set([...selected(common),...operations.flatMap(op=>op.fileIds)]).size>80)throw Error('每个工艺版本最多关联 80 份文件。');
  if(files.reduce((n,row)=>n+(row.file?.size||0),0)>10485760)throw Error('本次新增原件合计超过 10 MB，请分次保存或先在文件管理中上传。');
  for(const row of all(form,'[data-old]')){
    const prior=lookup(product.files,row.dataset.old);
    if(prior&&prior.version===value(row,'uploadVersion'))throw Error('换版时请填写新的文件版次，原版将保留。');
  }
  if(!operations.length)throw Error('至少保留一道工序。');
  return {productId:product.id,version:value(form,'version'),drawing:value(form,'drawing'),requiresSign:control(form,'requiresSign').checked,inspection:readPlan(form),
    fileIds:selected(common),operations,note:value(form,'note'),...(files.length?{uploads:files}:{})};
}

function bindDraft(form,config){
  const {product,d,canUpload}=config;
  const byId=new Map(product.files.map(f=>[f.id,f]));
  const prior=reuseIndex((d.versions||[]).filter(v=>v.productId===product.id));
  const common=form.querySelector('.rt-common');
  const steps=()=>all(form,'[data-op]');
  const records=root=>[...selected(root).map(id=>byId.get(id)),...uploads(root).filter(x=>x.file).map(x=>({kind:x.type,version:x.version}))];
  function update(){
    const features=all(form,'[data-feature]');
    form.querySelector('[data-rt=add-feature]').disabled=features.length>=10;
    for(const feature of features)control(feature,'samples').disabled=value(feature,'stage')==='first';
    const drawing=value(form,'drawing'),shared=records(common),ops=steps();
    const changed=shared.some(f=>f.kind==='drawing'&&f.version!==drawing);
    common.querySelector('[data-alerts]').textContent=changed?'共用图纸与标注图版不符，请在送审前核对。':'';
    form.querySelector('[data-rt=add]').disabled=ops.length>=50;
    const size=uploads(form).reduce((n,item)=>n+(item.file?.size||0),0);
    form.querySelector('[data-bytes]').textContent=size?'本次新增 '+formatSize(size)+' / 10 MB':'';
    ops.forEach((step,i)=>{
      step.querySelector('[data-position]').textContent='第 '+(i+1)+' 道';
      step.querySelector('[data-rt=up]').disabled=!i;
      step.querySelector('[data-rt=down]').disabled=i===ops.length-1;
      step.querySelector('[data-rt=drop]').disabled=ops.length===1;
      const code=value(step,'opCode'),station=value(step,'station');
      const local=records(step),files=shared.concat(local);
      const required=flags(step),missing=required.filter(k=>!files.some(f=>f.kind===k));
      const issues=[];
      if(missing.length)issues.push(code+' 缺少'+missing.map(k=>fileTypes[k]).join('、'));
      if(local.some(f=>f.kind==='drawing'&&f.version!==drawing))issues.push('工序引用的图纸与标注图版不符');
      if(ops.some(other=>step!==other&&value(other,'opCode').toLowerCase()===code.toLowerCase()))issues.push('工序号重复');
      step.querySelector('[data-alerts]').textContent=issues.join(' · ');
      const scope=reusedFiles(prior,files,drawing,code,station);
      const review=step.querySelector('.rt-review');
      const controlled=files.filter(f=>f.id&&['program','inspection'].includes(f.kind));
      const key=JSON.stringify([drawing,code,station,controlled.map(f=>f.id)]);
      if(review.dataset.key&&review.dataset.key!==key)control(review,'reuseNote').value='';
      if(review.dataset.key!==key)review.open=!!scope.length||!!value(review,'reuseNote');
      review.dataset.key=key;
      // People with partial access may not see the prior route which triggered a recheck.
      review.hidden=!controlled.length||(!scope.length&&!value(review,'reuseNote')&&d.factory?.factoryWide);
      review.querySelector('summary').textContent=scope.length?'送审前需核对沿用依据':'沿用核对（选填）';
      review.querySelector('small').textContent=scope.length?'图版、工序或工位与既有用途不同。请更换原件或说明沿用依据。'+scope.map(f=>f.name).join('、'):
        '若沿用其他方案中的程序或检验要求，可在这里记录依据。';
      step.querySelector('.rt-conditions summary span').textContent=required.length+' 类必备 · '+all(step,'[data-req]').length+' 个资源';
    });
  }
  function refreshChoices(tray){
    const area=tray.closest('[data-refs]');
    const excluded=new Set([...reserved(area),...(common.contains(tray)?steps().flatMap(reserved):reserved(common))]);
    const kind=tray.querySelector('select').value;
    const q=tray.querySelector('input').value.trim().toLowerCase();
    const visible=product.files.filter(f=>!excluded.has(f.id)&&(!common.contains(tray)||f.kind!=='program')&&(!kind||kind===f.kind)&&
      [f.name,f.version,fileTypes[f.kind]].join(' ').toLowerCase().includes(q));
    const drawing=value(form,'drawing');
    visible.sort((a,b)=>Number(b.kind==='drawing'&&b.version===drawing)-Number(a.kind==='drawing'&&a.version===drawing)||
      (b.registered||'').localeCompare(a.registered||'')||b.version.localeCompare(a.version,undefined,{numeric:true}));
    tray.querySelector('.rt-pool').innerHTML=visible.map(f=>`<button type="button" data-rt="use" data-fid="${esc(f.id)}">
      ${tag(fileTypes[f.kind])}<span>${esc(f.name)}</span><b>${esc(f.version)}</b>${icon('plus')}</button>`).join('')||hint('没有可引用的文件，已选和共用资料不会重复列出。');
  }
  function dismiss(){
    for(const tray of all(form,'.rt-picker:not([hidden])')){
      tray.hidden=true;tray.replaceChildren();
    }
  }
  form.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target.closest('.rt-picker'))event.preventDefault();
  });
  form.addEventListener('click',event=>{
    const el=event.target.closest('[data-rt]');
    if(!el||el.disabled||form.querySelector('[type=submit]').disabled)return;
    const cmd=el.dataset.rt;
    const refs=el.closest('[data-refs]'),op=el.closest('[data-op]');
    const tray=refs?.querySelector('.rt-picker');
    const chip=el.closest('[data-ref]');
    if(cmd==='choose'){
      const open=tray.hidden;
      dismiss();
      if(open){
        tray.innerHTML=`<div class="rt-line"><select aria-label="按资料类型筛选">${listOptions([['','全部类型'],...types(!op)],'')}</select>
          <input aria-label="搜索已有原件" type="search" placeholder="搜索文件名或版次">${action('close','完成')}</div>
          <div class="rt-pool"></div>`;
        tray.hidden=false;
        refreshChoices(tray);tray.querySelector('input').focus();
      }
      return;
    }
    if(cmd==='use'){
      const file=byId.get(el.dataset.fid);
      refs.querySelector('.rt-selection').insertAdjacentHTML('beforeend',original(file,canUpload));
      refreshChoices(tray);update();return;
    }
    dismiss();
    if(cmd==='upload'||cmd==='replace'){
      const area=refs.querySelector('.rt-selection');
      area.insertAdjacentHTML('beforeend',attachment(!op,byId.get(chip?.dataset.ref)));
      if(chip)chip.hidden=true;
      area.lastElementChild.querySelector('select,[name=uploadVersion]').focus();
    }
    if(cmd==='unlink')chip.remove();
    if(cmd==='cancel-upload'){
      const pending=el.closest('[data-upload]');
      const old=all(refs,'[data-ref]').find(ref=>ref.dataset.ref===pending.dataset.old);
      if(old)old.hidden=false;
      pending.remove();
    }
    if(cmd==='add'){
      const list=form.querySelector('[data-lines]');
      const existing=new Set(steps().map(step=>value(step,'opCode').toUpperCase()));
      let i=1;
      while(existing.has('OP'+10*i))i++;
      list.insertAdjacentHTML('beforeend',operation(config,null,'OP'+10*i));
      list.lastElementChild.scrollIntoView({block:'nearest'});
      control(list.lastElementChild,'step').focus();
    }
    if(cmd==='add-feature'){
      const list=form.querySelector('[data-features]');
      list.insertAdjacentHTML('beforeend',featureEditor());
      control(list.lastElementChild,'feature').focus();
    }
    if(cmd==='remove-feature')el.closest('[data-feature]').remove();
    if(cmd==='add-demand')op.querySelector('[data-requirements]').insertAdjacentHTML('beforeend',requirement(d));
    if(cmd==='drop-demand')el.closest('[data-req]').remove();
    if(cmd==='up')op.previousElementSibling?.before(op);
    if(cmd==='down')op.nextElementSibling?.after(op);
    if(cmd==='drop')op.remove();
    update();
    if(cmd==='up'||cmd==='down')op.scrollIntoView({block:'nearest'});
  });
  form.addEventListener('input',event=>{
    if(event.target.closest('.rt-picker'))return refreshChoices(event.target.closest('.rt-picker'));
    if(event.target.name!=='reuseNote')update();
  });
  form.addEventListener('change',event=>{
    if(!event.target.closest('.rt-picker'))update();
  });
  update();
}

export function routeEditor({d,can,...context},kind,id,extra){
  const version=lookup(d.versions,id);
  const reuse=kind==='version.reuse',edit=kind==='version.save';
  const product=lookup(d.products,reuse?extra:version?.productId||id);
  const stations=d.stations.filter(st=>st.active&&canAt({d,can,...context},st.id,'products.edit'));
  if(!stations.length)throw Error('暂无可编制工艺的启用工位，请核对工位与岗位权限。');
  if(!product||version?.restrictedFiles)throw Error('产品资料已变化或未完整授权，请刷新后核对。');
  const canUpload=can('drawings.receive')&&can('documents.read');
  const config={d,product,stations,reuse,edit,canUpload};
  const title=edit?'编辑工艺草稿':reuse?'沿用工序创建草稿':version?'复制为新工艺版本':'配置工艺资料';
  const refs=reuse?[]:version?.commonFileIds||[];
  const drawing=reuse?product.currentDrawing:version?.drawing||product.currentDrawing;
  const source=version&&!edit?hint(reuse?'沿用工序和需求，请重新选择本产品的原件。':
    '复制自工艺 '+version.version+' · 图纸 '+version.drawing+'。保留未改动的引用，保存后原版不变。'):'';
  const previous=edit?version.decisions.filter(e=>e.action==='draft').at(-1)?.note:'';
  const editor=fields(title,'version.save',`<div class="fx-wide pa-editor">
    <div class="rt-intro"><strong>${esc(product.code+' · '+product.name)}</strong>
      ${source}${hint('在此安排工序，上传或引用已准备的原件。随草稿保存的新增文件合计不超过 10 MB。')}
      ${version?.legacyPrograms?hint('旧版程序未指定工序，请逐项核对并关联。'):''}</div>
    <div class="rt-head">${input('version','工艺版本',edit?version.version:'','text','required maxlength="40" placeholder="如 B.2"')}
      ${input('drawing','图纸版次',drawing||'','text','required maxlength="120" placeholder="如 B"')}
      ${check('requiresSign','需质量会签','yes',version?.requiresSign)}</div>
    ${note('变更说明（选填）',false,previous)}
    ${planEditor(reuse?null:version?.inspection)}
    <section class="rt-common">${references(product,refs,true,canUpload)}<div data-alerts></div></section>
    <div data-lines>${(version?.operations||[null]).map((op,i)=>operation(config,op,opCode(op||{},i))).join('')}</div>
    <div class="rt-line">${action('add','添加工序','plus')}<span data-bytes></span></div></div>`,edit?id:'','保存草稿',form=>readDraft(form,product));
  return {...editor,bind:form=>bindDraft(form,config)};
}
