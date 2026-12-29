import {areaPicker,areaTypes,activeAreas} from './areas.js';
import {bar,btn,esc,hint,icon,link,lookup,tag,text,title,when} from './ui.js';
import {transferStatus} from './transfers.js';
import {firstLabel,firstPending} from './first-article.js';
import {stateOf,workBucket} from './station-data.js';

const count=(rows,state)=>rows.filter(t=>workBucket(t)===state).length;
export function factoryTotals(d){
  const tasks=d.tasks||[],transfers=d.transfers||[],orders=d.orders||[];
  const pending=transfers.filter(x=>x.state!=='received');
  const wip=new Set(tasks.filter(t=>['running','blocked','pendingInspection'].includes(t.state)||t.done>0&&t.state!=='completed').map(t=>t.batchId));
  for(const t of tasks)if(t.state==='ready'&&t.step>1)wip.add(t.batchId);
  for(const x of pending)wip.add(x.batchId);
  const byArea=new Map(activeAreas(d).map(a=>[a.id,{...a,stations:[],tasks:[],incoming:0,outgoing:0}]));
  for(const st of d.stations)if(st.active)byArea.get(st.areaId)?.stations.push(st);
  const byTask=new Map(tasks.map(t=>[t.id,t]));
  for(const t of tasks)byArea.get(t.areaId)?.tasks.push(t);
  for(const x of pending){
    const sending=x.state!=='transit';
    const area=byArea.get(byTask.get(sending?x.sourceTaskId:x.targetTaskId)?.areaId);
    if(area)area[sending?'outgoing':'incoming']++;
  }
  return {areas:[...byArea.values()],wipIds:wip,openOrders:new Set(orders.filter(o=>!o.deliveredOn&&o.stage!=='delivered').map(o=>o.id)).size,
    wip:wip.size,running:count(tasks,'running'),blocked:tasks.filter(t=>stateOf(t)==='blocked'),hold:tasks.filter(t=>workBucket(t)==='pendingInspection'),
    pending,disputes:pending.filter(x=>x.state==='discrepancy')};
}

function metric(action,id,label,value,symbol,tone='info',extra=''){
  return `<button class="fx-total" type="button" data-do="${action}" data-id="${id}" data-extra="${extra}" data-tone="${tone}">
    <span>${icon(symbol)}${label}</span><strong>${value}</strong>${icon('arrow')}</button>`;
}
function areaCard(a,can){
  const qc=a.type==='quality';
  const active=count(a.tasks,'running'),blocked=count(a.tasks,'blocked');
  const items=[['待开工',count(a.tasks,'ready')],['执行中',active],['暂停',blocked],['待检验',count(a.tasks,'pendingInspection')]];
  const stations=a.stations.map(st=>{
    const work=a.tasks.filter(t=>t.stationId===st.id);
    const tone=count(work,'blocked')?'danger':count(work,'running')?'ok':count(work,'pendingInspection')?'warn':count(work,'ready')?'info':'neutral';
    return `<button type="button" data-do="locate" data-id="${st.id}" data-tone="${tone}" title="${esc(st.name+' · 车间定位')}">${icon(st.type==='qc'?'shield':'machine')}${esc(st.code)}</button>`;
  });
  const note=[a.outgoing&&'待转出 / 复核 '+a.outgoing,a.incoming&&'待接收 '+a.incoming].filter(Boolean).join(' · ');
  return `<article class="fx-area-card">
    <header><span class="fx-area-emblem" data-type="${a.type}">${icon(qc?'shield':a.type==='assembly'?'wrench':'shop')}</span>
      <div>${text(a.name,a.code+' · '+areaTypes[a.type])}</div>${tag(a.stations.length+' 个工位')}</header>
    ${can('tasks.read')?`<div class="fx-area-numbers">${items.map(([name,n])=>`<div data-kind="${n?name:''}"><b>${n}</b><small>${name}</small></div>`).join('')}</div>`:''}
    <div class="fx-station-list">${stations.slice(0,3).join('')||'<small>尚未布置工位</small>'}${stations.length>3?'<small>+'+(stations.length-3)+'</small>':''}
      ${note?tag(note,'warn'):''}</div>
    <footer>${can('tasks.read')?btn('area-tasks','现场任务',a.id,'tasks','ui-secondary'):''}
      ${btn('scope','进入车间',a.id,'forward','ui-link')}</footer>
  </article>`;
}

function aging(t,asOf){
  const stamp=t.records?.find(e=>['block','report'].includes(e.kind))?.at;
  if(!stamp||t.technicalHold)return '';
  const n=Math.max(0,Math.floor((Date.parse(asOf)-Date.parse(stamp))/60000));
  return n>=1440?Math.floor(n/1440)+' 天':n>=60?Math.floor(n/60)+' 小时':n+' 分钟';
}
function dueToday(d,p){
  const day=p?.workshop?.businessDate;
  const due=(d.orders||[]).filter(o=>!o.deliveredOn&&o.due<=day).sort((a,b)=>a.due.localeCompare(b.due));
  if(!due.length)return '';
  const late=due.filter(o=>o.due<day).length;
  return '<section class="fx-due"><header><h2>交付提醒</h2>'+tag('今日 '+(due.length-late))+
    (late?tag('逾期 '+late,'danger'):'')+'</header><div>'+due.slice(0,3).map(o=>{
      const remaining=o.quantity-o.shipped;
      const problem=o.risks.find(r=>['blocked','hold','review'].includes(r.code));
      return '<button type="button" data-do="open-order" data-id="'+esc(o.id)+'">'+
        '<span class="fx-due-copy">'+text(o.orderNo+' · '+o.productName,(o.due<day?o.due+' 到期':'今天到期')+' · 欠交 '+remaining+' 件'+(o.available!=null?' · 可交 '+o.available+' 件':''))+'</span>'+
        tag(problem?.label|| (o.available>=remaining?'待交付':o.available?'可部分交':'待跟进'),problem?'warn':o.available?'ok':'neutral')+
        icon('arrow')+'</button>';
    }).join('')+'</div></section>';
}
export function overview({d,can,p}){
  const m=factoryTotals(d);
  const active=m.pending.slice().sort((a,b)=>Number(b.state==='discrepancy')-Number(a.state==='discrepancy'));
  const todo=[...m.blocked,...m.hold];
  const first=m.hold.filter(firstPending).length;
  const status=first?'待检 '+m.hold.length+' 道（含首件 '+first+' 道）':'按工序状态统计';
  const issue=(t)=>`<button class="fx-activity" data-do="open-task" data-id="${t.id}">
    ${tag(t.technicalHold?'技术暂停':t.state==='blocked'?'暂停':firstPending(t)?firstLabel(t):'待检验',stateOf(t)==='blocked'?'danger':'warn')}
    <div>${text(t.product+' · '+t.name,[t.batchNo,t.operator||'待分派',aging(t,d.asOf),t.technicalHold||t.records?.find(e=>e.kind==='block'&&t.state==='blocked')?.note].filter(Boolean).join(' · '))}</div>
    <span>${esc(t.stationCode)}</span>${icon('arrow')}</button>`;
  const transfer=x=>`<button class="fx-activity" data-do="open-transfer" data-id="${x.id}">
    ${transferStatus(x)}<div>${text(x.sourceArea+' → '+x.targetArea,x.batchNo+' · '+x.product+' · '+
      (x.state==='discrepancy'?'应交 '+x.quantity+' / 实收 '+x.received:x.quantity)+' 件')}</div>
    <small>${when(x.events.at(-1).at)}</small>${icon('arrow')}</button>`;
  const tasks=can('tasks.read');
  const sections=`<div class="fx-area-grid">${m.areas.map(a=>areaCard(a,can)).join('')}</div>`;
  const simulation=d.channels?.some(c=>c.adapter?.simulated)?' · 含模拟采集数据':'';
  return {body:title('building','全厂总览',d.factory.name+' · '+m.areas.length+' 个车间 · '+d.stations.filter(s=>s.active).length+' 个工位'+simulation,bar(tasks&&btn('production-board','生产大屏','','machine'),areaPicker(d)))+
    (tasks?`<div class="fx-totals">
      ${can('orders.read')?metric('open-orders','orders','未交付订单',m.openOrders,'clipboard'):''}
      ${metric('filter-tasks','wip','在制批次',m.wip,'layers')}
      ${metric('filter-tasks','running','执行中工序',m.running,'play','ok')}
      ${metric('view','transfers',m.disputes.length?'待交接 · 差异 '+m.disputes.length:'待交接',m.pending.length,'process',m.disputes.length?'danger':m.pending.length?'warn':'neutral')}
      ${metric('filter-tasks','attention','暂停与待检',m.blocked.length+m.hold.length,'alert',m.blocked.length?'danger':m.hold.length?'warn':'neutral')}
    </div>`:'')+
    (can('orders.read')?dueToday(d,p):'')+
    `<div class="fx-region-title"><h2>车间动态</h2><small>${tasks?status+' · ':''}更新于 ${when(d.asOf)}</small></div>`+sections+
    (tasks?`<div class="fx-activity-grid"><section><header><h2>车间交接 ${tag(m.pending.length)}</h2>${link('all-transfers','全部交接')}</header>
      ${active.slice(0,5).map(transfer).join('')||hint('当前没有待交接的批次。')}</section>
      <section><header><h2>暂停与待检 ${tag(todo.length)}</h2>${todo.length>5?link('filter-tasks','查看全部','attention'):''}</header>
      ${todo.slice(0,5).map(issue).join('')||hint('暂无暂停或待检的工序。')}</section></div>`:'')};
}
