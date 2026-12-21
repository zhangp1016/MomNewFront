import {request,sitePath} from './api.js';
import {bar,esc,fields,hint,input,listOptions,note,row,tag} from './ui.js';

const signed=n=>n>0?'+'+n:String(n);
const filters={orders:'按订单',all:'全部流水',exceptions:'差异与退回',reports:'报工',shipments:'交付',handover:'车间交接'};
const options=Object.entries(filters);
const period=form=>Object.fromEntries(['day','start','end'].map(k=>[k,form.querySelector('[data-shift='+k+']').value]));
const field=(name,label,type,value,attrs='')=>`<label class="fx-field"><span>${label}</span><input data-shift="${name}" type="${type}" value="${esc(value)}" required ${attrs}></label>`;
const paper=n=>input(n,n==='paperReports'?'纸单净报工 · 件次':'纸单净交付 · 件','','number','required step="1" min="-1000000000000" max="1000000000000" placeholder="请填写实际核对数"');
const difference=(form,totals)=>{
  const {paperReports:r,paperShipments:s}=form.elements;
  return [r.value===''?null:r.valueAsNumber-totals.netReported,s.value===''?null:s.valueAsNumber-totals.netShipped];
};
const displayTime=(value,zone)=>new Date(value).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:zone});

function renderTotals(result){
  const t=result.totals,c=t.byAction;
  const tile=(name,value,sub)=>`<div><small>${name}</small><b>${value}</b><small>${sub}</small></div>`;
  return `<div class="sh-tiles">
    ${tile('净报工 · 件次',t.netReported,'报工 '+c.report+' − 更正 '+c['report.correct'])}
    ${tile('净交付 · 件',t.netShipped,'发货 '+c.ship+' − 冲销 '+c['delivery.correct']+' − 退回 '+c['delivery.return'])}
    ${tile('本班检验合格 · 件',c.pass,'返工 '+c.rework+' · 报废 '+c.scrap+' · 补投 '+c.replacement)}
  </div>`+hint('全厂 · '+result.timezone+' · 按登记时间统计。'+(result.complete?'时段已结束。':'时段仍在进行，记录当前数。')+' 本班接收 '+c['transfer.receive']+' 件，期初接入 '+c.opening+' 件。');
}
function renderLedger(result,page,eventName,grouped){
  const lines=result.rows.map(e=>grouped?`<div class="sh-voucher sh-order">
    <div><b>${esc(e.order)}</b><small>${e.events} 条流水${e.exceptions?' · 差异与退回 '+e.exceptions+' 条':''}</small></div>
    <div><b>净报工 ${e.netReported} 件次</b><small>净交付 ${e.netShipped} 件</small></div>
    <div><button type="button" class="ui-link" data-sh-order="${esc(e.orderId)}">查看流水</button></div>
  </div>`:`<div class="sh-voucher">
    <div><b>${esc(e.order)} · ${esc(e.batch)}</b><small>${esc(e.product)}</small></div>
    <div><b>${esc(eventName(e.action))} · ${e.quantity}</b><small>${esc([e.document,e.origin,e.note].filter(Boolean).join(' · '))}</small></div>
    <div><b>${esc(e.actor)}</b><small>${displayTime(e.at,result.timezone)} · #${e.revision}</small></div>
  </div>`).join('');
  const pages=Math.ceil(result.matched/30);
  const nav=pages>1?bar(...[[-1,'上一页'],[1,'下一页']].map(([step,label])=>
    `<button class="ui-link" type="button" data-sh-page="${step}" ${page+step<1||page+step>pages?'disabled':''}>${label}</button>`),page+' / '+pages):'';
  return (lines||hint('本时段没有符合条件的流水。'))+nav;
}
function renderHistory(result){
  return result.history.map(r=>`<div class="sh-record">
    ${row(r.shift+(r.complete?'':' · 班中核对'),r.actor+' · '+displayTime(r.at,r.timezone))}
    ${row('报工 · 系统 / 纸单',r.totals.netReported+' / '+r.paperReports+' · 差 '+signed(r.reportDifference)+' 件次')}
    ${row('交付 · 系统 / 纸单',r.totals.netShipped+' / '+r.paperShipments+' · 差 '+signed(r.shipmentDifference)+' 件')}
    ${r.note?hint(r.note):''}
  </div>`).join('')||hint('当天还没有核对记录。');
}
export function shiftForm({d,p},eventName){
  const today=p.workshop.businessDate;
  let result,page=1,token=0,selected=null;
  const editor=fields('班次核对','shift.confirm',`
    <section class="sh-window fx-wide">${field('day','开始日期','date',today,'max="'+esc(today)+'"')}${field('start','起始时间','time','00:00')}${field('end','结束时间','time','00:00')}
    <small data-sh-span></small></section>
    <div class="fx-wide" data-sh-totals aria-live="polite"></div>
    ${paper('paperReports')}${paper('paperShipments')}
    <div data-sh-diff class="fx-wide" aria-live="polite"></div>
    ${note('交班说明 · 有差异时必填')}
    <div class="fx-wide sh-list">
      <div class="fx-pair"><b data-sh-count>追查流水</b><select aria-label="筛选流水" data-sh-focus>${listOptions(options,'orders')}</select></div>
      <div data-sh-selection hidden><button class="ui-link" type="button" data-sh-back>返回订单</button><strong></strong></div>
      <div data-sh-ledger></div>
    </div>
    <details class="fx-wide sh-list"><summary>当日核对记录 · 最近 30 次</summary><div data-sh-history></div></details>`,
    '','保存核对',form=>{
      if(!result||result.revision!==d.revision)throw Error('请先刷新并核对当前时段。');
      return {...period(form),paperReports:form.elements.paperReports.valueAsNumber,
        paperShipments:form.elements.paperShipments.valueAsNumber,note:form.elements.note.value.trim()};
    });
  editor.bind=form=>{
    const get=key=>form.querySelector('[data-sh-'+key+']');
    const submit=form.querySelector('[type=submit]');
    // Keep each interval's paper figures only while this dialog is open.
    const drafts=new Map(),paperFields=['paperReports','paperShipments','note'];
    let interval=JSON.stringify(period(form));
    function switchInterval(){
      const key=JSON.stringify(period(form));
      if(key===interval)return;
      const values=paperFields.map(name=>form.elements[name].value);
      if(values.some(Boolean))drafts.set(interval,values);
      else drafts.delete(interval);
      interval=key;
      paperFields.forEach((name,i)=>{form.elements[name].value=drafts.get(key)?.[i]||'';});
    }
    function renderDiff(){
      const values=result?difference(form,result.totals):[null,null];
      form.elements.note.required=values.some(Boolean);
      get('diff').innerHTML=values.some(n=>n===null)?'':bar(
        tag('纸单差额 · 报工 '+signed(values[0])+' 件次',values[0]?'warn':'ok'),
        tag('交付 '+signed(values[1])+' 件',values[1]?'warn':'ok'));
    }
    async function load(){
      const seq=++token,window=period(form),focus=get('focus').value;
      const selection=get('selection');
      selection.hidden=!selected;
      selection.querySelector('strong').textContent=selected?.order||'';
      get('count').textContent=focus==='orders'?'本班有流水的订单':'追查流水';
      result=null;submit.disabled=true;renderDiff();
      for(const k of ['totals','ledger','history'])get(k).replaceChildren();
      get('span').textContent=window.end===window.start?'截止次日同一时刻':window.end<window.start?'跨夜班，结束时间为次日':'同日时段，含开始、不含结束时刻';
      if(!Object.values(window).every(Boolean))return;
      get('totals').textContent='核对中…';
      try{
        const value=await request(sitePath(p)+'/operations/reconcile',{person:p,method:'POST',body:{...window,page,focus,orderId:selected?.orderId}});
        if(seq!==token||!form.isConnected)return;
        if(value.revision!==d.revision)throw Error('数据已更新，请关闭窗口后刷新并重新核对。');
        result=value;
        get('totals').innerHTML=renderTotals(value);
        get('ledger').innerHTML=renderLedger(value,page,eventName,focus==='orders');
        get('ledger').scrollTop=0;
        get('count').textContent+=focus==='orders'?' · '+value.matched+' 单':' · '+value.matched+' 条';
        get('history').innerHTML=renderHistory(value);
        submit.disabled=false;
        renderDiff();
      }catch(e){if(seq===token)get('totals').textContent=e.message;}
    }
    form.addEventListener('input',e=>{
      if(e.target.matches('[data-shift]')){
        token++;submit.disabled=true;result=null;
        get('totals').textContent='等待确认时段…';
        for(const k of ['ledger','history'])get(k).replaceChildren();
        switchInterval();
      }
      renderDiff();
    });
    form.addEventListener('change',e=>{
      if(e.target.matches('[data-shift],[data-sh-focus]')){
        if(e.target.matches('[data-shift]'))switchInterval();
        if(e.target.matches('[data-shift]')||get('focus').value==='orders')selected=null;
        page=1;load();
      }
    });
    form.addEventListener('click',e=>{
      if(!result)return;
      if(e.target.closest('[data-sh-back]')){
        page=selected.page;selected=null;get('focus').value='orders';load();return;
      }
      const orderId=e.target.closest('[data-sh-order]')?.dataset.shOrder;
      if(orderId){
        const row=result.rows.find(r=>r.orderId===orderId);
        if(!row)return;
        selected={orderId,order:row.order,page};
        get('focus').value='all';page=1;load();return;
      }
      const delta=e.target.closest('[data-sh-page]')?.dataset.shPage;
      if(delta){page+=Number(delta);load();}
    });
    load();
  };
  return editor;
}
