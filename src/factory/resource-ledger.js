import {pageOf,quickFilters,viewSwitcher} from './list-pages.js';
import {card} from '../detail-cards.js';
import {bar,btn,esc,find,group,hint,icon,items,link,listOptions,lookup,match,primary,resourceTypes,row,section,table,tag,text,tools,when} from './ui.js';
import {activeAreas,canEditAsset,canInArea,placeLabel} from './areas.js';
import {equipmentPosition,installationStatus,installedAt,placement} from './installation.js';
import {placementAreas} from './layout-resources.js';
import {captureSetting} from './device-actions.js';
import {catalog,catalogFilter,modelName} from './model-catalog.js';
import {modelEntry,modelLibrary,modelSelection,modelStatuses} from './model-library.js';
import {bulk} from './preparation.js';
import {resourceHeader} from './resource-header.js';
import {appearanceCatalog} from './appearance-catalog.js';
import {machineName,machineType,machineKey,profileList} from './type-data.js';
import {modelOf} from './floor-plan.js';
import {appearanceSource,appliedModel,assignmentLabel,canConfigure,canSync,displayName,footprint,installations,intendedModel,modelLabel,recommendation,thumbnail} from './appearance-data.js';

const assetState={available:'可用',inUse:'领用中',disabled:'停用或已耗尽',unconfirmed:'待校准'};
const tone={available:'ok',inUse:'info',disabled:'neutral',unconfirmed:'warn'};
const engineering=r=>r.models.filter(m=>m.purpose!=='display');
const valid=r=>engineering(r).filter(m=>m.validation!=='revoked');
const sourceTag=m=>tag(appearanceSource(m),m?m.builtin?'info':'owned':'warn');
const latest=r=>valid(r).sort((a,b)=>Number(b.preferred)-Number(a.preferred)||b.registered.localeCompare(a.registered))[0];
const displayFiles=r=>r.models.filter(m=>m.purpose==='display');

function versionList(ctx,r,models){
  return models.map(m=>group(m.fileName||modelName(m),modelName(m),
    tag(m.validation==='revoked'?'已停用':m.preferred?'推荐':m.purpose==='display'?'展示':'已归档',m.preferred?'ok':'neutral'),
    bar(m.purpose!=='display'&&link('model-card','版本详情',m.id),
      r.active&&m.validation!=='revoked'&&ctx.can('documents.download')&&m.fileId&&link('download','下载',m.fileId,m.fileName),
      m.validation!=='revoked'&&m.fileId&&ctx.can('resources.edit')&&link('model.revoke','停用',m.id)))).join('');
}

function revisions(ctx,r,owner){
  const logs=owner.appearanceHistory||[];
  if(!logs.length)return '';
  return `<details class="rs-log"><summary>外观记录 · ${logs.length} 条</summary>${logs.map((v,index)=>{
    const m=modelOf(ctx.d,v.modelId),asset=r.id===owner.id?'':owner.id;
    const restore=index>0&&v.modelId!==owner.appearanceId&&m?.active&&canConfigure(ctx)&&r.active&&owner.active&&
      (!asset||canEditAsset(ctx,owner)&&(!owner.stationId||canSync(ctx)));
    return group(m?modelLabel(m):asset?'沿用规格':'待选择',v.actor+' · '+when(v.at),
      restore?link('appearance-edit','恢复此版',r.id,asset+'|'+m.id):tag(index?'历史':'当前'),'');
  }).join('')}</details>`;
}

function ownedAppearances(ctx,r){
  const {d}=ctx;
  const versions=(d.sceneModels||[]).filter(m=>m.resourceId===r.id&&!m.builtin);
  if(!versions.length)return '';
  const uses=installations(d,r);
  const manage=canConfigure(ctx)&&!d.factory.areaId;
  return `<details class="rs-log"><summary>本规格外观 · ${versions.length} 款</summary>`+versions.map(m=>{
    const assigned=r.assets.filter(a=>a.active&&a.appearanceId===m.id).length;
    const applied=uses.filter(i=>i.model?.id===m.id).length;
    const usage=[r.appearanceId===m.id&&'规格默认',assigned&&assigned+' 台单机指定',applied&&applied+' 台已应用'].filter(Boolean);
    return group(modelLabel(m),m.code+' · '+footprint(m),tag(m.active?'可用':'已停用',m.active?'ok':'neutral'),
      (usage.length?hint(usage.join(' · ')):'')+
      bar(canConfigure(ctx)&&r.active&&m.active&&r.appearanceId!==m.id&&link('appearance-edit','设为规格默认',r.id,'|'+m.id),
        manage&&(!m.active||!usage.length)&&link('scene.status',m.active?'停用外观':'启用外观',m.id)));
  }).join('')+'</details>';
}

function appearanceCard(ctx,r){
  const {d,can}=ctx;
  const active=intendedModel(d,r),model=active||recommendation(d,r);
  const refs=installations(d,r),kept=refs.filter(i=>!i.asset.appearanceId&&i.model?.id!==active?.id);
  const separate=r.assets.filter(a=>a.active&&a.appearanceId).length;
  const files=displayFiles(r);
  const canEdit=r.active&&canConfigure(ctx);
  const status=!model?'按机床实际结构选择外观。':refs.some(i=>i.model?.provisional)?
    '车间暂按规格名称示意，保留原占地。请在编辑规格中核实设备类型，并选择是否同步已安装设备。':!active?'可直接选用系统预置，也可上传自己的外观。':
    kept.length?kept.length+' 台仍用原外观，可在更换时勾选同步。':
    (model.detailed?'车间与全景使用同版的两个文件。':'车间与设备全景共用此外观。');
  const image=model?`<div class="rs-preview rs-mini" data-visual="${esc(model.id)}">${thumbnail(model,displayName(model))}<span>${icon('product')} 3D</span></div>`:'';
  return card('appearance','product','三维外观',sourceTag(active),
    image+`<div class="fx-pair rs-choice"><b>${model?esc((active?'':'推荐 · ')+modelLabel(model)):'待选择'}</b>
      ${canEdit?btn('appearance-edit',active?'更换外观':'选择外观',r.id,'','ui-link'):''}</div>`+
    (active?row('规格默认',model.code)+' '+row('参考占地',footprint(model)):'')+hint(status)+
    (canEdit&&active?bar(link('appearance-clear','取消默认外观',r.id)):'')+
    (separate?row('单机指定',separate+' 台 · 不随规格更新'):'')+
    (!canEdit&&can('resources.edit')&&r.active?hint('由全厂资源管理员配置外观。'):'')+
    ownedAppearances(ctx,r)+revisions(ctx,r,r)+(files.length?`<details class="rs-log"><summary>展示文件 · ${files.length} 份</summary>${versionList(ctx,r,files)}</details>`:''),
    true);
}

function assetCard(ctx,r,a){
  const {d,can}=ctx,station=lookup(d.stations,a.stationId);
  const machine=r.type==='machine',installed=machine&&installedAt(a,station);
  const intended=intendedModel(d,r,a),applied=installed&&appliedModel(d,station);
  const source=assignmentLabel(r,a,applied);
  const configure=machine&&r.active&&a.active&&canConfigure(ctx)&&canEditAsset(ctx,a)&&(!station||canSync(ctx));
  const areas=machine&&r.active?placementAreas(ctx,a):[];
  const placed=installed&&placement(d,station);
  const note=machine?a.source:[placeLabel(d,a),a.location,a.source].filter(Boolean).join(' · ');
  const assignment=machine?row('当前位置',equipmentPosition(d,a))+
    (a.active?installationStatus(d,station,a):''):station?row('工位',station.code):'';
  const registered=ctx.s.lastRegistration?.asset===a.id&&r.active&&a.active&&canEditAsset(ctx,a);
  const next=bulk(r)?'下一批':machine?'下一台':'下一件';
  const message=bulk(r)?'已入库':installed?'已安装到 '+station.code:machine?'已登记，未安装':a.state==='unconfirmed'?'已登记，待校准':'已登记';
  return group(a.code,note,tag(assetState[a.state],tone[a.state]),
    (registered?`<div class="ri-receipt" role="status"><span>${icon('check')}${esc(message)}</span>
      ${link('asset.again','继续登记'+next,r.id,a.id)}</div>`:'')+
    assignment+(bulk(r)?row('库存',a.balance+' '+r.unit):'')+
    (r.type==='gauge'?row('校准有效期',a.validUntil)+a.calibrations.map(c=>row(c.certificate,c.actor+' · '+c.validUntil)).join(''):'')+
    (machine&&a.active?(applied||intended?row(applied?'当前外观':'安装时使用',modelLabel(applied||intended)+' · '+source):row('三维外观',installed?'沿用工位外观':'未指定'))+
      revisions(ctx,r,a)+captureSetting(d,can,a,station):'')+
    (a.moves?.length?'<details class="fx-history"><summary>台账流水 · 最近 '+a.moves.length+' 条</summary>'+a.moves.map(m=>
      row(({register:'初始入库',move:'位置或状态变更',issue:'领用',return:'退回',count:'盘点'})[m.kind]||m.kind,
        (m.quantity>0?'+':'')+m.quantity+' · 结余 '+m.balance+' '+r.unit)+hint(m.actor+' · '+when(m.at)+' · '+m.note)).join('')+'</details>':'')+
    (areas.length>1?`<label class="fx-field rs-placement"><span>摆放车间</span>
      <select data-place-area="${esc(a.id)}">${listOptions(items(areas),ctx.sceneArea)}</select></label>`:'')+
    bar(areas.length&&link('asset-place','在车间摆放',a.id,areas.length===1?areas[0].id:''),
      r.active&&canEditAsset(ctx,a)&&link('asset.save',machine?'编辑实物与安装':'编辑与调拨',a.id,r.id),
      r.active&&a.active&&bulk(r)&&canEditAsset(ctx,a)&&link('stock.count','盘点调整',a.id,r.id),
      configure&&link('appearance-edit','单机外观',r.id,a.id),
      r.type==='gauge'&&(a.areaId?canInArea(ctx,a.areaId,'gauges.calibrate'):can('gauges.calibrate'))&&a.active&&link('gauge.calibrate','登记校准',a.id),
      station&&(!machine||placed)&&link('locate','车间定位',station.id),installed&&link('asset-monitor','设备全景',station.id)));
}

function detail(ctx,r){
  const {d,can,s}=ctx;
  const machine=r.type==='machine',models=engineering(r),display=displayFiles(r);
  const codes=new Set(r.assets.map(a=>a.code));
  const uses=d.tasks?.flatMap(t=>t.uses.filter(u=>u.resourceId===r.id&&(!s.areaFilter||codes.has(u.assetCode))).map(u=>group(u.assetCode,t.batchNo+' · '+t.name,
    link('open-task','查看任务',t.id),row(u.endedAt?'已结束':'使用中',u.quantity+' '+u.unit))))||[];
  return {title:'资源详情',symbol:'layers',ref:r.code,
    body:section('clipboard',r.name,resourceTypes[r.type],
      (machine?row('设备类型',machineName(d,r))+row('适用工位类型',profileList(d,r))+
        (!r.stationType?hint('暂存不受影响。请在编辑规格或首次安装时确认设备类型。'):
          r.legacyType&&r.stationType==='mill'?hint('历史规格沿用通用类型。请编辑规格确认卧式、立式或其他具体机型。'):''):'')+
      row('规格说明',r.specification||'—')+row('品牌',r.brand||'—')+row('计量单位',r.unit)+
      row('管理方式',bulk(r)?'按批次扣减':'逐件追溯')+row('状态',r.active?'启用':'停用'),true)+
      (machine&&can('models.read')?appearanceCard(ctx,r):'')+
      section('machine',bulk(r)?(r.type==='material'?'材料批次':'耗材批次'):machine?'实物与安装':'实物',r.assets.length+' '+(machine?'台':bulk(r)?'批':'项'),
        r.assets.map(a=>assetCard(ctx,r,a)).join('')||hint(bulk(r)?'尚未登记批次。':'尚未登记实物。'),!machine||s.reveal==='assets'||!can('models.read'))+
      (can('models.read')?section('layers','工程模型',models.length?models.length+' 份':'未上传',
        versionList(ctx,r,models)+(!models.length?hint('可单独归档工程原件。工程版本不影响三维外观。'):'')+
        bar(can('resources.edit')&&r.active&&btn('model.upload','上传工程模型',r.id,'plus')),s.reveal==='engineering'):'')+
      (!machine&&display.length?section('product','展示文件',display.length+' 份',versionList(ctx,r,display),false):'')+
      section('history','使用与引用',uses.length+' 条',uses.join('')||hint('暂无记录。'),false),
    actions:bar(can('resources.edit')&&btn('resource.save','编辑规格',r.id,'edit'),
      can('assets.edit')&&r.active&&primary('asset.new',bulk(r)?'登记批次':machine?'登记设备':'登记实物',r.id))};
}

function available(d,r,key){
  switch(key){
    case 'empty':return !r.assets.some(a=>a.available);
    case 'pending':return r.type==='machine'&&!intendedModel(d,r);
    case 'system':return intendedModel(d,r)?.builtin;
    case 'company':{const m=intendedModel(d,r);return m&&!m.builtin;}
    case 'engineering':return valid(r).length>0;
    case 'missing':return !valid(r).length;
    default:return r.assets.some(a=>a.state===key);
  }
}
function matches({d,s},r){
  const m=intendedModel(d,r);
  const category=r.type==='machine'?[machineName(d,r),profileList(d,r),machineType(d,machineKey(r))?.group]:[];
  return match(s.q,r.code,r.name,r.brand,r.specification,...category,m?.name,m?.code,
    ...r.models.flatMap(v=>[v.fileName,v.version,v.target,v.source]),
    ...r.assets.flatMap(a=>[a.code,a.source,a.location,placeLabel(d,a),lookup(d.stations,a.stationId)?.code,lookup(d.stations,a.stationId)?.name]));
}

function ledgerEntry(ctx,r){
  const {d,can}=ctx,available=r.assets.reduce((n,a)=>n+a.available,0);
  const check=r.assets.filter(a=>a.state==='unconfirmed').length;
  const machine=r.type==='machine',m=intendedModel(d,r),version=latest(r),more=valid(r).length-1;
  const image=machine&&can('models.read')?(m||recommendation(d,r)):null;
  const exceptions=machine?r.assets.filter(a=>a.active&&a.appearanceId).length:0;
  const names=r.assets.map(a=>{
    const station=lookup(d.stations,a.stationId);
    const location=machine?(installedAt(a,station)?'已安装 · '+station.code+' · '+station.name:
      a.active&&a.stationId?'安装待确认':[a.active?'暂存':'已停用',a.location].filter(Boolean).join(' · ')):
      station?.code||a.location;
    return [(d.factory.multi||!a.areaId)&&placeLabel(d,a),location].filter(Boolean).join(' · ');
  });
  const count=bulk(r)?available+' '+r.unit:r.assets.length+' '+(machine?'台':r.unit);
  const note=machine&&names.length>2?'已安装 '+r.assets.filter(a=>a.active&&a.stationId).length+' 台 · 未安装 '+
    r.assets.filter(a=>a.active&&!a.stationId).length+' 台':names.slice(0,2).join(' / ')+(names.length>2?' 等 '+names.length+' 处':'');
  const status=!r.active?tag('已停用'):check?tag(check+' 待校准','warn'):
    !bulk(r)&&available<r.assets.length?tag(available+' 可用','info'):'';
  const model=version?`<span class="rs-version">${icon('drawing')}${esc(version.version)}${more>0?' +'+more:''}</span>`:
    engineering(r).length?'已停用':'未上传';
  return {image,count,note:note||(machine?'未登记':'—'),status,model,version,m,exceptions,machine,available};
}

function ledgerRow(ctx,r){
  const {image,count,note,status,model,m,exceptions,machine}=ledgerEntry(ctx,r);
  const identity=`<div class="rs-identity"><span>${image?thumbnail(image):icon(machine?'machine':'layers')}</span><div>${text(r.name,r.code)}</div></div>`;
  return [r.id,identity,machine?text(resourceTypes[r.type],machineName(ctx.d,r)):esc(resourceTypes[r.type]),
    text(bulk(r)?count+'可用':count,note)+status,
    ...(ctx.can('models.read')?[model,machine?sourceTag(m)+(exceptions?`<small>${exceptions} 台单机指定</small>`:''):'不适用']:[])];
}

const familyIcons={machine:'machine',fixture:'layout',gauge:'locate',toolAssembly:'wrench',material:'product'};
function stockEntry(ctx,r){
  const {image,count,note,status,model,m,exceptions,machine,available}=ledgerEntry(ctx,r);
  const read=ctx.can('models.read');
  return {id:r.id,type:r.type,name:r.name,code:r.code,image,note,label:resourceTypes[r.type]+(machine?' · '+machineName(ctx.d,r):''),
    status:status||tag(available?'可用':r.assets.length?'无可用':'未登记',available?'ok':'neutral'),
    metric:bulk(r)?'可用量':'登记数量',value:count,action:'查看规格',
    visual:read&&machine?(exceptions?exceptions+' 台单机指定':appearanceSource(m)):r.brand||r.specification,
    engineering:read?`<span>工程模型 ${model}</span>`:''};
}
const previewAttr=image=>image?.custom&&image.active?` data-card-model="${esc(image.id)}"`:'';
function resourceCard(s,{id,type,name,code,image,label,status,metric,value,note,visual,engineering='',action}){
  return `<button type="button" class="rs-spec-card" data-list-row data-do="select" data-id="${esc(id)}"
      data-selected="${s.id===id}" aria-pressed="${s.id===id}" data-family="${esc(type)}">
    <span class="rs-card-head"><span>${esc(label)}</span>${status}</span>
    <span class="rs-card-main">
      <span class="rs-card-art"${previewAttr(image)}>${image?thumbnail(image):icon(familyIcons[type]||'layers')}</span>
      <span class="rs-card-name"><strong title="${esc(name)}">${esc(name)}</strong>
        <span title="${esc(code)}">${esc(code)}</span>
        <span class="rs-card-qty">${esc(metric)} <b>${esc(value)}</b></span></span>
    </span>
    <span class="rs-card-site" title="${esc(note)}">${icon('locate')}<span>${esc(note)}</span></span>
    <span class="rs-card-foot"><span>${visual?`<span title="${esc(visual)}">${esc(visual)}</span>`:''}
      ${engineering}</span><b>${esc(action)}${icon('arrow')}</b></span>
  </button>`;
}
function modelRow({id,name,code,image,label,value,note,status}){
  const identity=`<div class="rs-identity"><span${previewAttr(image)}>${thumbnail(image)}</span><div>${text(name,code)}</div></div>`;
  return [id,identity,esc(value),esc(label),esc(note),status];
}
const commonStatuses=[['inUse','领用中'],['unconfirmed','待校准'],['empty','无可用']];
function statusShortcuts(counts,active){
  return `<div class="rs-status" role="group" aria-label="常用状态">${counts.map(([key,label,count])=>
    `<button type="button" data-do="resource-status" data-id="${key}" aria-pressed="${key===active}">${label} <b>${count}</b></button>`
  ).join('')}</div>`;
}

// A location filter counts physical stock. Eligibility for a task also includes shared stock.
export function resourcesAt(d,area){
  if(!area)return d.resources;
  return d.resources.map(r=>({...r,assets:r.assets.filter(a=>(a.areaId||'shared')===area)}))
    .filter(r=>r.assets.length);
}
function locationFilter(d,s){
  const sites=activeAreas(d);
  if(!s.areaFilter&&sites.length<2&&!d.resources.some(r=>r.assets.some(a=>!a.areaId)))return '';
  const options=[['','全部位置'],['shared','全厂共享'],...items(sites,a=>a.name)];
  return `<select data-area-filter aria-label="存放位置">${listOptions(options,s.areaFilter)}</select>`;
}

// Resource specifications and layout models share controls and the results surface.
// Their filters, record IDs, totals and page positions stay independent.
export function resources(ctx){
  const {d,s,can}=ctx,read=can('models.read');
  if(s.resourceTab==='engineering'&&read)return catalog(ctx);
  if(s.resourceTab==='visuals'&&read)return appearanceCatalog(ctx);
  const models=s.resourceTab==='models'&&read;
  const stock=models?ctx.stockFilters||{}:s;
  const pool=resourcesAt(d,stock.areaFilter);
  const found=stock.q?.trim()?pool.filter(r=>matches({d,s:stock},r)):pool;
  const byStatus=stock.availability?found.filter(r=>available(d,r,stock.availability)):found;
  const counts=new Map([['',byStatus.length]]);
  for(const {type} of byStatus)counts.set(type,(counts.get(type)||0)+1);
  const categories=[['','全部规格'],...Object.entries(resourceTypes)];
  const shortcuts=categories.map(([key,label])=>[key,label,counts.get(key)||0]);
  const selection=read&&modelSelection(d,models?s:ctx.appearanceFilters);
  if(read){
    shortcuts.push(['facilities','辅助设施',selection.rows.length+' 款']);
  }
  const current=models?'facilities':s.filter||'';
  const cards=s.resourceCards!==false;
  const toolbar=`<div class="rs-results-tools">${quickFilters('按资源类别筛选',shortcuts,current)}${viewSwitcher('resource-style','资源显示方式',cards?'cards':'table')}</div>`;
  const view=models?modelView(ctx,selection):stockView(ctx,pool,found,byStatus);
  const {rows,stats,actions,filters,headers,entry,row,empty,drawer}=view;
  const page=pageOf(ctx,rows,r=>r.id,{name:models?'models':'resources',layout:cards?'cards':'table'});
  const body=page.wrap(resourceHeader(ctx,stats,actions)+toolbar+filters,
    cards&&page.items.length?`<div class="lp-items rs-spec-grid">${page.items.map(r=>resourceCard(s,entry(r))).join('')}</div>`:
    table(headers,page.items.map(row),s.id,...empty).replace('fx-records',models?'fx-records rs-ledger rs-models':'fx-records rs-ledger'));
  return {body,drawer};
}

function stockView(ctx,pool,found,byStatus){
  const {d,s,can}=ctx,read=can('models.read');
  const inCategory=rows=>s.filter?rows.filter(r=>r.type===s.filter):rows;
  const rows=inCategory(byStatus);
  const statusPool=s.availability?inCategory(found):rows;
  const counts=commonStatuses.map(([key,label])=>[key,label,statusPool.filter(r=>available(d,r,key)).length]);
  const statuses=[['','全部状态'],['available','有可用'],...commonStatuses];
  if(read)statuses.push(['pending','外观待选择'],['system','系统预置'],['company','企业外观'],['engineering','已有工程模型'],['missing','未上传工程模型']);
  const assets=rows.flatMap(r=>r.assets),r=lookup(pool,s.id);
  return {rows,stats:`${rows.length} 个规格 · ${assets.length} 项实物与批次 · ${assets.filter(a=>a.state==='inUse').length} 项领用中`,
    actions:[
      can('resources.edit')&&can('assets.edit')&&d.factory.factoryWide&&btn('directory.import','批量导入','resources','layers'),
      can('resources.edit')&&primary('resource.save','新增规格')].filter(Boolean).join(''),
    filters:tools(find(s.q,'搜索规格、实物编号、工位或文件'),locationFilter(d,s),
      catalogFilter('availability','可用情况',statuses,s.availability),statusShortcuts(counts,s.availability)),
    headers:['名称 / 编号','分类','实物 / 位置',...(read?['工程模型','三维外观']:[])],
    entry:r=>stockEntry(ctx,r),row:r=>ledgerRow(ctx,r),drawer:r?detail(ctx,r):null,
    empty:['暂无符合条件的资源',d.resources.length?'可更换搜索词或筛选条件。':'先建规格，再登记该规格下的实物或材料批次。']};
}

function modelView(ctx,selection){
  const {s}=ctx,entry=m=>modelEntry(m,selection);
  return {...modelLibrary(ctx,selection),rows:selection.rows,entry,row:m=>modelRow(entry(m)),
    filters:tools(find(s.q,'搜索设施名称或编号'),
      statusShortcuts([['','全部',selection.total],...selection.counts],s.availability||'')),
    headers:['名称 / 编号','占地宽 × 深','模型来源','布局引用','状态'],
    empty:['暂无符合条件的设施','可更换搜索词或清除状态筛选。']};
}
