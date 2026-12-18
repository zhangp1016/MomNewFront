import {signalLabel} from './measurements.js';
import {esc,icon} from './ui.js';
import {modelPanel} from '../monitor/overview.js';
import {modelSymbol} from './model-library.js';

// A single long-lived model host survives changes to the task, tab, theme and
// workspace revision. Discard pending loads whenever the authorized object changes.
export function createStationModel(onPart){
  let active;
  function clear(){
    const old=active;
    active=null;
    old?.view?.dispose();
    old?.host.remove();
  }
  function fallback(item){
    if(item!==active)return;
    const {host,station}=item;
    item.view?.dispose();
    item.view=null;item.part=null;
    host.innerHTML=`<div class="monitor-model-fallback eq-unavailable">${modelSymbol(station.type)}<b>${esc(station.code)}</b>
      <span>三维视图暂不可用，仍可查阅业务记录。</span>
      <button type="button" class="ui-secondary">${icon('reset')}重试加载</button></div>`;
    host.querySelector('button').onclick=()=>load(item);
    controls(item);
  }
  function controls(item){
    const {host,station,part,view}=item;
    const center=host.closest('.monitor-center');
    if(!center)return;
    if(item.failedCustom&&center.querySelector('.eq-model-tag').textContent==='资源库模型'){
      center.outerHTML=modelPanel({kind:station.type},{readOnly:true,phase:'内置外观 · 原模型不可用'});
      item.panel.querySelector('.monitor-stage-slot').replaceChildren(host);
      return controls(item);
    }
    const info=center.querySelector('#monitor-part-info');
    const notes={spindle:(station.type==='lathe'?'卡盘':'主轴')+' · 转速与负载',
      table:(station.type==='lathe'?'刀塔':'工作台')+' · 进给速度',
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
    if(action==='monitor-part'&&!item.appearance&&item.station.type!=='qc'){
      item.part=id;view.selectPart(id);controls(item);
      onPart(id);
      return;
    }
    item.part=null;
    view.selectPart(null);
    if(action==='monitor-part-focus'&&part){
      item.mode=part==='panel'?'panel':'inside';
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
      if(model?.fileId){
        const {loadAppearance}=await import('./display-glb.js');
        if(item!==active)return;
        try{
          appearance=await loadAppearance(person,{fileId:model.fileId,modelWidth:model.width,modelDepth:model.depth});
        }catch{/* An unavailable original must never block the station's business data. */}
        if(item!==active){
          if(appearance)(await import('../workshop-graphics.js')).disposeParts(appearance);
          return;
        }
      }
      host.replaceChildren();
      item.appearance=!!appearance;
      item.failedCustom=!!model?.fileId&&!appearance;
      item.zoomed=null;
      item.view=mountMonitorModel(host,{id:station.code,kind:station.type},
        part=>click('monitor-part',part),()=>fallback(item),{appearance});
      host.querySelector('canvas').setAttribute('aria-label',station.code+' · 三维模型，可拖动旋转和缩放');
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
