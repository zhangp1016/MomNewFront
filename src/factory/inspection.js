import {check,count,esc,hint,input,lookup,select} from './ui.js';

const stages={both:'首件与终检',first:'仅首件',final:'仅终检'};
const decimal='inputmode="decimal" maxlength="21" pattern="-?[0-9]{1,10}([.][0-9]{1,9})?" title="请输入整数或小数，最多 9 位小数"';
const checks=(plan,stage)=>(plan?.checks||[]).filter(r=>r.stage===stage||r.stage==='both');
export const firstRequired=v=>!!checks(v?.inspection,'first').length;
export function planText(plan){
  return [plan?.independent?'异人复核':'',...(plan?.checks||[]).map(r=>
    r.feature+' '+r.lower+' ~ '+r.upper+' '+r.unit+' · '+stages[r.stage]+(r.stage!=='first'?' · 终检抽 '+r.samples+' 件':'')+(r.gauge?' · 必选量具':''))].filter(Boolean).join('；');
}
export function planSummary(plan){
  return plan?hint('检验要求 · '+planText(plan)):'';
}

const control=(root,key)=>root.querySelector('[name="'+key+'"]');
export function featureEditor(r={}){
  return `<div class="rt-feature" data-feature>
    ${input('feature','检验项目',r.feature,'text','required maxlength="120" placeholder="如 主孔直径"')}
    ${select('stage','检验环节',Object.entries(stages),r.stage||'both')}
    ${input('unit','单位',r.unit||'mm','text','required maxlength="40"')}
    ${count('samples','终检抽样件数',r.samples||1,30)}
    ${input('lower','下限',r.lower,'text','required '+decimal)}
    ${input('upper','上限',r.upper,'text','required '+decimal)}
    ${check('gauge','必选有效量具','yes',r.gauge!==false)}
    <button type="button" data-rt="remove-feature" class="ui-link">移除检项</button></div>`;
}
export function planEditor(plan){
  return `<details class="rt-inspection" ${plan?'open':''}>
    <summary>检验与复核 <small>按产品工艺版本设置</small></summary>
    ${check('independent','启用异人复核','yes',plan?.independent)}
    ${hint('编制人和送审人不能会签或批准该版本。参与报工的人不能判定本批合格或放行。')}
    <div data-features>${(plan?.checks||[]).map(featureEditor).join('')}</div>
    <div class="rt-line"><button type="button" class="ui-link" data-rt="add-feature">＋ 添加必检项</button></div>
    ${hint('有首件检项时，首道工序自动先检 1 件。终检按每次判合格的数量抽样，数量不足时全检。最多 10 项，终检合计最多 30 个读数。')}
  </details>`;
}
export function readPlan(form){
  const seen=new Set(),rows=[...form.querySelectorAll('[data-feature]')].map(el=>{
    const read=key=>control(el,key).value.trim(),stage=read('stage');
    const name=read('feature').toLowerCase();
    if(seen.has(name))throw Error('检验项目名称重复，同一尺寸可选“首件与终检”。');
    seen.add(name);
    if(Number(read('lower'))>Number(read('upper')))throw Error('检验下限不能高于上限。');
    return {feature:read('feature'),stage,unit:read('unit'),lower:read('lower'),upper:read('upper'),
      gauge:control(el,'gauge').checked,samples:stage==='first'?1:Number(read('samples'))};
  });
  if(rows.reduce((sum,r)=>sum+(r.stage==='first'?0:r.samples),0)>30)throw Error('终检合计最多 30 个读数，请调整抽样件数。');
  return {independent:control(form,'independent').checked,checks:rows};
}
export function gaugeOptions(d,station,task){
  return (d.resources||[]).filter(r=>r.type==='gauge').flatMap(r=>r.assets
    .filter(a=>(a.available||a.state==='inUse'&&task?.uses?.some(u=>!u.endedAt&&u.assetCode===a.code&&u.resourceId===r.id))&&
      (!a.stationId||a.stationId===station)&&(!a.areaId||a.areaId===lookup(d.stations,station)?.areaId))
    .map(a=>[a.id,a.code+' · '+r.name+(a.validUntil?' · 至 '+a.validUntil:'')]));
}
export function checkForm(d,item,stage){
  const plan=item.inspection,required=checks(plan,stage);
  const message=plan?.independent?hint('本批启用异人复核。请由未参与报工的人员确认。'):'';
  if(!required.length)return message;
  const task=stage==='first'?item:item.tasks.at(-1),gauges=gaugeOptions(d,task.stationId,task);
  return message+`<section class="fx-block fx-wide qa-sheet"><strong>${stage==='first'?'首件':'终检'}必检项</strong>
    ${required.some(r=>r.gauge)&&!gauges.length?hint('本工位没有有效量具，请先核对量具的校准有效期和所在车间。'):''}
    ${required.map(r=>`<div><b>${esc(r.feature)}</b> <small>${esc(r.lower+' ~ '+r.upper+' '+r.unit)}</small></div>
      ${Array.from({length:stage==='first'?1:r.samples},(_,i)=>`<div class="qa-reading" data-measure data-sample="${i+1}" data-gauge="${r.gauge}">
        <input type="hidden" name="feature" value="${esc(r.feature)}"><input type="hidden" name="unit" value="${esc(r.unit)}">
        ${input('value','第 '+(i+1)+' 件 · '+r.unit,'','text','required '+decimal)}
        ${select('gaugeId',r.gauge?'检验量具':'量具（选填）',[['',r.gauge?'选择量具':'不关联'],...gauges],'',false,r.gauge)}
      </div>`).join('')}`).join('')}</section>`;
}
export function bindChecks(form){
  const sync=()=>{
    const reject=control(form,'decision')?.value==='reject';
    const quantity=Number(control(form,'quantity')?.value||1);
    for(const el of form.querySelectorAll('[data-sample]')){
      el.hidden=Number(el.dataset.sample)>quantity;
      for(const field of el.querySelectorAll('input,select'))field.disabled=el.hidden;
      control(el,'value').required=!reject;
      const gauge=control(el,'gaugeId');
      gauge.required=el.dataset.gauge==='true'&&(!reject||!!control(el,'value').value);
    }
  };
  form.addEventListener('input',sync);
  form.addEventListener('change',sync);
  sync();
}
export const readMeasurements=form=>[...form.querySelectorAll('[data-measure]')]
  .filter(el=>!el.hidden&&(!el.dataset.sample||control(el,'value').value))
  .map(el=>Object.fromEntries([...el.querySelectorAll('[name]')].filter(field=>field.value).map(field=>[field.name,field.value])));
