import {launcher} from '../assistant/surface.js';
import {icon} from './icons.js';
import {escapeHtml as esc} from './html.js';
import {orderItems} from '../order-items.js';

const sections=[
  ['workshop','shop','车间'],['orders','clipboard','订单'],
  ['process','product','产品库'],['resources','layers','资源库'],['operator','tasks','现场任务']
];

export function topBar(){
  return `<header class="top">
    <button class="brand" data-action="workshop" aria-label="MiniMOM">
      ${icon('brand')}<span>MiniMOM</span>
    </button>
    <nav aria-label="主导航">${sections.map(([page,symbol,name])=>
      `<button data-action="${page}">${icon(symbol)}${name}</button>`).join('')}</nav>
    <div class="header-tools">
      <div class="search-wrap">
        <form class="search" role="search">
          ${icon('search')}
          <input id="query" type="search" aria-controls="results" autocomplete="off" placeholder="搜索编号或提问" aria-label="搜索订单、设备、产品或资源" aria-keyshortcuts="Control+k Meta+k">
          <kbd aria-hidden="true">Ctrl K</kbd>
        </form>
        <div id="results" role="group" aria-label="搜索结果" hidden></div>
      </div>
      ${launcher()}
      <button class="account-trigger" data-action="account" aria-expanded="false" aria-controls="account-menu">${icon('user')}<span>管理员</span></button>
      <button class="theme-toggle" data-action="theme" aria-label="切换深浅主题"></button>
      <button class="layout-entry" data-action="layout-edit" title="编辑车间布局" aria-label="编辑车间布局">${icon('layout')}</button>
    </div>
    <section id="account-menu" aria-label="账号菜单" hidden></section>
  </header>`;
}

export function searchResults(term,{current,machines,catalog,linked,infoOf,resources=[]}){
  const match=(...values)=>values.join(' ').toUpperCase().includes(term);
  const group=(symbol,label,rows)=>rows.length?`<section><h3>${icon(symbol)}${label}<span>${rows.length}</span></h3>${rows.join('')}</section>`:'';
  const entry=(action,id,name,summary)=>`<button type="button" data-action="${action}" data-id="${esc(id)}">
    <span><b>${esc(name)}</b><small>${esc(summary)}</small></span>${icon('arrow')}</button>`;
  const orders=current.filter(o=>match(o.id,o.customerNumber,o.customer,...orderItems(o).map(item=>item.name)));
  const devices=machines.filter(m=>match(m.id,m.name));
  const products=catalog.filter(p=>match(p.code,p.name,infoOf?.(p)?.keywords));
  return group('clipboard','订单',orders.map(o=>entry(linked(o).length?'locate':'operator-order',o.id,
    o.id+' · '+o.name,[o.customer,o.state].filter(Boolean).join(' · '))))+
    group('machine','设备与工位',devices.map(m=>entry('locate-machine',m.id,m.id+' · '+m.name,m.runtime)))+
    group('layers','制造资源',resources.map(s=>entry('eng-resource-search',s.id,s.name,s.code)))+
    group('product','产品',products.map(p=>entry('order-product',p.id,p.name,[p.code,infoOf?.(p)?.description,p.material].filter(Boolean).join(' · '))))||
    `<div class="search-empty">${icon('search')}<strong>没有匹配结果</strong><small>请尝试其他名称或编号</small></div>`;
}
