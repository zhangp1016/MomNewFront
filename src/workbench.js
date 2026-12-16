import { icon } from './surfaces.js';
import { escapeHtml as esc } from './components/html.js';

export function workspaceHeader({back,action,caption,title,visual,status='',meta='',tools=''}){
  return `<div class="work-path">
    <button data-action="${action}">${icon('forward')}${back}</button><span>${caption}</span>
  </div>
  <header class="work-header">
    ${visual}
    <div class="work-identity">
      <div><h1 tabindex="-1">${esc(title)}</h1>${status}</div>
      ${meta}
    </div>
    ${tools}
  </header>`;
}

export function workspaceTabs(label,action,tabs,selected){
  return `<nav class="work-tabs" aria-label="${label}">${tabs.map(([id,text])=>
    `<button data-action="${action}" data-id="${id}" aria-pressed="${selected===id}">${text}</button>`).join('')}</nav>`;
}

export function sectionTitle(symbol,title,summary=''){
  return `<h2 class="work-title"><span class="detail-symbol" data-icon="${symbol}">${icon(symbol)}</span>
    ${esc(title)}${summary?`<small>${esc(summary)}</small>`:''}</h2>`;
}

export function activityList(entries,empty){
  return entries.length?`<ol class="work-events">${entries.map(event=>`<li>
    <small>${esc((event.actor?event.actor+' · ':'')+(event.time||'时间未记录'))}</small><div><b>${esc(event.action)}</b>
    ${event.note?`<span>${esc(event.note)}</span>`:''}</div></li>`).join('')}</ol>`:`<p class="muted">${empty}</p>`;
}

export function stageTracker(stages,current){
  const active=stages.findIndex(([key])=>key===current);
  return `<ol class="work-stages">${stages.map(([key,label],i)=>`<li
    ${key===current?'aria-current="step"':''} data-passed="${i<active}">
    <span aria-hidden="true">${i<active?icon('check'):i+1}</span>${esc(label)}</li>`).join('')}</ol>`;
}
