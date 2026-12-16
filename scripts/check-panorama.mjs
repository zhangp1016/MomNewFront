// Optional integration checks. Run after both builds with Playwright and Chromium installed.
// Use an isolated browser context, including for the file:// build. No user profile is touched.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const offline=process.argv.includes('--offline');
const source=process.env.PANORAMA_DEV_URL;
const previewServer=offline||source?null:await (await import('vite')).preview({preview:{host:'127.0.0.1',port:0,open:false}});
const fileUrl=process.env.PANORAMA_OFFLINE_FILE?pathToFileURL(process.env.PANORAMA_OFFLINE_FILE):new URL('../MiniMOM-Workshop-Demo.html',import.meta.url);
const url=offline?fileUrl.href:
  source||previewServer.resolvedUrls.local[0];
const failures=[];
let browser;

async function openPage(disable3D=false){
  const page=await browser.newPage({viewport:{width:1366,height:768},locale:'zh-CN',reducedMotion:'reduce'});
  page.setDefaultTimeout(25000);
  page.on('pageerror',err=>failures.push(err.message));
  page.on('request',r=>{
    if(/^https?:/.test(r.url())&&(offline||new URL(r.url()).origin!==new URL(url).origin||!['GET','HEAD'].includes(r.method())))failures.push(r.url());
  });
  if(disable3D)await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){
      return type.startsWith('webgl')?null:original.call(this,type,...args);
    };
  });
  await page.goto(url,{waitUntil:'domcontentloaded'});
  assert.equal(await page.locator('meta[name=application-version]').getAttribute('content'),version);
  return page;
}

const control=(page,action,id)=>page.locator('[data-action="'+action+'"]'+(id?'[data-id="'+id+'"]':'')).filter({visible:true}).first();

async function panorama(page){
  const click=(...args)=>control(page,...args).click();
  const text=selector=>page.locator(selector).innerText();
  const check=async(selector,pattern)=>assert.match(await text(selector),pattern);
  const tab=id=>click('monitor-tab',id);
  const select=async id=>{
    await page.selectOption('#monitor-machine',id);
    await page.waitForSelector('#monitor-model canvas');
    assert.equal(await page.locator('#monitor-model canvas').count(),1);
  };
  const monitor='#monitor';
  const button=(action,id)=>control(page,action,id);
  await page.waitForSelector('.machine-tag[aria-label^="CNC-02"]');
  assert.equal(await page.locator('.machine-tag:visible').count(),6);
  await check('.machine-tag[aria-label^="CNC-04"]',/首件待确认/);
  await click('top');await click('angle');
  await click('scene-settings');
  await page.uncheck('#workshop-walls');await page.check('#workshop-walls');
  await page.uncheck('[data-layer=fixtures]');await page.check('[data-layer=fixtures]');
  await page.selectOption('#workshop-quality','high');await page.selectOption('#workshop-quality','auto');
  await click('close-settings');
  await click('layout-edit');await click('layout-cancel');
  await click('showcase');
  for(const id of ['next','walk','exit'])await page.click('[data-show="'+id+'"]');
  await click('workshop-filter','运行');
  await page.click('.machine-tag[aria-label^="CNC-02"]');
  await click('monitor-open');await page.waitForSelector('#monitor-model canvas');
  await check('.monitor-left',/48 \/ 80 件/);
  await check('.monitor-left',/32 \/ 80 件/);
  await check('#monitor-program-state',/O0249/);
  console.log('OK · 车间组件、布局、漫游和任务');
  await check('#monitor-pending',/疑似崩刃/);
  await click('monitor-view','analysis');
  await check('#monitor-incident-head',/疑似崩刃/);
  await check('#monitor-incident-body',/86%/);
  await check('#monitor-incident-body',/42%/);
  await check('#monitor-history-info',/N0040/);
  assert.equal(await page.locator('#monitor-zoom canvas').count(),1);
  await click('monitor-replay-step','-1');
  const locked=await text('#monitor-review-time');
  for(const id of ['program','tools','trend']){
    await tab(id);assert.equal(await text('#monitor-review-time'),locked);
  }
  await click('monitor-task');
  await check('#site-task-title',/液压阀块/);
  assert.equal(await page.locator('#operator form').count(),0);
  await click('site-back');
  assert.equal(await text('#monitor-review-time'),locked);
  await click('monitor-view','inspection');
  assert.equal(await page.locator('.monitor-stage-slot canvas').count(),1);
  console.log('OK · 双模式、事件证据、跨页签锁定与现场任务往返');
  await click('monitor-mode','inside');await click('monitor-trajectory');
  assert.equal(await page.isVisible('#monitor-path-legend'),true);
  await click('monitor-mode','panel');await click('monitor-mode','透视');
  const checked=()=>page.locator('[data-monitor-metric]:checked').evaluateAll(nodes=>nodes.map(n=>n.dataset.monitorMetric));
  await click('monitor-part','spindle');assert.deepEqual(await checked(),['0','3']);
  await click('monitor-part-focus');
  await click('monitor-part','table');assert.deepEqual(await checked(),['2']);
  await click('monitor-part','tool');assert.deepEqual(await checked(),['3','1']);
  await check('#monitor-part-info',/T06/);
  await click('monitor-mode','outside');
  await click('monitor-metric','3');
  await click('monitor-stop');
  await check('#monitor-state',/暂停/);
  await click('monitor-stop');
  await click('monitor-analysis','efficiency');await check('#monitor-efficiency',/加工占比/);
  await click('monitor-analysis','joint');
  await page.selectOption('#monitor-range','120');
  await page.locator('#monitor-chart').click({position:{x:150,y:30}});
  await check('.monitor-left',/样件试切/);
  assert.doesNotMatch(await text('.monitor-left'),/MO-0249/);
  await check('.monitor-previous-task',/未关联任务程序/);
  const cursor=await page.inputValue('#monitor-replay-slider');
  await click('monitor-part','panel');
  assert.equal(await page.inputValue('#monitor-replay-slider'),cursor);
  await check('#monitor-part-info',/无程序位置反馈/);
  await click('monitor-part-close');
  await click('monitor-replay-step','1');
  await page.selectOption('#monitor-replay-speed','4');
  await click('monitor-replay-play');await click('monitor-replay-play');
  await click('monitor-live');
  await check('.monitor-left',/MO-0249/);
  await click('monitor-expand');assert.equal(await page.isVisible('.monitor-overview'),false);
  await page.keyboard.press('Escape');assert.equal(await page.isVisible('.monitor-overview'),true);
  await click('theme');
  console.log('OK · 三维部件、跨任务回放、额外分析与切换主题');
  await tab('program');
  for(const [value,expected] of [['content',/内容不一致/],['mismatch',/版本不一致/],['missing',/未核验/],['match',/机内文件已核验/]]){
    await page.selectOption('#monitor-version-scenario',value);await check('.monitor-mark',expected);
    if(value==='content'){
      await click('monitor-diff');await click('monitor-diff');
      await check('[data-diff-line][aria-current]',/N0040/);
    }
  }
  await page.locator('.monitor-attachment summary').last().click();
  await check('.monitor-file-preview',/O0249/);
  await click('monitor-joint');await page.waitForSelector('#monitor-code .current');
  await tab('guard');
  for(const [id,expected] of [['chip',/仅预警/],['break',/等待反馈/],['stopped',/已反馈/]]){
    await click('monitor-scenario',id);
    await check('#monitor-guard-mode',expected);
    if(id==='break'){
      await check('#monitor-state',/待核实/);
      assert.ok((await page.locator('#monitor-readings strong').allTextContents()).every(v=>v==='—'));
    }
  }
  await check('#monitor-state',/已停机/);
  await tab('events');
  await click('monitor-filter','runtime');
  await page.locator('.monitor-event').filter({hasText:'等待机床反馈'}).locator('button').click();
  await check('#monitor-history-info',/已请求停机/);
  await check('#monitor-state',/已停机/);
  assert.ok((await page.locator('#monitor-readings strong').allTextContents()).every(v=>v==='—'));
  await click('monitor-live');await tab('guard');
  await click('monitor-scenario','normal');
  await tab('events');await click('monitor-signal');
  await check('#monitor-state',/采集中断/);await check('#monitor-updated',/最后有效/);
  await tab('tools');assert.doesNotMatch(await text('#monitor-bottom-content'),/T06/);
  await tab('guard');assert.equal(await button('monitor-scenario','normal').count(),0);
  await tab('events');await click('monitor-signal');await check('#monitor-state',/运行/);
  await click('monitor-filter','runtime');await click('monitor-event');await check('#monitor-history',/返回实时/);
  await page.keyboard.press('Escape');
  console.log('OK · 程序内容证据、监护、断线和事件定位');
  await tab('archive');
  await page.selectOption('#monitor-profile','partial');
  await check('#monitor-channels',/缺少采样/);
  await page.selectOption('#monitor-profile','stale');
  await check('#monitor-channels',/数据过期/);
  assert.equal(await text('[data-action=monitor-metric][data-id="3"] strong'),'—');
  await page.selectOption('#monitor-profile','full');
  await tab('trend');
  await click('monitor-analysis','efficiency');await check('#monitor-efficiency',/四通道完整/);
  await click('monitor-analysis','trend');
  await tab('events');
  await page.locator('.monitor-case-row').filter({hasText:'疑似断刀'}).first().locator('[data-action=monitor-case-detail]').click();
  await check('.monitor-review',/收到独立停止反馈/);
  await page.fill('#monitor-person','演示复核人');
  await page.selectOption('#monitor-outcome',{label:'检查完成'});
  await page.fill('#monitor-note','已复核模拟事件');
  await click('monitor-resolve');await check('.monitor-review',/已复核模拟事件/);
  await click('monitor-view','inspection');
  await select('CNC-03');
  await check('#monitor-state',/未采集/);
  assert.equal(await button('monitor-replay-play').isDisabled(),true);
  await tab('guard');await check('#monitor-bottom-content',/未接入/);
  await select('CNC-04');await check('.monitor-left',/首件待确认/);
  await tab('events');await check('#monitor-bottom-content',/未收到控制器报警码/);
  await click('monitor-task');await check('#operator',/换刀后首件待确认/);
  await check('#operator',/MO-0250/);
  await page.keyboard.press('Escape');assert.equal(await page.inputValue('#monitor-machine'),'CNC-04');
  await tab('tools');await check('#monitor-bottom-content',/钻头/);
  await tab('archive');await check('#monitor-bottom-content',/待登记/);
  await select('QC-01');await check('.monitor-right',/人工记录/);
  assert.equal(await button('monitor-tab','guard').count(),0);
  await select('CNC-05');await check('.monitor-left',/暂无生产任务/);
  await select('CNC-01');await check('#monitor-state',/待机/);
  await select('CNC-02');await tab('trend');
  for(const [width,height] of [[1920,1080],[1280,720],[1024,768],[921,720],[820,1000],[390,844],[360,780],[320,640]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await page.locator('.monitor-side button:visible').count(),6);
    const issues=await page.evaluate(()=>{
      const outer=document.querySelector('#monitor');
      const nodes=[...outer.querySelectorAll('.monitor-heading,.monitor-left,.monitor-center,.monitor-right,.monitor-program')];
      const errors=[outer,...nodes].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.id);
      const tabs=outer.querySelector('.monitor-tabs');
      if(tabs.scrollHeight>tabs.clientHeight+1)errors.push('tab scrollbar');
      if(innerWidth>920&&outer.scrollHeight>outer.clientHeight+1)errors.push('overflow');
      const rects=nodes.map(el=>el.getBoundingClientRect());
      for(let i=0;i<rects.length;i++)for(const b of rects.slice(i+1)){
        const a=rects[i];
        if(Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1)errors.push('overlap');
      }
      return errors;
    });
    assert.deepEqual(issues,[],width+' px '+issues.join(' '));
  }
  await click('monitor-part','tool');await check('#monitor-part-info',/T06/);
  await click('monitor-part-focus');await click('monitor-trajectory');
  assert.equal(await page.isVisible('#monitor-path-legend'),true);
  await tab('guard');await click('monitor-scenario','chip');await check('#monitor-guard-mode',/仅预警/);
  await page.setViewportSize({width:1366,height:768});
  await click('monitor-back');await check('#detail',/CNC-02/);
  assert.equal(await button('workshop-filter','运行').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator(monitor+' canvas').count(),0);
  console.log('OK · 六个工位、响应式排版和返回现场');
  await page.keyboard.press('Escape');
  await click('workshop-filter','全部');
  await page.fill('#query','MO-0248');
  await page.click('#results [data-action="locate"][data-id="MO-0248"]');
  await check('.route-title',/MO-0248/);
  await click('route-detail');
  await page.click('.route-steps [data-id="CNC-03"]');
  await check('#detail',/未采集/);
  await click('monitor-open');await page.waitForSelector('#monitor-model canvas');
  await check('#monitor-state',/未采集/);
  const canLoseContext=await page.locator('#monitor-model canvas').evaluate(canvas=>{
    const extension=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    extension?.loseContext();
    return Boolean(extension);
  });
  if(canLoseContext){
    await page.waitForSelector('#monitor-model.model-unavailable');
    await click('monitor-retry');await page.waitForSelector('#monitor-model canvas');
    assert.equal(await page.locator('#monitor-model canvas').count(),1);
    await check('#monitor-state',/未采集/);
    console.log('OK · 单机绘图上下文丢失与重试');
  }
  await click('monitor-back');await check('#detail',/CNC-03/);
  await check('.route-title',/返回路线/);
  await click('route-detail');await check('.route-title',/MO-0248/);
  await click('route-exit');
  for(const id of ['orders','process','operator','workshop']){
    await page.click('header nav [data-action="'+id+'"]');
    assert.equal(await page.locator('header nav [data-action="'+id+'"]').getAttribute('aria-pressed'),'true');
  }
  console.log('OK · 订单路线、返回追踪和四个业务入口');
}
async function fallback(page){
  await page.click('.plan-card[data-id="CNC-02"]');
  await control(page,'monitor-open').click();
  await page.waitForSelector('#monitor-model.model-unavailable');
  await control(page,'monitor-tab','guard').click();
  await control(page,'monitor-scenario','break').click();
  assert.match(await page.locator('#monitor-state').innerText(),/待核实/);
  await control(page,'monitor-retry').click();
  await page.waitForSelector('#monitor-model.model-unavailable');
  await control(page,'monitor-back').click();
  await page.waitForSelector('.plan-card[data-id="CNC-02"]');
  console.log('OK · 禁用 WebGL 后的平面图、详情和监护');
}

try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  const page=await openPage();
  await panorama(page);
  await page.close();
  await fallback(await openPage(true));
  assert.deepEqual(failures,[]);
  console.log('PASS',offline?'offline':source?'development':'production',version);
}finally{
  await browser?.close();
  if(previewServer)await previewServer.close();
}
