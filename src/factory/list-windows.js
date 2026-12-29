import {choices,clamp,drawerSteps,fitRows,pageRange,pager} from './list-pages.js';
import {esc,icon} from './ui.js';
import {productCards,productQuery} from './product-catalog.js';
import {createProductSplitter} from './product-splitter.js';

const rowSelector='tbody tr,.cockpit-date-row,.pc-cards>article,[data-list-row],.lp-items>.fx-sheets>.fx-sheet';
const focusSelector='[data-search],[data-pc-query],[data-pc-dir-filter],.pc-sidebar,.pc-divider,[data-list-page],[data-list-size],.lp-view-switch [aria-pressed=true]';
const number=value=>parseFloat(value)||0;

// Keep the current shortcut visible. Move lower priority buttons into the
// same single-choice menu when the drawer or the viewport reduces the width.
function fitTaskFilters(strip){
  if(!strip?.clientWidth)return;
  const buttons=[...strip.querySelectorAll('button[data-do=list-filter]')];
  const options=strip.querySelector('select').options;
  buttons.forEach((button,i)=>{button.hidden=false;options[i].hidden=true;});
  for(let i=buttons.length-1;i>=0&&strip.scrollWidth>strip.clientWidth;i--){
    if(buttons[i].getAttribute('aria-pressed')==='true')continue;
    buttons[i].hidden=true;
    options[i].hidden=false;
  }
}

function measure(box){
  const header=box.querySelector('thead,.cockpit-date-heading');
  const head=header&&getComputedStyle(header).position!=='absolute'?header.getBoundingClientRect().height:0;
  const sample=[...box.querySelectorAll(rowSelector)].slice(0,24);
  if(!sample.length)return;
  const parent=sample[0].parentElement,group=getComputedStyle(parent);
  // Paged cards use a grid, including single-column queues. Board lanes
  // scroll independently and table rows keep their complete-row pagination.
  const grid=group.display==='grid';
  // auto-fit reports unused columns as 0px on sparse pages. They still
  // belong to the capacity, otherwise the pager jumps on the final page.
  const columns=grid?group.gridTemplateColumns.split(/\s+/).length:1;
  const style=getComputedStyle(box);
  // Resources scroll the grid itself. Products wrap it in a scroll window.
  const inset=grid&&parent!==box?number(group.paddingTop)+number(group.paddingBottom):0;
  const height=box.clientHeight-number(style.paddingTop)-number(style.paddingBottom)-inset;
  const gap=number(group.rowGap);
  const heights=sample.map(node=>{
    const css=getComputedStyle(node);
    return node.getBoundingClientRect().height+number(css.marginTop)+number(css.marginBottom);
  });
  const complete=grid&&parent.matches('[data-complete-rows],.pc-cards,.rs-spec-grid,.tk-grid');
  const size=fitRows(height,head,heights,columns,gap,{grid,includePartial:grid&&!complete});
  return {geometry:[box.clientWidth,height,head,columns,gap,grid].join('/'),size,complete};
}

function reveal(box,row,lanes){
  if(lanes){
    row.scrollIntoView({block:'nearest',inline:'nearest'});
    return;
  }
  const bounds=box.getBoundingClientRect(),rect=row.getBoundingClientRect();
  const fixed=box.querySelector('thead,.cockpit-date-heading');
  const sticky=fixed&&getComputedStyle(fixed).position!=='absolute'?fixed.getBoundingClientRect().height:0;
  const top=bounds.top+sticky,bottom=bounds.top+box.clientHeight;
  if(rect.top<top||rect.height>bottom-top)box.scrollTop+=rect.top-top;
  else if(rect.bottom>bottom)box.scrollTop+=rect.bottom-bottom;
}

// Navigation state is scoped to this authenticated mount. Only the numeric
// page size and directory width persist, never filters, row IDs or business data.
export function createListWindows({ctx,main,drawer,render,restoreCatalog}){
  const {p}=ctx();
  const prefix='minimom-list:'+p.workshop.id+':'+p.id+':';
  const bindDirectory=createProductSplitter(main,prefix+'products/directory',schedule);
  const slots=new Map();
  let active,previous,raf,focus,across;
  const short=matchMedia('(max-height:570px), (max-width:760px)');
  const tallPhone=matchMedia('(max-width:760px) and (min-height:741px)');
  const libraryPhone=matchMedia('(max-width:760px) and (min-height:571px)');
  const shortDesktop=matchMedia('(width > 900px) and (max-height:570px)');
  const observer=new ResizeObserver(schedule);
  function schedule(){
    cancelAnimationFrame(raf);
    raf=requestAnimationFrame(resize);
  }
  function register(name,layout,signature){
    const key=name+'/'+layout;
    let state=slots.get(key);
    if(!state){
      let fixed=0;
      try{fixed=Number(localStorage.getItem(prefix+key));}catch{}
      if(!choices(name).includes(fixed))fixed=0;
      state={key,name,layout,fixed,size:fixed||10};
      slots.set(key,state);
    }
    if(signature!==state.signature){
      // A filter can change card heights without changing the viewport.
      state.geometry=null;
      Object.assign(state,{signature,page:1,top:0,left:0,limits:new Map(),tracks:null,mark:'',reveal:'',headLeft:0,chipLeft:0,metricLeft:0});
    }
    // The gallery and its table use independent page sizes, but show the same
    // filtered sequence. Keep the last viewed item or the start of this page.
    if(['visuals','tasks','resources','models'].includes(name)&&previous?.state.name===name&&previous.state!==state&&
      layout!=='lanes'&&!previous.lanes&&previous.state.signature===signature){
      const {state:old,ids,range}=previous;
      const mark=ids.indexOf(old.mark);
      const index=mark>=range.start&&mark<range.end?mark:range.start;
      state.page=1+Math.floor(index/state.size);
      state.mark=old.mark;
      state.reveal=ids[index]||'';
      state.top=0;
    }
    return state;
  }
  function begin(){
    observer.disconnect();
    cancelAnimationFrame(raf);
    previous=active;
    if(active?.box?.clientHeight){
      const {box,state}=active;
      const compact=main.querySelector('.lp-compact');
      // On rotation keep the shortcuts usable. A focused desktop search alone
      // must not open a floating panel over the task or resource controls.
      state.open=compact?compact.open:!['tasks','resources'].includes(ctx().s.view)&&
        !!main.querySelector('.lp-head .fx-usage, .lp-head :focus:not(.lp-view-switch button)');
      state.top=box.scrollTop;
      state.left=box.scrollLeft;
      state.chipLeft=main.querySelector('.lp-chips')?.scrollLeft||0;
      state.headLeft=main.querySelector('.lp-head .fx-actions')?.scrollLeft||0;
      state.metricLeft=main.querySelector('.cockpit-kpis')?.scrollLeft||0;
      if(active.lanes)state.tracks=new Map([...box.querySelectorAll('[data-stage]')].map(lane=>
        [lane.dataset.stage,lane.querySelector('.cockpit-cards,.lp-track')?.scrollTop||0]));
    }
    active=null;
    const {s}=ctx();
    if(s.view==='products'&&!s.full){
      const c=s.catalog,layout=productCards(s)?'cards':'table';
      const state=register('products',layout,productQuery({...c,size:null,page:null}));
      if(c.size!==state.size){
        // The two layouts can have different server page sizes. Follow the open product.
        const selected=previous?.product&&previous.id===s.id&&previous.selected>=0;
        const anchor=selected?previous.selected:(c.page-1)*c.size;
        if(selected)state.reveal=s.id;
        c.page=1+Math.floor(anchor/state.size);
        c.size=state.size;
      }
      state.page=c.page;
      if(across&&across.query===productQuery(c)&&!c.loading&&c.result?.page===c.page){
        s.id=c.result.items.at(across.delta>0?0:-1)?.id||'';
        across=null;
      }
      if(across&&(across.query!==productQuery(c)||c.error))across=null;
    }else across=null;
  }
  function use(data){active=data;}
  function product(c,cards,id){
    const state=slots.get('products/'+(cards?'cards':'table'));
    const ready=!c.error&&!c.loading&&!!c.result;
    const result=c.result;
    const range=pageRange(result?.total||0,c.page,c.size);
    const ids=ready?result.items.map(p=>p.id):[];
    const index=ids.indexOf(id);
    use({state,range,ids,product:true,loading:c.loading,selected:index<0?-1:range.start+index});
    return pager(range,{name:'products',fixed:state.fixed,disabled:!ready});
  }
  function resize(){
    if(!active||active.splitter?.dragging||!active.box?.clientHeight)return;
    fitTaskFilters(active.taskStrip);
    active.splitter?.refresh();
    const {state,box,range}=active;
    if(active.width!=null&&active.width!==box.clientWidth){
      active.width=box.clientWidth;
      // A divider or window resize can move the open card to a different row.
      const selected=active.id&&box.querySelector('[data-selected=true]');
      if(selected)reveal(box,selected,active.lanes);
    }
    // Card grids reflow beside the detail drawer. Keep unrelated tables stable.
    if(active.lanes||state.fixed||!drawer.hidden&&!['visuals','products','tasks','resources','models'].includes(state.name))return;
    if(!range.total||box.inert||box.getAttribute('aria-busy')==='true')return;
    const result=measure(box);
    if(!result?.size)return;
    // A second pass can reveal a taller row than the initial sample. Only
    // shrink an estimate, never grow it again just because that row moved.
    const same=result.geometry===state.geometry;
    if(same&&(!result.complete||!state.measuring||result.size>=range.size)){
      state.measuring=false;
      return;
    }
    state.measuring=result.size>range.size;
    state.geometry=result.geometry;
    if(result.size!==range.size)sizeTo(result.size);
  }
  function sizeTo(size){
    const {state,range,ids,selected,product,box}=active;
    const base=product||active.serverPaged?range.start:0;
    let anchor=state.mark?ids.indexOf(state.mark):-1;
    if(anchor<0||anchor+base<range.start||anchor+base>=range.end)anchor=range.start-base;
    const marked=box?.querySelector('.lp-last');
    const markedVisible=marked&&marked.getBoundingClientRect().bottom>box.getBoundingClientRect().top&&
      marked.getBoundingClientRect().top<box.getBoundingClientRect().bottom;
    if(selected<0&&!markedVisible&&box?.scrollTop>0){
      const top=box.getBoundingClientRect().top+(box.querySelector('thead,.cockpit-date-heading')?.offsetHeight||0);
      const first=[...box.querySelectorAll(rowSelector)].find(row=>row.getBoundingClientRect().bottom>top);
      const visible=ids.indexOf(first?.dataset.id);
      if(visible>=0)anchor=visible;
    }
    const index=selected>=0?selected:anchor+base;
    state.size=size;
    state.page=Math.floor(index/size)+1;
    state.reveal=ids[index-base];
    if(product)Object.assign(ctx().s.catalog,{size,page:state.page});
    render();
  }
  function tools(){
    const head=main.querySelector('.lp-head');
    if(!head||!short.matches||ctx().s.full)return;
    const title=main.querySelector('h1')?.textContent||'列表';
    const searched=head.querySelector('[data-search],[data-pc-query]')?.value.trim();
    const filtered=head.querySelector('[data-action=clear-order-filters],[data-do=pc-unset]')||
      [...head.querySelectorAll('select:not(.tk-more select)')].some(el=>el.selectedIndex>0);
    const compact=document.createElement('details');
    compact.className='lp-compact';
    compact.open=previous?.state===active.state&&!!active.state.open;
    compact.innerHTML=`<summary><strong>${esc(title)}</strong><span>${icon('filter')}${searched?'已搜索':filtered?'已筛选':'筛选与操作'} ${icon('chevron')}</span></summary><div></div>`;
    const controls=compact.lastElementChild;
    const heading=main.querySelector('.pc-page>.fx-heading');
    if(heading){
      controls.classList.add('pc-page');
      controls.dataset.dir=heading.parentElement.dataset.dir;
      controls.append(heading);
    }
    controls.append(head);
    main.prepend(compact);
    if(active.state.name==='tasks'){
      const toolbar=head.querySelector('.tk-toolbar');
      const top=document.createElement('div');
      top.className='tk-compact';
      compact.replaceWith(top);
      top.append(compact,toolbar.querySelector('.lp-view-switch'));
      top.after(toolbar);
    }else if(active.product&&(libraryPhone.matches||shortDesktop.matches)){
      const toolbar=head.querySelector('.pc-toolbar');
      const manage=toolbar.querySelector('.pc-mobile-manage');
      if(manage&&libraryPhone.matches)heading.querySelector('.fx-actions').append(manage);
      main.querySelector('.pc-list').prepend(toolbar);
    }else if(tallPhone.matches||(head.querySelector('.rs-results-tools')&&libraryPhone.matches)){
      const strip=head.querySelector('.rs-results-tools,.lp-chips,.cockpit-kpis');
      if(strip)compact.after(strip);
    }
    const nav=head.querySelector('.rs-workspaces');
    if(nav)compact.after(nav);
    controls.scrollTop=active.state.toolsTop||0;
    const owner=active.state;
    compact.ontoggle=()=>{
      if(compact.open)controls.scrollTop=owner.toolsTop||0;
    };
    controls.onscroll=()=>{owner.toolsTop=controls.scrollTop;};
  }
  function bind(){
    main.classList.toggle('lp-list',!!active);
    if(!active){delete main.dataset.list;focus=null;return;}
    const {s}=ctx();
    const {state,product,lanes}=active;
    main.dataset.list=state.name;
    tools();
    if(state.name==='tasks'){
      active.taskStrip=main.querySelector('.tk-toolbar .lp-chips');
      fitTaskFilters(active.taskStrip);
    }
    if(product)active.splitter=bindDirectory();
    const box=active.box=main.querySelector(product?'.pc-results':
      ':scope>.cockpit-scroll,:scope>.table-wrap,:scope>.fx-field-board,:scope>.lp-items,:scope>.ui-empty,.fx-book-page>.lp-items,.fx-book-page .fx-queue')||
      main.querySelector(':scope>.lp-head+*, :scope>.lp-compact+*');
    if(!box)return;
    box.classList.add('lp-window');
    if(!box.hasAttribute('tabindex'))box.tabIndex=0;
    if(!box.hasAttribute('aria-label'))box.setAttribute('aria-label','列表内容');
    if(!box.hasAttribute('role'))box.setAttribute('role','region');

    // Sticky headers and cell borders affect row offsets. Restore the catalog
    // with its final scroll container and toolbar, before revealing a selection.
    if(product)restoreCatalog();
    if(product||state.name==='visuals'||box.matches('.tk-grid,.rs-spec-grid')||lanes&&state.name==='tasks')active.width=box.clientWidth;
    const same=state===previous?.state;
    active.id=s.full==='approval'?s.reviewId:s.full?'':s.id;
    const closed=same&&previous.id&&!active.id&&!state.turning;
    if(!product&&!state.turning)box.scrollTop=state.top;
    box.scrollLeft=state.left;
    const chips=main.querySelector('.lp-chips'),actions=main.querySelector('.lp-head .fx-actions'),metrics=main.querySelector('.cockpit-kpis');
    if(chips){
      chips.scrollLeft=state.chipLeft;
      // Filter changes reset pagination. Keep the chosen category in the strip on a narrow screen.
      const current=chips.querySelector('[aria-pressed=true]');
      if(chips.closest('.rs-results-tools')&&current&&chips.scrollWidth>chips.clientWidth){
        const bounds=chips.getBoundingClientRect(),item=current.getBoundingClientRect();
        if(item.left<bounds.left||item.right>bounds.right){
          chips.scrollLeft+=(item.left+item.right-bounds.left-bounds.right)/2;
        }
      }
    }
    if(actions)actions.scrollLeft=state.headLeft;
    if(metrics)metrics.scrollLeft=state.metricLeft;
    if(lanes)for(const lane of box.querySelectorAll('[data-stage]')){
      const track=lane.querySelector('.cockpit-cards,.lp-track');
      if(track)track.scrollTop=state.tracks?.get(lane.dataset.stage)||0;
    }
    if(active.id&&active.selected>=0)state.mark=active.id;
    const locate=state.reveal||state.mark;
    const row=locate&&[...box.querySelectorAll(rowSelector+',.cockpit-card-main,.fx-task-card')].find(el=>el.dataset.id===locate);
    if(row&&box.clientHeight){
      const record=row.closest('.cockpit-card')||row;
      if(!active.id&&locate===state.mark)record.classList.add('lp-last');
      if(state.reveal||closed||active.id&&(!same||active.id!==previous.id||active.width!==previous.width)){
        reveal(box,record,lanes);
        if(closed)(row.matches('button')?row:row.querySelector('button[data-do=select],button[data-action=order]'))?.focus({preventScroll:true});
      }
      state.reveal='';
    }
    if(!drawer.hidden&&active.selected>=0){
      drawer.querySelector('header')?.insertAdjacentHTML('afterend',drawerSteps(active));
    }
    state.turning=false;
    if(focus){
      const el=(focus.drawer?drawer:main).querySelector(focus.selector);
      if(el&&!el.disabled){
        el.focus({preventScroll:true});
        if(focus.cursor)el.setSelectionRange(...focus.cursor);
        focus=null;
      }else if(!active.loading)focus=null;
    }
    observer.observe(box);
    schedule();
  }
  function preserveFocus(){
    const input=document.activeElement;
    if(!main.contains(input))return;
    const selector=focusSelector.split(',').find(q=>input.matches(q));
    if(selector)focus={selector,cursor:input.type==='search'?[input.selectionStart,input.selectionEnd]:null};
  }
  function turn(value,from){
    if(!active)return;
    const {range,state,product}=active;
    const page=clamp(value,range.pages);
    if(page===range.page){if(from?.matches('input'))from.value=page;return;}
    const {s}=ctx();
    if(s.full==='approval')s.reviewId=s.compareFrom='';
    if(!s.full)s.id='';
    state.page=page;state.mark=state.reveal='';state.turning=true;
    if(product)s.catalog.page=page;
    if(from?.dataset.listMove)focus={selector:'[data-list-move="'+from.dataset.listMove+'"]'};
    render(true);
  }
  function setSize(value){
    if(!active)return;
    const state=active.state;
    state.fixed=choices(state.name).includes(Number(value))?Number(value):0;
    state.geometry=null;
    try{
      if(state.fixed)localStorage.setItem(prefix+state.key,String(state.fixed));
      else localStorage.removeItem(prefix+state.key);
    }catch{}
    sizeTo(state.fixed||measure(active.box)?.size||10);
  }
  function step(delta){
    if(!active||active.selected<0||![-1,1].includes(delta))return;
    const {s}=ctx(),{selected,range,product,ids,state}=active;
    const next=selected+delta;
    if(next<0||next>=range.total)return;
    const id=ids[next-(product?range.start:0)];
    focus={drawer:true,selector:'[data-do=list-record][data-id="'+delta+'"]'};
    if(!id&&product){
      s.catalog.page=Math.floor(next/range.size)+1;
      across={query:productQuery(s.catalog),delta};
      state.turning=true;
      s.id='';
    }else{
      if(s.returnTo?.target===s.view&&s.returnTo.id===s.id)s.returnTo={...s.returnTo,id};
      s.id=id;
      state.turning=next<range.start||next>=range.end;
      state.reveal=id;
    }
    s.reveal=s.revealAsset='';
    render(true);
  }
  function more(key){
    const limits=active?.state.limits;
    if(!limits?.has(key))return;
    limits.set(key,limits.get(key)+24);
    render();
  }
  function closeTools(event){
    const open=main.querySelector('.lp-compact[open]');
    if(open&&!open.contains(event.target))open.open=false;
  }
  function dismissTools(){
    const open=main.querySelector('.lp-compact[open]');
    if(!open)return false;
    open.open=false;
    open.querySelector('summary').focus({preventScroll:true});
    return true;
  }
  main.addEventListener('pointerdown',closeTools);
  function reflow(){if(active)render();}
  const queries=[short,tallPhone,libraryPhone,shortDesktop];
  for(const query of queries)query.addEventListener('change',reflow);
  function destroy(){
    main.removeEventListener('pointerdown',closeTools);
    for(const query of queries)query.removeEventListener('change',reflow);
    observer.disconnect();cancelAnimationFrame(raf);slots.clear();
  }
  return {begin,register,use,product,preserveFocus,bind,turn,setSize,step,more,dismissTools,destroy};
}
