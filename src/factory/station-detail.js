import {signalLabel,timeLabel} from './measurements.js';
import {signalStrip} from './collection.js';
import {routePanel} from './shop-view.js';
import {orderStates} from '../services/order-query.js';
import {machineDrawer} from '../components/machine-drawer.js';
import {shortcut} from '../assistant/surface.js';
import {field} from '../detail-cards.js';
import {assignmentLabel,modelLabel} from './appearance-data.js';
import {btn,esc,hint,icon,link,listOptions,primary} from './ui.js';
import {pauseReason,stationInfo,workStatus} from './station-data.js';

export function taskOptions({work,task,stage}){
  if(task?.state==='completed')work=[task,...work];
  const batches=work.map(t=>t.batchNo);
  const repeated=new Set(batches).size!==work.length;
  return listOptions(work.map(t=>[t.id,[t.batchNo,repeated?'第 '+t.step+' 道 '+t.name:'',t===task?stage:workStatus(t)]
    .filter(Boolean).join(' · ')]),task.id);
}

export function stationSource(ctx,{manual,asset,channel}){
  if(channel)return channel.source+(asset?' · '+asset.code:'');
  return manual?'人工记录':'未接入采集'+(ctx.can('resources.read')?' · '+(asset?'已安装 '+asset.code:'未安装设备'):'');
}

export const missingTask='原工序已变更或不在当前授权范围，请重新选择。';
export function occupation({occupied,task}){
  if(!occupied)return '';
  return hint('查看 '+task.batchNo+' · '+task.name+'，工位'+(occupied.technicalHold?'技术暂停':occupied.state==='running'?'正在加工':'已暂停')+' '+occupied.batchNo+' · '+occupied.name);
}
function chooseWork(info){
  const {work}=info;
  if(work.length+(info.task?.state==='completed'?1:0)<2)return '';
  return `<label class="fx-task-picker"><span>批次 · ${work.length}</span><select data-station-task aria-label="选择工位任务">
    ${taskOptions(info)}</select></label>`;
}

export function orderAction({order,plantOrder,task},compact=false){
  if(order)return compact?`<button type="button" aria-label="查看关联订单 ${esc(task.orderNo)}" data-do="open-order" data-id="${esc(order.id)}">${esc(task.orderNo)}${icon('external')}</button>`:
    btn('open-order','查看订单详情',order.id,'order');
  if(plantOrder)return btn('plant-order','切到全厂查看订单',task.orderId,'building');
  return '';
}

export const runtime=(manual,station)=>manual?'人工工位':signalLabel(station);
export const operationOf=({task,stage})=>task&&({
  name:task.name,productName:task.product,done:task.done,state:stage,note:pauseReason(task)
});
const badge=label=>`<span class="pill" data-state="${esc(label)}">${esc(label)}</span>`;

export function stationDrawer(ctx,station){
  const info=stationInfo(ctx,station,ctx.s.taskId);
  if(info.missing)return {title:'工位任务',ref:station.code,symbol:'warning',body:hint(missingTask),
    actions:btn('locate','查看当前工位',station.id)};
  const {manual,task,transfer,issues,order,plantOrder}=info;
  const source=stationSource(ctx,info);
  const others=issues.filter(issue=>issue!==task);
  const taskExtra=task?`<div class="fx-station-task">
    <span>${info.work.length>1?'工序进度':esc(task.batchNo)} · ${task.done} / ${task.quantity} 件</span>
    ${transfer?link('open-transfer','查看交接',transfer.id):''}${link('open-task','查看任务',task.id)}</div>
    ${others.length?`<div class="detail-alert">${icon('warning')}另有 ${others.length} 项暂停或待判定工序</div>`:''}`:'';
  const evidence=info.channel||station.openCases?`<div class="fx-signal-note">
    <span>${info.channel?'最近采样 <time data-latest-signal>'+timeLabel(station.capturedAt)+'</time>':'现场上报'}</span>
    ${station.openCases?link('monitor-incidents',station.openCases+' 项监护待核查',station.id):''}</div>`:'';
  const body=machineDrawer({kind:station.type,name:station.name,runtime:runtime(manual,station),source},{
    overviewExtra:info.model?field('product','三维外观',`<b>${esc(modelLabel(info.model))}${info.asset&&ctx.can('models.read')?' · '+assignmentLabel(info.spec,info.asset,info.model):''}</b>`):'',
    status:{operation:operationOf(info),operator:task?.operator||'待分配',
      order:order&&{...order,state:orderStates[order.state]||'—'}},
    badge,showTasks:ctx.can('tasks.read'),picker:occupation(info)+chooseWork(info),taskExtra:taskExtra+routePanel(ctx,info),
    orderSummary:task?.orderNo||'无关联',
    orderLabel:o=>o.good+' / '+o.quantity+' 件',
    progress:o=>`<progress aria-label="订单合格" value="${o.good}" max="${o.quantity||1}"></progress>`,
    orderExtra:order?field('building','客户名称',`<b>${esc(order.customer.name)}</b>`)+
      field('history','要求交期',`<b>${esc(order.due)}</b>`):'',
    emptyTask:'暂无在制任务。',
    emptyOrder:!task?'当前设备暂无关联订单':plantOrder?'此订单涉及其他车间，可切到全厂查看完整订单。':'当前仅可查看本工位的任务信息。'
  });
  return {title:manual?'检验工位详情':'设备详情',symbol:manual?'shield':'machine',ref:station.code,
    body:(info.pose?.placed===false?hint('工位待摆放，暂不能在场景中定位。'):'')+evidence+
      (info.channel?signalStrip(station):'')+body+(ctx.s.origin?link('business-back','返回'+ctx.s.origin.label):'')+shortcut('核对工位状态',station.code+' 能接下一批吗？'),
    actions:orderAction(info)+primary('monitor',manual?'检验工位全景':'设备全景监控',station.id,'external')};
}
