import {resourceTabs} from './model-library.js';
import {bar,btn,check,choices,confirm,data,esc,fields,filter,find,formatSize,group,hint,input,items,link,lookup,match,primary,purposes,resourceTypes,row,section,select,table,tag,text,title,tools,when} from './ui.js';

export const modelName=m=>[m.version,m.target,purposes[m.purpose]].join(' · ');
export const manifestModels=m=>[m.machine.modelVersionId,m.stockVersionId,...m.tools.map(t=>t.assemblyVersionId),...m.fixtures.map(f=>f.modelVersionId)];
const format=name=>name?.includes('.')?name.split('.').at(-1).toUpperCase():'其他';
const list=(all,key)=>[...new Set(all.map(item=>item[key]))].sort().map(value=>[value,value]);
export const catalogFilter=(name,label,values,selected)=>filter(label,values,selected||'').replace('data-filter','data-catalog="'+name+'"');
export function catalogRows(d){
  return d.resources.flatMap(r=>r.models.filter(m=>m.purpose!=='display').map(m=>({...m,r,
    format:format(m.fileName),active:r.active&&m.validation!=='revoked'})))
    .sort((a,b)=>Number(b.active)-Number(a.active)||Number(!!b.preferred)-Number(!!a.preferred)||b.registered.localeCompare(a.registered)||a.r.code.localeCompare(b.r.code));
}
export function activeSelection(ctx){
  return catalogRows(ctx.d).filter(m=>ctx.s.selection?.includes(m.id)&&downloadable(ctx,m)).map(m=>m.id);
}
const downloadable=(ctx,m)=>m.active&&m.fileId&&ctx.can('documents.download');
const label=m=>!m.active?tag('已停用'):m.preferred?tag('推荐','ok'):tag('可选','info');
function toggle(ctx,m){
  const picked=ctx.s.selection?.includes(m.id);
  return downloadable(ctx,m)?btn('model-select',picked?'已选择':'选择',m.id,picked?'check':'plus','ui-link'):'';
}
export function catalog(ctx){
  const {d,s,can}=ctx;
  const all=catalogRows(d);
  const selected=all.filter(m=>s.selection?.includes(m.id)&&downloadable(ctx,m));
  const size=selected.reduce((sum,m)=>sum+m.size,0);
  const visible=all.filter(m=>(!s.filter||m.r.type===s.filter)&&(!s.modelPurpose||m.purpose===s.modelPurpose)&&
    (!s.modelFormat||s.modelFormat===m.format)&&(!s.modelTarget||s.modelTarget===m.target)&&
    (!s.modelState?m.active:s.modelState==='all'||(s.modelState==='preferred'?m.active&&m.preferred:!m.active))&&
    match(s.q,m.fileName,m.r.code,m.r.name,m.r.specification,m.version,m.target,m.notes,m.source,m.sha256,m.format,...m.r.assets.map(a=>a.code)));
  const rows=visible.map(m=>[m.id,text(m.r.name,m.r.code+' · '+resourceTypes[m.r.type]),text(m.fileName||'原件未授权',m.format+' · '+m.unit+' · '+formatSize(m.size)),
    text(m.version,purposes[m.purpose]),esc(m.target),label(m),toggle(ctx,m)]);
  const actions=bar(resourceTabs(ctx),can('resources.edit')&&primary('model.upload','上传模型'));
  const overview=title('layers','制造资源库','工程模型 · '+new Set(all.map(m=>m.r.id)).size+' 个规格 · '+all.length+' 份版本',actions);
  const toolbar=tools(find(s.q,'规格、文件、版本、实物编号或校验值'),
    filter('模型分类',[['','全部类别'],...Object.entries(resourceTypes)],s.filter),
    catalogFilter('modelPurpose','用途',[['','全部用途'],...Object.entries(purposes).filter(([k])=>k!=='display')],s.modelPurpose),
    catalogFilter('modelFormat','格式',[['','全部格式'],...list(all,'format')],s.modelFormat),
    catalogFilter('modelTarget','适用环境',[['','全部适用环境'],...list(all,'target')],s.modelTarget),
    catalogFilter('modelState','模型状态',[['','可用版本'],['preferred','推荐版本'],['revoked','已停用'],['all','全部版本']],s.modelState));
  const tray=selected.length?`<div class="fx-bundle"><div class="fx-pair"><b>已选 ${selected.length} 份 · ${formatSize(size)}</b>
    ${bar(link('model-clear','清空选择'),size<=134217728&&btn('model-bundle','打包下载','','download','ui-primary'))}</div>
    ${bar(...selected.map(m=>btn('model-select',m.r.code+' · '+m.version,m.id,'close','ui-secondary')))}
    ${size>134217728?hint('总大小超过 128 MB，请移除部分模型后分批下载。'):''}</div>`:'';
  const body=overview+tray+toolbar+table(['规格 / 分类','模型原件','版本 / 用途','适用环境','状态','取件'],rows,s.id,
    all.length?'没有匹配的工程模型':'还没有工程模型',all.length?'可切换为全部版本，或清除筛选条件。':'先在资源台账建好规格，再上传机床、夹具、刀具、毛坯或量具的原件。');
  const m=lookup(all,s.id);
  if(!m)return {body};
  const r=m.r;
  const related=all.filter(other=>other.r===r&&other.purpose===m.purpose&&other.target===m.target);
  const refs=(d.manifests||[]).filter(entry=>manifestModels(entry).includes(m.id));
  const duplicate=all.filter(item=>item.sha256===m.sha256&&item.id!==m.id&&item.fileId);
  return {body,drawer:{title:'工程模型',ref:r.code+' · '+m.version,symbol:'layers',
    body:section('product',r.name,resourceTypes[r.type],
      bar(label(m),tag(m.format),tag(purposes[m.purpose]))+(!m.fileId&&m.active?hint('当前范围未授权此模型原件。'):m.active&&!can('documents.download')?hint('当前岗位可以查阅版本，下载原件需另行授权。'):'')+row('原始文件',m.fileName||'未授权')+row('适用环境',m.target)+
      row('文件大小 / 单位',formatSize(m.size)+' / '+m.unit)+row('来源',m.source)+row('授权范围',m.license)+
      (m.notes?hint(m.notes):'')+row('登记',m.author+' · '+when(m.registered))+
      `<details class="fx-history"><summary>SHA-256 · ${esc(m.sha256.slice(0,12))}…</summary>${hint(m.sha256)}</details>`+
      (duplicate.length?hint('相同内容也登记于 '+duplicate.map(o=>o.r.code+' · '+o.version).join('、')):'')+
      bar(link('open-resource','资源台账',r.id),can('resources.edit')&&m.fileId&&m.active&&link('model.prefer',m.preferred?'取消推荐':'设为推荐',m.id,m.preferred?'off':'on'),
        can('resources.edit')&&m.fileId&&m.active&&link('model.revoke','停用本版',m.id)))+
      section('history','同用途版本',related.length+' 份',related.map(v=>group(v.version,v.fileName||'原件未授权',label(v),
        bar(v!==m&&link('select','查看此版',v.id),toggle(ctx,v)))).join(''))+
      section('process','装夹引用',refs.length+' 条',refs.map(entry=>{
        const v=lookup(d.versions,entry.processVersionId);
        return group(v?.productName||'关联版本',v?.version||'—',tag(lookup(v?.operations,entry.operationId)?.name||'工序'),
          bar(v&&link('open-product','查看产品',v.productId))+(entry.datum?hint(entry.datum):''));
      }).join('')||hint('暂无可见的装夹引用。'),false),
    actions:bar(r.active&&can('resources.edit')&&btn('model.upload','上传新版',r.id,'plus','ui-secondary',m.id),
      downloadable(ctx,m)&&primary('download','下载原件',m.fileId,'download',m.fileName))}};
}
export function catalogForm({d,s},kind,id,extra){
  if(kind==='model.prefer')return confirm('推荐版本',kind,id,extra==='off'?'取消推荐':'设为推荐',
    extra==='off'?'取消推荐后仍可按版次获取原件。':'同规格、同用途和适用环境只推荐一个版本。已有工艺引用保持不变。',{preferred:extra!=='off'});
  if(kind==='model.revoke')return confirm('停用模型',kind,id,'确认停用','保留历史引用和原件，停止下载与新增引用。');
  if(kind!=='model.upload')return;
  const old=lookup(d.resources,id)?.models.find(m=>m.id===extra);
  const specs=d.resources.filter(r=>r.active&&(!id||id===r.id));
  if(!specs.length)throw Error('请先在资源台账新建或启用规格。');
  return fields(old?'上传新版本':'上传模型',kind,
    select('resourceId','归属规格',items(specs,r=>r.code+' · '+r.name+' / '+resourceTypes[r.type]),id,true)+
    input('version','模型版本','','text','required maxlength="40" placeholder="如 V1.0"')+
    select('purpose','用途',Object.entries(purposes).filter(([k])=>(s?.resourceTab!=='engineering'||k!=='display')&&(!old||k===old.purpose)),old?.purpose)+
    input('target','适用环境 / 版本',old?.target||'通用','text',old?'required readonly':'required maxlength="120"')+
    select('unit','模型单位',[['mm','毫米'],['m','米']],old?.unit)+input('source','文件来源',old?.source)+input('license','授权范围',old?.license)+
    input('notes','基准、装配关系或使用说明（选填）',old?.notes||'','text','maxlength="240"',true)+
    input('file',s?.resourceTab==='engineering'?'模型原件 · 最大 64 MB':'原件 · 工程模型最大 64 MB，车间展示最大 10 MB','','file','required',true)+
    choices('版本推荐',check('preferred','推荐本版，替换同规格、用途和环境的旧推荐','yes'))+
    hint('支持 STEP、STL、原生工程文件或装配压缩包等。用途仅作分类。'+(s?.resourceTab==='engineering'?'同一版的多个关联文件可打包为 ZIP 上传。':'用于车间展示时请选择 GLB。')),
    '','保存模型',form=>({...data(form),preferred:new FormData(form).has('preferred')}));
}
