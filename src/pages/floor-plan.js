import {routeSegments} from '../workshop-route.js';
import { icon } from '../components/icons.js';
import { escapeHtml as esc } from '../workflow.js';

const symbols={rack:'layers',cart:'truck',bench:'layout'};
function planRoute(route,items){
  const segments=routeSegments(route,items);
  if(!segments.length)return '';
  return `<svg class="plan-route" viewBox="-12 -11 24 22" preserveAspectRatio="none" aria-hidden="true">
    ${segments.map(({points,tone})=>`<polyline data-tone="${tone}" vector-effect="non-scaling-stroke"
       points="${points.map(([x,z])=>[Number(x),Number(z)].join(',')).join(' ')}"/>`).join('')}
  </svg>`;
}

export function floorPlan(items,{editing,selected,linked,failed,card,route,interrupted=false}){
  const controls=editing?'':`<header><strong>工位平面视图</strong>
    ${failed?'<button class="ui-secondary" data-action="scene-retry">重试三维视图</button>':''}</header>
    <p role="status">${interrupted?'三维画面中断，恢复后自动切回。':'三维视图暂不可用，'}可选择工位查看任务。</p>`;
  const marker=item=>{
    const active=editing?item.id===selected:linked.includes(item.id);
    const title=esc(item.id+' · '+item.name);
    const shortId=item.id.replace(/^([A-Z])[A-Z]*-/,'$1');
    const content=editing?(item.device
      ?`<span class="plan-id">${esc(item.id)}</span><span class="plan-short-id">${esc(shortId)}</span>`
      :icon(symbols[item.type]??'product')):card(item);
    return `<button class="plan-card" data-action="layout-element" data-id="${esc(item.id)}"
      data-device="${item.device}" aria-pressed="${active}" title="${title}" ${editing?`aria-label="${title}"`:''}
      style="--x:${(item.x+12)/24*100}%;--z:${(item.z+11)/22*100}%">${content}</button>`;
  };
  return `${controls}<div class="spatial-plan" role="group" aria-label="${editing?'平面布局编辑':'工位平面图'}">
    ${!editing&&route?planRoute(route,items):''}
    ${items.map(marker).join('')||`<p class="plan-empty">${editing?'从模型库添加设备或设施':'当前筛选下没有工位'}</p>`}
  </div>`;
}
