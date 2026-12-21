import {planSummary,planText} from './inspection.js';
import {canForSteps} from './areas.js';
import {bar,btn,data,esc,fields,fileInput,filesHtml,fileTypes,listOptions,filter,find,group,hint,input,items,link,lookup,match,note,primary,row,select,stateTag,tag,tools,when} from './ui.js';
import {book,grid,pagedPanels,panel,strip} from './book.js';
import {pageOf} from './list-pages.js';
import {archiveView} from './archive-view.js';
import {lockedRoute,opCode,requiredGaps,scopeFiles} from './archive-data.js';
import {lotProgress,stationPanel} from './program-history.js';
import {canPreview} from './preview.js';
import {balance,orderLines,versionImpact} from './order-book.js';

export const decisions={submit:'提交审核',sign:'质量会签',approve:'审核通过',return:'退回修改',publish:'发布',archive:'停用',draft:'保存草稿'};
const receiptStates={pending:'待归档',conflict:'同版待核对',filed:'已归档',rejected:'已退回'};
const matches=(d,r)=>d.products.filter(p=>p.active&&p.customer===r.customer&&p.drawingNo===r.drawingNo);
export function receiptBook(ctx){
  const {d,s,can}=ctx;
  const pending=r=>['pending','conflict'].includes(r.state);
  const receipts=d.receipts.filter(r=>match(s.q,r.customer,r.drawingNo,r.file.version,r.file.name,r.file.sha256)&&
    (!s.filter?pending(r):s.filter==='all'||s.filter===r.state));
  const card=r=>{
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
  };
  return book(s,'drawing','来图收件箱',d.receipts.filter(pending).length+' 份待处理 · 原件按客户、图号和版次管理',
    bar(can('drawings.receive')&&primary('drawing.upload','接收来图')),[
      ['receipts','来图',()=>pagedPanels(ctx,receipts,card,hint('当前范围暂无来图。'),tools(find(s.q,'搜索客户、图号、文件或校验值'),filter('来图状态',[['','待处理'],...Object.entries(receiptStates),['all','全部来图']],s.filter)))]]);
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
  if(kind==='drawing.effect'){
    const p=d.products.find(item=>item.files?.some(f=>f.id===id));
    const available=(d.versions||[]).filter(v=>v.productId===p?.id&&v.state==='published'&&v.drawing===extra&&v.files.some(f=>f.id===id));
    const {lots}=versionImpact(d,p);
    return fields('确定新批次适用图版',kind,
    row('现行图版',p.currentDrawing||'按已发布工艺')+row('选用后可见的可用工艺',available.map(v=>v.version).join('、')||'暂无')+
    (!available.length?hint('当前范围内尚无关联此图的已发布工艺。切换后请先完成工艺发布，再下达新批。'):'')+
    (lots.length?hint('有 '+lots.length+' 个未交完批次需要核对。'):'')+
    hint('选用图版 '+extra+' 后，新批次只能使用关联这份图纸的已发布版本。已下达批次仍锁定原版，请逐批核对。')+
    input('note','变更依据','','text','required maxlength="120"',true),id,'确认适用图版');
  }
}
export function diffVersions(d,old,current){
  const rows=[];
  const compare=(name,before,after)=>{
    if(before!==after)rows.push([name,before||'—',after||'—']);
  };
  const docs=new Map((lookup(d.products,current.productId)?.files||[]).map(f=>[f.id,f]));
  function changes(name,left=[],right=[]){
    const side=(ids,other)=>ids.filter(id=>!other.includes(id)).map(id=>docs.get(id)).filter(Boolean)
      .map(f=>f.name+' '+f.version+' · '+f.sha256.slice(0,8)).sort().join('、');
    const removed=side(left,right),added=side(right,left);
    if(removed||added)rows.push([name+(removed&&added?'变更':removed?'取消引用':'新增'),removed||'—',added||'—']);
  }
  const need=op=>(op?.requirements||[]).map(r=>r.code+' × '+r.quantity+(r.perPiece?' / 件':' / 批')).sort().join('、');
  const required=op=>(op?.requiredTypes||[]).map(k=>fileTypes[k]).sort().join('、');
  compare('图纸版次',old.drawing,current.drawing);
  compare('检验与复核',planText(old.inspection)||'未设置',planText(current.inspection)||'未设置');
  compare('质量会签',old.requiresSign?'需要':'无需',current.requiresSign?'需要':'无需');
  changes('共用资料',old.commonFileIds,current.commonFileIds);
  const byCode=v=>new Map(v.operations.map((o,i)=>[opCode(o,i).toUpperCase(),{o,i}]));
  const left=byCode(old),right=byCode(current);
  const before=[...left.keys()].filter(k=>right.has(k)),after=[...right.keys()].filter(k=>left.has(k));
  for(const code of new Set([...left.keys(),...right.keys()])){
    const a=left.get(code)?.o,b=right.get(code)?.o,label=code+' · ';
    if(a&&b&&before.indexOf(code)!==after.indexOf(code))compare(label+'顺序',String(left.get(code).i+1),String(right.get(code).i+1));
    compare(label+'工序',a?.name,b?.name);
    compare(label+'工位',lookup(d.stations,a?.stationId)?.code,lookup(d.stations,b?.stationId)?.code);
    compare(label+'资源',need(a),need(b));
    changes(label+'资料',a?.fileIds,b?.fileIds);
    compare(label+'沿用依据',a?.reuseNote||'',b?.reuseNote||'');
    compare(label+'必备资料',required(a),required(b));
  }
  return rows;
}
function originalComparison(ctx,p,old,current){
  if(!p||old.restrictedFiles||current.restrictedFiles)return '';
  const [a,b]=[old,current].map(v=>scopeFiles(p,v));
  const pair=(title,docs,steps=[])=>{
    if(!docs.every(f=>f&&canPreview(ctx,f))||docs[0].id===docs[1].id)return '';
    return `<details class="pa-versus"><summary>${esc(title)}</summary><div>${docs.map((f,i)=>{
      const station=lookup(ctx.d.stations,steps[i]?.op.stationId);
      const caption=['工艺 '+[old,current][i].version,station?.code,'文件 '+f.version].filter(Boolean).join(' · ');
      return `<div><b>${esc(caption)}</b>${link('preview-file',f.name,f.id)}
        <div class="pa-paper" data-arc-preview="${esc(f.id)}"></div></div>`;
    }).join('')}</div></details>`;
  };
  // Never guess which of several NC originals is the other side of a change.
  const nc=step=>step.files.filter(f=>f.kind==='program');
  const programs=a.steps.map(left=>{
    const right=b.steps.find(step=>step.code.toUpperCase()===left.code.toUpperCase());
    if(!right)return '';
    const before=nc(left),after=nc(right);
    const removed=before.filter(f=>!after.includes(f)),added=after.filter(f=>!before.includes(f));
    return removed.length===1&&added.length===1?
      pair('并排核对 '+left.code+' 程序原件',[removed[0],added[0]],[left,right]):'';
  });
  return pair('并排核对图纸原件',[a.drawing,b.drawing])+programs.join('');
}
function comparison(ctx,versions,to){
  const {s,d}=ctx;
  const current=to||lookup(versions,s.compareTo)||versions[0];
  const others=versions.filter(v=>v!==current);
  const old=lookup(others,s.compareFrom)||others.find(v=>v.state==='published')||others[0];
  if(!old||!current)return hint('至少需要两个可见工艺版本才能对比。');
  const pick=(key,label,list,value)=>`<label>${label}<select data-compare="${key}">${listOptions(items(list,v=>v.version+' · 图版 '+v.drawing),value.id)}</select></label>`;
  const rows=diffVersions(d,old,current);
  const p=lookup(d.products,current.productId);
  const previews=originalComparison(ctx,p,old,current);
  const comment=current.decisions.filter(e=>e.action==='draft').at(-1)?.note;
  return bar(pick('compareFrom','基准版本 ',others,old),to?tag('对比 '+current.version,'info'):pick('compareTo','对比版本 ',versions,current))+
    (old.restrictedFiles||current.restrictedFiles?hint('资料权限不完整，仅展示授权范围内差异。'):'')+
    (comment?row('变更说明',comment):'')+previews+(rows.length?`<div class="pa-diff"><strong>变更项</strong><strong>${esc(old.version)}</strong><strong>${esc(current.version)}</strong>${
      rows.map(([name,a,b])=>`<b>${esc(name)}</b><span>${esc(a)}</span><span>${esc(b)}</span>`).join('')}</div>`:hint('可见内容未发现差异。'));
}
function impact(ctx,p){
  const {d}=ctx;
  if(!ctx.can('orders.detail'))return hint('暂无订单明细查看权限。');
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
function history(ctx,p,set,versionActions){
  const {d,can}=ctx,{versions,ready,lots}=set;
  const base=lookup(d.products,p.derivedFrom);
  const templates=(d.versions||[]).filter(v=>v.productId===base?.id&&canForSteps(ctx,v.operations,'products.edit')&&v.state==='published'&&!v.restrictedFiles);
  const reusable=base&&p.active&&templates.length?bar(...templates.map(v=>btn('version.reuse','沿用 '+base.code+' · '+v.version+' 的工序',v.id,'process','ui-secondary',p.id))):'';
  const versionsHtml=versions.map(v=>{
    const {actions,unsigned}=versionActions(ctx,v);
    const used=lots.filter(({b})=>lockedRoute(versions,b)===v).length;
    const gaps=requiredGaps(v,p.files,versions);
    const last=v.decisions.at(-1);
    const note=v.decisions.filter(e=>e.action==='draft').at(-1)?.note;
    const tags=bar(stateTag(v.state),ready.includes(v)&&tag('新批可用','ok'),unsigned&&tag('待会签','warn'),
      used&&tag(used+' 个批次锁定','info'),v.restrictedFiles&&tag('部分资料未授权','warn'));
    return `<div class="pa-version" data-route-id="${esc(v.id)}">
      <div><strong>工艺 ${esc(v.version)}</strong><small>图纸 ${esc(v.drawing)} · ${v.operations.length} 道工序</small>${tags}</div>
      <div>${planSummary(v.inspection)}${note?hint(note):''}${gaps.map(hint).join('')}${v.legacyPrograms?hint('旧程序未指定工序，请复制新版逐道核对。'):''}
        <details><summary>${last?esc([decisions[last.action],last.actor,when(last.at)].join(' · ')):'审核记录'} · ${v.decisions.length} 条</summary>
        ${[...v.decisions].reverse().map(e=>row(decisions[e.action],[e.actor,when(e.at),e.note].filter(Boolean).join(' · '))).join('')}</details>
      </div>${bar(link('arc-version','查阅资料',v.id),...actions)}
    </div>`;
  }).join('');
  return `<div class="pa-tabs-page">${panel('process','工艺版本',reusable+(versionsHtml||hint('暂无可见工艺，可新建方案并引用已准备好的原件。')),
    tag(p.currentDrawing?'新批图版 '+p.currentDrawing:'按适用工艺确定图版','info'))}
    ${grid(panel('history','版本对比',comparison(ctx,versions)),panel('layers','换版影响与处置',impact(ctx,p)))}</div>`;
}
function usage(ctx,p,set){
  if(!ctx.can('orders.detail'))return hint('暂无订单明细查看权限。');
  const lines=orderLines(ctx.d,p),lots=set.lots;
  const planned=lines.filter(({order})=>order.state!=='draft');
  const unassigned=planned.reduce((n,{line})=>n+Math.max(0,balance(line)),0);
  const content=lines.map(({order,line})=>{
    const left=balance(line);
    const waiting=order.state==='draft'?'草稿 · 未锁版':left>0?left+' 件未下达 · 未锁版':'';
    const batches=line.batches.map(b=>{
      const v=lockedRoute(set.versions,b);
      return `<div class="pa-lot"><div><b>${esc(b.batchNo)}</b>${b.technicalHold?tag('技术暂停','danger'):''}
       <small>${esc(b.quantity)} 件 · 已交 ${esc(b.shipped)} 件</small></div>
       <div>图纸 ${esc(b.drawing||v?.drawing||'—')} / 工艺 ${esc(b.packageCode||v?.version||'—')}
         <small>${b.technicalHold?esc(b.technicalHold):!v?'资料不可见或锁定记录不完整':set.ready.includes(v)?'本批已锁定':'沿用历史版本'}</small></div>
       ${v?link('arc-lot','本批资料',b.id):''}</div>${lotProgress(ctx,p,b,v)}`;
    }).join('');
    return group(order.orderNo,order.customer.name+' · 交期 '+order.due+' · 本行 '+line.quantity+' 件',link('open-order','查看订单',order.id),
      (waiting?bar(tag(waiting,'info')):'')+batches);
  }).join('');
  return `<div class="pa-tabs-page">${strip(['关联订单',new Set(lines.map(x=>x.order.id)).size+' 单'],['已下达',lots.length+' 批'],['未下达',unassigned+' 件'],['技术暂停',lots.filter(x=>x.b.technicalHold).length+' 批'])}
    ${panel('clipboard','订单与批次',hint('按订单明细自动汇总。下达时锁定各批次的工艺和原件，后续发布新版不改变已下达批次。')+
       (content||hint('当前范围内暂无关联订单。')))}${stationPanel(ctx,lots)}</div>`;
}
export function productBook(ctx,p,controls){
  return archiveView(ctx,p,controls,{change:(set,actions)=>history(ctx,p,set,actions),orders:set=>usage(ctx,p,set)});
}
export function approvalBook(ctx,versions,versionCard){
  const {s,d}=ctx;
  const queue=key=>versions.filter(v=>key==='all'||key==='pending'&&['submitted','approved','returned'].includes(v.state)||key===v.state);
  const body=key=>{
    const choices=queue(key).filter(v=>match(s.q,v.productName,lookup(d.products,v.productId)?.code,v.version,v.drawing));
    const page=pageOf(ctx,choices,item=>item.id,{signature:JSON.stringify([s.q,key])});
    const v=lookup(page.items,s.reviewId)||page.items[0];
    return page.wrap(tools(find(s.q,'搜索产品、图版或工艺版本')),v?`<div class="fx-approval">
      <div class="fx-queue">${page.items.map(item=>`<button data-list-row data-do="review-version" data-id="${esc(item.id)}" aria-pressed="${v.id===item.id}">
        <b>${esc(item.productName)}</b>${stateTag(item.state)}<small>${esc(lookup(d.products,item.productId)?.code)} · 工艺 ${esc(item.version)} · 图版 ${esc(item.drawing)}</small></button>`).join('')}</div>
      <div>${panel('product',v.productName,versionCard(ctx,v),link('product-book','查阅该版资料',v.productId,'version:'+v.id))+
        panel('process','版本差异',comparison(ctx,versions.filter(a=>a.productId===v.productId),v))+
        panel('layers','未交批次',impact(ctx,lookup(d.products,v.productId)))}</div></div>`:'<div class="lp-items">'+hint('当前队列没有符合条件的工艺版本。')+'</div>');
  };
  return book(s,'process','工艺审批工作台','按工艺版次查看图纸、工序、资源和发布影响','',
    [['pending','待处理'],['submitted','待审核'],['approved','待发布'],['returned','已退回'],['all','全部版本']].map(([key,name])=>[key,name+' '+queue(key).length,()=>body(key)]));
}
