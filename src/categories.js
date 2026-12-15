import {escapeHtml} from './workflow.js';
import { editorActions } from './surfaces.js';
import { localStore, keys } from './services/local-store.js';
import { validCategories } from './services/records.js';
export const categoryKey=keys.categories;
const defaults=[
  ['axis','轴类零件',null],['step-shaft','阶梯轴','axis'],['transmission','传动轴','axis'],
  ['disc','盘套类零件',null],['sleeve','轴套','disc'],['flange','法兰','disc'],
  ['base','座体类零件',null],['bearing','轴承座','base'],['bracket','支架','base'],
  ['box','箱体类零件',null],['valve','液压阀块','box'],['housing','壳体','box'],
  ['plate','板类零件',null],['connection','连接板','plate'],['other','其他零件',null]
].map(([id,name,parentId])=>({id,name,parentId}));
export function loadCategories(){
  return localStore.read('categories',()=>defaults.map(c=>({...c})),validCategories);
}
export function persistCategories(categories){localStore.write('categories',categories);}
export function categoryPath(categories,id){
  const path=[],seen=new Set();
  while(id&&!seen.has(id)){
    seen.add(id);const node=categories.find(c=>c.id===id);if(!node)break;
    path.unshift(node);id=node.parentId;
  }
  return path;
}
export function categoryIdFor(product,categories){
  if(Object.hasOwn(product,'categoryId'))return categories.some(c=>c.id===product.categoryId)?product.categoryId:null;
  return (categories.find(c=>c.name===product.category)||categories.find(c=>c.id===({'阀块':'valve','连接件':'connection','轴承座':'bearing','轴套':'sleeve'}[product.category])))?.id??null;
}
export function migrateCatalog(catalog,categories){
  return catalog.map(p=>({...p,categoryId:categoryIdFor(p,categories)}));
}
export function inCategory(product,id,categories){
  if(id==='all')return true;
  if(id==='uncategorized')return !categoryIdFor(product,categories);
  return categoryPath(categories,categoryIdFor(product,categories)).some(c=>c.id===id);
}
export function categoryOptions(categories,selected,excluded=null){
  return '<option value="">未分类 / 顶级</option>'+categories.filter(c=>!excluded||!categoryPath(categories,c.id).some(n=>n.id===excluded)).map(c=>'<option value="'+escapeHtml(c.id)+'" '+(c.id===selected?'selected':'')+'>'+escapeHtml(categoryPath(categories,c.id).map(n=>n.name).join(' / '))+'</option>').join('');
}
export function saveCategory(categories,{id,name,parentId}){
  name=String(name??'').trim();parentId=parentId||null;
  if(!name)throw new Error('请输入分类名称。');
  if(parentId&&!categories.some(c=>c.id===parentId))throw new Error('请选择有效上级分类。');
  if(id&&categoryPath(categories,parentId).some(c=>c.id===id))throw new Error('分类不能移动到自身或下级目录。');
  if(categories.some(c=>c.id!==id&&c.name===name&&c.parentId===parentId))throw new Error('同级分类名称重复。');
  const node={id:id||'CAT-'+crypto.randomUUID(),name,parentId};
  return {node,categories:[...categories.filter(c=>c.id!==node.id),node]};
}
export function categoryEditor(categories,existing,selected){
  return `<form id="category-editor" data-id="${escapeHtml(existing?.id)}">
    <div class="dialog-body">
      <label>分类名称<input name="name" required maxlength="60" value="${escapeHtml(existing?.name)}"></label>
      <label>上级分类<select name="parent">${categoryOptions(categories,existing?existing.parentId:selected,existing?.id)}</select></label>
    </div>${editorActions('保存分类')}</form>`;
}
