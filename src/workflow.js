import {readProduct,productLabel,resolveProduct,sameProduct} from './product-identity.js';
import { dutyOwner } from './shop-duty.js';
import { orderItems } from './order-items.js';
import { editorActions, icon } from './surfaces.js';
import { dateIndex,sampleDay } from './order-timeline.js';
import { demoProgramText } from './demo-motion.js';
import { machines, orders as seedOrders, assignment } from './data.js';

import { localStore } from './services/local-store.js';
import { validOrders, validVersions } from './services/records.js';
const fileKinds=[['drawing','图纸'],['process','工艺文件'],['program','加工程序附件'],['other','其他附件']];
import {escapeHtml} from './components/html.js';
export {escapeHtml};
export function loadOrders(pilotOrder){
  return localStore.read('orders',()=>pilotOrder?[...sampleOrders(),structuredClone(pilotOrder)]:sampleOrders(),rows=>validOrders(rows)&&!rows.some(r=>seedOrders.some(s=>s.id===r.id)));
}
export function persistOrders(orders){
  localStore.write('orders',orders,'report','layout','versions');
}
const injectedOrders=[
  {id:'MO-0248',code:'BRZ-1001'},
  {id:'MO-0249',code:'VLV-2040'},
  {id:'MO-0250',code:'PLT-3060'}
];
export function filesFor(order){
  if(order.files) return order.files;
  const sample=injectedOrders.find(item=>item.id===order.id);
  if(!sample) return [];
  return [
    {kind:'drawing',name:sample.code+'-图纸说明.txt',version:'A.1',text:'演示图纸说明\n零件：'+order.name+'\n图号：'+sample.code+'\n版本：A.1\n供文件关联演示。'},
    {kind:'process',name:sample.code+'-工艺卡.txt',version:'A.1',text:'演示工艺卡\n'+order.operations.map((op,i)=>(i+1)+'. '+op.name+' / '+(op.machine??'待分配')).join('\n')}
    ,...order.operations.flatMap((op,i)=>op.machine?.startsWith('CNC')?[{kind:'program',...demoProgram(order.id,i),text:demoProgramText(machines.find(m=>m.id===op.machine)?.kind,order.id)}]:[])
  ].map((file,index)=>({...file,id:'sample-'+order.id+'-'+index}));
}
export function downloadFile(file){
  const bytes=file.text??Uint8Array.from(atob(file.content),char=>char.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  const link=document.createElement('a');
  link.href=url;link.download=file.name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function fileRows(files){
  if(!files.length)return '<p class="muted">暂无关联文件</p>';
  return files.map((file,index)=>{
    const symbol=file.kind==='program'?'program':file.kind==='drawing'?'drawing':'order';
    const kind=fileKinds.find(([key])=>key===file.kind)?.[1]??'附件';
    return `<div class="doc-row">${icon(symbol)}
      <div><strong>${escapeHtml(file.name)}</strong><small>${kind} · ${escapeHtml(file.version)}${file.text?' · 演示样例':''}</small></div>
      <button data-action="download" data-id="${index}" aria-label="下载 ${escapeHtml(file.name)}">${icon('download')}下载</button>
    </div>`;
  }).join('');
}
export function renderFiles(order){
  return '<h3>图纸与工艺文件</h3>'+fileRows(filesFor(order));
}
export function demoProgram(orderId,index){
  return {name:orderId+'-OP'+String((index+1)*10).padStart(2,'0')+'.NC',version:'V1.0'};
}
export function operationRow(op={}){
  return `<div class="form-op">
    <div class="form-op-order">
      <strong>工序</strong>
      <button type="button" data-action="move-op-up" aria-label="上移工序">${icon('chevron')}</button>
      <button type="button" data-action="move-op-down" aria-label="下移工序">${icon('chevron')}</button>
      <button type="button" data-action="remove-operation" aria-label="删除此工序">${icon('trash')}</button>
    </div>
    <label>工序名称<input name="operation" required maxlength="40" placeholder="输入工序名称" value="${escapeHtml(op.name)}"></label>
    <label>执行工位<select name="machine" required><option value="">选择执行工位</option>${machines.map(m=>`<option value="${escapeHtml(m.id)}" ${op.machine===m.id?'selected':''}>${escapeHtml(m.id)} · ${escapeHtml(m.name)}${dutyOwner(m.id)?'':'（未分配人员）'}</option>`).join('')}</select></label>
    <label>程序文件名<input name="programName" maxlength="100" placeholder="选填，与附件名称一致" value="${escapeHtml(op.program?.name)}"></label>
    <label>程序版本<input name="programVersion" maxlength="24" placeholder="与文件名同时填写" value="${escapeHtml(op.program?.version)}"></label>
  </div>`;
}
export function processEditor(order){
  const docRows=fileKinds.map(([kind,label])=>{
    const files=(order?.files??[]).map((file,index)=>({file,index})).filter(item=>item.file.kind===kind);
    return `<fieldset><legend>${icon(kind==='drawing'?'drawing':kind==='program'?'program':'file')}${label}</legend>${files.length?`<div class="draft-file-list">${files.map(({file,index})=>`<div><label><input type="checkbox" name="keepFile" value="${index}" checked> ${escapeHtml(file.name)}</label><input name="fileVersion-${index}" aria-label="文件版本" maxlength="24" value="${escapeHtml(file.version)}"></div>`).join('')}</div>`:''}
    <label>上传文件${files.length?'（同名替换）':''}<input type="file" name="${kind}" multiple></label>
    <label>新上传文件版本<input name="attachment-${kind}-version" value="${escapeHtml(files[0]?.file.version??(kind==='program'?'V1.0':'A.1'))}" maxlength="24"></label></fieldset>`;
  }).join('');
  return `<form id="process-editor" data-id="${order?.id??''}"><div class="dialog-body">
  <div class="editor-fields"><label>产品 / 零件<input name="product" required maxlength="80" value="${escapeHtml(order?.name)}" ${order?.name?'readonly':''}></label>
  <label>工艺版本<input name="version" required maxlength="24" value="${escapeHtml(order?.version??'A.1')}"></label></div>
  <h3>${icon('process')}工艺路线</h3><p class="muted">按执行顺序添加工序，并为每道工序指定工位。程序附件使用与工序登记一致的文件名及版本。</p>
  <div id="route-editor">${(order?.operations.length?order.operations:[{}]).map(operationRow).join('')}</div>
  <button type="button" class="workflow-button" data-action="add-operation">${icon('plus')}添加工序</button>
  <h3>${icon('category')}关联资料</h3><p class="muted">本版本附件合计最多 2 MB。</p><div class="attachment-grid">${docRows}</div>
  </div>${editorActions('保存工艺草稿')}</form>`;
}
export function readFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(new Error('读取文件失败，请重新选择。'));
    reader.readAsDataURL(file);
  });
}
export async function processFromForm(form,existing,versions,template=null){
  const fields=new FormData(form);
  if(existing)template=null;
  const names=fields.getAll('operation'), stations=fields.getAll('machine');
  const name=fields.get('product').trim(),version=fields.get('version').trim();
  if(!name||!version) throw new Error('请填写产品及工艺版本。');
  const productId=existing?.productId??template?.productId;
  if(versions.some(v=>v.id!==existing?.id&&sameProduct(v,{name,productId})&&v.version===version)) throw new Error('此产品已存在同版本工艺，请使用新版本号。');
  if(!names.length||names.some((name,i)=>!name.trim()||!machines.some(m=>m.id===stations[i]))) throw new Error('每道工序均须填写名称并指定工位。');
  const programNames=fields.getAll('programName'),programVersions=fields.getAll('programVersion');
  if(names.some((_,i)=>!!programNames[i]?.trim()!==!!programVersions[i]?.trim()))throw new Error('加工程序文件名与版本需同时填写。');
  const operations=names.map((name,i)=>({name:name.trim(),machine:stations[i],state:'待发布',done:0,
    ...(programNames[i]?.trim()?{program:{name:programNames[i].trim(),version:programVersions[i].trim()}}:{})}));
  const groups=fileKinds.map(([kind])=>{
    const uploads=fields.getAll(kind).filter(file=>file.name);
    const source=existing?.files??template?.files??[];
    const keptIndices=new Set(fields.getAll('keepFile'));
    const kept=source.map((file,index)=>({file,index})).filter(({file,index})=>file.kind===kind&&keptIndices.has(String(index))&&!uploads.some(upload=>upload.name===file.name)).map(({file,index})=>({...file,version:String(fields.get('fileVersion-'+index)??file.version).trim()}));
    if(kept.some(file=>!file.version))throw new Error('保留的附件需要有效版本号。');
    return {kind,uploads,kept,version:String(fields.get('attachment-'+kind+'-version')??'').trim()};
  });
  const size=groups.reduce((sum,g)=>sum+g.uploads.reduce((n,f)=>n+f.size,0)+g.kept.reduce((n,f)=>n+(f.size??new TextEncoder().encode(f.text??'').length),0),0);
  if(size>2*1024*1024) throw new Error('此工艺版本的附件合计超过 2 MB。');
  if(groups.some(g=>g.uploads.length&&(!g.version||g.uploads.some(file=>!file.size)))) throw new Error('附件必须有版本号，且文件不能为空。');
  const files=(await Promise.all(groups.map(async g=>[
    ...g.kept.map(file=>({...file})),
    ...await Promise.all(g.uploads.map(async file=>({id:crypto.randomUUID(),kind:g.kind,name:file.name,version:g.version,size:file.size,content:await readFile(file)})))
  ]))).flat();
  return {...existing,productId,sourceVersionId:existing?.sourceVersionId??template?.sourceVersionId,sourceVersion:existing?.sourceVersion??template?.sourceVersion,sourceProduct:existing?.sourceProduct??template?.sourceProduct,id:existing?.id??'PV-'+crypto.randomUUID(),name,version,
    operations,files,lifecycle:'草稿',history:appendHistory(existing,existing?'更新工艺草稿':'新建工艺版本')};
}
export function appendHistory(order,action,note=''){
  return [...(order?.history??[]),{action,note,time:new Date().toLocaleString('zh-CN',{hour12:false})}];
}
export function transition(order,action,note,current){
  const rules={publish:['已登记','已发布','发布生产']};
  const [from,to,label]=rules[action];
  if(order.lifecycle!==from) throw new Error('订单状态已变化，请重新打开详情。');
  
  if(action==='reject'&&!note) throw new Error('请填写退回原因。');
  let operations=order.operations;
  if(action==='publish'){
    if(!order.processVersionId||!operations.length) throw new Error('请先关联已审核发布的工艺版本。');
    const first=operations[0].machine;
    const busy=assignment(first,current);
    if(busy.order&&busy.order.id!==order.id&&busy.operation.state!=='已完成'){
      throw new Error(first+' 正由 '+busy.order.id+' 占用，请先释放该工位。');
    }
    operations=operations.map((op,i)=>({...op,state:i===0?'待领':'待流转'}));
  }
  return {...order,lifecycle:to,operations,history:appendHistory(order,label,note)};
}

export function itemVersionOptions(name,selected,versions,productId){
  return '<option value="">暂不关联</option>'+versions.filter(v=>sameProduct(v,{name,productId})&&v.lifecycle==='已发布')
    .map(v=>`<option value="${escapeHtml(v.id)}" ${v.id===selected?'selected':''}>${escapeHtml(v.version)} · 已发布</option>`).join('');
}

export function orderItemRow(item={},versions=[],catalog=[]){
  const product=resolveProduct(item,catalog);
  return `<div class="order-item-fields" data-item-id="${escapeHtml(item.id)}">
    <label>产品 / 零件<input name="product" required maxlength="144" list="known-products" value="${escapeHtml(product?productLabel(product,catalog):item.name)}"></label>
    <label>订单数量<input name="quantity" type="number" min="1" max="999999" step="1" required value="${item.quantity??''}"></label>
    <label>工艺版本<select name="itemVersion">${itemVersionOptions(item.name,item.processVersionId,versions,item.productId??product?.id)}</select></label>
    <button type="button" data-action="remove-order-item" aria-label="移除产品明细">${icon('trash')}</button></div>`;
}

export function editor(order,productName='',versions=[],catalog=[]){
  const items=order?orderItems(order):[typeof productName==='string'?{name:productName}:productName];
  return `<form id="order-editor" data-id="${escapeHtml(order?.id)}"><div class="dialog-body"><div class="editor-fields">
    <label>客户<input name="customer" required maxlength="80" value="${escapeHtml(order?.customer)}"></label>
    <label>客户订单号<input name="customerNumber" maxlength="80" value="${escapeHtml(order?.customerNumber)}"></label>
    <label>要求交期<input name="due" type="date" required value="${escapeHtml(order?.due)}"></label>
    <label>备注<input name="remarks" maxlength="240" value="${escapeHtml(order?.remarks)}"></label></div>
    <div class="order-items-heading"><h3>${icon('product')}产品明细</h3><button type="button" class="workflow-button" data-action="add-order-item">${icon('plus')}添加产品</button></div>
    <div id="order-item-rows">${items.map(item=>orderItemRow(item,versions,catalog)).join('')}</div>
    <p class="muted">可先登记，后续按产品补齐工艺并安排加工批次。</p></div>
    ${editorActions('登记订单',true)}</form>`;
}

export function orderFromForm(form,existing,orders,versions,draft=false,catalog,controlled){
  const fields=new FormData(form);
  const customer=fields.get('customer').trim(),due=fields.get('due');
  if(!customer||dateIndex(due)===null) throw new Error('请填写客户与有效交期。');
  if(existing?.lifecycle==='已发布'||existing?.items?.some(item=>item.batches.some(batch=>batch.released))) {
    throw new Error('已有批次下达，不能修改订单明细。');
  }
  const previous=existing?orderItems(existing):[];
  const rows=[...form.querySelectorAll('.order-item-fields')];
  if(!rows.length) throw new Error('至少填写一项产品。');
  const items=rows.map(row=>{
    const input=row.querySelector('[name=product]').value.trim();
    const {name,productId}=catalog?readProduct(input,catalog):{name:input};
    const quantity=Number(row.querySelector('[name=quantity]').value);
    const versionId=row.querySelector('[name=itemVersion]').value;
    if(!name||!Number.isInteger(quantity)||quantity<1||quantity>999999) throw new Error('请为每项产品填写名称及有效数量。');
    const old=previous.find(item=>item.id===row.dataset.itemId);
    let item={id:old?.id===existing?.id||!old?.id?crypto.randomUUID():old.id,name,quantity,batches:[],...(productId?{productId}:{})};
    const managed=controlled?.(item,row,customer,old);
    if(managed)return managed;
    if(versionId){
      const version=versions.find(v=>v.id===versionId);
      if(sameProduct(old,item)&&old.processVersionId===versionId){
        item={...item,processVersionId:old.processVersionId,processVersion:old.processVersion,operations:old.operations,files:old.files,
          batches:old.quantity===quantity?old.batches??[]:[]};
      }else{
        const bound=bindVersion(item,version);
        item={...item,processVersionId:bound.processVersionId,processVersion:bound.processVersion,operations:bound.operations,files:bound.files};
      }
    }
    return item;
  });
  if(new Set(items.map(item=>JSON.stringify([item.productId??item.name,item.requirement?.drawingId??null]))).size!==items.length) throw new Error('同一产品请合并为一项，再在明细中分批。');
  const number=Math.max(251,...orders.map(o=>Number(o.id.slice(3))))+1;
  return {id:existing?.id??'MO-'+String(number).padStart(4,'0'),customer,due,items,
    customerNumber:fields.get('customerNumber').trim(),remarks:fields.get('remarks').trim(),
    schedule:existing?.schedule,lifecycle:draft?'草稿':'已登记',
    history:appendHistory(existing,draft?'保存草稿':!existing||existing.lifecycle==='草稿'?'登记订单':'修改订单')};
}

export function changeOrderItem(order,itemId,update){
  const item=order?.items?.find(item=>item.id===itemId);
  if(!item) throw new Error('产品明细已变化，请重新打开订单。');
  return {...order,items:order.items.map(entry=>entry===item?update(item):entry)};
}

export function bindItemVersion(item,version){
  if(item.batches.some(batch=>batch.released)) throw new Error('已有批次下达，工艺版本已锁定。');
  // A legacy caller may explicitly select a version for a name-only item.
  // Ambiguous records are marked unresolved during hydration and still fail closed.
  const productId=item.productId??(version?.name===item.name?version.productId:undefined);
  const {processVersionId,processVersion,operations,files}=bindVersion({...item,productId},version);
  return {...item,...(productId?{productId}:{}),processVersionId,processVersion,operations,files};
}

export function batchSummary(input,required){
  const parts=input.trim().split(/[,，]/).map(part=>part.trim());
  const portions=parts.map(Number);
  const valid=parts.every((s,i)=>/^\d+$/.test(s)&&Number.isSafeInteger(portions[i])&&portions[i]>0);
  const sum=portions.reduce((total,n)=>total+n,0);
  const hint=valid?`${parts.length} 批 · 共 ${sum} / ${required} 件`:'用逗号分隔各批数量，合计 '+required+' 件';
  return {portions,ok:valid&&sum===required,hint};
}

export function planItemBatches(item,input){
  if(!item.processVersionId&&!item.requirement) throw new Error('请先关联已发布工艺。');
  if(item.batches.some(batch=>batch.released)) throw new Error('已有批次下达，批次数量已锁定。');
  const {portions,ok}=batchSummary(input,item.quantity);
  if(!ok){
    throw new Error('各批均须为正整数，且合计必须等于明细数量。');
  }
  return {...item,batches:portions.map((quantity,index)=>({id:crypto.randomUUID(),number:index+1,quantity,good:0,released:false,operations:[]}))};
}

export function releaseReadiness(item,current){
  if(!item.processVersionId||!item.operations?.length) return {reason:'请先关联已发布的工艺'};
  const first=item.operations[0];
  if(item.operations.some(op=>!machines.some(machine=>machine.id===op.machine))){
    return {first,reason:'工艺路线含无效工位，请重新关联工艺'};
  }
  const occupant=assignment(first.machine,current);
  const occupied=occupant.operation&&occupant.operation.state!=='已完成';
  return {first,occupant:occupied?occupant:null,state:occupied?'待安排':'待领'};
}

export function releaseItemBatch(item,batchId,current){
  const batch=item.batches.find(batch=>batch.id===batchId);
  if(!batch||batch.released) throw new Error('批次已变化，请重新打开订单。');
  const readiness=releaseReadiness(item,current);
  if(readiness.reason) throw new Error(readiness.reason+'。');
  const operations=item.operations.map((op,index)=>({...op,taskId:crypto.randomUUID(),done:0,state:index===0?readiness.state:'待流转'}));
  return {...item,batches:item.batches.map(entry=>entry===batch?{...batch,released:true,operations}:entry)};
}
const seedVersions=seedOrders.filter(o=>o.id!=='MO-0251').map(o=>({
  id:'PV-'+o.id,name:o.name,productId:o.productId,version:'A.1',lifecycle:'已发布',files:filesFor(o),
  operations:o.operations.map((op,i)=>({name:op.name,machine:op.machine??'QC-01',done:0,state:'待发布',...(op.machine?.startsWith('CNC')?{program:demoProgram(o.id,i)}:{})})),
  history:[{action:'预置审核发布',time:sampleDay('2026-11-26')}]
}));
export function loadVersions(){
  const custom=localStore.read('versions',()=>[],rows=>validVersions(rows)&&!rows.some(r=>seedVersions.some(s=>s.id===r.id)));
  return [...seedVersions,...custom.map(version=>({...version,history:version.history??[]}))];
}
export function persistVersions(versions){
  localStore.write('versions',versions.filter(v=>!seedVersions.some(s=>s.id===v.id)),'layout');
}
export function processReadiness(version){
  if(!version)return [];
  const files=version.files??[],operations=version.operations??[];
  return [
    {label:'图纸资料',ok:files.some(f=>f.kind==='drawing')},
    {label:'工艺文件',ok:files.some(f=>f.kind==='process')},
    {label:'工序及工位',ok:operations.length>0&&operations.every(op=>op.name&&machines.some(m=>m.id===op.machine))},
    {label:'已登记程序附件匹配',ok:operations.every(op=>!op.program||files.some(f=>f.kind==='program'&&f.name===op.program.name&&f.version===op.program.version))}
  ];
}
export function nextProcessVersion(targetName,versions,productId){let i=1;while(versions.some(v=>sameProduct(v,{name:targetName,productId})&&v.version==='A.'+i))i++;return 'A.'+i;}
export function processTemplate(source,targetName,versions,{copyFiles=false,productId}={}){
  if(!source||source.lifecycle!=='已发布')throw new Error('请选择已发布的工艺模板。');
  if(!productId&&source.name===targetName&&!versions.some(v=>v.name===targetName&&v.productId!==source.productId))productId=source.productId;
  const same=sameProduct(source,{name:targetName,productId});
  return {name:targetName,productId,version:nextProcessVersion(targetName,versions,productId),sourceVersionId:source.id,sourceVersion:source.version,sourceProduct:source.name,
    operations:source.operations.map(op=>({...op,program:same&&copyFiles&&op.program?{...op.program}:undefined,done:0,state:'待发布'})),
    files:same&&copyFiles?source.files.map(f=>({...f})):[]};
}
export function processImpact(version,source){
  const diff=compareVersions(source,version);
  const changed=rows=>rows.filter(row=>row.change!=='未变化').length;
  return {route:changed(diff.operations),files:changed(diff.files),
    unknown:Boolean(version.sourceVersionId&&!source)};
}
export function processTransition(version,action,note,versions=[]){
  const rules={submit:['草稿','待审核','提交工艺审核'],approve:['待审核','已审核','工艺审核通过'],reject:['待审核','已退回','工艺审核退回'],publish:['已审核','已发布','发布工艺版本']};
  if(!version||!rules[action])throw new Error('工艺版本或操作不存在。');
  const [from,to,label]=rules[action];
  if(version.lifecycle!==from) throw new Error('工艺状态已变化。');
  if(['submit','approve','publish'].includes(action)){const missing=processReadiness(version).filter(c=>!c.ok);if(missing.length)throw new Error('请补齐：'+missing.map(c=>c.label).join('、'));}
  if(action==='reject'&&!String(note??'').trim()) throw new Error('请填写退回原因。');
  const impact=processImpact(version,versions.find(v=>v.id===version.sourceVersionId));
  if(action==='approve'&&(impact.route||impact.files||impact.unknown)&&!String(note??'').trim())
    throw new Error('此版本涉及变更，请填写复核意见并说明适用范围。');
  return {...version,lifecycle:to,history:appendHistory(version,label,note)};
}
export function bindVersion(order,version){
  if(!order||!version||version.lifecycle!=='已发布'||!sameProduct(order,version)||order.lifecycle==='已发布') throw new Error('请选择同产品已发布的工艺版本。');
  return {...order,processVersionId:version.id,processVersion:version.version,operations:version.operations.map(op=>({...op,program:op.program?{...op.program}:undefined,done:0,state:'待发布'})),
    files:version.files.map(file=>({...file})),lifecycle:'已登记',history:appendHistory(order,'关联工艺版本',version.version)};
}

function sampleOrders(){
  const history=[{action:'预置订单登记',time:sampleDay('2026-11-25')}];
  const draft={id:'MO-0252',productId:'PR-004',name:'定位轴套',customer:'启航精密',quantity:24,good:0,due:sampleDay('2026-12-05'),operations:[],files:[],lifecycle:'已登记',history};
  const ready=bindVersion({...draft,id:'MO-0253',productId:'PR-001',name:'精密轴承座',customer:'恒越传动',quantity:16,due:sampleDay('2026-12-07')},seedVersions[0]);
  const finished=bindVersion({...draft,id:'MO-0254',productId:'PR-003',name:'安装连接板',quantity:20,due:sampleDay('2026-11-25')},seedVersions[2]);
  return [draft,ready,{...finished,lifecycle:'已发布',good:20,operations:finished.operations.map(op=>({...op,state:'已完成',done:20})),history:[...finished.history,{action:'预置完工',time:sampleDay('2026-11-25')}]}];
}

export function advanceProductionTask(order,current,execution){
  if(!order||order.lifecycle!=='已发布')throw new Error('订单尚未发布生产。');
  const index=order.operations.findIndex(op=>op.state!=='已完成');
  if(index<0)return order;
  const op=order.operations[index];
  const operations=order.operations.map(operation=>({...operation}));
  const busy=machine=>{
    const occupant=assignment(machine,current);
    if(!occupant.operation||occupant.operation.state==='已完成') return false;
    return order.batchId?occupant.operation.batchId!==order.batchId:occupant.order?.id!==order.id;
  };
  let good=order.good;
  if(op.state==='待安排'){
    if(busy(op.machine))throw new Error(op.machine+' 正在执行其他订单。');
    operations[index].state='待领';
  }else if(op.state==='待领'){
    if(busy(op.machine))throw new Error(op.machine+' 正在执行其他订单。');
    operations[index].state='执行中';
  }else if(op.state==='执行中'){
    operations[index].state='已完成';
    operations[index].done=order.quantity;
    const next=operations[index+1];
    if(next)next.state=busy(next.machine)?'待安排':'待领';
    else good=order.quantity;
  }else throw new Error('当前工序状态不支持直接报工。');
  if(execution&&op.state!=='执行中'){
    operations[index].state='执行中';
    operations[index].operator=execution.actor;
    operations[index].startedBy??=execution.actor;
    operations[index].startedAt??=execution.time;
  }
  const history=appendHistory(order,op.name+' · '+operations[index].state,execution?.actor);
  const reports=op.state==='执行中'?[...(order.reports??[]),{
    time:history.at(-1).time,recordedAt:Date.now(),operation:op.name,machine:op.machine,quantity:order.quantity,operator:execution?.actor
  }]:order.reports;
  return {...order,operations,good,history,reports};
}

export function compareVersions(base,next){
  if(!base||!next)return {operations:[],files:[]};
  const operationKey=op=>JSON.stringify([op.name,op.machine,op.program?.name??'',op.program?.version??'']);
  const operations=Array.from({length:Math.max(base.operations.length,next.operations.length)},(_,i)=>{
    const before=base.operations[i],after=next.operations[i];
    return {index:i+1,before,after,change:!before?'新增':!after?'移除':operationKey(before)===operationKey(after)?'未变化':'变更'};
  });
  const key=f=>f.kind+'|'+f.name;
  const a=new Map(base.files.map(f=>[key(f),f])),b=new Map(next.files.map(f=>[key(f),f]));
  const files=[...new Set([...a.keys(),...b.keys()])].map(id=>{
    const before=a.get(id),after=b.get(id);
    return {before,after,change:!before?'新增':!after?'移除':before.version===after.version&&before.text===after.text&&before.content===after.content?'未变化':'变更'};
  });
  return {operations,files};
}
