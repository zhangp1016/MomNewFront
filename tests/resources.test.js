import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyEngineering,withResources,editEngineering,validEngineering} from '../src/engineering/store.js';
import {assetsOf,availability,calibrate,calibrationAt,configOf,registerModel,revokeModel,saveAsset,saveSpec,toggleResource} from '../src/resources/library.js';
import {technician,quality} from './fixtures/engineering.js';
import {machines} from '../src/data.js';
import {demoProfile} from '../src/services/access.js';
import {resourceView} from '../src/resources/view.js';

function library(state,role,specId,current=[]){
  const profile=demoProfile(role);
  const access={read:profile.grants.includes('documents.read')};
  return resourceView({state,current,machines,profile,access,catalog:[]},{specId,query:'',type:'',filter:''});
}

test('资源详情使用同一份工位占用状态，停用时保留档案并提供恢复入口',()=>{
  const state=emptyEngineering();
  const orders=[{id:'MO-01',operations:[{machine:'CNC-03',state:'执行中'}]}];
  const {list,detail}=library(state,'technician','lathe',orders);
  assert.match(list,/1 \/ 2 可用/);
  assert.match(detail.body,/1 \/ 2 可用/);
  assert.match(detail.body,/工位忙 · MO-01/);
  assert.match(detail.footer,/登记实物/);
  toggleResource(state,'lathe','核对台账',technician,[]);
  const disabled=library(state,'technician','lathe',orders).detail;
  assert.match(disabled.body,/规格停用/);
  assert.doesNotMatch(disabled.body,/工位忙|登记模型修订/);
  assert.match(disabled.footer,/恢复规格/);
  assert.doesNotMatch(disabled.footer,/登记实物/);
});

test('检验、计量、库管与规格维护各按所任角色显示',()=>{
  const state=emptyEngineering();
  const viewer=library(state,'viewer','gauge');
  assert.equal(viewer.detail.footer,'');
  assert.doesNotMatch(viewer.list+viewer.detail.body,/新增规格|登记校准|停用规格|登记模型修订/);
  const inspector=library(state,'quality','gauge').detail;
  assert.doesNotMatch(inspector.body,/登记校准|停用规格|登记模型修订/);
  const metrologist=library(state,'metrology','gauge').detail;
  assert.match(metrologist.body,/登记校准/);
  assert.doesNotMatch(metrologist.body,/停用规格|登记模型修订/);
  const keeper=library(state,'keeper','gauge').detail;
  assert.match(keeper.footer,/登记实物/);
  assert.doesNotMatch(keeper.body+keeper.footer,/编辑规格|登记校准|停用规格|登记模型修订/);
  const tech=library(state,'technician','gauge').detail;
  assert.match(tech.footer,/编辑规格/);
  assert.doesNotMatch(tech.body,/登记校准/);
});

test('资源台账独立于车间布局，完整旧版可读，局部损坏不替换',()=>{
  const state=emptyEngineering();
  assert.equal(new Set(state.resources.map(r=>r.type)).size,5);
  assert.equal(assetsOf(state,'vmc').length,3);
  assert.equal(validEngineering(state),true);
  const {resources,assets,models,calibrations,configurations,setups,checks,...old}=state;
  assert.equal(validEngineering(withResources(old)),true);
  assert.ok(!old.resources);
  assert.equal(validEngineering(withResources({...old,assets:null})),false);
  assert.equal(availability(state,assets.find(a=>a.id==='al3'),[]).label,'数量待确认');
  assert.equal(availability(state,assets[1],[]).tone,'ok');
});
test('规格、实物和机床配置独立，不可覆盖历史版本或重复绑定工位',()=>{
  const state=emptyEngineering();
  const a=state.assets.find(a=>a.id==='mc02');
  const cfg=configOf(state,a.id);
  const save=(s,f)=>saveAsset(s,'vmc',a.id,{...a,configVersion:cfg.version,config:cfg.details,...f},technician,machines,[]);
  assert.throws(()=>editEngineering(state,technician,s=>save(s,{station:'CNC-01'})),/已关联/);
  assert.throws(()=>editEngineering(state,technician,s=>save(s,{config:'新配置'})),/新.*版本/);
  const {next}=editEngineering(state,technician,s=>save(s,{configVersion:'CFG-02',config:'新配置'}));
  assert.equal(configOf(next,a.id).version,'CFG-02');
  assert.equal(configOf(state,a.id).version,'CFG-01');
  assert.ok(next.configurations.some(c=>c.id===cfg.id));
  const spec=saveSpec(state,null,{type:'tool',mode:'stock',code:'T04',name:'刀片',source:'ERP',holder:'A1',cutting:'15 mm'},technician);
  assert.equal(spec.mode,'stock');
  const asset=saveAsset(state,spec.id,null,{code:'T04-A',location:'柜一',source:'手工',quantity:'0'},technician,machines,[]);
  assert.equal(availability(state,asset,[]).label,'已用完');
  toggleResource(state,asset.id,'送检',technician,[]);
  assert.equal(asset.disabled,true);
  assert.throws(()=>toggleResource(state,'fix1','不可用',technician,[{assetId:'fix1'}]),/占用/);
});
test('量具按实际日期采用最近的已生效证书，不能用未来记录覆盖旧测量',()=>{
  const state=emptyEngineering();
  assert.equal(calibrationAt(state,'q2','2026-06-30').reason,'');
  assert.match(calibrationAt(state,'q2','2026-07-01').reason,/过期/);
  calibrate(state,'q2',{from:'2026-08-01',to:'2027-08-01',verdict:'pass',certificate:'CT-3'},quality);
  assert.match(calibrationAt(state,'q2','2026-07-28').reason,/过期/);
  assert.equal(calibrationAt(state,'q2','2026-08-01').record.certificate,'CT-3');
  calibrate(state,'q2',{from:'2026-09-01',to:'2027-09-01',verdict:'fail',certificate:'CT-4'},quality);
  assert.match(calibrationAt(state,'q2','2026-09-02').reason,/未通过/);
});
test('外观模型和工程参数按用途独立登记，撤销保留修订及原因',()=>{
  const state=emptyEngineering();
  const fields={name:'演示参数',version:'R2',purpose:'engineering',units:'mm',parameters:'{"size":[1,2,3]}',source:'自建',license:'样例'};
  const model=registerModel(state,'vmc',fields,technician);
  assert.throws(()=>registerModel(state,'vmc',fields,technician),/重复/);
  registerModel(state,'vmc',{...fields,purpose:'display'},technician);
  revokeModel(state,model.id,'尺寸需复核',technician);
  assert.equal(model.reason,'尺寸需复核');
  assert.deepEqual(model.parameters.size,[1,2,3]);
});
