// Order only the files already visible to the current person. Batch views
// keep the original package even after a new drawing is activated.
export function productFiles(product,routes){
  const active=routes.filter(v=>v.effective&&v.state==='published');
  // A drawing can support multiple alternatives. Never flatten their files.
  const applicable=new Set(active.length===1?active[0].files.map(f=>f.id):[]);
  const current=[],others=[];
  for(const f of product.files){
    const selected=f.kind==='drawing'&&product.currentDrawing?
      f.version===product.currentDrawing:applicable.has(f.id);
    (selected?current:others).push(f);
  }
  current.sort((a,b)=>Number(b.kind==='drawing')-Number(a.kind==='drawing'));
  return {current,others};
}
