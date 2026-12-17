import {identityStamp} from '../services/access.js';

// Receipt, controlled revision and original file have separate lifetimes.
export const documentTypes=Object.freeze({
  drawing:'客户图纸',route:'工艺路线',program:'加工程序',fixture:'装夹示意',
  inspection:'检验规范',process:'外来工艺卡',model:'工程模型',part:'零件模型',other:'辅助资料'
});
export const uid=prefix=>prefix+'-'+crypto.randomUUID();
export const byId=(rows,id)=>rows.find(row=>row.id===id);
export const audit=(person,right)=>({...identityStamp(person,right),at:new Date().toISOString()});
export function required(value,label){
  if(typeof value!=='string'||!value.trim())throw new Error('请填写'+label+'。');
  return value.trim();
}
export function ensure(condition,message){
  if(!condition)throw new Error(message);
}

export async function readOriginal(file){
  ensure(file?.size>0,'请选择非空原件。');
  ensure(file.size<=2*1024*1024,'演示环境单个原件上限为 2 MB。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  let raw='';
  for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return {name:file.name,size:bytes.length,sha256,content:btoa(raw)};
}

export function documentFor(state,id){
  const revision=byId(state.revisions,id);
  const doc=revision&&byId(state.documents,revision.documentId);
  const file=revision&&byId(state.files,revision.fileId);
  if(!doc||!file||!file.content)return;
  return {...doc,...revision,sha256:file.sha256,size:file.size};
}
export function originalFor(state,id){
  const ref=documentFor(state,id);
  if(!ref)return;
  return {...byId(state.files,ref.fileId),kind:ref.kind,name:ref.name,version:ref.version,
    revisionId:ref.id,documentId:ref.documentId};
}

// Commands mutate a private copy. The repository commits it with a single write.
export function addRevision(state,{productId,kind,scope,number,version,source,file},person){
  ensure(productId&&Object.hasOwn(documentTypes,kind)&&kind!=='route','资料类型或产品无效。');
  ensure(file?.content&&/^[a-f0-9]{64}$/.test(file.sha256),'缺少原件或内容摘要。');
  number=required(number,'资料编号');
  version=String(version??'').trim();
  source=required(source,'收件来源');
  if(!version&&kind!=='drawing')throw new Error('请填写资料版次。');
  let doc=state.documents.find(d=>d.productId===productId&&d.kind===kind&&d.scope===scope&&d.number===number);
  if(!doc){
    doc={id:uid('DOC'),productId,kind,scope,number};
    state.documents.push(doc);
  }
  let fileRef=state.files.find(f=>f.sha256===file.sha256);
  if(!fileRef){
    fileRef={id:uid('FILE'),size:file.size,sha256:file.sha256,content:file.content};
    state.files.push(fileRef);
  }
  const siblings=state.revisions.filter(r=>r.documentId===doc.id);
  const sameLabel=siblings.filter(r=>r.originalVersion===version);
  let revision=sameLabel.find(r=>r.fileId===fileRef.id);
  const duplicate=!!revision,conflict=!!version&&!duplicate&&sameLabel.length>0;
  if(!revision){
    revision={id:uid('REV'),documentId:doc.id,fileId:fileRef.id,name:file.name,
      originalVersion:version,version:version||'收件 '+String(siblings.length+1).padStart(3,'0'),source,...audit(person)};
    state.revisions.push(revision);
  }
  const receipt={id:uid('IN'),revisionId:revision.id,productId,source,name:file.name,duplicate,conflict,...audit(person)};
  state.receipts.push(receipt);
  return {receipt,revision,duplicate,conflict};
}

export function receiveDrawing(state,fields,file,person){
  const productId=required(fields.productId,'关联产品'),customer=required(fields.customer,'客户名称');
  const drawingNo=required(fields.drawingNo,'客户图号'),partNo=fields.partNo?.trim()||'';
  const project=fields.project?.trim()||'';
  const original=fields.unmarked?'':required(fields.version,'客户原始版次，或选择客户未标版');
  const previous=state.relations.filter(row=>row.customer===customer&&row.drawingNo===drawingNo);
  ensure(!previous.some(row=>row.productId!==productId&&(!partNo||!row.partNo||row.partNo===partNo)),
    '相同客户的这张图已关联其他产品，请核对图号与客户料号。');
  let relation=previous.find(row=>row.productId===productId&&row.partNo===partNo);
  if(!relation){
    relation={id:uid('REL'),productId,customer,drawingNo,partNo,project};
    state.relations.push(relation);
  }
  return addRevision(state,{productId,kind:'drawing',scope:relation.id,number:drawingNo,
    version:original,file,source:fields.source},person);
}

export function conflictStatus(state,id){
  const rev=byId(state.revisions,id);
  if(!rev?.originalVersion)return '';
  const group=state.revisions.filter(r=>r.documentId===rev.documentId&&r.originalVersion===rev.originalVersion);
  if(group.length<2)return '';
  const decision=state.resolutions.findLast(r=>r.revisionIds.length===group.length&&group.every(g=>r.revisionIds.includes(g.id)));
  return !decision?'同版异文':decision.revisionId===id?'已核对':'未选用';
}

export function resolveConflict(state,id,note,person){
  const ref=documentFor(state,id);
  ensure(ref&&conflictStatus(state,id)==='同版异文','当前资料无需确认或已由他人处理。');
  const group=state.revisions.filter(r=>r.documentId===ref.documentId&&r.originalVersion===ref.originalVersion);
  state.resolutions.push({id:uid('RES'),revisionId:id,revisionIds:group.map(r=>r.id),
    note:required(note,'选用依据'),...audit(person)});
}

export function productDocuments(state,productId,kind){
  return state.revisions.map(r=>documentFor(state,r.id)).filter(r=>r?.productId===productId&&(!kind||r.kind===kind));
}
