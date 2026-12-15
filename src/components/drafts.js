// Track independent inline editors, including unnamed controls and attached files.
export function inlineDrafts(root,selector){
  const baseline=new WeakMap();
  const values=area=>JSON.stringify([...area.querySelectorAll('input,select,textarea')].map(field=>{
    if(field.files)return [...field.files].map(file=>[file.name,file.size,file.lastModified]);
    if(['checkbox','radio'].includes(field.type))return field.checked;
    return field.value;
  }));
  const key=area=>JSON.stringify([area.id,area.className,area.closest('[data-item]')?.dataset.item,
    area.dataset.batch,area.dataset.report,area.dataset.revision,
    area.querySelector('[data-item-plan]')?'plan':area.querySelector('[data-item-version]')?'version':'']);
  const areas=()=>[...root.querySelectorAll(selector)];
  const dirty=area=>baseline.has(area)&&baseline.get(area)!==values(area);
  let scope=null;
  return {
    changed:()=>!root.hidden&&areas().some(dirty),
    edited:control=>Boolean(control&&dirty(control.closest(selector))),
    accept(control){
      const area=control?.closest(selector);
      if(area)baseline.delete(area);
    },
    reset(){
      scope=null;
      // A discarded inline editor can remain mounted under a separate dialog.
      // Restore the original fields without replacing the button that opens it.
      for(const area of areas().filter(dirty)){
        if(area.matches('form'))area.reset();
        else {
          const original=JSON.parse(baseline.get(area));
          area.querySelectorAll('input,select,textarea').forEach((field,index)=>{
            if(field.files)field.value='';
            else if(['checkbox','radio'].includes(field.type))field.checked=original[index];
            else field.value=original[index]??'';
            if(field.matches('[data-item-plan]'))field.dispatchEvent(new Event('input',{bubbles:true}));
          });
        }
        baseline.set(area,values(area));
      }
    },
    refresh(next,html){
      // Keep other unfinished forms when saving one of several inspection records.
      const pending=new Map(scope===next?areas().filter(dirty).map(area=>[key(area),area]):[]);
      scope=next;
      root.innerHTML=html;
      for(const area of areas()){
        const old=pending.get(key(area));
        if(old&&values(area)===baseline.get(old)){
          const details=area.closest('details');
          if(details)details.open=old.closest('details')?.open??false;
          area.replaceWith(old);
        }else baseline.set(area,values(area));
      }
    }
  };
}
