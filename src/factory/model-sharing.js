import {bar,btn,check,choices,data,fields,formatSize,group,hint,input,items,link,listOptions,lookup,purposes,row,section,select,tag,when} from './ui.js';
import {request,sitePath} from './api.js';

const access=[['query','仅查询'],['download','查询与取件']];
const permission=c=>c.access==='query'?'仅查询':'查询与取件';
const count=(sharing,c)=>Object.values(sharing.grants).filter(list=>list.some(g=>g.clientId===c.id)).length;
const note='仅配置授权范围。外部接口尚未开放，不会向软件发送文件或签发凭据。';
const clientName=c=>c.name+' · '+c.code+' · '+permission(c);
const eligible=m=>m.purpose!=='display'&&m.validation!=='revoked'&&m.fileId;

export function releaseState(d,id){
  return d.modelSharing?.grants[id]?.length?'已发布':'未发布';
}

export function sharingSection(d,m){
  const sharing=d.modelSharing;
  if(!sharing)return '';
  const entries=sharing.grants[m.id]||[];
  const available=sharing.clients.some(c=>c.active);
  return section('shield','软件授权',entries.length?'已发布给 '+entries.length+' 个软件':'未发布',
    entries.map(grant=>{
      const client=lookup(sharing.clients,grant.clientId);
      return group(client.name,grant.actor+' · '+when(grant.at),tag(permission(client)),'');
    }).join('')+hint('仅针对本版。切换内部推荐不会变更授权范围，外部接口尚未开放。')+
    bar(m.active&&m.fileId&&available&&btn('model.publish',entries.length?'管理发布范围':'发布本版',m.id,'shield'),
      available?link('model-preview','取件预演',m.id):link('model-clients','配置软件授权')));
}

function clients(sharing){
  const editor=fields('软件授权','model-clients',hint(note)+
    `<div class="fx-wide rs-client-list">${sharing.clients.map(c=>group(c.name,c.code+' · '+permission(c)+' · '+count(sharing,c)+' 个版本',
      tag(c.active?'已启用':'已停用',c.active?'ok':'neutral'),bar(link('model.client','编辑授权',c.id)))).join('')||
      hint('尚未登记软件。请登记接入方，再到工程模型中按版本选择发布范围。')}</div>`,'','登记软件');
  editor.cancel='关闭';
  editor.symbol='shield';
  if(sharing.clients.some(c=>c.active))editor.extraActions=btn('model-preview','取件预演');
  return editor;
}

function clientForm(sharing,id){
  const client=lookup(sharing.clients,id);
  const granted=client?count(sharing,client):0;
  const editor=fields(client?'编辑软件授权':'登记软件','model.client',
    input('code','软件编号 *',client?.code,'text','required maxlength="40" pattern=".*\\S.*" '+(client?'readonly':'placeholder="如 CAM-01"'))+
    input('name','软件名称 *',client?.name,'text','required maxlength="120" pattern=".*\\S.*"')+
    select('access','允许操作 *',access,client?.access||'query')+
    select('active','授权状态 *',[['yes','启用'],['no','停用']],client?.active===false?'no':'yes')+
    (granted?`<label class="fx-check fx-wide rs-clear" hidden><input type="checkbox" name="clear">
      确认清除对该软件已发布的 ${granted} 个版本。恢复或提升权限后需要重新发布。</label>`:'')+
    hint('登记后默认无法访问任何模型。停用或由仅查询升级为可取件时，将清除该软件原有授权。')+hint(note),
    id,'保存授权',form=>{
      const {code,name,access,active}=data(form);
      return {code,name,access,active:active==='yes'};
    });
  editor.previous=['model-clients',''];
  if(granted)editor.bind=form=>{
    const warning=form.querySelector('.rs-clear'),approval=warning.querySelector('input');
    const update=()=>{
      const {active,access}=data(form);
      const clear=active==='no'||client.access==='query'&&access==='download';
      warning.hidden=!clear;approval.required=clear;approval.checked=false;
    };
    for(const field of ['active','access'])form.elements.namedItem(field).addEventListener('change',update);
    update();
  };
  return editor;
}

function publish(d,id){
  const {clients,grants}=d.modelSharing;
  const spec=d.resources.find(r=>r.active&&r.models.some(m=>m.id===id&&eligible(m)));
  if(!spec)throw Error('当前版本不可发布，请刷新工程模型。');
  const m=lookup(spec.models,id),before=grants[id]||[];
  const editor=fields('发布范围 · '+m.version,'model.publish',
    `<div class="fx-item fx-wide">${row('归属规格',spec.code+' · '+spec.name)}${row('原件',m.fileName)}
      ${row('用途 / 环境',purposes[m.purpose]+' / '+m.target)}${row('文件授权',m.license)}</div>`+
    choices('允许访问本版的软件',clients.filter(c=>c.active).map(c=>check('clientIds',clientName(c),c.id,
      before.some(g=>g.clientId===c.id))).join(''))+
    `<label class="fx-check fx-wide" data-license><input type="checkbox" name="confirmed" required>
      已核对原件授权范围，允许所选软件按上述权限访问此版本</label>`+
    hint('仅更改本版，不会发布其他版本或三维外观。取消所有勾选后可暂停发布。')+hint(note),
    id,'保存发布范围',form=>{
      const fields=new FormData(form);
      return {clientIds:fields.getAll('clientIds'),confirmed:fields.has('confirmed')};
    });
  editor.bind=form=>{
    const approval=form.elements.namedItem('confirmed'),save=form.querySelector('button[type=submit]');
    const changed=()=>{
      const ids=new FormData(form).getAll('clientIds');
      approval.required=!!ids.length;approval.checked=false;
      form.querySelector('[data-license]').hidden=!ids.length;
      save.disabled=before.length===ids.length&&before.every(g=>ids.includes(g.clientId));
      save.textContent=ids.length?'保存发布范围':'暂停发布';
    };
    form.querySelectorAll('[name=clientIds]').forEach(c=>c.addEventListener('change',changed));
    changed();
  };
  editor.extraActions=before.length?btn('release-none','取消全部勾选'):'';
  return editor;
}

function preview({d,p},id){
  const specs=d.resources.filter(r=>r.active&&r.models.some(eligible));
  const selected=specs.find(r=>r.models.some(m=>m.id===id));
  const clients=d.modelSharing.clients.filter(c=>c.active);
  const assigned=d.modelSharing.grants[id]?.[0]?.clientId;
  const editor=fields('软件取件预演','model-preview',
    hint('按当前发布范围核对指定版本，仅供内部预演。外部接口尚未开放，不传输文件。')+
    select('clientId','接入软件',items(clients,clientName),assigned,true)+
    select('spec','资源规格',items(specs),selected?.id,true)+
    select('version','指定版本',[],null,true)+
    '<div class="fx-wide fx-item rs-preview-result" role="status"></div>','','完成');
  editor.symbol='shield';editor.readOnly=true;
  editor.bind=form=>{
    const value=name=>form.elements.namedItem(name).value;
    const version=form.elements.namedItem('version'),result=form.querySelector('.rs-preview-result');
    let seq=0;
    async function resolve(){
      const requestId=++seq,modelVersionId=value('version'),clientId=value('clientId');
      if(!modelVersionId||!clientId){
        result.textContent=!clientId?'请先登记并启用接入软件。':'暂无可供预演的工程模型。';return;
      }
      result.textContent='正在核对授权范围…';
      try{
        const response=await request(sitePath(p)+'/model-access/preview',{method:'POST',person:p,
          body:{clientId,query:{modelVersionId}}});
        if(requestId!==seq||!form.isConnected)return;
        const entry=response.models[0];
        result.innerHTML=entry?`<div class="fx-pair"><b>预计返回</b>${tag(entry.canDownload?'允许取件':'仅查询','ok')}</div>`+
          row('版本标识',entry.modelVersionId)+row('规格编号',entry.resourceCode)+
          row('用途 / 环境',purposes[entry.purpose]+' / '+entry.target)+row('原件',entry.fileName+' · '+entry.version)+
          row('大小 / 单位',formatSize(entry.size)+' / '+entry.unit)+
          `<details class="fx-history"><summary>SHA-256 校验值</summary>${hint(entry.sha256)}</details>`:
          tag('不可访问','warn')+hint('该软件未获此版本授权，查询无结果，也无法取件。');
      }catch(error){if(seq===requestId)result.textContent=error.message||'核对失败，请重试。';}
    }
    function changeSpec(){
      const spec=lookup(specs,value('spec'));
      const versions=(spec?.models||[]).filter(eligible);
      version.innerHTML=listOptions(items(versions,m=>m.version+' · '+purposes[m.purpose]+' · '+m.target+(m.preferred?' · 推荐':'')),id);
      resolve();
    }
    form.addEventListener('change',event=>event.target.name==='spec'?changeSpec():resolve());
    changeSpec();
  };
  return editor;
}

export function sharingForm(ctx,kind,id){
  const sharing=ctx.d.modelSharing;
  if(!sharing)throw Error('需要全厂管理权限才能维护软件授权。');
  if(kind==='model-clients')return clients(sharing);
  if(kind==='model.client')return clientForm(sharing,id);
  if(kind==='model.publish')return publish(ctx.d,id);
  if(kind==='model-preview')return preview(ctx,id);
}
