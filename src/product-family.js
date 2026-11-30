export function familyRoot(product,catalog){
  if(!product)return null;
  const byId=new Map(catalog.map(item=>[item.id,item]));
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
  for(const product of visible){
    const root=familyRoot(product,catalog);
    if(root)roots.set(root.id,root);
  }
  return [...roots.values()];
}
