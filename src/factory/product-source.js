import {readWorkspace,request,ServiceError,sitePath} from './api.js';
import {categoryPaths} from './product-directory.js';
import {catalogDefaults,directoryRows,productQuery,setFilter} from './product-catalog.js';
import {lookup} from './ui.js';

const endpoint=p=>sitePath(p)+'/product-catalog';
export const browseProducts=(p,filters,signal)=>request(endpoint(p)+'?'+productQuery(filters),{person:p,signal});
const mark=(p,id,action)=>request(endpoint(p)+'/'+encodeURIComponent(id)+'/mark',{method:'POST',body:{action},person:p});
export function checkRevision(d,result){
  if(result.revision!==d.revision)throw new ServiceError('revision_conflict',409);
}
export async function loadProduct({d,p},id,signal){
  const data=await request(endpoint(p)+'/'+encodeURIComponent(id),{person:p,signal});
  if(signal?.aborted)return;
  checkRevision(d,data);
  // Use the existing authorized snapshot for forms, files, route comparisons and order links.
  for(const key of ['products','versions']){
    if(!data[key])continue;
    const index=new Map(d[key].map(row=>[row.id,row]));
    for(const row of data[key])index.set(row.id,{...index.get(row.id),...row});
    d[key]=[...index.values()];
  }
  const focused=lookup(d.products,id);
  Object.assign(focused,{favorite:data.favorite,family:data.family});
  return focused;
}
export function createProductBrowser({ctx,main,render,handle,toast,showForm}){
  let source,catalog,query,focus,listing,detail,timer,lastOpen='',composing=false;
  let painted,position={},recentOpen='';
  const selecting=new Set();
  const auth=e=>{if(e.status===401||['scope_changed','revision_conflict'].includes(e.code))handle(e);};
  function stopList(){
    clearTimeout(timer);
    listing?.abort();listing=null;
    query=null;
  }
  function stopDetail(){
    detail?.abort();detail=null;focus='';
  }
  function reload(reset=false){
    const input=document.activeElement;
    const selector=input?.matches('[data-pc-dir-filter]')?'[data-pc-dir-filter]':'[data-pc-query]';
    const cursor=main.contains(input)&&input.matches(selector)?[input.selectionStart,input.selectionEnd]:null;
    if(composing&&cursor)return;
    render(reset);
    const next=main.querySelector(selector);
    if(cursor&&next){next.focus({preventScroll:true});next.setSelectionRange(...cursor);}
  }
  // Both panes scroll independently. Keep the tree position across manual
  // collapse, full records and changes in the height of the catalog header.
  function preserve(c){
    if(c!==catalog)position={};
    if(!painted||painted.c!==c)return;
    const tree=main.querySelector('.pc-tree'),results=main.querySelector('.pc-results');
    if(tree?.clientHeight&&tree.scrollTop!==painted.treeTop)position[painted.directory]=tree.scrollTop;
    if(results?.querySelector('.pc-rows,.pc-cards')&&
      (painted.applied!==results.scrollTop||painted.outer!==main.scrollTop)){
      const y=results.getBoundingClientRect().top;
      const anchor=results.scrollTop&&[...results.querySelectorAll('tbody tr,article')].find(el=>el.getBoundingClientRect().bottom>y);
      position.list={key:painted.query,top:results.scrollTop,outer:main.scrollTop,
        id:anchor?.dataset?.id,offset:anchor?anchor.getBoundingClientRect().top-y:0};
    }
  }
  function restore(){
    const {s}=ctx(),c=s.catalog;
    painted={c,query,directory:c.directory};
    const tree=main.querySelector('.pc-tree'),results=main.querySelector('.pc-results');
    if(tree){
      tree.scrollTop=position[c.directory]||0;
      painted.treeTop=tree.scrollTop;
    }
    if(results&&!c.loading&&position.list?.key===query){
      const {top,outer,id,offset}=position.list;
      const anchor=id&&[...results.querySelectorAll('tbody tr,article')].find(el=>el.dataset.id===id);
      results.scrollTop=anchor?anchor.getBoundingClientRect().top-results.getBoundingClientRect().top-offset:top;
      main.scrollTop=outer;
      // A narrower drawer can clamp the offset. Keep the intended position
      // until the user actually scrolls, so closing it restores the same row.
      painted.applied=results.scrollTop;
      painted.outer=main.scrollTop;
    }
  }
  async function list({p,d,s},key){
    stopList();
    const c=s.catalog;
    query=key;
    listing=new AbortController();
    const {signal}=listing;
    c.loading=true;c.error='';
    try{
      const result=await browseProducts(p,c,signal);
      if(signal.aborted||d!==ctx().d||s.view!=='products'||c!==s.catalog||key!==productQuery(c))return;
      checkRevision(d,result);
      c.result=result;c.page=result.page;
      query=productQuery(c);
      if(c.expanded===null)c.expanded=d.productCategories.filter(n=>!n.parentId&&result.facets.categories[n.id]).slice(0,2).map(n=>n.id);
    }catch(e){
      if(signal.aborted||d!==ctx().d)return;
      c.error=e.message;auth(e);
    }
    c.loading=false;listing=null;
    reload();
  }
  async function fetchDetail(context,key){
    stopDetail();
    focus=key;
    const {s,d,p}=context,c=s.catalog,id=s.id;
    detail=new AbortController();
    const {signal}=detail;
    c.detailError='';
    try{
      if(s.full==='approval'){
        const full=await readWorkspace(p,signal);
        if(signal.aborted||ctx().d!==d)return;
        checkRevision(d,full);
        Object.assign(d,{products:full.products,versions:full.versions,approvalReady:true});
      }else{
        await loadProduct(context,id,signal);
        if(signal.aborted||ctx().d!==d)return;
        if(lastOpen!==id){
          lastOpen=id;
          // Reordering "recent" after every step would move the opened row
          // to the top, making Next alternate between the first two products.
          if(c.view==='recent')recentOpen=id;
          else mark(p,id,'open').catch(auth);
        }
      }
    }catch(e){
      if(signal.aborted||ctx().d!==d)return;
      c.detailError=e.message;auth(e);
    }
    detail=null;reload();
  }
  function sync(){
    const context=ctx(),{d,s}=context,c=s.catalog;
    if(painted)preserve(c);
    painted=null;
    if(recentOpen&&(s.view!=='products'||c.view!=='recent')){
      mark(context.p,recentOpen,'open').catch(auth);
      recentOpen='';
    }
    if(s.view!=='products'){
      stopList();stopDetail();lastOpen='';composing=false;
      return;
    }
    if(d!==source||catalog!==c){
      stopList();stopDetail();
      source=d;catalog=c;c.result=null;c.loading=false;c.error=c.detailError='';
      c.selected=[];
      if(c.category&&c.category!=='unclassified'&&!lookup(d.productCategories,c.category))c.category='';
      const categories=categoryPaths(d.productCategories),chosen=lookup(categories,c.category);
      if(chosen)c.expanded=[...new Set([...(c.expanded||[]),...chosen.path.map(n=>n.id)])];
    }
    if(!s.full){
      const key=productQuery(c);
      if(query!==key){
        // Switching views or measuring the card grid can change only the page
        // size. Keep a complete, current result visible if it still fits.
        const r=c.result;
        if(r&&!c.loading&&!c.error&&r.revision===d.revision&&c.page===1&&r.page===1&&
          r.total===r.items.length&&r.total<=c.size&&query===productQuery({...c,size:r.size})){
          query=key;
          c.result={...r,size:c.size};
        }else list(context,key);
      }
    }else if(listing)stopList();
    const key=s.full==='approval'?'approval':(!s.full||s.full==='product')&&s.id?'product-'+s.id:'';
    if(!key){stopDetail();lastOpen='';c.detailError='';}
    else if(key!==focus){
      if(key==='approval'&&d.approvalReady){stopDetail();focus=key;c.detailError='';}
      else fetchDetail(context,key);
    }
    c.detailLoading=!!detail;
  }
  async function favorite(id){
    const {d,s,p}=ctx(),c=s.catalog;
    const row=lookup(c.result?.items,id),item=lookup(d.products,id);
    if(selecting.has(id)||(!row&&!item))return;
    selecting.add(id);
    try{
      const state=await mark(p,id,(row||item).favorite?'unfavorite':'favorite');
      if(d!==ctx().d)return;
      for(const target of [row,item,lookup(c.result?.items,id),lookup(d.products,id)])if(target)target.favorite=state.favorite;
      if(c.view==='favorite'){stopList();c.selected=c.selected.filter(v=>v!==id);}
      if(s.view==='products')reload();
    }catch(e){if(d===ctx().d)handle(e);}
    finally{selecting.delete(id);}
  }
  function filter(key,value){
    const {s}=ctx(),c=s.catalog;
    s.id='';
    setFilter(c,key,value);
    if(key==='category'){
      const chosen=lookup(categoryPaths(ctx().d.productCategories),value);
      if(chosen)c.expanded=[...new Set([...(c.expanded||[]),...chosen.path.map(n=>n.id)])];
    }
    reload(true);
  }
  function click(action,id){
    const {s}=ctx(),c=s.catalog;
    switch(action){
      case 'pc-star':return favorite(id);
      case 'pc-collapse':c.collapsed=!c.collapsed;break;
      case 'pc-fold':c.expanded=c.expanded?.includes(id)?c.expanded.filter(k=>k!==id):[...(c.expanded||[]),id];break;
      case 'pc-mode':c.directory=id;c.directoryQuery='';break;
      case 'pc-node':c.directoryQuery='';return filter(c.directory,id);
      case 'pc-page':return filter('page',Number(id));
      case 'pc-view':return filter('view',c.view===id?'all':id);
      case 'pc-unset':return filter(id,catalogDefaults()[id]);
      case 'pc-deselect':c.selected=[];break;
      case 'pc-more':c.more=!c.more;break;
      case 'pc-clear':Object.assign(c,catalogDefaults(),{collapsed:c.collapsed,directory:c.directory,expanded:c.expanded,size:c.size});s.id='';break;
      case 'pc-manage':return showForm('pc-manage');
      case 'pc-retry':stopList();break;
      case 'pc-detail-retry':stopDetail();break;
    }
    reload();
  }
  function change(el){
    const {s}=ctx(),c=s.catalog;
    const key=el.dataset.pcFilter;
    if(key)return filter(key,key==='size'?Number(el.value):el.value);
    const selection=new Set(c.selected);
    for(const id of el.hasAttribute('data-pc-page')?c.result.items.map(p=>p.id):[el.dataset.pcCheck]){
      if(el.checked)selection.add(id);else selection.delete(id);
    }
    if(selection.size>200)toast('一次最多调整 200 个产品。',true);
    else c.selected=[...selection];
    reload();
  }
  function input(e){
    if(e.target.matches('[data-pc-dir-filter]')){
      const {s,d}=ctx(),tree=main.querySelector('.pc-tree');
      s.catalog.directoryQuery=e.target.value;
      tree.innerHTML=directoryRows(s.catalog,categoryPaths(d.productCategories));
      position[s.catalog.directory]=tree.scrollTop=0;
      return;
    }
    if(!e.target.matches('[data-pc-query]'))return;
    composing=e.isComposing||e.type==='compositionstart';
    stopList();
    if(composing)return;
    const c=ctx().s.catalog;
    setFilter(c,'q',e.target.value);
    const results=main.querySelector('.pc-results');
    if(results)results.inert=true;
    timer=setTimeout(()=>{ctx().s.id='';reload(true);},200);
  }
  main.addEventListener('input',input);
  main.addEventListener('compositionstart',input);
  main.addEventListener('compositionend',input);
  return {sync,restore,change,click};
}
