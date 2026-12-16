import {resolveProduct} from '../product-identity.js';
import {escapeHtml as esc} from '../workflow.js';
import {categoryOptions,categoryIdFor,categoryPath,inCategory} from '../categories.js';
import {availableFamilies,familyRoot,familyMembers} from '../product-family.js';
import {viewSwitch,emptyState} from '../components/controls.js';
import {icon} from '../components/icons.js';

const statuses=['全部','已发布','待审核','草稿','已审核','已退回','待准备','待确认','同版异文'];
const views=[['cards','卡片','grid'],['list','列表','list'],['family','衍生关系','family']];
const options=(items,selected,all)=>items.map(value=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(value==='全部'?all:value)}</option>`).join('');
const compareName=new Intl.Collator('zh-CN',{numeric:true});

export function versionIndex(versions,catalog){
  const index=new Map();
  for(const v of versions){
    const key=catalog?resolveProduct(v,catalog)?.id:v.productId??v.name;
    if(!key)continue;
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(v);
  }
  const related=p=>index.get(p.id)??(catalog?[]:index.get(p.name)??[]);
  const latestOf=p=>related(p).findLast(v=>v.lifecycle==='已发布');
  const stateOf=p=>related(p).some(v=>v.lifecycle==='待审核')?'待审核':
    latestOf(p)?'已发布':related(p).at(-1)?.lifecycle??'待准备';
  return {related,latestOf,stateOf};
}

export function filterProducts({catalog,categories,categorySelection,productSearch,productStatus,productMaterial,productSort,stateOf,infoOf,productCustomer='全部'}){
  const term=productSearch.trim().toLowerCase();
  return catalog.filter(p=>inCategory(p,categorySelection,categories)&&
    (infoOf?.(p)?.keywords??[p.name,p.code,p.material].join(' ')).toLowerCase().includes(term)&&
    (productCustomer==='全部'||infoOf?.(p)?.customers.includes(productCustomer))&&
    (productStatus==='全部'||stateOf(p)===productStatus||infoOf?.(p)?.status===productStatus||productStatus==='待准备'&&!!infoOf?.(p)?.pending)&&(productMaterial==='全部'||p.material===productMaterial))
    .sort((a,b)=>compareName.compare(a[productSort],b[productSort]));
}

function directory({categories,categorySelection,catalog,collapsed,directoryOpen}){
  const counts=new Map();
  for(const p of catalog){
    const path=categoryPath(categories,categoryIdFor(p,categories));
    if(!path.length)counts.set('uncategorized',(counts.get('uncategorized')??0)+1);
    for(const node of path)counts.set(node.id,(counts.get(node.id)??0)+1);
  }
  const category=categories.find(c=>c.id===categorySelection);
  const entry=(id,name,count,symbol='category')=>`<button data-action="select-category" data-id="${esc(id)}" aria-current="${categorySelection===id}">
    ${icon(symbol)}<span>${esc(name)}</span><b>${count}</b></button>`;
  const tree=(parentId,depth=0)=>categories.filter(c=>c.parentId===parentId).map(c=>{
    const hasChildren=categories.some(n=>n.parentId===c.id);
    const open=!collapsed.has(c.id);
    return `<div class="category-node" style="--depth:${Math.min(4,depth)}">
      ${hasChildren?`<button class="category-toggle" data-action="toggle-category" data-id="${esc(c.id)}" aria-label="${open?'收起':'展开'}${esc(c.name)}" aria-expanded="${open}">${icon('chevron')}</button>`:'<span class="category-leaf"></span>'}
      ${entry(c.id,c.name,counts.get(c.id)??0)}</div>${hasChildren&&open?tree(c.id,depth+1):''}`;
  }).join('');
  return `<aside class="catalog-directory" aria-label="产品分类">
    <div class="catalog-dir-head"><h2>分类目录</h2>
      <button data-action="new-category" title="新增分类" aria-label="新增分类">${icon('plus')}</button>
    </div>
    <button class="directory-switch" data-action="toggle-directory" aria-expanded="${directoryOpen}" aria-controls="catalog-tree">
      ${icon('category')}<span>${esc(category?.name??(categorySelection==='all'?'全部产品':'未分类'))}</span>切换分类 ${icon('chevron')}
    </button>
    <div id="catalog-tree">
      ${entry('all','全部产品',catalog.length,'layers')}
      ${tree(null)}
      ${entry('uncategorized','未分类',counts.get('uncategorized')??0)}
      <div class="category-tools">
        <button class="ui-link" data-action="new-category" data-id="${esc(category?.id)}">${icon('plus')}${category?'新增子分类':'新增顶级分类'}</button>
        ${category?`<button class="ui-link" data-action="edit-category" data-id="${esc(category.id)}">${icon('edit')}编辑 / 移动</button>`:''}
      </div>
    </div>
  </aside>`;
}

const check=(p,selected)=>`<input class="catalog-select" type="checkbox" data-product-select="${esc(p.id)}" aria-label="选择 ${esc(p.name)}" ${selected.has(p.id)?'checked':''}>`;

function cards(visible,{selectedProducts,activeId,photo,badge,stateOf,latestOf,infoOf}){
  return `<div class="catalog-grid">${visible.map(p=>`<article class="catalog-card" data-selected="${p.id===activeId}">
    ${check(p,selectedProducts)}
    <button data-action="select-product" data-id="${esc(p.id)}" class="catalog-card-main" aria-current="${activeId===p.id}">
      ${photo(p)}
      <span class="catalog-card-info">
        <span><strong>${esc(p.name)}</strong>${badge(stateOf(p))}</span>
        <small>${esc(p.code||'待补编号')}</small>${infoOf?.(p)?.markup??''}
        <span class="catalog-spec"><span>材料</span><b>${esc(p.material||'待维护')}</b></span>
        <span class="catalog-spec"><span>当前工艺</span><b>${esc(infoOf?.(p)?.current?.route??latestOf(p)?.version??'待准备')}</b></span>
      </span>
    </button>
  </article>`).join('')}</div>`;
}

function list(visible,{selectedProducts,activeId,categoryLabel,stateOf,badge,latestOf,infoOf}){
  return `<div class="table-wrap"><table class="catalog-list data-table">
    <thead><tr><th>选择</th><th>产品 / 编号</th><th>分类</th><th>材料</th><th>工艺状态</th><th>工艺版本</th><th>操作</th></tr></thead>
    <tbody>${visible.map(p=>`<tr aria-current="${p.id===activeId}">
      <td>${check(p,selectedProducts)}</td>
      <td><button data-action="select-product" data-id="${esc(p.id)}"><strong>${esc(p.name)}</strong><small>${esc(p.code||'待补编号')}</small>${infoOf?.(p)?.markup??''}</button></td>
      <td>${esc(categoryLabel(p))}</td><td>${esc(p.material||'—')}</td><td>${badge(stateOf(p))}</td>
      <td>${esc(infoOf?.(p)?.current?.route??latestOf(p)?.version??'—')}</td>
      <td><button class="ui-link" data-action="select-product" data-id="${esc(p.id)}">查看详情</button></td>
    </tr>`).join('')}</tbody></table></div>`;
}

function family(visible,{infoOf,catalog,product,selectedFamily,activeId,photo,stateOf,badge,latestOf}){
  const families=availableFamilies(visible,catalog);
  const currentRoot=familyRoot(product,catalog);
  const root=families.find(f=>f.id===selectedFamily)??families.find(f=>f.id===currentRoot?.id)??families[0];
  const members=familyMembers(root,catalog);
  const seen=new Set();
  const node=p=>{
    if(seen.has(p.id))return '';
    seen.add(p.id);
    const children=members.filter(item=>item.product.parentId===p.id).map(item=>node(item.product)).join('');
    return `<li><button class="family-node" aria-current="${p.id===activeId}" data-action="select-product" data-id="${esc(p.id)}">
      ${photo(p)}
      <span class="family-node-info">
        <small>${esc(p.code||'待补编号')} ${p===root?'· 基础产品':''}</small>
        <strong>${esc(p.name)}</strong>
        <small>${esc(p.material||'材料待维护')} · ${esc(infoOf?.(p)?.current?.route??latestOf(p)?.version??'待准备')}</small>
        ${badge(stateOf(p))}
      </span>
    </button>${children?`<ul>${children}</ul>`:''}</li>`;
  };
  return `<section class="family-section">
    <header class="family-header">
      <div><h2>${esc(root.name)}系列</h2><small>完整产品族 · ${members.length} 个产品 · ${Math.max(...members.map(m=>m.depth))+1} 层</small></div>
      <label>产品族<select id="family-choice" class="ui-field">
        ${families.map(f=>`<option value="${esc(f.id)}" ${f.id===root.id?'selected':''}>${esc(f.code||'待补编号')} · ${esc(f.name)}</option>`).join('')}
      </select></label>
    </header>
    <div class="family-scroll" role="region" aria-label="产品衍生关系" tabindex="0"><ul class="family-tree">${node(root)}</ul></div>
  </section>`;
}

export function renderLibraryPage(visible,context){
  const {categories,catalog,categorySelection,productMaterial,productSort,productView,productSearch,productStatus,selectedProducts,pending,infoOf,productCustomer='全部'}=context;
  const path=categoryPath(categories,categorySelection).map(c=>c.name).join(' / ');
  const filtered=productCustomer!=='全部'||productStatus!=='全部'||productMaterial!=='全部'||productSearch;
  const render={cards,list,family}[productView];
  return `<div class="catalog-workspace">
    ${directory(context)}
    <section class="catalog-main">
      <header class="catalog-header page-title">
        <div><h1>产品库</h1><p>${esc(path||(categorySelection==='all'?'全部产品':'未分类'))} · ${visible.length} 个产品</p></div>
        <div class="page-actions">
          <button class="ui-secondary" data-action="open-approval-queue">${icon('process')}工艺审批<span class="approval-total">${pending}</span></button>
          <button class="ui-secondary" data-action="eng-receive">${icon('drawing')}接收来图</button>
          <button class="ui-primary" data-action="new-product">${icon('plus')}新增产品</button>
        </div>
      </header>
      <div class="catalog-filterbar page-filters">
        <label class="catalog-query">${icon('search')}<input id="product-search" type="search" aria-label="搜索产品、图号、客户料号、材料、项目或订单" placeholder="搜索产品、图号、料号或订单" value="${esc(productSearch)}"></label>
        <select id="product-customer" aria-label="客户">${options(['全部',...new Set(catalog.flatMap(p=>infoOf?.(p)?.customers??[]))],productCustomer,'全部客户')}</select>
        <select id="product-status" aria-label="工艺状态">${options(statuses,productStatus,'全部状态')}</select>
        <select id="product-material" aria-label="材料">${options(['全部',...new Set(catalog.map(p=>p.material).filter(Boolean))],productMaterial,'全部材料')}</select>
        <label>排序<select id="product-sort">${[['name','名称'],['code','编号']].map(([id,label])=>`<option value="${id}" ${productSort===id?'selected':''}>${label}</option>`).join('')}</select></label>
        ${filtered?'<button class="ui-link" data-action="clear-product-filters">清除筛选</button>':''}
        ${viewSwitch('产品视图','product-view',views,productView)}
      </div>
      ${selectedProducts.size&&productView!=='family'?`<div class="catalog-batch">
        <strong>已选 ${selectedProducts.size} 项</strong><select class="ui-field" id="batch-category" aria-label="目标分类">${categoryOptions(categories,null)}</select>
        <button class="ui-secondary" data-action="batch-move">移动分类</button><button class="ui-link" data-action="clear-products">取消选择</button>
      </div>`:''}
      ${visible.length?render(visible,context):emptyState('暂无匹配产品',filtered?'尝试其他名称或清除筛选条件':'当前分类中还没有产品','product',
        '<button class="ui-secondary" data-action="all-products">查看全部产品</button>')}
    </section>
  </div>`;
}
