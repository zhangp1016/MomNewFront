import {icon} from '../components/icons.js';

export const monitorTabs=[
  ['trend','timeline','运行分析'],['guard','shield','加工监护'],['program','program','程序与版本'],
  ['events','history','异常与质量'],['tools','wrench','刀具与维保'],['archive','category','设备档案']
];
export const stationTabs=[['events','clipboard','检验与质量'],['archive','category','工位档案']];

export function analysisDock(tabs,options,{content='',count=0,investigation}={}){
  const tab=options.tab??tabs[0][0];
  return `  <div class="monitor-lower">
  <section class="monitor-card monitor-program" aria-label="监控分析">
    <div class="monitor-bottom-head"><div class="monitor-tabs" role="group" aria-label="分析视图">
      ${tabs.map(([id,glyph,name])=>`<button data-action="monitor-tab" data-id="${id}" aria-pressed="${tab===id}">${icon(glyph)}${name}${id==='events'&&tabs!==stationTabs?`<span class="monitor-count" ${count?'':'hidden'}>${count||''}</span>`:''}</button>`).join('')}
    </div><button data-action="monitor-expand" aria-label="展开或收起分析区" aria-expanded="${!!options.expanded}" aria-controls="monitor-bottom-content">${icon(options.expanded?'collapse':'expand')}<span>${options.expanded?'收起':'展开分析'}</span></button></div>
    <div id="monitor-bottom-content" data-tab="${tab}">${content}</div>
  </section>
  <aside class="monitor-card monitor-investigation" aria-label="事件详情" ${investigation?'':'hidden'}>
    <div id="monitor-incident-head">${investigation?.head??''}</div>
    <div id="monitor-zoom">
      <svg id="monitor-zoom-guide" aria-hidden="true"><path/><circle r="16"/></svg>
      <span id="monitor-zoom-label" hidden></span>
    </div>
    <div id="monitor-incident-body">${investigation?.body??''}</div>
  </aside>
  </div>`;
}
