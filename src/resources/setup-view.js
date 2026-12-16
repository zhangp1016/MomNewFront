import {escapeHtml as esc} from '../components/html.js';
import {actions,act,form,input,option,pane,table,tag,dateTime,empty,metrics} from '../engineering/ui.js';
import {byId,documentFor} from '../engineering/documents.js';
import {hidden,select} from './forms.js';
import {modelCandidates,purposes,comparison,referencesChanged,setupIds,setupRoles} from './setups.js';

const attrs=(op,setup,purpose='cam')=>`data-operation="${op.operationId}" data-setup="${setup?.id||''}" data-purpose="${purpose}"`;
const nameOf=m=>m.name+' · '+m.version;
const summary=(text,sub='')=>`<b>${esc(text)}</b>${sub?`<small>${esc(sub)}</small>`:''}`;

export function setupEntry(state,plan,op,canEdit){
  if(op.kind!=='mill')return '';
  const selected=setupIds(op).map(id=>byId(state.setups,id)).filter(Boolean);
  const controls=actions(selected.length?act('eng-setups',plan.id,'查看装夹与清单','ui-secondary','layers',attrs(op)):'',
    canEdit?act('eng-setup',plan.id,selected.length?'增加装夹':'新建装夹','ui-secondary','plus',attrs(op)):'');
  return `<div class="eng-check"><div><b>装夹方案</b>
    <small>${selected.length?selected.map(row=>esc(row.title+' · '+row.version)).join('、'):'可先保存编程输入，再关联程序。'}</small></div>${controls}</div>`;
}

export function setupForm(state,plan,op,previous){
  const n=previous?.number||setupIds(op).length+1;
  const group=Object.entries(setupRoles).map(([type,title])=>{
    const candidates=modelCandidates(state,op,type);
    const id=previous?.models.find(m=>m.type===type)?.modelVersionId;
    const chosen=byId(candidates,id)||candidates.at(-1);
    const options=candidates.map(m=>option(m.id,byId(state.resources,m.resourceId).code+' · '+nameOf(m),chosen?.id)).join('');
    return select(type,title+'工程修订',options||option('','缺少毫米制工程模型'));
  }).join('');
  const xyz=(name,title,value)=>input(name,title,value?.join(', ')||'','required placeholder="X, Y, Z"');
  const stock=previous?.stock??modelCandidates(state,op,'material').at(-1)?.parameters.size;
  const tool=previous?.projection??modelCandidates(state,op,'tool').at(-1)?.parameters.projection;
  return form('setup',plan.id,hidden('operationId',op.operationId)+hidden('prior',previous?.id||'')+
    `<div class="eng-hint"><b>${esc(op.name)} · ${esc(op.machine)}</b> 仅列出所选规格的工程修订。数据采用毫米、角度、右手坐标系。</div>`+
    input('title','装夹名称',previous?.title||'第 '+n+' 次装夹','required')+
    `<fieldset class="rs-needs rs-pair"><legend>资源与模型</legend>${group}</fieldset>
    <fieldset class="rs-needs rs-pair"><legend>工件与毛坯</legend>
    ${input('partVersion','零件模型修订',previous?.drawingId===plan.drawingId?previous.partVersion:plan.drawing,'required')}
    ${input('partSource','零件模型来源或引用',previous?.partSource||'','required placeholder="模型文件 ID 或样件来源"')}
    ${xyz('partSize','工件包络（长、宽、高）',previous?.part)}
    ${xyz('stockSize','初始毛坯尺寸',Array.isArray(stock)?stock:null)}
    ${input('stockSource','初始或上道余料来源',previous?.stockSource||(n===1?'初始方坯':''),'required')}
    </fieldset>
    <fieldset class="rs-needs rs-pair"><legend>装配与坐标</legend>
    ${input('frame','工件坐标系',previous?.frame,'required placeholder="坐标系标识"')}
    ${input('datum','定位基准',previous?.datum,'required')}
    ${xyz('fixtureOrigin','夹具相对工作台',previous?.fixture)}
    ${input('rotation','绕 Z 轴旋转角度',previous?.angle??0,'required type="number" step="any"')}
    ${xyz('origin','工件原点相对夹具',previous?.offset)}
    ${input('extension','组合刀具伸出量',tool,'required type="number" min="0.001" step="any"')}
    ${input('slot','刀位映射（仿真必填）',previous?.slot,'placeholder="刀位代号"')}
    </fieldset>
    <fieldset class="rs-needs rs-pair"><legend>目标软件与验证</legend>
    ${input('cam','编程目标与版本',previous?.cam||'cam-v1','required')}
    ${input('nc-simulation','仿真目标与版本',previous?.['nc-simulation']||'sim-v1','required')}
    <label class="eng-inline"><input name="requireSimulation" type="checkbox" ${previous?.requireSimulation?'checked':''}>送审前要求有效的仿真验证记录</label></fieldset>
    <small>仅创建不可变修订。示例目标为接口标识，不会启动外部软件。</small>`,'保存装夹修订');
}

export function checkForm(plan,op,setup,packet){
  return form('check',plan.id,hidden('operationId',op.operationId)+hidden('setupId',setup.id)+
    hidden('purpose',packet.purpose)+hidden('digest',packet.digest)+
    `<div class="eng-hint">${esc(setup.title)} · ${esc(setup.version)} · ${purposes[packet.purpose]} · ${esc(packet.target)}
    <small>SHA-256　${packet.digest}</small></div>`+
    select('verdict','外部核验结论',option('','请选择')+option('pass','通过')+option('fail','未通过'))+
    input('report','报告编号或文件引用','','required')+
    '<label>验证范围与依据<textarea name="note" rows="4" maxlength="500" required></textarea></label>'+
    '<small>本地仅演示登记已有结论，系统不会自行执行仿真、批准生产或向设备下发指令。</small>','登记验证记录');
}
export function packetForm(packet,plan,op,setup,access,pkg,warning){
  return `<form class="eng-form"><div class="dialog-body">
    <b>${esc(setup.title)} · ${esc(setup.version)} · ${purposes[packet.purpose]}</b>
    ${pkg?tag(pkg.code+' · '+pkg.drawing+' 图 · '+pkg.route+' · 历史清单','info'):''}
    ${warning?tag(warning+' · 仅供追溯','warn'):''}
    <small>演示清单，不能作为真实加工依据。SHA-256　${packet.digest}</small>
    <section class="eng-preview"><pre>${esc(JSON.stringify(packet,null,2))}</pre></section></div>
    <footer class="panel-foot">${act('close-editor','','关闭','ui-secondary')}
      ${!warning&&access.download?act('eng-packet-export',plan.id,'导出 JSON','ui-primary','download',attrs(op,setup,packet.purpose)+(pkg?` data-package="${pkg.id}"`:'')):''}</footer></form>`;
}
export function setupReview(state,plan,access){
  const rows=plan.operations.flatMap(op=>setupIds(op).map(id=>{
    const setup=byId(state.setups,id);
    if(!setup||!access.read)return [esc(op.name),tag(setup?'受限':'缺失','muted'),'—','—'];
    const proof=comparison(state,plan,op,setup,'nc-simulation');
    return [summary(op.name,setup.title+' · '+setup.version),summary(setup.station,setup.configVersion+' · '+(setup.slot||'未设刀位')),
      tag(proof.reason||'已登记通过',proof.reason?'warn':'ok')+(setup.requireSimulation?'<small>送审必需</small>':''),
      packetButtons(plan,op,setup,access,proof)];
  }));
  return rows.length?pane('layers','装夹与验证',table(['工序与装夹','实机配置','仿真记录','输入清单'],rows)):'';
}
function packetButtons(plan,op,setup,access,proof){
  if(!access?.read)return tag('清单受限','muted');
  return actions(act('eng-packet',plan.id,'CAM','ui-link','',attrs(op,setup)),
    proof.input?act('eng-packet',plan.id,'仿真','ui-link','',attrs(op,setup,'nc-simulation')):'');
}

// Dimensioned envelopes are an input sanity check, not a simulation renderer.
function stockPreview(setup){
  const [x,y,z]=setup.stock;
  const scale=Math.min(225/(x+.55*y),100/(z+.36*y));
  function block(size,fill,opacity){
    const [l,w,h]=size.map(n=>n*scale);
    const d=.55*w,f=.36*w;
    return `<g transform="translate(${(330-l-d)/2} ${83+(h+f)/2})" fill="${fill}" fill-opacity="${opacity}" stroke="${fill}" stroke-linejoin="round">
      <path d="M0 0 H${l} v-${h} H0 Z"/><path d="M0 -${h} l${d} -${f} h${l} l-${d} ${f} Z"/>
      <path d="M${l} 0 l${d} -${f} v-${h} l-${d} ${f} Z"/></g>`;
  }
  return `<div class="set-sketch"><svg role="img" aria-label="毛坯与工件包络尺寸示意" viewBox="0 0 330 165">
    ${block(setup.stock,'var(--card-blue)',.10)}${block(setup.part,'var(--card-green)',.17)}
    <g stroke="currentColor" fill="none"><path d="M17 137h26m-26 0v-26m0 26 15-11"/></g>
    <g fill="currentColor" font-size="10"><text x="46" y="141">X</text><text x="14" y="108">Z</text><text x="34" y="125">Y</text></g></svg>
    <p><span>毛坯　${setup.stock.join(' × ')}</span><span>工件　${setup.part.join(' × ')}</span>mm</p>
    <small>尺寸示意 · 未标定，不用于干涉判断</small></div>`;
}
export function setupPage(state,plan,op,view,access,canEdit){
  const ids=setupIds(op);
  const setups=ids.map(id=>byId(state.setups,id)).filter(Boolean);
  const selected=byId(setups,view.setupId)||setups[0];
  if(!selected)return empty('装夹修订缺失，请返回工序核对。')+actions(act('eng-setup-back',plan.id,'返回工序'));
  const history=state.setups.filter(s=>s.seriesId===selected.seriesId);
  const setup=byId(history,view.historyId)||selected;
  const active=setup===selected;
  const writable=active&&canEdit;
  const purpose=view.purpose||'cam';
  const current=purpose==='cam'?'CAM 编程清单':'仿真输入清单';
  const revisionPlan=active?plan:byId(state.plans,setup.planId);
  const revisionOp=active?op:revisionPlan?.operations.find(o=>setupIds(o).includes(setup.id));
  const check=revisionOp?comparison(state,revisionPlan,revisionOp,setup,purpose):{reason:'历史修订 · 仅列出装配记录'};
  const issue=revisionOp?referencesChanged(state,revisionPlan,revisionOp,setup):'';
  const links=actions(act('eng-setup-back',plan.id,'返回工序','ui-secondary','undo'),
    writable?act('eng-setup',plan.id,'修订装夹','ui-primary','edit',attrs(op,setup)):'',
    canEdit?act('eng-setup',plan.id,'增加装夹','ui-secondary','plus',attrs(op)):'');
  const top=`<div class="work-version"><label>工序装夹<select id="rs-setup">
    ${setups.map(s=>option(s.id,s.title+' · '+s.version,selected.id)).join('')}</select></label>
    <label>修订<select id="rs-history">${history.toReversed().filter(h=>history.indexOf(h)<=history.indexOf(selected)).map(s=>option(s.id,s.version+' · '+dateTime(s.at),setup.id)).join('')}</select></label>
    ${active?tag(plan.status):tag('历史修订','muted')}${links}</div>`;
  if(!access.read)return top+empty('当前角色无装夹明细访问权限。');
  const drawing=documentFor(state,setup.drawingId);
  const program=purpose==='nc-simulation'&&documentFor(state,revisionOp?.references.program);
  const rows=[[summary('工件',setup.partSource),esc(setup.partVersion),esc(drawing?.version+' 图'),esc(setup.part.join(' × '))],
    ...setup.models.map(r=>{
      const m=byId(state.models,r.modelVersionId);
      return [summary(setupRoles[r.type],m?.name),esc(r.code),esc(r.version),m&&!m.revoked?
        esc(({machine:setup.equipment+' · '+setup.configVersion,fixture:setup.datum,material:setup.stockSource,
          tool:[setup.slot,setup.projection+' mm'].filter(Boolean).join(' · ')})[r.type]):tag('待复核','warn')];
    })];
  if(purpose==='nc-simulation')rows.push(['程序',esc(program?.name||'待指定'),esc(program?.version||'—'),esc(program?.sha256.slice(0,12)||'—')]);
  const tabs=`<div class="work-tabs set-tabs">${Object.entries(purposes).map(([key,label])=>act('eng-purpose',key,label,'','',`aria-pressed="${key===purpose}"`)).join('')}</div>`;
  const stateLine=`<div class="set-review-state">${tabs}${tag(check.reason||'已登记通过',check.reason?'warn':'ok')}</div>`;
  const left=pane('layers',current,stateLine+table(['输入','指定对象','修订','配置与用途'],rows)+
    `<div class="eng-hint">${esc(setup[purpose])} · ${purpose==='cam'?'无需订单或 NC 程序':'按当前方案指定程序、配置与刀位核对'}
      ${check.input&&active?act('eng-packet',plan.id,'预览清单','ui-link','eye',attrs(op,setup,purpose)):''}
      ${check.input&&active&&access.download?act('eng-packet-export',plan.id,'导出 JSON','ui-link','download',attrs(op,setup,purpose)):''}</div>`,
    setup.title+' · '+setup.version);
  const checks=state.checks.filter(c=>c.seriesId===setup.seriesId&&c.purpose===purpose&&(active||c.setupId===setup.id)).toReversed();
  const proof=pane('shield','验证记录',`<div class="eng-inline">${tag(check.reason||'已登记通过',check.reason?'warn':'ok')}
      ${writable&&check.input&&!issue?act('eng-check',plan.id,'登记验证','ui-link','plus',attrs(op,setup,purpose)):''}</div>
    <p class="muted">${esc(issue||'仅核对所选版本与目标软件。登记记录不会自动批准生产。')}</p>`+
    checks.map(c=>`<details class="eng-detail"><summary>${esc(byId(state.setups,c.setupId)?.version)} · ${esc(c.target)}
      · ${c.passed?'通过':'未通过'} · ${esc(c.report)}</summary><p>${esc(c.note)}</p>
      <small>${esc(c.actor)} · ${dateTime(c.at)} · SHA-256 ${c.digest}</small></details>`).join(''),setup.requireSimulation?'仿真必需':'按需核对');
  const side=pane('grid','装配基准',stockPreview(setup)+metrics([['工件坐标系',setup.frame],['控制配置',setup.configVersion]])+
    `<dl class="set-transform"><dt>工件原点</dt><dd>${esc(setup.offset.join(', '))}</dd>
    <dt>夹具位置</dt><dd>${esc(setup.fixture.join(', '))}</dd><dt>夹具旋转</dt><dd>${esc(setup.angle)}°</dd>
    <dt>定位基准</dt><dd>${esc(setup.datum)}</dd></dl>
    <small>毫米 · 右手系 · 车间展示坐标不参与计算</small>`,'工程模型待验证');
  return top+`<div class="eng-overview set-work"><div>${left}${proof}</div><div>${side}</div></div>`;
}
