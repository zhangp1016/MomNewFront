// Check the nested collections used by the views before hydrating old v1 data.
// Both the original single-product records and the newer order items are supported.
const text=value=>typeof value==='string'&&value.trim().length>0;
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const quantity=n=>Number.isSafeInteger(n)&&n>0;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const optionalText=s=>s==null||typeof s==='string';
const list=(values,valid)=>Array.isArray(values)&&values.every(valid);
const optionalList=(values,valid=record)=>values==null||list(values,valid);
const identifier=id=>text(id)&&/^[\w.-]+$/.test(id);
export function collection(values,valid){
  const seen=new Set();
  return list(values,r=>record(r)&&identifier(r.id)&&!seen.has(r.id)&&seen.add(r.id)&&valid(r));
}
export const named=r=>text(r.name);
const optionalId=id=>id==null||identifier(id);
const type=name=>['machine','fixture','tool','material','gauge'].includes(name);
export const specification=r=>record(r)&&identifier(r.resourceId)&&type(r.type)&&
  ['serial','lot','stock'].includes(r.mode)&&text(r.code)&&text(r.name)&&text(r.unit)&&text(r.signature)&&
  Number.isFinite(r.quantity)&&r.quantity>0&&typeof r.perPiece==='boolean';
export const setupLink=s=>record(s)&&identifier(s.setupId)&&identifier(s.operationId)&&
  list(s.checks,identifier)&&list(s.modelIds,identifier)&&identifier(s.machineId)&&identifier(s.configId)&&optionalId(s.programId);
const requirement=r=>r==null||record(r)&&text(r.customer)&&optionalId(r.drawingId)&&optionalId(r.relationId)&&
  optionalId(r.changeId)&&(!r.drawingId||text(r.drawing)&&text(r.drawingNo)&&identifier(r.relationId));
const lock=l=>l==null||record(l)&&text(l.code)&&text(l.drawing)&&text(l.route)&&identifier(l.planId)&&
  list(l.revisionIds,identifier)&&optionalList(l.setups,setupLink);
const change=c=>record(c)&&identifier(c.id)&&identifier(c.drawingId)&&text(c.evidence)&&text(c.note)&&
  list(c.actions,a=>record(a)&&identifier(a.batchId)&&['change','keep','hold'].includes(a.decision)&&quantity(a.quantity));
const file=f=>record(f)&&text(f.name)&&optionalText(f.text)&&optionalText(f.content)&&
  optionalText(f.version)&&(f.size==null||count(f.size));
const operation=op=>record(op)&&named(op)&&(op.machine==null||op.machine===''||identifier(op.machine))&&
  optionalId(op.operationId)&&optionalId(op.taskId)&&optionalId(op.setupId)&&optionalList(op.setupIds,identifier)&&
  optionalList(op.requirements,specification)&&(op.done==null||count(op.done))&&optionalText(op.state)&&optionalText(op.operator)&&
  (op.program==null||record(op.program)&&text(op.program.name)&&optionalText(op.program.version));
const reference=r=>record(r)&&quantity(r.quantity)&&Number.isSafeInteger(r.report)&&r.report>=-1;
const finding=e=>record(e)&&count(e.revision)&&list(e.rows,row=>record(row)&&optionalText(row.serial)&&
  (['不合格','待判定'].includes(row.result)||row.result==='合格'&&text(row.gauge?.reason)));
const source=s=>record(s)&&count(s.index)&&list(s.entries,finding);
const review=r=>record(r)&&identifier(r.id)&&count(r.frozen)&&count(r.quantity)&&text(r.actor)&&
  text(r.reason)&&list(r.sources,source);
const gauge=g=>record(g)&&optionalId(g.resourceId)&&text(g.code)&&optionalText(g.certificate)&&optionalText(g.measuredAt);
const details=d=>record(d)&&optionalList(d.measurements,row=>record(row)&&optionalText(row.serial)&&(!row.gauge||gauge(row.gauge)))&&(d.attachment==null||file(d.attachment))&&
  (d.sent==null||quantity(d.sent))&&(d.revision==null||count(d.revision));
const report=r=>record(r)&&quantity(r.quantity)&&(r.hold==null||count(r.hold)&&r.hold<=r.quantity)&&
  (r.available==null||count(r.available))&&optionalList(r.reinspection,reference)&&optionalList(r.openFindings,finding)&&
  (r.details==null||details(r.details));
const usage=u=>record(u)&&identifier(u.id)&&identifier(u.assetId)&&identifier(u.resourceId)&&identifier(u.taskId)&&
  text(u.code)&&text(u.at)&&typeof u.consumed==='boolean'&&Number.isFinite(u.quantity)&&u.quantity>0;
const batch=r=>optionalId(r.packageId)&&lock(r.lock)&&requirement(r.requirement)&&optionalList(r.uses,usage)&&quantity(r.quantity)&&count(r.good)&&r.good<=r.quantity&&
  (r.hold==null||count(r.hold)&&r.good+r.hold<=r.quantity)&&list(r.operations,operation)&&
  optionalList(r.reports,report)&&optionalList(r.rechecks,reference)&&optionalList(r.dispositions,reference)&&optionalList(r.qualityReviews,review);
const item=r=>named(r)&&quantity(r.quantity)&&requirement(r.requirement)&&optionalList(r.changes,change)&&optionalList(r.operations,operation)&&optionalList(r.files,file)&&
  collection(r.batches,b=>batch(b)&&quantity(b.number)&&typeof b.released==='boolean'&&(!b.released||b.operations.length>0))&&
  (!r.batches.length||r.batches.reduce((sum,b)=>sum+b.quantity,0)===r.quantity);
const delivery=d=>record(d)&&quantity(d.quantity)&&(!d.drawingId||identifier(d.drawingId)&&d.allocations?.length>0)&&text(d.date)&&identifier(d.itemId)&&
  optionalList(d.allocations,a=>record(a)&&identifier(a.batchId)&&quantity(a.number)&&quantity(a.quantity)&&optionalId(a.packageId)&&optionalList(a.inspectionIds,identifier)&&optionalList(a.gauges,gauge)&&optionalList(a.useIds,identifier))&&
  (!d.allocations?.length||d.allocations.reduce((n,a)=>n+a.quantity,0)===d.quantity);
export const validOrders=values=>collection(values,r=>/^MO-\d+$/.test(r.id)&&text(r.customer)&&text(r.due)&&
  optionalList(r.history)&&optionalList(r.deliveries,delivery)&&(r.schedule==null||record(r.schedule))&&
  (r.items!=null?r.items.length>0&&collection(r.items,item):named(r)&&batch(r)&&optionalList(r.files,file)));
export const validVersions=values=>collection(values,r=>named(r)&&text(r.version)&&text(r.lifecycle)&&
  list(r.operations,operation)&&list(r.files,file)&&optionalList(r.history));
export const validCatalog=values=>collection(values,r=>named(r)&&optionalText(r.code)&&optionalText(r.image)&&
  optionalText(r.material)&&optionalList(r.history));
export const validCategories=values=>collection(values,named);
