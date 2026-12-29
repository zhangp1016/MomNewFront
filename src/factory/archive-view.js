import {bar,btn,esc,fileTypes,formatSize,group,hint,icon,link,listOptions,lookup,match,primary,row,stateTag,tag,when} from './ui.js';
import {categoryName} from './product-directory.js';
import {partIcon,star} from './product-catalog.js';
import {canForSteps} from './areas.js';
import {archiveBasis,archiveState,docTitle,fileUsage,firstFile,matchesReference,referenceState,requiredGaps} from './archive-data.js';
import {canPreview} from './preview.js';

const fileIcon={drawing:'drawing',route:'process',part:'product',image:'image',program:'program',inspection:'tasks',fixture:'wrench'};
const types=['drawing','route','image','part','process','program','fixture','inspection'];
const fileOrder=(a,b)=>types.indexOf(a.kind)-types.indexOf(b.kind)||(b.registered||'').localeCompare(a.registered||'')||b.version.localeCompare(a.version,undefined,{numeric:true})||a.name.localeCompare(b.name,'zh-CN',{numeric:true});
const heading=(name,note)=>`<div class="pa-label"><h2>${esc(name)}</h2><small>${esc(note)}</small></div>`;
const action=(mode,label,symbol,on)=>`<button type="button" data-do="arc-mode" data-id="${mode}" aria-pressed="${on}">${icon(symbol)}${label}</button>`;
const thumb=p=>p.cover?`<img class="pa-thumb" alt="" src="data:image/jpeg;base64,${esc(p.cover.jpeg)}">`:partIcon(p.category+' '+p.name);
function identity(ctx,p,a){
  const {d,can}=ctx,children=new Map();
  const family=p.family||[p];
  for(const item of family){
    const key=item.derivedFrom||'';
    if(!children.has(key))children.set(key,[]);
    children.get(key).push(item);
  }
  const tree=(parent='',level=0)=>(children.get(parent)||[]).map(item=>
    `<div class="pc-relative" data-current="${item.id===p.id}" style="--indent:${Math.min(6,level)}">${level?'↳ ':''}
      ${item.id===p.id?'<b>'+esc(p.code+' · '+p.name)+'</b>':link('product-book',item.code+' · '+item.name,item.id,'family')}${item.active?'':tag('停用')}</div>`+
    tree(item.id,level+1)).join('');
  return `<details class="pa-meta" ${a.meta?'open':''}><summary>基本信息 ${icon('chevron')}</summary>
    <div class="pa-meta-body"><div>${row('客户料号',p.partNo)}${row('主分类',categoryName(d.productCategories,p))}${row('业务标记',p.tags?.join('、')||'—')}
    ${bar(star(p,true),can('products.edit')&&link('product.save','编辑档案',p.id),can('products.edit')&&link('product.copy','派生新产品',p.id))}</div>
    <div>${heading('派生关系',family.length+' 项')}${tree()||hint('暂无来源或派生产品。')}</div></div></details>`;
}
function reference(set){
  const v=set.route;
  const label=set.choice&&!v?tag('原选择不可用','warn'):set.lot?tag('本批锁定','info'):v?stateTag(v.state):tag(set.ready.length>1?'待选工艺':'暂无适用工艺','warn');
  return `<div class="pa-reference"><label>查看依据<select data-arc-basis>${listOptions(set.options,set.choice)}</select></label>
    <div>${v?`<b>图纸 ${esc(v.drawing)}<i> / </i>工艺 ${esc(v.version)}</b>`:''}${label}</div></div>`;
}
function badges(set,p){
  const {route:v,lot,ready,current}=set;
  if(!v)return '';
  const msg=[];
  if(lot){
    const {b,order}=lot;
    msg.push(tag(order.orderNo+' · '+b.batchNo+' · '+b.quantity+' 件','info'));
    if(b.technicalHold)msg.push(tag('技术暂停','danger'),esc(b.technicalHold));
    if(!ready.includes(v))msg.push('本批沿用已锁定资料，当前新批不适用。');
  }else if(!current){
    msg.push(tag(v.state==='published'?(ready.includes(v)?'新批可用':'历史用版'):v.state==='archived'?'历史用版':'技术准备','warn'),
      v.state==='published'?'按指定版本查阅。':'仅供核对，不能用于新批次。');
  }
  if(v.restrictedFiles)msg.push('部分资料未授权，仅列出可见文件。');
  if(v.legacyPrograms)msg.push('历史程序未指定工序，请在文件管理中核对。');
  if(!v.restrictedFiles)msg.push(...requiredGaps(v,p.files,set.versions).map(esc));
  return msg.length?'<div class="pa-notice">'+msg.join(' ')+'</div>':'';
}
function documentButton(f,selected,long=false){
  const title=docTitle(f,true);
  return `<button type="button" class="pa-file" data-do="arc-file" data-kind="${esc(f.kind)}" data-id="${esc(f.id)}" aria-pressed="${selected?.id===f.id}"
    title="${esc(f.name+' · '+f.version)}" aria-label="${esc(fileTypes[f.kind]+' · '+f.name+' · '+f.version)}">
    ${icon(fileIcon[f.kind]||'file')}<span>${esc(title)}${long&&title!==f.name?'<small>'+esc(f.name)+'</small>':''}</span>
    ${long?'<small>'+esc(f.version)+'</small>':''}</button>`;
}
function documents(files,selected){
  return [...files].sort(fileOrder).map(f=>documentButton(f,selected,files.some(g=>g!==f&&docTitle(g,true)===docTitle(f,true)))).join('');
}
function routePanel(ctx,p,set,selected,setupDetails){
  const {d}=ctx,v=set.route;
  const used=new Set(set.steps.flatMap(step=>step.files)).size;
  return heading('共用资料',set.common.length+' 份')+
    (set.common.length?`<div class="pa-common">${documents(set.common,selected)}</div>`:hint(v.restrictedFiles?'暂无可见的共用资料。':'未关联共用资料。'))+
    heading('工序资料',set.steps.length+' 道工序 · '+used+' 份')+
    set.steps.map(({op,files,code})=>{
      const st=lookup(d.stations,op.stationId);
      const needs=op.requiredTypes||[];
      const resource=op.requirements.map(r=>row(r.code,r.quantity+' '+(lookup(d.resources,r.resourceId)?.unit||'')+(r.perPiece?' / 件':' / 批'))).join('');
      const setup=setupDetails(ctx,p,op);
      const archive=!set.lot&&v.state==='published'&&canForSteps(ctx,v.operations,'products.edit');
      const more=resource||needs.length||setup||archive||op.reuseNote;
      const noProgram=st?.type==='qc'&&!needs.includes('program')&&!files.some(f=>f.kind==='program')&&!v.restrictedFiles;
      return `<section class="pa-op" data-current="${files.some(f=>f.id===selected?.id)}">
        <b>${esc(code)}</b><div><div class="pa-label"><strong>${esc(op.name)}</strong><small>${esc(st?.code||op.stationCode)}</small></div>
        <div class="pa-chips">${documents(files,selected)}${noProgram?'<small>无需程序</small>':!files.length?'<small>暂无可见工序附件</small>':''}</div>
        ${more?`<details data-op-id="${esc(op.id)}"><summary>工位与资源${icon('chevron')}</summary>
           ${row('工位',st?.name||op.stationCode)}${resource}${needs.length?row('必备资料',needs.map(k=>fileTypes[k]).join('、')):''}
           ${op.reuseNote?row('沿用依据',op.reuseNote):''}${setup}${archive?link('setup.archive','归档装夹输入',v.id,op.id):''}</details>`:''}</div></section>`;
    }).join('');
}
const refLabels={current:'新批可用',history:'历史用版',pending:'技术准备'};
function listSelection(files,refs,a,all,ready){
  const labels=Object.entries(fileTypes).filter(([kind])=>files.some(f=>f.kind===kind));
  const kind=labels.some(([key])=>key===a.kind)?a.kind:'';
  const filter=all?a.filter||'all':'all';
  const options=[['all','全部原件'],...Object.entries(refLabels),['loose','待整理'],['linked','已引用']];
  const query=all?a.query||'':'';
  const filtered=files.filter(f=>{
    const uses=refs.get(f.id);
    return (!kind||kind===f.kind)&&matchesReference(filter,uses,ready)&&(!query||
      match(query,f.name,docTitle(f),f.version,...(uses||[]).map(x=>x.scope+' '+x.v.version)));
  });
  return {labels,kind,filter,options,ready,query,filtered:filtered.sort((a,b)=>types.indexOf(a.kind)-types.indexOf(b.kind)||
    Number(matchesReference('current',refs.get(b.id),ready))-Number(matchesReference('current',refs.get(a.id),ready))||fileOrder(a,b))};
}
function fileList({labels,kind,filter,options,ready,query,filtered},selected,refs,all){
  return `<div class="pa-filters"><select aria-label="文件类型" data-arc-filter="kind">${listOptions([['','全部类型'],...labels],kind)}</select>
    ${all?`<select aria-label="引用状态" data-arc-filter="filter">${listOptions(options,filter)}</select>`:''}
    <small>${filtered.length} 份</small>
    ${all?`<label class="fx-find">${icon('search')}<input type="search" data-arc-query autocomplete="off" aria-label="检索档案原件" placeholder="文件名、版次、工序或程序号" value="${esc(query)}"></label>`:''}</div>
    <div class="pa-index">${filtered.map(f=>`<div>${documentButton(f,selected,true)}
      <small>${esc(refs.get(f.id)?.map(x=>(all?refLabels[referenceState(x.v,ready)]+' · 工艺 '+x.v.version+' · ':'')+x.scope).join('，')||'待整理 · 尚无可见引用')}</small></div>`).join('')||hint('当前条件下没有可见文件。')}</div>`;
}
// The image is an authorized sibling, never a render of the engineering original.
// A locked package may use an older picture even when the catalog cover has changed.
export function stepReference(ctx,p,f,files,drawing){
  if(f.kind!=='part'||!/\.(step|stp)$/i.test(f.name))return '';
  const image=(!drawing||drawing===f.version)&&files.find(file=>
    file.kind==='image'&&file.version===f.version&&canPreview(ctx,file)&&
    p.files.some(visible=>visible.id===file.id&&visible.version===f.version&&visible.kind==='image'));
  const info=['STEP',p.drawingNo?'图号 '+p.drawingNo:'图号未登记','文件版次 '+f.version,formatSize(f.size)];
  return `<div class="pa-model-reference">
    <strong>${esc(info.join(' · '))}</strong>
    ${image?`<div class="pa-paper" data-arc-preview="${esc(image.id)}" aria-live="polite"></div>
      <small>同版产品图 · ${esc(image.name)}，仅供辨认外形。</small>`:
      `<div class="pa-blank">${icon('product')}<small>暂无可查看的同版产品图</small></div>`}
    <small>${ctx.can('documents.download')?'下载的是所选 STEP 原件，请用工程软件核对尺寸。':'当前权限仅可查看资料信息。'}</small>
  </div>`;
}

function viewer(ctx,f,refs,all,p,files,drawing){
  if(!f)return `<section class="pa-view pa-blank">${icon('folder')}${hint('暂无可预览的文件')}</section>`;
  const {can}=ctx;
  const viewable=canPreview(ctx,f);
  const download=can('documents.download');
  const used=refs.get(f.id)||[];
  const canSet=all&&p.active&&can('changes.manage')&&f.kind==='drawing'&&p.currentDrawing!==f.version;
  const source=(f.kind==='program'?'加工程序 · ':'')+docTitle(f);
  const receipt=f.kind==='drawing'&&ctx.d.receipts?.find(r=>r.state==='filed'&&r.events.at(-1)?.fileId===f.id);
  const origin=receipt?'客户来图 · '+receipt.drawingNo+' · 收图版次 '+receipt.file.version:'产品归档';
  const detail=`<details class="pa-detail"><summary>文件信息${icon('chevron')}</summary>${row('原始文件名',f.name)}${row('来源',origin)}${receipt?row('归档依据',receipt.events.at(-1).note):''}${row('文件版次',f.version)}
    ${row('文件大小',formatSize(f.size))}${f.registered?row('上传时间',when(f.registered)):''}${row('SHA-256',f.sha256)}</details>`;
  const fallback=`<div class="pa-blank">${icon(fileIcon[f.kind]||'file')}<b>${esc(fileTypes[f.kind])}</b>
    ${hint(!can('engineering.read')||!can('documents.read')?'当前权限仅可查看资料信息。':download?'此格式可下载原件查看。':'此格式暂无在线预览。')}</div>`;
  return `<section class="pa-view" aria-label="文件预览">
    <div class="pa-view-head"><div><div class="fx-actions"><h2>${esc(source)}</h2>${tag('文件版次 '+f.version,'info')}</div>
      <small>${esc(f.name)} · ${formatSize(f.size)}</small></div>
      ${bar(viewable&&btn('preview-file','放大',f.id,'expand'),download&&btn('download','下载',f.id,'download','ui-secondary',f.name))}</div>
    ${f.kind==='program'?`<div class="pa-nc">${icon('program')}仅供技术核对，预览和下载不代表程序已交接。</div>`:''}
    ${viewable?`<div class="pa-paper" data-arc-preview="${esc(f.id)}" aria-live="polite">${hint('正在读取原件…')}</div>`:stepReference(ctx,p,f,files,drawing)||fallback}
    <div class="pa-foot">${detail}${all&&f.kind==='drawing'&&p.currentDrawing===f.version?tag('新批适用图版','ok'):''}
    ${all&&p.active&&can('drawings.receive')&&(f.kind==='drawing'||can('products.edit'))?link('file.upload','上传新版',p.id,f.id):''}
     ${canSet?link('drawing.effect','设为新批适用图版',f.id,f.version):''}
    ${used.length?`<div class="pa-used">${used.map(x=>all?link('arc-version',x.v.version+' · '+x.scope,x.v.id,f.id):
      esc(x.scope+(x.op?' · '+(lookup(ctx.d.stations,x.op.stationId)?.code||''):''))).join('　')}</div>`:tag('无可见引用')}</div>
  </section>`;
}
function production(ctx,p,a,set,setupDetails){
  const v=set.route,all=a.mode==='all',list=all||a.mode==='type';
  const {can}=ctx;
  const some=set.versions[0];
  const choiceLost=set.choice&&!v;
  if(!v&&!all){
    const multi=set.ready.length>1;
    const pending=set.versions.filter(item=>['draft','submitted','approved','returned'].includes(item.state));
    return `<div class="pa-empty"><div>${icon('process')}<h2>${choiceLost?'此前选择的资料已变更或不在授权范围':multi?'请选择一套新批适用工艺':'暂无可用于新批的工艺'}</h2>
      ${choiceLost?hint('为避免混用版本，请重新选择查看依据。'):multi?hint('按工位和工序选取方案，每次只查看一套资料。'):
        hint(p.active?'可在文件管理中查阅已上传的原件。':'产品已停用，仅可查阅历史资料。')}
      ${multi&&!choiceLost?set.ready.map(r=>group('图纸 '+r.drawing+' · 工艺 '+r.version,r.operations.map(op=>op.stationCode||lookup(ctx.d.stations,op.stationId)?.code).join(' → '),
        link('arc-new','查看方案',r.id),'')).join(''):''}
      ${!choiceLost&&!multi?pending.map(r=>group('工艺 '+r.version,'图纸 '+r.drawing,stateTag(r.state),bar(link('arc-version','查阅资料',r.id)))).join(''):''}
      ${bar(choiceLost&&link('arc-new','重新选择'),!choiceLost&&!multi&&some&&link('book-tab','查看版本与变更','change'),
        !choiceLost&&!multi&&p.active&&can('products.edit')&&!some&&primary('version.new','配置工艺',p.id))}
    </div></div>`;
  }
  const files=all?p.files:set.files;
  const refs=fileUsage(all?set.versions:[v]);
  const index=list?listSelection(files,refs,a,all,set.ready):null;
  const selected=list?lookup(index.filtered,a.file)||lookup(index.filtered,firstFile(set)?.id)||index.filtered[0]:lookup(files,a.file)||firstFile(set);
  return (all?`<div class="pa-notice">${tag('全部版本','info')}上传的原件经工艺引用、审核发布后随工序使用。${can('versions.read')&&files.some(f=>!refs.has(f.id))?tag(files.filter(f=>!refs.has(f.id)).length+' 份无可见引用','warn'):''}</div>`:badges(set,p))+
    `<div class="pa-split"><div class="pa-library">
      ${all?heading('文件管理',files.length+' 份原件'):`<div class="pa-modes">${action('steps','按工序','process',!list)}${action('type','按类型','layers',list)}</div>`}
      ${list?fileList(index,selected,refs,all):routePanel(ctx,p,set,selected,setupDetails)}
    </div>${viewer(ctx,selected,refs,all,p,files,all?'':v.drawing)}</div>`;
}

export function archiveView(ctx,p,{setupDetails,versionActions},pages){
  const {s,d,can}=ctx,a=archiveState(s,p);
  const set=archiveBasis(d,p,a.basis);
  const tab=['change','orders'].includes(s.sub)?s.sub:'production';
  const main=tab==='production',all=main&&a.mode==='all';
  const v=set.route;
  const edit=main&&!all&&v&&!v.restrictedFiles&&!set.lot&&p.active&&canForSteps(ctx,v.operations,'products.edit');
  const controls=all?bar(link('arc-mode','返回生产资料','steps'),p.active&&can('drawings.receive')&&primary('file.upload','上传原件',p.id,'upload')):
    main?bar(btn('arc-mode','文件管理','all','folder'),edit&&(
      ['draft','returned'].includes(v.state)?primary('version.save','编辑草稿',v.id,'edit'):
      primary('version.copy','复制为新版',v.id,'copy'))):
    tab==='change'?bar(can('products.edit')&&p.active&&btn('version.new','新建工艺方案',p.id,'plus'),
      can('versions.read')&&link('open-book','工艺审批','approval')):
    bar(p.active&&can('orders.plan')&&ctx.p.stationIds===null&&primary('order.create','按产品开单',p.id,'plus','product'));
  const back=!s.bookBack&&s.origin;
  const tabs=[['production','生产资料'],['change','版本与变更'],...(can('orders.detail')?[['orders','使用记录']]:[])];
  return {body:`<div class="fx-book pa-root">
    <div class="pa-crumb">${btn(back?'business-back':'book-close',back?'返回'+back.label:s.bookBack?.full?'返回上级':'返回产品库','','undo','ui-link')}
    <span>产品档案</span></div>
    <div class="pa-shell">
      <div class="pa-top">
       <div class="pa-part">${thumb(p)}<div><h1>${esc(p.name)} <small>${esc(p.code)}</small>${!p.active?tag('已停用'):''}</h1>
       <div>${esc([p.customer,'客户图号 '+p.drawingNo,p.material].filter(Boolean).join(' · '))}</div></div></div>
       ${main&&!all?reference(set):tag(all?'全部原件':'所有版本')}
       ${identity(ctx,p,a)}
      </div>
      <nav class="fx-book-tabs" aria-label="产品档案">${tabs.map(([key,name])=>`<button data-do="book-tab" data-id="${key}" aria-pressed="${key===tab}">${name}</button>`).join('')}${controls}</nav>
      <div class="fx-book-page" data-section="${tab}">${main?production(ctx,p,a,set,setupDetails):pages[tab](set,versionActions)}</div>
    </div>
  </div>`};
}
