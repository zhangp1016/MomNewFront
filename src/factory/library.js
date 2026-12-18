import {captureSetting} from './device-actions.js';
import {bar,btn,check,choices,confirm,count,data,esc,fields,fileInput,filesHtml,fileTypes,filter,find,group,hint,input,items,lines,link,lookup,match,note,primary,purposes,removeRow,resourceTypes,row,section,select,stateTag,table,tag,text,title,tools,when} from './ui.js';

import {approvalBook,decisions,drawingForm,productBook,receiptBook} from './product-book.js';
import {grid,panel} from './book.js';
import {catalog,catalogFilter,catalogForm,modelName,manifestModels} from './model-catalog.js';
import {bulk} from './preparation.js';
function versionCard(ctx,v){
  const {d,can}=ctx;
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
  if(s.full==='product'&&p)return productBook(ctx,p,versions,versionCard);
  if(s.full==='approval'&&d.versions)return approvalBook(ctx,versions,versionCard);
  if(s.full==='receipts'&&d.receipts)return receiptBook(ctx);
  const pending=versions.filter(v=>['submitted','approved','returned'].includes(v.state));
  const filtered=d.products.filter(p=>(!s.category||s.category===p.category)&&match(s.q,p.code,p.name,p.material,p.category,p.customer,p.drawingNo,p.partNo)&&
    (!s.filter||s.filter==='active'&&p.active||s.filter==='pending'&&pending.some(v=>v.productId===p.id)||s.filter==='inactive'&&!p.active));
  const actions=bar(d.receipts&&btn('open-book','来图收件箱 · '+d.receipts.filter(r=>['conflict','pending'].includes(r.state)).length,'receipts','drawing'),
    d.versions&&btn('open-book','工艺审批 · '+pending.length,'approval','process'),can('products.edit')&&primary('product.save','新增产品'));
  const categories=[...new Set(d.products.map(p=>p.category))].sort();
  const list=filtered.map(p=>[p.id,text(p.name,p.code),text(p.drawingNo,p.customer),text(p.category,p.material),p.versions.map(v=>tag(v.version+' · '+({draft:'草稿',approved:'待发布',submitted:'待审核',returned:'已退回',published:'已发布',archived:'已停用'})[v.state],v.state==='published'?'ok':'neutral')).join(' ')||'—',tag(p.active?'启用':'停用',p.active?'ok':'neutral')]);
  const body=title('product','产品与工艺',`${d.products.length} 个产品 · ${versions.length} 个工艺版本 · ${pending.length} 项待处理`,actions)+
    tools(find(s.q,'搜索产品、图号、零件号或客户'),filter('产品类别',[['','全部类别'],...categories.map(k=>[k,k])],s.category).replace('data-filter','data-category'),
      filter('产品状态',[['','全部产品'],['pending','待处理工艺'],['active','启用'],['inactive','停用']],s.filter),
      btn('product-style',s.cards?'列表':'卡片','',s.cards?'list':'layers'))+
    (s.cards&&list.length?grid(...filtered.map(item=>panel('product',item.name,row('编号',item.code)+row('图号',item.drawingNo)+row('客户',item.customer)+
      row('类别 / 材料',item.category+' · '+item.material)+bar(...item.versions.map(v=>stateTag(v.state)),link('select','查看',item.id)),
      tag(item.active?'启用':'停用',item.active?'ok':'neutral')))):
    table(['产品 / 编号','图号 / 客户','类别 / 材料','工艺版本','状态'],list,s.id,'暂无符合条件的产品','登记产品后可上传技术资料、编制工艺并提交审批。'));
  if(!p)return {body};
  const routes=versions.filter(v=>v.productId===p.id).reverse();
  return {body,drawer:{title:'产品档案',symbol:'product',ref:p.code,
    body:section('product',p.name,p.category,row('客户',p.customer)+row('图号',p.drawingNo)+row('材料',p.material))+
      section('drawing','图纸与文件',p.files.length+' 份可见',filesHtml(ctx,p.files)+
        bar(p.active&&can('drawings.receive')&&btn('file.upload','上传文件',p.id,'plus')))+
      (routes.map(v=>versionCard(ctx,v)).join('')||section('process','工艺路线','',hint('暂无工艺版本。'))),
    actions:bar(btn('open-book','完整档案','product','product'),can('products.edit')&&btn('product.save','编辑档案',p.id,'edit'),p.active&&can('products.edit')&&primary('version.new','编制工艺',p.id))}};
}

import {activeAreas,areaFilter,isPlant,placeLabel,stationLabel} from './areas.js';
import {modelLibrary,resourceTabs} from './model-library.js';

const assetState={available:'可用',inUse:'领用中',disabled:'停用或已耗尽',unconfirmed:'待校准'};
const tone={available:'ok',inUse:'info',disabled:'neutral',unconfirmed:'warn'};
function assetCard({d,can},r,a){
  const station=lookup(d.stations,a.stationId);
  return group(a.code,[placeLabel(d,a),a.location,a.source].join(' · '),tag(assetState[a.state],tone[a.state]),
    (station?row('工位',station.code):'')+(bulk(r)?row('库存',a.balance+' '+r.unit):'')+
    (r.type==='gauge'?row('校准有效期',a.validUntil)+a.calibrations.map(c=>row(c.certificate,c.actor+' · '+c.validUntil)).join(''):'')+
    (r.type==='machine'?captureSetting(d,can,a,station):'')+
    bar(can('assets.edit')&&(!d.factory.areaId||a.areaId===d.factory.areaId)&&link('asset.save','编辑实物',a.id,r.id),
      r.type==='gauge'&&can('gauges.calibrate')&&a.active&&link('gauge.calibrate','登记校准',a.id),station&&link('locate','车间定位',station.id),station?.active&&r.type==='machine'&&link('asset-monitor','设备全景',station.id)));
}

export function resources(ctx){
  const {d,s,can}=ctx;
  if(s.resourceTab==='engineering'&&can('models.read'))return catalog(ctx);
  if(s.resourceTab==='models'&&can('models.read'))return modelLibrary(ctx);
  const pool=s.areaFilter?d.resources.map(r=>({...r,assets:r.assets.filter(a=>!a.areaId||a.areaId===s.areaFilter)})).filter(r=>r.assets.length):d.resources;
  const matches=r=>!s.availability||(s.availability==='empty'?!r.assets.some(a=>a.available):r.assets.some(a=>a.state===s.availability));
  const list=pool.filter(r=>matches(r)&&(!s.filter||r.type===s.filter)&&match(s.q,r.code,r.name,r.specification,...r.assets.flatMap(a=>[a.code,a.source,a.location,placeLabel(d,a)])));
  const rows=list.map(r=>{
    const available=r.assets.reduce((n,a)=>n+a.available,0);
    const check=r.assets.filter(a=>a.state==='unconfirmed').length;
    return [r.id,text(r.name,r.code),esc(resourceTypes[r.type]),tag(!r.active?'已停用':available+' '+r.unit+'可用',available?'ok':'neutral')+(check?' '+tag(check+' 待校准','warn'):''),
      esc(r.assets.map(a=>[isPlant(d)&&placeLabel(d,a),lookup(d.stations,a.stationId)?.code||a.location].filter(Boolean).join(' · ')).slice(0,3).join(' / ')||'—'),r.models.length+' 份'];
  });
  const assets=d.resources.flatMap(r=>r.assets);
  const body=title('layers','制造资源库',`${d.resources.length} 个规格 · ${assets.length} 项实物与批次 · ${assets.filter(a=>a.state==='inUse').length} 项领用中`,
      bar(resourceTabs(ctx),can('resources.edit')&&primary('resource.save','新增规格')))+
    tools(find(s.q,'搜索规格、实物编号或批号'),areaFilter(d,s),filter('资源类别',[['','全部类别'],...Object.entries(resourceTypes)],s.filter),
      catalogFilter('availability','可用情况',[['','全部状态'],['available','有可用'],['inUse','领用中'],['unconfirmed','待校准'],['empty','无可用']],s.availability))+
    table(['名称 / 编号','分类','可用情况','工位 / 位置','模型'],rows,s.id,'暂无符合条件的资源','先建规格，再登记该规格下的实物或材料批次。');
  const r=lookup(pool,s.id);
  if(!r)return {body};
  const uses=d.tasks?.flatMap(t=>t.uses.filter(u=>u.resourceId===r.id).map(u=>group(u.assetCode,t.batchNo+' · '+t.name,
    link('open-task','查看任务',t.id),row(u.endedAt?'已结束':'使用中',u.quantity+' '+u.unit))))||[];
  return {body,drawer:{title:'资源详情',symbol:'layers',ref:r.code,
    body:section('clipboard',r.name,resourceTypes[r.type],row('规格说明',r.specification||'—')+row('单位',r.unit)+row('状态',r.active?'启用':'停用'))+
      section('machine',bulk(r)?'材料批次':'实物',r.assets.length+' 项',r.assets.map(a=>assetCard(ctx,r,a)).join('')||hint('尚未登记实物。'))+
      section('history','使用与引用',uses.length+' 条',uses.join('')||hint('暂无记录。'),false)+
      section('layers','模型与文件',r.models.length+' 份',r.models.map(m=>group(modelName(m),m.source+' · '+m.license,
        tag(m.validation==='revoked'?'已停用':m.preferred?'推荐':m.purpose==='display'?'展示':'可选',m.preferred?'ok':'neutral'),
        row('单位',m.unit)+row('SHA-256',m.sha256)+bar(m.purpose!=='display'&&link('model-card','版本详情',m.id),r.active&&m.validation!=='revoked'&&can('documents.download')&&m.fileId&&link('download','下载',m.fileId,m.fileName),
          m.validation!=='revoked'&&m.fileId&&can('resources.edit')&&link('model.revoke','停用模型',m.id)))).join('')+
        bar(can('resources.edit')&&r.active&&btn('model.upload','上传模型',r.id,'plus')),false),
    actions:bar(can('resources.edit')&&btn('resource.save','编辑规格',r.id,'edit'),can('assets.edit')&&r.active&&primary('asset.new',bulk(r)?'登记批次':'登记实物',r.id))}};
}

function requirement(d,r){
  const specs=(d.resources||[]).filter(a=>a.active);
  return `<div class="fx-line-edit" data-req>${select('spec','需求规格',items(specs),r?.resourceId)}${count('amount','数量',r?.quantity)}${select('basis','用量口径',[['batch','每批'],['piece','每件']],r?.perPiece?'piece':'batch')}${removeRow()}</div>`;
}
const fileLabel=f=>fileTypes[f.kind]+' · '+f.name+' · '+f.version;
export function operation(d,op,product){
  return `<div class="fx-operation" data-op><div class="fx-line-edit">${input('step','工序名称',op?.name)}${select('station','执行工位',items(d.stations.filter(a=>a.active),st=>stationLabel(d,st)),op?.stationId)}${removeRow()}</div>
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
export function libraryForm({d,can,s},kind,id,extra){
  if(kind.startsWith('drawing.'))return drawingForm({d},kind,id,extra);
  if(['product.save','product.from-drawing','product.copy'].includes(kind)){
    const source=kind==='product.copy'&&lookup(d.products,id);
    const receipt=kind==='product.from-drawing'&&lookup(d.receipts,id);
    const p=source?{name:source.name,category:source.category,material:source.material}:receipt||lookup(d.products,id);
    const edit=kind==='product.save'&&id;
    return fields(edit?'编辑产品':source?'派生新产品':'新增产品','product.save',codeField(p?.code)+input('name','产品名称',p?.name)+
      input('category','类别',p?.category)+input('material','材料',p?.material)+input('customer','客户',p?.customer)+
      input('drawingNo','客户图号',p?.drawingNo)+input('partNo','客户零件号（选填）',p?.partNo||'','text','maxlength="120"')+boolSelect(p?.active)+
      (source?hint('沿用类别和材料。请重新填写客户及图号，原件和程序不会复制。'):receipt?hint('保存后请在来图收件箱核对并确认归档。'):''),
      edit||'','保存产品',form=>({...enabled(form),partNo:data(form).partNo.trim()||null,...(source?{derivedFrom:id}:{})}));
  }
  if(kind==='file.upload'){
    return fields('上传技术资料',kind,select('type','资料类型',can('products.edit')?Object.entries(fileTypes):[['drawing','图纸']])+versionField('')+fileInput(),
      '','上传',form=>({...data(form),productId:id}));
  }
  if(['version.save','version.new','version.copy','version.reuse'].includes(kind)){
    const v=lookup(d.versions,id),reuse=kind==='version.reuse',p=lookup(d.products,reuse?extra:v?.productId||id);
    if(!d.stations.some(a=>a.active))throw Error('请先在车间中新增工位。');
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
  if(kind==='resource.save'){
    const r=lookup(d.resources,id);
    return fields(r?'编辑规格':'新增资源规格',kind,codeField(r?.code)+input('name','名称',r?.name)+
      select('type','资源类别',Object.entries(resourceTypes).filter(([k])=>!r||k===r.type))+
      input('unit','单位',r?.unit,'text','required maxlength="16"'+(r?' readonly':''))+
      input('specification','规格说明',r?.specification,'text','maxlength="240"',true)+boolSelect(r?.active)+
      (!r?choices('刀具管理',check('consumable','刀片等耗材按数量扣减，未勾选时逐件追溯','yes')):hint(bulk(r)?'按数量管理':'逐件追溯')),
      id,'保存规格',form=>({...enabled(form),consumable:r?r.consumable:new FormData(form).has('consumable')}));
  }
  if(kind==='asset.save'||kind==='asset.new'){
    const r=lookup(d.resources,extra||id),a=lookup(r.assets,id);
    return fields(a?'编辑实物':'登记实物或批次','asset.save',
      (a?.stationId&&r.type==='machine'?hint('换绑或停用会立即撤销采集密钥和未完成的程序交接。'):'')+codeField(a?.code,!!a)+input('source','来源',a?.source)+input('location','存放位置',a?.location)+
      (isPlant(d)?select('areaId','存放范围',[['','全厂共享'],...items(activeAreas(d))],a?.areaId||'',false,false):'')+
      select('stationId','绑定工位',[['','不绑定'],...items(d.stations.filter(s=>s.active||s.id===a?.stationId),st=>stationLabel(d,st))],a?.stationId,false,false)+
      (!a&&bulk(r)?count('quantity','入库数量 · '+r.unit):'')+boolSelect(a?.active),a?.id,'保存',form=>({...enabled(form),resourceId:r.id,areaId:lookup(d.stations,data(form).stationId)?.areaId||data(form).areaId||d.factory.areaId||null,stationId:data(form).stationId||null}));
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
    if(!models('machine').length||!models('material').length||!parts.length)throw Error('需先绑定机床实物、上传机床与毛坯工程模型，并在工艺中关联零件模型。');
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
