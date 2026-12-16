import {escapeHtml as esc} from '../components/html.js';
import {form,tag,option,act,actions,dateTime,table,pane,input} from './ui.js';
import {changeImpacts} from './changes.js';
import {byId,documentFor} from './documents.js';
import {deliveryGroups} from '../order-fulfillment.js';

export function impactList(orders,productId,relationId,packageId){
  const rows=changeImpacts(orders,productId,relationId,packageId);
  if(!rows.length)return '';
  return table(['关联订单','批次','图版','数量','状态','已交付'],rows.map(row=>[
    esc(row.customerNumber||row.orderId)+`<small>${esc(row.orderId)}</small>`,
    row.number,esc(row.drawing),row.quantity,tag(row.label,'muted'),row.shipped
  ]));
}

export function impactForm(state,order,item){
  const drawing=documentFor(state,item.changePending);
  const decisions=item.changes?.at(-1)?.actions??[];
  return form('impact',order.id,`<input type="hidden" name="itemId" value="${item.id}">
    <input type="hidden" name="drawingId" value="${esc(drawing.id)}">
    <div class="eng-hint"><b>${esc(order.customerNumber||order.id)} · ${esc(item.name)} · ${item.quantity} 件</b>
      新图 ${esc(drawing.number)} · ${esc(drawing.version)}</div>
    <p>每批单独确认。已下达批次不能直接改版，客户未同意沿用时请保持暂停。</p>
    ${item.batches.map(b=>{
      const last=decisions.find(d=>d.batchId===b.id);
      const selected=item.changes?.at(-1)?.drawingId===drawing.id?last?.decision:null;
      const before=b.lock?.drawing??b.requirement?.drawing;
      return `<div class="eng-impact-row"><div><b>批次 ${b.number} · ${b.quantity} 件</b>
        <small>${b.released?'已锁定 '+esc(b.lock?.code):'未下达'} · 合格 ${b.good} 件</small></div>
        <label>处理方式<select name="scope-${b.id}" data-quantity="${b.quantity}" required>
          ${option('','请选择') }${option('keep','沿用 '+before+' 图',selected)}
          ${!b.released?option('change','切换至 '+drawing.version+' 图',selected):''}
          ${option('hold','保持技术暂停',selected)}</select></label></div>`;
    }).join('')}
    <output class="eng-hint" data-impact-total>涉及 ${item.quantity} 件 · 请选择各批范围</output>
    ${input('evidence','客户书面依据或确认单号','','required placeholder="记录可供核查的来源"')}
    <label>处置说明<textarea name="note" maxlength="500" required rows="2" placeholder="原版验收条件、新版生效范围和后续处理"></textarea></label>`,'确认用版范围');
}

export function impactTotals(form){
  const fields=[...form.querySelectorAll('[data-quantity]')];
  const count=value=>fields.reduce((sum,s)=>sum+(!value||s.value===value?Number(s.dataset.quantity):0),0);
  form.querySelector('[data-impact-total]').textContent='涉及 '+count()+' 件 · 换版 '+count('change')+' 件 · 沿用 '+count('keep')+' 件 · 暂停 '+count('hold')+' 件';
}

export function controlForm(ctx,pkg,disable){
  const included=impactList(ctx.current,pkg.productId,pkg.relationId,pkg.id);
  return form('package-control',pkg.id,`<input type="hidden" name="mode" value="${disable?'disable':'enable'}">
    <b>${esc(pkg.code)} · ${esc(pkg.drawing)} 图 · ${esc(pkg.route)}</b>
    ${tag(disable?'紧急禁用':'解除技术限制',disable?'danger':'warn')}
    <p>${disable?'停止新下达、现场领用与交付放行。请核查在制品、离线副本和已发货记录，线下通知相关人员。':
      '请核对现场副本、受影响批次和已交付件的处置结果。原质量冻结和正常替代记录将保留。'}</p>
    ${included||'暂无关联批次'}
    <label>${disable?'禁用原因与通知安排':'核实结果与恢复依据'}<textarea name="note" required maxlength="500" rows="3"></textarea></label>
    <small>本地演示仅记录业务限制，不发送现场指令。</small>`,disable?'确认禁用':'记录处置并解除禁用');
}

export function changeNotice(order,item){
  const changes=(item.changes??[]).toReversed();
  const prompt=item.changePending?`<div class="eng-hint eng-warning">${tag('技术暂停','warn')}
    <b>${esc(item.incoming)} 图 · 适用范围待确认</b>
    ${item.batches.length?act('eng-impact',item.id,'核对影响范围','ui-secondary','layers',`data-order="${order.id}"`):'请先安排批次，以便逐批确认'}</div>`:'';
  const log=changes.map(c=>`<details class="eng-detail"><summary>换版确认 · ${esc(c.drawing)} 图　${esc(c.evidence)}</summary>
    <p>${esc(c.actor)} · ${dateTime(c.at)} · ${esc(c.note)}</p>
    ${c.actions.map(a=>tag('批次 '+a.number+' · '+a.quantity+' 件 · '+({keep:'沿用 '+a.from,change:'换为 '+c.drawing,hold:'技术暂停'})[a.decision],'muted')).join(' ')}</details>`).join('');
  return prompt+log;
}

export function versionsDelivery(status){
  const rows=status.flatMap(line=>deliveryGroups(line).map(g=>({g,item:line.item})));
  if(!rows.length)return '';
  return pane('layers','按图版交付',table(['产品与图版','批次','实测冻结','技术暂停','已交付','可交付'],rows.map(({g,item})=>[
    esc(item.name)+' · '+esc(g.drawingNo)+' '+tag(g.drawing+' 图'),g.batches.join('、'),g.frozen,g.technical,g.shipped,'<b>'+g.available+' 件</b>'
  ])),'按批次扣减');
}
export function drawingField(line){
  const groups=deliveryGroups(line);
  if(!groups.length)return '';
  return `<label data-delivery-drawing>发货图版<select name="drawingId" required>
    ${groups.length>1?option('','请选择图版'):''}
    ${groups.map(g=>`<option value="${esc(g.id)}" data-available="${g.available}" ${g.available?'':'disabled'}>${esc(g.drawingNo)} · ${esc(g.drawing)} 图 · 可交 ${g.available} 件</option>`).join('')}
    </select></label>`;
}

export function refreshShipment(form,lines,replace){
  const itemId=form.elements.itemId.value;
  const line=lines.find(r=>r.item.id===itemId);
  if(!line)return;
  if(replace){
    form.querySelector('[data-delivery-drawing]')?.remove();
    form.elements.itemId.closest('label').insertAdjacentHTML('afterend',drawingField(line));
  }
  const group=form.elements.drawingId?.selectedOptions[0];
  const max=group?.dataset.available??line.available;
  const field=form.elements.quantity;
  field.max=max;field.placeholder='最多 '+max+' 件';
  field.setCustomValidity('');
  const err=form.querySelector('.fulfillment-error');
  err.textContent='';
  if(group?.value&&field.valueAsNumber>Number(max)){
    const hint='此图版可交 '+max+' 件，还缺 '+(field.valueAsNumber-Number(max))+' 件。请调整数量。';
    field.setCustomValidity(hint);err.textContent=hint;
  }
}

function traceResources(allocation,batch){
  const uses=(batch.uses||[]).filter(u=>allocation.useIds?.includes(u.id));
  const label=v=>v.resourceId?act('eng-resource-search',v.resourceId,v.code):esc(v.code);
  const lots=uses.filter(u=>u.type==='material');
  const gauges=allocation.gauges||[];
  return (lots.length?`<div class="eng-inline"><b>投料批次</b>${lots.map(u=>label(u)+esc(u.quantity+' '+u.unit)).join('　')}
      <small>用量按整批统计${lots.length>1?'，混批材料追溯至生产批次':''}</small></div>`:'')+
    gauges.map(g=>`<div class="eng-inline"><b>实测量具</b>${label(g)} ${esc(g.certificate||'证书待核对')}
      ${esc(g.measuredAt)}${g.reason?tag(g.reason,'warn'):''}</div>`).join('');
}

export function deliveryTrace(order){
  const entries=order.deliveries?.filter(d=>d.drawingId)??[];
  if(!entries.length)return '';
  return pane('history','交付追溯',entries.toReversed().map(d=>`<details class="eng-detail">
    <summary>${esc(d.reference||d.date)} · ${esc(d.drawing)} 图 · ${d.quantity} 件</summary>
    ${d.allocations.map(a=>{
      const item=byId(order.items,d.itemId),batch=byId(item?.batches??[],a.batchId);
      if(!batch)return tag('批次 '+a.number+' · 原记录待核对','warn');
      const spec=batch?.basis?.files.find(f=>f.kind==='inspection');
      const change=byId(item.changes??[],a.changeId);
      return `<div class="eng-hint"><b>批次 ${a.number} · ${a.quantity} 件 · ${esc(a.packageCode)}</b>
        终检记录 ${a.inspectionIds?.length??0} 条 ${esc(change?.evidence||'订单原始要求')}
        ${spec?act('eng-preview',spec.revisionId,'查看检验规范 '+spec.version):''}
        ${act('order-work-tab','technical','核对原件') }${act('order-work-tab','quality','查看检验记录')}</div>${traceResources(a,batch)}`;
    }).join('')}</details>`).join(''));
}
