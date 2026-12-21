import {icon} from '../components/icons.js';
import {escapeHtml as esc} from '../components/html.js';
import {metrics,metricOrder} from './telemetry.js';

// Keep demo data outside this module. The signed-in view supplies authorized
// station IDs as values and uses device codes only for display.
export function heading(machine,status,paused,machines,options={}){
  const choices=machines.some(m=>(m.value??m.id)===(machine.value??machine.id))?machines:[machine,...machines];
  const business=!!status.business;
  const source=business&&!status.manual?esc(status.source):
    `${status.manual?'人工记录':'模拟数据'}<span> · ${business?esc(status.source):'未连接实机'}</span>`;
  return `<header class="monitor-heading monitor-card">
    <div class="monitor-identity">
      <h1 tabindex="-1"><label>
        <select id="monitor-machine" data-eq-station aria-label="切换设备或工位">${choices.map(m=>`<option value="${esc(m.value??m.id)}" ${(m.value??m.id)===(machine.value??machine.id)?'selected':''}>${esc(m.id)} · ${esc(m.name)} · ${esc(m.runtime)}</option>`).join('')}</select>
        <strong>${esc(machine.id)}</strong>${icon('chevron')}</label><span>${esc(machine.name)}</span>
      </h1>
      <span class="monitor-state-group"><span id="monitor-state" class="pill" data-state="${esc(machine.runtime)}">${esc(machine.runtime)}</span><small id="monitor-since"></small></span>
    </div>
    ${status.manual&&!business?'':`<div class="monitor-modes" role="group" aria-label="监控模式">
      <button data-action="monitor-view" data-id="inspection" aria-pressed="${!options.expanded}">${icon('machine')}日常巡检</button>
      <button data-action="monitor-view" data-id="analysis" aria-pressed="${!!options.expanded}">${icon('chart')}深入分析</button>
    </div>`}
    <div class="monitor-head-actions">
      <button id="monitor-history" data-action="monitor-live" hidden>${icon('history')}<span id="monitor-review-time"></span>返回实时</button>
      <span class="monitor-source" title="${esc(status.source)}">${source}</span>
      ${status.manual||business?'':`<time id="monitor-time"></time><button data-action="monitor-stop" ${!status.running?'disabled':''} title="暂停模拟数据" aria-label="暂停模拟数据">${icon(paused?'play':'pause')}</button>`}
      <button data-action="monitor-back" ${business?'data-do="return-workshop" data-id="'+esc(machine.value)+'"':''}>${icon('arrow')}返回车间</button>
    </div>
  </header>`;
}

export function taskPanel({order,operation,operator,batchQuantity,route,remainingCount,remaining,fault,trial,seed,batchId,
  orderLink,taskLinks='',batchPicker='',jobLabel='生产任务',idle='暂无生产任务',idleHint='任务下达后显示工序与订单进度',routeLabel='工序路线'},history=false){
  if(trial)return `<aside class="monitor-card monitor-left" aria-label="历史任务">
    <h2>${icon('history')}历史任务 <small>演示样例</small></h2>
    <div class="monitor-idle">${icon('machine')}<b>样件试切</b>此时段未关联生产订单<br>无历史程序位置和工序进度</div>
  </aside>`;
  const progress=(name,done,count)=>`<div class="monitor-progress">
    <span>${name}</span><b>${done} / ${count} 件</b><strong>${Math.round(done/Math.max(1,count)*100)}%</strong>
    <progress aria-label="${name}" value="${done}" max="${count}"></progress></div>`;
  const completed=operation?.state==='已完成';
  const heading=history?'历史任务':completed?'上次任务':esc(jobLabel);
  return `<aside class="monitor-card monitor-left" aria-label="${heading}">
    <h2>${icon(history?'history':'tasks')}${heading}${operation?`<span class="pill" data-state="${esc(operation.state)}">${esc(operation.state)}</span>`:''}</h2>
    ${operation?`<div class="monitor-order">
      ${orderLink??`<button data-action="operator-order" data-id="${esc(order.id)}" aria-label="查看关联订单 ${esc(order.id)}">${esc(order.id)}${icon('external')}</button>`}
      <h3>${esc(operation.productName??order?.name)}</h3>
    </div>
    <dl><dt>${completed?'完成工序':'当前工序'}</dt><dd>${esc(operation.name)}</dd><dt>操作人员</dt><dd>${esc(operator)}</dd>
    ${batchPicker|| (batchId?`<dt>生产批次</dt><dd>${esc(batchId)}</dd>`:'')}
    </dl>
    ${progress('工序完成',operation.done,batchQuantity)}
    ${order?progress('订单合格',order.good,order.quantity):''}
    ${remainingCount>0&&!fault?`<div class="monitor-estimate">
      <div><small>工序剩余</small><strong>${remainingCount}<small> 件</small></strong></div>
      ${remaining!=null&&seed?`<div data-estimate><small>预计用时</small><strong>${remaining}<small> 分钟</small></strong></div>`:''}
    </div>${remaining!=null&&seed?`<small data-estimate class="monitor-rate">${icon('clock')}按演示节拍 2 分钟 / 件估算</small>`:''}`:''}
    ${fault?`<button class="monitor-alarm" data-action="monitor-link" data-id="events">${icon('alert')}${esc(operation.note||'工序异常待确认')}${icon('arrow')}</button>`:''}
    ${taskLinks}
    <details><summary>${icon('process')}${esc(routeLabel)} <small>${route.length<=2?route.map(op=>esc(op.name)).join(' → '):route.length+' 道'}</small>${icon('chevron')}</summary>
      <ol class="monitor-route">${route.map(op=>`<li ${op===operation?'aria-current="step"':''}>
        <span>${esc(op.name)}</span><small>${Number.isFinite(op.done)?op.done+' 件 · ':''}${esc(op.state)}</small></li>`).join('')}</ol>
    </details>`:`<div class="monitor-idle">${icon('clipboard')}<b>${esc(idle)}</b><span>${esc(idleHint)}</span></div>`}
  </aside>`;
}

export function partButtons(kind,available,shape){
  const parts=[['spindle',kind==='lathe'?'卡盘':'主轴'],['table',kind==='lathe'?(shape==='flat'?'刀架':'刀塔'):'工作台'],['tool','刀具'],['panel','面板']];
  return parts.filter(([id])=>!available||available.includes(id))
    .map(([id,name])=>`<button data-action="monitor-part" data-id="${id}" aria-pressed="false">${name}</button>`).join('');
}

export function modelPanel(machine,options){
  const manual=machine.kind==='qc';
  const modes=options.custom?[['outside','外观'],['inside','正视']]:manual?[['outside','全貌'],['detail','测量区'],['panel','显示屏']]:
    [['outside','外观'],['inside','加工区'],['detail','特写'],['panel','控制台'],['透视','透视']];
  const motionPaused=options.animationPaused;
  return `<section class="monitor-center" aria-label="设备三维示意">
    <div class="monitor-stage-slot">
      <div id="monitor-model" aria-label="设备三维示意"></div>
    </div>
    <button id="monitor-callout" hidden data-action="monitor-part" data-id="tool"><span></span></button>
    <div class="monitor-scene-title"><div class="monitor-phase-wrap"><span id="monitor-stage" hidden></span><span id="monitor-phase" class="eq-model-tag">${esc(options.phase??'结构示意')}</span></div>
      <div class="monitor-parts" role="group" aria-label="镜头">
        <button data-action="monitor-angle" title="恢复斜视" aria-label="恢复斜视">${icon('product')}</button>
        <button data-action="monitor-front" title="正视" aria-label="正视">${icon('top')}</button>
      </div>
    </div>
    <div id="monitor-part-info" hidden></div>
    <div id="monitor-path-legend" hidden><span>已走过</span><span>后续路径</span><span>当前点</span></div>
    ${manual||options.custom?'':`<div class="monitor-parts monitor-side" role="group" aria-label="部件定位">
      ${partButtons(machine.kind)}
      <button data-action="monitor-trajectory" ${options.readOnly?'disabled title="未采集程序位置，无法查看轨迹"':''} aria-pressed="${!!options.trajectory}">轨迹</button>
      ${options.readOnly?'':`<button data-action="monitor-motion" title="${motionPaused?'恢复模型动画':'冻结模型动画'}" aria-label="${motionPaused?'播放动画':'暂停动画'}">${icon(motionPaused?'play':'pause')}</button>`}
    </div>`}
    <div class="monitor-camera" role="group" aria-label="模型显示模式">
      ${modes.map(([id,name])=>`<button data-action="monitor-mode" data-id="${id}" aria-pressed="${id===(options.mode??'outside')}">${name}</button>`).join('')}
    </div>
  </section>`;
}

export function telemetryPanel(status){
  const offline=status.business;
  if(status.manual)return `<aside class="monitor-card monitor-right monitor-manual">
    <h2>${icon('clipboard')}检验工位<small>人工记录</small></h2>
    ${status.noTasks?'<div class="monitor-idle">当前账号无任务查看权限</div>':`<dl><dt>关联工序</dt><dd>${esc(status.operation?.name??'暂无任务')}</dd>
    <dt>任务状态</dt><dd>${esc(status.operation?.state??'—')}</dd>
    <dt>本单合格</dt><dd>${status.order?status.order.good+' 件':'—'}</dd>
    <dt>本单待判定</dt><dd>${status.order?.hold!=null?status.order.hold+' 件':'—'}</dd>
    <dt>本工位报工</dt><dd>${status.reports.length} 条</dd></dl>
    ${status.taskAction??`<button data-action="${status.order?'monitor-task':'operator'}">${icon('tasks')}查看现场任务${icon('external')}</button>`}`}</aside>`;
  return `<aside class="monitor-card monitor-right" aria-label="设备遥测">
    <h2>${icon('sliders')}机床参数 <small id="monitor-updated">${offline?'未采集':'模拟采样'}</small></h2>
    ${status.business?'<div data-live-alarm role="status" hidden></div>':''}
    <div id="monitor-readings">${metricOrder.map(i=>{
      const m=metrics[i];
      return `<button type="button" data-action="monitor-metric" data-id="${i}" aria-pressed="${!!status.selected?.includes(i)}" title="查看${m.label}趋势">
        <span>${m.label}<small hidden></small></span><svg class="metric-spark" viewBox="0 0 110 32" preserveAspectRatio="none" aria-hidden="true"></svg>
        <span><strong>—</strong> <em>${m.unit}</em></span></button>`;
    }).join('')}</div>
    <div class="monitor-quick-links">
      ${status.noTasks?'':`<button data-action="monitor-link" data-id="tools">当前刀具 <b id="monitor-tool">${offline?'未采集':'—'}</b>${icon('arrow')}</button>
      <button data-action="monitor-link" data-id="program">执行程序 <b id="monitor-program-state">${offline?'未采集':'—'}</b><small id="monitor-version-badge" hidden></small>${icon('arrow')}</button>`}
      <button class="monitor-guard-link" data-action="monitor-link" data-id="guard">加工监护
        <b>${icon('shield')}<strong id="monitor-guard-mode">${offline?'不可用':'—'}</strong></b>${icon('arrow')}</button>
    </div>
  </aside>`;
}
