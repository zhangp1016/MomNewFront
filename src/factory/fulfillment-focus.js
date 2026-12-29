// Use the authorized whole-order projection, never infer an order total from a station task.
const reviewAt={
  conflict:'原始数量核实后',technical:'技术暂停复核后',blocked:'确认恢复时间后',
  discrepancy:'交接差异处理后',frozen:'冻结处置后',first:'首件判定后',
  return:'复检判定后',inspect:'终检判定后',release:'放行确认后',
  pending:'转出后',transit:'接收后',replace:'补投下达后',unplanned:'批次下达后',
  rework:'返工报工后',replacement:'补投报工后',ready:'领取任务后',running:'下一次报工后',
  waiting:'前序完工后',ship:'发运前',correction:'冲销核对后'
};
export function actionQuantity(a){
  // Legacy attention rows carry only the affected WIP, never display it as the sample size.
  if(a.code==='first'){
    const batch=a.batchQuantity??a.quantity;
    return a.label+(a.inspectionQuantity?' '+a.inspectionQuantity+' 件':'')+(batch?' · 批量 '+batch+' 件':'');
  }
  return a.label+(a.quantity?' '+a.quantity+' 件':'');
}
export const focusLine=a=>a?[a.station,actionQuantity(a)].filter(Boolean).join(' · '):'';
export const checkpoint=a=>a&&reviewAt[a.code];
export const balanceLine=o=>o?.items&&o.outstanding>0&&Number.isInteger(o.available)?
  (o.attention?.code==='conflict'?'数量待核实':'欠交 '+o.outstanding+' · 可交 '+o.available+' 件'):'';
// Finishing production does not imply the customer has received the goods.
export function deliveryStage(o){
  if(!o?.items||o.deliveredOn||o.state==='delivered'||o.attention?.code==='conflict')return '';
  if(o.state!=='completed'&&!o.shipped)return '';
  const remaining=o.quantity-o.shipped;
  if(remaining<=0||!Number.isInteger(o.available)||o.available>remaining)return '';
  const lots=o.items.flatMap(l=>l.batches||[]);
  const release=lots.reduce((n,b)=>n+(b.technicalHold?0:Math.max(0,b.good-b.released-b.frozen)),0);
  return [o.shipped?'已交 '+o.shipped+'/'+o.quantity:'',release>0?'待放行 '+release+' 件':'',
    o.available?'待发货 '+o.available+' 件':''].filter(Boolean).join(' · ');
}
export function orderImpact(o,t){
  if(!o||!t?.batchId||t.state==='completed'||!o.items)return '';
  const batch=o.items.flatMap(l=>l.batches||[]).find(b=>b.id===t.batchId);
  const index=batch?.tasks?.findIndex(v=>v.id===t.id)??-1;
  if(index<0)return '';
  const next=batch.tasks[index+1];
  return [balanceLine(o)&&'整单'+balanceLine(o),next?'后续 '+next.stationCode+' '+next.name:'终序后核对质检与放行'].filter(Boolean).join(' · ');
}
export function sampleBoundary(station,task,channel,{alertsOnly=false}={}){
  if(!channel||!task||station?.type==='qc')return '';
  const source=!alertsOnly&&channel.adapter?.simulated?'模拟采样':'设备采样';
  if(station?.quality==='stale')return source+'已过期，请核实现场状态，工序按实际记录跟进。';
  if(station?.quality!=='valid')return '暂无有效'+source+'，无法据此判断加工进度。';
  if(task.technicalHold||task.state==='blocked')return source+(station.state==='running'?'显示运行':'有效')+'，本批仍暂停，需现场确认恢复条件。';
  return alertsOnly?'':source+'属于当前设备，不作为本批加工凭据。';
}

export const stationQuestion=q=>/(?:这台|本机|设备|机床|工位|[a-z]+[-_]\w+).*(?:影响.*订单|哪些单子|卡.*订单|卡.*几单|还要检|待检.*多少|积压|订单影响|对应.*订单)|哪些订单.*(?:受.*影响|受阻.*工位)/i.test(q);
