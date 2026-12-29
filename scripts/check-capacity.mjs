// Invoked only by tests/release_capacity.py against its own disposable HTTP server.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.argv[2];
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const secret=readFileSync(0,'utf8');
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
  args:['--disable-background-networking','--disable-extensions','--enable-unsafe-swiftshader']});
const errors=[];
const times={orders:[],tasks:[]};
const cold=[],screen=[];
const p95=a=>Math.round(a.sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1]);
async function login(i){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{
    if(!r.url().endsWith('/operations/page'))return;
    const payload=r.postDataJSON();
    if(payload.orderIds.length!==1)errors.push('unrequested order detail');
  });
  page.setDefaultTimeout(15000);
  await page.goto(base);
  await page.fill('.fx-login [name=login]','planner'+i);
  await page.fill('.fx-login [name=password]',secret);
  const start=performance.now();
  await page.click('.fx-login [type=submit]');
  await page.waitForSelector('[data-do=account]');
  await paint(page);
  cold.push(performance.now()-start);
  return page;
}
async function paint(page){
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
}
async function visit(page,view){
  const isOrder=view==='orders';
  const start=performance.now();
  await page.click('nav [data-do=view][data-id='+view+']');
  if(isOrder)await page.locator('[data-action=order-view][data-id=table]').click();
  const list=page.locator('.fx-page-nav').filter({hasText:isOrder?'共 1000 单':'共 3000 道工序'});
  await list.first().waitFor();
  const item=page.locator(isOrder?'.cockpit-table tbody tr':'.fx-main [data-do=select]').first();
  await item.waitFor();
  await paint(page);
  const painted=performance.now();
  await item.click();
  const drawer=page.locator('.fx-drawer');
  await drawer.filter({hasText:isOrder?'打开完整订单':'随工资料'}).waitFor();
  await drawer.getByText('正在读取作业详情…').waitFor({state:'hidden'});
  times[view].push([painted-start,performance.now()-start]);
}
// Exercise deep pages outside the timing samples. Browsing summaries must
// not fetch the details of any order until the user selects a result.
async function deepPages(page,view,total){
  const orders=view==='orders';
  await page.click('nav [data-do=view][data-id='+view+']');
  const field=page.locator('main [data-list-page]');
  await field.waitFor();
  await paint(page);
  if(!orders){
    const cards=page.locator('main .tk-grid .tk-card');
    const firstId=await cards.first().getAttribute('data-id');
    const lastPage=Number(await field.getAttribute('max'));
    assert.ok(lastPage>100);
    await field.fill(String(lastPage));
    await field.press('Enter');
    await paint(page);
    assert.match(await page.locator('main .lp-count').innerText(),new RegExp('–'+total+' / 共 '+total));
    assert.notEqual(await cards.first().getAttribute('data-id'),firstId);
    const search=page.locator('main [data-search]');
    await search.fill('SO-TEST-0999');
    await paint(page);
    assert.equal(await field.inputValue(),'1');
    assert.equal(await cards.count(),3);
    await search.fill('');
    await page.locator('[data-do=task-layout][data-id=table]').click();
    await paint(page);
    console.log('task cards',lastPage,'pages, last page and full-set search passed');
  }
  const rows=page.locator('main .lp-window tbody tr[data-id]');
  const first=await rows.first().getAttribute('data-id');
  const pages=Number(await field.getAttribute('max'));
  assert.ok(pages>=100);
  const requested=[];
  const capture=r=>{if(r.url().endsWith('/operations/page'))requested.push(r.postDataJSON().orderIds);};
  page.on('request',capture);
  await field.fill(String(pages));
  await field.press('Enter');
  await paint(page);
  assert.equal(await field.inputValue(),String(pages));
  assert.notEqual(await rows.first().getAttribute('data-id'),first);
  assert.match(await page.locator('main .lp-count').innerText(),new RegExp('–'+total+' / 共 '+total));
  assert.ok(await page.locator('main [data-list-move="1"]').isDisabled());
  assert.equal(requested.length,0);
  await rows.last().click();
  const drawer=page.locator('.fx-drawer');
  await drawer.filter({hasText:orders?'打开完整订单':'随工资料'}).waitFor();
  assert.equal(await drawer.locator('.lp-neighbors span').innerText(),total+' / '+total);
  assert.ok(await drawer.locator('[data-do=list-record][data-id="1"]').isDisabled());
  assert.ok(requested.length<=1);
  await drawer.locator('[data-do=close]').click();
  await page.locator('main [data-search]').fill('SO-TEST-0999');
  await paint(page);
  assert.equal(await field.inputValue(),'1');
  assert.equal(await rows.count(),orders?1:3);
  await page.locator('main [data-search]').fill('');
  if(orders)await page.locator('[data-action=order-view][data-id=board]').click();
  else await page.locator('[data-do=task-layout][data-id=board]').click();
  const lane=page.locator('main [data-stage]:has(.lp-more)').first();
  const cards=lane.locator(orders?'.cockpit-card-main':'.fx-task-card');
  const ids=()=>cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.id));
  const before=await ids();
  assert.equal(before.length,24);
  await lane.locator('.lp-more').click();
  const after=await ids();
  assert.equal(after.length,48);
  assert.equal(new Set(after).size,48);
  assert.deepEqual(after.slice(0,24),before);
  page.off('request',capture);
  console.log(view,'pages',pages,'last record, full-set search and incremental board checks passed');
}
try{
  const pages=[];
  for(let i=0;i<10;i++)pages.push(await login(i));
  for(let pass=0;pass<2;pass++)for(const view of ['orders','tasks']){
    await Promise.all(pages.map(p=>visit(p,view)));
  }
  await deepPages(pages[0],'orders',1000);
  await deepPages(pages[0],'tasks',3000);
  console.log('login to first workspace paint, individual sessions',cold.length,'p95 ms:',p95(cold));
  for(let pass=0;pass<2;pass++)await Promise.all(pages.map(async p=>{
    const start=performance.now();
    await p.goto(base+'/?screen=production');
    await p.locator('.wb-row').nth(2).waitFor();
    await paint(p);
    screen.push(performance.now()-start);
  }));
  console.log('wallboard navigation to first data',screen.length,'p95 ms:',p95(screen));
  assert.deepEqual(errors,[]);
  for(const [name,entries] of Object.entries(times)){
    const list=p95(entries.map(e=>e[0])),detail=p95(entries.map(e=>e[1]));
    console.log(name,entries.length,'samples, browser p95 ms, list:',list,'including first detail:',detail);
    assert.ok(list<2000&&detail<2000,name+' list or detail exceeded the 2 s trial target');
  }
}finally{await browser.close();}
