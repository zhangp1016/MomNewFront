import {blocksFor} from '../demo-motion.js';
import {icon} from '../components/icons.js';
import {escapeHtml} from '../workflow.js';

function attachmentPreview(status){
  if(!status.attachment)return '<p class="muted">未关联同名同版本程序附件，可在产品库工艺版本内补充。</p>';
  const f=status.attachment;
  let content=f.text;
  if(content==null){
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(f.content),c=>c.charCodeAt(0)));}catch{return '<p class="muted">该附件无法按 UTF-8 文本预览，可在订单资料中下载。</p>';}
  }
  if(typeof content!=='string'||content.includes(String.fromCharCode(0)))return '<p class="muted">该附件为非文本格式，请在订单资料中查看。</p>';
  return `<pre class="monitor-file-preview">${escapeHtml(content.slice(0,24000))}</pre>${content.length>24000?'<small>仅预览前 24,000 字符</small>':''}`;
}

function highlightNc(code){
  return escapeHtml(code).replace(/([GM])([0-9]+)|([XYZFS])(-?[0-9.]+)/g,(match,command,number,axis,value)=>command?'<span class="nc-keyword">'+command+number+'</span>':'<span class="nc-axis">'+axis+'</span><span class="nc-number">'+value+'</span>');
}

export function listing(status,kind){
  if(!status.seed||!status.attachment)return '<div class="monitor-empty">未采集程序段位置。已关联的附件可在“程序与版本”中查看。</div>';
  return `<div class="monitor-program-view"><div class="monitor-program-meta">
    <strong>${escapeHtml(status.attachment.name)}</strong><label><input type="checkbox" id="monitor-follow-code" checked> 自动跟随</label></div>
    <div id="monitor-code" tabindex="0" aria-label="演示程序段，只读">${blocksFor(kind).map(s=>`<div data-block="${s.block}"><code>${s.block}</code><code class="nc-command">${highlightNc(s.code)}</code><small>${s.name}</small></div>`).join('')}</div></div>`;
}

export function highlightBlock({panel,options,selected}){
  const box=panel.querySelector('#monitor-code');
  if(!box)return;
  const missing=!!selected.task.trial||!selected.task.programNumber;
  const pane=box.parentElement;
  pane.hidden=missing;
  let note=pane.parentElement.querySelector('.monitor-previous-task');
  if(missing&&!note){
    note=document.createElement('div');note.className='monitor-empty monitor-previous-task';
    note.textContent='该时刻未关联任务程序，无法还原程序段。';
    pane.after(note);
  }
  if(note)note.hidden=!missing;
  if(missing)return;
  const follow=panel.querySelector('#monitor-follow-code');
  follow.checked=options.followCode!==false;
  const block=selected.hasProgramPosition?selected.stage.block:null;
  if(options.lastHighlighted===block&&options.lastCodeBox===box)return;
  for(const row of box.children){
    const current=row.dataset.block===block;
    row.classList.toggle('current',current);
    if(follow.checked&&current){
      const offset=row.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop;
      if(offset<box.scrollTop||offset+row.offsetHeight>box.scrollTop+box.clientHeight)box.scrollTop=Math.max(0,offset-box.clientHeight/2);
    }
  }
  options.lastHighlighted=block;options.lastCodeBox=box;
}

// Only the built-in fixture has simulated transfer and read-back evidence.
// A task attachment or a program number alone cannot prove file equality.
export function programEvidence(status,live,scenario='match'){
  const registered=status.program?.version;
  const issued=!!(status.seed&&status.connected&&status.attachment?.text);
  const canCompare=!!(issued&&status.running&&status.programNumber&&live?.quality!=='disconnected');
  const expected=issued?status.attachment.text:null;
  const readback=canCompare&&scenario!=='missing'?(scenario==='mismatch'?'V0.9':registered):null;
  // The demo read-back uses a separate text fixture. Compare the complete string,
  // including comments and whitespace. Uploaded attachments never enter this path.
  const received=readback==null?null:scenario==='content'?expected.replace('GENERIC SAMPLE','ALTERED SAMPLE'):
    scenario==='mismatch'?expected.replace('GENERIC SAMPLE','PREVIOUS SAMPLE'):expected;
  const contentMatch=received==null?null:expected===received;
  const result=!registered?'未关联程序':!status.connected?'无采集能力':!readback?'未核验':
    readback!==registered?'版本不一致':!contentMatch?'内容不一致':'机内文件已核验';
  const executing=live?.hasProgramPosition?live.task.programNumber:null;
  return {registered,issued:issued?registered:null,readback,result,canCompare,executing,contentMatch,expected,received};
}

const shortTime=time=>new Date(time).toTimeString().slice(0,8);

function transferLog(e,options){
  if(!e.issued)return '';
  const start=options.started??Date.now(),review=options.versionTime??start-60000;
  const diff=e.contentMatch===false;
  return `<details class="monitor-attachment"><summary>${icon('history')}核验记录${diff?'与差异':''}
    <small>样例回执 · 只读</small>${icon('chevron')}</summary>
    <div class="monitor-audit"><p>${shortTime(start-90000)}　传输回执 · 工序指定 ${escapeHtml(e.issued)} · 模拟接收成功</p>
    <p>${e.readback?shortTime(review)+'　机内回读 · '+escapeHtml(e.readback)+' · '+(diff?'文本有差异':'逐字比对一致'):'暂无有效的机内回读文件'}</p>
    ${diff?`<pre class="monitor-file-preview"><span>指定　${escapeHtml(e.expected.split('\n')[0])}</span>\n<span>回读　${escapeHtml(e.received.split('\n')[0])}</span></pre>`:''}
    <p>文件核验只覆盖本次演示回读。正在执行的版本仍需独立证据。</p></div>
    </details>`;
}

export function renderProgram(machine,status,options){
  const {program,processVersion}=status;
  const scenario=options.versionScenario??'match',live=options.samples?.at(-1);
  const e=programEvidence(status,live,scenario);
  const badge=e.readback?(e.contentMatch&&e.readback===e.registered?'good':'bad'):'muted';
  const cell=(title,value,note,id='')=>`<article><small>${title}</small><b ${id?'id="'+id+'"':''}>${escapeHtml(value??'—')}</b><span>${escapeHtml(note)}</span></article>`;
  const start=options.started??Date.now();
  return `<div class="monitor-section">
    <div class="monitor-section-head"><h3>${icon('program')}${escapeHtml(program?.name??'无关联程序')}</h3>
      <span class="monitor-mark" data-tone="${badge}">${e.result}</span>
      <span>工艺 ${escapeHtml(processVersion??'—')} · 只读演示</span>
      ${e.canCompare?`<label>回读样例 <select id="monitor-version-scenario">
        ${[['match','文件一致'],['mismatch','版本不同'],['content','同版内容不同'],['missing','缺少回读']].map(([v,t])=>`<option value="${v}" ${v===scenario?'selected':''}>${t}</option>`).join('')}
      </select></label>`:''}
      ${status.seed&&status.attachment?'<button data-action="monitor-joint">'+icon('layers')+'程序与趋势</button>':''}
    </div>
    <div class="monitor-facts">
      ${cell('工序指定',e.registered,status.attachment?'已关联发布版附件':program?'缺少匹配附件':'工序未指定程序')}
      ${cell('最近下发',e.issued,e.issued?shortTime(start-90000)+' · 模拟传输成功':'无传输记录')}
      ${cell('机床回读',e.readback,e.readback?shortTime(options.versionTime??start-60000)+(e.contentMatch?' · 文本一致':' · 文本有差异'):'无回读证据')}
      ${cell('正在执行',e.executing,!status.connected?'未采集':e.executing?'仅有程序号 · 版本未核验':'无执行反馈','monitor-current-program')}
    </div>
    <div class="monitor-files">${transferLog(e,options)}
    ${status.attachment?`<details class="monitor-attachment"><summary>${icon('file')}程序附件 <small>${escapeHtml(status.attachment.version)} · 只读预览</small>${icon('chevron')}</summary>${attachmentPreview(status)}</details>`:''}</div>
  </div>`;
}

export function updateProgram({panel,status,live,options}){
  const current=panel.querySelector('#monitor-current-program');
  if(!current)return;
  const executing=programEvidence(status,live,options.versionScenario).executing;
  current.textContent=executing??'—';
  current.nextElementSibling.textContent=executing?shortTime(live.time)+' · 仅程序号，版本未核验':
    !status.connected?'未采集':live.quality==='disconnected'?'采集中断':'无执行反馈';
}
