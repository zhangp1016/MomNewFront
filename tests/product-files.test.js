import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archiveBasis,fileUsage,lockedRoute,matchesReference,requiredGaps,reuseIndex,reusedFiles,scopeFiles} from '../src/factory/archive-data.js';
import {diffVersions} from '../src/factory/product-book.js';
import {productFiles} from '../src/factory/product-files.js';

test('the current drawing comes first and other visible documents stay available for traceability',()=>{
  const old={kind:'drawing',version:'A',id:'1'},image={kind:'image',version:'B',id:'2'},
    current={kind:'drawing',version:'B',id:'3'},draft={kind:'process',version:'C',id:'4'};
  const product={currentDrawing:'B',files:[old,image,current,draft]};
  const versions=[
    {state:'published',effective:false,files:[old]},
    {state:'published',effective:true,files:[image,current,{id:'hidden'}]},
    {state:'draft',effective:false,files:[draft]}
  ];
  assert.deepEqual(productFiles(product,versions),{current:[current,image],others:[old,draft]});
  assert.deepEqual(productFiles(product,[]),{current:[current],others:[old,image,draft]});
  assert.deepEqual(product.files,[old,image,current,draft]);
});

function fixture(){
  const file=(id,kind,version)=>({id,kind,version,name:id+'.txt',sha256:id.padEnd(8,'1')});
  const files=[file('a','drawing','A'),file('b','drawing','B'),file('old','program','A.1'),
    file('new','program','B.1'),file('card','process','1'),file('inspect','inspection','1')];
  const p={id:'p',active:true,currentDrawing:'B',files};
  function build(drawing,program){
    return {id:drawing,productId:'p',version:drawing+'.1',drawing,packageId:'lock'+drawing,state:'published',
      effective:drawing==='B',commonFileIds:[drawing.toLowerCase()],operations:[
        {code:'OP10',name:'粗车',stationId:'t',fileIds:['card']},
        {code:'OP20',name:'钻孔',stationId:'m',fileIds:['card',program],requiredTypes:['drawing','program','process']},
        {code:'OP30',name:'检验',stationId:'q',fileIds:['inspect'],requiredTypes:['inspection']}]};
  }
  const a=build('A','old'),b=build('B','new');
  const batch={id:'lot',batchNo:'MO1',quantity:4,versionId:a.id,packageId:a.packageId,drawing:'A',packageCode:'A.1'};
  const d={products:[p],versions:[a,b],orders:[{orderNo:'SO1',items:[{productId:p.id,batches:[batch]},
    {productId:'other',batches:[{...batch,id:'elsewhere'}]}]}]};
  return {p,d,a,b,batch};
}

test('生产资料按一套工艺取件，旧批、历史查阅和当前查阅相互独立',()=>{
  const {p,d,a,b}=fixture();
  const now=archiveBasis(d,p);
  assert.equal(now.route,b);
  assert.deepEqual(now.files.map(x=>x.id),['b','card','new','inspect']);
  assert.equal(now.lots.length,1);
  assert.equal(now.steps[1].code,'OP20');
  const old=archiveBasis(d,p,'batch:lot');
  assert.equal(old.route,a);
  assert.equal(old.drawing.version,'A');
  assert.deepEqual(old.steps[1].files.map(f=>f.id),['card','old']);
  assert.equal(archiveBasis(d,p,'batch:elsewhere').route,null);
  assert.equal(archiveBasis(d,p,'version:A').current,false);
  a.state='archived';
  p.active=false;
  assert.equal(archiveBasis(d,p).route,null);
  assert.equal(archiveBasis(d,p,'batch:lot').route,a);
});

test('批次记录缺损、权限缩小或锁版冲突时不回落到当前新图',()=>{
  const {p,d,a,batch}=fixture();
  for(const override of [{packageId:undefined},{packageId:'X'},{versionId:'B'},{drawing:'B'},{packageCode:'B.1'},{inspectionOnly:true}]){
    assert.equal(lockedRoute(d.versions,{...batch,...override}),null);
  }
  a.state='submitted';
  assert.equal(archiveBasis(d,p,'batch:lot').route,null);
  d.versions.shift();
  assert.deepEqual(archiveBasis(d,p,'batch:lot').files,[]);
  assert.equal(archiveBasis(d,p,'version:A').route,null);
});

test('同图多套工艺需明确选用，原方案停用后保留提示，不能悄悄换版',()=>{
  const {d,p,b}=fixture();
  const alternative={...b,id:'alt',version:'B.2',packageId:'altLock'};
  d.versions.push(alternative);
  assert.deepEqual(archiveBasis(d,p).files,[]);
  assert.equal(archiveBasis(d,p,'new:alt').route,alternative);
  alternative.effective=false;
  assert.equal(archiveBasis(d,p,'new:alt').route,null);
  assert.equal(archiveBasis(d,p).route,b);
});

test('文件管理按原件追溯多种用途，同件多工序只统计一次，未分工序的旧程序不进入共用区',()=>{
  const {d,p,a,b}=fixture();
  a.commonFileIds.push('new');
  const view=scopeFiles(p,a);
  assert.deepEqual(view.common.map(x=>x.id),['a']);
  assert.equal(view.files.length,4);
  const refs=fileUsage([...d.versions,{...b,state:'draft',id:'draft'}]);
  const assigned=refs.get('card');
  assert.equal(assigned.length,6);
  for(const filter of ['current','pending','history','linked'])assert.ok(matchesReference(filter,assigned,[b]));
  assert.ok(matchesReference('loose',refs.get('unused'),[b]));
  assert.equal(matchesReference('current',refs.get('old'),[b]),false);
});

test('跨图版、工序、工位沿用程序和检验文件需逐道复核，工序缺项与未授权分开',()=>{
  const {a,b,p}=fixture();
  const prior=reuseIndex([a]);
  assert.deepEqual(reusedFiles(prior,p.files,'A','op20','m').map(f=>f.id),['inspect']);
  assert.deepEqual(reusedFiles(prior,p.files,'A','OP20','m2').map(f=>f.id),['old','inspect']);
  const copy=structuredClone(b);
  copy.commonFileIds=['a'];
  copy.operations[1].fileIds=['old'];
  assert.deepEqual(requiredGaps(copy,p.files,[a]),['图纸原件与标注图版不符','OP20 缺少工艺文件','OP20 需确认沿用依据','OP30 需确认沿用依据']);
  copy.commonFileIds=['b','card'];
  copy.operations[1].reuseNote=copy.operations[2].reuseNote='已按新图逐项核对';
  assert.deepEqual(requiredGaps(copy,p.files,[a]),[]);
  copy.restrictedFiles=true;
  copy.operations[1].fileIds=[];
  assert.deepEqual(requiredGaps(copy,p.files,[a]),[]);
});

test('工序插入不导致其他工序错配，差异只列变化的文件引用',()=>{
  const {b,d}=fixture();
  const next=structuredClone(b);
  next.operations.splice(1,0,{code:'OP15',name:'去毛刺',fileIds:[],stationId:'manual'});
  next.operations[2].fileIds=['card','old'];
  next.operations[2].requiredTypes.reverse();
  const changes=diffVersions(d,b,next);
  assert.deepEqual(changes.map(row=>row[0]),['OP20 · 资料变更','OP15 · 工序']);
  assert.ok(changes[0][1].includes('new.txt')&&changes[0][2].includes('old.txt'));
  assert.doesNotMatch(JSON.stringify(changes),/card|OP30/);
});
