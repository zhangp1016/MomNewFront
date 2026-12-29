import {canMonitor} from './floor-plan.js';
import {request,sitePath} from './api.js';
import {bar,esc,hint,link,lookup,tag,when} from './ui.js';
import {canAt} from './areas.js';
import {taskStates} from '../services/contracts.js';
import {docTitle,opCode} from './archive-data.js';

export const issued={prepared:'待取件',retrieved:'已提供取件',received:'已人工签收',matched:'回传一致',different:'回传有差异',reviewed:'差异已复核',revoked:'已撤销'};

export function lotProgress(ctx,p,b,v){
  const {d}=ctx;
  const work=b.tasks.map(t=>{
    const task=lookup(d.tasks,t.id)||t;
    const i=v?.operations.findIndex(op=>op.id===task.operationId);
    const op=i>=0?v.operations[i]:null;
    const ids=new Set(op?.fileIds||[]);
    const programs=p.files.filter(f=>f.kind==='program'&&ids.has(f.id));
    const allowed=['programs.issue','orders.detail','tasks.read','engineering.read'].every(right=>canAt(ctx,t.stationId,right));
    const assigned=programs.map(f=>{
      const rows=(p.programIssues||[]).filter(item=>item.taskId===t.id&&item.versionId===v.id&&
        item.stationId===t.stationId&&item.operationId===op.id&&item.fileId===f.id);
      const steps=rows.map(item=>{
        const expired=['prepared','retrieved'].includes(item.state)&&Date.parse(item.expiresAt)<=Date.now();
        return `<small>${esc([item.machine,when(item.createdAt),expired?'交接单已过期':issued[item.state]].join(' · '))}</small>`;
      }).join('');
      return `<div class="pa-assigned"><span>工艺指定　${esc(docTitle(f))} · ${esc(f.version)}</span>
        ${allowed?steps||'<small>无可见交接单</small>':'<small>交接记录未授权</small>'}</div>`;
    }).join('');
    const name=[op?opCode(op,i):task.operationCode,t.name,t.stationCode].filter(Boolean).join(' · ');
    return `<div class="pa-work"><div>${canAt(ctx,t.stationId,'tasks.read')?link('open-task',name,t.id):esc(name)}</div>
      <div>${assigned||''}</div><div>${tag(taskStates[t.state]||'待核对',t.state==='completed'?'ok':t.state==='running'?'info':'neutral')} ${esc(t.done)} / ${esc(b.quantity)} 件</div></div>`;
  }).join('');
  return work?`<details class="pa-work-log"><summary>工序执行与程序交接 · ${b.tasks.length} 道工序</summary>${work}</details>`:'';
}

export function stationPanel(ctx,lots){
  const ids=new Set(lots.flatMap(({b})=>b.tasks.filter(t=>t.state!=='completed').map(t=>t.stationId)));
  const stations=(ctx.d.stations||[]).filter(st=>ids.has(st.id)&&canMonitor(ctx.d,st)&&st.type!=='qc'&&
    canAt(ctx,st.id,'stations.read')&&canAt(ctx,st.id,'engineering.read')&&canAt(ctx,st.id,'snapshots.read'));
  if(!stations.length)return '';
  return `<section class="fx-sheet pa-signals"><header><h2>相关工位采集快照</h2>
    ${bar(link('arc-signals','刷新采集'))}</header>${hint('控制器报告的程序号仅反映采样时刻的工位状态，不能证明某批次已交接或执行了指定文件。')}
    <div class="pa-readings">${stations.map(st=>`<div>${link('asset-monitor',st.code,st.id)}
      <span data-arc-signal="${esc(st.id)}">读取中…</span></div>`).join('')}</div></section>`;
}

export function showSignals({p,d},root,handle){
  const fields=root.querySelectorAll('[data-arc-signal]');
  if(!fields.length)return;
  const controller=new AbortController();
  const button=root.querySelector('[data-do=arc-signals]');
  button.disabled=true;
  const status={offline:'已离线',stale:'采集已过期',missing:'暂无采样'};
  request(sitePath(p)+'/devices?board=1',{person:p,signal:controller.signal}).then(data=>{
    if(controller.signal.aborted)return;
    for(const node of fields){
      const st=lookup(data.stations,node.dataset.arcSignal);
      const channel=d.channels?.find(ch=>ch.stationId===node.dataset.arcSignal);
      const message=st?.quality==='valid'?st.readings?.program||'未上报程序号':status[st?.quality]||'暂无采集数据';
      node.textContent=data.revision!==d.revision?'数据已变化，请刷新页面。':
        [channel?.source,message,st?.capturedAt&&when(st.capturedAt)].filter(Boolean).join(' · ');
    }
  }).catch(error=>{
    if(controller.signal.aborted)return;
    if(error.status===401||error.code==='scope_changed')return handle(error);
    for(const node of fields)node.textContent='采集暂时不可用';
  }).finally(()=>{button.disabled=false;});
  return ()=>controller.abort();
}
