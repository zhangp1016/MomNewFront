import {bar,btn,icon,title} from './ui.js';
import {canEditTypes} from './type-data.js';
import {canSetNumbers} from './resource-numbering.js';

const tabs=[['stock','资源台账','list'],['visuals','三维外观','product'],['engineering','工程模型','folder']];

export function resourceHeader(ctx,note,actions=''){
  const {d,s,can}=ctx;
  const active=s.resourceTab==='models'?'stock':s.resourceTab||'stock';
  const choices=[
    canEditTypes(ctx)&&btn('type-catalog','类型与匹配','equipment','grid','ui-link'),
    canSetNumbers(ctx)&&btn('resource.numbering','编号规则','','sliders','ui-link'),
    d.modelSharing&&btn('model-clients','软件授权','','shield','ui-link')
  ].filter(Boolean);
  const settings=choices.length?`<button type="button" class="ui-secondary rs-settings" popovertarget="rs-settings">
      ${icon('sliders')}<span>资源设置</span>${icon('chevron')}</button>
    <div popover="auto" id="rs-settings" aria-label="资源设置">${choices.join('')}</div>`:'';
  const nav=can('models.read')?`<nav class="rs-workspaces" aria-label="资源库视图">${tabs.map(([id,label,pic])=>
    `<button type="button" data-do="resource-tab" data-id="${id}" aria-pressed="${id===active}">${icon(pic)}${label}</button>`).join('')}</nav>`:'';
  return title('layers','制造资源库',note,bar(settings,actions||''))+nav;
}

// The header is independently scrollable. Use the top layer so that the menu
// remains keyboard accessible, including inside the narrow-screen filters.
export function bindResourceMenu(main){
  const menu=main.querySelector('#rs-settings');
  if(!menu)return;
  const trigger=main.querySelector('[popovertarget="rs-settings"]');
  menu.onbeforetoggle=event=>{
    if(event.newState!=='open')return;
    const r=trigger.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(innerWidth-198,r.right-190))+'px';
    menu.style.top=(innerHeight-r.bottom<156&&r.top>160?r.top-152:r.bottom+5)+'px';
  };
  menu.onclick=event=>{if(event.target.closest('button'))menu.hidePopover();};
}
