import {launcher,shortcut} from '../assistant/surface.js';
import {engineeringRecord,resourceCard,typeFilter} from './engineering-readonly.js';
import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../components/html.js';
import {emptyState} from '../components/controls.js';
import {renderCockpit} from '../order-cockpit.js';
import {canRead} from '../services/api-repository.js';
import {stages} from '../order-timeline.js';

export const modules=[
  ['workshop','shop','车间','工位概况'],['orders','clipboard','订单','订单履约驾驶舱'],
  ['process','product','产品库','产品与工艺版本'],['resources','layers','资源库','制造资源库'],['operator','tasks','现场任务','现场任务']
];
const badge=label=>`<span class="pill" data-state="${esc(label)}">${esc(label)}</span>`;
const progress=order=>`<progress aria-label="合格进度" value="${order.good}" max="${order.quantity}"></progress>`;
const button=(label,action,key)=>`<button type="button" data-action="${action}" data-id="${key}">${label}</button>`;
const orderLabel=order=>order.good+' / '+order.quantity+' 件';
const linked=order=>order.stationCodes;
const pair=(label,value)=>`<div><dt>${label}</dt><dd>${esc(value??'—')}</dd></div>`;
const link=(action,id,label)=>`<button class="api-link" data-action="${action}" data-id="${esc(id)}">${esc(label)}${icon('forward')}</button>`;

export function clockText(when,person){
  if(!when)return '暂无时间';
  return new Intl.DateTimeFormat('zh-CN',{timeZone:person.workshop.timeZone,month:'2-digit',day:'2-digit',
    year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(when));
}

export function header({person,view,source,locked,light,managed=false}){
  const sections=modules.filter(([name])=>canRead(person,name));
  return `<header class="top api-top">
    <div class="brand">${icon('brand')}<span>MiniMOM</span></div>
    ${sections.length?`<nav aria-label="主导航">${sections.map(([name,symbol,label])=>
      `<button data-action="module" data-id="${name}" aria-pressed="${view===name}">${icon(symbol)}${label}</button>`).join('')}</nav>`:'<div></div>'}
    <div class="header-tools">
      <span class="api-origin">${icon('eye')}${source==='sample'?'接口样例':source==='preview'?'联调样例':'接口预览'} · 只读</span>
      ${person&&['orders','operator','workshop','order'].some(v=>canRead(person,v))?launcher():''}
      <button data-action="theme" title="切换深浅主题" aria-label="切换深浅主题">${icon(light?'moon':'sun')}</button>
      ${managed?'<button data-action="sign-out" aria-label="退出登录" title="退出登录">'+icon('signout')+'</button>':''}
      ${locked?'':'<a class="ui-secondary" href="?source=demo">返回演示</a>'}
    </div></header>`;
}
export function scopeBar(person,asOf,busy){
  return `<section class="api-scope" aria-label="数据范围">
    <b>${icon('shop')}${esc(person.workshop.name)}</b><span>${icon('user')}${esc(person.name)}</span>
    <span>${person.stationIds===null?'全车间工位':person.stationIds.length+' 个授权工位'}</span>
    <span class="api-time">${asOf?'数据时间 '+clockText(asOf,person)+' · '+esc(person.workshop.timeZone):'业务日期 '+esc(person.workshop.businessDate)}</span>
    <button class="ui-secondary" data-action="refresh" title="重新读取身份、权限和当前数据" ${busy?'disabled':''}>${icon('reset')}刷新</button>
  </section>`;
}
export function sessionEntry(mode,warning=''){
  const sample=mode==='preview';
  return `<section class="api-message api-entry">
    <form id="session-entry" aria-labelledby="session-title" autocomplete="off">
      <div class="api-message-icon">${icon(sample?'shop':'shield')}</div>
      <h1 id="session-title">${sample?'车间联调预览':'登录 MiniMOM'}</h1>
      <p>${sample?'使用独立样例核对订单、工位和生产资料。只读访问，不连接真实设备。':'请输入管理员签发的一次性登录码。'}</p>
      ${sample?'':`<label>一次性登录码<input type="password" name="ticket" required maxlength="128"
        autocomplete="one-time-code" spellcheck="false" placeholder="粘贴登录码" /></label>`}
      ${warning?`<div class="session-error" role="alert">${esc(warning)}</div>`:''}
      <button class="ui-primary" type="submit">${sample?'进入联调样例':'登录'}${icon('forward')}</button>
    </form>
  </section>`;
}
export function loading(label){
  return `<div class="api-message" role="status"><div class="api-message-icon">${icon('clock')}</div>
    <h1>正在读取${esc(label)}</h1><div class="api-loading"></div></div>`;
}
export function errorState(error,{back='',clearFilters=false,offerSample=false}={}){
  const labels={session:'需要重新登录',pending:'等待业务模块接入',forbidden:'无访问权限',conflict:'数据已更新',notFound:'未找到记录',
    timeout:'读取超时',offline:'连接失败',format:'数据格式异常',unconfigured:'等待后端接入',html:'等待后端接入',invalid:'筛选条件无效'};
  return `<section class="api-message" role="alert">
    <div class="api-message-icon">${icon(['session','forbidden'].includes(error.code)?'shield':'alert')}</div>
    <h1>${labels[error.code]??'数据暂不可用'}</h1><p>${esc(error.message)}</p>
    ${error.status||error.requestId?`<small>${error.status?'HTTP '+error.status:''}${error.requestId?' · 请求 '+esc(error.requestId):''}</small>`:''}
    <div class="api-actions">${back?'<button class="ui-secondary" data-action="back">'+esc(back)+'</button>':''}
      ${clearFilters?'<button class="ui-secondary" data-action="clear-order-filters">清除筛选</button>':''}
      <button class="ui-primary" data-action="retry">${icon('reset')}重新读取</button>
      ${offerSample?'<a class="ui-secondary" href="?source=sample">查看接口样例</a>':''}</div>
    </section>`;
}
function stationCard(station,person){
  const stale=!station.live;
  return `<article class="api-card"><header><h2>${icon('machine')}${esc(station.code)}</h2>
    ${badge(stale?station.quality:station.state)}</header>
    <strong>${esc(station.name)}</strong>
    <dl>${pair(stale?'上次状态':'运行状态',station.capturedAt||station.live?station.state:'—')}
      ${pair('采集质量',station.quality)}${pair('采集时间',clockText(station.capturedAt,person))}</dl>
    ${shortcut('核对工位状态',station.code+' 能接下一批吗？')}
  </article>`;
}
function productCard(product,person){
  return `<article class="api-card"><header><h2>${icon('product')}${esc(product.name)}</h2>
    <small>${esc(product.code)}</small></header><dl>${pair('材料',product.material)}</dl>
    ${canRead(person,'productFiles')?link('productFiles',product.id,'来图与生产资料'):'<small>未开放受控资料读取</small>'}
    <section class="api-rows">${product.versions.map(item=>`<div>
      ${canRead(person,'version')?link('version',item.id,'工艺版本 '+item.version):esc(item.version)}
      ${badge(item.state)}</div>`).join('')||'<small>暂无可见工艺版本</small>'}</section>
  </article>`;
}
function taskCard(task,person){
  return `<article class="api-card"><header><h2>${icon('tasks')}${esc(task.stationCode)} · ${esc(task.name)}</h2>
    ${badge(task.state)}</header>
    <dl>${pair('批次',task.batchNo)}${pair('操作人员',task.operator)}
    ${pair('工序进度',task.done+' / '+task.quantity+' 件')}</dl>
    <progress aria-label="工序进度" max="${task.quantity}" value="${task.done}"></progress>
    ${canRead(person,'usage')?link('usage',task.id,'资源使用与批次用版'):''}
    ${canRead(person,'order')?link('order',task.orderId,task.orderNo):`<span>${esc(task.orderNo)}</span>`}</article>`;
}

export function renderList({view,person,page,options}){
  if(view==='orders')return renderCockpit(null,{...options,readOnly:true,model:page.model},
    {selected:null,badge,progress,orderLabel,linked,button});
  const module=modules.find(([name])=>name===view);
  const card={resources:resourceCard,workshop:stationCard,process:productCard,operator:taskCard}[view];
  const label={resources:'资源',workshop:'工位',process:'产品',operator:'任务'}[view];
  return `<header class="page-title"><div><h1>${module[3]}</h1>
    <p>已载入 ${page.items.length} / ${page.total} 条</p></div>${view==='resources'?typeFilter(options.type):''}</header>
    ${page.items.length?`<div class="api-grid">${page.items.map(item=>card(item,person)).join('')}</div>`:
      emptyState('暂无'+label,'当前车间没有可显示的'+label+'记录',module[1])}
    ${page.nextCursor?'<button class="ui-secondary more-orders" data-action="api-more">加载更多</button>':''}`;
}

function amountGrid(amount){
  return `<dl class="api-amounts">
    ${[['要求','quantity'],['报工合格','good'],['待判定','hold'],['实测冻结','frozen'],
      ['已放行','released'],['已交付','shipped'],['可交付','available']].map(([label,key])=>pair(label,amount[key]+' 件')).join('')}
    </dl>`;
}

function orderPage(item,person){
  const {order,stage,risks,revision,items}=item;
  return `<header class="page-title"><div>
    <h1>${esc(order.number)} · ${esc(order.name)}</h1><p>${esc(order.customer)} · ${stages.find(s=>s.id===stage).label} · 交期 ${esc(order.due??'待确认')}</p>
    </div>${shortcut('解释可交付量','这单还能交付多少件？')}${badge(order.state)}</header>
    <div class="api-record-meta">
      ${risks.map(r=>`<span class="cockpit-risk" data-tone="${r.tone}">${esc(r.label)}</span>`).join('')}
      <small>数据修订 ${esc(revision)} · 数量与放行结果由接口提供</small>
    </div>
    ${items.map(line=>`<article class="api-card api-line"><header><h2>${icon('product')}${esc(line.name)}</h2>
      ${line.versionId&&canRead(person,'version')?link('version',line.versionId,'工艺版本 '+(line.version??'')):esc(line.version??'暂未关联工艺')}</header>
      ${amountGrid(line)}
      ${line.batches.map(batch=>`<details open><summary>批次 ${esc(batch.number)} · ${batch.quantity} 件 · ${batch.tasks.length} 道工序</summary>
        ${batch.packageId?link('package',batch.packageId,[batch.packageCode||'锁定资料包',batch.drawing&&batch.drawing+' 图'].filter(Boolean).join(' · ')):
          '<small>未提供批次用版或暂无读取权限</small>'}
        ${line.batches.length>1||['quantity','good','released','hold','frozen','shipped','available'].some(key=>batch[key]!==line[key])?amountGrid(batch):''}
        <div class="api-rows">${batch.tasks.map(entry=>`<div>
          <b>${esc(entry.name)} · ${esc(entry.stationCode)}</b><span>${entry.done} / ${batch.quantity} 件</span>${badge(entry.state)}</div>`).join('')||
          '<small>暂无任务记录</small>'}</div></details>`).join('')||'<small>暂未分批</small>'}
    </article>`).join('')}`;
}
function versionPage(version,person){
  return `<header class="page-title"><div><h1>${esc(version.productName)} · ${esc(version.version)}</h1>
    <p>工艺版本详情</p></div>${badge(version.state)}</header>
    <div class="api-grid">
      <article class="api-card"><header><h2>${icon('process')}工艺路线</h2><small>${version.operations.length} 道工序</small></header>
      <div class="api-rows">${version.operations.map((op,i)=>`<div><b>${i+1}. ${esc(op.name)}</b><span>${esc(op.stationCode)}</span>
        ${canRead(person,'setups')?link('setups',JSON.stringify([op.id,version.id]),'装夹与清单'):''}</div>`).join('')||'<small>暂无工序</small>'}</div></article>
      <article class="api-card"><header><h2>${icon('file')}资料清单</h2><small>仅文件信息</small></header>
      <div class="api-rows">${version.files.map(file=>`<div><b>${esc(file.name)}</b><span>${esc(file.version)}</span></div>`).join('')||'<small>暂无资料</small>'}</div></article>
    </div>`;
}
export function renderRecord({kind,item},back,person){
  return `<button class="ui-link api-back" data-action="back">${icon('arrow')}返回${back}</button>`+
    (kind==='order'?orderPage(item,person):kind==='version'?versionPage(item,person):engineeringRecord(kind,item,person));
}
