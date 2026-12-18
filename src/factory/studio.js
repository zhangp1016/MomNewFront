import {esc,icon,lookup} from './ui.js';
import {activeAreas,canInArea} from './areas.js';
import {buildPlan,canDesign,deviceKind,draftPlan,freePosition,modelOf,newElement,planCommand,point,problems,restorePlan,roomPlan,round} from './floor-plan.js';
import {inspector,palette,tool,toolbar,viewportTools} from './studio-panels.js';
import {binding} from './station-data.js';
import {installationStatus} from './installation.js';
import {planMap} from './workshop.js';

const narrow=()=>matchMedia('(max-width: 960px)').matches;
const transferType='application/x-minimom-model';

// Keep the panel containers stable so Three.js can frame the usable viewport.
export function createStudio({ctx,scene,onStart,onExit,onCancel,onSave,onArea,onMaintain,toast}){
  const root=document.createElement('section');
  root.className='fx-studio';root.hidden=true;
  root.setAttribute('aria-label','车间布局');
  root.innerHTML=`<header id="studio-bar" class="st-bar"></header>
    <div id="model-library" class="st-panel"></div><div id="layout-editor" class="st-panel"></div>
    <div class="st-map"></div><div id="studio-footer"><div class="st-notice" role="status"></div>
    <div class="st-footer"></div></div>
    <dialog class="st-dialog" aria-label="处理未保存的修改"><form method="dialog">
      <header>${icon('warning')}<h2>布局尚未保存</h2></header>
      <p></p>
      <footer><button class="ui-secondary" value="stay" autofocus>继续编辑</button><button class="ui-secondary" value="discard">放弃修改</button>
      <button class="ui-primary" value="save">保存并切换</button></footer>
    </form></dialog>`;
  document.body.append(root);
  const $=sel=>root.querySelector(sel);
  const head=$('.st-bar'),library=$('#model-library'),side=$('#layout-editor'),map=$('.st-map'),footer=$('.st-footer');
  const world=document.querySelector('#world'),dialog=$('dialog');
  let state=null,saving=false,retry,drag;
  const d=()=>ctx().d;
  const selected=()=>state.plan.items.find(i=>i.key===state.selected)||state.inactive.find(i=>i.key===state.selected);
  const action=fn=>{try{fn();}catch(error){toast(error.message,true);}};
  function move(id,x,z,exact=false){
    change(next=>Object.assign(next.items.find(i=>i.key===id),point(next,x,z,!exact&&state.snap)));
  }
  function fallback(){
    if(!state)return;
    state.camera='plan';state.pan=false;
    draw();toast('当前环境无法显示三维，已切换到平面图。');
  }
  function select(key){
    if(saving||!state||state.preview)return false;
    state.selected=key;state.historyOpen=false;
    root.dataset.right='';
    if(narrow())root.dataset.pane=state.editing?'':'inspect';
    draw();
    return true;
  }
  function start(areaId,focus='',camera='',editing=false){
    const draft=draftPlan(buildPlan(d(),areaId));
    const items=draft.value.items;
    const inactive=d().stations.filter(s=>s.areaId===areaId&&!s.active).map(s=>({...s,stationId:s.id,key:s.id,device:true,inactive:true}));
    const editable=canDesign(ctx(),areaId);
    editing=editing&&editable;
    retry=drag=null;
    if(state?.areaId!==areaId){root.dataset.left=root.dataset.right='';}
    state={areaId,revision:d().revision,draft,get plan(){return draft.value;},inactive,editable,editing,can:right=>canInArea(ctx(),areaId,right),
      selected:[...items,...inactive].find(i=>i.key===focus)?.key||'',tab:editing&&!items.length&&!inactive.length?'models':'items',
      camera:scene.failed()?'plan':camera||'angle',reset:1,pan:false,snap:state?.snap??true,
      search:'',historyOpen:false,move,select,fallback};
    document.body.dataset.editing='true';
    document.body.dataset.page='workshop';
    root.hidden=false;root.dataset.pane=narrow()&&state.selected&&!editing?'inspect':'';
    onStart();
    draw();
    head.querySelector('.st-left button').focus({preventScroll:true});
  }
  function open(id=''){
    const areas=activeAreas(d());
    const area=lookup(areas,lookup(d().stations,id)?.areaId)?.id||ctx().sceneArea||areas[0]?.id;
    if(!roomPlan(d(),area))return toast('暂无可查看的车间布局，请核对车间授权。',true);
    start(area,id,ctx().s.view==='workshop'&&ctx().s.plan?'plan':'');
  }
  // Polling must not re-create the scene or interrupt an in-progress coordinate edit.
  function paintSignals(){
    if(!state)return;
    // The scene controller reuses unchanged layout geometry and camera position.
    if(state.camera!=='plan')scene.sync(ctx(),state);
    const target=side.querySelector('[data-install-status]'),item=selected();
    if(!target||!item?.stationId)return;
    const station=lookup(d().stations,item.stationId);
    target.outerHTML=installationStatus(d(),station,binding(d(),station.id).asset,item.placed);
  }
  function reload(){
    if(!state||state.draft.dirty)return;
    if(!roomPlan(d(),state.areaId))return exit();
    start(state.areaId,state.selected,state.camera,state.editing);
  }
  function exit(){
    const area=state.areaId;
    state=null;retry=null;drag=null;
    root.hidden=true;delete document.body.dataset.editing;
    head.replaceChildren();side.replaceChildren();library.replaceChildren();map.replaceChildren();
    onExit(area);
  }
  function discard(fn,target=''){
    if(!state.draft.dirty)return fn();
    dialog.returnValue='';
    dialog.querySelector('p').textContent=target?'切换到「'+target+'」前，请处理当前车间的修改。':'放弃本次修改并返回布局浏览？已保存的布局保持不变。';
    const confirm=dialog.querySelector('[value=save]');
    confirm.hidden=!target;confirm.disabled=!!state.errors.size;
    dialog.classList.add('fx-modal');
    dialog.onclose=async()=>{
      dialog.classList.remove('fx-modal');
      if(!state)return;
      if(dialog.returnValue==='discard'||(dialog.returnValue==='save'&&await save()))fn();
    };
    dialog.showModal();
  }
  async function switchRoom(target,editing){
    const before=state.areaId;
    saving=root.inert=world.inert=true;
    root.setAttribute('aria-busy','true');
    try{
      await onArea(target);
      if(!state)return;
      start(target,'',state.camera,editing);
      if(editing&&!state.editable)toast('此车间仅可浏览，已退出编辑。');
    }catch(error){
      if(state&&state.areaId===before)draw();
      toast('无法切换车间。'+error.message,true);
    }finally{
      saving=root.inert=world.inert=false;
      root.removeAttribute('aria-busy');
    }
  }
  function change(fn,selectKey){
    if(saving||!state.editing)return;
    state.draft.change(fn);
    if(selectKey!==undefined)state.selected=selectKey;
    state.historyOpen=false;
    draw();
  }
  function modify(fn){
    if(selected()?.placed)change(plan=>fn(plan.items.find(i=>i.key===state.selected),plan));
  }
  function draw(keepFields=false){
    if(!state)return;
    const payload=d(),{plan,draft,camera}=state;
    root.dataset.preview=!!state.preview;
    root.dataset.mode=state.editing?'edit':'browse';
    if(!selected()||state.editing&&!selected()?.placed&&!selected()?.inactive)state.selected='';
    state.errors=state.editing?problems(payload,plan):new Map();
    const prev=library.querySelector('.st-list')?.scrollTop||0;
    const prevSide=state.selected===side.dataset.key?side.querySelector('.st-inner')?.scrollTop||0:0;
    side.dataset.key=state.selected;
    head.innerHTML=toolbar(state,activeAreas(payload));
    library.innerHTML=palette(payload,state);
    library.querySelector('.st-list').scrollTop=prev;
    if(!keepFields){
      side.innerHTML=inspector(payload,state);
      side.querySelector('.st-inner').scrollTop=prevSide;
    }else if(selected()){
      // Keep the current input and its siblings mounted so typing, Tab and click-to-save work.
      const scratch=document.createElement('div');
      scratch.innerHTML=inspector(payload,state);
      side.querySelector('.st-validation').replaceWith(scratch.querySelector('.st-validation'));
      side.querySelector('.st-preview b').textContent=selected().code||selected().name;
      side.querySelectorAll('.st-maintain button,.st-install button').forEach(b=>{b.disabled=draft.dirty;});
      const locked=side.querySelector('[data-install-locked]');
      if(locked)locked.hidden=!draft.dirty;
    }
    map.hidden=camera!=='plan';
    map.inert=!!state.preview;
    map.innerHTML=map.hidden?'':state.preview?planMap(payload,plan,''):planMap(payload,plan,state.selected,state.errors,true);
    footer.innerHTML=state.preview?viewportTools(state,scene.failed()):tool('palette','元素','layers','class="st-mobile"')+viewportTools(state,scene.failed())+
      tool('inspect',selected()?'属性':state.editing?'设置':'概况','sliders','class="st-mobile"');
    const note=$('.st-notice');
    note.hidden=!!state.preview||!state.editing;
    const first=state.errors.has(state.selected)?state.selected:state.errors.keys().next().value;
    const item=plan.items.find(i=>i.key===first);
    note.dataset.invalid=!!first;
    note.innerHTML=first?`<button type="button" data-pick="${first}">${icon('warning')}${esc(item.code||item.name)} · ${esc(state.errors.get(first))} (${state.errors.size})</button>`:
      `<span>${plan.room.width} × ${plan.room.depth} m</span> <span>${state.snap?'0.5 m 吸附':'0.1 m 微调'}</span>`+
      (selected()?.placed?`<span>${esc(selected().code||selected().name)} · ${selected().x}, ${selected().z} · ${selected().angle}°</span>`:'');
    root.dataset.modified=draft.dirty;
    scene.sync(ctx(),state);
  }

  function place(item,where,reuse=false){
    const pos=where?point(state.plan,...where,state.snap):freePosition(d(),state.plan,item);
    if(!pos)return toast('没有足够的空位，请调整车间尺寸或手动拖放。',true);
    change(next=>{
      const target=reuse?next.items.find(i=>i.key===item.key):item;
      if(!reuse)next.items.push(target);
      Object.assign(target,pos,{placed:true});
    },item.key);
    root.dataset.pane='';
    if(reuse){state.tab='items';draw();}
  }
  function add(modelId,where,source){
    const model=modelOf(d(),modelId);
    if(!model?.active)return;
    const device=deviceKind(model.type);
    if(state.plan.items.filter(i=>i.device===device).length>=(device?200:150))
      return toast('已达当前车间元素数量上限。',true);
    place(newElement(d(),state.plan,model,crypto.randomUUID(),source,state.areaId),where);
  }
  function pick(key,where){
    if(!state.editing||state.inactive.some(i=>i.key===key))return select(key);
    const i=state.plan.items.find(entry=>entry.key===key);
    if(!i)return;
    if(!i.placed)return place(i,where,true);
    if(where)return move(key,...where);
    select(key);
  }
  function restore(revision){
    const snapshot=roomPlan(d(),state.areaId).history.find(h=>h.revision===Number(revision));
    const {plan:next,pending,skipped}=restorePlan(d(),state.areaId,snapshot.plan);
    state.tab='items';state.search='';
    change(draft=>Object.assign(draft,next),'');
    root.dataset.pane='';
    toast(['已载入修订 #'+revision,pending&&pending+' 个后增工位待摆放',skipped&&'跳过 '+skipped+' 个已停用工位','保存前可撤销'].filter(Boolean).join('，')+'。');
  }
  async function save(){
    if(!state||saving||!state.draft.dirty)return;
    if(state.errors.size)return toast('请先处理标红的布局问题。',true);
    const command=planCommand(state.areaId,state.plan);
    const token=JSON.stringify(command);
    if(retry?.token!==token)retry={token,id:crypto.randomUUID()};
    saving=true;root.inert=true;world.inert=true;
    const saveButton=head.querySelector('[data-tool=save]');
    saveButton.disabled=true;saveButton.textContent='保存中…';
    try{
      const saved=await onSave(command,state.revision,retry.id);
      if(!state)return;
      const item=selected();
      const focus=item?.device?d().stations.find(s=>s.code===item.code&&s.areaId===state.areaId)?.id:item?.key;
      start(state.areaId,focus,state.camera);
      toast('布局已保存 · 修订 '+saved.revision);
      return true;
    }catch(error){
      draw();
      toast(error.code==='revision_conflict'?'工位、布局或模型已变更。草稿仍在，取消编辑后可刷新数据。':error.message,true);
    }finally{
      saving=false;root.inert=false;world.inert=false;
    }
  }
  function run(key,el){
    const item=selected();
    if(key==='edit'&&state.editable){
      start(state.areaId,state.selected,state.camera,true);
      if(item&&!item.inactive&&!item.placed)toast('从左侧待摆放清单点选工位，或拖到指定位置。');
      return;
    }
    if(key==='cancel')return discard(()=>{
      start(state.areaId,state.selected,state.camera);
      onCancel();
    });
    if(['station.save','station.assign','binding'].includes(key)){
      const allowed=key==='binding'?state.can('assets.edit')&&state.can('resources.read')&&!item?.inactive:state.editing;
      if(allowed&&item?.stationId&&!state.draft.dirty&&!state.preview)return onMaintain(key,item.stationId);
      return;
    }
    if(key==='preview'){
      if(state.preview){
        state.camera=scene.failed()?'plan':state.preview.camera;
        state.pan=state.preview.pan&&!scene.failed();
        state.preview=null;
      }else{
        state.preview={camera:state.camera,pan:state.pan};
        state.camera=scene.failed()?'plan':'angle';
        state.pan=false;
        root.dataset.pane='';
      }
      state.reset++;draw();head.querySelector('[data-tool=preview]').focus({preventScroll:true});
      return;
    }
    if(key==='save')return save();
    if(key==='exit')return exit();
    if(key==='fold'){
      if(narrow())root.dataset.pane='';
      else root.dataset.left='off';
      return;
    }
    if(key==='palette'||key==='inspect'){
      if(narrow())root.dataset.pane=root.dataset.pane===key?'':key;
      else root.dataset[key==='palette'?'left':'right']='';
      return;
    }
    if(key==='clear'){
      if(!item&&!state.historyOpen){
        if(narrow())root.dataset.pane='';
        else root.dataset.right='off';
        return;
      }
      state.selected='';state.historyOpen=false;
    }
    if(key==='models'||key==='items'){state.tab=key;state.search='';root.dataset.right='';}
    if(key==='history'){state.historyOpen=!state.historyOpen;root.dataset.right='';if(narrow())root.dataset.pane='inspect';}
    if(key==='restore')return restore(el.dataset.revision);
    if(key==='remove'&&item?.placed){
      change(plan=>{
        if(item.stationId)plan.items.find(i=>i.key===item.key).placed=false;
        else plan.items=plan.items.filter(i=>i.key!==item.key);
      },'');
      root.dataset.pane='';
      return;
    }
    if(key==='copy'&&item?.placed)return add(item.modelId,null,item);
    if(key==='left'||key==='right')return modify(i=>{i.angle=(i.angle+(key==='left'?15:-15))%360;});
    if(key==='free'&&item)return place(item,null,true);
    if(key==='wall')return change(({room})=>{
      const side=el.dataset.side;
      room.walls=room.walls.includes(side)?room.walls.filter(w=>w!==side):[...room.walls,side];
    });
    if(['top','angle','plan'].includes(key)){state.camera=key;state.pan=false;state.reset++;}
    if(key==='reset'){state.pan=false;state.reset++;if(!state.editing)state.selected='';}
    if(key==='pan')state.pan=!state.pan;
    if(key==='snap')state.snap=!state.snap;
    if(key==='undo'||key==='redo'){state.draft[key]();state.historyOpen=false;}
    draw();
  }

  root.addEventListener('click',event=>{
    if(!state||saving)return;
    const el=event.target.closest('[data-tool],[data-pick],[data-model-key]');
    if(!el)return;
    const {tool:key,pick:id,modelKey}=el.dataset;
    action(()=>key?run(key,el):modelKey?add(modelKey):pick(id));
  });
  function updateField(el,typing=false){
    const key=el.dataset.field;
    if(!key||!state?.editing||saving)return;
    if(!el.checkValidity()||!el.value.trim()){
      head.querySelector('[data-tool=save]').disabled=true;
      el.setAttribute('aria-invalid','true');
      return;
    }
    el.removeAttribute('aria-invalid');
    const value=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value.trim();
    state.draft.change(next=>{
      const obj=['width','depth','markings'].includes(key)?next.room:next.items.find(i=>i.key===state.selected);
      obj[key]=value;
    },typing?el:null);
    draw(typing);
  }
  const typed='input[data-field]:not([type=checkbox])';
  root.addEventListener('input',e=>{
    if(e.isComposing)return;
    if(e.target.matches(typed))return updateField(e.target,true);
    if(!e.target.matches('[data-studio-search]'))return;
    state.search=e.target.value;
    const scratch=document.createElement('div');scratch.innerHTML=palette(d(),state);
    library.querySelector('.st-list').replaceWith(scratch.querySelector('.st-list'));
  });
  root.addEventListener('focusout',e=>{
    const el=e.target;
    if(!state||!el.matches(typed))return;
    state.draft.endGroup();
    if(!el.hasAttribute('aria-invalid'))return;
    const key=el.dataset.field;
    el.value=(selected()||state.plan.room)[key];
    el.removeAttribute('aria-invalid');
    head.querySelector('[data-tool=save]').disabled=!state.draft.dirty||!!state.errors.size;
    toast('已恢复上次有效值'+(el.max?'，范围 '+el.min+' 至 '+el.max:'')+'。',true);
  });
  root.addEventListener('change',e=>{
    const el=e.target;
    if(el.matches('[data-studio-area]')){
      const target=el.value;
      el.value=state.areaId;
      if(target===state.areaId||saving)return;
      const editing=state.editing;
      return discard(()=>switchRoom(target,editing),lookup(activeAreas(d()),target).name);
    }
    if(!el.matches(typed))updateField(el);
  });
  root.addEventListener('dragstart',e=>{
    const el=e.target.closest('[draggable=true]');
    if(!el||!state?.editing)return;
    e.dataTransfer.effectAllowed='copy';
    e.dataTransfer.setData(transferType,JSON.stringify(el.dataset));
  });
  function locationFor(e){
    if(state.camera!=='plan')return scene.groundPoint(e);
    const rect=$('.fx-floor')?.getBoundingClientRect();
    if(!rect?.width||!rect.height)return;
    const room=state.plan.room;
    return [((e.clientX-rect.left)/rect.width-.5)*room.width,((e.clientY-rect.top)/rect.height-.5)*room.depth];
  }
  for(const target of [world,map]){
    target.addEventListener('dragover',e=>{
      if(!state?.editing||state.preview||saving||!e.dataTransfer.types.includes(transferType))return;
      e.preventDefault();e.dataTransfer.dropEffect='copy';
    });
    target.addEventListener('drop',e=>{
      if(!state?.editing||state.preview||saving||!e.dataTransfer.types.includes(transferType))return;
      e.preventDefault();
      const xy=locationFor(e);
      if(!xy)return;
      action(()=>{
        const payload=JSON.parse(e.dataTransfer.getData(transferType));
        if(payload.modelKey)add(payload.modelKey,xy);else pick(payload.pick,xy);
      });
    });
  }
  map.addEventListener('pointerdown',e=>{
    const el=e.target.closest('[data-pick]');
    if(!state?.editing||!el||e.button!==0||saving)return;
    const at=locationFor(e),i=state.plan.items.find(i=>i.key===el.dataset.pick);
    if(!at||!i)return;
    map.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,el,item:i,at};e.preventDefault();
  });
  map.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const at=locationFor(e);
    if(!at)return;
    const {item,el}=drag,room=state.plan.room;
    const pos=point(state.plan,item.x+at[0]-drag.at[0],item.z+at[1]-drag.at[1],state.snap);
    drag.pos=pos;el.style.left=(pos.x/room.width+.5)*100+'%';el.style.top=(pos.z/room.depth+.5)*100+'%';
  });
  function endDrag(e){
    if(!drag||drag.id!==e.pointerId)return;
    const {pos,item}=drag;drag=null;
    if(e.type==='pointercancel'){draw();return;}
    state.selected=item.key;state.historyOpen=false;
    if(pos)move(item.key,pos.x,pos.z);else draw();
  }
  map.addEventListener('pointerup',endDrag);
  map.addEventListener('pointercancel',endDrag);
  document.addEventListener('keydown',event=>{
    if(!state||saving||event.isComposing||document.querySelector('dialog[open]'))return;
    const key=event.key.toLowerCase(),mod=event.ctrlKey||event.metaKey;
    if(state.preview){
      if(key==='escape')run('preview');
      if(mod&&['s','d'].includes(key))event.preventDefault();
      return;
    }
    if(event.target.matches('input,select,textarea')){
      if(key==='enter'||key==='escape')event.target.blur();
      if(!mod||key!=='s')return;
      event.target.blur();
    }
    if(key==='escape'){
      if(root.dataset.pane)root.dataset.pane='';
      else if(selected()||state.historyOpen)run('clear');
      else run(state.editing?'cancel':'exit');
      return;
    }
    if(!state.editing)return;
    const operation=mod?({z:event.shiftKey?'redo':'undo',y:'redo',s:'save',d:'copy'})[key]:
      ({r:'left',delete:'remove',backspace:'remove'})[key];
    if(operation){event.preventDefault();action(()=>run(operation));return;}
    const offset={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[key];
    const item=selected();
    if(offset&&item?.placed&&!mod){
      event.preventDefault();
      const step=event.shiftKey?1:state.snap?.5:.1;
      move(item.key,round(item.x+step*offset[0]),round(item.z+step*offset[1]),true);
    }
  });
  window.addEventListener('beforeunload',e=>{
    if(state?.draft.dirty){e.preventDefault();e.returnValue='';}
  });
  world.addEventListener('model-fallback',e=>toast(e.detail+' 的展示文件加载失败，已使用内置外观。',true));
  function closeSession(){
    state=drag=retry=null;
    if(dialog.open)dialog.close();
    root.remove();
  }
  return {open,reload,paintSignals,closeSession,get active(){return !!state;},get dirty(){return !!state?.draft.dirty;}};
}
