import test from 'node:test';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {readSamples} from './fixtures/readonly.js';
import {createReader} from '../src/services/http.js';
import {createApiRepository} from '../src/services/api-repository.js';
import {identity,orderDetail,orderRow} from '../src/services/contracts.js';
import {renderList,renderRecord,header} from '../src/pages/readonly.js';

const options={filter:'全部',stageFilter:'all',orderView:'board',orderSort:'due',metric:'all',customer:'',offset:0};
const code=name=>error=>error.code===name;
const http=(status=200,content='{}',type='application/json')=>new Response(content,
  {status,headers:{'Content-Type':type,'x-request-id':'request-45'}});
function mock(samples=readSamples()){
  const requests=[];
  const api=createApiRepository(async(parts,{query})=>{
    requests.push({parts,query});
    return structuredClone(samples[parts[0]==='me'?'me':parts.slice(2).join('/')]);
  });
  return {samples,requests,api,person:identity(samples.me)};
}

test('只读客户端只访问同源固定前缀，编码不透明 ID 和条件，不泄露后台错误正文',async()=>{
  let requested;
  const read=createReader({transport:async(url,options)=>{
    requested={url,options};
    return http(200,'{"id":"3"}','application/json; charset=UTF-8');
  }});
  assert.deepEqual(await read(['orders','单/002?'],{query:{stage:'生产',k:0,blank:''}}),{id:'3'});
  assert.equal(requested.url,'/api/v1/orders/%E5%8D%95%2F002%3F?stage=%E7%94%9F%E4%BA%A7&k=0');
  assert.equal(requested.options.method,'GET');
  assert.equal(requested.options.cache,'no-store');
  assert.equal(requested.options.credentials,'same-origin');
  assert.equal(requested.options.redirect,'error');
  await assert.rejects(read(['..']),code('format'));
  for(const [status,reason] of [[401,'session'],[403,'forbidden'],[404,'notFound'],[409,'conflict'],
    [412,'conflict'],[422,'invalid'],[429,'busy'],[500,'server'],[504,'timeout']]){
    const fail=createReader({transport:()=>http(status,'private failure')});
    await assert.rejects(fail(['me']),err=>err.code===reason&&err.requestId==='request-45'&&!err.message.includes('private'));
  }
  const api=createApiRepository(createReader({transport:()=>http(404)}));
  await assert.rejects(api.me(),code('unconfigured'));
});

test('无效 JSON、HTML 回退、断网、超时与主动取消分别处理',async()=>{
  for(const [transport,expected] of [
    [()=>http(200,'{'),'format'],[()=>http(200,'<html>','text/html'),'html'],
    [()=>{throw new TypeError('network');},'offline']
  ])await assert.rejects(createReader({transport})(['me']),code(expected));
  const waiting=createReader({timeout:12,transport:(_url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason));
  })});
  await assert.rejects(waiting(['me']),code('timeout'));
  const c=new AbortController(),promise=waiting(['me'],{signal:c.signal});
  c.abort();
  await assert.rejects(promise,{name:'AbortError'});
  await assert.rejects(waiting(['me'],{signal:c.signal}),{name:'AbortError'});
});

test('身份、车间、工位和模块权限均需有效。拒绝的模块不发请求',async()=>{
  const {person,requests,api,samples}=mock();
  assert.throws(()=>identity({...samples.me,grants:null}),code('format'));
  assert.throws(()=>identity({...samples.me,stationIds:undefined}),code('format'));
  assert.throws(()=>identity({...samples.me,workshop:{...samples.me.workshop,timeZone:'bad/zone'}}),code('format'));
  const none={...person,grants:[]};
  for(const view of ['orders','workshop','process','operator','no-route'])
    await assert.rejects(api.list(none,view,options),code('forbidden'));
  for(const view of ['order','version'])
    await assert.rejects(api.get(none,view,'ord-26'),code('forbidden'));
  assert.equal(requests.length,0);
  const other={...person,stationIds:['other']};
  await assert.rejects(api.list(other,'workshop',options),code('forbidden'));
  await assert.rejects(api.list(other,'operator',options),code('forbidden'));
  samples.orders.workshopId='ws-8';
  await assert.rejects(api.list(person,'orders',options),code('forbidden'));
});

test('同一筛选、同一快照。指标与列表一致，分页保留原统计且不接受串页和重复记录',async()=>{
  const {person,requests,api,samples}=mock();
  const filter={...options,filter:'待判定',stageFilter:'production',customer:'company-9',metric:'exception'};
  samples.orders.total=2;samples.orders.nextCursor='p+2';
  const summary=samples['orders/summary'];
  summary.scopeCount=summary.total=2;
  summary.counts.exception=summary.counts.open=2;
  const first=await api.list(person,'orders',filter);
  assert.equal(first.model.visible.length,1);
  assert.equal(first.model.counts.exception,2);
  assert.equal(requests[0].query.state,'pendingInspection');
  assert.equal(requests[0].query.metric,'exception');
  assert.equal(requests[1].query.customerId,filter.customer);
  assert.equal(requests[1].query.snapshotId,first.snapshotId);
  assert.equal(requests[1].query.metric,undefined);
  samples.orders.nextCursor=null;
  await assert.rejects(api.list(person,'orders',filter,null,first),code('format'));
  samples.orders.items[0].id='ord-27';
  const second=await api.list(person,'orders',filter,null,first);
  assert.equal(second.model.visible.length,2);
  assert.equal(requests.at(-1).query.cursor,'p+2');
  assert.equal(requests.filter(r=>r.parts.at(-1)==='summary').length,1);
  await assert.rejects(api.list(person,'orders',options,null,first),code('conflict'));
  samples.orders.snapshotId='changed';
  await assert.rejects(api.list(person,'orders',filter,null,first),code('conflict'));
  samples.orders.nextCursor='cursor-after-update';
  await assert.rejects(api.list(person,'orders',filter),code('conflict'));
});

test('接口空列表仍为空，工位采集过期只展示上次状态，禁止退回预置订单',async()=>{
  const {api,person,samples}=mock();
  const summary=samples['orders/summary'];
  summary.total=summary.scopeCount=samples.orders.total=0;samples.orders.items=[];
  Object.keys(summary.counts).forEach(k=>summary.counts[k]=0);
  const page=await api.list(person,'orders',options);
  const empty=renderList({page,view:'orders',options,person});
  assert.match(empty,/暂无订单/);
  assert.doesNotMatch(empty,/MO-0248|新增订单|质量待办|演示/);
  for(const view of ['workshop','process','operator']){
    const list=await api.list(person,view,options);
    const html=renderList({page:list,person,options,view});
    assert.doesNotMatch(html,/CNC-01|MO-0248|按钮报工|提交|审核通过|下达整批/);
    if(view==='workshop'){
      assert.match(html,/数据过期/);
      assert.match(html,/上次状态/);
    }
  }
  assert.doesNotMatch(header({person,source:'api',locked:true}),/返回演示/);
});

test('订单、批次、工序任务与工艺版本使用独立 ID，明细限制可交付上限和业务日期',async()=>{
  const {api,person,samples}=mock();
  const detail=await api.get(person,'order','ord-26');
  const line=detail.item.items[0];
  assert.equal(line.available,4);
  assert.equal(line.batches[0].tasks[0].id,samples.tasks.items[0].id);
  const version=await api.get(person,'version',line.versionId);
  assert.equal(version.item.productId,line.productId);
  const html=renderRecord({kind:'order',...detail},'订单',person);
  assert.match(html,/SO-1216-01/);
  assert.match(html,/version-5/);
  assert.doesNotMatch(html,/报工提交|登记交付|新增订单|data-action="locate"/);
  const row=samples['orders/ord-26'].item;
  assert.throws(()=>orderRow({...row,due:'2026-02-30'},person),code('format'));
  assert.throws(()=>orderRow({...row,state:'unknown'},person),code('format'));
  assert.throws(()=>orderRow({...row,stage:'other'},person),code('format'));
  assert.throws(()=>orderRow({...row,good:-2},person),code('format'));
  row.items[0].available=5;
  assert.throws(()=>orderDetail(row,person),code('format'));
  row.items[0].available=4;row.id='different-order';
  await assert.rejects(api.get(person,'order','ord-26'),code('format'));
});

test('接口提供的业务编号、名称、风险文案按文本显示，三种视图均无演示操作',async()=>{
  const {api,person,samples}=mock();
  const row=samples.orders.items[0];
  row.orderNo='<x-number>';row.productName='<x-name>';row.risks[0].label='<x-risk>';
  row.id='abc" onclick="x';
  const page=await api.list(person,'orders',options);
  for(const orderView of ['board','table','timeline']){
    const html=renderList({page,view:'orders',person,options:{...options,orderView}});
    assert.match(html,/&lt;x-number&gt;/);
    assert.match(html,/&lt;x-risk&gt;/);
    assert.doesNotMatch(html,/<x-| onclick="|新增订单|车间定位|预置/);
    assert.match(html,/abc&quot;/);
  }
});

test('OpenAPI 示例与只读客户端的实际读取路径、参数和响应样例同步',async()=>{
  const doc=JSON.parse(await readFile(new URL('../docs/minimom-readonly.openapi.json',import.meta.url),'utf8'));
  assert.equal(doc.openapi,'3.1.0');
  assert.equal(doc.servers[0].url,'/api/v1');
  const {samples,requests,api}=mock();
  const person=await api.me();
  for(const name of ['workshop','orders','process','operator'])await api.list(person,name,options);
  await api.get(person,'order','ord-26');
  await api.get(person,'version','version-5');
  assert.equal(requests.length,Object.keys(doc.paths).length);
  for(const [route,description] of Object.entries(doc.paths)){
    assert.deepEqual(Object.keys(description),['get']);
    const resolved=route.replace('{workshopId}',person.workshop.id).replace('{orderId}','ord-26').replace('{versionId}','version-5');
    const request=requests.find(req=>'/'+req.parts.join('/')===resolved);
    assert.ok(request,route);
    const allowed=new Set(description.get.parameters.filter(p=>p.in==='query').map(p=>p.name));
    for(const key of Object.keys(request.query??{}))assert(allowed.has(key),route+' '+key);
    const response=description.get.responses[200].content['application/json'];
    assert.deepEqual(response.example,samples[resolved.replace('/workshops/ws-7/','').replace(/^\//,'')]);
  }
  for(const ref of JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)){
    assert(doc.components[ref[1]][ref[2]]);
  }
});
