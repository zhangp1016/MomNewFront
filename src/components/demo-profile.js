import {pilot} from '../services/local-store.js';
import {allowed,demoProfiles,commandRights,formRights} from '../services/access.js';
import {icon,editorActions} from '../surfaces.js';

export function roleEditor(profile,canPreview){
  return `<form id="demo-role">
    <div class="dialog-body">
      <p class="role-intro">${pilot?'液压阀块 · 独立演示空间':'本机演示数据'} · 角色仅在本页生效，刷新恢复协同演示。</p>
      <div class="role-choices">${demoProfiles.map(person=>`<label>
        <input type="radio" name="profile" value="${person.id}" ${profile.id===person.id?'checked':''}>
        <span><b>${person.label}</b><small>${person.description}</small></span>
      </label>`).join('')}</div>
      <div class="source-links">
        ${pilot?`<a class="source-link" href="?source=demo">${icon('undo')}返回普通演示</a>`:''}
        ${pilot==='valve-ready'?`<a class="source-link" href="?source=demo&case=valve">从收图开始演练</a>`:
          `<a class="source-link" href="?source=demo&case=valve-ready">${icon('layers')}液压阀块 · 换版与资源追溯示例</a>`}
      </div>
      ${canPreview?`<div class="source-links">
        ${import.meta.env.DEV?`<a class="source-link" href="?source=sample">${icon('clipboard')}查看只读接口样例</a>`:''}
        <a class="source-link" href="?source=api">${icon('forward')}连接只读接口</a></div>`:
        '<p class="role-intro">离线包仅提供本机演示数据。</p>'}
    </div>${editorActions('应用角色')}
  </form>`;
}

// All screens use delegated actions. Keep newly mounted forms in step with
// the active role. Commands are also checked before each persistence call.
export function roleControls(root){
  const trigger=root.querySelector('[data-action="demo-role"]');
  let restricted='';
  function apply(area){
    const mark=field=>{
      if(field.hasAttribute('data-role-restricted'))return;
      field.dataset.roleRestricted=field.title;
      field.title='当前演示角色仅可查看，请切换到有权限的角色';
      if(field.matches('input,textarea,select')){
        if(!field.disabled){field.disabled=true;field.dataset.roleLocked='';}
      }else field.setAttribute('aria-disabled','true');
    };
    if(area.matches(restricted))mark(area);
    area.querySelectorAll(restricted).forEach(mark);
  }
  const watcher=new MutationObserver(records=>{
    for(const record of records)for(const node of record.addedNodes){
      if(node.nodeType===1&&node.isConnected)apply(node);
    }
  });
  return person=>{
    watcher.disconnect();
    trigger.title='演示角色与数据源 · '+person.label;
    trigger.setAttribute('aria-label',trigger.title);
    trigger.querySelector('span').textContent=person.id==='all'?'演示':person.label;
    trigger.classList.toggle('restricted-role',person.id!=='all');
    root.querySelectorAll('[data-role-restricted]').forEach(field=>{
      field.title=field.dataset.roleRestricted;
      delete field.dataset.roleRestricted;
      field.removeAttribute('aria-disabled');
      if(field.hasAttribute('data-role-locked')){field.disabled=false;delete field.dataset.roleLocked;}
    });
    const rules=Object.entries(commandRights).filter(([,right])=>!allowed(person,right))
      .map(([action])=>'[data-action="'+action+'"]');
    for(const [selector,right] of formRights)if(!allowed(person,right)){
      rules.push(':is('+selector+') :is(input,select,textarea,button[type="submit"])');
    }
    if(!allowed(person,'orders.plan'))rules.push('[data-item-plan],[data-item-version],#version-choice');
    if(!allowed(person,'versions.review'))rules.push('#review-note');
    restricted=rules.join(',');
    if(restricted){
      apply(root);
      watcher.observe(root,{subtree:true,childList:true});
    }
  };
}
