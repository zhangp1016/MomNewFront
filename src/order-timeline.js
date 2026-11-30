// Stages are derived from production records and the selected technical version.
export const stages=[
  {id:'prepare',label:'订单登记 / 技术准备',short:'技术准备',hint:'补齐资料、选择工艺'},
  {id:'release',label:'待发布生产',short:'待发布',hint:'已关联发布工艺'},
  {id:'waiting',label:'待开工',short:'待开工',hint:'工位安排 / 领单'},
  {id:'production',label:'生产执行',short:'生产执行',hint:'加工、检验与异常'},
  {id:'complete',label:'已完工',short:'已完工',hint:'有效合格数量达标'}
];
export function orderStage(order){
  if(order.lifecycle&&order.lifecycle!=='已发布'){
    return order.processVersionId?'release':'prepare';
  }
  if(order.good===order.quantity&&order.quantity>0) return 'complete';
  if(order.good>0||order.operations.some(op=>op.done>0||['执行中','异常','待判定','已完成'].includes(op.state))) return 'production';
  return 'waiting';
}
export function riskOf(order){
  return order.state==='受阻'||order.state==='待判定';
}
export function stageCounts(orders){
  return stages.map(stage=>{
    const matching=orders.filter(order=>orderStage(order)===stage.id);
    return {...stage,count:matching.length,risk:matching.filter(riskOf).length};
  });
}
