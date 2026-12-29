import {esc,fields,icon,listOptions,resourceTypes} from './ui.js';

const series={...resourceTypes,asset:'逐件实物',batch:'入库批次'};
const example=rule=>rule.prefix+'-'+'1'.padStart(rule.digits,'0');
const preview=rule=>rule?'保存时生成，示例 '+example(rule):'选择类别后显示编号示例';

// A preview is a format, never a reservation. Only the server issues the number.
export function numberField(title,placeholder,code=''){
  return `<div class="fx-wide ri-number">
    <label for="ri-code">${esc(title)}</label>
    <button type="button" class="ui-link" data-switch-number>手动填写</button>
    <input type="hidden" name="numberMode">
    <input id="ri-code" type="text" name="code" value="${esc(code)}" maxlength="40" placeholder="${esc(placeholder)}" autocomplete="off" aria-describedby="ri-code-help">
    <div class="ri-auto" hidden>${icon('layers')}<span></span></div>
    <small id="ri-code-help" aria-live="polite"></small>
  </div>`;
}

export function bindNumber(form,rules,used,locked=false){
  const {code,numberMode}=form.elements;
  const toggle=form.querySelector('[data-switch-number]'),autoBox=form.querySelector('.ri-auto');
  const help=form.querySelector('#ri-code-help');
  let manualChoice=numberMode.value!=='',current;
  const update=()=>{
    const rule=rules?.[current],automatic=numberMode.value==='auto';
    toggle.hidden=locked||!rules;
    toggle.textContent=automatic?'手动填写':'改用自动编号';
    code.disabled=code.hidden=automatic;
    code.required=!automatic&&!locked;
    code.readOnly=locked;
    autoBox.hidden=!automatic;
    autoBox.querySelector('span').textContent=preview(rule);
    const duplicate=!automatic&&!locked&&used.has(code.value.trim());
    const error=duplicate?'该编号已使用，请核对或更换编号。':'';
    code.setCustomValidity(error);
    help.textContent=error;
    help.hidden=!error;
  };
  toggle.addEventListener('click',()=>{
    manualChoice=true;
    numberMode.value=numberMode.value==='auto'?'manual':'auto';
    update();
    if(!code.hidden)code.focus();
    code.dispatchEvent(new Event('input',{bubbles:true}));
  });
  code.addEventListener('input',update);
  return key=>{
    current=key;
    if(!manualChoice)numberMode.value=!locked&&rules&&(rules[key]?.automatic??true)?'auto':'manual';
    update();
  };
}

export function readNumber(form){
  return form.elements.numberMode.value==='auto'?{autoNumber:true}:{code:form.elements.code.value.trim()};
}

export const canSetNumbers=({d,can})=>d.factory.factoryWide&&!d.factory.areaId&&can('resources.edit')&&!!d.resourceNumbering;

export function numberingForm(ctx){
  if(!canSetNumbers(ctx))throw Error('请使用有资源编辑权限的全厂账号设置编号。');
  const keys=Object.keys(series);
  const rows=keys.map(key=>{
    const r=ctx.d.resourceNumbering[key],name=series[key]+(key in resourceTypes?'规格':'');
    return `<div class="ri-rule" data-rule="${key}">
      <b>${name}</b>
      <input type="text" aria-label="${name}前缀" name="prefix-${key}" maxlength="12" required value="${esc(r.prefix)}" autocomplete="off">
      <select aria-label="${name}流水位数" name="digits-${key}">${listOptions([3,4,5,6,7,8].map(n=>[n,n+' 位']),r.digits)}</select>
      <select aria-label="${name}默认编号方式" name="mode-${key}">${listOptions([['auto','自动生成'],['manual','手动填写']],r.automatic?'auto':'manual')}</select>
      <output></output></div>`;
  }).join('');
  const html=`<div class="fx-wide ri-rules">
    <p>全厂共用。每次新增都可以切换编号方式，已有编号保持不变。</p>
    <div class="ri-rule ri-head"><span>编号对象</span><span>前缀</span><span>流水位数</span><span>默认方式</span><span>格式示例</span></div>
    ${rows}
    <small data-prefix-error aria-live="polite"></small>
    <small>前缀限 1–12 个汉字、字母或数字，中间可用短横线。字母自动转大写，各行前缀不能重复。</small>
    <small>流水从 1 开始，位数不足补零，超出自动扩位。按前缀连续累加，跳过已用编号。换回旧前缀会接着编号，示例仅说明格式。</small>
  </div>`;
  const read=form=>Object.fromEntries(keys.map(k=>[k,{
    prefix:form.elements['prefix-'+k].value.trim().toUpperCase(),
    digits:Number(form.elements['digits-'+k].value),
    automatic:form.elements['mode-'+k].value==='auto',
  }]));
  return {...fields('资源编号规则','resource.numbering',html,'','保存规则',form=>({rules:read(form)})),
    intake:'rules',symbol:'sliders',
    bind(form){
      const check=()=>{
        const all=read(form),prefixes=Object.values(all).map(r=>r.prefix);
        const errors=[];
        for(const row of form.querySelectorAll('[data-rule]')){
          const rule=all[row.dataset.rule],value=rule.prefix;
          const problem=!/^[A-Z0-9一-鿿]+(-[A-Z0-9一-鿿]+)*$/.test(value)?'请填写有效前缀，短横线只能放在两段文字或数字之间。':
            prefixes.indexOf(value)!==prefixes.lastIndexOf(value)?'前缀重复，请为不同的编号对象设置独立前缀。':'';
          row.querySelector('input').setCustomValidity(problem);
          row.querySelector('output').textContent=problem?'—':example(rule);
          if(problem)errors.push(problem);
        }
        form.querySelector('[data-prefix-error]').textContent=errors[0]||'';
      };
      form.addEventListener('input',check);
      form.addEventListener('change',e=>{
        if(e.target.matches('input'))e.target.value=e.target.value.trim().toUpperCase();
        check();
      });
      check();
    }};
}
