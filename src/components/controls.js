import {icon} from './icons.js';
import {escapeHtml as esc} from '../workflow.js';

export function viewSwitch(title,action,options,active){
  return `<div class="segmented" role="group" aria-label="${esc(title)}">${options.map(([id,label,symbol])=>
    `<button type="button" data-action="${action}" data-id="${id}" aria-pressed="${active===id}">${icon(symbol)}${esc(label)}</button>`).join('')}</div>`;
}

// The optional footer is markup assembled by the caller from trusted controls.
export function emptyState(title,description='',symbol='category',footer=''){
  return `<div class="ui-empty">${icon(symbol)}<strong>${esc(title)}</strong>${description?`<span>${esc(description)}</span>`:''}${footer}</div>`;
}

export function stepControls(label){
  return `<div class="scroll-steps" role="group" aria-label="${esc(label)}" hidden>
    <button type="button" data-action="step-scroll" data-id="prev" aria-label="向左滚动" title="向左滚动">${icon('arrow')}</button>
    <button type="button" data-action="step-scroll" data-id="next" aria-label="向右滚动" title="向右滚动">${icon('arrow')}</button>
  </div>`;
}

export function updateSteps(host,scroller){
  const steps=host.querySelector('.scroll-steps');
  if(!steps)return;
  const max=scroller?scroller.scrollWidth-scroller.clientWidth:0;
  steps.hidden=max<=1;
  if(steps.hidden)return;
  steps.firstElementChild.disabled=scroller.scrollLeft<=1;
  steps.lastElementChild.disabled=scroller.scrollLeft>=max-1;
}
