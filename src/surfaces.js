import {icon} from './components/icons.js';
export {icon};

export function panelHeader(title, type, action='close',reference='') {
  return `<header class="panel-head">
    <h2>${icon(type==='order'?'clipboard':type)}${title}</h2>${reference?`<span class="panel-reference">${reference}</span>`:''}
    <button type="button" class="panel-close" data-action="${action}" aria-label="关闭${title}">${icon('close')}${action==='close-editor'?'':`<span class="panel-back">${icon('forward')}返回</span>`}</button>
  </header>`;
}

export function editorActions(submit, draft=false) {
  return `<p role="alert" id="edit-error"></p><footer class="panel-foot">
    <button type="button" class="ui-secondary" data-action="close-editor">取消</button>
    <button type="submit" class="ui-primary" ${draft?'value="register"':''}>${submit}</button>
    ${draft?'<button type="submit" class="ui-secondary" value="draft">保存草稿</button>':''}
  </footer>`;
}

// Compare on dismissal so reverting a change, removing an added row, etc. needs no prompt.
function formSnapshot(form) {
  return JSON.stringify([...new FormData(form)], (_, value) =>
    value instanceof File ? (value.name ? [value.name, value.size, value.lastModified] : null) : value);
}

export function mountSurfaces(app) {
  app.insertAdjacentHTML('beforeend', `
    <dialog id="edit-dialog" class="ui-dialog"></dialog>
    <dialog id="discard-dialog" class="ui-dialog" aria-labelledby="discard-title" aria-describedby="discard-message">
      <form method="dialog">
        <div class="dialog-body">
          <h2 id="discard-title">${icon('warning')}放弃未保存的修改？</h2>
          <p id="discard-message"></p>
        </div>
        <footer class="panel-foot">
          <button value="keep" class="ui-secondary" autofocus>继续编辑</button>
          <button value="discard" class="ui-danger">放弃修改</button>
        </footer>
      </form>
    </dialog>
    <dialog id="action-dialog" class="ui-dialog" aria-labelledby="action-title" aria-describedby="action-message">
      <form method="dialog">
        <div class="dialog-body">
          <h2 id="action-title"></h2><p id="action-message"></p>
        </div>
        <footer class="panel-foot">
          <button value="cancel" class="ui-secondary" autofocus>取消</button>
          <button value="confirm" class="ui-primary"></button>
        </footer>
      </form>
    </dialog>
    <div class="app-notice" role="status" aria-live="polite" hidden></div>`);
  const editor=app.querySelector('#edit-dialog');
  const confirm=app.querySelector('#discard-dialog');
  const notice=app.querySelector('.app-notice');
  let initial, timer;

  function notify(message, error=false) {
    clearTimeout(timer);
    notice.classList.toggle('is-error',error);
    notice.replaceChildren();
    notice.insertAdjacentHTML('afterbegin',icon(error?'warning':'check'));
    notice.append(message);
    notice.hidden=false;
    timer=setTimeout(()=>{ notice.hidden=true; },error?5500:2600);
  }

  function openEditor(title, type, markup) {
    editor.dataset.type=type;
    editor.setAttribute('aria-label', title);
    editor.innerHTML=panelHeader(title,type,'close-editor')+markup;
    initial=formSnapshot(editor.querySelector('form'));
    const field=editor.querySelector('input:not([readonly],[type=hidden]),select,textarea');
    field?.setAttribute('autofocus','');
    if(!editor.open) editor.showModal();
    else field?.focus({preventScroll:true});
  }

  function closeEditor() {
    editor.close();
    editor.replaceChildren();
    initial=null;
  }

  function confirmDiscard(message, discard) {
    if(confirm.open)return;
    confirm.querySelector('p').textContent=message;
    confirm.returnValue='keep';
    confirm.addEventListener('close',()=>{
      if(confirm.returnValue==='discard') discard();
    },{once:true});
    confirm.showModal();
  }

  const question=app.querySelector('#action-dialog');
  function confirmAction(title,message,label){
    if(question.open)return Promise.resolve(false);
    question.querySelector('h2').textContent=title;
    question.querySelector('p').textContent=message;
    question.querySelector('[value=confirm]').textContent=label;
    question.returnValue='cancel';
    return new Promise(resolve=>{
      question.addEventListener('close',()=>resolve(question.returnValue==='confirm'),{once:true});
      question.showModal();
    });
  }

  function dismiss() {
    if(editor.querySelector('button[type=submit]:disabled')) return;
    if(formSnapshot(editor.querySelector('form'))===initial) closeEditor();
    else confirmDiscard('退出后，本次填写的内容将不会保存。',closeEditor);
  }
  editor.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
  editor.addEventListener('click',event=>{
    if(event.target.closest('[data-action=close-editor]')) dismiss();
  });
  return {openEditor,closeEditor,confirmDiscard,confirmAction,notify,
    get modified(){return editor.open&&formSnapshot(editor.querySelector('form'))!==initial;},
    get modalOpen(){return editor.open||confirm.open||question.open;}};
}
