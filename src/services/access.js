// Demo profiles exercise the UI. The API uses only server-issued grants.
const rights={
  'orders.plan':'订单与排产','products.edit':'产品与工艺','versions.review':'工艺审核',
  'versions.publish':'工艺发布','tasks.report':'现场作业','quality.decide':'检验与放行',
  'deliveries.create':'交付登记','layout.edit':'车间布局','demo.reset':'重置预置报工'
};
const profiles=[
  ['all','协同演示','演示协同员',Object.keys(rights)],
  ['planner','计划员','计划员 · 李工',['orders.plan','deliveries.create']],
  ['technician','工艺员','工艺员 · 王工',['products.edit']],
  ['reviewer','审核员','审核员 · 陈工',['versions.review','versions.publish']],
  ['operator','操作员','现场作业员',['tasks.report']],
  ['quality','质检员','质检员 · 周工',['quality.decide']],
  ['viewer','仅查看','演示访客',[]]
];
export const demoProfiles=profiles.map(([id,label,actor,grants])=>({
  id,label,actor,grants,description:id==='all'?'全部演示操作，适合走通业务流程':grants.map(right=>rights[right]).join('、')||'浏览业务数据，不能修改记录'
}));
export function demoProfile(id){
  return demoProfiles.find(role=>role.id===id)??demoProfiles.at(-1);
}
export const allowed=(person,right)=>Array.isArray(person?.grants)&&person.grants.includes(right);
export function requireGrant(person,right){
  if(!allowed(person,right))throw new Error('当前角色没有“'+(rights[right]??'此项操作')+'”权限。');
}
export const commandRights=Object.fromEntries(Object.entries({
  'orders.plan':['new-order','edit-order','product-order','bind-item','bind-process','plan-item','release-whole','release-batch','publish'],
  'products.edit':['new-product','edit-product','derive-product','new-category','edit-category','batch-move',
    'choose-template','order-template','new-process','item-process','order-process','edit-process','fork-process','pv-submit'],
  'versions.review':['pv-approve','pv-reject'],
  'versions.publish':['pv-publish'],
  'tasks.report':['production-task','claim','site-quantity'],
  'quality.decide':['add-inspection-row','remove-inspection-row'],
  'layout.edit':['layout-edit','layout-save'],
  'demo.reset':['reset-report']
}).flatMap(([right,actions])=>actions.map(action=>[action,right])));

export const formRights=[
  ['#order-editor,#order-schedule','orders.plan'],
  ['#product-editor,#category-editor,#template-form,#process-editor','products.edit'],
  ['#report,.partial-report,#site-handoff','tasks.report'],
  ['.inspection-form,.quality-review-form,.inspection-record-form','quality.decide'],
  ['#order-delivery','deliveries.create'],
  ['#layout-position','layout.edit']
];
export const formRight=form=>formRights.find(([selector])=>form.matches(selector))?.[1];
