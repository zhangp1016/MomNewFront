import {esc,icon} from './ui.js';

export const opt=(id,label,active)=>`<option value="${esc(id)}" ${String(id)===String(active)?'selected':''}>${esc(label)}</option>`;
export const button=(key,label,primary=false,symbol)=>`<button type="button" data-plan="${key}" class="${primary?'da-primary':''}">${symbol?icon(symbol):''}${esc(label)}</button>`;
export const select=(key,label,list,value)=>`<label>${esc(label)}<select data-choice="${key}">${list.map(([id,name])=>opt(id,name,value)).join('')}</select></label>`;
export const issues=(plan)=>plan.opts.orders.flatMap(o=>o.issues.filter(i=>['blocked','technical','discrepancy','frozen','transit','pending','first','running','ready','rework','replacement'].includes(i.code))
  .map(i=>[i.batchId+'/'+i.code,o.number+' · '+i.batchNo+' · '+i.label]));
export const movable=t=>['ready','waiting'].includes(t.state)&&!t.done&&!t.technicalHold;
const days=['一','二','三','四','五','六','日'];
export const aims={dispatch:'发运',arrival:'到货',ready:'厂内齐套'};
const field=(label,html)=>`<label><span>${esc(label)}</span>${html}</label>`;
const choices=(key,label,options,value,empty)=>field(label,`<select data-field="${key}" ${empty?'':'required'}>
  ${value&&!options.some(([id])=>id===value)?opt(value,'原记录已失效，请核实',value):''}${empty?opt('',empty,value):''}${options.map(([id,v])=>opt(id,v,value)).join('')}</select>`);
const input=(key,label,value,type='number',props='',required=false)=>field(label,
  `<input data-field="${key}" type="${type}" ${type==='number'?'min="0" max="525600"':''} ${props} value="${esc(value??'')}" ${required?'required':''}>`);
const check=(key,label,val,flag='')=>`<label class="da-tick"><input type="checkbox" data-field="${key}" value="${flag}" ${val?'checked':''}>${esc(label)}</label>`;
const group=(name,label,content,description='',opened=false,disabled=false)=>`<details data-part="${name}" class="da-fold" ${opened?'open':''}>
  <summary>${esc(label)}${icon('chevron')}</summary>
  <fieldset ${disabled?'disabled':''}>${description?'<small>'+esc(description)+'</small>':''}${content}</fieldset></details>`;

function records(plan,key,label,render,help='',disabled=false,allow=true){
  const list=plan.edit[key];
  return group(key,label+' · '+list.length,
    list.map((v,i)=>`<div class="da-entry" data-list="${key}" data-index="${i}"><div class="da-form">${render(v,i)}</div>
      ${disabled?'':button('remove','移除')}</div>`).join('')+
      (!disabled&&allow?button('add-'+key,'添加'+label,false,'plus'):!list.length?'<small>暂无可配置记录</small>':''),help,false,disabled);
}

function basic(plan){
  const p=plan.edit,o=plan.opts;
  return group('calendar','工作日与出库窗口',
    `<div class="da-week">${days.map((v,i)=>check('weekdays',v,p.weekdays.includes(i+1),i+1)).join('')}</div>
     ${p.shifts.map((r,i)=>`<div class="da-times" data-list="shifts" data-index="${i}">
     ${input('start','上班',r.start,'time','',true)}${input('end','下班',r.end,'time','',true)}${button('remove','移除')}</div>`).join('')}
     ${p.shifts.length<6?button('add-shifts','添加班次',false,'plus'):''}
     <div class="da-form">${input('closed','停班日期',p.closed.join(' '),'text','placeholder="YYYY-MM-DD"')}${input('extra','补班日期',p.extra.join(' '),'text','placeholder="YYYY-MM-DD"')}
     ${input('dispatch','出库截止',p.dispatch,'time')}${input('transfer','跨车间交接（分钟/批）',p.transfer)}
     ${input('first','首件确认（分钟/批）',p.first)}${input('release','质量放行（分钟/批）',p.release)}</div>`,
    o.zone+' · 按工作日排班。午休或跨午夜请分段，结束 00:00 表示当日结束。多个日期用空格分隔，留空表示未确认。',true);
}

export function settings(plan){
  const p=plan.edit,o=plan.opts;
  const orders=o.orders.map(r=>[r.id,r.number]);
  const stations=o.stations.map(s=>[s.id,s.code+' · '+s.name]);
  const products=o.products;
  const taskName=t=>[t.id,t.orderNo+' · '+t.batchNo+' · '+t.stationCode+' '+t.name];
  const tasks=o.tasks.map(taskName),queues=o.tasks.filter(movable).map(taskName);
  const issueOptions=issues(plan);
  return `<form class="da-editor">
    <div class="da-head"><b>日历与工时</b>${button('back','返回试算',false,'undo')}</div>
    <small>${plan.example?'正在调整示例工时，仅供本次体验。请返回试算并恢复已保存条件后再维护全厂设置。':'按全厂管理。可先使用临时参数，正式设置需另行保存。不会修改已发布工艺及原订单。'}</small>
    ${o.by&&o.changedAt?'<small>最近保存　'+esc(o.by)+' · '+esc(new Date(o.changedAt*1000).toLocaleString('zh-CN',{timeZone:o.zone,hour12:false}))+'</small>':''}
    ${o.technical&&!o.planner&&!plan.example?'<small>当前权限仅可保存备选工位核准，其他改动只用于临时试算。</small>':''}
    ${o.manager&&!plan.example?group('admin','试点与复盘',`<div class="da-form">
      ${check('pilot','启用只读试算',p.pilot)}${check('shadow','每日静默试算',p.shadow)}
      ${input('captureAt','每日记录时间',p.captureAt,'time','',true)}${input('keepDays','保留天数（30–730）',p.keepDays,'number','',true)}</div>`,
      '每天按工厂时区留一份当时的估计。停用后不再生成，不补历史。超过保留期限的复盘记录将清理。',!p.pilot):''}
    ${basic(plan)}
    ${records(plan,'rates','工时定额',r=>
      choices('stationId','工位',stations,r.stationId)+choices('productId','适用产品',products,r.productId,'通用')+
      input('operation','工序名称（可选）',r.operation,'text','maxlength="120" placeholder="留空适用所有工序"')+
      input('shared','共用人员或工装编号',r.shared,'text','maxlength="40" placeholder="可选，同编号互斥"')+
      input('setup','准备分钟/批',r.setup,'number','',true)+input('unit','加工或检验分钟/件',r.unit,'number','step="any"',true),
      '同工位优先采用指定产品和工序的工时，通用定额用于其他任务。检验工位也需填写。',false,stations.length)}
    ${records(plan,'estimates','剩余工时估计',r=>choices('taskId','当前工序',tasks,r.taskId)+input('minutes','剩余总分钟',r.minutes,'number','',true)+
       input('expires','估计有效至',r.expires,'datetime-local','',true),'仅对选中的在制工序生效，含剩余准备时间。过期后需重新核实。',false,tasks.length)}
    ${records(plan,'recoveries','预计恢复或到料',r=>choices('issue','当前批次与条件',issueOptions,r.batchId+'/'+r.code)+
      input('expected','预计具备条件',r.expected,'datetime-local','',true),'作为试算前提。时间到达后不会自动解除暂停、确认接收或放行。',false,issueOptions.length)}
    ${records(plan,'closures','工位停用时段',r=>choices('stationId','工位',stations,r.stationId)+input('start','开始',r.start,'datetime-local','',true)+
      input('end','结束',r.end,'datetime-local','',true),'扣除检修、停班或已被其他业务占用的时段。',false,stations.length)}
    ${records(plan,'targets','交付条件',r=>choices('orderId','订单',orders,r.orderId)+choices('aim','要求交期含义',Object.entries(aims),r.aim)+
      input('time','约定时刻（可选）',r.time,'time')+input('leadDays','运输自然日',r.leadDays)+check('partial','已确认客户允许分批',r.partial),
      '未单独设置时按订单要求日发运。到货目标需填写运输天数。分批许可须经计划人员核实并保存后生效。',false,orders.length)}
    ${records(plan,'queue','排队优先项',(r,i)=>choices('queueId','第 '+(i+1)+' 项',queues,r),
      '只在同一时点都能开工时按此顺序优先，其他待开工任务按要求交期和单号排列。已开工任务锁定。',false,queues.length)}
    ${records(plan,'alternates','备选工位核准',r=>choices('taskId','待开工工序',queues,r.taskId)+choices('stationId','备选工位',stations,r.stationId)+
      input('extra','额外准备分钟/批',r.extra,'number','',true)+input('expires','有效至',r.expires,'date','',true)+
      input('reference','核准记录编号',r.reference,'text','maxlength="120"',true)+
      `<div class="da-checks">${Object.entries(o.approvals).map(([k,v])=>check('checked',v,r.checked.includes(k),k)).join('')}</div>`,
      '管理员或技术负责人核对同车间同类工位及六项条件。保存核准记录后才能用于比较。',!o.technical,queues.length)}
    <div class="da-controls">${o.profile.pilot?button('preview','仅本次试算',true):''}${!plan.example&&(o.planner||o.technical)?button('persist',o.planner?'保存全厂设置':'保存工位核准'):''}</div>
  </form>`;
}

export function preset(o){
  return {...structuredClone(o.profile),weekdays:[1,2,3,4,5,6],closed:[],extra:[],closures:[],queue:[],
    shifts:[{start:'08:00',end:'12:00'},{start:'13:00',end:'18:00'}],dispatch:'17:00',transfer:20,first:20,release:15,
    estimates:[],recoveries:[],rates:o.stations.filter(s=>s.active).map(s=>({stationId:s.id,productId:null,operation:null,shared:null,setup:10,unit:s.kind==='qc'?2:6}))};
}

export function append(plan,key){
  const o=plan.opts,p=plan.edit;
  const first=(list,field,selected)=>list.find(r=>!selected.some(item=>item[field]===r.id))?.id||list[0]?.id;
  const t=o.tasks.filter(movable),stationId=o.stations[0]?.id;
  const [batchId,code]=(issues(plan)[0]?.[0]||'').split('/');
  const rows={
    shifts:{start:p.shifts.length?'13:00':'08:00',end:p.shifts.length?'18:00':'12:00'},
    rates:{stationId:first(o.stations,'stationId',p.rates),setup:0,unit:null,productId:null,shared:null,operation:null},
    estimates:{taskId:first(o.tasks,'taskId',p.estimates),minutes:null,expires:''},
    recoveries:{batchId,code,expected:''},closures:{stationId,start:'',end:''},
    targets:{orderId:plan.focus||first(o.orders,'orderId',p.targets),aim:'dispatch',time:null,leadDays:null,partial:false},
    queue:t.find(r=>!p.queue.includes(r.id))?.id||t[0]?.id,
    alternates:{taskId:first(t,'taskId',p.alternates),stationId,reference:'',checked:[],extra:0,expires:''}
  };
  if(rows[key])p[key].push(rows[key]);
}

export function readEdit(node,plan){
  const p=plan.edit;
  for(const el of node.querySelectorAll('[data-field]')){
    const key=el.dataset.field;
    const group=el.closest('[data-list]')?.dataset;
    const row=group?p[group.list][Number(group.index)]:p;
    if(key==='issue')[row.batchId,row.code]=el.value.split('/');
    else if(key==='queueId')p.queue[Number(group.index)]=el.value;
    else if(['checked','weekdays'].includes(key)){
      const value=key==='checked'?el.value:Number(el.value);
      if(!el.checked)row[key]=row[key].filter(v=>v!==value);
      else if(!row[key].includes(value))row[key].push(value);
    }else if(!group&&['closed','extra'].includes(key))p[key]=el.value.split(/[ ,，、]+/).filter(Boolean);
    else if(el.type==='checkbox')row[key]=el.checked;
    else if(el.type==='number')row[key]=el.value===''?null:el.valueAsNumber;
    else row[key]=el.value.trim()||(['operation','productId','shared','time','dispatch'].includes(key)?null:'');
  }
  if(!p.pilot)p.shadow=false;
  return p;
}

export function checkEdit(form,p){
  const bad=[...form.elements].find(e=>!e.validity?.valid&&e.willValidate);
  if(bad){bad.closest('details').open=true;bad.reportValidity();return false;}
  if(p.keepDays<30||p.keepDays>730)throw Error('复盘保留期限应在 30 到 730 天之间。');
  if(p.rates.some(r=>r.unit<=0)||p.estimates.some(r=>r.minutes<=0))throw Error('每件工时和剩余工时需要大于零。');
  if([...p.extra,...p.closed].some(s=>!/^\d{4}-\d\d-\d\d$/.test(s))||p.extra.some(d=>p.closed.includes(d)))throw Error('请按 YYYY-MM-DD 填写停班、补班日期，日期不能冲突。');
  const shifts=p.shifts.map(s=>[s.start,s.end==='00:00'?'24:00':s.end]).sort();
  if(shifts.some(([a,b],i)=>a>=b||i&&shifts[i-1][1]>a))throw Error('班次起止时间有误或相互重叠，请检查。');
  if(p.closures.some(v=>v.start>=v.end))throw Error('工位停用的结束时间应晚于开始时间。');
  for(const [name,values] of [['定额',p.rates.map(r=>JSON.stringify([r.stationId,r.productId,r.operation]))],
    ['交付条件',p.targets.map(r=>r.orderId)],['工时估计',p.estimates.map(r=>r.taskId)],['排队优先项',p.queue],
    ['备选工位',p.alternates.map(r=>r.taskId)],['恢复时间',p.recoveries.map(r=>r.batchId+'/'+r.code)]]){
    if(new Set(values).size!==values.length)throw Error(name+'有重复记录，请合并后重试。');
  }
  return true;
}
