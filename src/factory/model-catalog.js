import {pageOf} from './list-pages.js';
import {bar,btn,check,choices,confirm,data,esc,fields,filter,find,formatSize,group,hint,input,items,link,lookup,match,primary,purposes,resourceTypes,row,section,select,table,tag,text,tools,when} from './ui.js';
import {resourceHeader} from './resource-header.js';
import {releaseState,sharingSection} from './model-sharing.js';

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
  return downloadable(ctx,m)?btn('model-select',picked?'已选择':'选择',m.id,picked?'check':'plus','ui-link rs-pick')
    .replace('data-do=',`aria-pressed="${!!picked}" data-do=`):'';
}
export function catalog(ctx){
  const {d,s,can}=ctx;
  const all=catalogRows(d);
  const selected=all.filter(m=>s.selection?.includes(m.id)&&downloadable(ctx,m));
  const size=selected.reduce((sum,m)=>sum+m.size,0);
  const visible=all.filter(m=>(!s.filter||m.r.type===s.filter)&&(!s.modelPurpose||m.purpose===s.modelPurpose)&&
    (!s.modelFormat||s.modelFormat===m.format)&&(!s.modelTarget||s.modelTarget===m.target)&&
    (!s.modelState?m.active:s.modelState==='all'||(s.modelState==='preferred'?m.active&&m.preferred:!m.active))&&
    (!d.modelSharing||!s.modelRelease||(s.modelRelease==='released')===!!d.modelSharing.grants[m.id]?.length)&&
    match(s.q,m.fileName,m.r.code,m.r.name,m.r.specification,m.version,m.target,m.notes,m.source,m.sha256,m.format,...m.r.assets.map(a=>a.code)));
  const hasClient=d.modelSharing?.clients.some(c=>c.active);
  const page=pageOf(ctx,visible,m=>m.id,{name:'engineering',
    extra:hasClient?btn('model-preview','软件取件预演','','shield','ui-link rs-rehearse'):''});
  const rows=page.items.map(m=>[m.id,toggle(ctx,m),text(m.r.name,m.r.code+' · '+resourceTypes[m.r.type]),
    text(m.version+' · '+m.format,(m.fileName||'原件未授权')+' · '+formatSize(m.size)+' · '+m.unit),
    text(purposes[m.purpose],m.target),label(m)+(d.modelSharing?`<small>${releaseState(d,m.id)}</small>`:'')]);
  const overview=resourceHeader(ctx,'按规格、用途和版本管理原件 · '+new Set(all.map(m=>m.r.id)).size+' 个规格 · '+all.length+' 份模型',
    can('resources.edit')&&primary('model.upload','上传工程模型','','upload'));
  const extra=[s.filter,s.modelFormat,s.modelTarget,s.modelRelease].filter(Boolean).length;
  const toolbar=tools(find(s.q,'搜索规格、实物编号、文件名或版本'),
    catalogFilter('modelPurpose','用途',[['','全部用途'],...Object.entries(purposes).filter(([k])=>k!=='display')],s.modelPurpose),
    catalogFilter('modelState','模型状态',[['','优先推荐'],['preferred','仅推荐版本'],['revoked','已停用'],['all','全部版本']],s.modelState),
    btn('model-more',(s.modelMore?'收起筛选':'更多筛选')+(extra?' · '+extra:''),'','sliders')
      .replace('data-do=',`aria-expanded="${!!s.modelMore}" data-do=`),
    s.modelMore?`<div class="fx-actions rs-advanced">
      ${filter('模型分类',[['','全部类别'],...Object.entries(resourceTypes)],s.filter)}
      ${catalogFilter('modelFormat','格式',[['','全部格式'],...list(all,'format')],s.modelFormat)}
      ${catalogFilter('modelTarget','适用环境',[['','全部适用环境'],...list(all,'target')],s.modelTarget)}
      ${d.modelSharing?catalogFilter('modelRelease','软件发布范围',[['','全部发布状态'],['released','已发布'],['private','未发布']],s.modelRelease):''}
      ${link('model-reset','清除筛选')}</div>`:'');
  const tray=selected.length?`<div class="fx-bundle rs-bundle"><div class="fx-pair"><b>已选 ${selected.length} 份 · ${formatSize(size)}</b>
    ${bar(link('model-clear','清空选择'),size<=134217728&&btn('model-bundle','打包下载','','download','ui-primary'))}</div>
    <details ${size>134217728?'open':''}><summary>核对已选版本</summary>
      ${bar(...selected.map(m=>btn('model-select',m.r.code+' · '+m.version+' · '+m.target,m.id,'close','ui-secondary')))}</details>
    ${size>134217728?hint('总大小超过 128 MB，请移除部分模型后分批下载。'):''}</div>`:'';
  const body=page.wrap(overview+toolbar+tray,table(['取件','归属规格','版次与格式','用途与环境',d.modelSharing?'内部 / 对外':'状态'],rows,s.id,
    all.length?'没有匹配的工程模型':'还没有工程模型',all.length?'可切换为全部版本，或清除筛选条件。':'先在资源台账建好规格，再上传机床、夹具、刀具、毛坯或量具的原件。')
    .replace('fx-records','fx-records rs-engineering'));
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
      sharingSection(d,m)+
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
export function catalogForm({d},kind,id,extra){
  if(kind==='model.prefer')return confirm('推荐版本',kind,id,extra==='off'?'取消推荐':'设为推荐',
    extra==='off'?'取消推荐后仍可按版次获取原件。':'同规格、同用途和适用环境只推荐一个版本。已有工艺引用保持不变。',{preferred:extra!=='off'});
  if(kind==='model.revoke')return confirm('停用模型',kind,id,'确认停用','保留历史引用和原件，停止下载、新增引用和软件发布。');
  if(kind!=='model.upload')return;
  const old=lookup(d.resources,id)?.models.find(m=>m.id===extra);
  const specs=d.resources.filter(r=>r.active&&(!id||id===r.id));
  if(!specs.length)throw Error('请先在资源台账新建或启用规格。');
  return fields(old?'上传新版本':'上传工程模型',kind,
    select('resourceId','归属规格 *',[...(!id?[['','请选择归属规格']]:[]),...items(specs,r=>r.code+' · '+r.name+' / '+resourceTypes[r.type])],id,true)+
    input('version','模型版本 *','','text','required maxlength="40" placeholder="如 V1.0"')+
    select('purpose','用途 *',Object.entries(purposes).filter(([k])=>k!=='display'&&(!old||k===old.purpose)),old?.purpose)+
    input('target','适用环境 / 版本 *',old?.target||'通用','text',old?'required readonly':'required maxlength="120"')+
    select('unit','模型单位 *',[['mm','毫米'],['m','米']],old?.unit)+input('source','文件来源 *',old?.source)+input('license','授权范围 *',old?.license)+
    input('notes','基准、装配关系或使用说明（选填）',old?.notes||'','text','maxlength="240"',true)+
    input('file','模型原件 * · 最大 64 MB','','file','required',true)+
    choices('内部推荐（选填）',check('preferred','推荐本版，替换同规格、用途和环境的旧推荐','yes'))+
    hint('* 为必填。支持 STEP、STL、原生工程文件和 ZIP 包。新版本默认不对外发布，车间外观与归档引用保持不变。'),
    '','保存模型',form=>({...data(form),preferred:new FormData(form).has('preferred')}));
}
