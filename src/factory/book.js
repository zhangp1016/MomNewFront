import {pageOf} from './list-pages.js';
import {bar,btn,esc,icon,title,listOptions} from './ui.js';

export const panel=(symbol,heading,body,controls='')=>
  `<section class="fx-sheet"><header><h2>${icon(symbol)}${esc(heading)}</h2>${controls}</header>${body}</section>`;
export const grid=(...blocks)=>`<div class="fx-sheets">${blocks.filter(Boolean).join('')}</div>`;
export const strip=(...items)=>`<dl class="fx-values">${items.filter(Boolean).map(([label,value,tone])=>
  `<div data-tone="${tone||'normal'}"><dt>${esc(label)}</dt><dd>${esc(value??'—')}</dd></div>`).join('')}</dl>`;
export function book(s,symbol,label,subtitle,actions,sections){
  const tab=sections.find(([id])=>id===s.sub)||sections[0];
  return {body:`<div class="fx-book">
    ${bar(btn('book-close',s.bookBack?.full?'返回上级':s.view==='orders'?'返回订单':'返回产品库','','undo','ui-link'))}
    ${title(symbol,label,subtitle,actions)}
    ${sections.length>1?`<nav class="fx-book-tabs" aria-label="${esc(label)}">${sections.map(([key,name])=>
      `<button data-do="book-tab" data-id="${key}" aria-pressed="${key===tab[0]}">${esc(name)}</button>`).join('')}</nav>
      <label class="fx-mobile-section">查看板块<select data-book-page>${listOptions(sections,tab[0])}</select></label>`:''}
    <div class="fx-book-page" data-section="${tab[0]}">${tab[2]()}</div>
  </div>`};
}

export function pagedPanels(ctx,records,card,empty='',toolbar=''){
  const page=pageOf(ctx,records,item=>item.id,{layout:'cards'});
  return (toolbar?'<div class="lp-head">'+toolbar+'</div>':'')+
    '<div class="lp-items">'+(page.items.length?grid(...page.items.map(card)):empty)+'</div>'+page.bar;
}
