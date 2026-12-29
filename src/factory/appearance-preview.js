import {esc} from './ui.js';
import {displayName,thumbnail} from './appearance-data.js';
import {deviceKind} from './floor-plan.js';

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
    }else if(!deviceKind(model.type)){
      // Without explicit geometry the monitor renderer builds a machining centre.
      const {facilityAppearance}=await import('../workshop-equipment.js');
      if(stale())return;
      appearance=facilityAppearance(model);
      if(!appearance)throw Error('无法识别辅助设施外观');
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
      const id=appearance?model.code:model.type==='lathe'?'CNC':'VMC';
      view=mountMonitorModel(host,{id,kind:model.type},()=>{},fallback,{appearance});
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
  let current='',host,level,front;
  return (drawer,{d,p})=>{
    const slot=drawer.querySelector('[data-visual]');
    const model=d.sceneModels?.find(m=>m.id===slot?.dataset.visual);
    const controls=drawer.querySelector('[data-visual-controls]');
    if(!slot||!model||!controls&&!model.custom){viewer.clear();host=null;current='';return;}
    const key=JSON.stringify([p.scopeRevision,model.id,model.type,model.shape,model.version,model.width,model.depth,model.front,!!controls]);
    const changed=current!==key||!host;
    if(changed){
      current=key;level='shop';front=false;
      host=document.createElement('div');host.className='rs-canvas';
      host.innerHTML=thumbnail(model,displayName(model));
    }
    slot.replaceChildren(host);
    const mark=()=>{
      for(const button of controls?.querySelectorAll('button')||[]){
        const on=button.dataset.level?button.dataset.level===level:button.dataset.front===String(front);
        button.setAttribute('aria-pressed',String(on));
      }
    };
    const render=()=>{
      const target=host,quality=level;
      viewer.show(target,p,model,quality).then(()=>{
        if(host===target&&quality===level&&front)viewer.angle(true);
      }).catch(()=>{
        if(host===target&&quality===level)target.textContent='当前无法预览该展示文件';
      });
    };
    if(controls){
      controls.onclick=event=>{
        const button=event.target.closest('button');
        if(!button)return;
        if(button.dataset.level&&button.dataset.level!==level){level=button.dataset.level;render();}
        if(button.dataset.front){front=button.dataset.front==='true';viewer.angle(front);}
        mark();
      };
      mark();
    }
    if(changed)render();
  };
}

// The card grid shares one offscreen renderer. Never persist company thumbnails
// or reuse them across sessions, permission changes or model revisions.
export function cardPreviews(){
  let stop,cacheKey,studio;
  const shots=new Map();
  function paint(slot,shot){
    // Several specifications can share one model. Keep the cached bitmap detached.
    const canvas=shot.cloneNode();
    const context=canvas.getContext('2d');
    if(!context)return;
    context.drawImage(shot,0,0);
    slot.replaceChildren(canvas);
  }
  return (main,ctx)=>{
    stop?.();
    const cards=main&&ctx.can('models.read')?main.querySelectorAll('[data-card-model]'):null;
    const scope=ctx?.p.scopeRevision;
    if(!cards?.length||cacheKey!==scope){
      shots.clear();
      studio?.dispose();studio=null;
      cacheKey=scope;
    }
    if(!cards?.length)return;
    // Restore known thumbnails during the DOM update. IntersectionObserver runs
    // after paint and would expose the fallback icon for a frame on every refresh.
    const missing=new Map();
    for(const slot of cards){
      const model=ctx.d.sceneModels.find(m=>m.id===slot.dataset.cardModel);
      if(!model?.active||!model.custom)continue;
      const key=JSON.stringify([model.id,model.version,model.front,model.width,model.depth]);
      const shot=shots.get(key);
      if(shot)paint(slot,shot);
      else missing.set(slot,{key,model});
    }
    if(!missing.size)return;
    const cancel=new AbortController(),{signal}=cancel;
    let queue=Promise.resolve();
    const display=async slot=>{
      if(signal.aborted||!slot.isConnected)return;
      const {key,model}=missing.get(slot);
      let shot=shots.get(key);
      if(!shot){
        const {createCardStudio}=await import('./card-models.js');
        if(signal.aborted)return;
        studio??=createCardStudio();
        shot=await studio.capture(ctx.p,model,signal);
        if(signal.aborted||!shot)return;
        if(shots.size>=24)shots.delete(shots.keys().next().value);
        shots.set(key,shot);
      }
      paint(slot,shot);
    };
    const observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries)if(isIntersecting){
        observer.unobserve(target);
        // On WebGL or file errors keep the accessible card and its fallback icon.
        queue=queue.then(()=>display(target)).catch(()=>{});
      }
    });
    for(const slot of missing.keys())observer.observe(slot);
    stop=()=>{observer.disconnect();cancel.abort();stop=null;};
  };
}
