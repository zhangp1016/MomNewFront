import {btn,esc,icon,link,lookup,tag,text} from './ui.js';
import {categoryPaths} from './product-directory.js';
import {categoryFilter,choose,pageBar,partIcon,searchBox,versionSummary} from './product-catalog.js';
import {browseProducts,checkRevision} from './product-source.js';

const partLabel=p=>p.partNo&&p.partNo!==p.drawingNo?'料号 '+p.partNo:'';
export function orderChoice(product,missing=false){
  const label=product?text(product.code+' · '+product.name,[product.customer,product.drawingNo,partLabel(product)].filter(Boolean).join(' · ')):
    (missing?'原产品不可用，请重新选择':'搜索并选择产品');
  return `<input type="hidden" name="product" value="${esc(product?.id||'')}" data-customer="${esc(product?.customer||'')}">
    <button type="button" data-do="pick-product" class="pc-open-picker">${icon('search')}<span>${label}</span>${icon('arrow')}</button>`;
}
export function checkCustomers(form){
  const warning=form.querySelector('.pc-cross');
  if(!warning)return;
  const customer=form.elements.namedItem('customer').value.trim();
  const conflicts=[...form.querySelectorAll('[name=product]')].flatMap((field,i)=>
    customer&&field.value&&field.dataset.customer!==customer?['第 '+(i+1)+' 行 · '+field.dataset.customer]:[]);
  warning.hidden=!conflicts.length;
  warning.querySelector('span').textContent=conflicts.join('，');
  warning.querySelector('input').checked=false;
}
export function pickProduct({p,d,can},trigger,handle){
  const form=trigger.form,customer=form.elements.namedItem('customer'),slot=trigger.closest('.pc-choice');
  const paths=categoryPaths(d.productCategories),prefer=customer.value.trim();
  const c={mode:'order',prefer,customer:'',category:'',material:'',view:'all',q:'',page:1,size:8};
  const dialog=document.createElement('dialog');
  const current=slot.querySelector('input').value;
  dialog.className='pc-picker';
  dialog.setAttribute('aria-labelledby','pc-picker-title');
  dialog.innerHTML=`<header>${icon('product')}<h2 id="pc-picker-title">选择产品</h2>
    ${prefer?tag('优先显示 · '+prefer,'info'):''}<button class="fx-close" type="button" data-pick-close aria-label="关闭">${icon('close')}</button></header>
    <div class="pc-filters">${searchBox(c)}${categoryFilter(paths,c)}<div data-material></div></div>
    <div class="pc-pick-options">${choose('选品范围','view',[['all','全部启用产品'],['favorite','我的收藏'],['recent','最近查看']],c.view)}
      ${prefer?`<label class="fx-check"><input type="checkbox" data-only>仅看该客户</label>`:''}
      <small>工艺版本在下达批次时选择。</small>${link('pc-clear','清空筛选')}</div>
    <section aria-live="polite"></section><div data-pages></div>`;
  document.body.append(dialog);
  const results=dialog.querySelector('section'),pages=dialog.querySelector('[data-pages]');
  const search=dialog.querySelector('input[type=search]');
  let reading,timer,items=[];
  function materials(values=[]){
    dialog.querySelector('[data-material]').innerHTML=choose('材料','material',[['','全部材料'],...values.map(v=>[v,v])],c.material);
  }
  function draw(product){
    const category=lookup(paths,product.categoryId);
    return `<button type="button" class="pc-pick-row" data-pick="${esc(product.id)}" aria-pressed="${current===product.id}">
      ${partIcon(category?.label)}<span>${text(product.name,product.code)}</span>
      <span>${text(product.customer,product.drawingNo)}${partLabel(product)?'<small>'+esc(partLabel(product))+'</small>':''}</span>
      <span>${text(product.material,category?.name||'未分类')}</span>
      ${versionSummary(product,can('versions.read'))}${icon(current===product.id?'check':'arrow')}</button>`;
  }
  async function update(){
    clearTimeout(timer);
    reading?.abort();
    reading=new AbortController();
    const {signal}=reading;
    items=[];results.innerHTML='<p class="pc-message">正在查找产品…</p>';pages.replaceChildren();
    try{
      const r=await browseProducts(p,c,signal);
      if(signal.aborted||!dialog.open)return;
      checkRevision(d,r);
      items=r.items;c.page=r.page;
      materials(r.facets.materials);
      results.innerHTML=items.map(draw).join('')||'<p class="pc-message">没有匹配的启用产品，请调整条件。</p>';
      results.scrollTop=0;
      pages.innerHTML=pageBar(r,false);
    }catch(e){
      if(signal.aborted)return;
      if(e.status===401||['scope_changed','revision_conflict'].includes(e.code)){dialog.close();handle(e);return;}
      results.innerHTML=`<p class="pc-message">${esc(e.message)} ${link('pc-retry','重试')}</p>`;
    }
  }
  function onInput(e){
    clearTimeout(timer);reading?.abort();items=[];pages.replaceChildren();results.replaceChildren();
    if(e.isComposing)return;
    c.q=search.value;c.page=1;timer=setTimeout(update,180);
  }
  search.addEventListener('input',onInput);
  search.addEventListener('compositionend',onInput);
  dialog.addEventListener('change',e=>{
    const el=e.target;
    if(el.hasAttribute('data-only'))c.customer=el.checked?prefer:'';
    else if(el.dataset.pcFilter)c[el.dataset.pcFilter]=el.value;
    else return;
    c.page=1;update();
  });
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b)return;
    if(b.hasAttribute('data-pick-close'))return dialog.close();
    if(b.dataset.do==='pc-page'){c.page=Number(b.dataset.id);return update();}
    if(b.dataset.do==='pc-retry')return update();
    if(b.dataset.do==='pc-clear'){
      Object.assign(c,{q:'',customer:'',category:'',material:'',view:'all',page:1});
      search.value='';search.focus();
      dialog.querySelector('[data-pc-filter=view]').value='all';
      dialog.querySelector('[data-pc-filter=category]').value='';
      if(prefer)dialog.querySelector('[data-only]').checked=false;
      return update();
    }
    const item=lookup(items,b.dataset.pick);
    if(!item)return;
    if(!customer.value.trim())customer.value=item.customer;
    slot.innerHTML=orderChoice(item);
    checkCustomers(form);
    dialog.close();
    slot.closest('[data-item]').querySelector('[name=quantity]').focus();
  });
  dialog.addEventListener('keydown',e=>{
    if(!e.isComposing&&e.key==='Escape'){
      e.preventDefault();e.stopPropagation();dialog.close();return;
    }
    if(e.isComposing||!['ArrowDown','ArrowUp'].includes(e.key)||e.target.tagName==='SELECT')return;
    const rows=[...results.querySelectorAll('[data-pick]')];
    if(!rows.length)return;
    e.preventDefault();
    const i=rows.indexOf(e.target);
    if(i===0&&e.key==='ArrowUp')search.focus();
    else rows[Math.min(rows.length-1,Math.max(0,i+(e.key==='ArrowDown'?1:-1)))].focus();
  });
  dialog.addEventListener('close',()=>{clearTimeout(timer);reading?.abort();dialog.remove();},{once:true});
  materials();dialog.showModal();search.focus();update();
}
