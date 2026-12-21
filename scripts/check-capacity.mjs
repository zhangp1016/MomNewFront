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
  const list=page.locator('.fx-page-nav').filter({hasText:isOrder?' / 1000':' / 3000'});
  await list.first().waitFor();
  const item=page.locator(isOrder?'.cockpit-card-main':'.fx-main [data-do=select]').first();
  await item.waitFor();
  await paint(page);
  const painted=performance.now();
  await item.click();
  const drawer=page.locator('.fx-drawer');
  await drawer.filter({hasText:isOrder?'打开完整订单':'随工资料'}).waitFor();
  await drawer.getByText('正在读取作业详情…').waitFor({state:'hidden'});
  times[view].push([painted-start,performance.now()-start]);
}
try{
  const pages=[];
  for(let i=0;i<10;i++)pages.push(await login(i));
  for(let pass=0;pass<2;pass++)for(const view of ['orders','tasks']){
    await Promise.all(pages.map(p=>visit(p,view)));
  }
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
