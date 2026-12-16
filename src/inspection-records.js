import {retainFindings} from './quality-release.js';
import { dateIndex, localDay } from './order-timeline.js';

export function inspectionReports(batch){
  const final=batch.operations.at(-1);
  const uniqueFinal=final&&batch.operations.filter(op=>op.name===final.name&&op.machine===final.machine).length===1;
  return (batch.reports??[]).flatMap((report,index)=>
    report.inspection===true||(report.inspection===undefined&&(report.hold!==undefined||uniqueFinal&&report.operation===final.name&&report.machine===final.machine))
      ?[{report,index,pending:report.inspection?(report.hold??0)-(batch.dispositions??[])
        .filter(entry=>entry.report===index).reduce((sum,entry)=>sum+entry.quantity,0):0}]:[]);
}

export function inspectionPending(batch,reportIndex){
  const reports=inspectionReports(batch);
  if(reportIndex>=0) return reports.find(entry=>entry.index===reportIndex)?.pending??0;
  return Math.max(0,(batch.hold??0)-reports.reduce((sum,entry)=>sum+entry.pending,0));
}

export function saveInspectionDetails(batch,index,details,attachment,revision){
  if(!inspectionReports(batch).some(entry=>entry.index===index)) throw new Error('这笔终检记录已不可用。');
  const report=batch.reports[index];
  const previous=report.details;
  if((previous?.revision??0)!==revision) throw new Error('检验记录已更新，请重新打开后编辑。');
  const day=dateIndex(details.date);
  if(!details.inspector||day===null||day>localDay()) throw new Error('请填写检验员与有效的实际检验日期。');
  if(!Number.isSafeInteger(details.sent)||details.sent<report.quantity||details.sent>(report.available??batch.quantity)){
    throw new Error('本次送检数应不少于实检数，且不超过该次报工时可检数量。');
  }
  for(const row of details.measurements){
    if(!row.item||!row.requirement||!row.actual||!['合格','不合格','待判定'].includes(row.result)){
      throw new Error('每条实测明细须填写检验项目、要求、实测值和判定。');
    }
  }
  const saved={...details,id:previous?.id??crypto.randomUUID(),attachment:attachment??previous?.attachment,revision:revision+1};
  const reports=batch.reports.map((entry,i)=>i===index?
    {...entry,details:saved,openFindings:retainFindings(entry,saved)}:entry);
  return {...batch,reports};
}

export function consumeRechecks(queue,quantity){
  let remaining=quantity;
  const sources=[];
  const pending=[];
  for(const entry of queue){
    const used=Math.min(remaining,entry.quantity);
    if(used) sources.push({...entry,quantity:used});
    remaining-=used;
    if(used<entry.quantity) pending.push({...entry,quantity:entry.quantity-used});
  }
  return {sources,pending};
}
