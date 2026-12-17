// Local role templates. API sessions use only the grants issued by the server.
export const rights={
  'orders.plan':'订单与排产','deliveries.create':'交付登记','changes.manage':'确认换版范围',
  'drawings.receive':'接收来图','products.edit':'产品与工艺','versions.review':'工艺审核','versions.publish':'工艺发布',
  'documents.read':'查看受控原件','documents.download':'下载文件',
  'resources.edit':'规格与模型管理','assets.edit':'实物与批次登记','gauges.calibrate':'量具校准',
  'tasks.report':'现场作业','quality.decide':'检验与放行','layout.edit':'车间布局',
  'people.manage':'人员与工位管理','demo.reset':'重置预置报工'
};
export const roleTemplates=[
  ['owner','经营负责人','经营','供老板查看全厂进度、交付和质量风险。',[]],
  ['reviewer','技术负责人','技术','复核工艺、签发版本，确认来图变更影响。',['versions.review','versions.publish','changes.manage','documents.read','documents.download']],
  ['technician','工艺员','技术','接收图纸、编制工艺与程序，维护资源规格。',['products.edit','drawings.receive','resources.edit','assets.edit','documents.read','documents.download']],
  ['planner','计划员','生产','接单、排产、跟单、换版确认与交付登记。',['orders.plan','deliveries.create','drawings.receive','changes.manage','documents.read']],
  ['lead','车间主管','生产','安排生产、核对工位和维护车间布局。',['orders.plan','layout.edit','documents.read']],
  ['operator','操作工','生产','查看本人作业资料，领任务、报工和交接。',['tasks.report']],
  ['quality','质检员','质量','核对检验资料，记录实测、会签与放行。',['quality.decide','documents.read']],
  ['metrology','计量员','质量','核对量具状态，登记校准结果与证书。',['gauges.calibrate']],
  ['keeper','库管员','仓储','登记并更新实物、库存及材料批次。',['assets.edit']],
  ['admin','管理员','系统','本机开发账号，可管理人员并查看全部业务功能。',Object.keys(rights)]
].map(([id,label,group,description,grants])=>({id,label,group,description,grants}));
export const roleById=id=>roleTemplates.find(role=>role.id===id);
export const grantsFor=ids=>[...new Set(ids.flatMap(id=>roleById(id)?.grants??[]))];

// Standalone example data can still be assembled without a personnel directory.
const sampleNames={technician:'王工',reviewer:'陈工',planner:'李工',quality:'周工',operator:'现场作业员'};
export function demoProfile(id){
  const role=roleById(id==='all'?'admin':id);
  if(!role)return {id:'viewer',label:'仅查看',actor:'访客',grants:[]};
  return {...role,id,actor:sampleNames[id]?role.label+' · '+sampleNames[id]:role.label,grants:[...role.grants]};
}
export const demoProfiles=[...roleTemplates.map(role=>demoProfile(role.id)),demoProfile('viewer')];

export function identityStamp(person,right=person.actionRight){
  if(!person.roleIds)return {actor:person.actor,roleId:person.id};
  const roleId=person.roleIds.find(id=>roleById(id)?.grants.includes(right))??person.roleIds[0];
  return {actor:person.actor,personId:person.id,roleId,roleIds:[...person.roleIds]};
}
export const allowed=(person,right)=>Array.isArray(person?.grants)&&person.grants.includes(right);
export function requireGrant(person,right){
  if(!allowed(person,right))throw new Error('当前角色没有“'+(rights[right]??'此项操作')+'”权限。');
}
export const commandRights=Object.fromEntries(Object.entries({
  'resources.edit':['eng-spec','eng-toggle-resource','eng-model','eng-revoke-model'],
  'assets.edit':['eng-asset'],
  'gauges.calibrate':['eng-calibrate'],
  'people.manage':['people-open','people-add','people-edit','people-status','people-assign'],
  'changes.manage':['eng-impact'],
  'drawings.receive':['eng-receive','eng-match'],
  'documents.read':['eng-preview','eng-packet','eng-setups'],
  'documents.download':['eng-download','eng-packet-export','site-download','download-product-file','download','download-inspection'],
  'orders.plan':['eng-reorder','eng-choose','new-order','edit-order','product-order','bind-item','bind-process','plan-item','release-whole','release-batch','publish'],
  'products.edit':['eng-setup','eng-check','eng-requirements','eng-create','eng-revise','eng-edit-plan','eng-operation','eng-attach','eng-up','eng-down','eng-remove','eng-submit','eng-register','eng-resolve','new-product','edit-product','derive-product','new-category','edit-category','batch-move',
    'choose-template','order-template','new-process','item-process','order-process','edit-process','fork-process','pv-submit'],
  'versions.review':['eng-decide-review','eng-decide-both','eng-decide-reject','pv-approve','pv-reject'],
  'versions.publish':['eng-disable','eng-enable','eng-decide-publish','pv-publish'],
  'tasks.report':['eng-acquire','eng-exchange','production-task','claim','site-quantity'],
  'quality.decide':['eng-decide-cosign','add-inspection-row','remove-inspection-row'],
  'layout.edit':['layout-edit','layout-save'],
  'demo.reset':['reset-report']
}).flatMap(([right,actions])=>actions.map(action=>[action,right])));

export const formRights=[
  ['#person-editor,#station-editor','people.manage'],
  ['[data-engineering="asset"]','assets.edit'],
  ['[data-engineering="spec"],[data-engineering="toggle-resource"],[data-engineering="model"],[data-engineering="revoke-model"]','resources.edit'],
  ['[data-engineering="calibrate"]','gauges.calibrate'],
  ['[data-engineering="requirements"],[data-engineering="setup"],[data-engineering="check"]','products.edit'],
  ['[data-engineering="acquire"],[data-engineering="exchange"]','tasks.report'],
  ['[data-engineering="impact"]','changes.manage'],
  ['[data-engineering="package-control"]','versions.publish'],
  ['[data-engineering="receive"]','drawings.receive'],
  ['[data-engineering="resolve"],[data-engineering="create-plan"],[data-engineering="edit-plan"],[data-engineering="attach"],[data-engineering="operation"],[data-engineering="submit"]','products.edit'],
  ['[data-engineering="choose-package"],#order-editor,#order-schedule','orders.plan'],
  ['#product-editor,#category-editor,#template-form,#process-editor','products.edit'],
  ['#report,.partial-report,#site-handoff','tasks.report'],
  ['.inspection-form,.quality-review-form,.inspection-record-form','quality.decide'],
  ['#order-delivery','deliveries.create'],
  ['#layout-position','layout.edit']
];
export const formRight=form=>formRights.find(([selector])=>form.matches(selector))?.[1];
