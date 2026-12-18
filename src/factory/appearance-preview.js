import {esc} from './ui.js';
import {displayName,thumbnail} from './appearance-data.js';

// Only mount a renderer for the active large preview. Every switch cancels stale requests.
export function createPreview(){
  let generation=0,abort,view;
  function clear(){
    generation++;
    abort?.abort();
    view?.dispose();
    view=abort=null;
  }
  async function show(host,person,model,level='shop',file=null){
    clear();
    if(!host||!model)return;
    const ticket=generation;
    abort=new AbortController();
    const {signal}=abort;
    const stale=()=>generation!==ticket||!host.isConnected;
    const [{mountMonitorModel},{disposeParts},{hasPresetShape,presetShape}]=await Promise.all([
      import('../monitor-scene.js'),import('../workshop-graphics.js'),import('../machines/presets.js')
    ]);
    if(stale())return;
    let appearance;
    if(model.custom){
      const {loadAppearance,parseAppearance}=await import('./display-glb.js');
      if(stale())return;
      appearance=file?await parseAppearance(file,model):
        await loadAppearance(person,{...model,modelId:model.id},level,signal);
    }else if(hasPresetShape(model.shape||model.type)){
      appearance=presetShape(model.shape||model.type,'',model.width,model.depth);
    }
    if(stale()){if(appearance)disposeParts(appearance);return;}
    const fallback=()=>{
      if(stale())return;
      view?.dispose();
      view=null;
      host.innerHTML=thumbnail(model)+`<small>${esc(model.custom?'文件已解析，此浏览器无法预览三维。':'当前显示预置缩略图')}</small>`;
    };
    host.replaceChildren();
    try{
      view=mountMonitorModel(host,{id:model.type==='lathe'?'CNC':'VMC',kind:model.type},()=>{},fallback,{appearance});
      const canvas=host.querySelector('canvas');
      canvas.setAttribute('aria-label',displayName(model)+' · 拖动旋转，滚轮缩放');
    }catch{
      if(appearance)disposeParts(appearance);
      fallback();
    }
    return !!view;
  }
  return {show,clear,angle:front=>view?.view(front),get parts(){return view?.parts||[];}};
}

export function drawerPreview(){
  const viewer=createPreview();
  let current='',host;
  return (drawer,{d,p})=>{
    const slot=drawer.querySelector('[data-visual]');
    const model=d.sceneModels?.find(m=>m.id===slot?.dataset.visual);
    if(!slot||!model?.custom){viewer.clear();host=null;current='';return;}
    const key=p.scopeRevision+model.id;
    if(key===current&&host){slot.replaceChildren(host);return;}
    current=key;
    host=document.createElement('div');host.className='rs-canvas';
    slot.replaceChildren(host);
    viewer.show(host,p,model).catch(()=>{
      if(current===key)host.textContent='当前无法预览该展示文件';
    });
  };
}
