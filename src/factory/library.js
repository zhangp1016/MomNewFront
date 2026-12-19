export {resources} from './resource-ledger.js';
import {installationFields} from './installation-form.js';
import {bar,btn,check,choices,confirm,count,data,esc,fields,fileInput,filesHtml,fileTypes,group,hint,icon,input,items,lines,link,lookup,note,primary,purposes,removeRow,resourceTypes,row,section,select,stateTag,tag,when} from './ui.js';

import {productFiles} from './product-files.js';
import {approvalBook,decisions,drawingForm,productBook,receiptBook} from './product-book.js';
import {renderCatalog,star,versionSummary} from './product-catalog.js';
import {categoryName,productForm} from './product-directory.js';
import {catalogForm,modelName,manifestModels} from './model-catalog.js';
import {bulk} from './preparation.js';
function versionCard(ctx,v){
  const {d}=ctx;
  const can=right=>canForSteps(ctx,v.operations,right);
  const actions=[];
  const decide=action=>actions.push(btn('version.decide',decisions[action],v.id,'',action==='return'||action==='archive'?'ui-secondary':'ui-primary',action));
  if(['draft','returned'].includes(v.state)&&can('products.edit')&&!v.restrictedFiles){
    actions.push(btn('version.save','编辑草稿',v.id,'edit'));
    if(v.state==='draft')decide('submit');
  }
  const unsigned=v.requiresSign&&v.state==='submitted'&&v.decisions.at(-1)?.action!=='sign';
  if(unsigned&&can('quality.decide')&&!v.restrictedFiles)decide('sign');
  if(v.state==='submitted'&&can('versions.review')){decide('return');if(!unsigned&&!v.restrictedFiles)decide('approve');}
  if(v.state==='approved'&&can('versions.publish')&&!v.restrictedFiles)decide('publish');
  if(v.state==='published'&&can('versions.publish'))decide('archive');
  if(can('products.edit')&&!v.restrictedFiles)actions.push(link('version.copy','复制为新版',v.id));
  const product=lookup(d.products,v.productId);
  const common=v.commonFileIds||v.files.map(f=>f.id);
  const route=v.operations.map((step,index)=>{
    const station=lookup(d.stations,step.stationId);
    const setup=d.manifests?.filter(m=>m.operationId===step.id)??[];
    return group((index+1).toString().padStart(2,'0')+'　'+step.name,station?stationLabel(d,station):'—',
      can('products.edit')&&v.state==='published'?link('setup.archive','归档装夹输入',v.id,step.id):'',
      step.requirements.map(r=>row(r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||'')+(r.perPiece?' / 件':' / 批'))).join('')+
      (step.requiredTypes?.length?row('必备资料',step.requiredTypes.map(k=>fileTypes[k]).join('、')):'')+
      (step.fileIds?.length?filesHtml(ctx,product.files.filter(f=>step.fileIds.includes(f.id))):'')+
      setup.map(m=>{
        const pool=(d.resources||[]).flatMap(r=>r.models.map(model=>({...model,r})));
        const models=manifestModels(m).map(id=>lookup(pool,id));
        const part=lookup(product.files,m.partVersionId);
        const available=a=>a?.r.active&&a.fileId&&a.validation!=='revoked';
        const tooLarge=models.length>24||models.reduce((n,a)=>n+(a?.size||0),0)>134217728;
        const zip=can('documents.download')&&models.every(available)&&!tooLarge;
        return group('装夹记录 · '+m.target,m.digest.slice(0,12),tag(purposes[models[0]?.purpose||m.purpose]),(m.datum?hint(m.datum):'')+
          (part?row('零件模型',part.name+' · '+part.version):hint('零件模型未授权。'))+
          models.map(a=>a?row(a.r.code+' · '+a.r.name,a.version+(!a.r.active||a.validation==='revoked'?' · 已停用':''))+
            bar(link('model-card','版本详情',a.id),!zip&&available(a)&&can('documents.download')&&link('download','下载原件',a.fileId,a.fileName)):hint('未授权模型')).join('')+
          (tooLarge?hint('超过单次打包上限，请分批取件。'):'')+
          bar(zip&&link('model-bundle','下载这组资源模型',manifestModels(m).join(',')),
            part&&can('documents.download')&&link('download','下载零件模型',part.id,part.name)));
      }).join(''));
  }).join('');
  return section('process','工艺 '+v.version,'图版 '+v.drawing,
    bar(stateTag(v.state),...actions)+(v.state==='returned'?hint('退回原因 · '+(v.decisions.findLast(e=>e.action==='return')?.note||'请核对审批记录')+'。修改并保存草稿后可重新提交。'):'')+
    (unsigned?hint('等待质检员会签，完成后可审核。'):'')+
    (v.restrictedFiles?hint('部分随版资料未授权。请由有权查看完整资料的人员核对。'):'')+route+
    (v.legacyPrograms?hint('历史程序适用工序待核对，请复制新版并逐道指定程序。'):'')+
    (common.length?hint('随版资料')+filesHtml(ctx,product.files.filter(f=>common.includes(f.id))):'')+
    `<details class="fx-history"><summary>审核与发布 · ${v.decisions.length}</summary>${v.decisions.map(e=>row(decisions[e.action],[e.actor,when(e.at),e.note].filter(Boolean).join(' · '))).join('')}</details>`,v.state!=='archived');
}

export function products(ctx){
  const {d,s,can}=ctx;
  const versions=d.versions||[];
  const p=lookup(d.products,s.id);
  const c=s.catalog;
  const waiting=c.detailError?hint(c.detailError)+bar(link('pc-detail-retry','重新加载')):hint('正在读取产品档案…');
  if((s.full==='approval'||s.full==='product')&&(c.detailError||c.detailLoading||s.full==='product'&&!p))
    return {body:bar(btn('book-close','返回','','undo','ui-link'))+waiting};
  if(s.full==='product'&&p)return productBook(ctx,p,versions,versionCard);
  if(s.full==='approval'&&d.versions)return approvalBook(ctx,versions,versionCard);
  if(s.full==='receipts'&&d.receipts)return receiptBook(ctx);
  const body=renderCatalog(ctx);
  if(!s.id)return {body};
  if(c.detailError||c.detailLoading||!p)return {body,drawer:{title:'产品档案',symbol:'product',ref:'',body:waiting}};
  const routes=versions.filter(v=>v.productId===p.id).reverse();
  const {current,others}=productFiles(p,routes);
  const documents=current.length&&others.length?
    hint('当前图版与适用工艺 · '+current.length+' 份')+filesHtml(ctx,current)+
    `<details class="fx-history"><summary>其他版本与未关联资料 · ${others.length} 份</summary>${filesHtml(ctx,others)}</details>`:
    filesHtml(ctx,[...current,...others]);
  return {body,drawer:{title:'产品档案',symbol:'product',ref:p.code,
    body:section('product',p.name,p.active?'启用':'停用',
      (p.cover?`<button type="button" class="pc-cover" data-do="preview-file" data-id="${esc(p.cover.id)}" aria-label="预览产品图片"><img src="data:image/jpeg;base64,${esc(p.cover.jpeg)}" alt="${esc(p.name)}"><span>${icon('expand')}</span></button>`:'')+row('主分类',categoryName(d.productCategories,p))+
      (!p.categoryId&&p.category!=='未分类'?row('原类别',p.category):'')+row('客户',p.customer)+row('客户图号',p.drawingNo)+row('客户零件号',p.partNo)+row('材料',p.material)+
      row('业务标记',p.tags?.join('、')||'—')+
      (can('versions.read')?versionSummary({...p,versions:routes},true,true,ctx.p.stationIds!==null):'')+
      bar(star(p,true),p.family?.length>1&&link('product-book','派生关系 · '+p.family.length,p.id,'family')))+
      section('drawing','图纸与文件',p.files.length+' 份可见',documents+
        bar(p.active&&can('drawings.receive')&&btn('file.upload','上传文件',p.id,'plus')))+
      (can('versions.read')?routes.map(v=>versionCard(ctx,v)).join('')||section('process','工艺路线','',hint('暂无可见工艺版本。')):''),
    actions:bar(btn('open-book','完整档案','product','product'),can('products.edit')&&btn('product.save','编辑档案',p.id,'edit'),p.active&&can('products.edit')&&primary('version.new','编制工艺',p.id))}};
}

import {activeAreas,canInArea,canForSteps,stationLabel} from './areas.js';

function requirement(d,r){
  const specs=(d.resources||[]).filter(a=>a.active);
  return `<div class="fx-line-edit" data-req>${select('spec','需求规格',items(specs),r?.resourceId)}${count('amount','数量',r?.quantity)}${select('basis','用量口径',[['batch','每批'],['piece','每件']],r?.perPiece?'piece':'batch')}${removeRow()}</div>`;
}
const fileLabel=f=>fileTypes[f.kind]+' · '+f.name+' · '+f.version;
const editableStations=d=>d.stations.filter(st=>st.active&&
  (!d.factory?.areaAccess?.length||d.factory.areaAccess.some(a=>a.areaId===st.areaId&&a.grants.includes('products.edit'))));
export function operation(d,op,product){
  return `<div class="fx-operation" data-op><div class="fx-line-edit">${input('step','工序名称',op?.name)}${select('station','执行工位',items(editableStations(d),st=>stationLabel(d,st)),op?.stationId)}${removeRow()}</div>
    <div data-requirements>${op?.requirements.map(r=>requirement(d,r)).join('')||''}</div>${d.resources?.some(r=>r.active)?link('add-req','＋ 资源需求'):''}
    <details class="fx-op-files" ${op?.fileIds?.length||product?.files.some(f=>f.kind==='program')?'open':''}>
    <summary>工序专用资料与发布要求</summary>
    ${choices('本工序使用 · 共用资料无需重复勾选',product?.files.map(f=>check('stepFiles',fileLabel(f),f.id,op?.fileIds?.includes(f.id))).join('')||hint('请先在产品档案中上传原件。'))}
    ${choices('送审必备 · 按实际需要勾选',Object.entries(fileTypes).map(([k,label])=>check('requires',label,k,op?.requiredTypes?.includes(k))).join(''))}
    </details></div>`;
}
export function appendRequirement(d,node){
  node.closest('[data-op]').querySelector('[data-requirements]').insertAdjacentHTML('beforeend',requirement(d));
}
const boolSelect=active=>select('active','启用状态',[['true','启用'],['false','停用']],active??true);
const enabled=form=>({...data(form),active:data(form).active==='true'});
const codeField=(value,read=false)=>input('code','编号',value,'text','maxlength="40" required'+(read?' readonly':''));
const versionField=value=>input('version','版本',value,'text','maxlength="40" required placeholder="A.1"');
export function libraryForm(ctx,kind,id,extra){
  const {d,can,s}=ctx;
  if(kind.startsWith('drawing.'))return drawingForm({d},kind,id,extra);
  const productEditor=productForm(ctx,kind,id,extra);
  if(productEditor)return productEditor;
  if(kind==='file.upload'){
    return fields('上传技术资料',kind,select('type','资料类型',can('products.edit')?Object.entries(fileTypes):[['drawing','图纸']])+versionField('')+fileInput(),
      '','上传',form=>({...data(form),productId:id}));
  }
  if(['version.save','version.new','version.copy','version.reuse'].includes(kind)){
    const v=lookup(d.versions,id),reuse=kind==='version.reuse',p=lookup(d.products,reuse?extra:v?.productId||id);
    if(!editableStations(d).length)throw Error('暂无可编制工艺的启用工位，请核对工位与岗位权限。');
    const edit=kind==='version.save';
    const formSpec=fields(edit?'编辑工艺草稿':'编制工艺','version.save',versionField(edit?v.version:'')+input('drawing','图纸版次',reuse?p.currentDrawing||'':v?.drawing??p.currentDrawing??'')+
      check('requiresSign','审核前需质量会签','yes',v?.requiresSign)+
      (reuse?hint('仅沿用工艺路线和需求，须核对工位并重新选择当前产品的文件。'):'')+
      choices('共用资料 · 加工程序请在各工序内指定',p.files.filter(f=>f.kind!=='program').map(f=>check('files',fileLabel(f),f.id,v?.commonFileIds?.includes(f.id))).join('')||hint('暂无共用资料。'))+
      (v?.legacyPrograms?hint('原版加工程序未标明工序，请逐项核对并重新绑定。'):'')+
      lines('工序与资源需求','add-op',(v?.operations||[null]).map(op=>operation(d,op,p)).join('')),edit?id:'','保存草稿',form=>{
        const fd=new FormData(form);
        const operations=[...form.querySelectorAll('[data-op]')].map(el=>({stationId:el.querySelector('[name=station]').value,
          fileIds:[...el.querySelectorAll('[name=stepFiles]:checked')].map(n=>n.value),
          requiredTypes:[...el.querySelectorAll('[name=requires]:checked')].map(n=>n.value),
          name:el.querySelector('[name=step]').value,requirements:[...el.querySelectorAll('[data-req]')].map(r=>({
            resourceId:r.querySelector('[name=spec]').value,perPiece:r.querySelector('[name=basis]').value==='piece',quantity:Number(r.querySelector('[name=amount]').value)}))}));
        if(!operations.length)throw Error('至少保留一道工序。');
        return {productId:p.id,version:fd.get('version'),drawing:fd.get('drawing'),requiresSign:fd.has('requiresSign'),fileIds:fd.getAll('files'),operations};
      });
    return {...formSpec,product:p};
  }
  if(kind==='version.decide')return fields(decisions[extra]+' · '+lookup(d.versions,id).version,kind,
    note('处理意见',['archive','return','sign'].includes(extra))+hint(extra==='archive'?'停用后不能用于新批次，已下达批次保留原版。':'提交后可通过工艺记录追溯本次操作。'),id,
    decisions[extra],form=>({...data(form),action:extra}));
  if(kind==='stock.count'){
    const r=lookup(d.resources,extra),a=lookup(r.assets,id);
    return fields('盘点调整 · '+a.code,kind,hint(r.name+' · 账面结余 '+a.balance+' '+r.unit+'。请填入实际库存，差额将写入台账流水。')+
      input('balance','实盘数量（'+r.unit+'）','','number','required min="0" max="10000000" step="1"',true)+
      input('reason','盘点依据','','text','required maxlength="120"',true),id,'确认调整');
  }
  if(kind==='resource.save'){
    const r=lookup(d.resources,id);
    return fields(r?'编辑规格':'新增资源规格',kind,codeField(r?.code)+input('name','名称',r?.name)+
      select('type','资源类别',Object.entries(resourceTypes).filter(([k])=>!r||k===r.type))+
      input('brand','品牌（选填）',r?.brand,'text','maxlength="120"')+
      input('unit','计量单位',r?.unit??'台','text','required maxlength="16"'+(r?' readonly':''))+
      input('specification','规格说明',r?.specification,'text','maxlength="240"',true)+boolSelect(r?.active)+
      (!r?choices('刀具管理',check('consumable','刀片等耗材按数量扣减，未勾选时逐件追溯','yes')):hint(bulk(r)?'按数量管理':'逐件追溯')),
      id,'保存规格',form=>({...enabled(form),consumable:r?r.consumable:new FormData(form).has('consumable')}));
  }
  if(kind==='asset.save'||kind==='asset.new'){
    const r=lookup(d.resources,extra||id),a=lookup(r.assets,id);
    const machine=r.type==='machine';
    const areas=activeAreas(d).filter(area=>canInArea(ctx,area.id,'assets.edit'));
    const choices=[...(d.factory.factoryWide?[['','全厂共享']]:[]),...items(areas)];
    const defaultArea=a?a.areaId||'':lookup(areas,s.areaFilter)?.id||choices[0]?.[0]||'';
    const site=choices.length>1?select('areaId','存放范围',choices,defaultArea,false,false):'';
    const stations=d.stations.filter(st=>canInArea(ctx,st.areaId,'assets.edit'));
    const station=machine?installationFields(d,r,a,stations):select('stationId','绑定工位',[['','不绑定'],
      ...items(stations.filter(st=>st.active||st.id===a?.stationId),st=>stationLabel(d,st))],a?.stationId,false,false);
    const title=machine?(a?'编辑实物与安装':'登记实物与安装'):a?'编辑与调拨':'登记实物或批次';
    const form=fields(title,'asset.save',codeField(a?.code,!!a)+input('source','来源',a?.source)+input('location','存放位置',a?.location)+
      site+(machine?boolSelect(a?.active)+station:station+(!a&&bulk(r)?count('quantity','入库数量 · '+r.unit):'')+boolSelect(a?.active)),
      a?.id,'保存',el=>{
        const values=enabled(el);
        const stationId=machine&&!values.active?null:values.stationId||null;
        // A hidden area selector must not turn a removed machine into shared stock.
        const areaId=lookup(d.stations,stationId)?.areaId||
          (site?values.areaId:defaultArea)||null;
        return {...values,resourceId:r.id,areaId,stationId};
      });
    return machine?{...form,install:{spec:r,asset:a}}:form;
  }
  if(kind==='gauge.calibrate')return fields('登记校准',kind,input('certificate','证书编号')+input('validUntil','有效期至','','date'),id,'登记校准');
  if(kind.startsWith('model.'))return catalogForm({d,s},kind,id,extra);
  if(kind==='setup.archive'){
    const v=lookup(d.versions,id),p=lookup(d.products,v.productId);
    const stationId=lookup(v.operations,extra)?.stationId;
    const models=type=>d.resources.filter(r=>r.type===type&&r.active&&
      (type!=='machine'||r.assets.some(a=>a.active&&a.stationId===stationId))).flatMap(r=>r.models.filter(m=>m.fileId&&m.purpose!=='display'&&m.validation!=='revoked')
      .sort((a,b)=>Number(b.preferred)-Number(a.preferred)).map(m=>[m.id,r.code+' · '+modelName(m)+(m.preferred?' · 推荐':'')]));
    const parts=p.files.filter(f=>f.kind==='part'&&[...v.commonFileIds,...(lookup(v.operations,extra)?.fileIds||[])].includes(f.id));
    if(!models('machine').length||!models('material').length||!parts.length)throw Error('需先在工位安装机床、上传机床与毛坯工程模型，并在工艺中关联零件模型。');
    return fields('归档装夹输入',kind,select('modelId','工位机床模型',models('machine'),'',true)+select('stockModelId','毛坯模型',models('material'),'',true)+
      select('partFileId','零件模型',items(parts,f=>f.name), '',true)+
      choices('刀具与刀柄（选填）',models('toolAssembly').map(([key,label])=>check('tool',label,key)).join('')||hint('暂无授权模型。'))+
      choices('工装夹具（选填）',models('fixture').map(([key,label])=>check('fixture',label,key)).join('')||hint('暂无授权模型。'))+
      input('datum','装夹基准 / 刀位与安装说明（选填）','','text','maxlength="240"',true)+
      '<p class="fx-hint fx-wide" data-setup-info aria-live="polite"></p>','','归档输入',form=>{
        const fd=new FormData(form);
        return {versionId:id,operationId:extra,modelId:fd.get('modelId'),partFileId:fd.get('partFileId'),stockModelId:fd.get('stockModelId'),
          toolModelIds:fd.getAll('tool'),fixtureModelIds:fd.getAll('fixture'),datum:fd.get('datum')};
      });
  }
}

// Change the eligible originals together. Never leave hidden, incompatible files checked.
export function matchSetup(d,form){
  const controls=form.elements;
  const models=d.resources.flatMap(r=>r.models);
  const machine=lookup(models,controls.modelId.value);
  if(!machine)return;
  const eligible=id=>{
    const m=lookup(models,id);
    return m?.purpose===machine.purpose&&m.target===machine.target;
  };
  const stocks=controls.stockModelId;
  const options=[...stocks.options];
  for(const opt of options)opt.disabled=opt.hidden=!eligible(opt.value);
  if(!eligible(stocks.value))stocks.selectedIndex=options.findIndex(opt=>!opt.disabled);
  let cleared=false;
  for(const el of form.querySelectorAll('input[name=tool],input[name=fixture]')){
    el.disabled=!eligible(el.value);
    if(el.disabled&&el.checked){el.checked=false;cleared=true;}
  }
  const error=stocks.value?'':'未找到同用途、同适用环境的毛坯模型，请更换机床版次或补充毛坯模型。';
  controls.modelId.setCustomValidity(error);
  form.querySelector('[data-setup-info]').textContent=error||'按 '+purposes[machine.purpose]+' · '+machine.target+
    ' 匹配。'+(cleared?'已取消不匹配的选择。':'')+'仅保存版本组合与说明。';
}
