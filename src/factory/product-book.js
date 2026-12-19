import {canForSteps} from './areas.js';
import {bar,btn,data,esc,fields,fileInput,filesHtml,fileTypes,listOptions,filter,find,group,hint,input,items,link,lookup,match,note,primary,row,select,stateTag,tag,tools,when} from './ui.js';
import {book,grid,panel,strip} from './book.js';
import {productFiles} from './product-files.js';
import {categoryName} from './product-directory.js';
import {star} from './product-catalog.js';
import {balance,orderLines,versionImpact} from './order-book.js';

export const decisions={submit:'提交审核',sign:'质量会签',approve:'审核通过',return:'退回修改',publish:'发布',archive:'停用',draft:'保存草稿'};
const receiptStates={pending:'待归档',conflict:'同版待核对',filed:'已归档',rejected:'已退回'};
const matches=(d,r)=>d.products.filter(p=>p.active&&p.customer===r.customer&&p.drawingNo===r.drawingNo);
export function receiptBook(ctx){
  const {d,s,can}=ctx;
  const pending=r=>['pending','conflict'].includes(r.state);
  const receipts=d.receipts.filter(r=>match(s.q,r.customer,r.drawingNo,r.file.version,r.file.name,r.file.sha256)&&
    (!s.filter?pending(r):s.filter==='all'||s.filter===r.state));
  const cards=receipts.map(r=>{
    const conflict=r.state==='conflict';
    const choices=matches(d,r);
    const decision=r.events.at(-1);
    const comparisons=[...d.receipts.filter(other=>other!==r&&other.customer===r.customer&&other.drawingNo===r.drawingNo&&other.state!=='rejected').map(other=>other.file),
      ...choices.flatMap(p=>p.files.filter(f=>f.kind==='drawing'))].filter(f=>f.version===r.file.version&&f.sha256!==r.file.sha256);
    return panel('drawing',r.drawingNo+' · '+r.file.version,
      row('客户',r.customer)+row('接收人',r.events[0].actor+' · '+when(r.events[0].at))+
      (r.events[0].note?hint(r.events[0].note):'')+filesHtml(ctx,[r.file])+row('SHA-256',r.file.sha256)+
      (comparisons.length&&pending(r)?hint('同图号、同版次存在不同内容。请比对原件，向客户核实并填写确认后的版次。')+
        filesHtml(ctx,[...new Map(comparisons.map(f=>[f.id,f])).values()]):'')+
      (pending(r)?(choices.length?hint('匹配产品 · '+choices.map(p=>p.code).join('、')):hint('无匹配产品，请先按客户和图号建档。'))+
        bar(can('drawings.receive')&&btn('drawing.decide','退回来图',r.id,'undo','ui-secondary','reject'),
          choices.length&&can('drawings.receive')&&primary('drawing.decide','确认归档',r.id,'check','file'),
          !choices.length&&can('products.edit')&&primary('product.from-drawing','按来图建档',r.id)):
        row('处理记录',decision.actor+' · '+when(decision.at))+hint(decision.note)+
        (decision.productId?row('归档版次',decision.version)+bar(link('product-book','查看产品档案',decision.productId)):'')),
      tag(receiptStates[r.state],conflict?'danger':pending(r)?'warn':'neutral'));
  });
  return book(s,'drawing','来图收件箱',d.receipts.filter(pending).length+' 份待处理 · 原件按客户、图号和版次管理',
    bar(can('drawings.receive')&&primary('drawing.upload','接收来图')),[
      ['receipts','来图',()=>tools(find(s.q,'搜索客户、图号、文件或校验值'),filter('来图状态',[['','待处理'],...Object.entries(receiptStates),['all','全部来图']],s.filter))+
        (cards.length?grid(...cards):hint('当前范围暂无来图。'))]]);
}
export function drawingForm({d},kind,id,extra){
  if(kind==='drawing.upload')return fields('接收客户来图',kind,
    input('customer','客户')+input('drawingNo','客户图号')+input('version','收到的图纸版次','','text','required maxlength="40"')+
    fileInput()+note('来源 / 收件说明')+hint('无需预建订单。确认归档后，图纸才会进入产品资料。'),'','接收原件');
  if(kind==='drawing.decide'){
    const r=lookup(d.receipts,id);
    const file=extra==='file';
    return fields(file?'确认图纸归档':'退回来图',kind,hint(r.customer+' · '+r.drawingNo+' · '+r.file.name)+
      (file?select('productId','匹配产品',items(matches(d,r)))+input('version','确认版次',r.state==='conflict'?'':r.file.version,'text','required maxlength="40"')+
        hint('已有版次不能覆盖。新资料仅归档，切换适用图版需要另行确认。'):'')+note(file?'核对依据':'退回原因',true),id,file?'归档':'确认退回',form=>({...data(form),action:extra}));
  }
  if(kind==='drawing.effect')return fields('确定新批次适用图版',kind,
    hint('选用图版 '+extra+' 后，新批次只能使用关联这份图纸的已发布版本。已下达批次仍锁定原版，请逐批核对。')+
    input('note','变更依据','','text','required maxlength="120"',true),id,'确认适用图版');
}
export function diffVersions(d,old,current){
  const rows=[];
  const compare=(name,before,after)=>{
    if(before!==after)rows.push([name,before||'—',after||'—']);
  };
  const files=ids=>ids?.map(id=>lookup(d.products,current.productId)?.files.find(f=>f.id===id))
    .filter(Boolean).map(f=>f.name+' '+f.version+' · '+f.sha256.slice(0,8)).sort().join('、');
  const need=op=>op?.requirements.map(r=>r.code+' × '+r.quantity+(r.perPiece?' / 件':' / 批')).sort().join('、');
  compare('图纸版次',old.drawing,current.drawing);
  compare('质量会签',old.requiresSign?'需要':'无需',current.requiresSign?'需要':'无需');
  compare('共用资料',files(old.commonFileIds),files(current.commonFileIds));
  for(let i=0;i<Math.max(old.operations.length,current.operations.length);i++){
    const a=old.operations[i],b=current.operations[i],label=String(i+1).padStart(2,'0')+' · ';
    compare(label+'工序',a?.name,b?.name);
    compare(label+'工位',lookup(d.stations,a?.stationId)?.code,lookup(d.stations,b?.stationId)?.code);
    compare(label+'资源',need(a),need(b));
    compare(label+'资料',files(a?.fileIds),files(b?.fileIds));
    compare(label+'必备资料',a?.requiredTypes?.map(k=>fileTypes[k]).join('、'),b?.requiredTypes?.map(k=>fileTypes[k]).join('、'));
  }
  return rows;
}
function comparison(ctx,versions,to){
  const {s,d}=ctx;
  const current=to||lookup(versions,s.compareTo)||versions[0];
  const others=versions.filter(v=>v!==current);
  const old=lookup(others,s.compareFrom)||others.find(v=>v.state==='published')||others[0];
  if(!old||!current)return hint('至少需要两个可见工艺版本才能对比。');
  const pick=(key,label,list,value)=>`<label>${label}<select data-compare="${key}">${listOptions(items(list,v=>v.version+' · 图版 '+v.drawing),value.id)}</select></label>`;
  const rows=diffVersions(d,old,current);
  return bar(pick('compareFrom','基准版本 ',others,old),to?tag('对比 '+current.version,'info'):pick('compareTo','对比版本 ',versions,current))+
    (old.restrictedFiles||current.restrictedFiles?hint('资料权限不完整，仅展示授权范围内差异。'):'')+
    (rows.length?rows.map(([name,a,b])=>group(name,'',tag('变更','warn'),row(old.version,a)+row(current.version,b))).join(''):hint('可见内容未发现差异。'));
}
function impact(ctx,p){
  const {d}=ctx;
  const {lots,unassigned}=versionImpact(d,p);
  const pending=unassigned.map(({order,line})=>group(order.orderNo,'未下达 '+balance(line)+' 件',tag('未锁版','info'),
    hint('下达时选择有效工艺版本。')+bar(link('open-order','订单详情',order.id)))).join('');
  const affected=lots.map(({order,line,b,started,mismatch,canChange})=>{
    const manage=canForSteps(ctx,b.tasks,'changes.manage');
    return group(order.orderNo+' · '+b.batchNo,'图版 '+(b.drawing||'—')+' · 工艺 '+(b.packageCode||'—'),
      tag(b.technicalHold?'技术暂停':mismatch?'待核对旧版':started?'已投入':'未投入',b.technicalHold?'danger':mismatch?'warn':'neutral'),
      row('未交数量',b.quantity-b.shipped+' 件')+(b.technicalHold?hint(b.technicalHold):'')+
      (b.records.find(e=>e.kind.startsWith('technical.'))?hint('最近处理 · '+b.records.find(e=>e.kind.startsWith('technical.')).note):'')+
      bar(link('open-order','订单详情',order.id),manage&&canChange&&link('batch.change','切换工艺版本',b.id,line.id),
        manage&&!b.technicalHold&&link('batch.technical','维持原版',b.id,'retain'),
        manage&&link('batch.technical',b.technicalHold?'解除技术暂停':'技术暂停',b.id,b.technicalHold?'release':'hold')));
  });
  return pending+affected.join('')||hint('当前授权范围没有未交完的关联订单。');
}
export function productBook(ctx,p,versions,versionCard){
  const {d,s,can}=ctx;
  const routes=versions.filter(v=>v.productId===p.id).sort((a,b)=>b.decisions.at(-1).at.localeCompare(a.decisions.at(-1).at)||b.version.localeCompare(a.version,undefined,{numeric:true}));
  const orders=orderLines(d,p);
  const base=lookup(d.products,p.derivedFrom);
  const templates=versions.filter(v=>v.productId===base?.id&&canForSteps(ctx,v.operations,'products.edit')&&v.state==='published'&&!v.restrictedFiles);
  const {current,others}=productFiles(p,routes);
  const files=kind=>[...current,...others].filter(f=>kind==='program'?f.kind===kind:f.kind!=='program');
  const upload=p.active&&can('drawings.receive')&&btn('file.upload','上传文件',p.id,'plus');
  const card=v=>versionCard(ctx,v);
  const overview=()=>panel('product','产品信息',strip(['客户',p.customer],['客户图号',p.drawingNo],['客户零件号',p.partNo],['适用图版',p.currentDrawing||'按已发布工艺'],['材料',p.material],['主分类',categoryName(d.productCategories,p)],['业务标记',p.tags?.join('、')||'—'])+
    bar(star(p),tag(p.active?'启用':'停用',p.active?'ok':'neutral'),base&&link('product-book','来源 · '+base.code,base.id),can('products.edit')&&link('product.copy','派生新产品',p.id)))+
    grid(panel('process','工艺准备',routes.map(v=>group(v.version,'图版 '+v.drawing,stateTag(v.state),row('工序',v.operations.length+' 道')+
      row('适用新批次',v.effective?'是':'否'))).join('')||hint('暂无可见工艺版本。'),link('book-tab','查看工艺','route')),
      panel('drawing','技术资料',strip(['图纸与文件',files('other').length+' 份'],['程序',files('program').length+' 份'])+bar(link('book-tab','查看资料','docs'),link('book-tab','查看程序','programs'))));
  const docs=()=>panel('drawing','图纸与技术资料',files('other').map(f=>filesHtml(ctx,[f])+bar(
    f.kind==='drawing'&&p.currentDrawing===f.version&&tag('新批适用','ok'),
    f.kind==='drawing'&&p.active&&can('changes.manage')&&p.currentDrawing!==f.version&&link('drawing.effect','设为新批适用图版',f.id,f.version))
    ).join('')||hint('暂无可见资料。'),upload||'')+
    panel('history','来图确认记录',(d.receipts||[]).filter(r=>r.events.at(-1).productId===p.id).map(r=>{
      const e=r.events.at(-1);
      return group(r.file.name,r.file.version+' → '+e.version,tag(e.actor),hint(e.note)+row('归档时间',when(e.at)));
    }).join('')||hint('暂无来图收件记录。'));
  const programs=()=>panel('process','加工程序',files('program').map(f=>{
    const links=routes.flatMap(v=>v.operations.filter(op=>op.fileIds?.includes(f.id)).map(op=>v.version+' · '+op.name+' · '+lookup(d.stations,op.stationId)?.code));
    return filesHtml(ctx,[f])+row('工艺 / 工序',links.join('，')||'未指定适用工序')+row('SHA-256',f.sha256);
  }).join('')||hint('暂无可见程序。'),can('products.edit')&&upload||'');
  const route=()=>panel('process','工艺与工序',(base&&can('products.edit')?bar(...templates.map(v=>btn('version.reuse','沿用 '+base.code+' · '+v.version+' 路线',v.id,'process','ui-secondary',p.id))):'')+
    (routes.map(card).join('')||hint('暂无可见工艺版本。')));
  const review=()=>panel('history','审核与发布',routes.flatMap(v=>v.decisions.map(e=>({...e,version:v.version}))).sort((a,b)=>b.at.localeCompare(a.at)).map(e=>
    group(e.version+' · '+decisions[e.action],e.actor+' · '+when(e.at),'',e.note?hint(e.note):'')).join('')||hint('暂无审核记录。'),
    btn('open-book','工艺审批','approval','clipboard'));
  const family=()=>{
    const all=p.family||[p],children=new Map();
    for(const item of all){
      const key=item.derivedFrom||'';
      if(!children.has(key))children.set(key,[]);
      children.get(key).push(item);
    }
    const tree=(key,level=0)=>(children.get(key)||[]).map(item=>
      `<div class="pc-relative" data-current="${item.id===p.id}" style="--indent:${Math.min(6,level)}">
        ${level?'<span>↳</span>':''}${item.id===p.id?'<b>'+esc(item.code)+'</b>':link('product-book',item.code,item.id)}
        <span>${esc(item.name)} · ${esc(item.customer)}</span>${item.id===p.id?tag('当前产品','info'):!item.active?tag('停用'):''}
      </div>`+tree(item.id,level+1)).join('');
    return panel('layers','派生关系',tree('')+(all.length===1?hint('尚无来源或派生产品。'):hint('派生产品分别管理图纸、工艺和订单。')),
      can('products.edit')?btn('product.copy','派生新产品',p.id,'plus'):'');
  };
  const linked=()=>panel('clipboard','关联订单',orders.map(({order,line})=>group(order.orderNo,order.customer.name+' · 交期 '+order.due,link('open-order','查看订单',order.id),
    row('合格 / 数量',line.good+' / '+line.quantity)+row('批次',line.batches.map(b=>b.batchNo).join(' · ')||'尚未下达'))).join('')||hint('暂无可见的关联订单。'),
    (p.active&&can('orders.plan')&&ctx.p.stationIds===null&&btn('order.create','按产品开单',p.id,'plus','ui-primary','product'))||'');
  return book(s,'product',p.name,p.code+' · '+p.customer+' · '+p.drawingNo,bar(can('products.edit')&&btn('product.save','编辑档案',p.id,'edit'),
    p.active&&can('products.edit')&&primary('version.new','编制工艺',p.id)),[
    ['overview','产品概览',overview],['docs','图纸与技术资料',docs],['route','工艺与工序',route],['programs','加工程序',programs],
    ['change','版本与变更',()=>grid(panel('process','工艺版本对比',comparison(ctx,routes)),panel('layers','换版影响与处置',impact(ctx,p)))],
    ['review','审核与发布',review],['orders','关联订单',linked],['family','派生关系',family]]);
}
export function approvalBook(ctx,versions,versionCard){
  const {s,d}=ctx;
  const queue=key=>versions.filter(v=>key==='all'||key==='pending'&&['submitted','approved','returned'].includes(v.state)||key===v.state);
  const body=key=>{
    const choices=queue(key).filter(v=>match(s.q,v.productName,lookup(d.products,v.productId)?.code,v.version,v.drawing));
    const v=lookup(choices,s.reviewId)||choices[0];
    return tools(find(s.q,'搜索产品、图版或工艺版本'))+(v?`<div class="fx-approval">
      <div class="fx-queue">${choices.map(item=>`<button data-do="review-version" data-id="${esc(item.id)}" aria-pressed="${v.id===item.id}">
        <b>${esc(item.productName)}</b>${stateTag(item.state)}<small>${esc(lookup(d.products,item.productId)?.code)} · 工艺 ${esc(item.version)} · 图版 ${esc(item.drawing)}</small></button>`).join('')}</div>
      <div>${panel('product',v.productName,versionCard(ctx,v),link('product-book','产品档案',v.productId))+
        panel('process','版本差异',comparison(ctx,versions.filter(a=>a.productId===v.productId),v))+
        panel('layers','未交批次',impact(ctx,lookup(d.products,v.productId)))}</div></div>`:hint('当前队列没有符合条件的工艺版本。'));
  };
  return book(s,'process','工艺审批工作台','按工艺版次查看图纸、工序、资源和发布影响','',
    [['pending','待处理'],['submitted','待审核'],['approved','待发布'],['returned','已退回'],['all','全部版本']].map(([key,name])=>[key,name+' '+queue(key).length,()=>body(key)]));
}
