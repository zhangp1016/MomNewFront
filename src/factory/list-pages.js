import {esc,icon} from './ui.js';

const units={orders:'单',resources:'个规格',tasks:'道工序',quality:'个批次',transfers:'批',products:'个产品',
  engineering:'份模型',visuals:'款外观',models:'款',staff:'人',settings:'个车间',audit:'条记录',approval:'项',receipts:'份',drafts:'份',cancelled:'单'};
const maxPageSize=100;
export const choices=name=>name==='products'?[10,20,50,maxPageSize]:[10,20,50];
export const clamp=(value,limit)=>Math.min(Math.max(1,Math.trunc(Number(value))||1),Math.max(1,limit));

export function pageRange(total,page,size){
  const pages=Math.max(1,Math.ceil(total/size));
  page=clamp(page,pages);
  const start=(page-1)*size;
  return {total,page,size,pages,start,end:Math.min(start+size,total)};
}

// Use the measured line pitch, including grid gaps. A tall, wrapped record can
// scroll inside the window without shifting page boundaries on every click.
export function fitRows(height,header,heights,columns=1,gap=0,{includePartial=false,grid=columns>1}={}){
  const sample=heights.filter(h=>h>0).sort((a,b)=>a-b);
  if(!sample.length)return null;
  const pitch=sample[Math.floor((sample.length-1)/2)]+gap;
  columns=Math.min(maxPageSize,Math.max(1,columns));
  if(grid||includePartial){
    // Measure row maxima, including a wrapped title or a second readiness line.
    // Estimate beyond the first server page, never add a sliver as a whole row.
    const cap=Math.floor(maxPageSize/columns)*columns;
    let top=header,count=0;
    while(count<cap){
      const row=Math.max(0,...heights.slice(count,count+columns))||pitch-gap;
      if(count&&(includePartial?top>=height-0.5:top+row>height+0.5))break;
      top+=row+gap;
      count+=columns;
    }
    return includePartial&&count===cap&&top<height-0.5?maxPageSize:count;
  }
  const lines=Math.max(1,Math.floor((height-header+gap+0.5)/pitch));
  return Math.min(lines,Math.floor(maxPageSize/columns))*columns;
}

export function pager(range,{name,fixed=0,extra='',disabled=false}){
  const {total,page,size,pages,start,end}=range;
  const product=name==='products';
  const move=(delta,label)=>`<button type="button" data-do="${product?'pc-page':'ops-page'}" data-id="${page+delta}"
    data-list-move="${delta}" aria-label="${label}" title="${label}" ${disabled||page+delta<1||page+delta>pages?'disabled':''}>${icon('arrow')}</button>`;
  return `<nav class="fx-page-nav${product?' pc-pagination':''}" aria-label="记录分页">
    <span class="lp-count" aria-live="polite">${total?start+1+'–'+end+' / ':''}共 ${total} ${units[name]||'条'}</span>${extra}
    <select aria-label="每页条数" data-list-size ${product?'data-pc-filter="size"':''} ${disabled?'disabled':''}>
      <option value="auto" ${!fixed?'selected':''}>按屏${!fixed&&total?' · '+size+' 条':''}</option>
      ${choices(name).map(n=>`<option value="${n}" ${fixed===n?'selected':''}>${n} 条 / 页</option>`).join('')}
    </select>
    <div class="lp-jump">${move(-1,'上一页')}<label><span>第</span><input type="number" inputmode="numeric" min="1" max="${pages}"
      data-list-page aria-label="跳转页码" title="输入页码，回车跳转" value="${page}" style="--digits:${String(pages).length}" ${disabled||pages===1?'disabled':''}> / ${pages} 页</label>${move(1,'下一页')}</div>
  </nav>`;
}

export function quickFilters(label,values,active,extra=''){
  return `<div class="lp-chips" role="group" aria-label="${esc(label)}">${values.map(([key,text,count])=>
    `<button type="button" data-do="list-filter" data-id="${esc(key)}" aria-pressed="${key===active}">${esc(text)}${count==null?'':' <b>'+count+'</b>'}</button>`).join('')}${extra}</div>`;
}

export function viewSwitcher(action,label,active,board=false){
  const views=[['cards','卡片','grid'],['table','列表','list']];
  if(board)views.push(['board','看板','board']);
  return `<div class="lp-view-switch" role="group" aria-label="${esc(label)}">${views.map(([key,text,pic])=>
    `<button type="button" data-do="${esc(action)}" data-id="${key}" aria-pressed="${key===active}">${icon(pic)}${text}</button>`).join('')}</div>`;
}

export function filterKey(s,name=s.full||s.view){
  const {q='',filter='',areaFilter=''}=s;
  if(name==='orders'){
    const {stageFilter,filter,customer,area,metric,orderSort,query=''}=s.orders;
    return JSON.stringify([stageFilter,filter,customer,area,metric,orderSort,query.trim()]);
  }
  const fields={
    tasks:[areaFilter,s.taskStation],transfers:[areaFilter],resources:[areaFilter,s.availability],models:[s.availability],
    visuals:[s.visualUse,s.visualState],engineering:[s.modelRelease,s.modelPurpose,s.modelFormat,s.modelState,s.modelTarget]
  };
  return JSON.stringify([q.trim(),filter,...(fields[name]||[]).map(v=>v||'')]);
}

export function pageOf(ctx,rows,getId=row=>row.id,options={}){
  const {s,d,lists}=ctx;
  const {name=s.full||s.view,layout='table',signature=filterKey(s,name),extra=''}=options;
  const lanes=layout==='lanes';
  const ids=rows.map(getId);
  const model=lists?.register(name,layout,signature);
  // Pure renderers and offline consumers can use the snapshot's default size.
  if(!model&&s.paging?.signature!==signature)s.paging={signature,page:1,size:d.productionIndex?.pageSize||36};
  const state=model||s.paging;
  const size=lanes?Math.max(1,rows.length):state.size;
  const selection=s.full==='approval'?s.reviewId:s.full?'':s.id;
  const selected=selection?ids.indexOf(selection):-1;
  if(selected>=0)state.page=Math.floor(selected/size)+1;
  const range=pageRange(rows.length,state.page,size);
  state.page=range.page;
  const items=rows.slice(range.start,range.end);
  const bar=lanes?'':pager(range,{name,fixed:state.fixed,extra});
  lists?.use({state,ids,range,selected,lanes});
  function lane(key,records,html){
    const index=s.id?records.findIndex(r=>getId(r)===s.id):-1;
    const limit=Math.max(state.limits?.get(key)||24,Math.ceil((index+1)/24)*24);
    if(state.limits)state.limits.set(key,limit);
    const remaining=records.length-limit;
    return records.slice(0,limit).map(html).join('')+(remaining>0?
      `<button type="button" class="ui-secondary lp-more" data-do="list-lane" data-id="${esc(key)}">继续查看 · 还有 ${remaining} 条</button>`:'');
  }
  return {items,bar,range,lane,wrap:(head,content)=>`<div class="lp-head">${head}</div>${content}${bar}`};
}

export function drawerSteps(active){
  if(!active||active.selected<0||active.range.total<2)return '';
  const {selected,range:{total}}=active;
  const step=(delta,label)=>`<button type="button" data-do="list-record" data-id="${delta}"
    ${selected+delta<0||selected+delta>=total?'disabled':''}>${icon('arrow')}${label}</button>`;
  return `<nav class="lp-neighbors" aria-label="连续查看">${step(-1,'上一条')}<span aria-live="polite">${selected+1} / ${total}</span>${step(1,'下一条')}</nav>`;
}
