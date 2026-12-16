import {specIssues} from '../resources/usage.js';
import {setupIssues,setupSnapshot} from '../resources/setups.js';
import {byId,uid,documentFor,documentTypes,readOriginal,ensure,required,audit,conflictStatus} from './documents.js';
import {recordEvent,gaps,routeCard,editable,needsFor,sequence} from './routes.js';
import {requireGrant} from '../services/access.js';

// A publication's contents never change. Eligibility and any emergency holds
// live in a separate append-only event history.
export function packageStatus(state,id){
  const events=state.events.filter(e=>e.packageId===id);
  const hold=events.findLast(e=>['禁用','解除禁用'].includes(e.action));
  if(hold?.action==='禁用')return '已禁用';
  return events.some(e=>e.action==='替代')?'已替代':'生效中';
}
export function eligible(state,p){
  return !!p&&packageStatus(state,p.id)==='生效中'&&p.operations.every(op=>!specIssues(state,op).length&&!setupIssues(state,p,op).length)&&p.manifest.every(entry=>{
    const ref=documentFor(state,entry.revisionId);
    return ref&&ref.sha256===entry.sha256&&ref.fileId===entry.fileId&&
      !['同版异文','未选用'].includes(conflictStatus(state,entry.revisionId));
  });
}

const key=row=>(row.operationId||'common')+'/'+row.kind;
export function manifestDiff(before=[],after=[]){
  const old=new Map(before.map(r=>[key(r),r])),now=new Map(after.map(r=>[key(r),r]));
  return [...new Set([...now.keys(),...old.keys()])].map(k=>{
    const a=old.get(k),b=now.get(k);
    const status=!a?'新增':!b?'移除':a.revisionId!==b.revisionId?'替换':
      a.sequence!==b.sequence?'调序':'沿用';
    return {before:a,after:b,kind:(b??a).kind,status};
  });
}

export function operationDiff(before=[],after=[]){
  const rows=ops=>new Map(ops.map((o,i)=>[o.operationId,{...o,position:sequence(i)}]));
  const a=rows(before),b=rows(after);
  return [...new Set([...b.keys(),...a.keys()])].map(id=>{
    const from=a.get(id),to=b.get(id);
    return {from,to,status:!from?'新增':!to?'移除':from.position!==to.position?'调序':
      ['name','machine','fixtureRequired','instruction','requirements','setupId','setupIds'].some(k=>JSON.stringify(from[k])!==JSON.stringify(to[k]))?'修改':'沿用'};
  });
}

function item(ref,op,i){
  const {kind,documentId,id:revisionId,fileId,version,sha256,name}=ref;
  return {kind,documentId,revisionId,fileId,version,sha256,name,operationId:op?.operationId??null,
    sequence:op?sequence(i):null,machine:op?.machine??null};
}
export const prepareCard=plan=>readOriginal(new File([routeCard(plan)],'工艺卡-'+plan.route+'.txt'));

function freezeCard(state,plan,file,person){
  const text=new TextDecoder().decode(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0)));
  ensure(text===routeCard(plan),'工艺卡内容已变化，请重新送审。');
  const doc=state.documents.find(d=>d.productId===plan.productId&&d.kind==='route'&&d.number===plan.title);
  const old=doc&&state.revisions.find(r=>r.documentId===doc.id&&r.version===plan.route);
  if(old){
    const ref=documentFor(state,old.id);
    ensure(ref?.sha256===file.sha256,'结构化工艺卡内容已变，请修订工艺版次。');
    return item(ref);
  }
  let origin=state.files.find(f=>f.sha256===file.sha256);
  if(!origin){
    origin={id:uid('FILE'),content:file.content,sha256:file.sha256,size:file.size};
    state.files.push(origin);
  }
  const card={kind:'route',documentId:doc?.id??uid('DOC'),id:uid('REV'),version:plan.route,name:file.name,
    fileId:origin.id,sha256:origin.sha256,...audit(person)};
  return item(card);
}

export function submitPlan(state,id,card,person,machines,{cosign=false}={}){
  requireGrant(person,'products.edit');
  const plan=byId(state.plans,id);
  ensure(editable(plan),'送审清单已冻结，请勿重复提交。');
  const missing=gaps(state,plan,machines);
  ensure(!missing.length,'请补齐 '+missing.map(r=>r.message).join('、'));
  const basedOn=byId(state.packages,plan.basisId);
  ensure(!plan.basisId||basedOn,'来源包已不可用。');
  const drawing=documentFor(state,plan.drawingId);
  const relation=byId(state.relations,drawing.scope);
  ensure(relation&&relation.productId===plan.productId,'客户图号关系已失效。');
  const manifest=[item(drawing),freezeCard(state,plan,card,person)];
  if(plan.externalCard)manifest.push(item(documentFor(state,plan.cardId)));
  plan.operations.forEach((op,i)=>{
    for(const kind of needsFor(op))manifest.push(item(documentFor(state,op.references[kind]),op,i));
  });
  const diff=manifestDiff(basedOn?.manifest,manifest).filter(d=>d.status!=='沿用');
  ensure(!basedOn||diff.length>0,'与已发布资料完全一致，可直接复用。');
  const qualityRequired=!!cosign||!!basedOn&&diff.some(d=>['drawing','inspection'].includes(d.kind));
  const submission={id:uid('SUB'),planId:id,revision:plan.revision,plan:structuredClone(plan),
    setups:setupSnapshot(state,plan),relation:structuredClone(relation),manifest,qualityRequired,...audit(person)};
  state.submissions.push(submission);
  Object.assign(plan,{status:'待审核',submissionId:submission.id});
  recordEvent(state,person,'提交审核',{planId:id,productId:plan.productId,submissionId:submission.id,note:plan.note});
  return submission;
}

export function reviewState(state,submission){
  const events=state.events.filter(e=>e.submissionId===submission?.id);
  const reviewed=events.some(e=>e.action==='技术通过');
  const signed=events.some(e=>e.action==='质量会签');
  const returned=events.findLast(e=>e.action==='退回');
  return {reviewed,signed,returned,ready:reviewed&&(!submission?.qualityRequired||signed)&&!returned,events};
}

export const reviewRights={review:'versions.review',reject:'versions.review',cosign:'quality.decide',
  publish:'versions.publish',both:'versions.review'};
export function reviewPlan(state,subId,action,note,person,machines,target=''){
  requireGrant(person,reviewRights[action]);
  if(action==='both')requireGrant(person,'versions.publish');
  const submission=byId(state.submissions,subId);
  ensure(submission,'送审记录不存在。');
  const {plan:snapshot,planId,manifest,relation}=submission;
  const plan=byId(state.plans,planId);
  const previous=state.packages.find(p=>p.submissionId===subId);
  if(previous&&['both','publish'].includes(action))return previous;
  ensure(plan?.submissionId===subId&&plan.revision===submission.revision&&['待审核','已审核'].includes(plan.status),
    '清单已变更，需对最新一次送审重新复核。');
  const log=(label,extra={})=>recordEvent(state,person,label,{productId:plan.productId,planId,submissionId:subId,note:note?.trim(),...extra});
  if(action==='reject'){
    required(note,'退回原因');
    ensure(!target||manifest.some(row=>row.revisionId===target),'退回目标不在送审清单中。');
    plan.status='已退回';
    log('退回',{target});
    return;
  }
  const missing=gaps(state,snapshot,machines);
  ensure(!missing.length,missing.map(r=>r.message).join('、'));
  for(const row of manifest){
    const file=byId(state.files,row.fileId);
    const ref=documentFor(state,row.revisionId);
    ensure(file?.content&&file.sha256===row.sha256&&(row.kind==='route'||
      ref?.documentId===row.documentId&&ref?.fileId===row.fileId&&ref?.version===row.version),
    documentTypes[row.kind]+' 原件已变化或无法读取，请退回核对。');
  }
  const before=reviewState(state,submission);
  if(action==='cosign'){
    ensure(submission.qualityRequired&&!before.signed,'该清单无需重复会签。');
    required(note,'质量会签意见');
    log('质量会签');
  }
  if(action==='review'||action==='both'){
    ensure(!before.reviewed,'已审核，请勿重复审核。');
    if(action==='both')ensure(!submission.qualityRequired||before.signed,'请先由质检人员完成会签。');
    required(note,'复核意见与适用范围');
    log('技术通过');
  }
  plan.status=reviewState(state,submission).ready?'已审核':'待审核';
  if(!['both','publish'].includes(action))return;
  ensure(plan.status==='已审核','需完成技术审核及必需的质量会签。');

  // The only code path assigning a package number and activating a manifest.
  // The repository publishes the new state after the entire command succeeds.
  const base=byId(state.packages,snapshot.basisId);
  ensure(!snapshot.basisId||base&&packageStatus(state,base.id)!=='已替代','来源包已被替代，请从生效版本重新核对。');
  ensure(!state.packages.some(p=>p.id!==base?.id&&p.productId===snapshot.productId&&p.title===snapshot.title&&
    p.drawingId===snapshot.drawingId&&eligible(state,p)),'已有同方案生效记录。请从该记录发起变更，或为其他方案单独命名。');
  const card=manifest.find(e=>e.kind==='route');
  const existing=state.documents.find(d=>d.kind==='route'&&d.productId===plan.productId&&d.number===snapshot.title);
  ensure(!existing||existing.id===card.documentId,'工艺方案已更新，请重新送审。');
  if(!existing)state.documents.push({id:card.documentId,productId:plan.productId,kind:'route',scope:'common',number:snapshot.title});
  const route=state.revisions.find(r=>r.documentId===card.documentId&&r.version===card.version);
  ensure(!route||route.id===card.revisionId,'工艺版次已由其他审批占用，请重新确认。');
  if(!route)state.revisions.push({id:card.revisionId,documentId:card.documentId,version:card.version,
    originalVersion:card.version,fileId:card.fileId,name:card.name,source:'结构化工艺卡',...audit(person)});
  const record={id:uid('PKG'),code:'P'+String(state.packages.length+1).padStart(3,'0'),planId,submissionId:subId,
    productId:plan.productId,customer:relation.customer,drawingNo:relation.drawingNo,partNo:relation.partNo,
    relationId:relation.id,drawingId:snapshot.drawingId,drawing:snapshot.drawing,route:snapshot.route,title:snapshot.title,
    basisId:snapshot.basisId,scope:snapshot.scope,material:snapshot.material,externalCard:snapshot.externalCard,
    cardId:snapshot.cardId,setups:structuredClone(submission.setups||[]),operations:structuredClone(snapshot.operations),manifest:structuredClone(manifest),...audit(person)};
  state.packages.push(record);
  if(base)log('替代',{packageId:base.id,replacementId:record.id});
  log('发布归档',{packageId:record.id});
  Object.assign(plan,{packageId:record.id,status:'已发布'});
  return record;
}
