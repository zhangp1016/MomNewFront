import {esc,fields,items,lookup,select} from './ui.js';
import {stationLabel} from './areas.js';
import {binding,machines} from './station-data.js';
import {placement} from './installation.js';
import {appliedModel,assignmentLabel,compatible,intendedModel,modelLabel,thumbnail} from './appearance-data.js';
import {impactError} from './appearance-editor.js';

const preview='<div class="fx-wide rs-binding" data-install-preview aria-live="polite"></div>';
const locationNote=(d,station)=>({true:'已摆放',false:'待摆放'})[placement(d,station)]||'布局待确认';

// Both directions edit the same asset.save assignment. Selecting no station on
// an installed asset is an explicit removal, not an innocuous blank field.
export function installationFields(d,spec,asset,stations=d.stations){
  const current=asset?.active&&asset.stationId;
  const occupied=new Set(machines(d).filter(m=>m.asset.id!==asset?.id).map(m=>m.asset.stationId));
  const choices=stations.filter(st=>st.active&&(st.id===current||!occupied.has(st.id)&&compatible(d,spec,asset,st)));
  const options=items(choices,st=>stationLabel(d,st)+' · '+locationNote(d,st));
  return select('stationId','安装工位',[['',current?'卸下设备，保留实物':'暂不安装'],...options],current||'',true,false)+preview;
}

export function stationInstallation(d,stationId){
  const station=lookup(d.stations,stationId);
  if(!station?.active)throw Error('请先启用工位。');
  const {asset,spec}=binding(d,stationId);
  const choices=asset?[]:machines(d).filter(({asset:a,spec:r})=>r.active&&!a.stationId&&a.state==='available'&&
    compatible(d,r,a,station)&&(a.areaId===station.areaId||(!a.areaId&&d.factory.factoryWide)));
  if(!asset&&!choices.length)throw Error('没有可安装的设备。请在资源库登记实物，核对车间、设备类型和可用状态。全厂共享设备需由全厂授权人员安装。');
  const control=asset?'':select('asset','选择设备',[['','请选择资源库中未安装的设备'],
    ...choices.map(({asset:a,spec:r})=>[a.id,a.code+' · '+r.name+'（'+r.code+'） · 存放位置 '+a.location])],'',true);
  const chosen=form=>asset?{spec,asset}:choices.find(m=>m.asset.id===form.elements.namedItem('asset').value);
  const form=fields((asset?'卸下设备':'安装设备')+' · '+station.code,'asset.save',control+preview,'',
    asset?'确认卸下':'确认安装',el=>{
      const selected=chosen(el);
      if(!selected)throw Error('请选择要安装的设备。');
      const {spec:r,asset:a}=selected;
      return {id:a.id,resourceId:r.id,code:a.code,location:a.location,source:a.source,
        active:true,stationId:asset?null:stationId,areaId:station.areaId};
    });
  return {...form,install:{station,chosen,removing:!!asset}};
}

export function installationReceipt(d,cmd){
  const asset=lookup(lookup(d.resources,cmd.resourceId)?.assets,cmd.id);
  const from=asset?.active&&lookup(d.stations,asset.stationId);
  const to=cmd.active&&lookup(d.stations,cmd.stationId);
  if(from?.id===to?.id)return '';
  const device='设备 '+cmd.code;
  if(!to)return device+' 已从 '+from.code+' 卸下'+(cmd.active?'':'并停用');
  return device+(from?' 已从 '+from.code+' 移至 ':' 已安装到 ')+to.code;
}

export function installationChange(d,spec,asset,station,enabled=true){
  const old=asset?.active&&lookup(d.stations,asset.stationId);
  const same=old&&old.id===station?.id&&enabled;
  const intended=intendedModel(d,spec,asset);
  const model=(same||old&&!station)&&appliedModel(d,old)||intended;
  const visual=model?assignmentLabel(spec,asset,model)+' · '+modelLabel(model):'未指定外观，安装时使用兼容的工位模型。';
  const result={model,visual,save:asset?'保存':'登记实物'};
  if(old&&!same){
    result.warning='原工位将保留，原采集密钥和未完成的程序交接将失效。';
    if(!enabled||!station)return {...result,save:enabled?'确认卸下':'卸下并停用',
      message:'从 '+old.code+' 卸下设备，保留实物档案和历史记录。'};
  }
  if(!enabled)return {...result,message:'此实物将停用。'};
  if(same)return {...result,message:'保持在 '+station.code+' 的安装，工位布局和采集配置不变。'};
  if(!station)return {...result,message:'仅保存实物信息。存放位置不会指定安装工位。'};
  const target=(old?'从 '+old.code+' 移至 ':'安装到 ')+station.code;
  const layout=placement(d,station)===false?'工位仍待摆放。':'保留工位坐标与朝向。';
  return {...result,save:old?'确认移机':asset?'确认安装':'登记并安装',
    problem:intended?impactError(d,[station.id],intended):'',
    message:target+'，'+layout+(station.type==='qc'?'人工检验工位使用现场报工。':'联网需另行配置只读采集。')};
}

export function updateInstallation(d,form,options){
  const field=form.elements.namedItem('stationId');
  const enabled=form.elements.namedItem('active')?.value!=='false';
  const area=form.elements.namedItem('areaId')?.value;
  if(field){
    field.disabled=!enabled;
    for(const option of field.options)option.disabled=!!(area&&option.value&&lookup(d.stations,option.value)?.areaId!==area);
  }
  const target=field?lookup(d.stations,field.value):options.removing?null:options.station;
  const selected=options.chosen?options.chosen(form):options;
  const submit=form.querySelector('[type=submit]');
  const panel=form.querySelector('[data-install-preview]');
  const control=field||form.elements.namedItem('asset');
  if(!selected){
    control.setCustomValidity('');
    panel.innerHTML=`<div><b>${esc(stationLabel(d,target))} · ${locationNote(d,target)}</b>
      <small>仅列出车间范围内、类型匹配且未安装的可用设备。</small></div>`;
    return;
  }
  const {spec,asset}=selected;
  const {model,visual,save,message,warning,problem}=installationChange(d,spec,asset,target,enabled);
  const noStation=field&&enabled&&!target&&![...field.options].some(o=>o.value&&!o.disabled);
  control?.setCustomValidity(problem||'');
  submit.textContent=save;
  const label=[!field&&asset?.code,spec.name,'规格 '+spec.code].filter(Boolean).join(' · ');
  panel.innerHTML=`${model?thumbnail(model):''}<div><b>${esc(label)}</b><small>${esc(visual)}</small>
    <small data-install-info data-error="${!!problem}">${esc(problem||message)}</small>
    ${warning?`<small class="rs-caution">${esc(warning)}</small>`:''}
    ${noStation?'<small>当前范围没有匹配的空闲工位，可先登记实物。</small>':''}</div>`;
}
