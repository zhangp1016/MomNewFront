import {btn,esc,fields,hint,icon,input,items,lookup,match,select,tag} from './ui.js';
import {displayName,footprint,presets,shapeOf,thumbnail} from './appearance-data.js';
import {canEditTypes,machineType,presetOf} from './type-data.js';

const tabs=[['equipment','设备类型'],['stations','工位类型与匹配']];
const status=item=>select('active','启用状态',[['true','启用'],['false','停用']],item?.active??true);
const isQC=type=>type.family==='qc';
const modeName=type=>isQC(type)?'人工检验':type.family==='manual'?'人工作业':'设备作业';
const editKind=group=>group==='equipment'?'equipment.type':'station.profile';
const assigned=(d,key)=>d.typeCatalog.stations.filter(p=>p.accepts.includes(key));
const badge=item=>tag(!item.active?'已停用':item.builtin?'系统预置':'企业自定义',!item.active?'neutral':item.builtin?'info':'ok');

function manager(d,tab){
  const equipment=tab==='equipment';
  const rows=d.typeCatalog[tab],kind=editKind(tab);
  const title=equipment?'设备类型':'工位类型';
  const group=t=>equipment?t.group:modeName(t);
  const links=t=>equipment?assigned(d,t.id):t.accepts.map(key=>machineType(d,key));
  const policy=t=>t.family==='manual'?'独立作业，无需设备':links(t).map(m=>m.name+(!m.active?'（停用）':'')).join('、')||'暂无匹配';
  const entry=t=>{
    const model=equipment&&presetOf(d,t.id,{assigned:true});
    const summary=equipment?displayName(model):'编号前缀 '+t.prefix;
    return `<article data-type-id="${esc(t.id)}" class="it-row">
      <span class="it-thumb">${model?thumbnail(model):icon(t.family==='manual'?'person':'grid')}</span>
      <div><b>${esc(t.name)}</b><small>${esc(group(t)+' · '+summary)}</small></div>
      <div><small>${equipment?'适用工位':'允许安装'}</small>${esc(policy(t))}</div>
      ${badge(t)}${btn(kind,'编辑',t.id,'edit','ui-link')}
    </article>`;
  };
  const bar=`<div class="ri-modes" role="group" aria-label="类型管理">
    ${tabs.map(([key,label])=>`<button type="button" data-do="type-catalog" data-id="${key}" aria-pressed="${tab===key}">${label} · ${d.typeCatalog[key].length}</button>`).join('')}</div>`;
  const html=`<div class="fx-wide it-catalog">${bar}
      <div class="it-intro">${icon('layers')}<span>${equipment?'规格选择设备类型后，会带出推荐外观和可安装的工位。':'勾选每类工位允许安装的设备。人工作业工位可独立使用。'}两处共用同一套匹配规则。</span></div>
      <label class="fx-find">${icon('search')}<input type="search" data-type-search placeholder="搜索类型、匹配项或编号前缀" aria-label="搜索类型"></label>
      <div data-type-rows>${rows.map(entry).join('')}</div>
      <small data-type-empty hidden>没有符合条件的类型。</small></div>`;
  return {...fields('类型与匹配','type-catalog',html,'','新增'+title),intake:'types',symbol:'sliders',cancel:'关闭',createType:kind,
    bind(form){
      const search=form.querySelector('[data-type-search]');
      search.addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
      search.addEventListener('input',()=>{
        const visible=rows.filter(t=>match(search.value,t.name,t.prefix,group(t),policy(t)));
        const list=new Set(visible.map(t=>t.id));
        for(const row of form.querySelectorAll('[data-type-id]'))row.hidden=!list.has(row.dataset.typeId);
        form.querySelector('[data-type-empty]').hidden=!!visible.length;
      });
    }};
}

function matchBox(title,options,chosen){
  return `<fieldset class="fx-wide it-match" data-matches><legend>${title}</legend>
    <div>${options.filter(t=>t.active||chosen.includes(t.id)).map(t=>`<label data-family="${esc(t.family)}">
      <input type="checkbox" name="matched" value="${esc(t.id)}" ${chosen.includes(t.id)?'checked':''}>
      <span>${esc(t.name)}${t.active?'':'（停用）'}</span>${t.prefix?`<b>${esc(t.prefix)}</b>`:''}</label>`).join('')}</div>
      <small data-match-hint></small></fieldset>`;
}
function selected(form){
  return [...form.querySelectorAll('[name=matched]:checked:not(:disabled)')].map(el=>el.value);
}
function filterBoxes(form,mode,required){
  const block=form.querySelector('[data-matches]');
  block.hidden=mode==='manual';
  for(const el of block.querySelectorAll('label')){
    el.hidden=el.querySelector('input').disabled=block.hidden||(el.dataset.family==='qc')!==(mode==='qc');
  }
  const hint=block.querySelector('[data-match-hint]');
  const count=selected(form).length;
  hint.textContent=count?'已匹配 '+count+' 种。取消匹配前，需先处理依赖此规则的在用设备。':
    required?'请至少选择一种允许安装的设备。':'暂不匹配时，设备可登记暂存，配置匹配工位后才能安装。';
  hint.dataset.warning=!count;
}

export function typeForm(ctx,action,id){
  if(!canEditTypes(ctx))throw Error('请由管理员切换到全厂范围后维护类型。');
  const {d}=ctx;
  if(action==='type-catalog')return manager(d,id==='stations'?'stations':'equipment');
  const equipment=action==='equipment.type',key=equipment?'equipment':'stations';
  const record=lookup(d.typeCatalog[key],id);
  if(id&&!record)throw Error('类型已发生变化，请刷新。');
  const title=equipment?'设备类型':'工位类型';
  const basics=input('name',title+'名称',record?.name,'text','required maxlength="40" placeholder="例如 '+(equipment?'精密平面磨床':'精磨工位')+'"');
  const meta={previous:['type-catalog',key],intake:'type-edit',symbol:equipment?'machine':'grid',cancel:'返回',returnTab:key};
  const intro=hint((record?'修改':'新增')+'后全厂生效。已有编号、外观和安装关系保持不变，停用后不再用于新增和安装。');
  const names=`<div class="fx-wide it-intro">${icon('layers')}${intro}</div>`+basics+status(record);
  const save=(extra,read,bind)=>({
    ...fields((record?'编辑':'新增')+title,action,names+extra,id,'保存'+title,form=>{
      const v=form.elements,name=v.namedItem('name').value.trim();
      if(d.typeCatalog[key].some(t=>t.id!==id&&t.name.toLowerCase()===name.toLowerCase()))throw Error('类型名称已存在。');
      return {name,active:v.active.value==='true',...read(form)};
    }),...meta,bind(form){bind(form);form.addEventListener('change',()=>bind(form));}
  });
  if(equipment){
    const current=record&&presetOf(d,record.id,{assigned:true});
    const models=presets(d,current?.id).filter(m=>['mill','lathe','qc','drill'].includes(m.type));
    if(!models.length)throw Error('当前没有可选的设备预置。请先在三维外观中恢复选用。');
    const shapes=models.map(m=>[shapeOf(m),displayName(m)+(m.hidden?'（已隐藏 · 原配置）':'')]);
    const groups=[...new Set(d.typeCatalog.equipment.map(t=>t.group))];
    const extra=input('group','设备大类',record?.group,'text','required maxlength="40" list="it-groups" placeholder="选择或输入新大类"')+
      `<datalist id="it-groups">${groups.map(g=>`<option value="${esc(g)}"></option>`).join('')}</datalist>`+
      select('shape','推荐外观',shapes,record?.shape||'generic')+
      '<div class="it-intro fx-wide" data-shape></div>'+
      matchBox('适用工位类型（可多选）',d.typeCatalog.stations.filter(t=>t.family!=='manual'),assigned(d,id).map(t=>t.id));
    return save(extra,form=>({group:form.elements.group.value.trim(),shape:form.elements.shape.value,stationProfileIds:selected(form)}),form=>{
      const shape=form.elements.shape;
      shape.disabled=!!record?.builtin;
      const m=models.find(m=>shapeOf(m)===shape.value);
      form.querySelector('[data-shape]').innerHTML=`<span class="it-thumb">${thumbnail(m)}</span><span><b>${esc(displayName(m))}</b> · ${footprint(m)}<small>新规格可沿用此示意，精确外观和占地请在规格详情配置。</small></span>`;
      filterBoxes(form,m.type,false);
    });
  }
  const mode=record?.family==='manual'?'manual':record?.family==='qc'?'qc':'machine';
  const extra=input('prefix','工位编号前缀',record?.prefix,'text','required maxlength="12" placeholder="例如 GR"')+
    select('workMode','作业方式',[['machine','设备作业 · 需安装设备'],['manual','人工作业 · 无需设备'],['qc','人工检验 · 可配检验设备']],mode)+
    `<div class="it-intro fx-wide" data-code-example></div>`+
    matchBox('允许安装的设备类型（可多选）',d.typeCatalog.equipment,record?.accepts||[]);
  return save(extra,form=>{
    const accepts=selected(form),manual=form.elements.workMode.value==='manual';
    const prefix=form.elements.prefix.value.trim().toUpperCase();
    if(!/^[A-Z0-9一-鿿]+(-[A-Z0-9一-鿿]+)*$/.test(prefix))throw Error('前缀可用中文、字母、数字，段间可用短横线。');
    if(d.typeCatalog.stations.some(t=>t.id!==id&&t.prefix===prefix))throw Error('编号前缀已被其他工位类型使用。');
    if(!manual&&!accepts.length)throw Error('请选择允许安装的设备类型。');
    return {prefix,manual,accepts};
  },form=>{
    const {workMode,prefix}=form.elements;
    workMode.disabled=!!record;
    const sample=()=>{
      const preview=[d.factory.multi&&d.areas.find(a=>a.active)?.code,prefix.value.trim().toUpperCase()||'GR','001'].filter(Boolean).join('-');
      form.querySelector('[data-code-example]').textContent='编号示例  '+preview+'  ·  自动避开已有编号，保存布局前可以修改。';
    };
    prefix.oninput=sample;sample();
    filterBoxes(form,workMode.value,true);
  });
}
