import test from 'node:test';
import assert from 'node:assert/strict';
import {demoProfile,demoProfiles} from '../src/services/access.js';
import {machines,snapshot} from '../src/data.js';
import {askDemo,demoContext} from '../src/assistant/demo.js';
import {askApi} from '../src/assistant/readonly.js';
import {isQuestion} from '../src/assistant/answers.js';
import {resultCard} from '../src/assistant/surface.js';
import {createReader} from '../src/services/http.js';
import {createApiRepository} from '../src/services/api-repository.js';
import {readEngineeringSamples} from './fixtures/engineering-api.js';
import {mixed,see,valve} from './fixtures/engineering.js';
import {valveExample} from '../src/engineering/pilot.js';

function demo(state,order,role='all'){
  return {orders:[see(state,order)],custom:[order],state,machines,tasks:[],catalog:[valve],
    profile:demoProfile(role),page:'order-workspace',orderId:order.id};
}
function sample(){
  const data=readEngineeringSamples(),calls=[];
  const api=createApiRepository(async parts=>{
    const path=parts[0]==='me'?'me':parts.slice(2).join('/');
    calls.push(path);
    return data[path];
  });
  return {data,api,calls};
}
test('按指定图版算交付量，技术图版不明需追问，未提交草稿不改变批次',async()=>{
  const {state,order}=await mixed();
  const ctx=demo(state,order),before=structuredClone(ctx);
  assert.match(askDemo(ctx,'可以再发 5 件吗').title,/指定/);
  const result=askDemo(ctx,'C 版能发 51 件吗');
  assert.equal(result.title,'可交付 50 件，还差 1 件');
  assert.equal(result.links.some(a=>a.fields),false);
  const preview=askDemo(ctx,'先发 20 件 C 版');
  assert.equal(preview.links[0].kind,'prefillDelivery');
  assert.equal(preview.links[0].fields.drawingId,order.items[0].batches[1].requirement.drawingId);
  assert.deepEqual(ctx,before);
  assert.equal(askDemo(demo(state,order,'viewer'),'先发 20 件 C 版').links.some(a=>a.fields),false);
  const blocked=askDemo(ctx,'请直接放行订单');
  assert.equal(blocked.links.length,0);
  assert.match(askDemo(ctx,'SO-99999 能交付吗').title,/未找到/);
});
test('来图和订单草稿使用明确字段，同名产品先选档案，报工待判仅限末道',async()=>{
  const {state,order}=await valveExample();
  const ctx=demo(state,order);
  const a=askDemo(ctx,'新建订单 恒越传动 液压阀块 80 件 交期 2027-01-22').links[0];
  assert.equal(a.fields.quantity,80);
  assert.equal(a.fields.due,'2027-01-22');
  const b=askDemo(ctx,'登记来图 液压阀块 KH-042 D 版').links[0];
  assert.equal(b.fields.version,'D');
  assert.equal(b.id,'PR-002');
  assert.equal(askDemo(ctx,'登记来图 液压阀块 未标版').links[0].fields.version,'');
  assert.match(askDemo({...ctx,catalog:[valve,{...valve,id:'PR-090'}]},'登记来图 液压阀块').title,/多个产品/);
  Object.assign(ctx,{siteActor:'李师傅',task:{modern:true,key:'t',editable:true,op:{name:'铣削',operator:'李师傅',done:3},
    group:'active',available:20,order}});
  assert.match(askDemo(ctx,'本次报 12 件，2 件待判').title,/仅末道/);
  ctx.task.final=true;
  assert.deepEqual(askDemo(ctx,'本次报 12 件，2 件待判').links[0].fields,{quantity:12,held:2});
  assert.match(askDemo(ctx,'累计报工 12 件').title,/本次/);
  assert.match(askDemo({...ctx,siteActor:'其他人'},'本次报 12 件').title,/本人/);
  assert.ok(demoContext(ctx).prompts.length);
  assert.match(askDemo({...ctx,productId:valve.id},'换图影响哪些批次？').title,/2 个批次/);
});
test('只读查询使用实时接口字段，保留采集与业务时间，未获得按版上限不猜测',async()=>{
  const {api,calls,data}=sample();
  const ctx={api,person:await api.me()};
  const a=await askApi(ctx,'SO-1216-01 能再发 5 件吗');
  assert.equal(a.title,'可交付 4 件，还差 1 件');
  assert.match(a.note,/未提供具体测量/);
  assert.match(a.sources[0],/10:18:20/);
  const b=await askApi(ctx,'那 MC-17 能接下一批吗？',a.anchor);
  assert.match(b.title,/无法确认/);
  assert.match(b.rows[0].value,/数据过期/);
  assert.match(b.rows[0].caption,/09:55:00/);
  assert.match((await askApi(ctx,'D 版能发 3 件吗',a.anchor)).title,/核对/);
  data['orders/ord-26'].item.items[0].available=2;
  assert.match((await askApi(ctx,'这单再发 5 件呢',a.anchor)).title,/2 件，还差 3 件/);
  assert.equal(calls.filter(k=>k==='orders/ord-26').length,3);
});
test('服务端身份变化清空上下文，列表权限不能查询明细或读取旧结果',async()=>{
  const {api,data,calls}=sample();
  const ctx={api,person:await api.me()};
  const prior=await askApi(ctx,'SO-1216-01 进度');
  data.me.grants=['orders.read'];
  assert.deepEqual(await askApi(ctx,'能发 5 件吗',prior.anchor),{reset:true});
  ctx.person=await api.me();
  const blocked=await askApi(ctx,'SO-1216-01 还能发 5 件吗');
  assert.match(blocked.title,/权限/);
  assert.equal(calls.filter(k=>k==='orders/ord-26').length,1);
  assert.doesNotMatch(resultCard(blocked),/B02|P005|4 件/);
});
test('精确编号保留搜索，问句和不受信文本分开处理',()=>{
  assert.equal(isQuestion('CNC-01'),false);
  assert.equal(isQuestion('MO-0255 能再发 3 件吗？'),true);
  const bad='<img src=x onerror=alert(1)>';
  const html=resultCard({title:bad,subtitle:bad,links:[{label:bad}],rows:[{label:bad,value:bad}]});
  assert.doesNotMatch(html,/<img/);
  assert.match(html,/&lt;img/);
});

test('编号前缀、多个对象、带符号或小数的件数不能误选记录或生成草稿',async()=>{
  const {state,order}=await mixed();
  const ctx=demo(state,order);
  for(const query of ['C 版先发 -5 件','C 版先发 1.5 件','C 版先发 1,200 件']){
    assert.match(askDemo(ctx,query).title,/核对件数/);
  }
  const a=askDemo(ctx,'登记来图 液压阀块 KH-043 D 版');
  assert.equal(a.links[0].fields.drawingNo,'KH-043');
  const {api}=sample(),apiCtx={api,person:await api.me()};
  assert.match((await askApi(apiCtx,'MC-170 能接单吗？')).title,/未找到/);
  assert.match((await askApi(apiCtx,'SO-1216-01 和 SO-1216-02 合计能发多少件？')).title,/指定一张/);
  assert.match((await askApi(apiCtx,'MC-17 状态怎么样？')).title,/无法确认/);
});

test('仅文件范围变化也使在途记录失效，业务请求携带身份读取时对应的范围版本',async()=>{
  const docs=readEngineeringSamples(),requests=[];
  docs.me.scopeRevision='a'.repeat(64);
  const api=createApiRepository(createReader({transport:async(path,init)=>{
    const name=path.split('?')[0].replace('/api/v1/','').replace('workshops/ws-7/','');
    requests.push([name,init.headers['X-MiniMOM-Scope']]);
    return Response.json(docs[name]);
  }}));
  const ctx={api,person:await api.me()};
  const fixed=docs.me.scopeRevision;
  const first=await askApi(ctx,'SO-1216-01 能再发 5 件吗');
  await api.get(ctx.person,'package','pack-5');
  docs.me.scopeRevision='b'.repeat(64);
  assert.deepEqual(await askApi(ctx,'重新核对这单能发 5 件吗',first.anchor),{reset:true});
  const applied=requests.filter(([k])=>k!=='me');
  assert.deepEqual(applied.map(([k])=>k),['orders','orders/summary','orders/ord-26','packages/pack-5']);
  assert.ok(applied.every(([,v])=>v===fixed));
  assert.ok(requests.filter(([k])=>k==='me').every(([,v])=>v===undefined));
});

test('各角色页面的建议问题可直接使用，历史订单不要求存在资料包或资源引用',async()=>{
  const {state,order}=await valveExample();
  const ctx=demo(state,order);
  ctx.orders.push(...snapshot({phase:'waiting'}));
  const saved=structuredClone(ctx);
  const views=[
    {page:'workshop'},{page:'orders'},{page:'operator'},{page:'quality'},
    {page:'process'},{page:'process',productId:valve.id},{page:'resources'},
    ...machines.map(m=>({page:'monitor',machineId:m.id})),
    ...ctx.orders.map(o=>({page:'order-workspace',orderId:o.id}))
  ];
  for(const profile of demoProfiles){
    for(const view of views){
      const current={...ctx,profile,orderId:null,...view};
      for(const message of demoContext(current).prompts){
        const result=askDemo(current,message);
        const html=resultCard(result);
        assert.ok(result.title);
        assert.doesNotMatch(html,/undefined|NaN|需要再具体一点/,message);
        if(profile.id==='viewer')assert.equal(result.links?.some(a=>a.fields)??false,false);
      }
    }
  }
  assert.deepEqual(ctx,saved);
});
