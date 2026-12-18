import {bar,btn,check,confirm,data,esc,fields,hint,icon,input,listOptions,lookup,select} from './ui.js';

// Category IDs survive moves and renames. Include products filed directly at a parent.
export function categoryPaths(nodes=[]){
  const branches=new Map();
  for(const node of nodes){
    const key=node.parentId||'';
    if(!branches.has(key))branches.set(key,[]);
    branches.get(key).push(node);
  }
  const flat=[];
  function visit(id,parents){
    for(const node of branches.get(id)||[]){
      const path=[...parents,node];
      flat.push({...node,path,label:path.map(n=>n.name).join(' / '),branch:branches.has(node.id)});
      visit(node.id,path);
    }
  }
  visit('',[]);
  return flat;
}
export const canOrganize=({p,d,can})=>can('products.edit')&&p.stationIds===null&&!d.factory.areaId;
export const categoryName=(nodes,p)=>lookup(categoryPaths(nodes),p.categoryId)?.label||'未分类';
export const categoryOptions=paths=>paths.map(n=>[n.id,n.label]);
const buttons=(id,level)=>bar(level<3&&btn('category.save','新增子类','','plus','ui-link',id),
  btn('category.save','编辑',id,'edit','ui-link'),btn('category.delete','删除',id,'trash','ui-link'));
export function manageCategories(ctx){
  const paths=categoryPaths(ctx.d.productCategories);
  return fields('管理分类','directory',`<section class="fx-wide pc-manager">${hint('全厂共用，最多三级。编辑分类可修改名称或调整上级。')}
    ${paths.length?`<label class="fx-find">${icon('search')}<input data-pc-manager-filter type="search" maxlength="120" autocomplete="off" placeholder="查找分类或上级名称" aria-label="查找分类或上级名称"></label><small role="status"></small>`:hint('还没有分类，请先新增一级分类。')}
    ${paths.map(n=>`<div data-path="${esc(n.label)}" data-label="${esc(n.name)}" style="--indent:${n.path.length-1}"><strong>${esc(n.name)}</strong>${buttons(n.id,n.path.length)}</div>`).join('')}
    </section>`,'','新增一级分类');
}
export function filterManager(input){
  const field=input.closest('.pc-manager'),word=input.value.trim().toLowerCase();
  let count=0;
  for(const row of field.querySelectorAll('[data-path]')){
    row.hidden=!row.dataset.path.toLowerCase().includes(word);
    if(!row.hidden)count++;
    row.querySelector('strong').textContent=word?row.dataset.path:row.dataset.label;
  }
  field.querySelector('[role=status]').textContent=word?count?'匹配 '+count+' 项':'无匹配分类':'';
}
export function setCategoryOptions(input,accept=false){
  const field=input.closest('[data-pc-choice]'),list=field.querySelector('select');
  const word=input.value.toLowerCase().trim();
  const matches=[...list.options].filter(o=>o.text.toLowerCase().includes(word));
  if(accept&&word&&matches.length===1)list.value=matches[0].value;
  const n=matches.length;
  for(const option of list.options)option.hidden=!!word&&!option.text.toLowerCase().includes(word)&&!option.selected;
  field.querySelector('[role=status]').textContent=word?n?'匹配 '+n+' 项':'无匹配分类':'';
  if(accept&&n)list.focus();
}
function choice(name,label,paths,value,placeholder='未分类'){
  const options=[['',placeholder],...categoryOptions(paths)];
  return `<div class="fx-field fx-wide" data-pc-choice><span>${label}<small role="status"></small></span>
    <div><label class="fx-find">${icon('search')}<input type="search" autocomplete="off" aria-label="筛选分类" placeholder="筛选分类"></label>
    <select name="${name}" aria-label="${label}">${listOptions(options,value||'')}</select></div></div>`;
}
export function productForm(ctx,kind,id,extra){
  const {d,s}=ctx;
  if(!['product.save','product.copy','product.from-drawing','category.save','category.delete','product.classify'].includes(kind))return;
  const paths=categoryPaths(d.productCategories),c=s.catalog;
  if(kind==='category.save'){
    const current=lookup(paths,id);
    const height=current?Math.max(...paths.filter(n=>n.path.some(a=>a.id===id)).map(n=>n.path.length-current.path.length+1)):1;
    const parents=paths.filter(n=>n.path.length+height<=3&&!n.path.some(a=>a.id===id));
    return fields(current?'编辑分类':extra?'新增子类':'新增一级分类',kind,
      input('name','分类名称',current?.name,'text','required maxlength="120"',true)+
      choice('parentId','上级分类',parents,current?.parentId||extra,'无上级 · 一级分类')+
      hint('分类对全厂生效，调整名称或上级不会改变产品编号、工艺和订单。'),id,'保存分类',form=>({
        name:form.elements.namedItem('name').value.trim(),parentId:form.elements.namedItem('parentId').value||null
      }));
  }
  if(kind==='category.delete')return confirm('删除分类',kind,id,'确认删除','确认删除「'+lookup(paths,id).label+'」？仅可删除没有子类和产品的空分类。');
  if(kind==='product.classify'){
    const productIds=[...c.selected];
    return fields('调整分类',kind,choice('categoryId','目标分类',paths,lookup(paths,c.category)?.id)+
      hint('将调整选中的 '+productIds.length+' 个产品，保留业务标记、派生关系和历史订单。')+
      check('batchConfirm','确认更新以上产品的主分类','yes'),'', '确认调整',form=>{
        if(!data(form).batchConfirm)throw Error('请确认选中数量及目标分类。');
        return {productIds,categoryId:data(form).categoryId||null};
      });
  }
  const source=kind==='product.copy'&&lookup(d.products,id);
  const receipt=kind==='product.from-drawing'&&lookup(d.receipts,id);
  const edit=kind==='product.save'&&id;
  const p=source?{name:source.name,categoryId:source.categoryId,material:source.material}:receipt||lookup(d.products,id);
  const initial=edit||source?p?.categoryId:lookup(paths,c.category)?.id;
  const legacy=edit&&!initial&&p.category&&p.category!=='未分类';
  return fields(edit?'编辑产品':source?'派生新产品':'新增产品','product.save',
    input('code','编号',p?.code,'text','maxlength="40" required')+input('name','产品名称',p?.name)+
    choice('categoryId','主分类',paths,initial)+(legacy?hint('原类别「'+p.category+'」待核对，保持未分类会保留原记录。'):'')+
    input('material','材料',p?.material)+input('customer','客户',p?.customer||(!source&&!edit&&!receipt&&c.customer)||'')+
    input('drawingNo','客户图号',p?.drawingNo)+input('partNo','客户零件号（选填）',p?.partNo||'','text','maxlength="120"')+
    input('tags','业务标记（选填）',(p?.tags||[]).join('、'),'text','placeholder="如 试制件、返单，可用逗号分隔" maxlength="500"')+
    select('active','启用状态',[['true','启用'],['false','停用']],p?.active??true)+
    (source?hint('沿用主分类和材料。请重新填写客户及图号，原件和程序不会复制。'):receipt?hint('保存后请在来图收件箱核对并确认归档。'):''),
    edit||'','保存产品',form=>{
      const v=data(form);
      const tags=[...new Set(v.tags.split(/[,，、;；]/u).map(t=>t.trim()).filter(Boolean))];
      if(tags.length>12||tags.some(t=>t.length>40))throw Error('最多 12 个标记，每个不超过 40 个字。');
      return {...v,active:v.active==='true',partNo:v.partNo.trim()||null,categoryId:v.categoryId||null,tags,...(source?{derivedFrom:id}:{})};
    });
}
