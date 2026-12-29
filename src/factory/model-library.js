import {bar,btn,confirm,data,esc,fields,group,hint,icon,input,link,lookup,match,primary,row,section,select,tag} from './ui.js';
import {deviceKind} from './floor-plan.js';
import {appearancePane,appearanceSource,displayName,footprint,thumbnail} from './appearance-data.js';

export const manage=ctx=>ctx.can('resources.edit')&&ctx.can('models.read')&&ctx.d.factory.factoryWide&&!ctx.d.factory.areaId;
export const modelStatuses=[['used','已引用'],['unused','未引用'],['disabled','已停用']];
// Facility templates can be placed repeatedly, separately from physical asset stock.
const sources=d=>d.resources.filter(r=>r.active).flatMap(r=>r.models.filter(m=>
  m.purpose==='display'&&m.validation!=='revoked'&&m.fileId&&/\.glb$/i.test(m.fileName)).map(m=>[m.id,r.code+' · '+m.fileName+' · '+m.version]));

// Count placements only in authorized layouts, once per facility instance.
export function layoutReferences(d){
  const byModel=new Map();
  for(const plan of d.layouts||[]){
    const area=new Map();
    for(const item of plan.fixtures){
      if(!item.modelId)continue;
      if(!area.has(item.modelId))area.set(item.modelId,[]);
      area.get(item.modelId).push(item);
    }
    for(const [id,items] of area){
      if(!byModel.has(id))byModel.set(id,[]);
      byModel.get(id).push({areaId:plan.areaId,items});
    }
  }
  return byModel;
}

export function modelSelection(d,{q='',availability=''}={}){
  const matches=(d.sceneModels||[]).filter(m=>!deviceKind(m.type)&&match(q,m.code,m.name,displayName(m)));
  const refs=layoutReferences(d);
  const accepts=(m,key)=>{
    if(key==='used')return refs.has(m.id);
    if(key==='unused')return !refs.has(m.id);
    if(key==='disabled')return !m.active;
    return key!=='active'||m.active&&!m.hidden;
  };
  const rows=availability?matches.filter(m=>accepts(m,availability)):matches;
  const counts=modelStatuses.map(([key,label])=>[key,label,matches.filter(m=>accepts(m,key)).length]);
  const uses=m=>refs.get(m.id)||[];
  const count=m=>uses(m).reduce((n,u)=>n+u.items.length,0);
  return {rows,counts,uses,count,total:matches.length};
}

export function modelEntry(m,selection){
  const total=selection.count(m);
  return {id:m.id,type:'facilities',name:displayName(m),code:m.code,image:m,
    label:appearanceSource(m),status:m.hidden?tag('已隐藏','warn'):m.active?tag('可用','ok'):tag('已停用'),
    metric:'占地',value:footprint(m),visual:'仅用于车间布局',action:'查看设施',
    note:total?selection.uses(m).length+' 个车间 · '+total+' 处布局引用':'可见车间暂无引用'};
}

export function modelLibrary(ctx,selection){
  const {d,s}=ctx;
  const {rows,uses,count}=selection;
  const total=rows.reduce((n,m)=>n+count(m),0);
  const scope=d.factory.factoryWide&&!d.factory.areaId?'':'可见车间 ';
  const stats=`全厂共享 · ${rows.length} 款辅助设施 · ${scope}${total} 处布局引用 · 不计入库存`;
  const actions=manage(ctx)&&primary('scene.model','新增设施');
  const model=lookup(rows,s.id);
  if(!model)return {stats,actions};
  const used=uses(model).map(u=>({name:lookup(d.areas,u.areaId)?.name,
    names:u.items.map(i=>i.name||lookup(d.stations,i.id)?.code)}));
  const src=sources(d).find(([id])=>id===model.sourceId);
  return {stats,actions,drawer:{title:'设施详情',ref:model.code,symbol:'product',body:
    section('product',displayName(model),model.hidden?'已隐藏':model.active?'可用':'已停用',
      appearancePane(model)+
      row('用途','车间布局 · 不计库存')+
      row('占地宽 × 深',footprint(model))+row('模型来源',model.facilityFile?'企业自有 · 设施 GLB':model.custom?(src?.[1]||'资源库展示模型'):(model.builtin?'系统预置':'企业副本'))+
      (model.facilityFile&&model.fileId?bar(link('download','下载设施外观',model.fileId,model.code+'.glb')):'')+
      (model.resourceId?bar(link('open-resource','查看所属规格',model.resourceId)):'')+
      (ctx.can('resources.edit')&&!manage(ctx)?hint('共享设施由全厂授权的资源管理员维护。'):''))+
    section('shop','布局引用',used.length+' 个可见车间',used.map(u=>group(u.name,u.names.join('、'),tag(u.names.length+' 处'),'' )).join('')||hint('当前可见车间尚未摆放此模型。')),
    actions:bar(btn('visual-card','管理外观',model.id,'product'),
      manage(ctx)&&!model.builtin&&btn('scene.status',model.active?'停用设施':'启用设施',model.id))}};
}

const dimensions=(m={})=>input('width','占地宽度（米）',m.width??'','number','required min="0.3" max="12" step="0.01"')+
  input('depth','占地深度（米）',m.depth??'','number','required min="0.3" max="12" step="0.01"');
const identity=label=>input('code',label+'编号','','text','required maxlength="40" pattern=".*\\S.*"')+
  input('name',label+'名称','','text','required maxlength="120" pattern=".*\\S.*"');

function facilityForm(ctx,uploadFirst){
  const upload=ctx.can('documents.download')&&ctx.can('models.read');
  const templates=ctx.d.sceneModels.filter(m=>m.builtin&&m.active&&!m.hidden&&!deviceKind(m.type));
  const first=upload&&uploadFirst?null:templates.find(m=>m.type==='rack')||templates[0];
  const choice=(key,label,image)=>`<label><input type="radio" name="origin" value="${esc(key)}" required
      ${key===(first?.id||'upload')?'checked':''}>${image}<span>${esc(label)}</span></label>`;
  const editor=fields('新增辅助设施','scene.model',identity('设施')+
    `<fieldset class="fx-wide rs-origins"><legend>选择外观</legend>
      ${templates.map(m=>choice(m.id,displayName(m),thumbnail(m))).join('')}
      ${upload?choice('upload','自有 GLB',icon('upload')):''}
    </fieldset>`+
    (upload?`<fieldset class="fx-wide rs-facility" hidden disabled>
      ${input('file','设施外观 · 最大 10 MB','','file','required accept=".glb,model/gltf-binary"',true)}
      ${select('front','原文件正面朝向',[[0,'+Z'],[270,'+X'],[180,'−Z'],[90,'−X']],0,true)}
      ${hint('使用自包含的 GLB 文件，按实际尺寸填写下方占地。')}
    </fieldset>`:'')+
    dimensions(first||{})+hint('全厂共享，可重复摆放。设施不创建工位，不计入库存。'),
    '','保存设施',form=>{
      const {origin,...rest}=data(form);
      return origin==='upload'?{...rest,kind:'facility.upload',type:'facility',front:Number(rest.front),fileName:rest.file.name}:
        {...rest,kind:'scene.copy',id:origin};
    });
  editor.bind=form=>{
    const update=()=>{
      const origin=form.querySelector('[name=origin]:checked')?.value;
      const source=lookup(templates,origin);
      const file=form.querySelector('.rs-facility');
      if(file)file.disabled=file.hidden=origin!=='upload';
      for(const key of ['width','depth'])form.elements.namedItem(key).value=source?.[key]??'';
    };
    form.querySelector('.rs-origins').addEventListener('change',update);
    update();
    if(!first&&!upload){
      form.querySelector('.rs-origins').insertAdjacentHTML('beforeend',hint('暂无可用预置，请先在三维外观中恢复选用。'));
      form.querySelector('[type=submit]').disabled=true;
    }
  };
  return editor;
}
export function modelForm(ctx,kind,id){
  if(kind==='scene.status'){
    const m=lookup(ctx.d.sceneModels,id);
    return confirm(m.active?'停用外观':'启用外观',kind,id,'确认',m.name+' · '+(m.active?'请先解除当前规格、实物与布局的引用。':deviceKind(m.type)?'启用后可在所属设备规格中选择。':'启用后可在车间布局中选择。'),{active:!m.active});
  }
  if(kind==='scene.visibility'){
    const m=lookup(ctx.d.sceneModels,id);
    return confirm(m.hidden?'恢复选用':'从选用列表隐藏',kind,id,m.hidden?'恢复选用':'确认隐藏',
      m.name+' · '+(m.hidden?'恢复后可用于新配置。':'不再用于新选择，已有类型映射、规格、单机及布局保持不变。'),{hidden:!m.hidden});
  }
  if(kind==='scene.copy'){
    const m=lookup(ctx.d.sceneModels,id);
    return fields('创建企业副本',kind,hint('基于「'+displayName(m)+'」创建独立副本，保留原有结构，不自动替换任何引用。')+
      identity('外观')+dimensions(m),id,'创建副本');
  }
  if(kind==='scene.model')return facilityForm(ctx,id==='upload');
}
