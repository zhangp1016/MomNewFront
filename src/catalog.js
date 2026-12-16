import { orderItems } from './order-items.js';
import {categoryOptions,categoryIdFor} from './categories.js';
import { escapeHtml, appendHistory } from './workflow.js';
import { editorActions } from './surfaces.js';

import { localStore } from './services/local-store.js';
import { validCatalog } from './services/records.js';
import {productReference} from './product-identity.js';
export {productReference};
const seeds=[
  {id:'PR-001',code:'BRZ-1001',name:'精密轴承座',material:'45号钢',category:'轴承座',description:'基础型轴承座，适用于常规安装。',parentId:null},
  {id:'PR-005',code:'BRZ-1001-L',name:'加长型轴承座',material:'45号钢',category:'轴承座',description:'基于精密轴承座的安装结构变型。',difference:'加长安装段，需重新审核工艺。',parentId:'PR-001'},
  {id:'PR-006',code:'BRZ-1001-S',name:'不锈钢轴承座',material:'304 不锈钢',category:'轴承座',difference:'材料变更，独立工艺版本。',parentId:'PR-001'},
  {id:'PR-002',code:'VLV-2040',name:'液压阀块',material:'铝合金',category:'阀块',parentId:null},
  {id:'PR-003',code:'PLT-3060',name:'安装连接板',material:'Q235',category:'连接件',parentId:null},
  {id:'PR-004',code:'SLV-4100',name:'定位轴套',material:'40Cr',category:'轴套',parentId:null}
];
export function loadCatalog(versions,orders){
  return catalogWithProducts(localStore.read('catalog',()=>[...seeds],validCatalog),versions,orders);
}
// Orders and process versions can introduce products. Do not persist the derived list on startup.
export function catalogWithProducts(products,versions,orders){
  const catalog=[...products],names=new Set(products.map(p=>p.name));
  for(const {name,productId} of [...versions,...orders.flatMap(orderItems)]){
    if(names.has(name)||productId&&productId!==productReference(name,[]))continue;
    catalog.push({id:productId||productReference(name,products),code:'',name,parentId:null});
    names.add(name);
  }
  return catalog;
}
export function persistCatalog(catalog){
  localStore.write('catalog',catalog,'categories','versions','orders');
}
export function productEditor(product,parent,categories=[],selectedCategory=null){
  return `<form id="product-editor" data-id="${product?.id??''}" data-parent="${parent?.id??''}">
  <div class="dialog-body">
  ${parent?`<p class="muted">衍生自 ${escapeHtml(parent.name)} · ${escapeHtml(parent.code)}</p>`:''}
  <div class="editor-fields"><label>产品编号<input name="code" maxlength="40" required value="${escapeHtml(product?.code)}"></label><label>产品名称<input name="name" maxlength="80" required value="${escapeHtml(product?.name)}"></label>
  <label>所属分类<select name="categoryId">${categoryOptions(categories,product?categoryIdFor(product,categories):parent?categoryIdFor(parent,categories):selectedCategory)}</select></label><label>材料<input name="material" maxlength="80" value="${escapeHtml(product?.material??parent?.material)}"></label>
  <label>客户<input name="customer" maxlength="80" value="${escapeHtml(product?.customer??parent?.customer)}"></label>
  <label>客户图号<input name="drawingNo" maxlength="80" value="${escapeHtml(product?.drawingNo)}"></label>
  <label>客户料号<input name="partNo" maxlength="80" value="${escapeHtml(product?.partNo)}"></label>
  <label>所属项目<input name="project" maxlength="80" value="${escapeHtml(product?.project)}"></label></div>
  <label>产品说明<textarea name="description" maxlength="500" rows="3">${escapeHtml(product?.description)}</textarea></label>
  ${parent?`<label>差异说明<textarea name="difference" maxlength="500" rows="3" required>${escapeHtml(product?.difference)}</textarea></label>`:''}
  <label>产品图片<input name="photo" type="file" accept="image/png,image/jpeg,image/webp"></label><p class="muted">可选，支持 PNG、JPEG、WebP，最大 1 MB。</p>
  </div>${editorActions('保存产品')}</form>`;
}
export async function productFromForm(form,existing,parent,catalog,referenced,categories=[]){
  const data=new FormData(form);
  const value=name=>String(data.get(name)??'').trim();
  const name=value('name'),code=value('code'),categoryId=value('categoryId')||null;
  if(categoryId&&!categories.some(c=>c.id===categoryId))throw new Error('请选择有效分类。');
  if(!name||!code) throw new Error('请填写产品名称和编号。');
  if(catalog.some(p=>p.id!==existing?.id&&p.code?.toLowerCase()===code.toLowerCase())) throw new Error('内部产品编号必须唯一，同名产品请使用独立编号。');
  if(existing&&existing.name!==name&&referenced) throw new Error('该产品已关联订单或工艺，名称不可直接修改。可新增衍生产品。');
  if(parent&&!value('difference')) throw new Error('请填写与上级产品的差异。');
  const photo=data.get('photo');
  let image=existing?.image;
  if(photo?.size){
    if(photo.size>1024*1024||!['image/png','image/jpeg','image/webp'].includes(photo.type)) throw new Error('请选择不超过 1 MB 的 PNG、JPEG 或 WebP 图片。');
    image=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('图片读取失败'));reader.readAsDataURL(photo);});
  }
  return {...existing,id:existing?.id??'PR-'+crypto.randomUUID(),code,name,parentId:parent?.id??null,categoryId,category:categories.find(c=>c.id===categoryId)?.name??'',material:value('material'),
    customer:value('customer'),drawingNo:value('drawingNo'),partNo:value('partNo'),project:value('project'),
    description:value('description'),difference:value('difference'),image,history:appendHistory(existing,existing?'编辑产品':'新增产品')};
}
