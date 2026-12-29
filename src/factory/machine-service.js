import {cell,facts,head} from '../monitor/sections.js';
import {signalLabel} from './measurements.js';
import {caseRow,samplesFor,signalRows,visibleHistory} from './station-events.js';
import {btn,data,esc,fields,hint,icon,input,link,lookup,select,tag,when} from './ui.js';

const categories={check:'日常点检',replace:'更换刀具或刀片',repair:'故障维修',service:'完成保养',plan:'安排保养'};
const empty=message=>`<p class="monitor-note">${esc(message)}</p>`;

export function serviceEditor(ctx,info,id){
  const {station,asset,observations}=info;
  if(!asset||asset.id!==id||info.manual||!ctx.can('maintenance.record'))throw Error('当前设备或登记权限已变更，请重新核对。');
  const day=observations?.service?.today||ctx.p.workshop.businessDate;
  const form=fields('登记维保', 'device.service',
    hint(station.code+' · '+asset.code+'　记录将保存在本机实物档案中，不改变库存和机床状态。')+
    select('category','记录类型',Object.entries(categories),'check')+
    input('tool','现场刀号','','text','maxlength="40" placeholder="请核对实际更换的刀号"')+
    input('nextDue','下次保养日期','','date',`min="${esc(day)}"`)+
    input('note','工作内容或处理结果','','text','required maxlength="240" placeholder="填写现场情况和处理结果"',true)+
    '<p class="fx-wide monitor-note" data-plan-help></p>','','保存记录',node=>{
      const values=data(node);
      if(!values.note.trim())throw Error('请填写工作内容或处理结果。');
      return {...values,nextDue:values.nextDue||null,tool:values.tool||null,stationId:station.id,assetId:asset.id};
    });
  form.bind=node=>{
    const {category,tool,nextDue}=node.elements;
    function sync(){
      const plan=category.value==='plan',care=category.value==='service';
      tool.disabled=category.value!=='replace';
      tool.required=!tool.disabled;
      nextDue.required=plan;
      nextDue.disabled=!plan&&!care;
      for(const el of [tool,nextDue])el.closest('label').hidden=el.disabled;
      const help=node.querySelector('[data-plan-help]');
      help.textContent=care?'本次保养登记完成后，留空表示暂不安排下次保养。':plan?
        '将更新本机下次保养日期，不会记为已完成。':'';
      help.hidden=!help.textContent;
    }
    category.addEventListener('change',sync);sync();
  };
  return form;
}

function equipmentLog(ctx,info,log){
  const {asset}=info;
  if(!ctx.can('resources.read'))return empty('当前账号无设备实物查看权限。');
  if(!asset)return empty('本工位尚未安装设备。安装后可登记点检、维修和保养。');
  const due=log?.nextDue;
  const plan=due?tag(due<log.today?'已逾期':due===log.today?'今日到期':'已安排',due<=log.today?'warn':'info'):'';
  const list=log?.entries||[];
  const entry=row=>`<article class="mw-service"><div><b>${esc(categories[row.category])}${row.tool?' · '+esc(row.tool):''}</b>
    <small>${esc(row.station)} · ${esc(row.operator)} · ${esc(when(row.at))}</small></div>
    <p>${esc(row.note)}</p>${row.nextDue?`<small>当次安排 · ${esc(row.nextDue)}</small>`:''}</article>`;
  return `<div class="mw-plan"><span>下次保养</span><b>${esc(due||(log?'未安排':'读取中…'))}</b>${plan}</div>`+
    (list.length?list.slice(0,3).map(entry).join('')+(list.length>3?
      `<details data-evidence="service-${esc(asset.id)}"><summary>更多维保记录 · ${list.length-3}${log.more?'（仅列最近 30 条）':''}</summary>
       ${list.slice(3).map(entry).join('')}</details>`:''):log?empty('暂无维保记录。'):'');
}

function materialRows(ctx,info,history){
  const requirements=info.task?.requirements||[];
  const uses=history.jobs.flatMap(t=>(t.uses||[]).map(u=>({...u,task:t}))).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
  const resource=id=>ctx.can('resources.read')&&lookup(ctx.d.resources,id);
  const demand=requirements.map(r=>{
    const spec=resource(r.resourceId);
    const held=info.task.uses?.filter(u=>u.resourceId===r.resourceId&&!u.endedAt).map(u=>u.assetCode);
    return `<div class="mw-part"><div><b>${esc(r.code)}${spec?.name?' · '+esc(spec.name):''}</b>
      <small>需求 ${r.quantity} ${esc(spec?.unit||'')}${held?.length?' · '+esc(held.join('、')):''}</small></div>
      ${spec?link('open-resource','资源档案',spec.id):''}</div>`;
  }).join('');
  const rows=uses.map(u=>{
    const spec=resource(u.resourceId),material=spec?.type==='material';
    const status=material?'已扣库存':u.endedAt?'已归还':'已领用';
    return `<div class="mw-part"><div><b>${esc(u.assetCode)} · ${u.quantity} ${esc(u.unit)}</b>
      <small>${esc([u.task.batchNo,when(u.startedAt),u.reason].filter(Boolean).join(' · '))}</small></div>
      ${tag(status,!material&&!u.endedAt?'info':'neutral')}${link('open-task','查看任务',u.task.id)}</div>`;
  }).join('');
  return `<div class="mw-panes"><section class="mw-box">${head('layers','工序资源需求',info.task?.batchNo,
    info.task?link('open-task','查看现场任务',info.task.id):'')}${demand||empty('未指定资源需求。')}</section>
    <section class="mw-box">${head('history','资源领用记录',uses.length+' 条',history.scope)}
      ${rows||(history.loading?'':empty('暂无资源领用记录。'))}${history.foot}</section></div>`;
}

export function tooling(ctx,info){
  const {station,asset,sample,observations}=info;
  const stock=materialRows(ctx,info,visibleHistory(ctx,info));
  if(info.manual)return head('wrench','量具与资源','检验工位')+stock;
  const changes=samplesFor(ctx,info,'tool');
  const entries=(observations?.incidents||[]).filter(i=>i.state!=='closed'&&['breakage','chipping'].includes(i.category)
    &&(!i.assetId||i.assetId===asset?.id));
  const service=asset&&observations?.service?.assetId===asset.id?observations.service:null;
  const last=service?.lastReplacement;
  const edit=ctx.can('maintenance.record')&&asset?btn('device.service','登记维保',asset.id,'plus','ui-secondary'):'';
  const stats=facts([cell('当前刀号',sample?.tool,sample?.tool?'数控系统反馈':signalLabel(station)),
    cell('最近刀号变化',changes[0]?.detail,changes[0]?.time||'当前窗口未观测到'),
    cell('刀具异常',observations?entries.length+' 项':'—',entries.length?'待核查或归档':'未归档的断刀与崩刃',entries.length?'warn':''),
    cell('上次换刀登记',last?.tool,last?when(last.at):!ctx.can('resources.read')?'无查看权限':
      !asset?'尚未安装设备':service?'暂无登记':'等待读取')]);
  const list=changes.length?signalRows(changes.slice(0,4))+(changes.length>4?
    `<details data-evidence="tool-events"><summary>更早变化 · ${changes.length-4} 次</summary>${signalRows(changes.slice(4))}</details>`:''):
    empty(observations?.samples?.length?'连续有效采样中尚未观测到刀号变化。':'暂无可用于对比的刀号采样。');
  return head('wrench','刀具与维保',[station.code,asset?.code].filter(Boolean).join(' · '),edit)+stats+
    entries.map(item=>caseRow(ctx,info,item)).join('')+
    `<div class="mw-panes">
      <section class="mw-box"><h3>${icon('timeline')}刀号变化 <small>采样窗口内 · ${changes.length} 次</small></h3>
      ${list}${empty('刀号变化来自机床采样，无法据此推算刀具寿命。更换刀具或刀片请单独登记。')}</section>
      <section class="mw-box"><h3>${icon('calendar')}设备维保 <small>${esc(asset?.code||'')}</small></h3>
      ${equipmentLog(ctx,info,service)}</section></div>`+stock;
}
