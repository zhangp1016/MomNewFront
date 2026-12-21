import {planSummary} from './inspection.js';
export {resources} from './resource-ledger.js';
import {installationFields} from './installation-form.js';
import {bar,btn,check,choices,confirm,count,data,esc,fields,fileInput,filesHtml,fileTypes,group,hint,icon,input,items,link,lookup,note,primary,purposes,resourceTypes,row,section,select,stateTag,tag,when} from './ui.js';

import {routeEditor} from './route-editor.js';
import {productFiles} from './product-files.js';
import {archiveBasis,opCode,requiredGaps} from './archive-data.js';
import {approvalBook,decisions,drawingForm,productBook,receiptBook} from './product-book.js';
import {renderCatalog,star} from './product-catalog.js';
import {productForm} from './product-directory.js';
import {catalogForm,modelName,manifestModels} from './model-catalog.js';
import {bulk} from './preparation.js';
function versionActions(ctx,v){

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
  return {actions,unsigned};
}
function setupDetails(ctx,product,step){
  const {d}=ctx;
  const can=right=>canForSteps(ctx,[step],right);
  const setup=d.manifests?.filter(m=>m.operationId===step.id)??[];
  return setup.map(m=>{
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
      }).join('');
}
function versionCard(ctx,v){
  const {d}=ctx;
  const can=right=>canForSteps(ctx,v.operations,right);
  const {actions,unsigned}=versionActions(ctx,v);
  const gaps=requiredGaps(v,lookup(d.products,v.productId)?.files||[],(d.versions||[]).filter(r=>r.productId===v.productId));
  const product=lookup(d.products,v.productId);
  const common=v.commonFileIds||v.files.map(f=>f.id);
  const route=v.operations.map((step,index)=>{
    const station=lookup(d.stations,step.stationId);
    return group(opCode(step,index)+'　'+step.name,station?stationLabel(d,station):'—',
      can('products.edit')&&v.state==='published'?link('setup.archive','归档装夹输入',v.id,step.id):'',
      step.requirements.map(r=>row(r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||'')+(r.perPiece?' / 件':' / 批'))).join('')+
      (step.requiredTypes?.length?row('必备资料',step.requiredTypes.map(k=>fileTypes[k]).join('、')):'')+
      (step.fileIds?.length?filesHtml(ctx,product.files.filter(f=>step.fileIds.includes(f.id))):'')+
      (step.reuseNote?row('沿用核对依据',step.reuseNote):'')+setupDetails(ctx,product,step));
  }).join('');
  return section('process','工艺 '+v.version,'图版 '+v.drawing,
    bar(stateTag(v.state),...actions)+(gaps.length?hint(gaps.join('，')):'')+(v.state==='returned'?hint('退回原因 · '+(v.decisions.findLast(e=>e.action==='return')?.note||'请核对审批记录')+'。修改并保存草稿后可重新提交。'):'')+
    planSummary(v.inspection)+(unsigned?hint('等待质检员会签，完成后可审核。'):'')+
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
  if(s.full==='product'&&p)return productBook(ctx,p,{versionActions,setupDetails});
  if(s.full==='approval'&&d.versions)return approvalBook(ctx,versions,versionCard);
  if(s.full==='receipts'&&d.receipts)return receiptBook(ctx);
  const body=renderCatalog(ctx);
  if(!s.id)return {body};
  if(c.detailError||c.detailLoading||!p)return {body,drawer:{title:'产品档案',symbol:'product',ref:'',body:waiting}};
  const {versions:routes,route,drawing,ready,steps,files}=archiveBasis(d,p);
  const doc=drawing||productFiles(p,routes).current.find(f=>f.kind==='drawing');
  const pending=routes.filter(v=>['draft','returned','submitted','approved'].includes(v.state));
  const technical=can('versions.read');
  const change=pending[0];
  const open=btn('open-book','完整档案','product','product','ui-primary');
  const summary=route?bar(tag('图纸 '+route.drawing+' · 工艺 '+route.version,'ok'),tag('已发布','info'))+
    (route.restrictedFiles?hint('部分资料未授权。'):hint('当前图版与适用工艺 · '+files.length+' 份')):
    ready.length>1?hint('有 '+ready.length+' 套可用工艺，请在完整档案中选择。'):
    hint(!p.active?'产品已停用。':technical?'暂无可见的新批适用工艺。':'仅展示可查阅的产品资料。');
  return {body,drawer:{title:'产品档案',symbol:'product',ref:p.code,
    body:section('product',p.name,p.active?'启用':'停用',
      (p.cover?`<button type="button" class="pc-cover" data-do="preview-file" data-id="${esc(p.cover.id)}" aria-label="预览产品图片"><img src="data:image/jpeg;base64,${esc(p.cover.jpeg)}" alt="${esc(p.name)}"><span>${icon('expand')}</span></button>`:'')+
      row('客户',p.customer)+row('客户图号',p.drawingNo)+(p.partNo?row('客户料号',p.partNo):'')+row('材料',p.material)+
      bar(star(p,true),link('product-book','基本信息',p.id,'family')))+
      section('drawing','新批资料',steps.length?steps.length+' 道工序':'',
        summary+(doc?filesHtml(ctx,[doc]):'')+
        steps.map(({code,op})=>row(code+' · '+op.name,lookup(d.stations,op.stationId)?.code)).join('')+
        (!route&&p.active&&can('drawings.receive')?bar(link('file.upload','上传资料',p.id)):'')+
        (change?`<div class="pa-pending">${stateTag(change.state)}${link('product-book','工艺 '+change.version+(pending.length>1?' 等 '+pending.length+' 版':''),p.id,'change')}</div>`:'')),
    actions:bar(can('products.edit')&&btn('product.save','编辑档案',p.id,'edit'),
      p.active&&can('products.edit')&&!routes.length&&btn('version.new','配置工艺',p.id,'plus'),open)}};
}

import {activeAreas,canInArea,canForSteps,stationLabel} from './areas.js';

const boolSelect=active=>select('active','启用状态',[['true','启用'],['false','停用']],active??true);
const enabled=form=>({...data(form),active:data(form).active==='true'});
const codeField=(value,read=false)=>input('code','编号',value,'text','maxlength="40" required'+(read?' readonly':''));
export function libraryForm(ctx,kind,id,extra){
  const {d,can,s}=ctx;
  if(kind.startsWith('drawing.'))return drawingForm({d},kind,id,extra);
  const productEditor=productForm(ctx,kind,id,extra);
  if(productEditor)return productEditor;
  if(kind==='file.upload'){
    const product=lookup(d.products,id);
    const prior=lookup(product?.files,extra);
    const intro=prior?hint('原件 '+prior.name+' · '+prior.version+' 将保留。上传后需在工艺草稿中引用新版。'):hint('先归档原件，引用时再选择适用工序。上传不会改变已发布工艺或订单。');
    const type=prior?row('资料类型',fileTypes[prior.kind]):select('type','资料类型',can('products.edit')?Object.entries(fileTypes):[['drawing','图纸']]);
    return fields(prior?'上传新版原件':'上传技术资料',kind,intro+type+input('version','文件版次','','text','maxlength="40" required')+fileInput(),
      '','上传',form=>{
        const values=data(form);
        if(prior&&values.version.trim()===prior.version)throw Error('请填写新的文件版次，原版将保留。');
        return {...values,productId:id,type:prior?.kind||values.type};
      });
  }
  if(['version.save','version.new','version.copy','version.reuse'].includes(kind))return routeEditor(ctx,kind,id,extra);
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
