import {mentions} from '../assistant/answers.js';

export const isDraft=q=>/订单草稿|再开(?:一|1)单|返单|(?:预填|创建|新增|登记|新建|(?<!打)开)(?:一?[个张份笔])?(?:新)?订单/.test(q);

// Action names are stable preference keys. A pin changes ordering, never authorization.
const catalog=[
  ['today','truck','今日交付','今天到期的订单，能交多少，还卡在哪？','分清可交、待检与交接，另列已逾期'],
  ['brief','chart','生产简报','查看生产简报','对照两天净报工与交付，按岗位核对卡点'],
  ['compare','process','比较安排','查看交付试算与方案比较','核对工时、插单、备选工位与分批交付'],
  ['review','history','决策复盘','查看决策复盘','对照历史试算、当时选择与实际交付'],
  ['risk','alert','交付风险','为什么有交付风险？','核对交期、人工预计与还需落实的条件'],
  ['delivery','truck','核对可交量','当前订单按图版可交多少件？','按明细与图版核算已放行、已交和可交数量'],
  ['inspection','shield','查看待检批次','哪些批次待判定或待放行？','区分待检、待放行与冻结'],
  ['draft','plus','预填新订单','预填订单草稿','带入客户和产品，交由本人核对保存'],
  ['orders','order','异常订单','异常订单按交期排','核对欠交量和当前卡点'],
  ['impact','process','查看换版影响','当前产品哪些批次受到换版影响？','核对已发布图版和未交完批次'],
  ['readiness','layers','核对备料','哪些工序有备料缺口？','核实库存、量具和可用位置'],
  ['models','machine','检索工程模型','有哪些推荐工程模型？','按规格查询推荐版本与文件'],
  ['tasks','tasks','我的待办','我的待办有哪些？','已分派、可领取和待处理工序'],
  ['transfers','switchUser','核对交接差异','哪些交接单有数量差异？','核对应交和实收数量'],
  ['stations','chart','核对设备采集','哪些工位采集异常？','核对信号质量与最近采样时间'],
];

export function actionsFor({p,d}){
  const can=right=>p.grants.includes(right);
  const reports=['orders.detail','orders.read','tasks.read'].every(can);
  const planning=reports&&d.factory?.factoryWide&&!d.factory?.areaId&&p.stationIds===null&&
    ['orders.plan','audit.read','versions.review'].some(can);
  const visible={
    compare:planning,review:planning,
    today:reports,brief:reports,risk:reports,
    delivery:can('orders.detail'),orders:can('orders.read'),
    inspection:can('quality.decide')||can('orders.detail'),
    draft:can('orders.plan')&&p.stationIds===null&&!!(d.productCatalog?.active??d.products?.length),
    impact:can('orders.detail')&&can('engineering.read'),
    readiness:can('tasks.read')&&can('resources.read'),models:can('models.read'),tasks:can('tasks.read'),
    transfers:can('tasks.read')&&(d.factory?.multi||d.transfers?.length>0),stations:can('stations.read')
  };
  return catalog.filter(([id])=>visible[id]).map(([id,icon,label,prompt,description])=>({id,icon,label,prompt,description}));
}

export function pageAnchor({d,s,orderId}){
  const order=orderId&&d.orders?.find(o=>o.id===orderId);
  if(order)return {orderId:order.id,objectCode:order.orderNo};
  const product=s.view==='products'&&d.products?.find(v=>v.id===s.id);
  if(product)return {productId:product.id,objectCode:product.code,drawing:product.currentDrawing||''};
  const station=['workshop','monitor'].includes(s.view)&&d.stations?.find(st=>st.id===s.id);
  if(station)return {stationId:station.id,objectCode:station.code};
  return {};
}

export function suggested(actions,{view,pins=[],anchor={},last='',limit=4}){
  const preferred=anchor.orderId?['delivery','inspection','draft','compare']:
    anchor.productId?['impact','draft','readiness']:anchor.stationId?['stations','risk','tasks','readiness']:
    ({orders:['today','risk','draft','compare','orders'],resources:['readiness','models'],products:['impact','draft','models'],
      tasks:['tasks','transfers','inspection','readiness'],quality:['inspection','tasks'],transfers:['transfers','tasks'],
      workshop:['today','brief','stations','tasks'],factory:['today','brief','risk','stations'],monitor:['stations','tasks']})[view]||[];
  const next=({today:['compare','brief'],brief:['today','risk'],risk:['compare','today'],compare:['review','risk'],review:['compare','today'],delivery:['inspection','draft'],inspection:['delivery','draft'],readiness:['tasks','models'],
    tasks:['readiness','inspection'],impact:['draft','models'],orders:['inspection','tasks'],stations:['tasks','readiness']})[last]||[];
  const order=[...new Set([...next,...pins,...preferred,'orders','tasks','stations','readiness','models',...actions.map(a=>a.id)])];
  return order.map(id=>actions.find(a=>a.id===id)).filter(a=>a&&a.id!==last&&
    (a.id!=='delivery'||anchor.orderId)&&(a.id!=='impact'||anchor.productId)).slice(0,limit);
}

export function explicitTarget(d,q){
  const rows=(d.orders||[]).filter(o=>mentions(q,o.orderNo));
  const products=(d.products||[]).filter(p=>mentions(q,p.code));
  const stations=(d.stations||[]).filter(s=>mentions(q,s.code));
  if(/换版|产品|再开一单/.test(q)&&products.length===1&&!rows.length)
    return {productId:products[0].id,objectCode:products[0].code,drawing:products[0].currentDrawing||''};
  if(/工位|设备|机床|能接|采集|影响.*订单|待检.*多少/.test(q)&&stations.length===1&&!rows.length)
    return {stationId:stations[0].id,objectCode:stations[0].code};
  if(rows.length===1)return {orderId:rows[0].id,objectCode:rows[0].orderNo};
  return null;
}

export const sameObject=(a,b)=>['orderId','productId','stationId'].every(key=>(a?.[key]||'')===(b?.[key]||''));
export const sensitive=value=>/(?:sk-[\w-]{8,}|(?:bearer\s+|(?:api[\s_-]?key|token|password|密码|密钥)\s*[:=：]\s*)\S{4,}|-----BEGIN \w+ PRIVATE KEY)/i.test(value);
const shorten=(value,length)=>String(value??'').slice(0,length);
const safeTone=value=>['normal','notice','warn','good','danger','info','warning','bad','ok','muted'].includes(value)?value:'';
const fact=({label,value,caption,tone})=>({label:shorten(label,200),value:shorten(value,500),caption:shorten(caption,600),tone:safeTone(tone)});

// This allowlist intentionally excludes buttons, input values, proposals and navigation targets.
export function snapshot({title,subtitle,tone,rows=[],metrics=[],sources=[],note}){
  return {title:shorten(title,300),subtitle:shorten(subtitle,300),tone:safeTone(tone),
    rows:rows.slice(0,16).map(fact),metrics:metrics.slice(0,8).map(fact),sources:sources.slice(0,6).map(s=>shorten(s,320)),
    note:shorten(note,900)};
}

export function threadTitle(actions,result,anchor){
  const label=actions.find(a=>a.id===result.action)?.label||'业务查询';
  return [anchor.objectCode,label].filter(Boolean).join(' · ').slice(0,96);
}
