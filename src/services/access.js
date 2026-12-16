// Demo profiles exercise the UI. The API uses only server-issued grants.
const rights={
  'resources.edit':'资源与实物管理',
  'changes.manage':'确认换版范围',
  'documents.read':'查看受控原件','documents.download':'下载受控原件','drawings.receive':'接收来图',
  'orders.plan':'订单与排产','products.edit':'产品与工艺','versions.review':'工艺审核',
  'versions.publish':'工艺发布','tasks.report':'现场作业','quality.decide':'检验与放行',
  'deliveries.create':'交付登记','layout.edit':'车间布局','demo.reset':'重置预置报工'
};
const profiles=[
  ['all','协同演示','演示协同员',Object.keys(rights)],
  ['planner','计划员','计划员 · 李工',['orders.plan','deliveries.create','drawings.receive','changes.manage']],
  ['technician','工艺员','工艺员 · 王工',['products.edit','drawings.receive','resources.edit']],
  ['reviewer','审核员','审核员 · 陈工',['versions.review','versions.publish','changes.manage']],
  ['operator','操作员','现场作业员',['tasks.report']],
  ['quality','质检员','质检员 · 周工',['quality.decide']],
  ['viewer','仅查看','演示访客',[]]
];
export const demoProfiles=profiles.map(([id,label,actor,grants])=>({
  id,label,actor,grants:['viewer','all'].includes(id)?grants:[...grants,'documents.read',...(id==='planner'?[]:['documents.download'])],description:id==='all'?'全部演示操作，适合走通业务流程':grants.map(right=>rights[right]).join('、')||'浏览业务数据，不能修改记录'
}));
export function demoProfile(id){
  return demoProfiles.find(role=>role.id===id)??demoProfiles.at(-1);
}
export const allowed=(person,right)=>Array.isArray(person?.grants)&&person.grants.includes(right);
export function requireGrant(person,right){
  if(!allowed(person,right))throw new Error('当前角色没有“'+(rights[right]??'此项操作')+'”权限。');
}
export const commandRights=Object.fromEntries(Object.entries({
  'resources.edit':['eng-spec','eng-asset','eng-toggle-resource','eng-model','eng-revoke-model'],
  'changes.manage':['eng-impact'],
  'drawings.receive':['eng-receive','eng-match'],
  'documents.read':['eng-preview','eng-packet','eng-setups'],
  'documents.download':['eng-download','eng-packet-export'],
  'orders.plan':['eng-reorder','eng-choose','new-order','edit-order','product-order','bind-item','bind-process','plan-item','release-whole','release-batch','publish'],
  'products.edit':['eng-setup','eng-check','eng-requirements','eng-create','eng-revise','eng-edit-plan','eng-operation','eng-attach','eng-up','eng-down','eng-remove','eng-submit','eng-register','eng-resolve','new-product','edit-product','derive-product','new-category','edit-category','batch-move',
    'choose-template','order-template','new-process','item-process','order-process','edit-process','fork-process','pv-submit'],
  'versions.review':['eng-decide-review','eng-decide-both','eng-decide-reject','pv-approve','pv-reject'],
  'versions.publish':['eng-disable','eng-enable','eng-decide-publish','pv-publish'],
  'tasks.report':['eng-acquire','eng-exchange','production-task','claim','site-quantity'],
  'quality.decide':['eng-calibrate','eng-decide-cosign','add-inspection-row','remove-inspection-row'],
  'layout.edit':['layout-edit','layout-save'],
  'demo.reset':['reset-report']
}).flatMap(([right,actions])=>actions.map(action=>[action,right])));

export const formRights=[
  ['[data-engineering="spec"],[data-engineering="asset"],[data-engineering="toggle-resource"],[data-engineering="model"],[data-engineering="revoke-model"]','resources.edit'],
  ['[data-engineering="calibrate"]','quality.decide'],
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
