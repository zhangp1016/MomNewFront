import {resourceExamples} from '../resources/samples.js';
import {groups,modes} from '../resources/library.js';
import {documentTypes} from './documents.js';
import {collection,specification,setupLink,validOrders} from '../services/records.js';

const text=s=>typeof s==='string'&&!!s.trim();
const ref=s=>text(s)&&/^[\w.-]+$/.test(s);
const list=(rows,valid)=>Array.isArray(rows)&&rows.every(valid);
const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const length3=v=>list(v,Number.isFinite)&&v.length===3;
const operations=rows=>list(rows,o=>record(o)&&ref(o.operationId)&&text(o.name)&&ref(o.machine)&&
  record(o.references)&&Object.values(o.references).every(ref)&&list(o.requirements,specification)&&
  (!o.setupId||ref(o.setupId))&&(!o.setupIds||list(o.setupIds,ref)))&&
  rows.length>0&&new Set(rows.map(o=>o.operationId)).size===rows.length;
const manifest=rows=>list(rows,r=>record(r)&&ref(r.revisionId)&&ref(r.documentId)&&ref(r.fileId)&&
  Object.hasOwn(documentTypes,r.kind)&&digest(r.sha256)&&text(r.version)&&text(r.name)&&(!r.operationId||ref(r.operationId)))&&
  rows.some(r=>r.kind==='drawing')&&rows.some(r=>r.kind==='route');
const plan=p=>record(p)&&ref(p.id)&&ref(p.productId)&&ref(p.drawingId)&&text(p.route)&&text(p.title)&&
  text(p.status)&&Number.isSafeInteger(p.revision)&&operations(p.operations);
function setup(s){
  return ref(s.operationId)&&text(s.version)&&ref(s.planId)&&ref(s.seriesId)&&ref(s.productId)&&ref(s.drawingId)&&
    ref(s.machineId)&&ref(s.configId)&&ref(s.station)&&text(s.title)&&text(s.cam)&&text(s['nc-simulation'])&&
    [s.fixture,s.offset,s.stock,s.part].every(length3)&&Number.isFinite(s.angle)&&Number.isFinite(s.projection)&&
    list(s.models,m=>record(m)&&ref(m.resourceId)&&ref(m.modelVersionId)&&text(m.version)&&text(m.code))&&
    s.models.length===4&&['machine','fixture','tool','material'].every(type=>s.models.some(m=>m.type===type));
}
const tables={
  relations:r=>ref(r.productId)&&text(r.customer)&&text(r.drawingNo),
  documents:d=>ref(d.productId)&&text(d.kind)&&text(d.number),
  files:f=>Number.isSafeInteger(f.size)&&f.size>0&&/^[a-f0-9]{64}$/.test(f.sha256)&&
    text(f.content)&&/^[a-zA-Z0-9+/]+={0,2}$/.test(f.content)&&f.content.length===Math.ceil(f.size/3)*4,
  revisions:r=>ref(r.documentId)&&ref(r.fileId)&&text(r.name)&&text(r.version),
  receipts:r=>ref(r.revisionId)&&text(r.at)&&text(r.source),
  resolutions:r=>ref(r.revisionId)&&Array.isArray(r.revisionIds)&&r.revisionIds.every(ref),
  plans:plan,
  submissions:s=>ref(s.planId)&&plan(s.plan)&&record(s.relation)&&manifest(s.manifest)&&list(s.setups??[],setupLink),
  packages:p=>ref(p.productId)&&ref(p.submissionId)&&ref(p.planId)&&ref(p.drawingId)&&text(p.code)&&
    operations(p.operations)&&manifest(p.manifest)&&list(p.setups??[],setupLink),
  resources:s=>text(s.code)&&text(s.name)&&Object.hasOwn(groups,s.type)&&Object.hasOwn(modes,s.mode)&&
    s.properties&&Object.values(s.properties).every(text)&&text(s.unit),
  assets:a=>ref(a.resourceId)&&text(a.code)&&text(a.location)&&(a.quantity===null||Number.isFinite(a.quantity)&&a.quantity>=0),
  calibrations:c=>ref(c.assetId)&&text(c.from)&&text(c.to)&&typeof c.pass==='boolean'&&text(c.certificate),
  configurations:c=>ref(c.assetId)&&text(c.version)&&text(c.details),
  models:m=>ref(m.resourceId)&&text(m.version)&&['display','engineering'].includes(m.purpose)&&record(m.parameters)&&text(m.name)&&text(m.source)&&text(m.license),
  setups:setup,
  checks:c=>ref(c.setupId)&&ref(c.seriesId)&&digest(c.digest)&&text(c.input)&&
    ['cam','nc-simulation'].includes(c.purpose)&&text(c.report)&&typeof c.passed==='boolean',
  events:e=>text(e.action)&&text(e.at),
};
export function emptyEngineering(){
  return {schema:1,...Object.fromEntries(Object.keys(tables).map(name=>[name,[]])),...resourceExamples()};
}
// Earlier drafts have none of the resource tables. Partial or damaged tables
// are never replaced with sample data. This upgrade has no storage side effect.
export function withResources(data){
  return data?.schema===1&&!Object.keys(resourceExamples()).some(k=>Object.hasOwn(data,k))
    ?{...data,...resourceExamples()}:data;
}
export function validEngineering(data){
  return data?.schema===1&&(!data.pilotOrder||validOrders([data.pilotOrder]))&&Object.entries(tables).every(([name,check])=>collection(data[name],check));
}
export function editEngineering(state,person,command){
  const next=structuredClone(state);
  const result=command(next,person);
  if(result?.then||!validEngineering(next))throw new Error('资料记录校验失败，未保存修改。');
  return {next,result};
}
