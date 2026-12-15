export function familyRoot(product,catalog,byId=new Map(catalog.map(item=>[item.id,item]))){
  if(!product)return null;
  const seen=new Set();
  let node=product;
  while(node.parentId&&byId.has(node.parentId)){
    if(seen.has(node.id))return product;
    seen.add(node.id);
    node=byId.get(node.parentId);
  }
  return node;
}
export function familyMembers(root,catalog){
  if(!root)return [];
  const children=new Map();
  for(const product of catalog){
    if(!children.has(product.parentId))children.set(product.parentId,[]);
    children.get(product.parentId).push(product);
  }
  const result=[],seen=new Set();
  function visit(product,depth){
    if(seen.has(product.id))return;
    seen.add(product.id);
    result.push({product,depth});
    for(const child of children.get(product.id)??[])visit(child,depth+1);
  }
  visit(root,0);
  return result;
}
export function availableFamilies(visible,catalog){
  const roots=new Map();
  const byId=new Map(catalog.map(item=>[item.id,item]));
  for(const product of visible){
    const root=familyRoot(product,catalog,byId);
    if(root)roots.set(root.id,root);
  }
  return [...roots.values()];
}
