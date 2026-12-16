import {escapeHtml as esc} from '../components/html.js';
import {byId} from '../engineering/documents.js';
import {input,form,option} from '../engineering/ui.js';
import {groups,configOf,localDate} from './library.js';

export const select=(key,title,options)=>`<label>${esc(title)}<select name="${key}">${options}</select></label>`;
export const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${esc(value)}">`;
const must='required';
export function specFields(type,old){
  const g=groups[type];
  return Object.entries(g.fields).map(([key,name])=>input(key,name,old?.properties[key],must)).join('')+
    (type==='tool'&&!old?select('mode','管理方式',option('serial','逐套追溯')+option('stock','按数量领用')):'')+
    (!old?input('unit','单位',g.unit,must):'');
}
export function specForm(spec,group){
  const type=spec?.type||group||'machine';
  return form('spec',spec?.id||'',
    (spec?hidden('type',type):select('type','分类',Object.keys(groups).map(key=>option(key,groups[key].name,type)).join('')))+
    input('code','规格编号',spec?.code,must)+input('name','名称',spec?.name,must)+
    `<div class="eng-upload" data-spec-fields>${specFields(type,spec)}</div>`+
    input('source','规格来源',spec?.source,must)+
    (spec?'':'<small>保存后登记实物或批次。编号在资源库内唯一。</small>'),'保存规格');
}
export function assetForm(ctx,specId,id){
  const {state,machines}=ctx;
  const spec=byId(state.resources,specId),asset=byId(state.assets,id);
  const config=configOf(state,id);
  const count=spec.mode!=='serial';
  return form('asset',id,hidden('specId',spec.id)+`<div class="eng-hint"><b>${esc(spec.name)}</b> ${esc(spec.code)}</div>`+
    input('code',spec.mode==='lot'?'炉批号 / 批次编号':count?'库存编号':'实物编号',asset?.code,must)+
    input('location','存放位置',asset?.location,must)+
    (['machine','gauge'].includes(spec.type)?select('station','关联工位',option('','暂不关联')+
      (asset?.station&&!byId(machines,asset.station)?option(asset.station,asset.station+' · 已移出布局',asset.station):'')+
      machines.filter(m=>spec.type!=='machine'||m.kind!=='qc').map(m=>option(m.id,m.id+' · '+m.name,asset?.station)).join('')):'')+
    (spec.type==='machine'?input('configVersion','实机配置版本',config?.version,must)+input('config','配置与控制系统',config?.details,must):'')+
    (count?input('quantity','登记总量（'+spec.unit+'）',asset?.quantity??'','type="number" min="0" step="any" placeholder="未知时请留空"')+
      '<small>可用量为登记总量减去累计领用，未知数量需核实后才能领用。</small>'+
      input('certificate','质证书编号',asset?.certificate):'')+
    input('source',count?'数量与批次来源':'登记来源',asset?.source,must),'保存登记');
}
export function calibrationForm(asset){
  return form('calibrate',asset.id,`<div class="eng-hint">${esc(asset.code)} · 按测量日期核对有效性</div>`+
    input('from','生效日期',localDate(),'required type="date"')+input('to','有效至（含当天）','','required type="date"')+
    select('verdict','校准结论',option('pass','通过')+option('fail','未通过'))+
    input('certificate','证书或报告编号','',must),'登记校准');
}
export function modelForm(spec){
  return form('model',spec.id,`<div class="eng-hint">${esc(spec.name)} · 新版本不会替换已保存的装夹清单。</div>`+
    input('name','模型名称',spec.name,must)+input('version','模型修订','',must)+
    select('purpose','用途',option('engineering','工程参数 · 待验证')+option('display','仅三维展示'))+
    select('units','长度单位',option('mm','毫米')+option('m','米'))+
    input('source','模型来源','',must)+input('license','授权范围','',must)+
    '<label>参数或文件引用（JSON 对象）<textarea name="parameters" rows="5" required maxlength="18000" placeholder=\'{"size":[120,80,50]}\'></textarea></label>'+
    '<small>可记录受控文件 ID、几何参数与依赖。此处不上传 CAD 原件，保存不代表验证通过。</small>','保存新修订');
}
