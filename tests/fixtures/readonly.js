// Contract samples used only by tests and the optional local mock server.
// The deployed application never imports these responses.
export function readSamples(){
  const me={
    id:'user-4',name:'验收用户',grants:['stations.read','orders.read','orders.detail','products.read','versions.read','tasks.read'],
    workshop:{id:'ws-7',name:'精密加工二车间',timeZone:'Asia/Shanghai',businessDate:'2026-12-16'},stationIds:['station-9']
  };
  const meta={workshopId:me.workshop.id,asOf:'2026-12-16T10:18:20+08:00'};
  const snapshotId='snap-41';
  const list=items=>({...meta,snapshotId,total:items.length,items,nextCursor:null});
  const station={id:'station-9',code:'MC-17',name:'数控加工单元',state:'idle',quality:'stale',capturedAt:'2026-12-16T09:55:00+08:00'};
  const product={id:'product-6',name:'主轴端盖',code:'PT-260',material:'铝合金',versions:[{id:'version-5',version:'B.3',state:'published'}]};
  const reference={stationId:station.id,stationCode:station.code};
  const version={...product.versions[0],productId:product.id,productName:product.name,
    operations:[{id:'step-8',name:'铣削',...reference}],files:[{id:'file-3',name:'端盖工艺卡.pdf',version:'B.3'}]};
  const customer={id:'company-9',name:'北辰传动'};
  const row={id:'ord-26',orderNo:'SO-1216-01',customer,productName:product.name,processVersion:'B.3',
    quantity:12,good:8,shipped:3,state:'pendingInspection',stage:'production',stations:[{id:station.id,code:station.code}],
    registeredOn:'2026-12-12',due:'2026-12-20',schedule:{planStart:'2026-12-13',actualStart:'2026-12-14',planEnd:'2026-12-18'},
    risks:[{code:'review',label:'实测待复核'}]};
  const task={id:'task-17',orderId:row.id,orderNo:row.orderNo,batchId:'batch-2',batchNo:'B02',name:'铣削',
    state:'pendingInspection',...reference,operator:'林师傅',quantity:12,done:9};
  const amounts={quantity:12,good:8,hold:1,frozen:1,released:7,shipped:3,available:4};
  const detail={...row,revision:'rev-9',items:[{id:'line-1',productId:product.id,productName:product.name,
    versionId:version.id,version:version.version,...amounts,batches:[
      {id:task.batchId,batchNo:task.batchNo,...amounts,tasks:[task]}
    ]}]};
  return {
    me,stations:list([station]),products:list([product]),tasks:list([task]),orders:list([row]),
    'orders/summary':{...meta,snapshotId,total:1,scopeCount:1,
      counts:{open:1,prepare:0,due:0,exception:1,complete:0},customers:[customer]},
    ['orders/'+row.id]:{...meta,item:detail},['versions/'+version.id]:{...meta,item:version}
  };
}
