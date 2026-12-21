import {esc,icon,listOptions,tag,when,btn} from './ui.js';
import {timeLabel,monitorProtocol,observationTime} from './measurements.js';
import {thumbnail} from './appearance-data.js';
import {labPanel} from './collection.js';
import {actions,allowed,compare,conditions,draftFor,guardState,levels,levelFor,modes,pending,
  responses,resultLabel,running,templates} from './guard-policy.js';
import {adaptivePlots,rulePlot,trigger} from './guard-chart.js';

const labels=['尽早提醒','均衡','减少误报'];
const samples={typical:'典型异常',brief:'短时波动',idle:'非切削时段',gap:'采样缺失'};
const icons={hold:'pause',stop:'stop',adaptive:'timeline'};
const notes={hold:'请求保持进给，主轴可能仍在转动。',stop:'请求结束本次加工，需独立确认运动反馈。',
  adaptive:'仅允许在本轮演练设定的范围内下调进给倍率。'};
const tabNames={templates:'监护模板',adaptive:'自适应控制',review:'事件复核'};
const click=(type,id,label,cls='',disabled=false,extra='')=>
  `<button type="button" data-do="mg-${type}" data-id="${esc(id)}" class="${cls}" ${disabled?'disabled':''} ${extra}>${label}</button>`;
const select=(key,label,items,value,disabled=false)=>`<select data-mg="${key}" aria-label="${label}" ${disabled?'disabled':''}>${listOptions(Object.entries(items),value)}</select>`;
const choice=(type,key,text,on,disabled=false)=>click(type,key,text,'mg-choice',disabled,'aria-pressed="'+on+'"');
const range=(key,label,value,min,max,unit,disabled=false)=>`<label class="mg-range"><span>${label} <b data-mg-amount="${key}">${value}${unit}</b></span>
  <input type="range" data-mg="${key}" min="${min}" max="${max}" value="${value}" aria-label="${label}" ${disabled?'disabled':''}></label>`;
const context=sample=>[sample?.program,sample?.block,sample?.tool].filter(Boolean).map(esc).join('　/　')||'等待切削数据';
const permitLabel=(guard,key)=>key==='adaptive'&&guard.permits.adaptive?'可手动启动':levels[levelFor(guard,key)];
const runNote=run=>esc(run.adaptive?'自适应进给':templates[run.kind]?.name)+' · '+resultLabel(run);

function ruleState(key,rule,guard){
  if(!rule.enabled)return ['已关闭','neutral'];
  if(!guard.ready)return ['等待采样','warn'];
  if(running(guard)?.kind===key)return ['演练中','ok'];
  if(key==='chipping')return ['待齿级信号','warn'];
  if(key==='wear')return ['待连续工件','warn'];
  return [modes[rule.mode],'ok'];
}

function side(state,guard,info){
  const list=Object.entries(templates).map(([key,meta])=>{
    const rule=guard.templates[key],[status,tone]=ruleState(key,rule,guard);
    const disabled=!guard.rights.configure||(rule.action&&!guard.rights.operate);
    return `<div class="mg-rule" data-on="${state.key===key}" data-tone="${tone}">
      ${click('rule',key,`<i>${icon(meta.icon)}</i><span><b>${meta.name}</b><small>${status}${state.drafts[key]?' · 未应用':''}</small></span>`,
        'mg-choose',false,'aria-pressed="'+(state.key===key)+'"')}
      ${click('toggle',key,'','mg-switch',disabled,`role="switch" aria-checked="${rule.enabled}" aria-label="启用${meta.name}"`)}
    </div>`;
  }).join('');
  const count=Object.entries(guard.templates).filter(([k,r])=>ruleState(k,r,guard)[1]==='ok').length;
  return `<aside class="mg-side"><div class="mg-card">
    <div class="mg-line"><h3>预置模板</h3><span>生效 ${count} / 4</span></div><div class="mg-rules">${list}</div>
    <p class="mg-source">${icon('timeline')} ${guard.ready?'常规采集 · 秒级':'采集未就绪'}<span>${esc(monitorProtocol(info.channel))}</span></p>
    </div><div class="mg-card mg-scope"><h3>${icon('eye')}适用工况</h3>
    <p>${context(info.sample)}</p><p>${templates[state.key].help}</p></div></aside>`;
}

// The archive is the only place that can grant permission. Here we describe
// the selected action, including the case where only manual requests are allowed.
function permissionHint(guard,key,mode){
  const adaptive=key==='adaptive',permit=guard.permits[key],admin=guard.rights.authorize;
  const ok=allowed(guard,{action:key,mode});
  const status=ok?'已授权':permit?'仅限人工确认':'未授权';
  const label=!admin?'查看设备许可':permit?'去调整许可':'去设备档案授权';
  const badge=`<b class="mg-access-badge">${icon(ok?'check':'key')}${status}</b>`;
  const link=ok?'':click('archive',key,label+icon('arrow'),admin?'mg-primary mg-access-link':'mg-border mg-access-link',
    false,`aria-label="${label}，${actions[key]}"`);
  const until=ok?'有效至 '+timeLabel(permit.until):'';
  const help=ok?(!guard.rights.operate?'当前角色仅可试算。':until+'，每轮须手动启动。'):
    admin?'可以先试算，授权后再启动演练。':'可先试算，授权请联系管理员。';
  return `<div class="mg-access ${adaptive?'mg-access-card':'mg-access-inline'}" data-access="${ok?'ready':permit?'limited':'missing'}" tabindex="-1" role="group" aria-label="${actions[key]}许可">
    ${adaptive?`<div class="mg-line"><h3>自适应进给许可</h3>${badge}</div><p>${help}</p>`:
      `${badge}${ok?`<span>${permitLabel(guard,key)} · ${until}</span>`:admin?'':'<span>请联系管理员</span>'}`}
    ${link}</div>`;
}

function response(guard,rule,locked){
  const help={alert:'记录异常采样，留待现场复核。',manual:'由机床控制员在 45 秒内确认，超时失效。',auto:'触发后自动请求，仅本机模拟演练生效。'};
  return `<section class="mg-block mg-response">
    <h3>处理方式</h3>
    <div class="mg-options" role="group" aria-label="异常处理方式">${Object.keys(modes).map((mode,i)=>choice('mode',mode,
      `<b>${modes[mode]}</b><small>${['留档并提醒','确认后请求','触发时请求'][i]}</small>`,
      rule.mode===mode,locked||i>0&&!guard.rights.operate)).join('')}</div>
    <p class="mg-tip">${!guard.rights.operate&&guard.rights.configure?'主动动作需兼任机床控制员。':help[rule.mode]}</p>
  </section>
  <section class="mg-block mg-dispatch">
    <h3>设备动作与许可</h3>
    ${rule.mode==='alert'?`<div class="mg-passive">${icon('shield')}<div><b>无需授权</b>
      <p class="mg-tip">仅报警，机床状态不变。</p></div></div>`:
      `<div class="mg-options mg-action-pair" role="group" aria-label="异常处理动作">
        ${['hold','stop'].map(key=>choice('action',key,
          `<b>${icon(icons[key])}${actions[key]}</b><small>${key==='hold'?'主轴可能仍在转动':'需核实运动反馈'}</small>`,
          key===rule.action,locked)).join('')}</div>
       ${permissionHint(guard,rule.action,rule.mode)}`}
  </section>`;
}

function ruleEditor(state,guard,info){
  const key=state.key,meta=templates[key],current=guard.templates[key];
  const {rule,dirty,stale}=draftFor(state,guard);
  const [status,tone]=ruleState(key,current,guard);
  const locked=!guard.rights.configure||!!current.action&&!guard.rights.operate;
  const run=running(guard),preview=compare(key,rule,state.sample);
  const active=guard.ready&&current.enabled&&['breakage','overload'].includes(key)&&run?.kind!==key;
  const needsPermit=dirty&&!allowed(guard,rule);
  const hint=stale?'模板已被调整，请重新载入。':needsPermit?
    `${actions[rule.action]}${guard.permits[rule.action]?'未获自动请求许可':'未授权'}，修改尚未应用。`:!current.enabled?'模板已关闭，开启后可演练。':
    dirty?'尚未应用 · 样例回测不发送请求':!guard.ready?'采集未就绪，请检查采集诊断。':
    '当前生效 · '+modes[current.mode]+(current.action?' · '+actions[current.action]:'');
  const footer=state.confirm==='template'?`<div class="mg-notice mg-warn" role="alert">
      <b>确认自动请求${actions[rule.action]}？</b><span>仅本机演练，触发后无需再次确认。</span>
      ${click('cancel','','取消','mg-border')}${click('apply','yes','确认应用','mg-primary')}</div>`:
    `<div class="mg-line mg-foot"><span>${esc(hint)}</span><div class="mg-actions">
    ${dirty||stale?click('reset','',stale?'重新载入':'撤销修改','mg-link')+
      click('apply','','应用到模板','mg-primary',locked||stale||needsPermit):
      guard.rights.operate?(current.action?select('response','演练反馈',responses,state.response):'')+
      click('exercise',key,icon('play')+'演练一次异常','mg-primary',!!run||!guard.ready||!current.enabled):'只读查看'}
    </div></div>`;
  return `<div class="mg-columns">${side(state,guard,info)}<article class="mg-card mg-editor mg-template-editor">
    <div class="mg-line"><h2>${meta.name} ${tag(active?'监护中':status,tone)}</h2><span>${context(info.sample)}</span></div>
    <div class="mg-setup">
    <section class="mg-block mg-conditions"><div class="mg-line"><h3>判断条件</h3>${click('tune','',icon('sliders')+(state.tune?'收起微调':'微调阈值'),'mg-link')}</div>
      <div class="mg-levels" role="group" aria-label="判断灵敏度">${meta.levels.map(([threshold,count],i)=>{
        const hit=compare(key,{threshold,count},state.sample).hit,on=threshold===rule.threshold&&count===rule.count;
        return choice('level',i,`<b>${labels[i]}</b><small>${hit<0?'未触发':trigger(key,hit)+'触发'}</small>`,on,locked);
      }).join('')}</div>
      <div class="mg-metrics"><span>${meta.label} ≥ <b>${rule.threshold}%</b></span><span>连续 <b>${rule.count} ${meta.unit}</b></span>
        ${!meta.levels.some(([v,c])=>v===rule.threshold&&c===rule.count)?'<span>已微调</span>':''}</div>
      ${state.tune?`<div class="mg-tune">${range('threshold',meta.label,rule.threshold,...meta.range,'%',locked)}
      ${range('count','连续'+meta.unit+'数',rule.count,2,5,meta.unit,locked)}</div>`:''}
    </section>${response(guard,rule,locked)}
    </div>
    <div class="mg-block mg-test"><div class="mg-line"><h3>样例回测 ${select('sample','回测样例',samples,state.sample)}</h3>
      <b>${preview.hit<0?'未触发':trigger(key,preview.hit)+' 触发'}</b></div>
      ${rulePlot(key,rule,state.sample)}</div>
    ${footer}</article></div>`;
}

function adaptive(state,guard,info){
  const latest=guard.runs.find(r=>r.adaptive);
  const run=latest&&!latest.finished?latest:guard.runs.find(r=>r.adaptive&&r.id===state.round);
  const settings=run?.adaptive||state.adaptive;
  const active=run&&!run.finished,licensed=!!guard.permits.adaptive;
  const eligible=licensed&&guard.ready&&!running(guard)&&guard.rights.operate;
  const label=run?resultLabel(run):licensed?'未启动':'默认关闭';
  const foot=run?.guardTrip?templates[run.guardTrip].name+'触发，本轮已退出。':
    active?'本轮最长 20 秒，结束后恢复常规模拟采样。':run?'本轮记录已保留，不会自行重启。':
    !licensed?'未授权时可以试算，不能启动。':!guard.rights.operate?'当前角色仅可试算。':
    !guard.ready?'采集未就绪。':'启动仅对本次演练生效。';
  return `<div class="mg-columns"><aside class="mg-side"><div class="mg-card"><h3>进给调节策略</h3>
    <p class="mg-tip">${context(info.sample)}</p><div class="mg-settings">
      ${range('target','目标负载',settings.target,45,75,'%',!!run)}
      ${range('floor','最低进给倍率',settings.floor,70,95,'%',!!run)}
    </div><p class="mg-tip">负载超过目标时下调倍率，最高 100%。报警、采样中断或反馈超时即退出。</p>
    ${permissionHint(guard,'adaptive','manual')}
    ${!run&&latest?.finished?`<div class="mg-license"><h3>上次演练</h3><p>${when(latest.finished)} · ${resultLabel(latest)}</p>
      ${click('round',latest.id,'查看上次曲线','mg-link')}</div>`:''}</div></aside>
    <article class="mg-card mg-editor"><div class="mg-line"><h2>自适应进给</h2>${tag(label,active?'ok':'neutral')}</div>
      <div class="mg-line"><label>演练工况 ${select('condition','演练工况',conditions,settings.condition,!!run)}</label>
      <span>${run?'本轮采样':'样例试算'} · 每秒 1 点</span></div>
      <div class="mg-adaptive">${adaptivePlots(settings,run,guard.templates.overload)}</div>
      <div class="mg-line mg-foot"><span>${foot}</span>
        ${run?.guardTrip?click('record',run.id,'查看监护事件','mg-link'):''}
        ${active?(guard.rights.operate?click('exit',run.id,icon('stop')+'结束本轮','mg-border'):''):
          run?click('preview','','返回试算','mg-border'):click('start','',icon('play')+'启动本轮演练','mg-primary',!eligible)}</div>
    </article></div>`;
}

function reviewRun(guard,run,info,item){
  const requested=run.requested;
  const action=actions[run.action],check=pending(run);
  const remain=Math.max(0,Math.ceil((run.deadline-observationTime(info.observations))/1000));
  const verified=item?.events.some(e=>e.action==='verify');
  const canAccept=item&&!verified&&guard.ready&&remain>0;
  const steps=[
    [run.detected,'生成报警 · '+modes[run.mode],run.evidence?'连续 '+run.rule.count+' '+templates[run.kind].unit+'达到阈值':''],
    [requested,(run.confirmed?'人工确认':'自动请求')+' · '+action,''],
    [run.acknowledged,run.decision==='rejected'?'请求被拒':'收到受理回执',''],
    [run.verified,run.action==='hold'?'已反馈进给保持 · 主轴仍在转动':'已反馈进给与主轴停止','']
  ].filter(([time])=>time);
  return `<section class="mg-decision">
    <div class="mg-line"><h3>${templates[run.kind].name}</h3>${tag(resultLabel(run),check||requested&&!run.verified?'warn':run.verified?'ok':'neutral')}</div>
    <ol>${steps.map(([at,title,note])=>`<li><time>${timeLabel(at)}</time><b>${title}</b><span>${note}</span></li>`).join('')}</ol>
    ${run.disarmed?`<p class="mg-tip">${run.disarmed==='changed'?'模板已调整':'许可已撤销或到期'}，已受理的请求仍会记录反馈。</p>`:''}
    ${check?`<div class="mg-notice mg-warn"><span>${esc(info.station.code)} · ${verified?'已完成核验，仅可记录':'尚未请求'+action} · <time data-mg-remaining="${run.deadline}">${remain}</time> 秒后失效</span>
       ${guard.rights.operate?click('decline',run.id,'仅记录','mg-border')+
        click('accept',run.id,'确认请求'+action,'mg-primary',!canAccept):'等待机床控制员确认'}</div>`:''}
    ${run.verified||!requested?'':`<p class="mg-tip">${run.finished?'本次动作未证实，未自动重试。':'需要独立反馈才能证实动作。'}</p>`}
    ${run.evidence?rulePlot(run.kind,run.rule,null,run.evidence):''}
  </section>`;
}

function review(ctx,info,state,guard,incident){
  const rows=info.observations.incidents||[];
  const records=rows.map(item=>({item,run:guard.runs.find(r=>r.id===item.ref),id:item.ref||item.id}));
  for(const run of guard.runs)if(run.detected&&!records.some(e=>e.id===run.id)){
    if(!run.finished||state.focus===run.id)records.unshift({run,id:run.id});
  }
  const selected=records.find(e=>e.id===state.focus)||records.find(e=>pending(e.run))||records[0];
  const itemLink=({id,item,run})=>click('record',id,
    `<b>${run?templates[run.kind||run.guardTrip].name:esc(item?.evidence?.sample?.incident?.detail||'现场核验')}</b>
      <small>${when(run?.detected||item.openedAt)} · ${item?.state==='closed'?'已归档':item?.state==='verified'?'待归档':
        item?.state==='requested'?'待现场核验':run?resultLabel(run):'待复核'}</small>`,
    'mg-record',false,'aria-pressed="'+(selected.id===id)+'"');
  const status=selected?.item?.state;
  return `<div class="mg-columns"><aside class="mg-side"><div class="mg-card">
      <div class="mg-line"><h3>事件记录</h3><small>${info.station.openCases||0} 项未归档</small></div>
      <div class="mg-records">${records.map(itemLink).join('')||'<p class="mg-tip">暂无监护事件</p>'}</div>
    </div></aside><div class="mg-card mg-editor">
    <div class="mg-line"><h2>事件复核</h2><div class="mg-actions">
      ${selected?.run?.guardTrip?click('round',selected.run.id,icon('undo')+'查看进给曲线','mg-link'):
        selected?.run?click('rule',selected.run.kind,icon('undo')+'返回'+templates[selected.run.kind].name,'mg-link'):''}
      ${ctx.can('guard.report')?btn('guard.report','上报事件',info.station.id,'plus','mg-border'):''}
    </div></div>
    ${selected?.run?.guardTrip?`<section class="mg-decision">
      <div class="mg-line"><h3>${templates[selected.run.guardTrip].name}</h3>${tag('自适应已退出','warn')}</div>
      <p>${timeLabel(selected.run.detected)} · 已停止本轮调节，未请求其他动作。</p>
      ${rulePlot(selected.run.guardTrip,null,null,selected.run.evidence)}</section>`:
      selected?.run?reviewRun(guard,selected.run,info,selected.item):''}
    ${selected?.item?incident(ctx,info,selected.item):`<div class="mg-empty">${icon('shield')}
      ${selected?'等待事件采样入库。':'暂无监护事件。可在监护模板中演练异常，或上报现场情况。'}</div>`}
    ${status?'<p class="mg-tip">现场核验和设备运动反馈分别记录。请在现场确认设备状态。</p>':''}
  </div></div>`;
}

export function guardWorkspace(ctx,info,incident){
  const guard=info.observations.guard,state=guardState(ctx);
  const active=running(guard);
  const pendingCount=info.station.openCases||0;
  const nav=Object.keys(tabNames).map(k=>choice('tab',k,tabNames[k]+(k==='review'&&pendingCount?' '+pendingCount:''),state.tab===k)).join('');
  const run=active||guard.runs.find(r=>r.id===state.focus);
  const note=run&&state.tab==='templates'?`<div class="mg-notice" role="status">${icon('timeline')}<b>模拟器 · ${runNote(run)}</b>
    ${run.adaptive?click('tab','adaptive','查看进给','mg-link'):run.detected?click('record',run.id,'查看事件','mg-link'):''}
    ${!run.finished&&guard.rights.operate?click('exit',run.id,'结束演练','mg-link'):''}</div>`:'';
  return `<section class="mg" aria-label="加工监护" data-guard-page="${state.tab}">
    <header class="mg-line mg-header"><div class="mg-nav" role="group" aria-label="监护功能">${nav}</div>
      ${note||`<span>${icon('shield')} 仅模拟器联调 · 不连接真实机床</span>`}
    </header>
    ${state.tab==='templates'?ruleEditor(state,guard,info):state.tab==='adaptive'?adaptive(state,guard,info):
      review(ctx,info,state,guard,incident)}
  </section>`;
}

function permission(guard,state,key){
  const permit=guard.permits[key],edit=state.permit?.key===key;
  const target=state.from?.key===key;
  const needsAuto=target&&state.from.mode==='auto'&&permit?.level!=='auto';
  const revoke=edit&&state.permit.level==='off';
  const guide=needsAuto&&guard.rights.authorize&&!revoke&&(!edit||state.permit.level!=='auto');
  const button=permit?'撤销':'授权';
  return `<div class="mg-grant" data-permit="${key}" data-target="${target}" tabindex="-1" role="group" aria-label="${actions[key]}许可">
    <div class="mg-line"><i>${icon(icons[key])}</i>
      <div><h3>${actions[key]} ${tag(permitLabel(guard,key),permit?'ok':'neutral')}</h3>
        <p>${notes[key]}${permit?' 有效至 '+when(permit.until)+'。':''}</p></div>
      ${guard.rights.authorize&&!edit?click(permit?'revoke':'permit',key,button,'mg-border'):''}
    </div>
    ${guide&&!edit?`<p class="mg-permit-guide">${permit?
      '当前仅允许人工确认。如需自动请求，请先撤销，再重新授予「含自动请求」许可。':
      '模板选择了自动请求，本机尚未授权。'}</p>`:''}
    ${edit&&guard.rights.authorize?`<div class="mg-grant-edit">
      <div class="mg-line"><b>${revoke?'撤销许可':'本次授权'} · ${actions[key]}</b>
      ${key==='adaptive'||revoke?'':`<div class="mg-nav">${['manual','auto'].map(k=>choice('level-permit',k,levels[k],state.permit.level===k)).join('')}</div>`}</div>
      <p class="${guide?'mg-permit-guide':''}">${guide?'此模板使用自动请求，需在此选择「含自动请求」。':
        revoke?(key==='adaptive'?'立即结束本轮调节。':'取消未受理的请求，相关模板恢复仅报警。已受理的请求继续跟踪反馈。'):key==='adaptive'?'授权后仍须手动启动每轮演练。':
        state.permit.level==='auto'?'允许模板选择自动请求。仍须在模板中单独应用。':'每次报警后，需机床控制员确认请求。'}</p>
      <div class="mg-line"><span>仅当前实物与采集通道</span><div class="mg-actions">
        ${click('cancel','','取消','mg-border')}${click('save-permit',key,revoke?'确认撤销':'确认授权','mg-primary')}</div>
      </div></div>`:''}
  </div>`;
}

const historyLabel=e=>({permit:(e.level==='off'?'撤销':'授权')+actions[e.action]+(e.level==='auto'?' · 含自动请求':''),
  template:templates[e.key]?.name+' · '+(e.rule?.enabled?modes[e.rule?.mode]:'关闭'),
  exercise:'演练'+templates[e.key]?.name,adaptive:'启动自适应演练',decide:e.accept?'确认请求':'仅记录',exit:'结束演练'})[e.type];

export function guardArchive(ctx,info,details){
  const guard=info.observations.guard,state=guardState(ctx),{asset,station,channel,model}=info;
  const back=state.from?.tab;
  const history=guard.history;
  return `<section class="mg mg-archive" data-guard-page="archive">
    <div class="mg-columns"><aside class="mg-side"><div class="mg-card">
      <div class="mg-line"><h2>${esc(station.code)}</h2>${tag('仅模拟器','info')}</div>
      <p class="mg-tip">${esc(station.name)}</p>
      <div class="mg-device">${thumbnail(model,station.name)}</div>
      <dl>${[['设备编号',asset?.code||'—'],['采集协议',monitorProtocol(channel)],['控制通道','本机模拟器'],['许可有效期','1 小时内']].map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    </div></aside>
    <article class="mg-card mg-editor"><div class="mg-line"><h2>${icon('key')}机床控制许可</h2>
      <span>已授权 ${Object.keys(guard.permits).length} / 3 项　·　${guard.rights.authorize?'管理员':'只读'}</span></div>
      ${Object.keys(actions).map(k=>permission(guard,state,k)).join('')}
      <div class="mg-notice">${icon('shield')}<span>授权后需在模板中应用，或单独启动自适应控制。模拟器重启后许可失效，真实机床保持只读。</span></div>
      ${back?`<div class="mg-actions">${click('back','',icon('undo')+'返回'+(back==='adaptive'?'自适应控制':templates[state.key].name),'mg-primary')}</div>`:''}
      ${history?.length?`<details class="mg-history" data-evidence="permission-log"><summary>${icon('history')}近期授权与演练记录 ${icon('chevron')}</summary>
        ${history.map(e=>`<p><time>${when(e.at)}</time>　${esc(e.who)}　${esc(historyLabel(e))}</p>`).join('')}</details>`:''}
    </article></div>
    <div class="mg-details">${details}
      ${ctx.can('devices.configure')&&ctx.can('guard.review')?`<details data-evidence="diagnostic-lab">
      <summary>${icon('sliders')}采集场景联调 ${icon('chevron')}</summary>${labPanel(ctx,info)}</details>`:''}</div>
  </section>`;
}
