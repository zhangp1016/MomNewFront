import {fullArea} from './areas.js';
import {esc,icon,hint,tag,listOptions,lookup,row,when} from './ui.js';
import {deviceKind,displayModel,modelOf,roomPlan} from './floor-plan.js';
import {modelLabel,thumbnail} from './appearance-data.js';
import {equipmentPosition,installationStatus} from './installation.js';
import {binding,machines} from './station-data.js';
import {equipmentRows,stationTemplates,targetKey,vacantStations} from './layout-resources.js';
import {machineName,machineType,matchingProfiles,originName,profile,profileKey,profileName} from './type-data.js';

export const tool=(key,name,symbol='',options='')=>
  `<button type="button" data-tool="${key}" title="${esc(name)}" aria-label="${esc(name)}" ${options}>${symbol?icon(symbol):''}<span>${esc(name)}</span></button>`;
const pressed=on=>'aria-pressed="'+!!on+'"';
const line=(label,control,wide=false)=>`<label class="fx-field ${wide?'fx-wide':''}"><span>${label}</span>${control}</label>`;
const field=(key,title,value,attrs='',type='number')=>line(title,
  `<input type="${type}" data-field="${key}" value="${esc(value)}" required ${attrs}>`,type==='text'||key==='angle');
const section=(symbol,label)=>`<h3>${icon(symbol)}${label}</h3>`;
const position=(i)=>`X ${i.x.toFixed(1)}　Z ${i.z.toFixed(1)}`;

export function toolbar(state,areas){
  const {areaId,draft,errors,historyOpen}=state;
  const dirty=`<small data-dirty="${draft.dirty}">${draft.dirty?'未保存':'已同步'}</small>`;
  if(state.preview)return `<div class="st-left"><strong>布局预览</strong><b>${esc(lookup(areas,areaId)?.name)}</b></div>
    <div class="st-right">${dirty}${tool('preview','返回编辑','edit','class="ui-primary"')}</div>`;
  const left=`<div class="st-left">
    ${state.editing?tool('cancel','取消编辑','arrow'):tool('exit','返回','arrow')}
    <strong>${state.editing?'编辑布局':'车间布局'}</strong>
    ${areas.length>1?`<select aria-label="切换车间" data-studio-area>${listOptions(areas.map(a=>[a.id,a.name]),areaId)}</select>`:`<b>${esc(areas[0].name)}</b>`}
  </div>`;
  if(!state.editing)return left+`<div class="st-right">
    ${state.editable?tool('edit','编辑布局','edit','class="ui-primary"'):tag('只读')}
  </div>`;
  return left+`
  <div class="st-undo">${tool('undo','撤销','undo',draft.canUndo?'':'disabled')}${tool('redo','重做','redo',draft.canRedo?'':'disabled')}
    ${tool('preview','预览','eye')}</div>
  <div class="st-right">
    ${dirty}
    ${tool('history','历史版本','history',pressed(historyOpen))}
    ${tool('save','保存布局','save','class="ui-primary" '+(!draft.dirty||errors.size?'disabled':''))}
  </div>`;
}

export function viewportTools(state,failed){
  const {camera,snap,pan}=state;
  return `<div role="group" aria-label="编辑视角">
    ${tool('angle','斜视','product',failed?'disabled':pressed(camera==='angle'))}
    ${tool('top','俯视','top',failed?'disabled':pressed(camera==='top'))}
    ${tool('plan','平面','grid',pressed(camera==='plan'))}
    <i></i>
    ${tool('reset','复位','reset',camera==='plan'?'disabled':'')}
    ${tool('pan','平移','pan',camera==='plan'?'disabled':pressed(pan))}
    ${state.preview||!state.editing?'':tool('snap','吸附','locate',pressed(snap))}
  </div>`;
}

const resourceImage=m=>`<span ${m?.custom?'data-card-model="'+esc(m.id)+'"':''}>${thumbnail(m)}</span>`;

function machineList(d,state,filter){
  if(!state.can('resources.read'))return hint('当前账号没有设备台账查看权限。');
  const rows=equipmentRows(d,state).filter(({asset,spec,item,status})=>
    filter(asset.code,spec.name,spec.code,asset.location,item?.code,machineName(d,spec),status));
  const available=rows.filter(r=>r.action==='install'||r.action==='place');
  const showing=state.allMachines?rows:available;
  const equipment=({asset,spec,model,item,action,status})=>{
    const adding=action==='install'||action==='place';
    const note=[status,item?.code||(!asset.stationId&&asset.location)].filter(Boolean).join(' · ');
    const title=[spec.name,spec.code,asset.code,machineName(d,spec),equipmentPosition(d,asset),status,adding?'点击或拖入车间':action?'定位工位':''].filter(Boolean).join(' · ');
    return `<button type="button" data-asset-key="${esc(asset.id)}" data-state="${action||'disabled'}" data-pending="${!!item?.installAssetId}" title="${esc(title)}" ${action?'':'disabled'}
      ${pressed(!!item&&item.key===state.selected)} ${adding?'draggable="true"':''}>
      ${resourceImage(model)}<span><b>${esc(spec.name)}</b><small>${esc(asset.code)}</small>
      <small class="st-asset-status">${esc(note)}</small></span>${action?icon(adding?'plus':'locate'):''}</button>`;
  };
  return `<div class="st-asset-filter">${tool('available','可添加 '+available.length,'',pressed(!state.allMachines))}
      ${tool('all-machines','全部 '+rows.length,'',pressed(state.allMachines))}</div>
    <div class="st-objects st-assets">${showing.map(equipment).join('')}</div>`+
    (showing.length?'':hint(state.search?'未找到匹配的设备。':state.allMachines?'本车间暂无可见设备。':
      rows.length?'暂无可添加的设备，可切换到「全部」查看原因或定位已摆放的设备。':'请先在资源库登记制造设备实物。'));
}

export function palette(d,state){
  const {plan,tab,errors,selected,search,category='machine'}=state;
  const filter=(...args)=>args.join(' ').toLowerCase().includes(search.toLowerCase().trim());
  const adding=tab==='models';
  const stations=new Map(d.stations.filter(s=>s.areaId===state.areaId).map(s=>[s.id,s]));
  const assets=new Map(machines(d).filter(({asset})=>asset.stationId).map(({asset,spec})=>
    [asset.stationId,[asset.code,spec.code,spec.name,machineName(d,spec)].join(' ')]));
  const accepted=slot=>slot?.accepts.map(id=>machineType(d,id)).filter(t=>t?.active).map(t=>t.name).join(' ');
  const items=[...plan.items,...state.inactive].filter(i=>{
    const st=stations.get(i.stationId);
    const usable=i.device&&!i.installAssetId&&!st?.machineInstalled&&accepted(profile(d,profileKey(st||i)));
    return filter(i.code,i.name,st?.owner,i.device&&profileName(d,st||i),st&&assets.get(st.id),usable,displayModel(d,i)?.code);
  });
  const facility=m=>`<button type="button" data-model-key="${m.id}" draggable="true" title="添加${esc(m.name)} · ${esc(m.code)}">
    ${thumbnail(m)}<b>${esc(modelLabel(m))}</b><small>${m.width} × ${m.depth} m</small>${icon('plus')}</button>`;
  const independent=({key,label,model:m,slot})=>`<button type="button" data-station-key="${esc(key)}" draggable="true" title="${esc(label)}">
    <span class="st-slot">${icon(m.type==='qc'?'machine':m.type==='manual'?'person':'grid')}</span><b>${esc(label)}</b>
    <small>${slot?esc(slot.prefix)+' · ':''}${m.width} × ${m.depth} m</small>${icon('plus')}</button>`;
  const element=i=>{
    const m=displayModel(d,i);
    const place=state.editing&&!i.placed&&!i.inactive;
    const note=i.inactive?'已停用':place?'点击或拖入摆放':!i.placed?'待摆放':i.device?i.name:position(i);
    return `<button type="button" data-pick="${i.key}" ${pressed(selected===i.key)} data-invalid="${errors.has(i.key)}"
      ${place?'draggable="true"':''}>${i.reserved?'<span>'+icon('grid')+'</span>':resourceImage(m)}<span>
      <b>${esc(i.code||i.name)}</b><small>${esc(errors.get(i.key)||note)}</small>
      </span>${errors.has(i.key)?icon('warning'):place?icon('plus'):i.installAssetId?tag('待安装','warn'):i.device&&!i.stationId?tag('新增','info'):''}</button>`;
  };
  const group=(name,rows,render)=>rows.length?`<div class="st-sub">${name}<span>${rows.length}</span></div>
    <div class="${adding?'st-tiles':'st-objects'}">${rows.map(render).join('')}</div>`:'';
  const tabs=[['machine','制造设备'],['facilities','辅助设施'],['stations','独立工位']];
  const scope=adding?`<div class="st-tab st-resource-tabs" role="group" aria-label="资源类型">
    ${tabs.map(([key,name])=>tool(key,name,'',pressed(category===key))).join('')}</div>`:'';
  const placeholder=!adding?'编号、名称、设备或负责人':category==='machine'?'实物编号、设备名称或规格':category==='stations'?'搜索工位类型':'搜索设施名称或编号';
  let content,note;
  if(!adding){
    content=group('待摆放',items.filter(i=>!i.placed&&!i.inactive),element)+group('生产工位',items.filter(i=>i.device&&i.placed),element)+
      group('辅助设施',items.filter(i=>!i.device),element)+group('已停用',items.filter(i=>i.inactive),element);
    note=plan.items.filter(i=>i.device&&i.placed).length+' 个工位　'+plan.items.filter(i=>!i.device).length+' 个设施';
  }else if(category==='machine'){
    content=machineList(d,state,filter);
    note='拖入空地新建工位，拖到空工位可复用';
  }else if(category==='stations'){
    content=group('独立工位',stationTemplates(d).filter(t=>filter(t.label,t.slot?.prefix,accepted(t.slot))),independent);
    note='独立建站，不登记设备实物';
  }else{
    content=group('辅助设施',d.sceneModels.filter(m=>m.active&&!m.hidden&&!deviceKind(m.type)&&filter(m.code,m.name)),facility);
    note='可重复摆放，不占库存';
  }
  return `<div class="${state.editing?'st-tab':'st-heading'}">
    ${state.editing?tool('items','场景元素','list',pressed(!adding))+tool('models','添加资源','plus',pressed(adding)):section('layers','场景元素')}
    ${tool('fold','收起清单','close','class="st-fold"')}</div>
    ${scope}
    <label class="st-find">${icon('search')}<input type="search" data-studio-search aria-label="快速筛选" value="${esc(search)}" placeholder="${placeholder}"></label>
    <div class="st-list">${content||hint(search?'未找到匹配项。':adding?'暂无可添加的资源。':state.editing?'暂无元素，请从「添加资源」开始。':state.editable?'暂无元素，点击「编辑布局」添加。':'暂无授权工位。')}</div>
    <div class="st-note">${icon(adding?'layers':'machine')}${note}</div>
    ${adding&&category==='machine'&&state.can('resources.read')?tool('stock','前往资源库','layers','class="st-stock"'):''}`;
}

function historyPanel(d,state){
  return section('history','历史版本')+hint('最近 10 次保存。载入后可预览，后来新增的工位将转为待摆放，已停用工位不会恢复。再次保存才生效。')+
    (roomPlan(d,state.areaId).history.map(h=>`<div class="st-version"><b>修订 #${h.revision}</b><small>${esc(when(h.at))} · ${esc(h.actor)}</small>
      <small>${h.plan.stations.filter(i=>i.placed).length} 个工位 · ${h.plan.fixtures.length} 个设施</small>
      ${tool('restore','载入草稿','undo','data-revision="'+h.revision+'"')}</div>`).join('')||hint('暂无保存记录。'));
}

function environment(state){
  const {room}=state.plan;
  return section('shop','车间设置')+`<div class="st-fields">
    ${field('width','宽度 X · 米',room.width,'step="0.1" min="8" max="80"')}
    ${field('depth','纵深 Z · 米',room.depth,'step="0.1" min="8" max="80"')}
  </div><div class="st-sub">围墙与地面</div><div class="st-sides">${[['left','左墙'],['back','后墙'],['right','右墙']].map(([key,name])=>
    tool('wall',name,'',pressed(room.walls.includes(key))+' data-side="'+key+'"')).join('')}</div>
    <label class="st-check"><input type="checkbox" data-field="markings" ${room.markings?'checked':''}>地面通道标线</label>
    <div class="st-guide">${section('pan','编辑提示')}
    <p>拖动元素，或在属性中输入坐标。编辑时隐藏围墙，点击「预览」查看车间全貌。</p>
    <div><span>移动选中元素</span><kbd>方向键</kbd></div>
    <div><span>旋转 15°</span><kbd>R</kbd></div>
    <div><span>复制</span><kbd>Ctrl D</kbd></div>
    <div><span>保存</span><kbd>Ctrl S</kbd></div>
    </div>`;
}

function installation(d,state,i){
  if(i.installAssetId){
    const record=machines(d).find(({asset})=>asset.id===i.installAssetId);
    if(!record)return hint('设备状态已变更，请取消本次安装并刷新。');
    const {asset,spec}=record;
    const key=i.equipmentTypeId||spec.equipmentTypeId||spec.stationType||i.confirmStationType;
    const slots=matchingProfiles(d,key);
    const entry=v=>[targetKey(v),(v.stationId?'已有工位':'草稿工位')+' · '+v.code+' · '+v.name];
    const options=[['','新建工位并安装'],
      ...(i.originalSlot?[entry(i)]:[]),
      ...vacantStations(d,state.plan,i.modelId,key).map(entry)];
    return `<div class="st-sub">设备安装${tag('待保存','warn')}</div>`+
      row('实物编号',asset.code)+row('设备规格',spec.name+' · '+spec.code)+
      row('当前位置',equipmentPosition(d,asset))+
      row('设备类型',machineType(d,key)?.name||machineName(d,{stationType:key}))+
      row('外观来源',asset.appearanceId?'单机指定':spec.appearanceId?'规格默认':'类型推荐')+
      line('安装方式',`<select data-install-target>${listOptions(options,i.originalSlot?targetKey(i):'')}</select>`,true)+
      (!i.originalSlot&&slots.length>1?
        line('新工位类型',`<select data-install-profile>${listOptions(slots.map(t=>[t.id,t.name+' · '+t.prefix]),i.stationProfileId)}</select>`,true):
        row('工位类型',profileName(d,{...i,type:modelOf(d,i.modelId)?.type})))+
      '<div data-install-summary>'+row('保存后',lookup(d.areas,state.areaId).name+' / '+i.code+' · '+i.name)+'</div>'+
      hint(i.confirmStationType||i.confirmEquipmentTypeId?'保存布局后同步规格类型并安装设备。':
        i.originalSlot?'复用所选工位，保留其编号。保存布局时一并安装。':'保存后会新建工位并安装，卸下设备时默认保留工位。');
  }
  if(!i.device||i.inactive||!i.stationId||!state.can('resources.read'))return '';
  const st=lookup(d.stations,i.stationId);
  const {asset,spec}=binding(d,i.stationId);
  const locked=state.draft.dirty;
  const button=st.type!=='manual'&&state.can('assets.edit')?tool('binding',asset?'卸下设备':'安装设备','machine',locked?'disabled':''):'';
  return installationStatus(d,st,asset,i.placed)+
    `<div class="st-install">${asset?row('已安装设备',asset.code):''}${button}</div>`+
    (spec?row('设备规格',spec.name+' · '+spec.code)+row('设备类型',machineName(d,spec)):'')+
    (originName(st)?row('工位来源',originName(st)):'')+
    (button&&state.editing?`<p class="fx-hint" data-install-locked ${locked?'':'hidden'}>请先保存或撤销布局修改，再调整设备安装。</p>`:'');
}

function maintenance(d,state,i){
  if(i.installAssetId||!i.stationId||!state.editing)return '';
  const locked=state.draft.dirty?'disabled':'';
  const all=d.factory.factoryWide&&d.factory.roles.includes('admin')&&!state.can('people.manage');
  return `<div class="st-maintain">${tool('station.save',i.inactive?'编辑并启用工位':'编辑工位','edit',locked)}
    ${!i.inactive&&(state.can('people.manage')||all)?tool('station.assign',all?'切到全厂分配负责人':'分配负责人','users',locked):''}</div>`+
    (locked&&(i.inactive||!state.can('assets.edit'))?hint('保存或撤销布局修改后，可独立维护工位档案。'):'');
}

function overview(d,state,i){
  const {room,items}=state.plan;
  if(!i){
    const area=lookup(d.areas,state.areaId);
    return section('shop','布局概况')+`<div class="st-preview">${icon('layout')}<div><b>${esc(area.name)}</b><small>${esc(area.code)}</small></div></div>`+
      row('车间尺寸',room.width+' × '+room.depth+' m')+row('已摆放工位',items.filter(v=>v.device&&v.placed).length+' 个')+
      (fullArea(d,state.areaId)?row('辅助设施',items.filter(v=>!v.device).length+' 个'):hint('仅显示已授权的工位。'))+
      row('待摆放',items.filter(v=>!v.placed).length+' 个')+row('已停用',state.inactive.length+' 个')+
      hint('选择清单或场景中的元素查看属性。');
  }
  const st=lookup(d.stations,i.stationId),m=displayModel(d,i);
  const active=i.inactive?tag('已停用'):i.placed?tag('已摆放','ok'):tag('待摆放','warn');
  return section(i.device?'machine':'layers',i.device?'工位属性':'设施属性')+
    `<div class="st-preview">${i.reserved?icon('grid'):thumbnail(m)}<div><b>${esc(i.code||i.name)}</b>
      <small>${esc(i.device?i.name:m.name)}</small></div></div>`+
    (st&&!i.inactive&&state.can('resources.read')?installation(d,state,i):`<div class="st-sub">布局状态${active}</div>`)+
    (st?row('工位类型',profileName(d,st))+row('默认负责人',st.owner||'未分配'):'')+
    (i.reserved?row('工位状态','预留 · 未安装'):m?row('三维外观',modelLabel(m))+row('模型编号',m.code)+row('占地尺寸',m.width+' × '+m.depth+' m'):'')+
    (i.placed?row('中心坐标',position(i)+' m')+row('朝向',i.angle+'°'):'')+
    maintenance(d,state,i);
}

function properties(d,state,i){
  const m=displayModel(d,i),existing=!!i.stationId;
  const {asset}=binding(d,i.stationId);
  const options=i.device?[]:d.sceneModels.filter(v=>v.active&&!deviceKind(v.type)&&(!v.hidden||v.id===m.id)).map(v=>[v.id,modelLabel(v)+' · '+v.code]);
  const error=state.errors.get(i.key);
  return section('sliders','元素属性')+
    `<div class="st-preview">${i.reserved?icon('grid'):thumbnail(m)}<div><b>${esc(i.code||i.name)}</b><small>${esc(i.installAssetId?'安装设备':existing?i.name:i.device?'新增工位':'辅助设施')}</small></div></div>
    ${installation(d,state,i)}
    <div class="st-fields">
      ${i.device&&!existing?field('code','新工位编号 · 全厂唯一',i.code,'maxlength="40"','text'):''}
      ${existing?'':field('name',i.device?'工位名称':'设施名称',i.name,'maxlength="120"','text')}
      ${i.device?((i.installAssetId?'':row('工位类型',profileName(d,{...i,type:m.type})))+
        (i.reserved||m.type==='manual'?'':row('设备外观',modelLabel(m)))):
        line('设施样式',`<select data-field="modelId">${listOptions(options,m.id)}</select>`,true)}
    </div><small class="st-dim">占地 ${m.width} × ${m.depth} m${asset||i.installAssetId?' · 外观由资源库管理':''}</small>
    <div class="st-sub">位置与朝向</div>
    <div class="st-fields">
      ${field('x','X · 米',i.x,'step="0.1" min="-40" max="40"')}
      ${field('z','Z · 米',i.z,'step="0.1" min="-40" max="40"')}
      ${field('angle','朝向 · 度',i.angle,'step="1" min="-360" max="360"')}
    </div>
    <div class="st-sides">${tool('left','左转 15°','undo')}${tool('right','右转 15°','redo')}</div>
    <div class="st-validation">${error?`<div class="st-error">${icon('warning')}${esc(error)}</div>${/占地冲突|车间边界/.test(error)?tool('free','移至空位','locate'):''}`:''}</div>
    <div class="st-sides st-manage">${tool('copy',i.device?'复制工位':'复制','copy')}${tool('remove',i.installAssetId?'取消安装':existing?'移出布局':'移除','trash')}</div>
    ${hint(i.installAssetId?'复制仅创建独立工位，不会复制设备。':existing?'移出布局会保留工位、任务和已安装设备。复制只新增工位。':m.type==='manual'?'人工作业工位无需安装设备。':i.device?'独立工位不绑定设备，保存布局后可另行安装。':'仅用于空间展示，不计入库存。')}
    ${maintenance(d,state,i)}`;
}

export function inspector(d,state){
  const selected=[...state.plan.items,...state.inactive].find(i=>i.key===state.selected);
  const content=state.historyOpen?historyPanel(d,state):!state.editing||selected?.inactive?overview(d,state,selected):
    selected?properties(d,state,selected):environment(state);
  return `<div class="st-inner">${content}</div>
    ${tool('clear',selected||state.historyOpen?'返回布局概况':'收起属性','close','class="st-close"')}`;
}
