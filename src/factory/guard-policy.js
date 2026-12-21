// UI defaults are for offline comparisons only. Effective settings always come from the server.
export const templates={
  breakage:{name:'断刀监护',icon:'shield',metric:'主轴负载',label:'负载降幅',range:[40,90],unit:'点',
    levels:[[50,2],[65,3],[80,4]],samples:[40,42,38,40,12,7,5,6,7,39,42,38],
    help:'同一程序段、同一刀具持续切削时，比较负载与前 4 点中位数。排除换刀、空转与缺采。'},
  chipping:{name:'崩刃监护',icon:'wrench',metric:'齿间冲击偏差',label:'冲击偏差',range:[15,50],unit:'组',
    levels:[[20,2],[30,3],[40,4]],samples:[6,8,7,6,26,37,42,46,48,44,19,8],
    help:'需连续的齿间冲击特征。普通秒级负载无法识别单齿异常，演练由模拟器提供特征。'},
  overload:{name:'持续过载',icon:'timeline',metric:'主轴负载',label:'主轴负载',range:[55,95],unit:'点',
    levels:[[60,2],[65,3],[80,4]],samples:[38,42,50,54,65,74,82,83,91,85,54,42],
    help:'持续切削中负载连续达到上限时提醒。零进给、换刀及缺采会中止计数。'},
  wear:{name:'磨损趋势',icon:'clock',metric:'同段负载中位数',label:'负载增幅',range:[10,40],unit:'件',
    levels:[[12,2],[20,3],[32,4]],samples:[40,41,42,44,48,51,53,53,55,56,58,59],
    help:'按同刀、同段的连续工件比较负载中位数。演练使用独立的工件分界，不影响报工数量。'}
};
export const actions={hold:'进给保持',stop:'受控停止',adaptive:'自适应进给'};
export const levels={off:'未授权',manual:'仅人工确认',auto:'含自动请求'};
export const modes={alert:'仅报警',manual:'人工确认',auto:'自动请求'};
export const conditions={stable:'稳定切削',rising:'负载升高',high:'持续高负载',alarm:'异常报警',gap:'采样中断',timeout:'反馈超时'};
export const responses={normal:'反馈一致',ack:'仅有回执',reject:'请求被拒',timeout:'响应超时'};
export const sameRule=(a,b)=>['threshold','count','mode','action','enabled'].every(k=>a[k]===b[k]);
export const levelFor=(guard,key)=>guard.permits[key]?.level||'off';
export function allowed(guard,rule){
  const granted=levelFor(guard,rule.action);
  return rule.mode==='alert'||granted==='auto'||(rule.mode==='manual'&&granted==='manual');
}
export function draftFor(state,guard){
  const value=guard.templates[state.key],entry=state.drafts[state.key];
  if(!entry)return {rule:value,dirty:false,stale:false};
  return {rule:entry.rule,dirty:!sameRule(entry.rule,value),stale:!sameRule(entry.base,value)};
}

export function guardState(ctx){
  const {s,d}=ctx;
  const channel=d.observations?.channel;
  if(!channel||channel.stationId!==s.id||!d.observations.guard||!s.monitor)return null;
  if(s.monitor.guard?.channel!==channel.id){
    s.monitor.guard={channel:channel.id,tab:s.monitor.guardReview?'review':'templates',key:'breakage',drafts:{},sample:'typical',
      response:'normal',adaptive:{target:60,floor:80,condition:'rising'},
      focus:typeof s.monitor.guardReview==='string'?s.monitor.guardReview:'',tune:false};
    delete s.monitor.guardReview;
  }
  return s.monitor.guard;
}
export function compare(key,rule,sample){
  const values=[...templates[key].samples];
  const reference=['breakage','wear'].includes(key)?40:null;
  const threshold=key==='breakage'?40*(100-rule.threshold)/100:key==='wear'?40*(100+rule.threshold)/100:rule.threshold;
  const start=key==='breakage'?4:key==='wear'?1:0;
  if(sample==='brief')for(let i=0;i<values.length;i++)if(i!==7)values[i]=values[0];
  if(sample==='gap')for(const i of [4,6,8,10])values[i]=null;
  let count=0,hit=-1;
  for(let i=start;i<values.length;i++){
    const v=values[i];
    count=(v!==null&&sample!=='idle'&&(key==='breakage'?v<=threshold:v>=threshold))?count+1:0;
    if(count>=rule.count){hit=i;break;}
  }
  return {values,reference,threshold,hit};
}

export function estimate({target,floor,condition},overload){
  const rows=[];
  let ratio=100,high=0;
  for(let t=0;t<20;t++){
    const demand=condition==='stable'?44:Math.min(condition==='high'?84:66,42+4*t);
    const load=Math.round((demand*ratio/100+2*Math.sin(t))*10)/10;
    high=overload?.enabled&&load>=overload.threshold?high+1:0;
    const stop=(condition==='gap'||condition==='alarm')&&t>=8||condition==='timeout'&&t>=7||high>=overload?.count;
    ratio=Math.max(floor,100-Math.max(0,Math.round(load-target)));
    rows.push([t,stop&&condition==='gap'?null:load,stop?null:ratio,null]);
    if(stop)break;
  }
  return rows;
}
export const running=guard=>guard.runs.find(r=>!r.finished);
export const pending=run=>run&&run.detected&&run.deadline&&!run.requested&&!run.finished;
export function resultLabel(run){
  if(!run)return '';
  const reasons={gap:'采样中断',revoked:'已撤销或到期',changed:'模板已调整',cancelled:'已结束',
    declined:'仅记录',expired:'确认已过期',blocked:'条件不满足',unconfirmed:'动作未证实',
    rejected:'请求被拒',timeout:'反馈超时',not_detected:'未触发',alert:'仅报警',
    complete:'本轮已结束',restart:'模拟器已重启',alarm:'报警退出',guard:'监护报警退出'};
  const end=reasons[run.end]||reasons[run.decision];
  if(end)return end;
  if(run.adaptive)return run.started?'本轮调节中':'等待采样';
  if(run.verified)return run.action==='hold'?'进给已保持':'已反馈停止';
  if(run.acknowledged)return '已受理，待反馈';
  if(run.requested)return '已请求，待回执';
  if(pending(run))return '等待人工确认';
  return run.detected?'仅报警':'采样分析中';
}
