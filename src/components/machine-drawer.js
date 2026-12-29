import {escapeHtml as esc} from './html.js';
import {icon} from './icons.js';
import {card,field,summary} from '../detail-cards.js';

const value=(symbol,label,text)=>field(symbol,label,`<b>${esc(text)}</b>`);
const empty=text=>`<p class="muted">${esc(text)}</p>`;

// The two workspaces share the same three cards. Callers supply their own
// authorized links, progress, and source instead of importing demo fixtures.
export function machineDrawer(machine,{status,badge,orderLabel,progress,overviewContent,operationContent,overviewExtra='',picker='',taskExtra='',
  orderExtra='',orderSummary,emptyTask='当前设备尚未分配工序',emptyOrder='当前设备暂无关联订单',showTasks=true}){
  const {operation,order}=status;
  const source=machine.source??(['未采集','人工工位'].includes(machine.runtime)?machine.runtime:'预置采集值');
  const workstation=machine.vacant||machine.kind==='qc'||machine.kind==='manual';
  const overview=overviewContent??card('overview',machine.vacant?'grid':'machine',workstation?'工位概况':'设备概况',badge(machine.runtime),
    value('building',workstation?'工位名称':'设备名称',machine.name)+
    (machine.vacant?'':value('chart','状态来源',source))+overviewExtra,true);
  if(!showTasks)return overview;
  const task=card('production','clipboard',operation?.state==='已完成'?'上次任务':'当前任务',
    operation?badge(operation.state):summary('暂无任务'),operation?`
    ${picker}
    ${operationContent??`${value('process','执行工序',operation.name)}
    ${value('person','操作人员',status.operator)}
    ${value('history','剩余时间',status.remaining==null?'—':status.remaining+' 分钟')}
    ${operation.note?`<div class="detail-alert">${icon('warning')}${esc(operation.note)}</div>`:''}`}
    ${order?.hold?`<div class="detail-alert">${icon('alert')}待判定 ${esc(order.hold)} 件</div>`:''}
    ${taskExtra}`:empty(emptyTask),true);
  const related=card('orders','order','关联订单',summary(orderSummary??order?.id??'无关联'),order?`
    ${value('product','产品名称',operation?.productName??order.name)}
    ${field('clipboard','订单状态',badge(order.state))}
    <div class="detail-quantity"><span>合格数量</span><b>${orderLabel(order)}</b></div>
    ${progress(order)}${orderExtra}`:empty(emptyOrder)+orderExtra);
  return overview+task+related;
}
