import {pageOf,quickFilters} from './list-pages.js';
import {card} from '../detail-cards.js';
import {bar,btn,esc,filter,find,group,hint,icon,items,link,listOptions,lookup,match,primary,resourceTypes,row,section,table,tag,text,title,tools,when} from './ui.js';
import {activeAreas,canEditAsset,canInArea,placeLabel} from './areas.js';
import {installationStatus,installedAt} from './installation.js';
import {captureSetting} from './device-actions.js';
import {catalog,catalogFilter,modelName} from './model-catalog.js';
import {modelLibrary} from './model-library.js';
import {bulk} from './preparation.js';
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

function appearanceCard(ctx,r){
  const {d,can}=ctx;
  const active=intendedModel(d,r),model=active||recommendation(d,r);
  const refs=installations(d,r),kept=refs.filter(i=>!i.asset.appearanceId&&i.model?.id!==active?.id);
  const separate=refs.filter(i=>i.asset.appearanceId).length;
  const files=displayFiles(r);
  const canEdit=r.active&&canConfigure(ctx);
  const status=!model?'按机床实际结构选择外观。':!active?'可直接选用系统预置，也可上传自己的外观。':
    kept.length?kept.length+' 台仍用原外观，可在更换时勾选同步。':
    (model.detailed?'车间与全景使用同版的两个文件。':'车间与设备全景共用此外观。');
  const image=model?`<div class="rs-preview rs-mini" data-visual="${esc(model.id)}">${thumbnail(model,displayName(model))}<span>${icon('product')} 3D</span></div>`:'';
  return card('appearance','product','三维外观',sourceTag(active),
    image+`<div class="fx-pair rs-choice"><b>${model?esc((active?'':'推荐 · ')+modelLabel(model)):'待选择'}</b>
      ${canEdit?btn('appearance-edit',active?'更换外观':'选择外观',r.id,'','ui-link'):''}</div>`+
    (active?row('参考占地',footprint(model)):'')+hint(status)+
    (separate?row('单机指定',separate+' 台 · 不随规格更新'):'')+
    (!canEdit&&can('resources.edit')&&r.active?hint('由全厂资源管理员配置外观。'):'')+
    revisions(ctx,r,r)+(files.length?`<details class="rs-log"><summary>展示文件 · ${files.length} 份</summary>${versionList(ctx,r,files)}</details>`:''),
    true);
}

function assetCard(ctx,r,a){
  const {d,can}=ctx,station=lookup(d.stations,a.stationId);
  const machine=r.type==='machine',installed=machine&&installedAt(a,station);
  const intended=intendedModel(d,r,a),applied=installed&&appliedModel(d,station);
  const source=assignmentLabel(r,a,applied);
  const configure=machine&&r.active&&a.active&&canConfigure(ctx)&&canEditAsset(ctx,a)&&(!station||canSync(ctx));
  const location=machine&&a.location?'存放位置 '+a.location:a.location;
  const note=[placeLabel(d,a),location,a.source].filter(Boolean).join(' · ');
  const assignment=machine?(a.active?installationStatus(d,station,a)+
    (installed?row('安装工位',station.code+' · '+station.name):''):''):station?row('工位',station.code):'';
  return group(a.code,note,tag(assetState[a.state],tone[a.state]),
    assignment+(bulk(r)?row('库存',a.balance+' '+r.unit):'')+
    (r.type==='gauge'?row('校准有效期',a.validUntil)+a.calibrations.map(c=>row(c.certificate,c.actor+' · '+c.validUntil)).join(''):'')+
    (machine&&a.active?(applied||intended?row(applied?'当前外观':'安装时使用',modelLabel(applied||intended)+' · '+source):row('三维外观',installed?'沿用工位外观':'未指定'))+
      revisions(ctx,r,a)+captureSetting(d,can,a,station):'')+
    (a.moves?.length?'<details class="fx-history"><summary>台账流水 · 最近 '+a.moves.length+' 条</summary>'+a.moves.map(m=>
      row(({register:'初始入库',move:'位置或状态变更',issue:'领用',return:'退回',count:'盘点'})[m.kind]||m.kind,
        (m.quantity>0?'+':'')+m.quantity+' · 结余 '+m.balance+' '+r.unit)+hint(m.actor+' · '+when(m.at)+' · '+m.note)).join('')+'</details>':'')+
    bar(r.active&&canEditAsset(ctx,a)&&link('asset.save',machine?'编辑实物与安装':'编辑与调拨',a.id,r.id),
      r.active&&a.active&&bulk(r)&&canEditAsset(ctx,a)&&link('stock.count','盘点调整',a.id,r.id),
      configure&&link('appearance-edit','单机外观',r.id,a.id),
      r.type==='gauge'&&(a.areaId?canInArea(ctx,a.areaId,'gauges.calibrate'):can('gauges.calibrate'))&&a.active&&link('gauge.calibrate','登记校准',a.id),
      station&&(!machine||installed)&&link('locate','车间定位',station.id),installed&&link('asset-monitor','设备全景',station.id)));
}

function detail(ctx,r){
  const {d,can,s}=ctx;
  const machine=r.type==='machine',models=engineering(r),display=displayFiles(r);
  const codes=new Set(r.assets.map(a=>a.code));
  const uses=d.tasks?.flatMap(t=>t.uses.filter(u=>u.resourceId===r.id&&(!s.areaFilter||codes.has(u.assetCode))).map(u=>group(u.assetCode,t.batchNo+' · '+t.name,
    link('open-task','查看任务',t.id),row(u.endedAt?'已结束':'使用中',u.quantity+' '+u.unit))))||[];
  return {title:'资源详情',symbol:'layers',ref:r.code,
    body:section('clipboard',r.name,resourceTypes[r.type],row('规格说明',r.specification||'—')+
      row('品牌',r.brand||'—')+row('计量单位',r.unit)+row('状态',r.active?'启用':'停用'),!machine||!can('models.read'))+
      (machine&&can('models.read')?appearanceCard(ctx,r):'')+
      section('machine',bulk(r)?'材料批次':machine?'实物与安装':'实物',r.assets.length+' '+(machine?'台':'项'),
        r.assets.map(a=>assetCard(ctx,r,a)).join('')||hint('尚未登记实物。'),!machine||s.reveal==='assets'||!can('models.read'))+
      (can('models.read')?section('layers','工程模型',models.length?models.length+' 份':'未上传',
        versionList(ctx,r,models)+(!models.length?hint('可单独归档工程原件。工程版本不影响三维外观。'):'')+
        bar(can('resources.edit')&&r.active&&btn('model.upload','上传工程模型',r.id,'plus')),s.reveal==='engineering'):'')+
      (!machine&&display.length?section('product','展示文件',display.length+' 份',versionList(ctx,r,display),false):'')+
      section('history','使用与引用',uses.length+' 条',uses.join('')||hint('暂无记录。'),false),
    actions:bar(can('resources.edit')&&btn('resource.save','编辑规格',r.id,'edit'),
      can('assets.edit')&&r.active&&primary('asset.new',bulk(r)?'登记批次':'登记实物',r.id))};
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
  return match(s.q,r.code,r.name,r.brand,r.specification,m?.name,m?.code,
    ...r.models.flatMap(v=>[v.fileName,v.version,v.target,v.source]),
    ...r.assets.flatMap(a=>[a.code,a.source,a.location,placeLabel(d,a),lookup(d.stations,a.stationId)?.code]));
}

function ledgerRow(ctx,r){
  const {d,can}=ctx,available=r.assets.reduce((n,a)=>n+a.available,0);
  const check=r.assets.filter(a=>a.state==='unconfirmed').length;
  const machine=r.type==='machine',m=intendedModel(d,r),version=latest(r),more=valid(r).length-1;
  const image=machine&&can('models.read')?(m||recommendation(d,r)):null;
  const exceptions=machine?r.assets.filter(a=>a.active&&a.appearanceId).length:0;
  const names=r.assets.map(a=>{
    const station=lookup(d.stations,a.stationId);
    const location=machine?(!a.active?'已停用':installedAt(a,station)?'已安装 · '+station.code:a.stationId?'安装待确认':'未安装'):
      station?.code||a.location;
    return [(d.factory.multi||!a.areaId)&&placeLabel(d,a),location].filter(Boolean).join(' · ');
  });
  const count=bulk(r)?available+' '+r.unit+'可用':r.assets.length+' '+(machine?'台':r.unit);
  const note=machine&&names.length>2?'已安装 '+r.assets.filter(a=>a.active&&a.stationId).length+' 台 · 未安装 '+
    r.assets.filter(a=>a.active&&!a.stationId).length+' 台':names.slice(0,2).join(' / ')+(names.length>2?' 等 '+names.length+' 处':'');
  const identity=`<div class="rs-identity"><span>${image?thumbnail(image):icon(machine?'machine':'layers')}</span><div>${text(r.name,r.code)}</div></div>`;
  return [r.id,identity,esc(resourceTypes[r.type]),
    text(count,note||(machine?'未登记':'—'))+(!r.active?tag('已停用'):check?tag(check+' 待校准','warn'):
      !bulk(r)&&available<r.assets.length?tag(available+' 可用','info'):''),
    ...(can('models.read')?[version?`<span class="rs-version">${icon('drawing')}${esc(version.version)}${more>0?' +'+more:''}</span>`:
      engineering(r).length?'已停用':'未上传',machine?sourceTag(m)+(exceptions?`<small>${exceptions} 台单机指定</small>`:''):'不适用']:[])];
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

export function resources(ctx){
  const {d,s,can}=ctx;
  if(s.resourceTab==='engineering'&&can('models.read'))return catalog(ctx);
  if(s.resourceTab==='models'&&can('models.read'))return modelLibrary(ctx);
  const pool=resourcesAt(d,s.areaFilter);
  const found=s.q.trim()?pool.filter(r=>matches(ctx,r)):pool;
  const results=found.filter(r=>(!s.filter||r.type===s.filter)&&(!s.availability||available(d,r,s.availability)));
  const shortcuts=[['','全部',found.length],['machine','制造设备',found.filter(r=>r.type==='machine').length],
    ['inUse','领用中',found.filter(r=>r.assets.some(a=>a.state==='inUse')).length],
    ['unconfirmed','待校准',found.filter(r=>r.assets.some(a=>a.state==='unconfirmed')).length],
    ['empty','无可用',found.filter(r=>!r.assets.some(a=>a.available)).length]];
  const active=s.filter&&s.availability?null:s.filter||s.availability||'';
  const page=pageOf(ctx,results,r=>r.id,{name:'resources'});
  const rows=page.items.map(r=>ledgerRow(ctx,r));
  const assets=results.flatMap(r=>r.assets),read=can('models.read');
  const stats=`${results.length} 个规格 · ${assets.length} 项实物与批次 · ${assets.filter(a=>a.state==='inUse').length} 项领用中`;
  const categories=[['','全部类别'],...Object.entries(resourceTypes)];
  if(read)categories.push(['facilities','辅助设施与外观']);
  const statuses=[['','全部状态'],['available','有可用'],['inUse','领用中'],['unconfirmed','待校准'],['empty','无可用']];
  if(read)statuses.push(['pending','外观待选择'],['system','系统预置'],['company','企业外观'],['engineering','已有工程模型'],['missing','未上传工程模型']);
  const body=page.wrap(title('layers','制造资源库',stats,bar(read&&btn('resource-tab','工程文件检索与取件','engineering','download','ui-link'),can('resources.edit')&&can('assets.edit')&&d.factory.factoryWide&&btn('directory.import','批量登记','resources','layers'),can('resources.edit')&&primary('resource.save','新增规格')))+
    tools(find(s.q,'搜索规格、实物编号、工位或文件'),locationFilter(d,s),filter('资源类别',categories,s.filter),
      catalogFilter('availability','可用情况',statuses,s.availability))+
    quickFilters('按规格筛选',shortcuts,active),
    table(['名称 / 编号','分类','实物 / 位置',...(read?['工程模型','三维外观']:[])],rows,s.id,'暂无符合条件的资源',
      d.resources.length?'可更换搜索词或筛选条件。':'先建规格，再登记该规格下的实物或材料批次。').replace('fx-records','fx-records rs-ledger'));
  const r=lookup(pool,s.id);
  return {body,drawer:r?detail(ctx,r):null};
}
