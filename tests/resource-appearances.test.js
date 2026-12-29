import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {Box3,Vector3} from 'three';
import {bindSignalLamps,stationVisual} from '../src/workshop-motion.js';
import {presetShape} from '../src/machines/presets.js';
import {equipmentFrame,facilityAppearance} from '../src/workshop-equipment.js';
import {indexInspectionParts} from '../src/machines/part-index.js';
import {appliedModel,assignmentLabel,compatible,familyHint,intendedModel,recommendation,usesWholeModel} from '../src/factory/appearance-data.js';
import {impactError} from '../src/factory/appearance-editor.js';
import {applicable,visualReferences} from '../src/factory/appearance-catalog.js';
import {matches} from '../src/factory/find.js';
import {presetOf} from '../src/factory/type-data.js';
import {parseAppearance} from '../src/factory/display-glb.js';
import {buildPlan,restorePlan,sceneItems} from '../src/factory/floor-plan.js';
import {resources} from '../src/factory/resource-ledger.js';
import {testModel} from '../scripts/check-layouts.mjs';
import {commit} from '../src/factory/api.js';

test('a 200-station appearance upload keeps UTF-8 metadata out of HTTP headers and preserves both GLBs',async t=>{
  const stationIds=Array.from({length:200},(_,i)=>String(i).padStart(32,'0'));
  const bytes=new Uint8Array([0,1,128,255,0,123]);
  const command={kind:'appearance.upload',stationIds,fileSize:3,name:'企业自有 · 车床'};
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
  await commit({scopeRevision:5,workshop:{id:'area'}},27,'nonce',{...command,file:new Blob([bytes])});
  const [,request]=fetch.mock.calls[0].arguments;
  const marker=request.headers['X-MiniMOM-Model'];
  assert.match(marker,/^json:\d{4,5}$/);
  const length=Number(marker.slice(5));
  assert.ok(length>7000&&length<=32768);
  assert.deepEqual(JSON.parse(await request.body.slice(0,length).text()),{revision:27,nonce:'nonce',command});
  assert.deepEqual(new Uint8Array(await request.body.slice(length).arrayBuffer()),bytes);
});

function sample(){
  const visual={id:'current',name:'紧凑型数控车床',type:'lathe',shape:'compact',width:2.85,depth:2.1,builtin:true,active:true};
  const models=[visual,{...visual,id:'newer',name:'标准数控车床',shape:'lathe',width:4.07},
    {...visual,id:'personal',name:'改装车床',shape:'lathe',builtin:false,custom:true,front:90,version:'V1'}];
  const areaId='A',stations=['a','b'].map(id=>({id,code:'CNC-'+id,type:'lathe',areaId,active:true,name:'机床'}));
  const layout={areaId,room:{width:24,depth:22},stations:stations.map(({id},index)=>({
    id,modelId:visual.id,placed:true,x:index*3.2,z:0,angle:0
  })),fixtures:[]};
  const spec={id:'r',name:'车床',type:'machine',code:'001',active:true,models:[],assets:[],unit:'台'};
  return {resources:[spec],stations,sceneModels:models,layouts:[layout],areas:[{id:'A',name:'一车间'}],factory:{areaId,factoryWide:true,areaFull:true}};
}

test('资源台账默认卡片，模型入口按权限展示且不计入规格',()=>{
  const d=sample(),s={q:'',filter:''};
  const ctx={d,s,can:()=>true};
  const {body}=resources(ctx);
  assert.match(body,/data-do="resource-style" data-id="cards" aria-pressed="true"/);
  assert.match(body,/class="rs-spec-card"/);
  assert.match(body,/data-do="list-filter" data-id="facilities" aria-pressed="false">辅助设施 <b>0 款/);
  assert.doesNotMatch(body,/data-do="resource-tab" data-id="models"/);
  assert.match(body,/全部规格 <b>1<\/b>/);
  assert.match(body,/工装夹具 <b>0<\/b>/);
  s.resourceCards=false;
  ctx.can=right=>right!=='models.read';
  const table=resources(ctx).body;
  assert.match(table,/rs-ledger/);
  assert.match(table,/制造设备 <b>1<\/b>/);
  assert.doesNotMatch(table,/rs-spec-card|辅助设施|data-card-model|rs-workspaces|软件授权/);
});

test('三维外观的卡片和列表共享筛选、选择和引用，布局独立于台账',()=>{
  const d=sample(),s={resourceTab:'visuals',resourceCards:false,q:'',id:'personal'};
  const ctx={d,s,can:()=>true};
  const [first,second,third]=d.sceneModels;
  Object.assign(first,{code:'SYS-COMPACT',hidden:true});
  Object.assign(second,{code:'SYS-CNC',active:false});
  Object.assign(third,{name:'改装 "车床" <01>',code:'VIS-01',resourceId:'r'});
  d.resources[0].appearanceId=third.id;
  const grid=resources(ctx);
  assert.match(grid.body,/rs-visual-grid/);
  assert.match(grid.body,/data-do="visual-style" data-id="cards" aria-pressed="true"/);
  assert.match(grid.body,/class="rs-visual-check"/);
  assert.match(grid.body,/data-card-model="personal"/);
  assert.match(grid.body,/已隐藏/);
  assert.match(grid.body,/已停用/);
  assert.doesNotMatch(grid.body,/<01>/);
  assert.match(grid.body,/改装 &quot;车床&quot; &lt;01&gt; · V1/);
  Object.assign(s,{filter:'owned',visualUse:'制造设备',q:'001'});
  for(const visualCards of [false,true]){
    s.visualCards=visualCards;
    const {body,drawer}=resources(ctx);
    assert.match(body,visualCards?/rs-visual-grid/:/rs-visual-table/);
    assert.match(body,/data-selected="true"/);
    assert.match(body,/VIS-01/);
    assert.match(body,/1 个规格 · 0 台已应用/);
    assert.doesNotMatch(body,/SYS-COMPACT|SYS-CNC/);
    assert.equal(drawer.ref,grid.drawer.ref);
    assert.match(drawer.body,/data-visual="personal"/);
  }
  s.visualUse='辅助设施';
  assert.match(resources(ctx).body,/暂无符合条件的外观/);
  assert.equal(resources(ctx).drawer,null);
});

test('辅助设施预览匹配车间各自的结构，企业副本保留占地比例',()=>{
  const size=model=>new Box3().setFromObject(facilityAppearance(model)).getSize(new Vector3());
  const bench=size({type:'bench'}),cart=size({type:'cart'}),rack=size({type:'rack'});
  assert.ok(rack.y>bench.y&&bench.y>cart.y&&cart.y>0);
  assert.ok(bench.x>cart.x&&rack.x>cart.x);
  const copy=size({type:'bench',width:3.1,depth:.85});
  assert.ok(Math.abs(copy.x-2*bench.x)<1e-6);
  assert.ok(Math.abs(copy.z-bench.z)<1e-6);
  assert.equal(facilityAppearance({type:'facility'}),null);
  assert.equal(facilityAppearance({type:'mill'}),null);
  const frame=equipmentFrame('facility',2.7,1.3);
  assert.equal(frame.width,2.7);
  assert.equal(frame.depth,1.3);
});

test('三维外观分别追踪规格、单机指定、当前布局和设施，不按库存推算',()=>{
  const d=sample(),r=d.resources[0];
  r.appearanceId='newer';
  r.assets=[{id:'device',code:'EQ-22',active:true,stationId:'a',appearanceId:'personal'},
    {id:'spare',code:'EQ-23',active:true}];
  d.layouts[0].fixtures=[{modelId:'rack'},{modelId:'rack'}];
  const get=visualReferences(d);
  assert.equal(get('newer').specs[0],r);
  assert.equal(get('newer').stations.length,0);
  assert.equal(get('personal').assets[0].asset.id,'device');
  assert.equal(get('current').stations[0].station.id,'a');
  assert.equal(get('rack').places[0].items.length,2);
  const glb={...d.sceneModels[2],resourceId:r.id};
  d.resources.push({...r,id:'different'});
  assert.deepEqual(applicable(d,glb),[r]);
  assert.deepEqual(applicable(d,{...glb,active:false}),[]);
});

test('预置隐藏后保留原有映射与管理检索，限制新指派及不匹配的卧式副本',()=>{
  const d=sample(),r=d.resources[0];
  const m={...d.sceneModels[0],code:'HMC-01',shape:'horizontal',type:'mill',name:'卧式加工中心',hidden:true};
  d.sceneModels=[m];
  d.typeCatalog={equipment:[{id:'hmc',shape:'horizontal',active:true}]};
  Object.assign(r,{stationType:'mill',equipmentTypeId:'hmc'});
  assert.equal(presetOf(d,'hmc'),undefined);
  assert.equal(presetOf(d,'hmc',{assigned:true}),m);
  assert.deepEqual(applicable(d,m),[]);
  const copy={...m,id:'copy',builtin:false,templateId:m.id,hidden:false};
  assert.deepEqual(applicable(d,copy),[r]);
  r.equipmentTypeId='vmc';
  assert.deepEqual(applicable(d,copy),[]);
  assert.equal(matches(d,'HMC-01',right=>right==='models.read')[0].kind,'三维外观');
  assert.deepEqual(matches(d,'HMC-01'),[]);
  const s={resourceTab:'visuals',filter:'system',visualState:'hidden',id:m.id,q:''};
  const view=resources({d,s,can:right=>right==='models.read'});
  assert.match(view.body,/已隐藏/);
  assert.doesNotMatch(view.body,/资源设置|上传外观/);
  assert.doesNotMatch(view.drawer.actions,/scene.copy|scene.visibility|scene.status/);
});

test('辅助设施共用台账的卡片、列表和详情导航，按款式与可见布局实例独立计数',()=>{
  const d=sample();
  d.factory.areaId='';
  d.sceneModels.push({id:'cart',type:'cart',name:'周转料车',code:'SYS-CART',active:true,builtin:true,width:0.92,depth:1.1},
    {id:'rack',type:'rack',name:'自有货架',code:'OWN-RACK',active:false,custom:true,width:1.2,depth:0.7});
  d.layouts[0].fixtures=[{modelId:'cart',name:'上料车'},{modelId:'cart',name:'下料车'}];
  d.layouts[0].stations[1].placed=false;
  d.areas.push({id:'B',name:'二车间'});
  d.layouts.push({areaId:'B',stations:[],fixtures:[{modelId:'cart',name:'备料车'}]});
  const before=structuredClone(d);
  const s={resourceTab:'models',id:'cart',q:'',filter:'fixtures',availability:''};
  const ctx={d,s,stockFilters:{q:'001',filter:'machine'},can:()=>true};
  for(const resourceCards of [true,false]){
    s.resourceCards=resourceCards;
    const {body,drawer}=resources(ctx);
    assert.match(body,/制造资源库/);
    assert.match(body,/全部规格 <b>1<\/b>/);
    assert.doesNotMatch(body,/设施类型|全部设施|aria-label="资源类别"|data-catalog="filter"/);
    assert.match(body,/data-id="facilities" aria-pressed="true">辅助设施 <b>2 款/);
    assert.match(body,/2 款辅助设施 · 3 处布局引用 · 不计入库存/);
    assert.match(body,/共 2 款/);
    assert.match(body,/已引用 <b>1<\/b>/);
    assert.match(body,/未引用 <b>1<\/b>/);
    assert.match(body,/已停用 <b>1<\/b>/);
    assert.match(body,/0.92 × 1.10 m/);
    assert.match(body,/2 个车间 · 3 处布局引用/);
    assert.match(body,resourceCards?/rs-spec-grid/:/rs-ledger rs-models/);
    assert.doesNotMatch(body,/返回台账|登记数量|已领用|实物与批次|data-card-model="rack"|新增规格/);
    assert.equal(drawer.ref,'SYS-CART');
    assert.match(drawer.body,/上料车、下料车/);
    assert.match(drawer.body,/备料车/);
  }
  // Old saved categories must never turn this view back into a machine catalogue.
  Object.assign(s,{filter:'stations',availability:'used',id:'current'});
  const stations=resources(ctx);
  assert.match(stations.body,/1 款辅助设施 · 3 处布局引用/);
  assert.match(stations.body,/SYS-CART/);
  assert.doesNotMatch(stations.body,/设备外观|改装车床|OWN-RACK/);
  assert.ok(!stations.drawer);
  Object.assign(s,{filter:'rack',availability:'disabled',q:'货架',id:'cart'});
  const inactive=resources(ctx);
  assert.match(inactive.body,/共 1 款/);
  assert.match(inactive.body,/OWN-RACK/);
  assert.ok(!inactive.drawer);
  assert.deepEqual(d,before);
});

test('仅在所属设备规格中展示企业设备外观，辅助设施筛选不改变规格合计',()=>{
  const d=sample(),s={resourceTab:'stock',filter:'machine',q:'001',id:'r'};
  Object.assign(d.sceneModels[2],{resourceId:'r',code:'OWN-01'});
  const ctx={d,s,appearanceFilters:{filter:'all',q:'改装'},can:()=>true};
  const stock=resources(ctx);
  assert.match(stock.body,/辅助设施 <b>0 款/);
  assert.match(stock.body,/共 1 个规格/);
  assert.match(stock.drawer.body,/本规格外观 · 1 款/);
  assert.match(stock.drawer.body,/改装车床/);
  assert.doesNotMatch(stock.drawer.body,/scene.status/);
  d.factory.areaId='';
  assert.match(resources(ctx).drawer.body,/scene.status/);
  Object.assign(s,{resourceTab:'models',filter:'all',q:'改装',id:'personal'});
  const {body,drawer}=resources(ctx);
  assert.doesNotMatch(body,/data-card-model="personal"|改装车床/);
  assert.match(body,/0 处布局引用 · 不计入库存/);
  assert.ok(!drawer);
  ctx.can=right=>right!=='models.read';
  const hidden=resources(ctx);
  assert.doesNotMatch(hidden.body,/辅助设施|改装车床|data-card-model|布局引用|新增设施/);
  assert.ok(!hidden.drawer);
});

test('资源卡区分登记实物数量与材料可用量，无模型权限时隐藏模型信息',()=>{
  const d=sample(),machine=d.resources[0];
  machine.assets=[{state:'inUse',active:true,available:0,areaId:'A',stationId:'a'}];
  d.resources.push({id:'stock',code:'RM-01',type:'material',name:'铝棒',unit:'件',active:true,models:[],
    assets:[{state:'available',active:true,available:38,areaId:'A',location:'料架'}]});
  const {body}=resources({d,s:{q:'',filter:''},can:()=>false});
  assert.match(body,/登记数量 <b>1 台<\/b>/);
  assert.match(body,/可用量 <b>38 件<\/b>/);
  assert.doesNotMatch(body,/工程模型|系统预置|data-card-model/);
});

test('资源类别和状态分别按另一组筛选结果计数，搜索和位置限制同时生效',()=>{
  const d=sample();
  const asset=(code,state,areaId='A')=>({code,state,areaId,available:state==='available'?1:0,active:true});
  const gauge=(id,...assets)=>({id,name:'量具',type:'gauge',code:id,unit:'件',active:true,models:[],assets});
  d.resources.push(
    gauge('G1',asset('QC-1','unconfirmed'),asset('QC-2','unconfirmed')),
    gauge('G2',asset('QC-3','available')),
    gauge('G3',asset('QC-4','unconfirmed','B')),
    gauge('G4',asset('CAL-5','unconfirmed'))
  );
  const s={q:'QC-',filter:'gauge',areaFilter:'A',availability:'unconfirmed'};
  for(const resourceCards of [true,false]){
    const {body}=resources({d,s:{...s,resourceCards},can:()=>true});
    assert.match(body,/检测与量具 <b>1<\/b>/);
    assert.match(body,/待校准 <b>1<\/b>/);
    assert.match(body,/共 1 个规格/);
    assert.match(body,/G1/);
    assert.doesNotMatch(body,/G[234]/);
  }
});

test('只有名称时推荐相近结构，三维预置不影响工程档案或实物数',()=>{
  const d=sample(),spec=d.resources[0],before=structuredClone(d);
  assert.equal(recommendation(d,spec).shape,'lathe');
  assert.equal(intendedModel(d,spec),undefined);
  const ctx={d,s:{id:'r',q:'',filter:'',availability:'pending'},can:()=>true};
  const result=resources(ctx);
  assert.match(result.body,/未上传/);
  assert.match(result.body,/待选择/);
  assert.match(result.drawer.body,/推荐 · 标准数控车床/);
  assert.doesNotMatch(result.body,/车间模型/);
  assert.deepEqual(d,before);
  spec.appearanceId='current';
  assert.match(resources(ctx).body,/共 0 个规格/);
  ctx.s.availability='system';
  assert.match(resources(ctx).body,/共 1 个规格/);
  assert.match(resources(ctx).body,/0 台/);
  ctx.can=key=>key!=='models.read';
  ctx.s.availability='';
  assert.doesNotMatch(resources(ctx).drawer.body,/appearance-edit|三维外观|工程模型/);
});

test('安装时优先单机配置，已安装工位的版本独立于规格新默认和布局回滚',()=>{
  const d=sample(),spec=d.resources[0],station=d.stations[0];
  const asset={id:'m',stationId:station.id,active:true};
  spec.assets=[asset];
  spec.appearanceId='newer';
  assert.equal(intendedModel(d,spec,asset).id,'newer');
  assert.equal(appliedModel(d,station).id,'current');
  assert.equal(assignmentLabel(spec,asset,appliedModel(d,station)),'保留原版');
  assert.equal(compatible(d,spec,asset,{type:'mill'}),false);
  assert.equal(familyHint(d,spec).fixed,true);
  asset.appearanceId='personal';
  assert.equal(intendedModel(d,spec,asset).id,'personal');
  const original=structuredClone(d.layouts[0]);
  d.layouts[0].stations[0].modelId='personal';
  const {plan}=restorePlan(d,'A',original);
  assert.equal(plan.items[0].modelId,'personal');
  const scene=sceneItems(d,buildPlan(d,'A'))[0];
  assert.ok(scene.custom&&scene.front===90);
  assert.equal(scene.modelId,appliedModel(d,station).id);
  assert.equal(assignmentLabel(spec,asset,appliedModel(d,station)),'单机指定');
});

test('原地试算替换完整占地，冲突工位阻止同步，默认和未选择的工位不受影响',()=>{
  const d=sample(),before=structuredClone(d);
  assert.equal(impactError(d,[],d.sceneModels[1]),'');
  assert.match(impactError(d,['a'],d.sceneModels[1]),/CNC-a.*CNC-b.*冲突/);
  assert.match(impactError(d,['a'],{...d.sceneModels[0],type:'mill'}),/不匹配/);
  assert.equal(impactError(d,['a'],d.sceneModels[0]),'');
  assert.deepEqual(d,before);
});

test('新增预置使用不同的三维结构，底面居中且不超过标称占地',()=>{
  const vertices=new Set();
  for(const [shape,w,d] of [['compact',2.85,2.1],['flat',4.1,1.5],['gantry',4.3,4],['drill',0.9,1.4],['horizontal',3.8,4.2],['generic',2.4,2]]){
    const scene=presetShape(shape,'',w,d);
    const box=new Box3().setFromObject(scene),size=box.getSize(new Vector3()),center=box.getCenter(new Vector3());
    assert.ok(Math.abs(box.min.y)<1e-5&&Math.abs(center.x)+Math.abs(center.z)<1e-5,shape);
    assert.ok(size.x<=w+1e-5&&size.z<=d+1e-5&&size.y>0.5,shape);
    let count=0;
    scene.traverse(child=>{if(child.isMesh)count+=child.geometry.attributes.position.count;});
    vertices.add(count);
    assert.ok(count>1000&&usesWholeModel({shape}),shape);
  }
  assert.equal(vertices.size,6);
});

test('体验车床外观能定位数控面板和刀具，三色灯仅跟随采集信号',async()=>{
  for(const [shape,width,depth] of [['slant',3.6,2.1],['wide',4.12,2.36]]){
    const file=new URL('../backend/examples/experience/cnc-'+shape+'.glb',import.meta.url);
    const scene=await parseAppearance(new Blob([await readFile(file)]),{width,depth,front:0});
    const parts=indexInspectionParts(scene);
    assert.deepEqual(parts.ids,['spindle','table','tool','panel']);
    assert.ok(parts.extent('panel').y>.84&&parts.center('panel').z>.8);
    const bounds=new Box3().setFromObject(scene),size=bounds.getSize(new Vector3());
    assert.ok(Math.abs(bounds.min.y)<1e-5&&size.x<=width+.001&&size.x>width*.96&&size.z<=depth+.001);
    const apply=bindSignalLamps(scene);
    for(const [state,lit] of [['运行','green'],['告警','red'],['待机','amber'],['未采集',null]]){
      apply(stationVisual(state,'执行中'));
      const lights=[];
      scene.traverse(node=>{
        if(node.material?.emissive?.getHex())lights.push(node.material.userData.minimomLamp);
      });
      assert.deepEqual(lights,lit?[lit]:[]);
    }
  }
  assert.equal(bindSignalLamps(await parseAppearance(new Blob([testModel()]),{width:2,depth:2,front:0})),null);
});

test('全景只对标注部件定位，车间合批不增加分件，旋转后焦点跟随实物',async()=>{
  for(const shape of ['compact','flat','gantry','drill','horizontal']){
    assert.deepEqual(indexInspectionParts(presetShape(shape,'',3,2)).ids,[]);
    const model=presetShape(shape,'',3,2,{inspection:true});
    const indexed=indexInspectionParts(model);
    assert.deepEqual(indexed.ids,['spindle','table',...(['gantry','drill','horizontal'].includes(shape)?['tool']:[]),'panel']);
    if(shape==='horizontal'){
      assert.ok(indexed.center('tool').x<indexed.center('spindle').x);
      assert.ok(indexed.center('tool').x>indexed.center('table').x);
      assert.ok(Math.abs(indexed.center('tool').y-indexed.center('spindle').y)<.02);
    }
    const center=indexed.center('panel');
    model.rotation.y=Math.PI/2;
    const rotated=indexInspectionParts(model).center('panel');
    assert.ok(rotated.distanceTo(new Vector3(center.z,center.y,-center.x))<1e-5);
    assert.ok(indexed.extent('panel').length()>0);
  }
  const model={width:3,depth:2,front:90};
  const tagged=await parseAppearance(rewriteGlb(data=>{data.nodes[0].extras={minimomPart:'panel'};}),model);
  const mapped=indexInspectionParts(tagged);
  assert.deepEqual(mapped.ids,['panel']);
  tagged.traverse(node=>{if(node.isMesh)assert.equal(mapped.forMesh(node),'panel');});
  assert.equal(mapped.center('tool'),undefined);
  const plain=await parseAppearance(rewriteGlb(data=>{
    data.nodes[0].name='panel';
    data.nodes[0].extras={minimomPart:'constructor'};
  }),model);
  assert.deepEqual(indexInspectionParts(plain).ids,[]);
});

function rewriteGlb(edit){
  const file=testModel(),end=20+file.readUInt32LE(12);
  const json=JSON.parse(file.subarray(20,end).toString());
  edit(json);
  const source=JSON.stringify(json),chunk=Buffer.from(source.padEnd(Math.ceil(source.length/4)*4));
  const out=Buffer.concat([file.subarray(0,20),chunk,file.subarray(end)]);
  out.writeUInt32LE(out.length,8);out.writeUInt32LE(chunk.length,12);
  return new Blob([out]);
}

test('企业外观按正面旋转、居中落地，拒绝外链、循环节点与无效文件',async()=>{
  const m={front:90,width:2.2,depth:3.2};
  const root=await parseAppearance(new Blob([testModel()]),m);
  assert.equal(root.children[0].rotation.y,Math.PI/2);
  const bounds=new Box3().setFromObject(root),center=bounds.getCenter(new Vector3());
  assert.ok(Math.abs(bounds.min.y)+Math.abs(center.x)+Math.abs(center.z)<1e-6);
  await assert.rejects(parseAppearance(rewriteGlb(j=>{j.images=[{uri:'private.png'}];}),m),/嵌入/);
  await assert.rejects(parseAppearance(rewriteGlb(j=>{j.nodes[0].children=[0];}),m),/节点/);
  await assert.rejects(parseAppearance(new Blob(['invalid']),m),/GLB/);
});
