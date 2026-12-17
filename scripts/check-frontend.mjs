// Optional UI regression suite. Uses a temporary Chromium profile, never an existing session.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {readSamples} from '../tests/fixtures/readonly.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const offline=process.argv.includes('--offline');
const locked=process.argv.includes('--api-only');
const dev=process.env.FRONTEND_DEV_URL;
const failures=[];
let browser,server;

// Serve only the existing Vite output in memory. This also runs on the Windows
// side when the WSL installation of Vite cannot be executed by Windows Node.
async function target(){
  if(offline)return process.env.FRONTEND_OFFLINE_FILE?pathToFileURL(process.env.FRONTEND_OFFLINE_FILE).href:
    new URL('../MiniMOM-Workshop-Demo.html',import.meta.url).href;
  if(dev)return dev;
  const dir=new URL(locked?'../dist-api/':'../dist/',import.meta.url);
  const assets=new URL('assets/',dir);
  const files=new Map([['/',await readFile(new URL('index.html',dir))]]);
  for(const file of await readdir(assets))files.set('/assets/'+file,await readFile(new URL(file,assets)));
  if(locked){
    const bundle=[...files.values()].map(bytes=>bytes.toString()).join('');
    assert.doesNotMatch(bundle,/MO-0248|SO-1216-01|workshop-orders-v1|workshop-people-v1|minimom-account-v1|__minimom_samples|CNC-01|product-samples/);
  }
  server=createServer((req,res)=>{
    const path=req.url.split('?')[0],file=files.get(path);
    if(!file){res.writeHead(404).end();return;}
    const mime=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.png')?'image/png':'text/html';
    res.setHeader('Content-Type',mime);
    res.end(file);
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:'+server.address().port+'/';
}
async function open(){
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1366,height:840},reducedMotion:'reduce'});
  page.setDefaultTimeout(14000);
  page.on('pageerror',err=>failures.push(err.message));
  page.on('request',request=>{
    if(!['GET','HEAD'].includes(request.method())||offline&&/^https?:/.test(request.url()))
      failures.push(request.method()+' '+request.url());
  });
  const q=selector=>page.locator(selector);
  const go=(action,id,area='')=>q(area+` [data-action="${action}"]`+(id?`[data-id="${id}"]`:'')).filter({visible:true}).first().click();
  const nav=action=>go(action,null,'header.top nav');
  const field=async(selector,pairs)=>{
    for(const [name,value] of Object.entries(pairs))await q(selector+` [name="${name}"]`).first().fill(String(value));
  };
  const account=async code=>{
    await go('account');
    await go('account-switch');
    await q('#account-options button').filter({has:q('small').filter({hasText:code})}).first().click();
    await q('#account-picker').waitFor({state:'hidden'});
  };
  const waitText=text=>page.getByText(text,{exact:true}).filter({visible:true}).first().waitFor();
  return {page,q,go,nav,field,account,waitText};
}

async function demo(url,freeze){
  const {page,q,go,nav,field,account,waitText}=await open();
  await page.goto(url);
  await q('header.top').waitFor();
  assert.equal(await q('meta[name=application-version]').getAttribute('content'),version);
  await account('G001');
  await nav('orders');
  assert(await q('[data-action=new-order]').first().isDisabled());
  await account('G003');
  await nav('process');
  await go('open-approval-queue');
  await go('approval-filter','all');
  await q('[data-id="PV-MO-0248"]:visible').first().click();
  await go('fork-process');
  const editor=q('#process-editor');
  await editor.locator('[name=machine]').first().selectOption('CNC-05');
  for(let i=0;i<2;i++)await editor.locator('[data-action=remove-operation]').last().click();
  await editor.locator('[name=operation]').first().fill('末道检验');
  await editor.locator('[type=submit]').click();
  await go('pv-submit');
  const approval=q('[data-action=pv-approve]');
  await approval.waitFor();
  assert(await approval.isDisabled());
  await account('G002');
  await go('pv-approve');
  await q('#workflow-error').filter({hasText:'复核意见'}).waitFor();
  await q('#review-note').fill('核对版本差异，仅供演示');
  await go('pv-approve');
  await go('pv-publish');
  await q('[data-action=fork-process]').waitFor();
  await account('G004');
  await nav('orders');
  await go('new-order');
  await field('#order-editor',{customer:'集成验收厂',due:'2027-01-15',product:'精密轴承座',quantity:6});
  const choices=q('#order-editor [name=itemVersion]');
  const index=(await choices.locator('option').allTextContents()).findIndex(label=>label.includes('A.2'));
  assert(index>0);
  await choices.selectOption({index});
  await page.getByRole('button',{name:'登记订单',exact:true}).click();
  const oid='MO-0255';
  const tab=id=>go('order-work-tab',id);
  const orderTab=async name=>{
    await nav('orders');
    await go('order',oid);
    await go('order-work-open',oid);
    await tab(name);
  };
  await go('order-work-open',oid);
  await tab('plan');
  await q('summary:visible').filter({hasText:'分批设置'}).click();
  await q('[data-item-plan]:visible').first().fill('4,2');
  await go('plan-item');
  await go('release-batch');
  await go('release-batch');
  await q('[data-action=release-batch]:visible').first().waitFor({state:'hidden'});
  await account('G008');
  await nav('operator');
  const report=async(quantity,held)=>{
    await field('.partial-report',{quantity,held});
    await q('.partial-report [type=submit]').click();
    await page.getByText('报工已提交 · '+quantity+' 件',{exact:true}).first().waitFor();
  };
  const ship=async quantity=>{
    const input=q('#order-delivery [name=quantity]');
    await input.waitFor();
    assert.equal(await input.getAttribute('max'),String(quantity));
    await input.fill(String(quantity));
    await q('#order-delivery [type=submit]').click();
    await page.waitForFunction(expected=>document.querySelector('#order-delivery [name=quantity]')?.max!==expected,String(quantity));
  };
  await go('production-task',oid);
  await report(4,freeze?0:1);
  await account('admin');
  if(freeze){
    await orderTab('quality');
    if(!await q('.inspection-record-form').first().isVisible())await q('.inspection-record summary').first().click();
    await go('add-inspection-row');
    await field('.inspection-record-form',{inspector:'试验员',serial:'A-1',measureItem:'外观',requirement:'无划痕',actual:'有划痕'});
    await q('.inspection-record-form select[name=result]').first().selectOption('不合格');
    await q('.inspection-record-form [type=submit]').first().click();
    await q('.quality-review-form').first().waitFor({state:'attached'});
    await tab('delivery');
    await ship(3);
    await page.reload();
    await go('quality-queue',null,'.workshop-info');
    await go('queue-filter','review');
    await q('#queue-query').fill('0255');
    await go('queue-open',oid);
    await page.setViewportSize({width:375,height:812});
    await page.waitForFunction(()=>{
      const tabs=document.querySelector('#order-workspace .work-tabs');
      const active=tabs.querySelector('[aria-pressed=true]').getBoundingClientRect();
      return active.x>=tabs.getBoundingClientRect().x&&active.right<=tabs.getBoundingClientRect().right;
    });
    await field('.quality-review-form',{actor:'质量员',reason:'逐件复核并确认影响范围'});
    await q('.quality-review-form [name=decision]').selectOption('release');
    await q('.quality-review-form [type=submit]').click();
    await q('#action-dialog [value=confirm]').click();
    await q('.quality-review-form').waitFor({state:'detached'});
    await tab('delivery');
    assert.equal(await q('#order-delivery [name=quantity]').getAttribute('max'),'1');
    await go('order-work-back');
    assert.equal(await q('#queue-query').inputValue(),'0255');
    await go('queue-back');
    await page.setViewportSize({width:390,height:844});
    await nav('orders');
    await q('.cockpit-table').waitFor();
    assert(await q('#orders').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await go('toggle-order-filters');
    await q('#cockpit-customer').selectOption({label:'集成验收厂'});
    assert.equal(await q('.cockpit-table tbody tr').count(),1);
    assert.equal(await q('[data-action=order-metric][data-id=open] strong').textContent(),'1');
  }else{
    await orderTab('delivery');
    await ship(3);
    await tab('quality');
    await field('.inspection-form',{reason:'复核确认符合要求'});
    await q('.inspection-form [type=submit]').first().click();
    await q('.inspection-form').first().waitFor({state:'detached'});
    await tab('delivery');
    await ship(1);
    await nav('operator');
    if(await q('[data-action=site-back]').isVisible())await go('site-back');
    await go('production-task',oid);
    await report(1,0);
    await q('.site-handoff summary').click();
    await q('#site-handoff select').selectOption('李师傅');
    await q('#site-handoff [type=submit]').click();
    await q('#action-dialog [value=confirm]').click();
    await waitText('任务已交接给 李师傅');
    await q('#site-actor').selectOption('李师傅');
    await q('[data-action=site-open][data-id^="MO-0255:"]:visible').first().click();
    await report(1,0);
    await orderTab('delivery');
    await ship(2);
    await page.reload();
    await orderTab('delivery');
    assert.match(await q('#order-workspace').innerText(),/6 \/ 6 件/);
  }
  const saved=await page.evaluate(()=>({
    orders:JSON.parse(localStorage.getItem('workshop-orders-v1')),
    versions:JSON.parse(localStorage.getItem('workshop-process-versions-v1'))
  }));
  const order=saved.orders.find(row=>row.id===oid);
  assert(order.items[0].productId&&order.items[0].batches[0].operations[0].taskId);
  assert(order.deliveries.every(d=>d.id&&d.allocations.length));
  if(freeze)assert.equal(order.items[0].batches[0].qualityReviews.length,1);
  else assert.equal(order.deliveries.reduce((sum,d)=>sum+d.quantity,0),6);
  const published=saved.versions.find(v=>v.id===order.items[0].processVersionId);
  assert(published&&published.history.at(-1).roleId==='reviewer');
  assert.equal(published.history.at(-1).personId,'p2');
  assert(published.history.at(-1).fileIds.every(id=>published.files.some(f=>f.id===id)));
  await page.close();
  console.log('OK ·',freeze?'实测冻结、部分交付、首页待办复核、手机列表':'分角色审批、分批下达、判定、跨班报工、交付与刷新');
}

async function apiChecks(url){
  const {page,q,go,waitText}=await open();
  const target=url+(locked?'?source=demo':'?source=api');
  let state='ok',delayed=null;
  const requests=[];
  await page.addInitScript(()=>{
    const get=Storage.prototype.getItem;
    window.businessReads=[];
    Storage.prototype.getItem=function(k){
      if(k.startsWith('workshop-'))window.businessReads.push(k);
      return get.call(this,k);
    };
  });
  await page.route('**/api/v1/**',async route=>{
    const request=route.request();
    const uri=new URL(request.url());
    const key=uri.pathname.replace(/^.*\/api\/v1\/(?:workshops\/ws-7\/)?/,'');
    requests.push(key);
    if(request.method()!=='GET')throw new Error(request.method());
    const samples=readSamples();
    if(state==='expired'&&key==='me')return route.fulfill({status:401,body:'internal message'});
    if(state==='denied'&&key.startsWith('orders/ord-'))return route.fulfill({status:403,body:'internal message'});
    if(state==='partial'&&key==='orders')return route.fulfill({status:503});
    if(state==='filter'&&key==='orders'&&uri.searchParams.has('customerId'))return route.fulfill({status:422});
    if(key==='me')samples.me.scopeRevision=(state==='file-change'?'b':'a').repeat(64);
    if(state==='file-change'&&key==='orders'){
      assert.equal(request.headers()['x-minimom-scope'],'b'.repeat(64));
      return route.abort('internetdisconnected');
    }
    if(state==='next-day'&&key==='me')samples.me.workshop.businessDate='2026-12-17';
    if((state==='refresh-down'||state==='next-day')&&key==='orders')return route.abort('internetdisconnected');
    if(state==='offline')return route.abort('internetdisconnected');
    if(state==='invalid'&&key==='me')return route.fulfill({status:200,contentType:'text/html',body:'<html></html>'});
    if(state==='scope')samples.me.grants=['tasks.read'];
    if(state==='empty'){
      const aggregate=samples['orders/summary'];
      aggregate.scopeCount=aggregate.total=0;
      for(const name of Object.keys(aggregate.counts))aggregate.counts[name]=0;
      samples.orders.items=[];samples.orders.total=0;
    }
    if(state==='timeout'||(state==='slow'&&key==='stations')){
      delayed=route;
      return;
    }
    if(!Object.hasOwn(samples,key))throw new Error('Unexpected request '+key);
    return route.fulfill({json:samples[key]});
  });
  const clean=async()=>{
    const text=await q('body').innerText();
    assert.doesNotMatch(text,/MO-0248|CNC-01|新增订单|内部模拟|提交报工|internal message/);
    if(locked)assert.doesNotMatch(text,/返回演示|查看接口样例/);
    assert.equal(await q('#world,canvas,[data-action="account"],#people,#account-menu').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.businessReads),[]);
  };
  state='partial';
  await page.goto(target);
  await waitText('数据暂不可用');
  await go('module','operator');
  await waitText('SO-1216-01');
  await clean();
  state='filter';
  await go('module','orders');
  await q('#cockpit-customer').selectOption('company-9');
  await waitText('筛选条件无效');
  await go('clear-order-filters');
  await waitText('SO-1216-01');
  assert.equal(await q('#cockpit-customer').inputValue(),'');
  state='ok';
  assert.equal(await q('body').getAttribute('data-source'),'api');
  await clean();
  for(const view of ['timeline','table','board']){
    await go('order-view',view);
    await waitText('SO-1216-01');
  }
  await go('order','ord-26');
  await waitText('4 件');
  await go('version','version-5');
  await waitText('端盖工艺卡.pdf');
  await go('back');await go('back');
  await go('module','process');await waitText('PT-260');
  await go('module','workshop');await waitText('上次状态');
  await go('module','operator');await waitText('SO-1216-01');
  await page.setViewportSize({width:360,height:780});
  await go('order','ord-26');await waitText('4 件');
  assert(await q('.api-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await go('back');
  await page.setViewportSize({width:1366,height:840});

  state='slow';
  await go('module','workshop');
  await page.getByRole('status').filter({hasText:'工位概况'}).waitFor();
  await go('module','orders');
  await waitText('SO-1216-01');
  await delayed.fulfill({json:readSamples().stations}).catch(()=>{});
  await q('.cockpit-card').waitFor();
  state='refresh-down';await go('refresh');
  await q('.api-stale').waitFor();
  await waitText('SO-1216-01');
  state='ok';await go('refresh');await waitText('SO-1216-01');
  assert.equal(await q('.api-stale').count(),0);
  await go('order','ord-26');await go('version','version-5');await waitText('端盖工艺卡.pdf');
  state='file-change';await go('refresh');await waitText('连接失败');
  assert.equal(await q('.api-stale,.cockpit-card').count(),0);
  assert.doesNotMatch(await q('body').innerText(),/北辰传动|端盖工艺卡|SO-1216/);
  state='ok';await go('retry');await waitText('SO-1216-01');
  state='next-day';await go('refresh');await waitText('连接失败');
  assert.equal(await q('.api-stale,.cockpit-card').count(),0);
  assert(!/北辰传动|SO-1216/.test(await q('body').innerText()));
  state='ok';await go('retry');await waitText('SO-1216-01');
  state='denied';await go('order','ord-26');await waitText('无访问权限');
  await clean();
  assert(!/北辰传动|SO-1216/.test(await q('body').innerText()));
  state='scope';requests.length=0;
  await go('retry');await waitText('现场任务');
  await q('.api-card').first().waitFor();
  assert.equal(await q('[data-action=module]').count(),1);
  assert.equal(await q('[data-action=order]').count(),0);
  assert.deepEqual(requests,['me','tasks']);
  for(const [scenario,expected] of [['empty','暂无订单'],['expired','需要重新登录'],['invalid','等待后端接入'],['offline','连接失败'],['timeout','读取超时']]){
    state=scenario;
    await page.goto(target);
    await waitText(expected);
    await clean();
    assert(!/北辰传动|SO-1216/.test(await q('body').innerText())||scenario==='empty');
  }
  await delayed.abort().catch(()=>{});
  state='ok';await go('retry');await waitText('SO-1216-01');
  await clean();
  await page.close();
  console.log('OK · 只读数据、授权、空列表、过期、断网、超时、重试、竞态以及多级详情');
}

try{
  const url=await target();
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
    args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  if(!locked){
    await demo(url,true);
    await demo(url,false);
  }
  if(!offline)await apiChecks(url);
  assert.deepEqual(failures,[]);
  console.log('PASS',offline?'offline':locked?'api-only':dev?'development':'production',version);
}finally{
  await browser?.close();
  server?.close();
}
