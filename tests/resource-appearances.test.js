import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Box3,Vector3} from 'three';
import {presetShape} from '../src/machines/presets.js';
import {indexInspectionParts} from '../src/machines/part-index.js';
import {appliedModel,assignmentLabel,compatible,familyHint,intendedModel,recommendation,usesWholeModel} from '../src/factory/appearance-data.js';
import {impactError} from '../src/factory/appearance-editor.js';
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
  for(const [shape,w,d] of [['compact',2.85,2.1],['flat',4.1,1.5],['gantry',4.3,4],['drill',0.9,1.4]]){
    const scene=presetShape(shape,'',w,d);
    const box=new Box3().setFromObject(scene),size=box.getSize(new Vector3()),center=box.getCenter(new Vector3());
    assert.ok(Math.abs(box.min.y)<1e-5&&Math.abs(center.x)+Math.abs(center.z)<1e-5,shape);
    assert.ok(size.x<=w+1e-5&&size.z<=d+1e-5&&size.y>0.5,shape);
    let count=0;
    scene.traverse(child=>{if(child.isMesh)count+=child.geometry.attributes.position.count;});
    vertices.add(count);
    assert.ok(count>1000&&usesWholeModel({shape}),shape);
  }
  assert.equal(vertices.size,4);
});

test('全景只对标注部件定位，车间合批不增加分件，旋转后焦点跟随实物',async()=>{
  for(const shape of ['compact','flat','gantry','drill']){
    assert.deepEqual(indexInspectionParts(presetShape(shape,'',3,2)).ids,[]);
    const model=presetShape(shape,'',3,2,{inspection:true});
    const indexed=indexInspectionParts(model);
    assert.deepEqual(indexed.ids,['spindle','table',...(['gantry','drill'].includes(shape)?['tool']:[]),'panel']);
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
