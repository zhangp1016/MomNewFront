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
const file=f=>record(f)&&text(f.name)&&optionalText(f.text)&&optionalText(f.content)&&
  optionalText(f.version)&&(f.size==null||count(f.size));
const operation=op=>record(op)&&named(op)&&(op.machine==null||op.machine===''||identifier(op.machine))&&
  (op.done==null||count(op.done))&&optionalText(op.state)&&optionalText(op.operator)&&
  (op.program==null||record(op.program)&&text(op.program.name)&&optionalText(op.program.version));
const reference=r=>record(r)&&quantity(r.quantity)&&Number.isSafeInteger(r.report)&&r.report>=-1;
const finding=e=>record(e)&&count(e.revision)&&list(e.rows,row=>record(row)&&optionalText(row.serial)&&
  ['不合格','待判定'].includes(row.result));
const source=s=>record(s)&&count(s.index)&&list(s.entries,finding);
const review=r=>record(r)&&identifier(r.id)&&count(r.frozen)&&count(r.quantity)&&text(r.actor)&&
  text(r.reason)&&list(r.sources,source);
const details=d=>record(d)&&optionalList(d.measurements,row=>record(row)&&optionalText(row.serial))&&(d.attachment==null||file(d.attachment))&&
  (d.sent==null||quantity(d.sent))&&(d.revision==null||count(d.revision));
const report=r=>record(r)&&quantity(r.quantity)&&(r.hold==null||count(r.hold)&&r.hold<=r.quantity)&&
  (r.available==null||count(r.available))&&optionalList(r.reinspection,reference)&&optionalList(r.openFindings,finding)&&
  (r.details==null||details(r.details));
const batch=r=>quantity(r.quantity)&&count(r.good)&&r.good<=r.quantity&&
  (r.hold==null||count(r.hold)&&r.good+r.hold<=r.quantity)&&list(r.operations,operation)&&
  optionalList(r.reports,report)&&optionalList(r.rechecks,reference)&&optionalList(r.dispositions,reference)&&optionalList(r.qualityReviews,review);
const item=r=>named(r)&&quantity(r.quantity)&&optionalList(r.operations,operation)&&optionalList(r.files,file)&&
  collection(r.batches,b=>batch(b)&&quantity(b.number)&&typeof b.released==='boolean'&&(!b.released||b.operations.length>0))&&
  (!r.batches.length||r.batches.reduce((sum,b)=>sum+b.quantity,0)===r.quantity);
const delivery=d=>record(d)&&quantity(d.quantity)&&text(d.date)&&identifier(d.itemId)&&
  optionalList(d.allocations,a=>record(a)&&identifier(a.batchId)&&quantity(a.number)&&quantity(a.quantity))&&
  (!d.allocations?.length||d.allocations.reduce((n,a)=>n+a.quantity,0)===d.quantity);
export const validOrders=values=>collection(values,r=>/^MO-\d+$/.test(r.id)&&text(r.customer)&&text(r.due)&&
  optionalList(r.history)&&optionalList(r.deliveries,delivery)&&(r.schedule==null||record(r.schedule))&&
  (r.items!=null?r.items.length>0&&collection(r.items,item):named(r)&&batch(r)&&optionalList(r.files,file)));
export const validVersions=values=>collection(values,r=>named(r)&&text(r.version)&&text(r.lifecycle)&&
  list(r.operations,operation)&&list(r.files,file)&&optionalList(r.history));
export const validCatalog=values=>collection(values,r=>named(r)&&optionalText(r.code)&&optionalText(r.image)&&
  optionalText(r.material)&&optionalList(r.history));
export const validCategories=values=>collection(values,named);
