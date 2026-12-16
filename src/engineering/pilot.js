// Opt-in local walkthrough. Build the example through the application commands,
// including document digests, approvals, stock usage and shipment allocation.
import {machines} from '../data.js';
import {keys,localStore,pilot,serializedWrite} from '../services/local-store.js';
import {demoProfile} from '../services/access.js';
import {validOrders} from '../services/records.js';
import {emptyEngineering,validEngineering} from './store.js';
import {readOriginal,receiveDrawing,ensure} from './documents.js';
import {createPlan,attach,updatePlan} from './routes.js';
import {prepareCard,submitPlan,reviewPlan} from './approval.js';
import {splitItem,proposeItem,dispatchBatch,requestedDrawing,projectOrders} from './batches.js';
import {confirmImpact} from './changes.js';
import {configureResources,acquire,exchange,gaugeEvidence} from '../resources/usage.js';
import {storeSetup,manifest,recordCheck} from '../resources/setups.js';
import {localDate} from '../resources/library.js';
import {updateBatchTask,deliveryRecord} from '../order-fulfillment.js';
import {saveInspectionDetails} from '../inspection-records.js';

const tech=demoProfile('technician'),planner=demoProfile('planner'),reviewer=demoProfile('reviewer');
const quality=demoProfile('quality'),operator=demoProfile('operator');
const productId='PR-002',customer='恒越传动',name='液压阀块',drawingNo='KH-042';
const localFile=(fileName,description)=>readOriginal(new File([
  ['MiniMOM · 内部演示资料',name+' · VLV-2040',description,'仅供工作流核对，不含可执行的加工程序。'].join('\n')
],fileName+'.txt'));
export async function valveExample(){
  const state=emptyEngineering();
  const receipt=async version=>receiveDrawing(state,{productId,customer,drawingNo,partNo:'0412',version,
    source:'客户来图单 · SO-080'},await localFile(drawingNo+'-'+version,'客户图版 '+version),planner).revision;
  const planFor=(drawing,route,base,note)=>createPlan(state,{productId,drawingId:drawing.id,basisId:base?.id,
    title:'标准方案',route,note,material:'6061 铝合金 · T6',scope:'恒越传动 · KH-042 · 指定图版'},tech);
  const supply=async(plan,index,kind,number,version)=>attach(state,plan.id,{
    operationId:plan.operations[index].operationId,kind,version,number,source:'工程部 · 受控样例'
  },await localFile(number+'-'+version,number+' · '+version),tech);
  function prepare(plan,prior){
    let revision;
    updatePlan(state,plan.id,tech,p=>{
      const op=p.operations[0];
      configureResources(state,op,['vmc','fixture','tool','al'].map(resourceId=>({resourceId,quantity:1,perPiece:true})));
      configureResources(state,p.operations[1],[{resourceId:'gauge'}]);
      revision=storeSetup(state,p,op,{prior:prior?.id,machine:'mill-geom',fixture:'fix-geom',tool:'tool-geom',material:'stock-geom',
        title:'第一装夹',slot:'T06',origin:'0,0,45',fixtureOrigin:'0,0,0',rotation:'0',frame:'WCS-01',datum:'底面中心',
        stockSize:'120,80,50',partSize:'110,70,45',stockSource:'初始方坯',partVersion:'VLV-2040-'+p.drawing,
        partSource:'演示包络 · 未标定',extension:'45',cam:'cam-v1','nc-simulation':'sim-v1'},tech);
    });
    return revision;
  }
  async function publish(plan){
    const sub=submitPlan(state,plan.id,await prepareCard(plan),tech,machines);
    if(sub.qualityRequired)reviewPlan(state,sub.id,'cosign','已核对检验依据与批次范围 · 演示',quality,machines);
    return reviewPlan(state,sub.id,'both','客户图版、工序及文件一致 · 演示',reviewer,machines);
  }
  const b=await receipt('B');
  const first=planFor(b,'A.1',null,'首批来图建立生产依据');
  const setupB=prepare(first);
  await supply(first,0,'program','OP10.NC','V3');
  await supply(first,0,'fixture','OP10 装夹图','J1');
  await supply(first,1,'inspection','OP20 检验规范','Q1');
  const p1=await publish(first);
  const request=requestedDrawing(state,productId,customer,b.id);
  const line=proposeItem(state,{id:'SO080-1',name,productId,quantity:80,batches:[]},request,p1.id,machines);
  const order={id:'MO-0255',name,customer,customerNumber:'SO-080',due:localDate(new Date(Date.now()+7*86400000)),
    lifecycle:'已登记',items:[splitItem(line,'30,50')],history:[]};
  const log=(action,note)=>order.history.push({action,note,time:new Date().toLocaleString('zh-CN',{hour12:false})});
  const project=()=>projectOrders([order],state,[{id:productId,name}],{read:true,download:true},machines)[0];
  const send=(i,pkg)=>{
    order.items[0]=dispatchBatch(state,order.items[0],order.items[0].batches[i].id,pkg.id,[project()],machines,planner);
    log('下达批次 '+(i+1),pkg.code+' · '+pkg.drawing+' 图 · '+order.items[0].batches[i].quantity+' 件');
  };
  function complete(i,step){
    const batches=order.items[0].batches;
    let batch=batches[i];
    const op=batch.operations[step];
    const execution={actor:step?'陈师傅':'王师傅',time:new Date().toLocaleString('zh-CN',{hour12:false})};
    const pick=(resourceId,assetId,quantity=1)=>({resourceId,assetId,quantity});
    const fixed=[pick('vmc','mc02'),pick('fixture','fix1')];
    if(!step){
      const lots=i?[pick('al','al2',50)]:[pick('al','al1',10),pick('al','al2',20)];
      batch=acquire(state,[order],batch,op,[...fixed,pick('tool','ta1'),...lots],operator,execution.actor);
    }
    batch=updateBatchTask(batch,step,op.state,0,()=>false,null,execution);
    if(!i&&!step){
      batches[i]=batch;
      batch=exchange(state,[order],batch,batch.operations[0],[...fixed,pick('tool','ta2')],operator,execution.actor,'同规格刀具轮换');
    }
    batch=updateBatchTask(batch,step,'执行中',0,()=>false,{quantity:batch.quantity,held:0,recordedAt:Date.now(),time:execution.time},execution);
    if(step){
      const details=gaugeEvidence(state,op,{inspector:execution.actor,date:localDate(),gaugeId:'q1',document:'QC-080-'+(i+1),sent:batch.quantity,
        measurements:[{serial:'S'+(i?'031':'001'),item:'外形长度',requirement:'110 ± 0.1 mm',actual:'110.02 mm',result:'合格'}]});
      batch=saveInspectionDetails(batch,batch.reports.length-1,details,null,0);
    }
    batches[i]=batch;
    log('批次 '+(i+1)+' · '+op.name+'完成',execution.actor+' · '+batch.quantity+' 件 · '+batch.lock.code);
  }
  log('客户订单登记','SO-080 · B 图 80 件');
  send(0,p1);complete(0,0);
  const c=await receipt('C');
  const [a,z]=order.items[0].batches;
  const note='首批 30 件沿用 B 图，其余 50 件执行 C 图';
  order.items[0]=confirmImpact(state,order.items[0],{drawingId:c.id,choices:{[a.id]:'keep',[z.id]:'change'},
    evidence:'客户确认函 EC-042',note},planner);
  log('确认换版范围',note);
  const next=planFor(c,'A.2',p1,note);
  const setupC=prepare(next,setupB);
  await supply(next,0,'program','OP10.NC','V4');
  await supply(next,1,'inspection','OP20 检验规范','Q2');
  const packet=await manifest(state,setupC,next.operations[0],'nc-simulation');
  recordCheck(state,next,next.operations[0],setupC,packet,{verdict:'pass',report:'DEMO-V4 · 样例报告',
    note:'模拟登记 V4 的输入核对结果，供演示换版失效。未运行真实仿真。'},tech);
  const p2=await publish(next);
  send(1,p2);complete(0,1);complete(1,0);complete(1,1);
  Object.assign(order,deliveryRecord(project(),{itemId:line.id,drawingId:c.id,quantity:20,date:localDate(),reference:'DN-080-C'}));
  log('按图版交付','C 图 20 件 · DN-080-C');
  const optimized=planFor(c,'A.2',p2,'仅优化程序，工艺路线与检验依据不变');
  await supply(optimized,0,'program','OP10.NC','V5');
  await publish(optimized);
  ensure(validEngineering(state)&&validOrders([order]),'独立演示数据校验未通过。');
  return {state,order};
}

export async function initializeExample(){
  if(pilot!=='valve-ready')return;
  await serializedWrite(async()=>{
    if(localStorage.getItem(keys.engineering)!==null||localStorage.getItem(keys.orders)!==null)return;
    const {state,order}=await valveExample();
    // Persist the initial order as a fallback in the same atomic write. The
    // first actual order change takes precedence in the ordinary order store.
    localStore.write('engineering',{...state,pilotOrder:order},'orders');
  });
}
