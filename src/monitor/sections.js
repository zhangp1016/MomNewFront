import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../components/icons.js';

export const cell=(name,value,hint,tone='')=>`<article data-tone="${tone}"><small>${esc(name)}</small><b>${esc(value??'—')}</b><span>${esc(hint)}</span></article>`;
export const head=(glyph,name,meta='',actions='')=>`<div class="monitor-section-head"><h3>${icon(glyph)}${esc(name)}</h3><span>${esc(meta)}</span>${actions}</div>`;
export const link=(tab,name)=>`<button data-action="monitor-link" data-id="${tab}">${esc(name)}${icon('arrow')}</button>`;
export const facts=rows=>`<div class="monitor-facts">${rows.join('')}</div>`;
export const offlineGuard='<div class="monitor-empty">未接入采集协议，刀具状态、干预能力和停机反馈均未知。</div>';
