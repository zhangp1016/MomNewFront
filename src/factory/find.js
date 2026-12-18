import {esc,icon,tag,text,purposes} from './ui.js';
import {browseProducts} from './product-source.js';

// Search the current authorized projection only. No persistent index or cached query history.
export function matches(d,query,can=()=>false){
  const words=query.trim().toLowerCase().split(/\s+/);
  const found=[];
  const add=(view,kind,symbol,id,title,detail,...aliases)=>{
    const values=[title,detail,...aliases].filter(Boolean).map(v=>v.toLowerCase());
    if(!words.every(w=>values.some(v=>v.includes(w))))return;
    const priority=values.includes(words[0])?0:values[0].startsWith(words[0])?1:2;
    found.push({view,kind,symbol,id,title,detail,priority});
  };
  if(can('workshop.edit'))for(const a of d.areas||[])add('settings','车间','shop',a.id,a.name,a.code);
  for(const o of d.orders||[]){
    const lines=o.items||[];
    const batches=lines.flatMap(l=>l.batches.map(b=>b.batchNo));
    add('orders','订单','clipboard',o.id,o.orderNo,o.productName+' · '+o.customer.name,...batches,...lines.map(l=>l.productName),o.reference,...(o.deliveries||[]).map(doc=>doc.number));
  }
  for(const a of d.stations||[])add(a.active?'workshop':'stations','工位','machine',a.id,a.code,[d.areas?.find(x=>x.id===a.areaId)?.name,a.name].filter(Boolean).join(' · '),a.owner);
  for(const x of d.transfers||[])add('transfers','交接','process',x.id,x.batchNo,x.sourceArea+' → '+x.targetArea,x.product,x.orderNo);
  for(const x of d.inspections||[])add('quality','质检','shield',x.batch.id,x.batch.batchNo,x.productName,x.orderNo);
  for(const p of d.products||[])add('products','产品','product',p.id,p.code,p.name+' · '+p.drawingNo,p.customer,p.material,p.partNo,...(p.files||[]).map(f=>f.name));
  for(const r of d.resources||[])add('resources','资源','layers',r.id,r.code,r.name,r.brand,...r.assets.flatMap(a=>[a.code,a.location]),
    ...(r.active&&can('models.read')?(r.models||[]).filter(m=>m.purpose==='display'&&m.validation!=='revoked'&&/\.glb$/i.test(m.fileName)).map(m=>m.fileName):[]));
  if(can('models.read'))for(const m of d.sceneModels||[]){
    if(!m.builtin&&!m.resourceId)add('resources','三维外观','product',m.id,m.code,m.name);
  }
  if(can('models.read'))for(const r of d.resources||[])for(const m of r.models||[]){
    if(m.purpose==='display'||!r.active||m.validation==='revoked')continue;
    add('resources','工程模型','layers',m.id,m.fileName||r.name,[r.code,m.version,purposes[m.purpose],m.target,m.preferred?'推荐':''].filter(Boolean).join(' · '),
      r.code,r.name,m.version,m.source,m.notes,m.sha256,...r.assets.map(a=>a.code));
  }
  for(const t of d.tasks||[])add('tasks','任务','tasks',t.id,t.batchNo+' · '+t.name,t.stationCode+' · '+t.product,t.orderNo,t.operator,t.batchNo);
  for(const p of d.people||[])add('staff','人员','user',p.id,p.code,p.name,p.login);
  return found.sort((a,b)=>a.priority-b.priority).slice(0,15);
}

export function quickFind(dialog,context,go){
  const search=dialog.querySelector('input'),list=dialog.querySelector('[role=listbox]');
  let results=[],index=0,timer,searching;
  function openSelected(i){
    const hit=results[i];
    if(hit){dialog.close();go(hit.view,hit.id,'',hit.kind==='工程模型'?{resourceTab:'engineering',modelTarget:'',modelState:'',modelFormat:'',modelPurpose:''}:
      hit.kind==='三维外观'?{resourceTab:'models',filter:'all'}:{});}
  }
  function mark(i){
    index=i;
    for(const option of list.querySelectorAll('[role=option]'))option.setAttribute('aria-selected',String(Number(option.dataset.index)===index));
    const current=list.querySelector('[aria-selected=true]');
    if(current){
      search.setAttribute('aria-activedescendant',current.id);
      current.scrollIntoView({block:'nearest'});
    }else search.removeAttribute('aria-activedescendant');
  }
  function paint(q,note=''){
    list.innerHTML=results.map((item,i)=>`<button type="button" id="fx-item-${i}" tabindex="-1" data-index="${i}" role="option">
      ${icon(item.symbol)}<span>${text(item.title,item.detail)}</span>${tag(item.kind)}</button>`).join('');
    dialog.querySelector('[role=status]').textContent=note||(q?(results.length?'↑ ↓ 选择，回车打开':'没有找到符合条件的授权记录。'):'可按订单、批次、工位、交接、产品、资源、工程模型或人员查找。');
    mark(0);
  }
  function update(){
    clearTimeout(timer);searching?.abort();
    const q=search.value.trim(),{d,p,can}=context();
    const remote=q&&d.productCatalog?.compact&&can('products.read');
    results=q?matches(remote?{...d,products:[]}:d,q,can):[];
    paint(q,remote?'正在检索产品…':'');
    if(!remote)return;
    searching=new AbortController();
    const {signal}=searching;
    timer=setTimeout(async()=>{
      try{
        const r=await browseProducts(p,{q,mode:'quick',size:15},signal);
        if(signal.aborted||!dialog.open||context().d!==d)return;
        const hits=r.items.map(item=>({kind:'产品',view:'products',symbol:'product',id:item.id,title:item.code,
          detail:[item.name,item.drawingNo,item.customer,item.partNo,!item.active?'停用':''].filter(Boolean).join(' · '),
          priority:[item.code,item.drawingNo,item.partNo,item.name].some(v=>v?.toLowerCase()===q.toLowerCase())?0:1}));
        results=[...results,...hits].sort((a,b)=>a.priority-b.priority).slice(0,15);
        paint(q);
      }catch(e){if(!signal.aborted)paint(q,'产品检索失败，'+e.message);}
    },150);
  }
  list.addEventListener('click',e=>{
    const option=e.target.closest('[data-index]');
    if(option)openSelected(Number(option.dataset.index));
  });
  search.addEventListener('input',e=>{if(!e.isComposing)update();});
  search.addEventListener('compositionend',update);
  search.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dialog.close();return;}
    if(!results.length)return;
    if(e.key==='Enter'){e.preventDefault();openSelected(index);}
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();
      mark((index+(e.key==='ArrowUp'?-1:1)+results.length)%results.length);
    }
  });
  dialog.querySelector('[aria-label=关闭]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{clearTimeout(timer);searching?.abort();search.value='';list.replaceChildren();results=[];});
  return ()=>{dialog.showModal();update();search.focus();};
}

export const searchBox=`<dialog class="fx-quick fx-modal-search" aria-label="搜索车间">
  <div>${icon('search')}<input type="search" role="combobox" aria-expanded="true" aria-autocomplete="list"
   aria-controls="fx-hits" maxlength="120" autocomplete="off" aria-label="搜索编号或名称" placeholder="搜索编号或名称">
   <button class="fx-close" aria-label="关闭" type="button">${icon('close')}</button></div>
  <div id="fx-hits" role="listbox" aria-label="匹配记录"></div>
  <p role="status"></p></dialog>`;
