import {bar,btn,check,choices,confirm,count,data,esc,fields,fileInput,filesHtml,fileTypes,filter,find,group,hint,input,items,lines,link,lookup,match,note,primary,purposes,removeRow,resourceTypes,row,section,select,stateTag,table,tag,text,title,tools,when} from './ui.js';

const decisions={submit:'提交审核',approve:'审核通过',return:'退回修改',publish:'发布',archive:'停用',draft:'保存草稿'};
const modelName=m=>[m.version,m.target,purposes[m.purpose]].join(' · ');
function versionCard(ctx,v){
  const {d,can}=ctx;
  const actions=[];
  const decide=action=>actions.push(btn('version.decide',decisions[action],v.id,'',action==='return'||action==='archive'?'ui-secondary':'ui-primary',action));
  if(['draft','returned'].includes(v.state)&&can('products.edit')&&!v.restrictedFiles){
    actions.push(btn('version.save','编辑草稿',v.id,'edit'));
    decide('submit');
  }
  if(v.state==='submitted'&&can('versions.review')){decide('return');if(!v.restrictedFiles)decide('approve');}
  if(v.state==='approved'&&can('versions.publish')&&!v.restrictedFiles)decide('publish');
  if(v.state==='published'&&can('versions.publish'))decide('archive');
  if(can('products.edit')&&!v.restrictedFiles)actions.push(link('version.copy','复制为新版',v.id));
  const route=v.operations.map((step,index)=>{
    const station=lookup(d.stations,step.stationId);
    const setup=d.manifests?.filter(m=>m.operationId===step.id)??[];
    return group((index+1).toString().padStart(2,'0')+'　'+step.name,station?stationLabel(d,station):'—',
      can('products.edit')&&v.state==='published'?link('setup.archive','归档装夹输入',v.id,step.id):'',
      step.requirements.map(r=>row(r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||''))).join('')+
      setup.map(m=>hint(m.target+' · '+purposes[m.purpose]+' · 待核验 · '+m.digest.slice(0,12))).join(''));
  }).join('');
  return section('process','工艺 '+v.version,'图版 '+v.drawing,
    bar(stateTag(v.state),...actions)+(v.restrictedFiles?hint('部分随版资料未授权。请由有权查看完整资料的人员核对。'):'')+route+
    (v.files.length?filesHtml(ctx,v.files.map(f=>lookup(lookup(d.products,v.productId).files,f.id)).filter(Boolean)):'')+
    `<details class="fx-history"><summary>审核与发布 · ${v.decisions.length}</summary>${v.decisions.map(e=>row(decisions[e.action],[e.actor,when(e.at),e.note].filter(Boolean).join(' · '))).join('')}</details>`,v.state!=='archived');
}

export function products(ctx){
  const {d,s,can}=ctx;
  const versions=d.versions||[];
  const pending=versions.filter(v=>['submitted','approved'].includes(v.state));
  const filtered=d.products.filter(p=>match(s.q,p.code,p.name,p.material,p.category,p.customer,p.drawingNo)&&
    (!s.filter||s.filter==='active'&&p.active||s.filter==='pending'&&pending.some(v=>v.productId===p.id)||s.filter==='inactive'&&!p.active));
  const p=lookup(d.products,s.id);
  const actions=bar(can('products.edit')&&primary('product.save','新增产品'));
  const list=filtered.map(p=>[p.id,text(p.name,p.code),text(p.drawingNo,p.customer),text(p.category,p.material),p.versions.map(v=>tag(v.version+' · '+({draft:'草稿',approved:'待发布',submitted:'待审核',returned:'已退回',published:'已发布',archived:'已停用'})[v.state],v.state==='published'?'ok':'neutral')).join(' ')||'—',tag(p.active?'启用':'停用',p.active?'ok':'neutral')]);
  const body=title('product','产品与工艺',`${d.products.length} 个产品 · ${versions.length} 个工艺版本 · ${pending.length} 项待审或待发布`,actions)+
    tools(find(s.q,'搜索产品、图号、材料或客户'),filter('产品状态',[['','全部产品'],['pending','工艺审批'],['active','启用'],['inactive','停用']],s.filter))+
    table(['产品 / 编号','图号 / 客户','类别 / 材料','工艺版本','状态'],list,s.id,'暂无符合条件的产品','登记产品后可上传技术资料、编制工艺并提交审批。');
  if(!p)return {body};
  const routes=versions.filter(v=>v.productId===p.id).reverse();
  return {body,drawer:{title:'产品档案',symbol:'product',ref:p.code,
    body:section('product',p.name,p.category,row('客户',p.customer)+row('图号',p.drawingNo)+row('材料',p.material))+
      section('drawing','图纸与文件',p.files.length+' 份可见',filesHtml(ctx,p.files)+
        bar(p.active&&can('drawings.receive')&&btn('file.upload','上传文件',p.id,'plus')))+
      (routes.map(v=>versionCard(ctx,v)).join('')||section('process','工艺路线','',hint('暂无工艺版本。'))),
    actions:bar(can('products.edit')&&btn('product.save','编辑档案',p.id,'edit'),p.active&&can('products.edit')&&primary('version.new','编制工艺',p.id))}};
}

import {activeAreas,areaFilter,isPlant,placeLabel,stationLabel} from './areas.js';
import {modelLibrary,resourceTabs} from './model-library.js';

const assetState={available:'可用',inUse:'领用中',disabled:'停用或已耗尽',unconfirmed:'待校准'};
const tone={available:'ok',inUse:'info',disabled:'neutral',unconfirmed:'warn'};
function assetCard({d,can},r,a){
  const station=lookup(d.stations,a.stationId);
  return group(a.code,[placeLabel(d,a),a.location,a.source].join(' · '),tag(assetState[a.state],tone[a.state]),
    (station?row('工位',station.code):'')+(r.type==='material'?row('库存',a.balance+' '+r.unit):'')+
    (r.type==='gauge'?row('校准有效期',a.validUntil)+a.calibrations.map(c=>row(c.certificate,c.actor+' · '+c.validUntil)).join(''):'')+
    bar(can('assets.edit')&&(!d.factory.areaId||a.areaId===d.factory.areaId)&&link('asset.save','编辑实物',a.id,r.id),
      r.type==='gauge'&&can('gauges.calibrate')&&a.active&&link('gauge.calibrate','登记校准',a.id),station&&link('locate','车间定位',station.id)));
}

export function resources(ctx){
  const {d,s,can}=ctx;
  if(s.resourceTab==='models'&&can('models.read'))return modelLibrary(ctx);
  const pool=s.areaFilter?d.resources.map(r=>({...r,assets:r.assets.filter(a=>!a.areaId||a.areaId===s.areaFilter)})).filter(r=>r.assets.length):d.resources;
  const list=pool.filter(r=>(!s.filter||r.type===s.filter)&&match(s.q,r.code,r.name,r.specification,...r.assets.flatMap(a=>[a.code,a.source,a.location,placeLabel(d,a)])));
  const rows=list.map(r=>{
    const available=r.assets.reduce((n,a)=>n+a.available,0);
    const check=r.assets.filter(a=>a.state==='unconfirmed').length;
    return [r.id,text(r.name,r.code),esc(resourceTypes[r.type]),tag(!r.active?'已停用':available+' '+r.unit+'可用',available?'ok':'neutral')+(check?' '+tag(check+' 待校准','warn'):''),
      esc(r.assets.map(a=>[isPlant(d)&&placeLabel(d,a),lookup(d.stations,a.stationId)?.code||a.location].filter(Boolean).join(' · ')).slice(0,3).join(' / ')||'—'),r.models.length+' 份'];
  });
  const assets=d.resources.flatMap(r=>r.assets);
  const body=title('layers','制造资源库',`${d.resources.length} 个规格 · ${assets.length} 项实物与批次 · ${assets.filter(a=>a.state==='inUse').length} 项领用中`,
      bar(resourceTabs(ctx),can('resources.edit')&&primary('resource.save','新增规格')))+
    tools(find(s.q,'搜索规格、实物编号或批号'),areaFilter(d,s),filter('资源类别',[['','全部类别'],...Object.entries(resourceTypes)],s.filter))+
    table(['名称 / 编号','分类','可用情况','工位 / 位置','模型'],rows,s.id,'暂无符合条件的资源','先建规格，再登记该规格下的实物或材料批次。');
  const r=lookup(pool,s.id);
  if(!r)return {body};
  const uses=d.tasks?.flatMap(t=>t.uses.filter(u=>u.resourceId===r.id).map(u=>group(u.assetCode,t.batchNo+' · '+t.name,
    link('open-task','查看任务',t.id),row(u.endedAt?'已结束':'使用中',u.quantity+' '+u.unit))))||[];
  return {body,drawer:{title:'资源详情',symbol:'layers',ref:r.code,
    body:section('clipboard',r.name,resourceTypes[r.type],row('规格说明',r.specification||'—')+row('单位',r.unit)+row('状态',r.active?'启用':'停用'))+
      section('machine',r.type==='material'?'材料批次':'实物',r.assets.length+' 项',r.assets.map(a=>assetCard(ctx,r,a)).join('')||hint('尚未登记实物。'))+
      section('history','使用与引用',uses.length+' 条',uses.join('')||hint('暂无记录。'),false)+
      section('layers','模型与文件',r.models.length+' 份',r.models.map(m=>group(modelName(m),m.source+' · '+m.license,
        tag(m.validation==='revoked'?'已停用':'待核验',m.validation==='revoked'?'neutral':'warn'),
        row('单位',m.unit)+row('SHA-256',m.sha256)+bar(can('documents.download')&&m.fileId&&link('download','下载',m.fileId,r.code+'-'+m.version),
          m.validation!=='revoked'&&can('resources.edit')&&link('model.revoke','停用模型',m.id)))).join('')+
        bar(can('resources.edit')&&r.active&&btn('model.upload','上传模型',r.id,'plus')),false),
    actions:bar(can('resources.edit')&&btn('resource.save','编辑规格',r.id,'edit'),can('assets.edit')&&r.active&&primary('asset.new',r.type==='material'?'登记批次':'登记实物',r.id))}};
}

function requirement(d,r){
  const specs=(d.resources||[]).filter(a=>a.active);
  return `<div class="fx-line-edit" data-req>${select('spec','需求规格',items(specs),r?.resourceId)}${count('amount','数量',r?.quantity)}${removeRow()}</div>`;
}
export function operation(d,op){
  return `<div class="fx-operation" data-op><div class="fx-line-edit">${input('step','工序名称',op?.name)}${select('station','执行工位',items(d.stations.filter(a=>a.active),st=>stationLabel(d,st)),op?.stationId)}${removeRow()}</div>
    <div data-requirements>${op?.requirements.map(r=>requirement(d,r)).join('')||''}</div>${d.resources?.some(r=>r.active)?link('add-req','＋ 资源需求'):''}</div>`;
}
export function appendRequirement(d,node){
  node.closest('[data-op]').querySelector('[data-requirements]').insertAdjacentHTML('beforeend',requirement(d));
}
const boolSelect=active=>select('active','启用状态',[['true','启用'],['false','停用']],active??true);
const enabled=form=>({...data(form),active:data(form).active==='true'});
const codeField=(value,read=false)=>input('code','编号',value,'text','maxlength="40" required'+(read?' readonly':''));
const versionField=value=>input('version','版本',value,'text','maxlength="40" required placeholder="A.1"');
export function libraryForm({d,can},kind,id,extra){
  if(kind==='product.save'){
    const p=lookup(d.products,id);
    return fields(p?'编辑产品':'新增产品',kind,codeField(p?.code)+input('name','产品名称',p?.name)+
      input('category','类别',p?.category)+input('material','材料',p?.material)+input('customer','客户',p?.customer)+
      input('drawingNo','客户图号',p?.drawingNo)+boolSelect(p?.active),id,'保存产品',enabled);
  }
  if(kind==='file.upload'){
    return fields('上传技术资料',kind,select('type','资料类型',can('products.edit')?Object.entries(fileTypes):[['drawing','图纸']])+versionField('')+fileInput(),
      '','上传',form=>({...data(form),productId:id}));
  }
  if(['version.save','version.new','version.copy'].includes(kind)){
    const v=lookup(d.versions,id),p=lookup(d.products,v?.productId||id);
    if(!d.stations.some(a=>a.active))throw Error('请先在车间中新增工位。');
    const edit=kind==='version.save';
    return fields(edit?'编辑工艺草稿':'编制工艺','version.save',versionField(edit?v.version:'')+input('drawing','图纸版次',v?.drawing)+
      choices('随版资料 · 发布后按批次锁定',p.files.map(f=>check('files',f.name+' · '+f.version,f.id,v?.files.some(a=>a.id===f.id))).join('')||hint('暂无可关联文件。'))+
      lines('工序与资源需求','add-op',(v?.operations||[null]).map(op=>operation(d,op)).join('')),edit?id:'','保存草稿',form=>{
        const fd=new FormData(form);
        const operations=[...form.querySelectorAll('[data-op]')].map(el=>({stationId:el.querySelector('[name=station]').value,
          name:el.querySelector('[name=step]').value,requirements:[...el.querySelectorAll('[data-req]')].map(r=>({
            resourceId:r.querySelector('[name=spec]').value,quantity:Number(r.querySelector('[name=amount]').value)}))}));
        if(!operations.length)throw Error('至少保留一道工序。');
        return {productId:p.id,version:fd.get('version'),drawing:fd.get('drawing'),fileIds:fd.getAll('files'),operations};
      });
  }
  if(kind==='version.decide')return fields(decisions[extra]+' · '+lookup(d.versions,id).version,kind,
    note('处理意见',['archive','return'].includes(extra))+hint(extra==='archive'?'停用后不能用于新批次，已下达批次保留原版。':'提交后可通过工艺记录追溯本次操作。'),id,
    decisions[extra],form=>({...data(form),action:extra}));
  if(kind==='resource.save'){
    const r=lookup(d.resources,id);
    return fields(r?'编辑规格':'新增资源规格',kind,codeField(r?.code)+input('name','名称',r?.name)+
      select('type','资源类别',Object.entries(resourceTypes).filter(([k])=>!r||k===r.type))+
      input('unit','单位',r?.unit,'text','required maxlength="16"'+(r?' readonly':''))+
      input('specification','规格说明',r?.specification,'text','maxlength="240"',true)+boolSelect(r?.active),id,'保存规格',enabled);
  }
  if(kind==='asset.save'||kind==='asset.new'){
    const r=lookup(d.resources,extra||id),a=lookup(r.assets,id);
    return fields(a?'编辑实物':'登记实物或批次','asset.save',codeField(a?.code,!!a)+input('source','来源',a?.source)+input('location','存放位置',a?.location)+
      (isPlant(d)?select('areaId','存放范围',[['','全厂共享'],...items(activeAreas(d))],a?.areaId||'',false,false):'')+
      select('stationId','绑定工位',[['','不绑定'],...items(d.stations.filter(s=>s.active||s.id===a?.stationId),st=>stationLabel(d,st))],a?.stationId,false,false)+
      (!a&&r.type==='material'?count('quantity','入库数量 · '+r.unit):'')+boolSelect(a?.active),a?.id,'保存',form=>({...enabled(form),resourceId:r.id,areaId:lookup(d.stations,data(form).stationId)?.areaId||data(form).areaId||d.factory.areaId||null,stationId:data(form).stationId||null}));
  }
  if(kind==='gauge.calibrate')return fields('登记校准',kind,input('certificate','证书编号')+input('validUntil','有效期至','','date'),id,'登记校准');
  if(kind==='model.upload')return fields('上传模型',kind,versionField('')+select('purpose','用途',Object.entries(purposes))+
    input('target','目标软件')+select('unit','单位',[['mm','毫米'],['m','米']])+input('source','来源')+input('license','授权范围')+fileInput(),
    '','上传模型',form=>({...data(form),resourceId:id}));
  if(kind==='model.revoke')return confirm('停用模型',kind,id,'确认停用','保留历史引用，停止用于新的工程输入。');
  if(kind==='setup.archive'){
    const v=lookup(d.versions,id),p=lookup(d.products,v.productId);
    const stationId=lookup(v.operations,extra)?.stationId;
    const models=type=>d.resources.filter(r=>r.type===type&&r.active&&
      (type!=='machine'||r.assets.some(a=>a.active&&a.stationId===stationId))).flatMap(r=>r.models.filter(m=>m.purpose!=='display'&&m.validation!=='revoked').map(m=>[m.id,r.code+' · '+modelName(m)]));
    const parts=p.files.filter(f=>f.kind==='part'&&v.files.some(a=>a.id===f.id));
    if(!models('machine').length||!models('material').length||!parts.length)throw Error('需先绑定机床实物、上传机床与毛坯工程模型，并在工艺中关联零件模型。');
    return fields('归档装夹输入',kind,select('modelId','工位机床模型',models('machine'),'',true)+select('stockModelId','毛坯模型',models('material'),'',true)+
      select('partFileId','零件模型',items(parts,f=>f.name), '',true)+hint('仅记录输入版本与校验摘要，工程适用性待外部核验。'),'','归档输入',form=>({...data(form),versionId:id,operationId:extra}));
  }
}
