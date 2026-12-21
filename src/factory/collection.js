import {request,sitePath} from './api.js';
import {btn,esc,icon,input,link,lookup,select,tag} from './ui.js';
import {monitorKinds,operatingMode,signalLabel,timeLabel} from './measurements.js';

export const windows=[[900,'15 分钟'],[3600,'1 小时'],[28800,'8 小时'],[86400,'24 小时']];
const scenarios={chipping:'疑似崩刃',breakage:'疑似断刀',reject:'请求被拒',timeout:'响应超时',
  missing:'负载缺失',offline:'设备离线',reference:'80 秒样例',production:'正常生产'};
const time=ms=>ms?timeLabel(ms):'—';
const percent=value=>value==null?'—':value.toFixed(1)+'%';
const round=n=>Number(n.toFixed(1));
const quantity=value=>Number(value||0).toLocaleString('zh-CN');
function duration(sec){
  if(sec<60)return round(sec)+' 秒';
  if(sec<3600)return Math.floor(sec/60)+' 分 '+Math.floor(sec%60)+' 秒';
  return Math.floor(sec/3600)+' 时 '+Math.floor(sec%3600/60)+' 分';
}
const stat=(label,value,help='')=>`<div><span>${esc(label)}</span><b>${esc(value)}</b>${help?`<small>${esc(help)}</small>`:''}</div>`;

export function signalStrip(st){
  return `<div class="mc-strip" data-telemetry="${esc(st.id)}">${[['rpm','主轴','r/min'],['loadPct','负载','%'],['feedMmMin','进给','mm/min']].map(([key,label,unit])=>
    `<div><small>${label}</small><b data-reading="${key}">${st.quality==='valid'?(st.readings?.[key]??'—'):'—'}</b><small>${unit}</small></div>`).join('')}</div>`;
}

export function liveCaption(st){
  if(st.quality!=='valid')return '—';
  const {rpm,loadPct}=st.readings||{};
  return (rpm==null?'—':rpm)+' r/min · '+(loadPct==null?'—':loadPct+'%');
}

export function paintStations(d){
  for(const node of document.querySelectorAll('[data-telemetry]')){
    const st=lookup(d.stations,node.dataset.telemetry);
    if(!st)continue;
    if(node.matches('small'))node.textContent=liveCaption(st);
    for(const el of node.querySelectorAll('[data-reading]')){
      el.textContent=st.quality==='valid'?(st.readings?.[el.dataset.reading]??'—'):'—';
    }
  }
}

function pointValue(row){
  if(row.value==null)return '—';
  if(row.key==='mode')return operatingMode(row.value);
  if(row.key==='state')return signalLabel({state:row.value,quality:'valid'});
  return row.value+(row.unit?' '+row.unit:'');
}

const pilotKind={sim:'模拟联调',edge:'外部采集',unknown:'网关未提供点表标识',changed:'点表与采集端不一致'};
const verdict={match:'一致',different:'有偏差',unchecked:'未核对'};
function checkHistory(commission){
  if(!commission)return '';
  const {mapping,kind,records}=commission;
  const label=mapping?mapping.slice(-8):'';
  const current=records.find(row=>row.mapping===mapping);
  const mismatch=current?.points.some(x=>x.result==='different');
  const title=['sim','edge'].includes(kind)&&mapping?
    (!current?'本点表待核对':mismatch?'上次发现偏差':'已留存核对记录'):'待确认点表';
  return `<div class="mc-commission">
    <div><b>${esc(pilotKind[kind])} ${esc(label)}</b>
      ${tag(title,!current||mismatch?'warn':'info')}</div>
    ${records.length?`<details><summary>最近核对 · ${records.length} 条</summary>
      ${records.map(x=>`<article>
        <b>${esc(new Date(x.at).toLocaleString('zh-CN',{hour12:false}))} · ${esc(x.operator)}</b>
        <p>${esc(pilotKind[x.kind])} · ${esc(x.protocol)} · 点表 ${esc(x.mapping.slice(-8))} · 采样 #${esc(x.seq)}</p>
        <p>${x.points.map(item=>esc(item.name+' '+pointValue(item)+' '+verdict[item.result])).join('　')}</p>
        <p>截至核对帧的 ${x.frames} 条采样 · 离线 ${x.offline} 条 · 超时间隔 ${x.gaps} 次 · 最长间隔 ${x.maxGapMs==null?'—':duration(x.maxGapMs/1000)}${x.changed?' · 含不同点表':''}</p>
        <p>${esc(x.note)}</p></article>`).join('')}</details>`:''}
    </div>`;
}

export function pointForm(channelId,data){
  const {commission,points,capturedAt,seq,stationId,code}=data;
  const {mapping,kind,fields}=commission;
  const rows=points.filter(x=>fields.includes(x.key)&&x.value!=null);
  return {kind:'device.check',title:'核对采集点',save:'留存记录',
    html:`<div class="fx-wide mc-check-info"><b>${esc(code)} · ${esc(pilotKind[kind])} · ${esc(commission.protocol)} · ${esc(mapping.slice(-8))}</b>
      <p>固定采样 ${esc(time(capturedAt))} · #${esc(seq)} · ${commission.protected?'采集端声明已加密':'未声明加密'}</p>
      <p>${kind==='sim'?'仅留存模拟联调记录。':'对照同一时刻的机床面板，未核对的读数请留空。'}记录不会改变联网状态。</p></div>
      ${rows.map(x=>select('check_'+x.key,x.name+' · '+pointValue(x),
        [['',x.key==='state'?'请选择':'未核对'],['match','一致'],['different','有偏差']],'',false,x.key==='state')).join('')}
      ${input('note','核对依据或偏差说明','','text','required maxlength="120" placeholder="记录面板读数或现场单号，请勿填写账号和密钥"',true)}`,
    read(form){
      const values=new FormData(form),comparisons={};
      for(const x of rows){
        const value=values.get('check_'+x.key);
        if(value)comparisons[x.key]=value;
      }
      return {stationId,channelId,seq,mapping,comparisons,note:values.get('note').trim()};
    },
  };
}

function details(data){
  const {adapter,health:h,quality,points}=data;
  const fresh=quality==='valid';
  const count=points.filter(x=>x.value!=null).length;
  const diagnosis=h?.inputError==='configuration'?'采集配置待核对':h?.disabled?'通道已停用':h&&!h.connected?'采集器未响应':h?.inputError?'协议连接中断':
    h?.outputError?'上报中断，正在缓存':fresh?'采集中':quality==='stale'?'采集过期':quality==='offline'?'设备离线':'等待有效数据';
  const ok=fresh&&(!h||h.connected&&!h.disabled&&!h.inputError&&!h.outputError);
  return `<div class="mc-heading"><strong>${esc(adapter?.profile||'只读通道')}</strong>
      ${tag(diagnosis,ok?'ok':'warn')}<span>${adapter?.simulated?'模拟设备 · ':''}${esc(adapter?.protocol||'外部网关')}</span></div>
    <div class="mc-stats">${stat('最近采样',time(data.capturedAt))}${stat('有读数的点位',count+' / '+points.length)}
      ${stat('接收延迟',h?.lagMs!=null&&ok?h.lagMs+' ms':'—')}${stat('待补传',h?quantity(h.pending)+' 条':'—')}</div>
    ${h?`<p class="mc-diagnostic-note">采集器累计确认 ${quantity((h.sent||0)+(h.duplicates||0))} 条　重复 ${quantity(h.duplicates)}　隔离 ${quantity(h.quarantined)}　重连 ${quantity(h.reconnects)}</p>`:''}
    ${checkHistory(data.commission)}
    <div class="mc-point-table"><div><span>采集点</span><span>源标识</span><span>换算倍率</span><span>当前值</span></div>
      ${points.map(x=>`<div><b>${esc(x.name)}</b><code>${esc(x.point)}</code><span>× ${x.factor}</span><b>${esc(pointValue(x))}</b></div>`).join('')}</div>
      <p class="mc-diagnostic-note">${!fresh?'无有效采样，当前值已留空。':'破折号表示此刻没有有效读数。'}测试连接会比对两次上报的采集序号。</p>`;
}

export function diagnostics(ctx,id,handle,showForm){
  const {p,d}=ctx;
  const channel=lookup(d.channels,id);
  const station=lookup(d.stations,channel?.stationId);
  if(!station||!ctx.can('devices.configure'))return;
  const modal=document.createElement('dialog');
  modal.className='fx-modal mc-diagnostics';
  modal.setAttribute('aria-label','采集诊断');
  modal.innerHTML=`<form method="dialog"><header>${icon('sliders')}<h2>采集诊断</h2>
    <span>${esc(station.code)}</span><button aria-label="关闭" type="submit">${icon('close')}</button></header>
    <div class="mc-scroll">正在读取采集点…</div>
    <div class="mc-templates" hidden></div>
    <footer><span role="status"></span><button type="button" class="ui-secondary" data-compare hidden>核对点位</button><button type="button" class="ui-primary" data-test-channel>${icon('play')}测试连接</button></footer></form>`;
  document.body.append(modal);
  const test=modal.querySelector('[data-test-channel]'),status=modal.querySelector('[role=status]');
  const content=modal.querySelector('.mc-scroll'),controller=new AbortController();
  const templates=modal.querySelector('.mc-templates');
  const query=new URLSearchParams({channelId:channel.id,stationId:station.id});
  const compare=modal.querySelector('[data-compare]');
  compare.onclick=()=>{
    if(!last||compare.disabled)return;
    modal.close();
    showForm('device.check',channel.id,{...last,stationId:station.id,code:station.code});
  };
  let timer,start=null,last;
  test.disabled=true;
  async function refresh(){
    try{
      const data=await request(sitePath(p)+'/device-diagnostics?'+query,
        {person:p,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])});
      if(!modal.open)return;
      const y=content.scrollTop;
      const open=content.querySelector('.mc-commission details')?.open;
      content.innerHTML=details(data);
      const history=content.querySelector('.mc-commission details');
      if(open&&history)history.open=true;
      content.scrollTop=y;
      compare.hidden=!data.commission?.mapping||!['edge','sim'].includes(data.commission.kind);
      compare.disabled=data.quality!=='valid'||data.seq==null;
      if(!last&&Object.keys(data.templates||{}).length){
        templates.hidden=false;
        templates.textContent='下载点位模板';
        for(const [label,profile] of Object.entries(data.templates)){
          const button=document.createElement('button');
          button.type='button';button.textContent=label;
          button.onclick=()=>{
            const url=URL.createObjectURL(new Blob([JSON.stringify([profile],null,2)],{type:'application/json'}));
            const a=document.createElement('a');
            a.href=url;a.download=profile.protocol+'-sources.json';a.click();
            setTimeout(()=>URL.revokeObjectURL(url),5000);
            status.textContent='请在采集端配置地址、点位、单位与密钥。模板不含密钥。';
          };
          templates.append(button);
        }
      }
      if(start!=null){
        const valid=data.quality==='valid'&&data.seq!=null&&data.seq!==last?.seq&&
          (!data.health||data.health.connected&&!data.health.inputError&&!data.health.outputError);
        if(valid||performance.now()-start>Math.max(5000,(data.adapter?.period||1)*2500)){
          status.textContent=valid?'连接正常，已收到新的有效采样。':'未收到新采样，请检查采集器与设备连接。';
          start=null;test.disabled=false;
        }
      }
      last=data;
      if(start==null)test.disabled=false;
    }catch(e){
      if(!modal.open)return;
      if([401,403,409].includes(e.status)){modal.close();handle(e);return;}
      content.textContent='读取采集点失败，正在重试。';
      status.textContent='连接中断';test.disabled=compare.disabled=true;start=null;
    }finally{if(modal.open)timer=setTimeout(refresh,1500);}
  }
  test.onclick=()=>{test.disabled=true;start=performance.now();status.textContent='正在等待新的有效采样…';};
  modal.onclose=()=>{clearTimeout(timer);controller.abort();modal.remove();};
  modal.showModal();refresh();
}

export async function startTrial(ctx,scenario){
  const {s,p,d,can}=ctx;
  const channel=d.observations?.channel;
  if(!channel||channel.stationId!==s.id||!d.observations.adapter?.simulated||d.observations.adapter.remote||
    !can('devices.configure')||!can('guard.review')||!Object.hasOwn(scenarios,scenario))return;
  return request(sitePath(p)+'/device-simulation',{method:'POST',person:p,
    body:{nonce:crypto.randomUUID(),scenario,stationId:s.id,channelId:channel.id}});
}

function outcome(run){
  if(!run)return '持续生产';
  if(run.stopped)return '已收到停止反馈';
  if(run.decision==='rejected')return '虚拟设备拒绝请求';
  if(run.decision==='timeout')return '响应超时，结果未知';
  if(run.decision==='cancelled')return '场景已结束';
  if(run.decision==='not_detected')return '未检出异常';
  if(run.decision==='expired')return '联调已过期';
  if(run.moving)return '仍在运动';
  if(run.acknowledged)return '已受理，等待反馈';
  if(run.detected)return '已检出，等待响应';
  return run.finished?'已完成':run.started?'模拟中':'等待模拟器';
}

export function labReady(observations){
  const health=observations?.health;
  const delay=Date.parse(observations?.asOf)-health?.lastSource;
  return Boolean(health?.connected&&!health.disabled&&!health.inputError&&!health.outputError&&delay>=-2000&&delay<6000);
}

export function labPanel(ctx,info){
  const {adapter,trials}=info.observations||{};
  if(!adapter?.simulated||adapter.remote||!ctx.can('devices.configure')||!ctx.can('guard.review'))return '';
  const run=trials?.[0],busy=run&&!run.finished;
  const enabled=labReady(info.observations);
  const fault=run&&['chipping','breakage','reject','timeout'].includes(run.scenario);
  const replayAt=run?.started?Math.min(Date.parse(info.observations.asOf),run.started+(run.scenario==='reference'?53000:5000)):0;
  const stage=(label,when,text)=>`<div data-done="${!!when}"><small>${label}</small><b>${esc(text)}</b><time>${time(when)}</time></div>`;
  return `<section class="mc-lab" aria-label="虚拟监护联调"><div class="mc-heading">
    <strong>虚拟监护联调</strong>${tag(enabled||busy?'仅模拟设备':'模拟采集未就绪',enabled||busy?'info':'warn')}
    <span>${busy?'正在运行 '+esc(scenarios[run.scenario]):enabled?'正常生产':'请检查采集诊断'}</span></div>
    <div class="mc-choices">${Object.entries(scenarios).filter(([k])=>k!=='production'&&
      (k!=='reference'||info.station.type==='lathe')).map(([key,label])=>
      `<button type="button" data-do="mc-start" data-id="${key}" aria-pressed="${!!busy&&run.scenario===key}" ${!enabled||busy?'disabled':''}>${label}</button>`).join('')}
      ${busy?link('mc-start','结束场景','production'):''}</div>
    ${run&&run.scenario!=='production'?`<div class="mc-result"><b>${esc(scenarios[run.scenario])}</b> · ${esc(outcome(run))}
       ${replayAt?link('mc-replay','回看本次信号',String(replayAt)):''}</div>`:''}
    ${fault?`<div class="mc-steps">${stage('01 · 信号分析',run.detected,run.detected?'连续负载异常':busy?'等待信号':'未检出异常')}
      ${stage('02 · 虚拟请求',run.detected,run.detected?'已提出暂停请求':'未触发')}
      ${stage('03 · 设备响应',run.acknowledged,run.decision==='rejected'?'已拒绝':run.decision==='timeout'?'响应超时':run.acknowledged?'已受理':run.detected?'待响应':'无请求')}
      ${stage('04 · 运动反馈',run.stopped||run.moving,run.stopped?'反馈停止':run.moving?'仍在运动':'结果未知')}</div>`:''}
    <p>${fault?'仅用合成负载验证异常判断。':'选择场景后自动恢复正常生产。'}采集通道只读，联调仅作用于这台虚拟机床。</p>
    ${trials?.length>1?`<details data-evidence="lab-history"><summary>最近联调记录</summary>${trials.slice(1).map(item=>
      `<div class="mc-result"><time>${time(item.created)}</time> ${esc(scenarios[item.scenario])} · ${esc(outcome(item))}
      ${item.started?link('mc-replay','查看采样',String(item.started)):''}</div>`).join('')}</details>`:''}
  </section>`;
}

const segments=[['running','运行'],['idle','待机'],['alarm','告警'],['offline','离线'],['unknown','未知'],['gap','缺采样']];
export function analytics(info,options){
  const seconds=options?.statisticsWindow||900;
  const data=info.statistics?.window===seconds&&info.statistics.channelId===info.channel?.id?info.statistics:null;
  const toolbar=`<div class="mc-toolbar"><div class="mc-choices" aria-label="统计时段">${windows.map(([sec,label])=>
    `<button data-do="mc-window" data-id="${sec}" aria-pressed="${sec===seconds}">${label}</button>`).join('')}</div>
    <small>${data?.samples?time(data.start)+' – '+time(data.end)+' · '+quantity(data.samples)+' 条':''}</small></div>`;
  if(!data?.samples)return toolbar+`<p class="monitor-note">${data?.error?'暂时无法读取统计，正在重试。':data?'所选时段没有采样。':'正在按采集时间统计…'}</p>`;
  const missing=Object.values(data.missing).reduce((a,b)=>a+b,0);
  return toolbar+`<div class="mc-stats">${stat('观测运行占比',percent(data.utilization),'有效时段内')}
    ${stat('数据覆盖率',percent(data.coverage),'含离线及缺口')}
    ${stat('机床计数增量','+'+data.parts,'有效单件递增')}
    ${stat('节拍中位数',data.median==null?'—':data.median+' 秒',data.cycles+' 个完整周期')}</div>
    <div class="mc-duration" aria-label="设备时间分布">${segments.map(([k])=>`<i data-kind="${k}" style="flex:${data.seconds[k]} 1 0"></i>`).join('')}</div>
    <div class="mc-legend">${segments.map(([k,label])=>`<span><i data-kind="${k}"></i>${label} <b>${duration(data.seconds[k])}</b></span>`).join('')}</div>
    <p class="monitor-note">${data.limited?'已达到采样上限，仅统计显示的区间。':''}${missing?'参数缺失 '+missing+' 点次。':''}${data.resets||data.jumps?'已排除 '+data.resets+' 次回退、'+data.jumps+' 次跳增。':''}机床计数独立于订单报工，观测运行占比不代表 OEE。</p>
    ${data.comparisons.length?`<div class="mc-compare"><h4>同程序段切削负载 <small>最近完整周期与前序周期中位数</small></h4>
      ${data.comparisons.map(c=>`<div><b>${esc(c.program)} · ${esc(c.tool)} · ${esc(c.block)}</b>
      <span>峰值 ${c.peak}%</span><span>参考 ${c.baseline}%</span><span>${c.delta>0?'+':''}${c.delta} 个百分点</span></div>`).join('')}</div>`:''}
    ${data.events?.length?`<div class="mc-compare"><h4>近期异常 <small>监护事件 ${data.incidents??'—'} 项 · 机床告警 ${data.alarms} 次</small></h4>
    ${data.events.map(event=>`<div class="mc-result"><time>${time(event.at)}</time>${esc([monitorKinds[event.kind],event.alarm].filter(Boolean).join(' · '))}
      ${link('mc-replay','回看前后采样',String(event.at))}</div>`).join('')}</div>`:''}`;
}
