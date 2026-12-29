import {bar,btn,emptyState,esc,icon,link,listOptions,lookup,primary,tag,text,title,versionStates} from './ui.js';
import {canOrganize,categoryOptions,categoryPaths} from './product-directory.js';
import {viewSwitcher} from './list-pages.js';

export const productCards=s=>s.cards!==false;
export const catalogDefaults=()=>({q:'',category:'',customer:'',material:'',tag:'',operation:'',state:'all',view:'all',
  page:1,size:20,sort:'code',directory:'category',directoryQuery:'',collapsed:false,expanded:null,more:false,selected:[]});
export const queryKeys=['q','category','customer','material','state','view','tag','operation','page','size','sort','prefer','mode'];
export function productQuery(c){
  const params=new URLSearchParams();
  for(const key of queryKeys)if(c[key]&&!(c[key]==='all'&&['state','view'].includes(key)))params.set(key,String(c[key]).trim());
  return params.toString();
}
export function setFilter(c,key,value){
  c[key]=value;
  if(key!=='page')c.page=1;
  if(!['page','size','sort'].includes(key))c.selected=[];
}
export const filtered=c=>!!(c.q||c.category||c.customer||c.material||c.tag||c.operation||c.state!=='all'||c.view!=='all');
const pairs=list=>(list||[]).map(x=>[x,x]);
const toggle=(action,value,label,active)=>`<button type="button" data-do="pc-${action}" data-id="${esc(value)}" aria-pressed="${active}">${esc(label)}</button>`;
export const choose=(label,key,options,value,css='')=>`<select class="${css}" aria-label="${label}" data-pc-filter="${key}">${listOptions(options,value)}</select>`;
export function searchBox(c){
  return `<label class="fx-find">${icon('search')}<input type="search" data-pc-query autocomplete="off" maxlength="120" aria-label="搜索产品、编号、图号、零件号或客户" placeholder="产品、图号或料号" title="支持编号、名称、客户、图号、料号、材料、分类、标记和文件名，可用空格组合" value="${esc(c.q)}"></label>`;
}
export function categoryFilter(paths,c){
  return choose('零件分类','category',[['','全部分类'],...categoryOptions(paths),['unclassified','未分类']],c.category,'pc-category-filter');
}
function catalogTools(ctx,paths){
  const c=ctx.s.catalog,facets=c.result?.facets||{};
  const states=[['all','全部条件'],['active','已启用'],['inactive','已停用']];
  if(ctx.can('documents.read'))states.push(['incomplete','资料待完善']);
  if(ctx.can('versions.read'))states.push(['ready','有适用工艺'],['missing',ctx.p.stationIds===null?'无适用工艺':'无可见适用工艺'],['submitted','待审核'],['pending','工艺待处理']);
  const extra=c.tag||c.operation||c.sort!=='code';
  const customers=facets.customers?.map(a=>a.name)||[];
  const keep=(list=[],v)=>pairs(v&&!list.includes(v)?[v,...list]:list);
  return `<div class="pc-filters">
    ${searchBox(c)}${categoryFilter(paths,c)}
    ${choose('客户','customer',[['','全部客户'],...keep(customers,c.customer)],c.customer,'pc-customer-filter')}
    ${choose('材料','material',[['','全部材料'],...keep(facets.materials,c.material)],c.material)}
    ${choose('产品状态','state',states,c.state)}
    <button type="button" class="ui-secondary" aria-label="更多筛选" title="更多筛选" aria-expanded="${c.more}" data-do="pc-more" data-applied="${!!extra}">${icon('filter')}<span>更多</span></button>
    <button type="button" class="ui-link" data-do="pc-clear" ${filtered(c)?'':'disabled'}>清空筛选</button></div>
    ${c.more?`<div class="pc-filters pc-advanced">
      ${choose('业务标记','tag',[['','全部标记'],...keep(facets.tags,c.tag)],c.tag)}
      ${ctx.can('versions.read')?choose('工序','operation',[['','全部工序'],...keep(facets.operations,c.operation)],c.operation):''}
      ${choose('排序','sort',[['code','按编号排序'],['name','按名称排序'],['customer','按客户排序']],c.sort)}
    </div>`:!extra?'':`<div class="pc-conditions">${[['operation',c.operation],['tag',c.tag],['sort',({name:'按名称排序',customer:'按客户排序'})[c.sort]]].filter(([,v])=>v).map(([k,v])=>btn('pc-unset',v,k,'close','ui-link')).join('')}</div>`}`;
}

export function directoryRows(c,paths){
  const byCategory=c.directory==='category';
  const {categories={},customers=[]}=c.result?.facets||{};
  const term=c.directoryQuery.trim().toLowerCase();
  const matches=name=>name.toLowerCase().includes(term);
  const visible=byCategory&&term?new Set(paths.filter(n=>matches(n.label)).flatMap(n=>n.path.map(a=>a.id))):null;
  const active=byCategory?c.category:c.customer;
  function node(id,label,count,level=0,branch=false,symbol='folder'){
    const opened=c.expanded?.includes(id);
    const fold=branch?`<button class="pc-fold" data-do="pc-fold" data-id="${esc(id)}" aria-expanded="${!!opened}" aria-label="${opened?'折叠':'展开'}${esc(label)}">${icon(opened?'chevron':'arrow')}</button>`:'';
    return `<div class="pc-node${level?' pc-child':''}" style="--indent:${level}" data-current="${id===active}">${fold}
      <button type="button" data-do="pc-node" data-id="${esc(id)}" title="${esc(label)}" aria-pressed="${id===active}">${symbol?icon(symbol):''}<span>${esc(label)}</span><small>${count??0}</small></button></div>`;
  }
  const loose=matches('未分类')?node('unclassified','未分类',categories.unclassified,0,false,'folder'):'';
  const tree=byCategory?
    (term?'':node('','全部产品',categories.all,0,false,'product'))+(categories.unclassified?loose:'')+
    paths.filter(n=>visible?visible.has(n.id):n.path.slice(0,-1).every(a=>c.expanded?.includes(a.id)))
      .map(n=>node(n.id,n.name,categories[n.id],n.path.length-1,!term&&n.branch,n.parentId?'':'folder')).join('')+
    (categories.unclassified?'':loose):
    (term?'':node('','全部客户',customers.reduce((sum,a)=>sum+a.count,0),0,false,'users'))+
      customers.filter(a=>matches(a.name)).map(a=>node(a.name,a.name,a.count,0,false,'building')).join('');
  return tree||'<p class="pc-help" role="status">没有匹配的'+(byCategory?'分类':'客户')+'</p>';
}
function directory(ctx,paths){
  const c=ctx.s.catalog,byCategory=c.directory==='category';
  const searchable=!!c.directoryQuery||(byCategory?paths.length>24:c.result?.facets?.customers.length>12);
  const placeholder=byCategory?'查找分类':'查找客户';
  return `<aside class="pc-directory" id="pc-directory" aria-label="产品目录">
    <div class="pc-modes">${toggle('mode','category','按分类',byCategory)}${toggle('mode','customer','按客户',!byCategory)}</div>
    ${searchable?`<label class="fx-find">${icon('search')}<input type="search" data-pc-dir-filter maxlength="120" autocomplete="off" aria-label="${placeholder}" placeholder="${placeholder}" value="${esc(c.directoryQuery)}"></label>`:''}
    <div class="pc-tree">${directoryRows(c,paths)}</div>
    ${byCategory&&canOrganize(ctx)?btn('pc-manage','管理分类','','edit','ui-link pc-manage'):''}
    </aside>
    <div class="pc-divider" role="separator" tabindex="0" aria-orientation="vertical" aria-controls="pc-directory"
      aria-label="调整产品目录宽度" title="拖动或按左右方向键调整目录宽度，双击或按回车恢复默认"></div>`;
}

// Small illustrations identify broad part families, never substitute for the customer's drawing.
export function partIcon(label=''){
  const round=/法兰|盘套|轴套|齿轮|端盖/.test(label),shaft=!round&&/轴类|丝杠|传动轴|阶梯轴/.test(label),plate=/板类|模板/.test(label);
  const hole=(x,y,r=1.25)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="#435b73"/>`;
  const shape=shaft?`<g transform="rotate(-30 18 18)"><path fill="#a8bbcc" d="M1 15h6v-3h5v-2h9v3h6v2h8v6h-8v2h-6v3h-9v-2H7v-3H1z"/>
    <path fill="#68829e" d="M1 18h34v3h-8v2h-6v3h-9v-2H7v-3H1z"/><path stroke="#405e7a" fill="none" d="M7 12v12m5-14v16m9-16v16m6-13v10"/></g>`:
    round?`<path fill="#7f96ac" d="M2 15v6a16 9 0 0 0 32 0v-6z"/><ellipse cx="18" cy="15" rx="16" ry="9" fill="#b9cad9"/><ellipse cx="18" cy="15" rx="7" ry="4" fill="#4f6983"/><ellipse cx="18" cy="17" rx="6" ry="2" fill="#7e97ad"/>${hole(6,15)}${hole(30,15)}${hole(18,8.8)}${hole(18,21.2)}`:
    `<g transform="translate(0 ${plate?5:0})"><path fill="#b5c7d7" d="M2 10 18 3l16 7-16 8z"/><path fill="#859db5" d="M2 10l16 8v${plate?7:15}L2 ${plate?17:26}z"/><path fill="#627d99" d="M34 10l-16 8v${plate?7:15}l16-7z"/>
    ${hole(11,10,2)}${hole(21,9,2)}${hole(18,13)}${plate?'':hole(8,20,2.6)+hole(14,23,2.2)+hole(26,21,3.5)}</g>`;
  return `<span class="pc-part" aria-hidden="true"><svg viewBox="0 0 36 36" width="32" height="32">${shape}</svg></span>`;
}
export function versionSummary(p,technical=true,detail=false,restricted=false){
  const unavailable=restricted?'当前权限下无适用工艺':'暂无适用工艺';
  if(!p.active)return detail?'':tag('已停用');
  if(!technical)return p.currentDrawing?tag('图 '+p.currentDrawing,'info'):tag('已启用','ok');
  const effective=p.versions.filter(v=>v.state==='published'&&v.effective);
  const pending=p.versions.filter(v=>['submitted','approved','returned'].includes(v.state));
  const label=v=>'图 '+v.drawing+' · '+v.version;
  const pendingLabel=v=>v.version+' '+versionStates[v.state];
  if(detail){
    const line=(name,content)=>`<div class="fx-line"><span>${name}</span><div class="pc-route-tags">${content}</div></div>`;
    return line('适用图版 / 工艺',effective.map(v=>tag(label(v),'ok')).join('')||tag(unavailable))+
      (pending.length?line('工艺变更',pending.map(v=>tag(pendingLabel(v),'warn')).join('')):'');
  }
  return `<div class="pc-versions">${effective.length?tag(label(effective[0]),'ok')+(effective.length>1?`<small title="${esc(effective.map(label).join('、'))}">另有 ${effective.length-1} 个可选版本</small>`:''):tag(unavailable)}
    ${pending.length?`<small class="pc-pending">${esc(pendingLabel(pending[0]))}${pending.length>1?' +'+(pending.length-1):''}</small>`:!effective.length&&p.versions.some(v=>v.state==='draft')?'<small>编制中</small>':''}</div>`;
}
export const star=(p,label=false)=>`<button type="button" class="pc-star${label?' pc-star-label':''}" data-do="pc-star" data-id="${esc(p.id)}" aria-label="${p.favorite?'取消收藏':'收藏'} ${esc(p.code)}" aria-pressed="${!!p.favorite}" title="${p.favorite?'取消收藏':'收藏'}">${icon('star')}${label?p.favorite?'已收藏':'收藏':''}</button>`;
function productCard(p,path,attrs,checkbox,photo,versions){
  const category=path?.name||'未分类';
  const tags=p.tags.filter(tag=>tag!==category&&tag!==category+'类');
  const labels=[category,...tags].join(' · ');
  const field=(label,value)=>`<div><dt>${label}</dt><dd>${esc(value||'—')}</dd></div>`;
  return `<article ${attrs}>
    <header>${checkbox}<div class="pc-name">
      <div><b title="${esc(p.name)}">${esc(p.name)}</b><span title="${esc(p.code)}">${esc(p.code)}</span></div>
      <span class="pc-marks" title="${esc([path?.label||category,...tags].join(' · '))}">${esc(labels)}</span>
    </div>${star(p)}</header>
    ${photo||partIcon(path?.label||'')}
    <dl class="pc-facts">${field('图号',p.drawingNo)}${field('材料',p.material)}
      ${field('客户',p.customer)}${p.partNo?field('料号',p.partNo):''}</dl>
    <footer>${versions}${btn('select','查看档案',p.id,'arrow','ui-link pc-open')}</footer>
  </article>`;
}
function resultList(ctx,paths,cards){
  const {s,can}=ctx,c=s.catalog,r=c.result,edit=can('products.edit');
  if(c.error)return `<div class="pc-message" role="alert">${esc(c.error)} ${link('pc-retry','重新加载')}</div>`;
  if(c.loading||!r)return '<div class="pc-message" role="status">正在查找产品…</div>';
  if(!r.items.length)return emptyState(filtered(c)?'没有符合条件的产品':'还没有产品',
    filtered(c)?'请调整关键词或清空筛选条件。':'新增产品后可上传技术资料、编制工艺。');
  const checked=r.items.every(p=>c.selected.includes(p.id));
  const tick=(p)=>edit?`<input type="checkbox" ${p?'data-pc-check="'+esc(p.id)+'"':'data-pc-page'} aria-label="${p?'选择 '+esc(p.code):'选择本页'}" ${(p?c.selected.includes(p.id):checked)?'checked':''}>`:'';
  const rows=r.items.map(p=>{
    const path=lookup(paths,p.categoryId),category=path?.name||'未分类';
    const photo=p.cover?`<img class="pc-photo" src="data:image/jpeg;base64,${esc(p.cover.jpeg)}" alt="" loading="lazy">`:null;
    const versions=versionSummary(p,can('versions.read'),false,ctx.p.stationIds!==null);
    const attrs=`data-do="select" data-id="${esc(p.id)}" data-selected="${p.id===s.id}"`;
    if(cards)return productCard(p,path,attrs,tick(p),photo,versions);
    const name=`<div class="pc-name">${photo||partIcon(path?.label||'')}<div>${text(p.name,p.code)}</div></div>`;
    const drawing=text(p.drawingNo,p.customer+(p.partNo?' · 料号 '+p.partNo:''));
    const material=`<div title="${esc(path?.label||category)}">${text(category,p.material)}</div>`;
    const view=btn('select','查看',p.id,'arrow','ui-link pc-view');
    return `<tr ${attrs}>${edit?'<td class="pc-tick">'+tick(p)+'</td>':''}<td>${name}</td><td>${drawing}</td><td>${material}</td><td>${versions}</td>
      <td><div class="pc-row-actions">${star(p)}${view}</div></td></tr>`;
  }).join('');
  return cards?`<div class="pc-cards">${rows}</div>`:
    `<div class="pc-rows"><table><thead><tr>${edit?'<th class="pc-tick">'+tick()+'</th>':''}<th>产品 / 编号</th><th>图号 / 客户</th><th>分类 / 材料</th><th>图版 / 工艺</th><th aria-label="操作"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
export function pageBar(r,changeSize=true){
  if(!r||!r.total)return '';
  const {total,page,size}=r,last=Math.ceil(total/size);
  return `<footer class="pc-pagination"><span>${(page-1)*size+1}–${Math.min(page*size,total)} / 共 ${total} 个产品</span>
    ${changeSize?choose('每页条数','size',[10,20,50,100].map(n=>[n,n+' 条 / 页']),size):''}
    <div><button type="button" class="ui-secondary" data-do="pc-page" data-id="${page-1}" aria-label="上一页" ${page<=1?'disabled':''}>${icon('arrow')}</button>
    <span>${page} / ${last}</span><button type="button" class="ui-secondary" data-do="pc-page" data-id="${page+1}" aria-label="下一页" ${page>=last?'disabled':''}>${icon('arrow')}</button></div></footer>`;
}
export function renderCatalog(ctx){
  const {d,s,can}=ctx,c=s.catalog,r=c.result,counts=r?.facets||{},paths=categoryPaths(d.productCategories);
  const actions=bar(d.receipts&&btn('open-book','来图收件箱 · '+d.receipts.filter(r=>['conflict','pending'].includes(r.state)).length,'receipts','drawing'),
    can('products.edit')&&d.factory?.factoryWide&&btn('directory.import','批量登记','products','layers'),
    d.versions&&btn('open-book','工艺审批 · '+(counts.pendingCount??'…'),'approval','process'),can('products.edit')&&primary('product.save','新增产品'));
  const selection=c.selected.length?`<div class="pc-selection">${tag('已选 '+c.selected.length+' 个产品','info')}${btn('product.classify','调整分类','','folder')}${link('pc-deselect','取消选择')}</div>`:'';
  const dir=!c.collapsed,cards=productCards(s);
  const path=lookup(paths,c.category)?.label||(c.category?'未分类':'全部产品');
  const summary=[path,c.customer,r&&!c.loading&&!c.error? r.total+' 个产品':''].filter(Boolean).join(' · ');
  return `<div class="pc-page" data-dir="${dir?c.directory:'none'}">
    ${title('product','产品与工艺',summary,actions)}
    <div class="pc-layout">${dir?directory(ctx,paths):''}
      <section class="pc-list" aria-label="产品列表">
        <div class="lp-head"><div class="pc-toolbar"><div class="pc-shortcuts">
        <button type="button" class="ui-link pc-sidebar" data-do="pc-collapse" aria-expanded="${dir}"${dir?' aria-controls="pc-directory"':''}>${icon('sidebar')}<span>${dir?'收起目录':'展开目录'}</span></button>
        ${canOrganize(ctx)?btn('pc-manage','管理分类','','edit','ui-link pc-mobile-manage'):''}
        ${toggle('view','favorite','我的收藏',c.view==='favorite')}${toggle('view','recent','最近查看',c.view==='recent')}</div>
        ${viewSwitcher('product-style','产品显示方式',cards?'cards':'table')}</div>
        ${catalogTools(ctx,paths)}${selection}
        ${c.state==='incomplete'?'<small class="pc-help">显示未分类或当前权限下暂无可见图纸的产品。</small>':''}
        </div><div class="pc-results" aria-busy="${!!c.loading}">${resultList(ctx,paths,cards)}</div>
        ${ctx.lists?ctx.lists.product(c,cards,s.id):c.error||c.loading?'':pageBar(r)}
      </section>
    </div></div>`;
}
