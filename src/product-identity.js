// Product names, customer part numbers and drawing labels are not keys.
export function resolveProduct(record,catalog){
  if(!record)return;
  if(record.productId)return catalog.find(p=>p.id===record.productId);
  const matches=catalog.filter(p=>p.name===record.name);
  return matches.length===1?matches[0]:undefined;
}

export function productReference(name,catalog,id){
  const p=resolveProduct({name,productId:id},catalog);
  if(p)return p.id;
  if(id)throw new Error('关联产品已不可用，请重新选择。');
  if(catalog.some(p=>p.name===name))throw new Error('发现同名产品，请按内部件号选择产品。');
  return 'PR-LOCAL-'+Array.from(new TextEncoder().encode(name),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function productLabel(p,catalog){
  return catalog.some(item=>item.id!==p.id&&item.name===p.name)?p.name+' 〔'+(p.code||p.id)+'〕':p.name;
}

export function readProduct(value,catalog){
  const name=value.trim();
  const matches=catalog.filter(p=>productLabel(p,catalog)===name);
  if(matches.length===1)return {name:matches[0].name,productId:matches[0].id};
  return {name,productId:productReference(name,catalog)};
}

// Both sides must agree if either has an identity. Name-only comparison is
// reserved for records predating the catalog, before hydration.
export function sameProduct(a,b){
  if(!a||!b||a.unresolvedProduct||b.unresolvedProduct)return false;
  return a.productId||b.productId?Boolean(a.productId&&a.productId===b.productId):a.name===b.name;
}
export function identify(record,catalog){
  if(record.productId)return record;
  const p=resolveProduct(record,catalog);
  return p?{...record,productId:p.id}:{...record,unresolvedProduct:true};
}
export function identifyOrder(order,catalog){
  return order.items?{...order,items:order.items.map(item=>identify(item,catalog))}:identify(order,catalog);
}
