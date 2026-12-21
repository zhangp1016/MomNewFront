import {pageOf} from './list-pages.js';
import {bar,btn,confirm,data,esc,fields,find,group,hint,icon,input,link,lookup,match,primary,row,section,select,tag,title,tools} from './ui.js';
import {deviceKind,modelTypes} from './floor-plan.js';

import {displayName,thumbnail} from './appearance-data.js';

const manage=ctx=>ctx.can('resources.edit')&&ctx.d.factory.factoryWide&&!ctx.d.factory.areaId;
const categories={fixtures:'辅助设施',stations:'设备外观',all:'全部外观'};
const owned=m=>m.builtin&&deviceKind(m.type);
const sources=d=>d.resources.filter(r=>r.active).flatMap(r=>r.models.filter(m=>
  m.purpose==='display'&&m.validation!=='revoked'&&m.fileId&&/\.glb$/i.test(m.fileName)).map(m=>[m.id,r.code+' · '+m.fileName+' · '+m.version]));

export function modelLibrary(ctx){
  const {d,s,can}=ctx,models=d.sceneModels||[];
  const visible=models.filter(m=>(s.filter==='all'||deviceKind(m.type)===(s.filter==='stations'))&&match(s.q,m.code,m.name,modelTypes[m.type]));
  const refs=m=>d.layouts.flatMap(plan=>{
    const names=[...plan.stations.filter(i=>i.placed),...plan.fixtures].filter(i=>i.modelId===m.id)
      .map(i=>i.name||lookup(d.stations,i.id)?.code);
    return names.length?[{name:lookup(d.areas,plan.areaId)?.name,names}]:[];
  });
  const page=pageOf(ctx,visible,m=>m.id,{name:'models',layout:'cards'});
  const cards=page.items.map(m=>`<button type="button" class="fx-model-card" data-do="select" data-id="${m.id}" aria-pressed="${m.id===s.id}">
    <div>${thumbnail(m)}<span><b>${esc(displayName(m))}</b><small>${esc(m.code)}</small></span></div>
    <div><span>${m.width} × ${m.depth} m</span>${tag(!m.active?'已停用':m.builtin?'系统预置':m.custom?'GLB':'规格变体',!m.active?'warn':m.builtin?'neutral':'info')}</div>
  </button>`).join('');
  const body=page.wrap(title('product','辅助设施与外观','全厂共享 · '+visible.length+' 款 · 仅供布局使用，不占库存',
    bar(btn('resource-tab','返回台账','stock','undo'),manage(ctx)&&primary('scene.model','新增设施')))+
    tools(find(s.q,'搜索模型名称、编号或类型'),`<select data-filter aria-label="模型类别">${Object.entries(categories).map(([k,l])=>`<option value="${k}" ${s.filter===k?'selected':''}>${l}</option>`).join('')}</select>`),
    `<div class="fx-model-grid">${cards||hint('没有匹配的三维外观。')}</div>`+
    (can('resources.edit')&&!manage(ctx)?hint('共享模型由全厂授权的资源管理员维护。'):''));
  const model=lookup(models,s.id);
  if(!model)return {body};
  const used=refs(model);
  const src=sources(d).find(([id])=>id===model.sourceId);
  return {body,drawer:{title:'外观详情',ref:model.code,symbol:'product',body:
    section('product',displayName(model),model.active?'可用':'已停用',
      (model.active?`<div class="rs-preview rs-mini" data-visual="${esc(model.id)}">${thumbnail(model,model.name)}</div>`:'')+
      row('用途',deviceKind(model.type)?'生产工位':'辅助设施')+row('结构',modelTypes[model.type])+
      row('占地宽 × 深',model.width+' × '+model.depth+' m')+row('模型来源',model.facilityFile?'企业自有 · 设施 GLB':model.custom?(src?.[1]||'资源库展示模型'):(model.builtin?'系统预置':'内置外观变体'))+
      (model.facilityFile&&model.fileId?bar(link('download','下载设施外观',model.fileId,model.code+'.glb')):'')+
      (model.resourceId?bar(link('open-resource','查看所属规格',model.resourceId)):'')+
      (owned(model)?hint('系统预置供同类工位选用，在资源规格中可设为默认外观。'):''))+
    section('shop','布局引用',used.length+' 个可见车间',used.map(u=>group(u.name,u.names.join('、'),tag(u.names.length+' 处'),'' )).join('')||hint('当前可见车间尚未摆放此模型。')),
    actions:manage(ctx)&&!owned(model)?bar(btn('scene.status',model.active?'停用模型':'启用模型',model.id)):''}};
}
export function modelForm(ctx,kind,id){
  if(kind==='scene.status'){
    const m=lookup(ctx.d.sceneModels,id);
    return confirm(m.active?'停用外观':'启用外观',kind,id,'确认',m.name+' · '+(m.active?'正在使用的模型须先从布局中替换或移除。':'启用后可在车间布局中选择。'),{active:!m.active});
  }
  if(kind==='scene.model'){
    const upload=ctx.can('documents.download')&&ctx.can('models.read');
    const options=upload?[['upload','上传企业自有 GLB']]:[];
    return fields('新增辅助设施',kind,input('code','模型编号','','text','required maxlength="40"')+input('name','模型名称')+
      select('type','结构类型',Object.entries(modelTypes).filter(([k])=>!deviceKind(k)),'rack',true)+
      select('origin','外观来源',[['','使用同结构的内置外观'],...options],'',true,false)+
      (upload?`<fieldset class="fx-wide rs-facility" hidden disabled>
        ${input('file','设施外观 · 最大 10 MB','','file','required accept=".glb,model/gltf-binary"',true)}
        ${select('front','原文件正面朝向',[[0,'+Z'],[270,'+X'],[180,'−Z'],[90,'−X']],0,true)}
        ${hint('选择自包含的 GLB 文件，保存后供全厂车间布局使用。')}
      </fieldset>`:'')+
      input('width','占地宽度 · 米',1.85,'number','required min="0.3" max="12" step="0.01"')+
      input('depth','占地深度 · 米',0.9,'number','required min="0.3" max="12" step="0.01"')+
      hint('设施仅用于车间布置，可重复摆放，不建立工位或计入库存。'),
      '','保存设施',form=>{
        const {origin,...rest}=data(form);
        return origin==='upload'?{...rest,kind:'facility.upload',front:Number(rest.front),fileName:rest.file.name}:rest;
      });
  }
}
