// Assistant output is data. The UI owns all markup, navigation and form actions.
export const link=(kind,id,label)=>({kind,id,label});
export const metric=(label,value,tone='')=>({label,value,tone});
export const fact=(label,value,caption='')=>({label,value,caption});
export const status=(title,note,links=[])=>({title,note,links,tone:'notice'});
export const text=values=>values.filter(v=>v!=null&&v!=='').join(' · ');
// Match whole identifiers. MC-17 and MC-170 must never select each other.
export function mentions(q,code){
  if(!code)return false;
  const value=String(code).toUpperCase(),line=q.toUpperCase();
  const word=c=>!!c&&/[A-Z0-9_-]/.test(c);
  for(let i=line.indexOf(value);i>=0;i=line.indexOf(value,i+1)){
    if(word(value[0])&&word(line[i-1]))continue;
    if(word(value.at(-1))&&word(line[i+value.length]))continue;
    return true;
  }
  return false;
}
export const invalidQuantity=q=>/(?:[-−－+]\s*|\d+[.．,])\d+\s*件/.test(q);
export const numberIn=q=>{
  if(invalidQuantity(q))return null;
  const match=q.match(/(?:发货|发出|发|交付|交|出库|出货|报工|报|数量|共|订购)\s*(?:数量|货)?\s*(\d+)(?:\s*件|[吗呢？?\s]|$)/)||
    q.match(/(?:^|[^\d.A-Za-z_-])(\d+)\s*件/);
  const n=Number(match?.[1]);
  return Number.isSafeInteger(n)&&n>0?n:null;
};
export const isQuestion=q=>/[?？]|(?:能否|可不可以|能再|能发|哪[些条个批]|怎么样|如何|为什么|多少|还[有剩]|差几|分析|解读|查一?下|帮我|草稿|交接|进度|可交付|待复核|来图登记|交付风险|影响范围|生产关注|查看异常|齐套|准备情况)/.test(q);
export const prohibited=q=>/解除冻结|批准发布|(?:直接|立即|自动|帮我)(?:发布|审批|下达|确认交付|交付|放行|提交|发货|删|控制|启动|停机|急停)|写入[机系数]|(?:执行|下发)(?:程序|指令)|(?:停机|急停|启动机床|复位机床|修改倍率|删除订单)/.test(q);
export const boundary=()=>status('此操作需要在原业务流程中处理','助手只提供查询、定位和未提交的草稿。审核、放行与交付需要授权人员核对，助手没有设备控制或程序下发入口。');

export function deliveryAnswer({name,amounts,lines,qty,risks=[],links=[],sources=[],extra,detail=false}){
  const {available,good,frozen,shipped,hold,released,technical=0}=amounts;
  const short=qty-available;
  const title=qty&&short>0?`可交付 ${available} 件，还差 ${short} 件`:
    qty?`可交付 ${available} 件，满足本次 ${qty} 件`:`当前可交付 ${available} 件`;
  const parts=[`报工合格 ${good} 件`,`实测冻结 ${frozen} 件`,`已放行 ${released} 件`,
    `已交付 ${shipped} 件`,...(technical?[`技术暂停 ${technical} 件`]:[])];
  return {title,subtitle:name,tone:short>0?'notice':'success',
    metrics:[metric('可交付',available,'good'),metric('已交付',shipped),metric('冻结',frozen,frozen?'warn':''),metric('待判定',hold,hold?'warn':'')],
    rows:[fact('放行与扣减',parts.join('，')+'。',hold?`另有 ${hold} 件待判定，未计入合格数量。`:''),...lines],
    note:text([...risks,extra,detail&&frozen?'只读记录未提供具体测量值，请到原记录核对冻结原因。':'']),
    links,sources};
}

export function stationAnswer(row,links,sources,extra){
  const active=row.live&&row.state!=='未采集';
  const label=row.code+' · '+row.name;
  const title=active?row.code+' 当前记录为'+row.state:row.code+' 暂时无法确认能否接单';
  const caption=active?'仍需核对排产、工艺适用性和实际占用。':
    '不能把上次状态作为当前空闲的依据，请核对采集时间、工位占用和工艺适用性。';
  return {title,subtitle:label,tone:active?'normal':'notice',links,sources,
    rows:[fact('最近状态',text([row.state,row.quality]),row.capturedAt),...(extra||[])],note:caption};
}

export function timestamp(value,zone='Asia/Shanghai'){
  if(!value||!Number.isFinite(Date.parse(value)))return '时间未提供';
  return new Intl.DateTimeFormat('zh-CN',{timeZone:zone,month:'2-digit',day:'2-digit',year:'numeric',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value));
}
