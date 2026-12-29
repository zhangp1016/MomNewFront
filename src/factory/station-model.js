import {signalLabel} from './measurements.js';
import {esc,icon} from './ui.js';
import {modelPanel,partButtons} from '../monitor/overview.js';
import {modelLabel,thumbnail} from './appearance-data.js';

// A single long-lived model host survives changes to the task, tab, theme and
// workspace revision. Discard pending loads whenever the authorized object changes.
export function createStationModel(onPart){
  let active;
  function clear(){
    const old=active;
    active=null;
    old?.abort?.abort();
    old?.view?.dispose();
    old?.host.remove();
  }
  function fallback(item){
    if(item!==active)return;
    const {host,station}=item;
    item.view?.dispose();
    item.view=null;item.part=null;
    host.innerHTML=`<div class="monitor-model-fallback eq-unavailable">${thumbnail(item.model||{type:station.type})}<b>${esc(station.code)}</b>
      <span>三维视图暂不可用，仍可查阅业务记录。</span>
      <button type="button" class="ui-secondary">${icon('reset')}重试加载</button></div>`;
    host.querySelector('button').onclick=()=>load(item);
    controls(item);
  }
  function controls(item){
    const {host,station,part,view}=item;
    const center=host.closest('.monitor-center');
    if(!center)return;
    if(item.failedCustom&&!item.appearance&&center.querySelector('.eq-model-tag').textContent!=='内置外观 · 原模型不可用'){
      center.outerHTML=modelPanel({kind:station.type},{readOnly:true,phase:'内置外观 · 原模型不可用'});
      item.panel.querySelector('.monitor-stage-slot').replaceChildren(host);
      return controls(item);
    }
    if(item.appearance&&item.model){
      center.querySelector('.eq-model-tag').textContent=item.failedCustom?'内置外观 · 原模型不可用':
        modelLabel(item.model)+(item.reduced?' · 精细版不可用，显示车间版':item.model.detailed?' · 精细版':'');
      const side=center.querySelector('[data-mapped-parts]');
      if(!view?.parts.length)side?.remove();
      else if(!side)center.insertAdjacentHTML('beforeend',
        `<div class="monitor-parts monitor-side" data-mapped-parts role="group" aria-label="部件定位">
          ${partButtons(station.type,view.parts,item.model.shape)}
        </div>`);
    }
    const info=center.querySelector('#monitor-part-info');
    const horizontal=item.model?.shape==='horizontal';
    const notes={spindle:(station.type==='lathe'?'卡盘':horizontal?'卧式主轴':'主轴')+' · 转速与负载',
      table:(station.type==='lathe'?(item.model?.shape==='flat'?'刀架':'刀塔'):horizontal?'回转工作台':'工作台')+' · 进给速度',
      tool:item.reading?.tool?'刀具 · '+item.reading.tool:'刀具未采集',panel:item.reading?.block?'程序段 · '+item.reading.block:'控制台 · 无程序位置反馈'};
    info.hidden=!part;
    info.innerHTML=part?`<span>${esc(notes[part])}</span>
      <button data-action="monitor-part-focus">定位部件</button>
      <button data-action="monitor-part-close" aria-label="关闭部件信息">${icon('close')}</button>`:'';
    for(const b of center.querySelectorAll('.monitor-camera button,.monitor-parts button')){
      b.disabled=!view||b.dataset.action==='monitor-trajectory';
      if(b.dataset.action==='monitor-mode')b.setAttribute('aria-pressed',String(b.dataset.id===item.mode));
      if(b.dataset.action==='monitor-part')b.setAttribute('aria-pressed',String(b.dataset.id===part));
    }
  }
  function click(action,id){
    const item=active;
    if(!item?.view||item.expanded)return;
    const {view,part}=item;
    if(action==='monitor-part'&&(!item.appearance||view.parts.includes(id))&&item.station.type!=='qc'){
      item.part=id;view.selectPart(id);controls(item);
      onPart(id);
      return;
    }
    item.part=null;
    view.selectPart(null);
    if(action==='monitor-part-focus'&&part){
      item.mode=part==='panel'&&!item.appearance?'panel':'inside';
      view.mode(item.mode);view.focus(part);
    }else if(action==='monitor-mode'){
      item.mode=id;view.mode(id);
    }else if(action==='monitor-front'||action==='monitor-angle'){
      item.mode=item.appearance&&action==='monitor-front'?'inside':'outside';
      view.mode(item.mode);view.view(action==='monitor-front');
    }
    controls(item);
  }
  function place(item){
    const {host,panel,view,expanded}=item;
    if(panel.querySelector('.rt-panel')){
      view?.visible(false);
      host.remove();
      return;
    }
    const slot=panel.querySelector(expanded?'#monitor-zoom':'.monitor-stage-slot');
    if(host.parentElement!==slot)slot.replaceChildren(host);
    if(view){
      view.visible(true);
      view.observed(signalLabel(item.station));
      if(item.zoomed!==expanded){
        item.zoomed=expanded;
        if(expanded){
          view.selectPart(null);
          view.mode(item.appearance?'outside':'detail');
          if(!item.appearance&&item.station.type!=='qc')view.focus('tool');
        }else{
          view.mode(item.mode);
          view.selectPart(item.part);
        }
      }
    }
    controls(item);
  }
  async function load(item){
    const {host,model,station,person}=item;
    host.innerHTML='<div class="monitor-model-fallback" role="status">正在载入三维模型…</div>';
    try{
      const {mountMonitorModel}=await import('../monitor-scene.js');
      if(item!==active)return;
      let appearance;
      item.abort?.abort();
      item.abort=new AbortController();
      item.reduced=false;
      if(model?.custom){
        const {loadAppearance}=await import('./display-glb.js');
        if(item!==active)return;
        for(const level of model.detailed?['detail','shop']:['shop']){
          try{
            appearance=await loadAppearance(person,{...model,modelId:model.id},level,item.abort.signal);
            item.reduced=model.detailed&&level==='shop';
            break;
          }catch{if(item!==active)return;}
        }
        if(item!==active){
          if(appearance)(await import('../workshop-graphics.js')).disposeParts(appearance);
          return;
        }
      }
      item.failedCustom=!!model?.custom&&!appearance;
      if(!appearance){
        const {presetShape,hasPresetShape}=await import('../machines/presets.js');
        if(item!==active)return;
        const shape=model?.shape||station.type;
        if(hasPresetShape(shape))appearance=presetShape(shape,station.code,model.width,model.depth,{inspection:true});
      }
      host.replaceChildren();
      item.appearance=!!appearance;
      item.zoomed=null;
      item.view=mountMonitorModel(host,{id:station.code,kind:station.type},
        part=>click('monitor-part',part),()=>fallback(item),{appearance});
      host.querySelector('canvas').setAttribute('aria-label',station.code+' · 三维模型，可拖动旋转和缩放');
      host.dataset.modelId=model?.id||'';
      host.dataset.shape=model?.shape||station.type;
      host.dataset.appearance=item.failedCustom?'fallback':model?.custom?model.detailed&&!item.reduced?'detail':'glb':'builtin';
      place(item);
    }catch{fallback(item);}
  }
  function sync(root,ctx,info){
    const panel=root.querySelector('#monitor');
    if(!panel||!info)return clear();
    const expanded=panel.dataset.expanded==='true';
    const {station,model}=info;
    const key=JSON.stringify([ctx.p.scopeRevision,station.id,station.code,station.type,model?.id,
      model?.fileId,model?.width,model?.depth]);
    if(active?.key===key){
      active.station=station;active.reading=info.sample;active.panel=panel;active.expanded=expanded;place(active);return;
    }
    clear();
    if(panel.querySelector('.rt-panel'))return;
    const host=document.createElement('div');
    host.id='monitor-model';host.className='eq-model';
    active={key,host,station,reading:info.sample,person:ctx.p,model,panel,expanded,mode:'outside',part:null};
    place(active);
    load(active);
  }
  return {sync,clear,click,reading(sample){if(active){active.reading=sample;if(active.part)controls(active);}},closePart(){
    if(!active?.part)return false;
    click('monitor-part-close');return true;
  },visible:value=>active?.view?.visible(value)};
}
