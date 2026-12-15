import { presetOwner, shopWorkers } from './shop-duty.js';
import { icon } from './surfaces.js';
import { escapeHtml as esc } from './workflow.js';

const models={
  mill:'M3 4h18v16H3zM4 16h16M8 4v6h5V4m-3 6v3m6-6h2m-2 4h2',
  lathe:'M2 5h20v14H2zM6 5v10h12V5M6 9h3v3H6m12-3h-3v3h3M9 10.5h6',
  qc:'M4 21h16M7 17h10M8 17a6 6 0 0 1 0-12h2m0-2h5v8h-5zM12.5 11v3M8 17v4m8-4v4',
  rack:'M4 3v18M20 3v18M4 10h16M4 18h16M7 10V5h5v5m-5 8v-5h5v5m2 0v-5h4v5',
  cart:'M2 4h3l2 12h14M6 7h14l-1 6H7M10 20a1 1 0 1 0-2 0 1 1 0 1 0 2 0m10 0a1 1 0 1 0-2 0 1 1 0 1 0 2 0',
  bench:'M2 6h20v4H2zM5 10v10m14-10v10M5 16h14m-9-6v6'
};

function heading(symbol,title,reference=''){
  return `<header class="panel-head"><h2>${icon(symbol)}${title}</h2>${reference?`<span class="panel-reference">${esc(reference)}</span>`:''}</header>`;
}

export function renderLibrary(types,items,selected){
  const tiles=Object.entries(types).map(([type,name])=>`
    <button draggable="true" data-model="${type}" data-action="add-model" data-id="${type}">
      <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${models[type]}"/></svg>
      <strong>${esc(name)}</strong><small>${['mill','lathe','qc'].includes(type)?'生产设备':'辅助设施'}</small>
    </button>`).join('');
  const rows=items.map(i=>`<button data-action="layout-element" data-id="${esc(i.id)}" aria-pressed="${i.id===selected}">
    <b>${esc(i.id)}</b><small>${esc(i.name)}</small></button>`).join('');
  return heading('product','设备模型库')+`<div class="panel-body">
    <p>点击添加或拖入车间</p><div class="model-grid">${tiles}</div>
    <section><h3>${icon('family')}场景元素<small>${items.length} 个</small></h3>
      <div class="element-list">${rows}</div></section></div>`;
}

function stationDuty(item){
  const fixed=presetOwner(item.id);
  if(fixed)return `<p class="layout-binding">${icon('user')}演示负责人 · ${esc(fixed)}</p>`;
  return `<label>演示负责人<select name="demoOwner">
    <option value="" ${!item.demoOwner?'selected':''}>未分配 · 现场任务暂不可领</option>
    ${Object.keys(shopWorkers).map(worker=>`<option ${item.demoOwner===worker?'selected':''}>${esc(worker)}</option>`).join('')}
  </select></label>`;
}

export function renderProperties(item,canDelete){
  const properties=item?`<form id="layout-position">
    <section><h3>${icon('product')}基本信息<small>${item.device?'设备':'设施'}</small></h3>
      <label>名称<input name="name" required maxlength="60" value="${esc(item.name)}"></label>
      <label>型号 / 规格<input name="model" maxlength="60" value="${esc(item.model)}"></label>
      ${item.device?`${stationDuty(item)}<p class="layout-binding">${icon('process')}${canDelete?'可供工艺路线选择':'已有订单或工艺引用，需保留此设备'}</p>`:''}
    </section>
    <section><h3>${icon('locate')}位置与朝向</h3>
      <div class="layout-coordinates">
        <label>X（米）<input name="x" type="number" step="0.1" min="-10.5" max="10.5" required value="${Number(item.x.toFixed(1))}"></label>
        <label>Z（米）<input name="z" type="number" step="0.1" min="-9.5" max="9.5" required value="${Number(item.z.toFixed(1))}"></label>
      </div>
      <label>朝向（°）<input name="angle" type="number" required value="${item.angle}"></label>
      <div class="layout-actions">
        <button type="button" class="ui-secondary" data-action="layout-rotate-left">${icon('undo')}左转 15°</button>
        <button type="button" class="ui-secondary" data-action="layout-rotate-right">${icon('redo')}右转 15°</button>
      </div>
    </section>
  </form>
  <div class="layout-actions">
    <button class="ui-secondary" data-action="layout-copy">${icon('copy')}复制</button>
    <button class="ui-secondary" data-action="layout-remove" ${canDelete?'':'disabled'}>${icon('trash')}删除</button>
  </div>`:'<p>请选择元素</p>';
  return heading('sliders','元素属性',item?.id)+`<div class="panel-body">${properties}
    <button class="layout-reset" data-action="layout-reset">${icon('history')}恢复初始布局</button>
  </div>
  <footer class="panel-foot"><p id="layout-error" role="alert"></p>
    ${item?'<button class="ui-primary" type="submit" form="layout-position">应用属性</button>':''}
  </footer>`;
}

export function renderLayoutToolbar({undo,redo,snap,pane,modified}){
  return `<strong>${icon('layout')}布局编辑</strong>
    <span class="layout-status" role="status">${modified?'有未保存的修改':'已与本地布局同步'}</span>
    <button class="layout-pane-choice" data-action="layout-pane" data-id="library" aria-pressed="${pane==='library'}" aria-label="模型库">${icon('category')}<span>模型库</span></button>
    <button class="layout-pane-choice" data-action="layout-pane" data-id="properties" aria-pressed="${pane==='properties'}" aria-label="元素属性">${icon('sliders')}<span>属性</span></button>
    <button data-action="layout-undo" aria-label="撤销" title="撤销 (Ctrl+Z)" ${undo?'':'disabled'}>${icon('undo')}<span>撤销</span></button>
    <button data-action="layout-redo" aria-label="重做" title="重做 (Ctrl+Shift+Z)" ${redo?'':'disabled'}>${icon('redo')}<span>重做</span></button>
    <button data-action="layout-snap" aria-pressed="${snap}" aria-label="网格吸附" title="按 0.5 米网格吸附">${icon('grid')}<span>网格吸附</span></button>
    <button data-action="layout-cancel">退出</button>
    <button data-action="layout-save" title="保存布局 (Ctrl+S)" class="ui-primary">${icon('save')}保存布局</button>`;
}
