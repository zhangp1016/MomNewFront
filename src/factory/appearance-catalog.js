import {bar,btn,emptyState,esc,fields,find,hint,icon,items,link,lookup,match,primary,row,section,select,table,tag,tools} from './ui.js';
import {pageOf,quickFilters,viewSwitcher} from './list-pages.js';
import {deviceKind} from './floor-plan.js';
import {resourceHeader} from './resource-header.js';
import {appearancePane,canConfigure,displayName,familyHint,footprint,installations,modelLabel,thumbnail} from './appearance-data.js';
import {allowsShape,machineKey} from './type-data.js';
import {layoutReferences,manage} from './model-library.js';
import {catalogFilter} from './model-catalog.js';

const owner=m=>m.builtin?'系统预置':'企业自有';
const use=m=>deviceKind(m.type)?'制造设备':'辅助设施';
const status=m=>!m.active?tag('已停用'):m.hidden?tag('已隐藏','warn'):tag(owner(m),m.builtin?'info':'ok');
const machines=d=>d.resources.filter(r=>r.type==='machine');

// A spec default, a single-machine override and the appearance actually saved in
// a layout can all differ. Never infer installed counts from spec quantities.
export function visualReferences(d){
  const refs=new Map();
  function get(id){
    if(!refs.has(id))refs.set(id,{specs:[],assets:[],stations:[],places:[]});
    return refs.get(id);
  }
  for(const r of machines(d)){
    if(r.appearanceId)get(r.appearanceId).specs.push(r);
    for(const a of r.assets)if(a.appearanceId)get(a.appearanceId).assets.push({spec:r,asset:a});
    for(const ref of installations(d,r))if(ref.model)get(ref.model.id).stations.push({...ref,spec:r});
  }
  for(const [id,places] of layoutReferences(d))get(id).places=places;
  return get;
}

function counts(m,refs){
  if(!deviceKind(m.type))return [[refs.places.reduce((n,p)=>n+p.items.length,0),'处布局引用']];
  const items=[[refs.specs.length,'个规格'],[refs.stations.length,'台已应用']];
  if(refs.assets.length)items.push([refs.assets.length,'台单机指定']);
  return items;
}
const usage=groups=>groups.map(([count,label])=>count+' '+label).join(' · ');

export function applicable(d,m){
  if(!m.active||m.hidden||!deviceKind(m.type))return [];
  return machines(d).filter(r=>{
    if(!r.active||m.custom&&m.resourceId!==r.id)return false;
    const hint=familyHint(d,r);
    return !hint.mixed&&(!hint.fixed||hint.type===m.type)&&allowsShape(machineKey(r),m);
  });
}

function referenceList(ctx,m,refs){
  const {d}=ctx;
  const specLink=(r,label)=>bar(link('open-resource',label+' · '+r.code+' · '+r.name,r.id));
  const ownerSpec=lookup(d.resources,m.resourceId);
  return [
    ownerSpec&&specLink(ownerSpec,'文件归属'),
    ...refs.specs.map(r=>specLink(r,'规格默认')),
    ...refs.assets.map(({spec,asset})=>specLink(spec,'单机 '+asset.code)),
    ...refs.stations.map(({station,asset,spec})=>specLink(spec,station.code+' · '+asset.code)),
    ...refs.places.map(({areaId,items})=>row(lookup(d.areas,areaId)?.name||'可见车间',items.length+' 处')),
  ].filter(Boolean).join('')||hint('当前可见范围内暂无引用。');
}

function detail(ctx,m,refs){
  const {d,can}=ctx,device=deviceKind(m.type),admin=manage(ctx);
  const template=lookup(d.sceneModels,m.templateId);
  const upload=canConfigure(ctx)&&can('documents.download');
  const canUse=device&&canConfigure(ctx)&&applicable(d,m).length;
  const source=m.builtin?'系统预置 · 只读':template?'企业副本 · '+displayName(template):m.custom?'企业自有 · GLB':'企业自有 · 自定义尺寸';
  const canChange=admin&&(!m.builtin||!m.active&&!device);
  const actions=bar(
    m.builtin&&m.active&&admin&&btn('scene.copy','创建企业副本',m.id,'plus'),
    m.builtin&&m.active&&admin&&btn('scene.visibility',m.hidden?'恢复选用':'从选用列表隐藏',m.id),
    canChange&&btn('scene.status',m.active?'停用外观':'启用外观',m.id),
    device&&upload&&m.resourceId&&lookup(d.resources,m.resourceId)?.active&&primary('appearance-edit','上传新版本',m.resourceId,'upload','|upload'));
  return {title:'外观详情',ref:m.code,symbol:'product',actions,body:
    section('product',modelLabel(m),!m.active?'已停用':m.hidden?'已隐藏':owner(m),
      appearancePane(m)+
      row('外观来源',source)+row('展示位置',device?'车间布局、设备全景':'车间布局')+row('参考占地',footprint(m))+
      (m.detailed?row('显示精度','车间轻量版 · 全景精细版'):'')+
      bar(canUse&&btn('visual-target','关联规格',m.id,'layers'),
        !device&&btn('facility-card','查看设施',m.id,'layers'),
        m.fileId&&can('documents.download')&&link('download','下载外观文件',m.fileId,m.code+'.glb'))+
      (m.builtin?hint('系统预置只读。隐藏仅影响新选择，已有类型映射和引用保持不变。'):
        hint('更改外观请先确认应用范围。工程模型和归档版本不受影响。')))+
    section('layers','引用范围',usage(counts(m,refs)),referenceList(ctx,m,refs))};
}

function visualEntry(m,refs){
  const image=`<span class="rs-visual-thumb"${m.custom&&m.active?' data-card-model="'+esc(m.id)+'"':''}>${thumbnail(m)}</span>`;
  const label=esc(modelLabel(m)),code=esc(m.code);
  const groups=counts(m,refs);
  const note=groups.some(([count])=>count)
    ?groups.map(([count,label])=>`<span><b>${count}</b> ${label}</span>`).join(' · '):'暂无引用';
  const summary=`<span class="rs-visual-usage" title="${usage(groups)}">${note}</span>`;
  return {m,image,label,code,summary};
}

function visualCard({m,image,label,code,summary},s){
  const selected=m.id===s.id;
  // A source filter already labels the result set. Exceptions must always remain visible.
  const badge=s.filter&&m.active&&!m.hidden?'':status(m);
  return `<button type="button" class="rs-visual-card" data-do="select" data-list-row data-id="${esc(m.id)}"
      data-selected="${selected}" aria-pressed="${selected}">
    ${image}${badge}${selected?`<span class="rs-visual-check">${icon('check')}</span>`:''}
    <span class="rs-visual-caption">
      <strong title="${label}">${label}</strong>
      <span><span title="${code}">${code}</span><span>${use(m)}</span></span>
    </span>
    <span class="rs-visual-foot">${icon(deviceKind(m.type)?'layers':'grid')}${summary}${icon('arrow')}</span>
  </button>`;
}

function visualRow({m,image,label,code,summary}){
  const identity=`<span class="rs-identity">${image}<b title="${label}">${label}</b></span>`;
  return [m.id,identity,code,use(m),summary,status(m)];
}

export function appearanceCatalog(ctx){
  const {s,d,can}=ctx;
  const get=visualReferences(d);
  const source=s.filter||'';
  const rows=(d.sceneModels||[]).filter(m=>{
    if(m.type==='manual'||s.visualUse&&s.visualUse!==use(m))return false;
    if(s.visualState&&s.visualState!==(!m.active?'disabled':m.hidden?'hidden':'active'))return false;
    const refs=get(m.id);
    return match(s.q,modelLabel(m),m.code,use(m),lookup(d.resources,m.resourceId)?.code,
      ...[...refs.specs,...refs.assets.map(i=>i.spec),...refs.stations.map(i=>i.spec)].flatMap(r=>[r.name,r.code]));
  });
  const visible=source?rows.filter(m=>m.builtin===(source==='system')):rows;
  const selected=lookup(visible,s.id);
  const cards=s.visualCards!==false,layout=cards?'cards':'table';
  const page=pageOf(ctx,visible,m=>m.id,{name:'visuals',layout});
  const header=resourceHeader(ctx,'用于车间布局与设备全景 · '+visible.length+' 款外观',
    canConfigure(ctx)&&can('documents.download')&&primary('visual-target','上传外观','','upload'));
  const sources=quickFilters('外观来源',[['','全部外观'],['system','系统预置'],['owned','企业自有']],source);
  const toolbar=`<div class="rs-results-tools rs-visual-options">${sources}${viewSwitcher('visual-style','外观显示方式',layout)}</div>`;
  const filters=tools(find(s.q,'搜索外观、编号或关联规格'),
    catalogFilter('visualUse','外观用途',[['','全部用途'],['制造设备','制造设备'],['辅助设施','辅助设施']],s.visualUse),
    catalogFilter('visualState','外观状态',[['','全部状态'],['active','可选用'],['hidden','已隐藏'],['disabled','已停用']],s.visualState));
  const entries=page.items.map(m=>visualEntry(m,get(m.id)));
  const list=!entries.length?emptyState('暂无符合条件的外观','请更换关键词或清除筛选。'):
    cards?`<div class="lp-items rs-visual-grid" data-complete-rows>${entries.map(entry=>visualCard(entry,s)).join('')}</div>`:
      table(['外观名称','外观编号','用途','引用情况','来源 / 状态'],entries.map(visualRow),s.id)
        .replace('fx-records','fx-records rs-ledger rs-visual-table');
  return {body:page.wrap(header+`<div class="rs-visual-bar">${toolbar}${filters}</div>`,list),
    drawer:selected?detail(ctx,selected,get(selected.id)):null};
}

export function visualTarget(ctx,id){
  const {d}=ctx;
  const model=lookup(d.sceneModels,id);
  const eligible=model?applicable(d,model):machines(d).filter(r=>r.active);
  const choices=items(eligible);
  if(!model&&manage(ctx))choices.push(['facility','辅助设施 · 新增独立设施']);
  return fields(model?'关联规格':'上传三维外观','visual-target',
    (model?hint('已选「'+displayName(model)+'」，仅列出结构匹配的设备规格。'):'')+
    select('target','归属规格'+(!model&&manage(ctx)?'或辅助设施':''),[['','请选择'],...choices],choices.length===1?choices[0][0]:'',true)+
    hint(!choices.length?'暂无可用的设备规格，请先在资源台账新增或启用规格。':
      '下一步预览外观并核对占地。已安装的设备需明确勾选才会同步，单机指定保留。'),id,'下一步');
}
