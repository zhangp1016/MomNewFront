import {bar,btn,confirm,data,esc,fields,fileInput,hint,icon,input,link,lookup,row,select,when} from './ui.js';
import {channelFor,installedAt} from './installation.js';
import {binding,stationInfo} from './station-data.js';
import {findings,monitorKinds} from './measurements.js';
import {serviceEditor} from './machine-service.js';

export function captureSetting(d,can,asset,station){
  if(!installedAt(asset,station)||['manual','qc'].includes(station.type))return '';
  const channel=channelFor(d,station,asset);
  const labels=channel?row('采集来源',channel.source)+
    (channel.adapter?row('点位配置',channel.adapter.profile+(channel.adapter.remote?' · '+channel.adapter.protocol:' · '+channel.adapter.points+' 项')):'')+
    row('控制系统',channel.controller)+row('设备序列号',channel.serial)+
    `<div class="fx-line"><span>最后采样</span><b data-last-at="${esc(station.id)}">${station.capturedAt?esc(when(station.capturedAt)):'等待首条数据'}</b></div>`:'';
  if(!can('devices.configure'))return labels;
  return labels+bar(channel&&link('mc-check','采集诊断',channel.id),
    channel?link('device.close','撤销通道',channel.id):link('device.open','配置只读采集',station.id));
}

const description=label=>input('note',label,'','text','required maxlength="120"',true);
const actions={request:'请求现场核验',verify:'登记核验结果',close:'归档事件',reopen:'重新核查',
  receive:'人工签收',review:'复核差异',revoke:'撤销交接'};

export function deviceForm(ctx,kind,id,extra){
  const {d,s}=ctx;
  if(kind==='device.open'){
    const station=lookup(d.stations,id),{asset}=binding(d,id);
    if(!asset||!station?.active)throw Error('请先启用工位并安装设备。');
    return fields('配置只读采集',kind,
      hint(asset.code+' · '+station.code+'。每个通道只允许一台网关上报此设备的观测值。')+
      input('serial','设备序列号','','text','required maxlength="120"')+
      input('controller','控制系统及版本','','text','required maxlength="120"')+
      input('source','采集来源','','text','required maxlength="120" placeholder="如 一车间网关 01"')+
      input('staleSeconds','过期时间（秒）',15,'number','min="3" max="900" required')+
      hint('保存后仅展示一次通道密钥。在「采集诊断」下载 OPC UA 或 MTConnect 点位模板，配置本地采集器。收到有效采样后才显示已联网。'),
      '','开通采集',form=>({...data(form),assetId:asset.id,stationId:id}));
  }
  if(kind==='device.close'){
    const channel=lookup(d.channels,id);
    return confirm('撤销只读通道',kind,id,'撤销通道','将立即停用「'+channel.source+'」的采集密钥。历史证据保留。重新开通时将生成新密钥。');
  }
  if(!['device.service','guard.report','guard.act','program.issue','program.act','program.return'].includes(kind))return;
  const info=stationInfo(ctx,lookup(d.stations,s.id),s.taskId);
  if(kind==='device.service')return serviceEditor(ctx,info,id);
  const {task,asset,station,observations}=info;
  const possible=info.work.filter(t=>['running','blocked'].includes(t.state));
  const taskSelect=()=>possible.length?select('taskId','疑似受影响的工序',[['','范围待核实'],
    ...possible.map(t=>[t.id,t.batchNo+' · '+t.name])],'',true,false):'';
  if(kind==='guard.report'){
    return fields('上报监护事件',kind,hint(station.code+' · 仅登记现场观察，不会执行机床动作或改变在制品状态。')+
      select('category','异常类型',[['','请选择异常类型'],...Object.entries(monitorKinds)],'',true)+
      taskSelect()+description('现场现象或证据'),'','登记事件',
      form=>({...data(form),stationId:station.id,taskId:data(form).taskId||null}));
  }
  if(kind==='guard.act'){
    const item=lookup(observations.incidents,id);
    const choose=!item.taskId&&['request','verify'].includes(extra);
    return fields(actions[extra],kind,hint(monitorKinds[item.category]+' · '+(item.ref||'现场上报')+
      '。只保留处置记录，设备反馈独立采集。质量冻结和任务暂停需在原业务流程核对。')+
      (choose?taskSelect():'')+(extra==='verify'?select('finding','核验分类',
        [['','仅记录文字结论'],...Object.entries(findings)],'',true,false):'')+
      description(({request:'需现场核验的项目',verify:'现场核验结果与影响范围',close:'归档结论',reopen:'重新核查原因'})[extra]),
      id,actions[extra],form=>({...data(form),action:extra,taskId:data(form).taskId||null,
        ...(extra==='verify'?{finding:data(form).finding||null}:{})}));
  }
  if(kind==='program.issue'){
    const file=lookup(task.files,id);
    return fields('核对程序交接',kind,
      hint('按批次锁定批准版及目标设备，确认后由授权人员取件并线下交接。')+
      `<div class="fx-wide fx-handoff-target">
        ${row('目标实物',asset.code+' · '+station.code)}${row('批次 / 工序',task.batchNo+' · '+task.name)}
        ${row('图版 / 工艺',task.drawing+' · '+task.version)}${row('程序原件',file.name+' · '+file.version)}
        ${row('SHA-256',file.sha256)}</div>`+
      input('validHours','取件与签收有效期（小时）',24,'number','required min="1" max="168"',true)+
      hint('过期后需撤销并重新建单。已签收的程序仍可回传核对。'),
      '','建立交接单',form=>({...data(form),taskId:task.id,fileId:file.id,assetId:asset.id}));
  }
  const issue=lookup(observations.issues,id);
  const target=issue.target;
  const context=target.batch+' · '+target.machine+' · '+target.name;
  if(kind==='program.return')return fields('登记人工回传',kind,hint(context+'。请上传现场取回的原始文件。将单独保存并逐字节校验，不覆盖批准版。')+
    fileInput(),id,'保存并比对',form=>({...data(form),version:target.fileVersion}));
  if(kind==='program.act')return fields(actions[extra],kind,hint(context+'。'+({
    receive:'请核对目标设备和程序编号。人工签收不能证明机床已经接收或执行。',
    review:'请记录差异处置结论。回传件只作证据，复核后不会替换批准版。',
    revoke:'撤销后不再允许通过此单取件，已取出的文件需现场处理。'
  })[extra])+description(({receive:'签收说明',review:'处置结论',revoke:'撤销原因'})[extra]),id,
  actions[extra],form=>({...data(form),action:extra}));
}

export function showChannelKey(saved){
  const modal=document.createElement('dialog');
  modal.className='fx-modal fx-key';
  modal.setAttribute('aria-label','保存采集密钥');
  modal.innerHTML=`<form method="dialog">
    <header>${icon('shield')}<h2>保存采集密钥</h2></header>
    <div class="fx-fields">${hint('请保存在采集网关的凭据存储中。关闭后无法再次查看，遗失时请撤销通道并重新配置。')}
      <div class="fx-wide"><b>通道 ID</b><code>${esc(saved.id)}</code>
      <b>采集密钥</b><code>${esc(saved.observationKey)}</code></div>
      <p role="status"></p>
    </div>
    <footer>${btn('copy-key','复制密钥','','copy')}<button class="ui-primary" type="submit">已保存，关闭</button></footer>
    </form>`;
  document.body.append(modal);
  modal.querySelector('[data-do=copy-key]').onclick=async()=>{
    const result=modal.querySelector('[role=status]');
    try{await navigator.clipboard.writeText(saved.observationKey);result.textContent='已复制，请妥善保管。';}
    catch{result.textContent='剪贴板不可用，请手动选取密钥。';}
  };
  modal.onclose=()=>{modal.remove();modal.replaceChildren();delete saved.observationKey;};
  modal.showModal();
}
