import {signalLabel,timeLabel} from './measurements.js';
import {signalStrip} from './collection.js';
import {routePanel} from './shop-view.js';
import {orderStates} from '../services/order-query.js';
import {machineDrawer} from '../components/machine-drawer.js';
import {shortcut} from '../assistant/surface.js';
import {field} from '../detail-cards.js';
import {assignmentLabel,modelLabel} from './appearance-data.js';
import {btn,esc,hint,icon,link,listOptions,primary} from './ui.js';
import {machineName,originName,profileName} from './type-data.js';
import {installationChoices} from './layout-resources.js';
import {firstHint,firstPending} from './first-article.js';
import {pauseReason,stationInfo,workStatus} from './station-data.js';

export function taskOptions({work,task,stage}){
  if(task?.state==='completed')work=[task,...work];
  const batches=work.map(t=>t.batchNo);
  const repeated=new Set(batches).size!==work.length;
  return listOptions(work.map(t=>[t.id,[t.batchNo,repeated?'第 '+t.step+' 道 '+t.name:'',t===task?stage:workStatus(t)]
    .filter(Boolean).join(' · ')]),task.id);
}

export function stationSource(ctx,{manual,vacant,asset,channel}){
  if(vacant)return '未安装设备';
  if(channel)return channel.source+(asset?' · '+asset.code:'');
  return manual?'人工记录':'未接入采集'+(asset&&ctx.can('resources.read')?' · 已安装 '+asset.code:'');
}

export const missingTask='原工序已变更或不在当前授权范围，请重新选择。';
export function occupation({occupied,task}){
  if(!occupied)return '';
  return hint('查看 '+task.batchNo+' · '+task.name+'，工位'+(workStatus(occupied)==='执行中'?'正在加工':workStatus(occupied))+' '+occupied.batchNo+' · '+occupied.name);
}
function chooseWork(info){
  const {work}=info;
  if(work.length+(info.task?.state==='completed'?1:0)<2)return '';
  return `<label class="fx-task-picker"><span>批次 · ${work.length}</span><select data-station-task aria-label="选择工位任务">
    ${taskOptions(info)}</select></label>`;
}

export function orderAction({order,task},compact=false){
  if(order)return compact?`<button type="button" aria-label="查看关联订单 ${esc(task.orderNo)}" data-do="open-order" data-id="${esc(order.id)}">${esc(task.orderNo)}${icon('external')}</button>`:
    btn('open-order','查看订单详情',order.id,'order');
  return '';
}

export const runtime=(manual,station)=>manual?'人工工位':signalLabel(station);
export const operationOf=({task,stage})=>task&&({
  name:task.name,productName:task.product,done:task.done,state:stage,note:pauseReason(task)
});
const badge=label=>`<span class="pill" data-state="${esc(label)}">${esc(label)}</span>`;

function stationAction(ctx,info){
  const {station,manual,vacant}=info;
  if(station.type==='manual')return '';
  if(!vacant)return primary('monitor',manual?'检验工位全景':'设备全景监控',station.id,'external');
  if(!ctx.can('resources.read')||!ctx.can('assets.edit'))return '';
  return installationChoices(ctx.d,station).length?primary('binding','安装设备',station.id,'plus'):
    btn('station-stock','前往资源库',station.id,'layers');
}

function equipmentOverview(ctx,info,fields){
  const {station,asset,spec,channel}=info;
  const state=runtime(false,station);
  const source=channel?.adapter?.simulated?'模拟采集':channel?.adapter?.protocol||channel?.source||'未接入采集';
  const detail=channel?.source||channel?.adapter?.protocol;
  return `<section class="fx-device-glance detail-card" aria-label="设备概况">
    <div class="fx-glance-line"><strong>${esc(spec?.name||station.name)}</strong>
      <span class="pill" data-state="${esc(state)}" aria-label="设备状态">${esc(state==='运行'?'设备运行':state)}</span></div>
    <details data-section="equipment-record">
      <summary><span>${asset?'实物 '+esc(asset.code):''}</span><span class="fx-signal-source" title="${esc(detail||source)}">${esc(source)}</span>
        <span>设备档案 ${icon('chevron')}</span></summary>
      <div>${fields}${detail?field('chart','状态来源',`<b>${esc(detail)}</b>`):''}</div>
    </details>
    ${channel?signalStrip(station):''}
    ${channel||station.openCases?`<div class="fx-glance-line fx-glance-time">
      <span>${channel?'采样 <time data-latest-signal>'+timeLabel(station.capturedAt)+'</time>':'现场上报'}</span>
      ${station.openCases?btn('monitor-incidents',station.openCases+' 项监护待核查',station.id,'warning','ui-link'):''}
    </div>`:''}
  </section>`;
}

function currentOperation(task,operation){
  if(!operation)return '';
  const note=operation.note;
  return `<div class="fx-glance-line fx-operation-name"><strong>${esc(operation.name)}</strong>
    <span>${icon('person')}${esc(task.operator||'待分配')}</span></div>
    ${!note&&task.state==='running'&&firstPending(task)?hint(firstHint(task)):''}
    ${note?`<details class="fx-block-reason" data-section="reason-${esc(task.id)}">
      <summary>${icon('warning')}<span>${esc(note)}</span>${icon('chevron')}</summary>
    </details>`:''}`;
}

export function stationDrawer(ctx,station){
  const info=stationInfo(ctx,station,ctx.s.taskId);
  if(info.missing)return {title:'工位任务',ref:station.code,symbol:'warning',body:hint(missingTask),
    actions:btn('locate','查看当前工位',station.id)};
  const {manual,vacant,task,transfer,issues,order}=info;
  const source=stationSource(ctx,info);
  const others=issues.filter(issue=>issue!==task);
  const operation=operationOf(info);
  const taskExtra=task?`<div class="fx-station-task">
    <span>${info.work.length>1?'工序进度':esc(task.batchNo)} · <b>${task.done} / ${task.quantity} 件</b></span>
    ${transfer?link('open-transfer','查看交接',transfer.id):''}${link('open-task','查看任务',task.id)}</div>
    <progress class="fx-work-progress" aria-label="工序进度" value="${task.done}" max="${task.quantity||1}"></progress>
    ${others.length?`<div class="detail-alert">${icon('warning')}另有 ${others.length} 项暂停或待判定工序</div>`:''}`:'';
  const detail=(symbol,label,value)=>field(symbol,label,`<b>${esc(value)}</b>`);
  const overviewExtra=(!vacant&&!manual&&info.spec?detail('grid','所在工位',station.name):'')+
    detail('grid','工位类型',profileName(ctx.d,station))+
    (info.spec?detail('machine','设备类型',machineName(ctx.d,info.spec)):'')+
    (vacant&&originName(station)?detail('layers','工位来源',originName(station)):'')+
    (vacant||manual?detail('person','默认负责人',station.owner||'未分配'):'')+
    (info.model?detail('product','三维外观',modelLabel(info.model)+(info.asset&&ctx.can('models.read')?' · '+assignmentLabel(info.spec,info.asset,info.model):'')):'');
  const body=machineDrawer({kind:station.type,name:!manual&&info.spec?info.spec.name:station.name,vacant,runtime:vacant?'未安装设备':runtime(manual,station),source},{
    overviewContent:!manual&&!vacant?equipmentOverview(ctx,info,overviewExtra):undefined,overviewExtra,
    operationContent:currentOperation(task,operation),
    status:{operation,operator:task?.operator||'待分配',
      order:order&&{...order,state:orderStates[order.state]||'—'}},
    badge,showTasks:ctx.can('tasks.read'),picker:occupation(info)+chooseWork(info),taskExtra:taskExtra+routePanel(ctx,info),
    orderSummary:task?.orderNo||'无关联',
    orderLabel:o=>o.good+' / '+o.quantity+' 件',
    progress:o=>`<progress aria-label="订单合格" value="${o.good}" max="${o.quantity||1}"></progress>`,
    orderExtra:order?field('building','客户名称',`<b>${esc(order.customer.name)}</b>`)+
      field('history','要求交期',`<b>${esc(order.due)}</b>`):'',
    emptyTask:'暂无在制任务。',
    emptyOrder:!task?(vacant||manual?'当前工位暂无关联订单':'当前设备暂无关联订单'):'当前仅可查看本工位的任务信息。'
  });
  return {title:station.type==='qc'?'检验工位详情':vacant||manual?'工位详情':'设备详情',symbol:station.type==='qc'?'shield':vacant||manual?'grid':'machine',ref:station.code,
    body:(info.pose?.placed===false?hint('工位待摆放，暂不能在场景中定位。'):'')+body+
      (ctx.s.origin?link('business-back','返回'+ctx.s.origin.label):'')+shortcut('核对工位状态',station.code+' 能接下一批吗？'),
    actions:orderAction(info)+stationAction(ctx,info)};
}
