import {btn,esc,fields,icon,input,items,listOptions,lookup,match,resourceTypes,select,stationTypes} from './ui.js';
import {activeAreas,canInArea,stationLabel} from './areas.js';
import {machineDestination} from './installation-form.js';
import {canConfigure,canSync,displayName,familyHint,footprint,installations,thumbnail} from './appearance-data.js';
import {allowsShape,equipmentOptions,machineKey,machineName,machineType,presetOf,profileList,suggestedType} from './type-data.js';
import {bulk} from './preparation.js';
import {bindNumber,numberField,numberingForm,readNumber} from './resource-numbering.js';

const examples={
  machine:['台','立式加工中心 VMC-1160','同型号设备共用一个规格，每台设备单独登记。'],
  fixture:['套','精密平口钳 160 mm','同规格夹具共用档案，每套夹具单独登记。'],
  toolAssembly:['把','液压刀柄 BT40','先选择管理方式，决定后续逐件登记还是按批次入库。'],
  gauge:['件','数显卡尺 0–150 mm','每件量具单独登记，校准合格后方可领用。'],
  material:['件','铝合金板 6061-T6 · 10 mm','同材质和尺寸共用一个规格，每次到货按批次入库。'],
};
const legend='<small class="ri-legend"><i>*</i> 必填</small>';
const status=active=>select('active','启用状态',[['true','启用'],['false','停用']],active);
const mode=r=>bulk(r)?'按批次扣减':'逐件追溯';
const label=r=>bulk(r)?'登记批次':r.type==='machine'?'登记设备':'登记实物';
const options=values=>values.map(v=>`<option value="${esc(v)}"></option>`).join('');
const description=(d,r)=>[resourceTypes[r.type],r.code,r.type==='machine'?machineName(d,r):mode(r),'单位 '+r.unit].join(' · ');
const intro=text=>`<div class="fx-wide ri-intro"><span data-intro>${esc(text)}</span>${legend}</div>`;

// Keep new, unsaved entries when switching to a matching spec or reviewing a stale revision.
// The options themselves are always rebuilt from the new permission-scoped workspace.
function draft(form){
  const values={};
  for(const el of form.elements){
    if(el.name)values[el.name]=el.type==='checkbox'?el.checked:el.value;
  }
  return {...values,expanded:form.querySelector('[data-supplement]')?.open};
}
function restore(form,values){
  if(!values)return;
  for(const el of form.elements){
    if(!el.name||!(el.name in values))continue;
    if(el.type==='checkbox')el.checked=values[el.name];
    else if(!el.readOnly)el.value=values[el.name];
  }
  if(values.expanded)form.querySelector('[data-supplement]').open=true;
}

function suggestions(form,d,canRegister){
  const {resources}=d;
  const similar=form.querySelector('[data-similar]'),picker=form.querySelector('[data-pick]'),search=picker?.querySelector('input');
  const {name,code,type}=form.elements;
  const entry=r=>`<div><div><b>${esc(r.name)}</b><small>${esc(description(d,r))}</small></div>
    ${!r.active?'<span>已停用</span>':canRegister?btn('intake-pick',label(r),r.id,'','ui-link'):''}</div>`;
  const update=()=>{
    const key=name.value.trim(),manual=code.disabled?'':code.value.trim();
    const same=manual&&resources.find(r=>r.code===manual);
    const matches=same?[same]:key.length>=2?resources.filter(r=>(!type.value||type.value===r.type)&&match(key,r.name,r.code)).slice(0,3):[];
    similar.hidden=!matches.length;
    similar.innerHTML=matches.length?`<small>${same?'此编号对应以下规格':canRegister?'已有相似规格，可直接登记':'请核对相似规格'}</small>`+matches.map(entry).join(''):'';
  };
  for(const el of [name,code,type])el.addEventListener('input',update);
  update();
  if(!picker)return;
  const find=()=>{
    const found=resources.filter(r=>r.active&&match(search.value,r.name,r.code,r.brand,r.specification,resourceTypes[r.type]));
    picker.querySelector('[data-results]').innerHTML=found.slice(0,30).map(entry).join('')+
      (found.length>30?'<small>仅显示前 30 个匹配项，请输入更多关键词。</small>':!found.length?'<small>没有匹配的启用规格。</small>':'');
  };
  form.querySelector('[data-open-picker]').addEventListener('click',()=>{
    picker.hidden=!picker.hidden;
    if(!picker.hidden){find();search.focus();}
  });
  search.addEventListener('input',find);
  search.addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
  picker.querySelector('[data-close-picker]').addEventListener('click',()=>{
    picker.hidden=true;
    form.elements.namedItem('name').focus();
  });
}

function specForm({d,can,s},id,extra){
  const r=lookup(d.resources,id);
  if(!can('resources.edit')||id&&!r)throw Error('当前无法编辑该规格，请刷新资源库。');
  const creating=!r,register=creating&&can('assets.edit');
  const installed=r?.type==='machine'&&canConfigure({d,can})&&canSync({d,can})?
    installations(d,r).filter(i=>!i.asset.appearanceId):[];
  const syncTargets=key=>{
    const mid=presetOf(d,key)?.id;
    return installed.filter(i=>(i.model?.baseId||i.model?.id)!==mid).map(i=>i.station.id);
  };
  const type=r?.type||(Object.hasOwn(resourceTypes,s.filter)?s.filter:'');
  const direct=register&&d.resources.some(item=>item.active);
  const picker=direct?`<div class="fx-wide ri-picker" data-pick hidden>
    <div><input aria-label="查找已有规格" type="search" autocomplete="off" placeholder="输入规格名称或编号">
    <button class="ui-link" type="button" data-close-picker>收起</button></div><div class="ri-results" data-results></div></div>`:'';
  const html=intro('')+picker+(r?`<div class="fx-wide ri-identity">${esc(description(d,r))}</div>`:
    select('type','资源类别',[['','请选择资源类别'],...Object.entries(resourceTypes)],type)+
    input('unit','计量单位',examples[type]?.[0]||'','text','required maxlength="16" list="ri-units" placeholder="随类别带出，可修改"')+
    `<datalist id="ri-units">${options(['台','套','把','件','片','支','根','块','千克','米'])}</datalist>
    <div class="fx-wide" data-tool-mode hidden>${select('consumable','刀具管理方式',[['','请选择管理方式'],['false','逐件追溯 · 刀柄、可复用刀具等'],['true','按批次扣减 · 刀片等耗材']])}</div>`)+
    input('name','规格名称',r?.name,'text','required maxlength="120" autocomplete="off"',true)+
    `<div data-station-type class="fx-wide ri-type" hidden>
      ${select('stationType','设备类型',[['','请选择设备类型'],...equipmentOptions(d,machineKey(r))],machineKey(r))}
      <div><small>${r?.legacyType?'历史规格沿用原分类，可核实后细分设备类型。':'同一规格共用设备类型，安装时自动匹配工位。'}</small>
        <button class="ui-link" type="button" data-type-suggestion hidden></button></div>
      <div class="it-model" data-type-summary hidden></div>
    </div>`+
    numberField('规格编号','输入企业已有的规格编号',r?.code)+
    (creating?'<div data-similar class="fx-wide ri-matches ri-results" hidden></div>':'')+
    (creating?'<small class="fx-wide ri-hint" data-fixed></small>':status(r.active))+
    `<details data-supplement class="fx-wide ri-supplement" ${r?'open':''}>
      <summary>补充资料（选填）<small>品牌、规格说明</small></summary><div>
      ${input('brand','品牌（选填）',r?.brand,'text','maxlength="120" placeholder="如生产厂家或品牌"')}
      ${input('specification','规格说明（选填）',r?.specification,'text','maxlength="240" placeholder="如型号参数、精度、尺寸"')}</div></details>`;
  const model=fields(r?'编辑规格':'新增资源规格','resource.save',html,id,register?'保存并登记':'保存规格',form=>{
    const v=form.elements;
    const sync=!!v.syncTypeAppearance?.checked;
    const legacy=r?.legacyType&&machineKey(r)===v.stationType.value;
    return {...readNumber(form),name:v.namedItem('name').value.trim(),brand:v.brand.value.trim(),specification:v.specification.value.trim(),
      type:r?.type||v.type.value,unit:r?.unit||v.unit.value.trim(),active:r?v.active.value==='true':true,
      ...((r?.type||v.type.value)==='machine'?(d.typeCatalog&&!legacy?
        {equipmentTypeId:v.stationType.value,...(v.useTypeAppearance?.checked||sync?{useTypeAppearance:true}:{}),
          ...(sync?{syncStationIds:syncTargets(v.stationType.value)}:{})}:
        {stationType:v.stationType.value}):{}),
      consumable:r?r.consumable:v.type.value==='toolAssembly'&&v.consumable.value==='true'};
  });
  return {...model,symbol:'layers',intake:'spec',register,
    reopen:creating?form=>['resource.save','',{draft:draft(form)}]:null,
    extraActions:(direct?'<button class="ui-link ri-direct" data-open-picker type="button">已有规格？直接登记</button>':'')+
      (register?'<button class="ui-secondary" type="submit" data-only-spec>仅保存规格</button>':''),
    bind(form){
      restore(form,extra?.draft);
      const setSeries=bindNumber(form,creating?d.resourceNumbering:null,new Set(d.resources.filter(x=>x.id!==r?.id).map(x=>x.code)));
      const {unit,type,consumable,stationType}=form.elements;
      const typeGroup=form.querySelector('[data-station-type]'),suggest=form.querySelector('[data-type-suggestion]');
      const summary=typeGroup.querySelector('[data-type-summary]');
      const prior=lookup(d.sceneModels,r?.appearanceId);
      const name=form.elements.namedItem('name');
      const refreshType=()=>{
        const machine=(r?.type||type.value)==='machine';
        typeGroup.hidden=stationType.disabled=!machine;
        if(!machine){summary.replaceChildren();delete summary.dataset.key;return;}
        const draft={...r,assets:r?.assets||[],name:name.value,specification:form.elements.specification.value};
        const key=stationType.value,record=machineType(d,key);
        const suggested=suggestedType(d,draft,familyHint(d,draft).type);
        suggest.hidden=!!key&&(!r?.legacyType||key!==machineKey(r))||!suggested||key===suggested;
        if(!suggest.hidden){
          suggest.value=suggested;
          suggest.textContent='选用建议类型 · '+(machineType(d,suggested)?.name||stationTypes[suggested]);
        }
        if(summary.dataset.key===key)return;
        summary.dataset.key=key;
        summary.hidden=!record;
        summary.replaceChildren();
        if(!record)return;
        const m=presetOf(d,key),update=prior&&m&&prior.id!==m.id&&key!==machineKey(r);
        const mismatch=update&&(prior.type!==record.family||!allowsShape(key,prior));
        const option=update&&canConfigure({d,can});
        const targets=m&&key!==machineKey(r)?syncTargets(key):[];
        const sync=targets.length>0&&targets.length<=200;
        summary.innerHTML=`<span class="it-thumb">${m?thumbnail(m):icon('machine')}</span><div>
          <b>${m?'推荐外观 · '+esc(displayName(m)):'设备匹配'} </b>${m?' · '+footprint(m):''}
          <small>可安装到 · ${esc(profileList(d,{equipmentTypeId:key}))}</small>
          ${update?`<small>原外观 · ${esc(displayName(prior))}${mismatch?'，与新设备类型不符，请先更换。':'，默认保留。'}</small>`:''}</div>
          ${option?`<label class="fx-check"><input type="checkbox" name="useTypeAppearance" ${mismatch?'required':''}>将规格默认外观改为推荐外观</label>`:''}
          ${sync?`<label class="fx-check"><input type="checkbox" name="syncTypeAppearance" ${option?'disabled':''}>同步 ${targets.length} 台已安装设备的外观和占地，保留工位位置与朝向</label>
          <small class="fx-wide">未勾选时保留现场原外观。同步会校验占地冲突，单机指定的外观不受影响。</small>`:''}`;
        if(sync&&option)form.elements.useTypeAppearance.addEventListener('change',event=>{
          const box=form.elements.syncTypeAppearance;
          box.disabled=!event.target.checked;
          if(box.disabled)box.checked=false;
        });
      };
      name.addEventListener('input',refreshType);
      form.elements.specification.addEventListener('input',refreshType);
      stationType.addEventListener('change',refreshType);
      suggest.addEventListener('click',()=>{stationType.value=suggest.value;refreshType();stationType.focus();});
      const render=event=>{
        const key=r?.type||type.value,tool=key==='toolAssembly',config=examples[key];
        const batch=r?bulk(r):key==='material'||tool&&consumable.value==='true';
        form.querySelector('[data-intro]').textContent=r?'类别、单位和管理方式已锁定。修改规格会同步到该规格下的实物和批次。':
          config?.[2]||'先建立共用规格，实物编号和存放位置在登记时填写。';
        form.elements.namedItem('name').placeholder=config?'例如 '+(tool&&batch?'硬质合金刀片 CNMG120408':config[1]):'建议填写名称和型号，方便查找';
        setSeries(key);
        refreshType();
        if(r)return;
        form.querySelector('[data-tool-mode]').hidden=consumable.disabled=!tool;
        if(event?.target===type)consumable.value='';
        if(event)unit.value=tool&&batch?'片':config?.[0]||'';
        form.querySelector('[data-fixed]').textContent=tool?'保存后，类别、计量单位和刀具管理方式不可更改。':'保存后，类别和计量单位不可更改。';
        if(register)form.querySelector('button.ui-primary').textContent=key?'保存并'+label({type:key,consumable:batch}):'保存并登记';
      };
      render();
      if(creating){
        type.addEventListener('change',render);
        consumable.addEventListener('change',render);
        suggestions(form,d,register);
      }
    }};
}

function assetForm(ctx,kind,id,extra){
  const {d,s,can}=ctx;
  const editing=kind==='asset.save',again=kind==='asset.again';
  const r=lookup(d.resources,editing?extra:id);
  const a=editing?lookup(r?.assets,id):null,prior=again?lookup(r?.assets,extra):null;
  if(!r?.active||editing&&!a||!can('assets.edit'))throw Error('该规格已停用或当前无法登记，请核对规格和权限。');
  const machine=r.type==='machine',batch=bulk(r);
  const areas=activeAreas(d).filter(area=>canInArea(ctx,area.id,'assets.edit'));
  const scopes=[...(d.factory.factoryWide?[['shared','全厂共享']]:[]),...items(areas)];
  if(!scopes.length)throw Error('当前没有可登记的车间，请核对授权。');
  const existing=a||prior,preferred=existing?existing.areaId||'shared':extra?.area||s.areaFilter;
  const scope=scopes.length===1?scopes[0][0]:scopes.some(([key])=>key===preferred)?preferred:'';
  const site=scopes.length===1?input('areaName','存放范围',scopes[0][1],'text','readonly'):
    select('areaId','存放范围',[['','请选择存放范围'],...scopes],scope);
  const stations=d.stations.filter(st=>canInArea(ctx,st.areaId,'assets.edit'));
  const dest=machine&&machineDestination(ctx,r,a,{scope,point:existing?.stationId?'':existing?.location});
  const relation=select('stationId','限定工位',[['',editing?'不限定':'请选择工位'],
    ...items(stations.filter(st=>st.active||st.id===a?.stationId),st=>stationLabel(d,st))],a?.stationId||'',true,false);
  const stationControls=editing?relation:`<section class="fx-wide ri-station">
    <label class="fx-check"><input type="checkbox" name="linkStation">限定使用工位（选填）</label>
    <small data-no-binding>不限定时，本范围内的工位均可按需领用。</small>
    <div data-station-fields hidden>${relation}<small data-no-stations hidden>当前范围没有可选工位，可取消勾选后先完成登记。</small></div>
  </section>`;
  const title=editing?(machine?'编辑实物与安装':'编辑与调拨'):label(r);
  const codeTitle=batch?'批次号':machine?'设备编号':'实物编号';
  const note=editing?'编号和所属规格不可修改。':batch?'每个批次单独入库，数量按规格单位填写。':
    r.type==='gauge'?'登记后为待校准，有效校准后才能领用。':machine?'每台设备单独编号，可先暂存或直接安装。':'每次登记一件实物，编号需全厂唯一。';
  const html=`<div class="fx-wide ri-summary">${icon(machine?'machine':'layers')}<div>
    <b>${esc(r.name)}</b><small>${esc(description(d,r))}</small></div>
    ${extra?.saved?'<strong>规格已保存</strong>':prior?'<strong>继续登记</strong>':machine&&editing?(a.active&&a.stationId?'<strong>已安装</strong>':'<strong class="ri-pending">未安装</strong>'):''}</div>`+
    intro(note)+(machine&&editing?`<div class="fx-wide ri-locked"><span>设备编号</span><b>${esc(a.code)}</b></div>`:
      numberField(codeTitle,batch?'填写来料批次号或企业内部批号':machine?'填写设备上的资产编号':'填写实物标签上的编号',a?.code))+
    (!editing&&batch?input('quantity','入库数量（'+r.unit+'）','','number','required min="1" max="10000000" step="1" placeholder="1 至 10000000 的整数"'):'')+
    input('source','来源',existing?.source,'text','required maxlength="120" list="ri-sources" placeholder="选择或输入来源"',!batch&&!editing)+
    `<datalist id="ri-sources">${options(['自购','自制','调入','客户提供','租赁','供应商来料'])}</datalist>`+
    (editing?status(a.active):'')+(machine?dest.html:site+
    input('location','存放位置',prior?.stationId?'':existing?.location,'text','required maxlength="120" placeholder="例如 工具柜 B-03"')+stationControls);
  const model=fields(title,'asset.save',html,a?.id,editing?'保存':title,form=>{
    const v=form.elements;
    const active=!editing||v.active.value==='true';
    if(machine)return {...(editing?{code:a.code}:readNumber(form)),resourceId:r.id,active,source:v.source.value.trim(),...dest.read(form)};
    const stationId=!editing&&!v.linkStation.checked?null:v.stationId.value||null;
    const areaId=lookup(d.stations,stationId)?.areaId||(v.areaId?v.areaId.value:scope);
    if(!areaId)throw Error('请选择存放范围。');
    return {...readNumber(form),resourceId:r.id,areaId:areaId==='shared'?null:areaId,stationId,active,
      source:v.source.value.trim(),location:v.location.value.trim(),...(!editing&&batch?{quantity:Number(v.quantity.value)}:{})};
  });
  return {...model,intake:'asset',symbol:machine?'machine':'clipboard',
    install:machine,previous:extra?.previous,
    cancel:extra?.previous?'返回新增规格':extra?.saved?'稍后登记':'取消',
    reopen:editing?null:form=>['asset.new',r.id,{saved:extra?.saved,previous:extra?.previous,draft:draft(form)}],
    bind(form){
      restore(form,extra?.draft);
      if(prior&&s.lastRegistration?.asset===prior.id)form.elements.numberMode.value=s.lastRegistration.mode;
      if(!machine||!editing)bindNumber(form,d.resourceNumbering,new Set(d.resources.flatMap(spec=>spec.assets.map(asset=>asset.code))),editing)(batch?'batch':'asset');
      if(machine)return dest.bind(form,extra?.draft);
      const {stationId,areaId,linkStation}=form.elements;
      let previousArea;
      const sync=event=>{
        const selecting=editing||linkStation.checked;
        if(!editing){
          form.querySelector('[data-station-fields]').hidden=!selecting;
          form.querySelector('[data-no-binding]').hidden=selecting;
          stationId.disabled=!selecting;
          stationId.required=selecting;
          if(!selecting)stationId.value='';
        }
        const selected=lookup(stations,stationId.value);
        if(areaId){
          if(event?.target===areaId){
            previousArea=undefined;
            if(selected&&selected.areaId!==areaId.value)stationId.value='';
          }else if(event?.target===stationId&&selected){
            previousArea??=areaId.value;
            areaId.value=selected.areaId;
          }else if(!selected&&previousArea!==undefined){
            areaId.value=previousArea;
            previousArea=undefined;
          }
        }
        const area=areaId?areaId.value:scope;
        for(const option of stationId.options){
          option.disabled=!!(area&&area!=='shared'&&option.value&&lookup(stations,option.value)?.areaId!==area);
        }
        if(stationId.selectedOptions[0]?.disabled)stationId.value='';
        if(editing)return;
        const none=![...stationId.options].some(o=>o.value&&!o.disabled);
        form.querySelector('[data-no-stations]').hidden=!none;
      };
      sync();
      form.addEventListener('change',e=>{
        if([stationId,areaId,linkStation].includes(e.target))sync(e);
      });
    }};
}

export function intakeForm(ctx,kind,id,extra){
  if(kind==='resource.numbering')return numberingForm(ctx);
  if(kind==='resource.save')return specForm(ctx,id,extra);
  if(['asset.save','asset.new','asset.again'].includes(kind))return assetForm(ctx,kind,id,extra);
  if(kind==='gauge.calibrate'){
    const r=ctx.d.resources.find(spec=>lookup(spec.assets,id)),a=lookup(r?.assets,id);
    return {...fields('登记校准',kind,intro([r?.name,a?.code].filter(Boolean).join(' · '))+
      input('certificate','证书编号','','text','required maxlength="120"')+input('validUntil','有效期至','','date'),id,'登记校准'),
      intake:'gauge',symbol:'clipboard'};
  }
}
