import {bar,btn,confirm,data,esc,fields,find,group,hint,icon,input,link,lookup,match,primary,row,section,select,tag,title,tools} from './ui.js';
import {deviceKind,modelTypes} from './floor-plan.js';

const manage=ctx=>ctx.can('resources.edit')&&ctx.d.factory.factoryWide&&!ctx.d.factory.areaId;
const categories={all:'全部',stations:'生产工位',fixtures:'辅助设施'};
const owned=m=>m.builtin&&deviceKind(m.type);
const sources=d=>d.resources.filter(r=>r.active).flatMap(r=>r.models.filter(m=>
  m.purpose==='display'&&m.validation!=='revoked'&&m.fileId&&/\.glb$/i.test(m.fileName)).map(m=>[m.id,r.code+' · '+m.fileName+' · '+m.version]));

// Small consistent silhouettes also work on terminals without WebGL.
export function modelSymbol(type){
  const blue='#526f9c',light='#dce7f8',ink='#334a6b',white='#f6faff',glass='#90c9e3';
  const rect=(x,y,w,h,c,r=1)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+c+'"/>';
  const stand=rect(7,32,46,4,ink)+rect(9,35,4,6,blue)+rect(47,35,4,6,blue);
  const bin=(x,y)=>rect(x,y,11,6,'#5186cd')+rect(x+2,y+1,7,1,white);
  const slots=y=>bin(10,y)+bin(24,y)+bin(38,y);
  const panel=rect(46,14,8,14,ink)+rect(47,16,6,5,glass)+rect(47,23,4,2,'#f1bb5c');
  let shape;
  if(type==='mill'||type==='lathe'){
    const x=type==='mill'?17:12;
    shape=stand+rect(6,9,46,24,light,2)+rect(10,6,25,4,blue)+rect(x,11,43-x,20,ink)+
      rect(x+2,14,39-x,14,glass)+rect(28,12,2,18,blue)+rect(7,10,3,20,white)+panel+
      rect(41,4,2,5,ink)+rect(40,2,4,4,'#31b695');
  }else if(type==='qc'){
    shape=stand+rect(8,26,43,7,light)+rect(10,10,25,4,blue)+rect(10,12,4,15,blue)+
      rect(31,12,4,15,blue)+rect(20,9,6,10,ink)+rect(22,19,2,5,blue)+rect(37,15,16,11,ink)+rect(39,17,12,7,glass);
  }else if(type==='rack'){
    shape=[9,21,33].map(y=>rect(7,y,46,3,blue)+slots(y-6)).join('')+rect(6,3,3,37,ink)+rect(51,3,3,37,ink);
  }else if(type==='cart'){
    shape=[11,45].map(x=>rect(x,34,5,6,ink,2)).join('')+rect(7,29,46,6,blue)+rect(7,9,3,23,ink)+
      rect(50,9,3,23,ink)+rect(4,8,9,3,ink)+slots(22)+rect(7,17,46,4,blue)+slots(11);
  }else{
    shape=stand+rect(9,6,42,16,light)+[15,22,29,36,43].map(x=>rect(x,9,2,10,ink)).join('')+
      rect(5,21,50,4,blue)+rect(9,25,42,9,light)+rect(31,26,18,7,blue)+rect(37,28,6,1,white);
  }
  return '<svg class="fx-model-symbol" viewBox="0 0 60 46" aria-hidden="true"><ellipse cx="30" cy="41" rx="25" ry="2" fill="'+blue+'" opacity=".15"/>'+shape+'</svg>';
}
export function resourceTabs({s,can}){
  if(!can('models.read'))return '';
  return `<div class="fx-segment" role="group" aria-label="资源视图">${[['stock','资源台账','list'],['engineering','工程模型','layers'],['models','车间模型','product']].map(([key,label,symbol])=>
    `<button type="button" data-do="resource-tab" data-id="${key}" aria-pressed="${(s.resourceTab||'stock')===key}">${icon(symbol)}${label}</button>`).join('')}</div>`;
}
export function modelLibrary(ctx){
  const {d,s,can}=ctx,models=d.sceneModels||[];
  const visible=models.filter(m=>(!s.filter||s.filter==='all'||deviceKind(m.type)===(s.filter==='stations'))&&match(s.q,m.code,m.name,modelTypes[m.type]));
  const refs=m=>d.layouts.flatMap(plan=>{
    const names=[...plan.stations.filter(i=>i.placed),...plan.fixtures].filter(i=>i.modelId===m.id)
      .map(i=>i.name||lookup(d.stations,i.id)?.code);
    return names.length?[{name:lookup(d.areas,plan.areaId)?.name,names}]:[];
  });
  const cards=visible.map(m=>`<button type="button" class="fx-model-card" data-do="select" data-id="${m.id}" aria-pressed="${m.id===s.id}">
    <div>${modelSymbol(m.type)}<span><b>${esc(m.name)}</b><small>${esc(m.code)}</small></span></div>
    <div><span>${m.width} × ${m.depth} m</span>${tag(!m.active?'已停用':m.builtin?'系统预置':m.custom?'GLB':'规格变体',!m.active?'warn':m.builtin?'neutral':'info')}</div>
  </button>`).join('');
  const body=title('layers','制造资源库',models.filter(m=>m.active).length+' 个可用模型 · 全厂共享外观与占地尺寸',
    bar(resourceTabs(ctx),manage(ctx)&&primary('scene.model','登记模型')))+
    tools(find(s.q,'搜索模型名称、编号或类型'),`<select data-filter aria-label="模型类别">${Object.entries(categories).map(([k,l])=>`<option value="${k}" ${s.filter===k?'selected':''}>${l}</option>`).join('')}</select>`)+
    `<div class="fx-model-grid">${cards||hint('没有匹配的车间模型。')}</div>`+
    (can('resources.edit')&&!manage(ctx)?hint('切换到全厂范围可维护共享模型。'):'');
  const model=lookup(models,s.id);
  if(!model)return {body};
  const used=refs(model);
  const src=sources(d).find(([id])=>id===model.sourceId);
  return {body,drawer:{title:'车间模型',ref:model.code,symbol:'product',body:
    section('product',model.name,model.active?'可用':'已停用',
      row('用途',deviceKind(model.type)?'生产工位':'辅助设施')+row('结构',modelTypes[model.type])+
      row('占地宽 × 深',model.width+' × '+model.depth+' m')+row('模型来源',model.custom?(src?.[1]||'资源库展示模型'):(model.builtin?'系统预置':'内置外观变体'))+
      (model.custom&&!model.fileId?hint('当前账号显示同类型内置外观。'):'')+
      (owned(model)?hint('基础工位默认使用此模型。可在布局编辑中选择其他同类外观。'):''))+
    section('shop','布局引用',used.length+' 个可见车间',used.map(u=>group(u.name,u.names.join('、'),tag(u.names.length+' 处'),'' )).join('')||hint('当前可见车间尚未摆放此模型。')),
    actions:manage(ctx)&&!owned(model)?bar(btn('scene.status',model.active?'停用模型':'启用模型',model.id)):''}};
}
export function modelForm(ctx,kind,id){
  if(kind==='scene.status'){
    const m=lookup(ctx.d.sceneModels,id);
    return confirm(m.active?'停用车间模型':'启用车间模型',kind,id,'确认',m.name+' · '+(m.active?'正在使用的模型须先从布局中替换或移除。':'启用后可在车间布局中选择。'),{active:!m.active});
  }
  if(kind==='scene.model'){
    const options=sources(ctx.d);
    return fields('登记车间模型',kind,input('code','模型编号','','text','required maxlength="40"')+input('name','模型名称')+
      select('type','结构类型',Object.entries(modelTypes),'mill',true)+
      select('sourceId','外观来源',[['','使用同结构的内置外观'],...options],id||'',true,false)+
      input('width','占地宽度 · 米',3.55,'number','required min="0.3" max="12" step="0.01"')+
      input('depth','占地深度 · 米',2.34,'number','required min="0.3" max="12" step="0.01"')+
      hint('全厂共用此模型。可选用资源台账中用途为「展示」的自包含 GLB 文件。无原件权限时显示同类内置外观。'),
      '','登记模型',form=>({...data(form),sourceId:data(form).sourceId||null}));
  }
}
