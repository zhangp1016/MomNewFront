import { icon } from './surfaces.js';
import { escapeHtml as esc } from './components/html.js';

export function card(key, symbol, title, summary, content, open=false){
  return `<details class="detail-card" data-section="${key}" ${open?'open':''}>
    <summary>
      <span class="detail-symbol">${icon(symbol)}</span>
      <span class="detail-name">${esc(title)}</span>
      ${summary}
      ${icon('chevron')}
    </summary>
    <div class="detail-section">${content}</div>
  </details>`;
}

export const field=(symbol,label,value)=>`<div class="detail-field">${icon(symbol)}<span>${label}</span>${value}</div>`;

export const summary=value=>`<span class="detail-value">${esc(value)}</span>`;

export function activityLog(logs=[]){
  const entries=logs.map(log=>`<li><strong>${esc(log.action)}</strong><small>${esc(log.actor?log.actor+' · ':'')}${esc(log.time)}</small>
    ${log.note?`<span>${esc(log.note)}</span>`:''}</li>`).join('');
  return entries?`<ol class="history">${entries}</ol>`:'<p class="muted">暂无审核与发布记录</p>';
}

export function drawerAction(label,action,id,primary=false){
  return `<button class="${primary?'ui-primary':'ui-secondary'}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
}
