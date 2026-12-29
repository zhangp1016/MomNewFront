// Drive our own loopback process using an isolated file or a dedicated empty PostgreSQL UI test DB.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
// The list suite signs in to the SQLite training site. A bare --lists used to
// fall through to the default factory suite and report a misleading success.
if(process.argv.includes('--lists')){
  assert.ok(process.argv.includes('--experience'),'Use npm run check:lists (--experience --lists).');
  assert.ok(!process.env.MINIMOM_UI_TEST_POSTGRES_URL,'The list suite uses the SQLite training site.');
}
const cwd=resolve('backend');
const shots=resolve(cwd,process.env.FACTORY_SCREENSHOT_DIR||'.local/factory-ui');
const python=resolve(cwd,'.venv/bin/python');
await mkdir(shots,{recursive:true});
const pg=process.env.MINIMOM_UI_TEST_POSTGRES_URL;
if(pg){
  const url=new URL(pg);
  assert.equal(url.protocol,'postgresql+asyncpg:');
  assert.match(url.pathname,/^\/minimom_test_ui_[a-z0-9_]+$/);
  assert.ok(['localhost','127.0.0.1',''].includes(url.hostname));
  assert.ok([...url.searchParams.keys()].every(k=>k==='host'||k==='port'));
  assert.ok(url.searchParams.getAll('host').every(host=>host.startsWith('/')));
}
const temp=await mkdtemp(resolve(cwd,'.local/browser-'));
const socket=createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
socket.close();await once(socket,'close');
const base='http://127.0.0.1:'+port;
const env={...process.env,MINIMOM_ENVIRONMENT:'local',MINIMOM_PUBLIC_ORIGIN:base,MINIMOM_DATABASE_URL:pg||'sqlite+aiosqlite:///'+temp+'/ui.db'};
const run=['-m','minimom'];
const secret='ui-'+randomUUID();
let service,browser,page,pilot;
const errors=[];
const snap=async name=>{if(process.env.FACTORY_SCREENSHOTS)await page.screenshot({
  path:resolve(shots,name+'.png'),animations:'disabled',style:'.fx-toast{visibility:hidden}'
});};
async function verify(){
  for(const name of ['EXPERIENCE_DIRECTORY','MDC_DIRECTORY','BACKUP_DIRECTORY'])delete env['MINIMOM_'+name];
  // Browser checks must never inherit a configured external model or credential.
  Object.assign(env,{MINIMOM_AI_KEY:'',MINIMOM_AI_MODE:'off',MINIMOM_AI_ALLOW_EXTERNAL:'false',
    MINIMOM_AI_URL:'',MINIMOM_AI_MODEL:'',MINIMOM_AI_MASTER_KEY:'',MINIMOM_AI_FACTORY_ID:'',MINIMOM_AI_INTRANET_URLS:'[]'});
  if(process.argv.includes('--assistant')){
    const {mockService}=await import('./check-assistant.mjs');
    pilot=await mockService(env);
  }else if(process.argv.includes('--devices')){
    const {startPilot}=await import('./check-devices.mjs');
    pilot=await startPilot(base,env);
  }
  if(process.argv.includes('--soak')){
    assert.ok(process.argv.includes('--wallboard')&&!pg);
    env.MINIMOM_DISPLAY_SESSION_MINUTES='540'; // only the isolated TV has a handover margin
  }
  execFileSync(python,[...run,'migrate'],{cwd,env});
  if(process.argv.includes('--decisions')||process.argv.includes('--wallboard')||process.argv.includes('--expansion')){
    assert.ok(!pg,'Decision replay needs an isolated local SQLite file.');
    const {prepare}=await import('./check-decisions.mjs');
    prepare({python,cwd,temp,env,secret});
    if(process.argv.includes('--wallboard')||process.argv.includes('--expansion')){
      env.MINIMOM_MDC_DIRECTORY=resolve(temp,'primary/mdc');
      execFileSync(python,['-m','examples.procet.install','--factory','main','--admin','admin'],{cwd,env});
    }
    if(process.argv.includes('--expansion')){
      const {prepareExpansion}=await import('./check-expansion.mjs');
      pilot=await prepareExpansion({base,cwd,python,temp,env});
    }
  }
  if(process.argv.includes('--showcase')){
    assert.ok(!pg,'Showcase exercises use a new, isolated SQLite training site.');
    env.MINIMOM_EXPERIENCE_DIRECTORY=resolve(temp,'training');
    execFileSync(python,['-m','tests.showcase_pilot',env.MINIMOM_EXPERIENCE_DIRECTORY],{cwd,env});
  }else if(process.argv.includes('--experience')){
    assert.ok(!pg,'The trial factory is a separate local SQLite copy.');
    env.MINIMOM_EXPERIENCE_DIRECTORY=resolve(temp,'training');
    execFileSync(python,['-m','examples.experience.install','--directory',env.MINIMOM_EXPERIENCE_DIRECTORY],{cwd,env});
  }
  if(process.argv.includes('--mdc')){
    assert.ok(!pg,'Use the temporary SQLite database for the protocol lab.');
    const {prepareLab}=await import('./check-mdc.mjs');
    pilot=await prepareLab({base,cwd,python,temp,env,secret});
  }
  service=spawn(python,[...run,'serve','--port',String(port),'--web'],{cwd,env,stdio:['ignore','ignore','pipe']});
  let diagnostic='';
  service.stderr.on('data',part=>{diagnostic=(diagnostic+part).slice(-1800);});
  for(let attempt=0;;attempt++){
    if(service.exitCode!==null||attempt>120)throw Error(diagnostic||'Server failed to start.');
    if(await fetch(base+'/health/ready').then(r=>r.ok,()=>false))break;
    await delay(100);
  }
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
    args:['--enable-unsafe-swiftshader','--disable-background-networking','--disable-extensions']});
  const newPage=async()=>{
    const context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
    const p=await context.newPage();
    p.setDefaultTimeout(9500);
    p.on('pageerror',error=>errors.push(error.stack||error.message));
    p.on('console',msg=>{if(msg.type()==='error'&&!msg.text().includes('401'))console.log(msg.text().slice(0,220));});
    return p;
  };
  page=await newPage();
  const q=selector=>page.locator(selector);
  const click=async (a,area='',id='')=>q(area+' [data-do="'+a+'"]'+(id?'[data-id="'+id+'"]':'')).filter({visible:true}).first().click();
  const view=id=>click('view','nav',id);
  const fill=async values=>{
    for(const [name,value] of Object.entries(values)){
      const control=q('form:visible [name="'+name+'"]').first();
      if(name==='categoryId')await control.selectOption({label:value});
      else await control.fill(String(value));
    }
  };
  const edit=async values=>{
    const intake=q('.fx-modal form[data-intake]');
    if(await intake.count()){
      if(values.code&&await intake.locator('[name=code]').isHidden())await intake.locator('[data-switch-number]').click();
      if(('brand' in values||'specification' in values)&&await intake.locator('[data-supplement]:not([open])').count())
        await intake.locator('[data-supplement] summary').click();
      const scope=intake.locator('select[name=areaId]');
      if(await scope.count()&&await scope.isVisible()&&!await scope.inputValue()&&await scope.locator('option[value=shared]').count())await scope.selectOption('shared');
    }
    await fill(values);
    const installing=await q('.fx-modal [data-install-preview]').count();
    const response=page.waitForResponse(r=>/\/(commands|uploads|model-originals)$/.test(r.url()));
    const only=q('.fx-modal [data-only-spec]');
    await (await only.count()?only:q('.fx-modal [type=submit]')).click();
    const result=await response;
    const payload=await result.json();
    assert.equal(result.status(),200,JSON.stringify(payload).slice(0,150));
    await q('.fx-modal').waitFor({state:'hidden'});
    const caption=installing?'(?:已保存|设备 .+ 已(?:安装到|从).+)':'已保存';
    await q('.fx-toast').filter({hasText:new RegExp('^'+caption+' · 修订 '+payload.revision+'$')}).waitFor();
    await page.waitForFunction(()=>!document.querySelector('.fx-modal').open);
  };
  await page.goto(base);
  await q('.fx-login').waitFor();
  if(process.argv.includes('--showcase')){
    const {checkShowcase}=await import('./check-showcase.mjs');
    await checkShowcase({page,q,view,click,fill,edit,base,snap});
    assert.deepEqual(errors,[]);
    console.log('PASS: seven 45-order training exercises, role changes, quantity guards and isolation.');
    return;
  }
  if(process.argv.includes('--expansion')){
    await pilot.check({page,q,view,click,fill,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: two expanded shop floors, protocol streams, product files, orders, programs, quality and maintenance.');
    return;
  }
  if(process.argv.includes('--wallboard')){
    const {checkWallboard}=await import('./check-wallboard.mjs');
    await checkWallboard({page,q,click,fill,edit,base,snap,secret,temp});
    assert.deepEqual(errors,[]);
    console.log('PASS: production wallboard, factory and workshop display, privacy, refresh, session and responsive layouts.');
    return;
  }
  if(process.argv.includes('--decisions')){
    const {checkDecisions}=await import('./check-decisions.mjs');
    await checkDecisions({page,q,view,click,fill,base,snap,secret,python,temp});
    assert.deepEqual(errors,[]);
    console.log('PASS: delivery evidence, follow-ups, local trials, decision review and responsive controls.');
    return;
  }
  if(process.argv.includes('--experience')){
    if(process.argv.includes('--lists')){
      const {checkListWindows}=await import('./check-list-windows.mjs');
      await checkListWindows({page,q,view,click,snap});
      assert.deepEqual(errors,[]);
      console.log('PASS: responsive list windows, stable headers, filtered counts, adjacent records and audit pages.');
      return;
    }
    const {checkExperience}=await import('./check-experience.mjs');
    await checkExperience({page,q,view,click,fill,edit,base,snap});
    assert.deepEqual(errors,[]);
    console.log('PASS: isolated experience, six roles, orders, private drafts, drawings, paging and mobile reports.');
    return;
  }
  if(process.argv.includes('--products')){
    const {checkProducts}=await import('./check-products.mjs');
    await checkProducts({page,q,view,click,fill,edit,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: factory product catalog, category maintenance, search, favorites, family and order selection.');
    return;
  }
  if(process.argv.includes('--mdc')){
    await pilot.check({page,q,view,click,fill,edit,snap,secret,service});
    assert.deepEqual(errors,[]);
    console.log('PASS: mixed protocol lab, diagnostics, charts, simulated monitoring, playback and recovery.');
    return;
  }
  if(process.argv.includes('--types')){
    const {checkInstallationTypes}=await import('./check-installation-types.mjs');
    await checkInstallationTypes({page,q,view,click,fill,edit,snap,secret,base});
    assert.deepEqual(errors,[]);
    console.log('PASS: type settings, matching, layout installation, retirement and manual stations.');
    return;
  }
  if(process.argv.includes('--equipment')){
    const {checkEquipment}=await import('./check-equipment.mjs');
    await checkEquipment({page,q,view,click,fill,edit,snap,secret,base});
    assert.deepEqual(errors,[]);
    console.log('PASS: legacy storage, first confirmation, cross-area installation, unmount and linked layout.');
    return;
  }
  if(process.argv.includes('--intake')){
    const {checkIntake}=await import('./check-resource-intake.mjs');
    await checkIntake({page,q,view,click,fill,edit,snap,secret,base});
    assert.deepEqual(errors,[]);
    console.log('PASS: resource specifications, shared numbering rules, physical items, batches, installation and calibration.');
    return;
  }
  if(process.argv.includes('--model-library')){
    const {checkModelLibrary}=await import('./check-model-library.mjs');
    await checkModelLibrary({page,q,view,click,fill,edit,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: resource settings, facility selection, protected templates, owner, engineering releases and access preview.');
    return;
  }
  if(process.argv.includes('--resources')){
    const {checkResources}=await import('./check-resources.mjs');
    await checkResources({page,q,view,click,fill,edit,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: unified ledger, selectable presets, linked assets, selective updates and two-level GLB.');
    return;
  }
  if(process.argv.includes('--workbench')){
    const {checkWorkbench}=await import('./check-workbench.mjs');
    await checkWorkbench({page,q,view,click,fill,edit,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: V0.99 factory workbench and company model library.');
    return;
  }
  if(process.argv.includes('--monitor')||pilot){
    const {checkMonitor}=await import('./check-monitor.mjs');
    await checkMonitor({page,q,view,click,fill,edit,snap,secret,afterSeed:pilot?.check});
    assert.deepEqual(errors,[]);
    console.log(process.argv.includes('--assistant')?'PASS: assistant preferences, history, drafts, per-turn consent and service management.':pilot?'PASS: read-only channel, playback, incidents, controlled NC exchange and in-house assistant.':'PASS: equipment drawer, task and order scope, inspection and analysis, machine and QC views, archive, mobile and fallback.');
    return;
  }
  if(process.argv.includes('--layouts')){
    const {checkLayouts}=await import('./check-layouts.mjs');
    await checkLayouts({page,q,view,click,fill,edit,snap,secret});
    assert.deepEqual(errors,[]);
    console.log('PASS: library, GLB, 3D and 2D drag, collisions, preview, history, reload, concurrent saves and non-WebGL editing.');
    return;
  }
  if(process.argv.includes('--areas')){
    const {checkAreas}=await import('./check-areas.mjs');
    await checkAreas({base,secret,newPage,getPage:()=>page,setPage:value=>{page=value;},q,view,click,fill,edit,snap});
    assert.deepEqual(errors,[]);
    console.log('PASS: factory scope, layouts, employee code, independent roles, multi-area route, transfers, count discrepancy, quality, delivery and device preference.');
    return;
  }
  await snap('01-setup');
  await fill({password:secret,repeat:secret});
  await q('.fx-login [type=submit]').click();
  await click('station.template');await edit({});
  await q('.workshop-info').waitFor();
  assert.equal(await q('.workshop-info [data-id=stations]').count(),0);
  assert.equal(await q('[data-do=plant-settings]').count(),1);
  assert.equal(await q('.fx-menu [data-do=plant-settings]').count(),1);
  await q('#world canvas, .fx-map').first().waitFor({timeout:25000});
  await delay(850);
  await snap('02-workshop');
  console.log('Workshop rendering:',await q('#world canvas:visible').count()?'WebGL':'plan',errors);
  await click('account');await click('view','.fx-menu','staff');
  assert.equal(await q('.fx-main .fx-heading button').count(),1);
  assert.equal(await q('.fx-menu [aria-current=page][data-id=staff]').count(),1);
  await click('person.save');
  await fill({name:'张师傅',code:'G008',login:'zhang',password:secret});
  await q('[name=roles][value=operator]').check();await q('[name=roles][value=quality]').check();
  await q('[name=stations]').first().check();
  await edit({});
  await q('.fx-drawer').getByText('张师傅').first().waitFor();
  await snap('03-personnel');
  const manager=page;
  page=await newPage();
  await page.goto(base);
  await q('form.fx-login').waitFor();
  const theme=()=>q('html').getAttribute('data-theme');
  assert.equal(await theme(),'light');
  assert.equal(await q('.fx-entry h1').innerText(),'轻量化生产运营管理系统');
  await snap('login-light');
  await click('theme','.fx-entry-header');
  assert.equal(await theme(),'dark');
  await page.reload();
  await q('form.fx-login').waitFor();
  assert.equal(await theme(),'dark');
  await snap('login-dark');
  await fill({login:'zhang',password:secret});
  await click('theme','.fx-entry-header');
  assert.equal(await theme(),'light');
  assert.equal(await q('[name=login]').inputValue(),'zhang');
  assert.equal(await q('[name=password]').inputValue(),secret);
  await q('.fx-login [type=submit]').click();
  await q('.fx-stats').waitFor();
  assert.equal(await theme(),'light');
  assert.equal(await q('.fx-stats strong').first().innerText(),'1');
  assert.equal(await q('.fx-menu [data-id=staff]').count(),0);
  await page.keyboard.press('Control+k');
  await q('.fx-quick input').fill('CNC-02');
  assert.equal(await q('.fx-quick [role=option]').count(),0);
  await q('.fx-quick input').fill('CNC-01');
  await page.keyboard.press('Enter');
  await q('.fx-drawer').getByText('CNC-01',{exact:true}).waitFor();
  const employee=page;
  page=manager;
  await click('person.status');
  await edit({});
  await q('.fx-drawer').getByText('已停用').first().waitFor();
  await employee.reload();await employee.locator('.fx-login').waitFor();
  await employee.context().close();
  await view('products');await click('product.save');
  await edit({code:'PL-10',name:'安装连接板',categoryId:'板类零件 / 连接板',material:'铝合金',customer:'启航精密',drawingNo:'DWG-10'});
  await click('file.upload');
  await q('[name=file]').setInputFiles({name:'图纸.txt',mimeType:'text/plain',buffer:Buffer.from('图纸 A')});
  await edit({version:'A'});
  await click('arc-mode','','steps');await click('version.new');
  await q('.rt-common [data-rt=choose]').click();
  await q('.rt-common [data-rt=use]').filter({hasText:'图纸.txt'}).click();
  await q('.rt-common [data-rt=close]').click();
  await edit({version:'A.1',drawing:'A',step:'精铣'});
  for(const action of ['submit','approve','publish']){
    await q('[data-do="version.decide"][data-extra="'+action+'"]').click();await edit({});
  }
  await q('.pa-version').getByText('已发布').first().waitFor();
  await click('book-tab','.fx-book-tabs','production');
  await q('.pa-content pre').getByText('图纸 A').waitFor();
  await snap('04-product');
  await view('resources');await click('resource.save');
  await q('[name=type]').selectOption('material');
  await edit({name:'铝合金方坯',code:'AL-01',unit:'件'});
  await click('asset.new');await edit({code:'B-AL01',source:'自购',location:'原料架',quantity:50});
  await q('.fx-drawer').getByText('B-AL01',{exact:true}).waitFor();
  await snap('05-resource');
  await view('orders');await click('order.create');
  await click('pick-product');await q('.pc-pick-row').filter({hasText:'PL-10'}).click();
  await edit({number:'SO-010',customer:'启航精密',due:'2027-01-06',quantity:5});
  await click('batch.dispatch');
  await edit({number:'L-01'});
  await q('.fx-drawer').getByText('L-01',{exact:false}).first().waitFor();
  await snap('06-order');
  await click('open-task','.fx-drawer');
  await click('locate','.fx-drawer');
  await q('.fx-drawer [data-do=open-order]').waitFor();
  assert.equal(await q('.fx-drawer [data-do=monitor]').count(),0);
  await q('.fx-drawer [data-section=orders] summary').click();
  assert.equal(await q('.fx-drawer [data-do="station.save"]').count(),0);
  await delay(480);await snap('51-equipment');
  await click('open-order','.fx-drawer');
  await click('open-batch-files');
  await q('.pa-content pre').getByText('图纸 A').waitFor();
  assert.match(await q('.pa-notice').innerText(),/L-01/);
  await q('[data-arc-basis]').selectOption('');
  await click('version.copy');
  await q('.rt-common [data-rt=replace]').click();
  await q('.rt-common [name=original]').setInputFiles({name:'图纸.txt',mimeType:'text/plain',buffer:Buffer.from('图纸 B')});
  await q('.rt-inspection summary').click();
  await q('[data-rt=add-feature]').click();
  await fill({feature:'定位基面宽度',lower:'4.960',upper:'5.040',samples:2});
  await q('[data-feature] [name=gauge]').uncheck();
  await snap('qa-plan');
  await edit({version:'A.2',drawing:'B',uploadVersion:'B',note:'更换至客户确认的 B 图'});
  await q('.pa-version').getByText(/定位基面宽度/).first().waitFor();
  for(const action of ['submit','approve','publish']){
    await q('[data-do="version.decide"][data-extra="'+action+'"]').click();await edit({});
  }
  await click('quick');
  await q('.fx-quick input').fill('SO-010');
  await page.keyboard.press('Enter');
  await click('batch.change');
  await edit({reason:'更新工艺图版'});
  await q('.fx-drawer').getByText('工艺 A.2 · 图版 B',{exact:true}).waitFor();
  await click('open-task');
  await click('task.act');await edit({});
  await click('task.use');await edit({quantity:5});
  await q('.fx-drawer').getByText('B-AL01',{exact:true}).waitFor();
  await click('task.report');
  await edit({quantity:1});
  await click('task.first');
  await q('[name=decision]').selectOption('accept');
  await edit({value:'5.002',reason:'首件尺寸合格'});
  await click('task.report');
  // Let the service commit once, then lose the response on the way to the browser.
  await fill({quantity:4});
  let posts=0;
  const drop=async route=>{
    posts++;
    const actual=await route.fetch();
    assert.equal(actual.status(),200);
    await route.abort('connectionreset');
  };
  await page.route('**/commands',drop);
  await q('.fx-modal [type=submit]').click();
  await q('.fx-modal [data-do=check-receipt]').waitFor();
  assert(await q('.fx-modal [type=submit]').isDisabled());
  await snap('receipt-pending');
  await click('check-receipt','.fx-modal');
  await q('.fx-modal').waitFor({state:'hidden'});
  await page.unroute('**/commands',drop);
  assert.equal(posts,1);
  await q('.fx-drawer').getByText('待判定').first().waitFor();
  await snap('07-tasks');
  await click('open-quality','.fx-drawer');
  await q('.fx-drawer').getByText('批次详情',{exact:true}).waitFor();
  await view('orders');
  await click('view','.fx-main','quality');
  await q('.fx-records tr[data-do]').filter({hasText:'L-01'}).click();
  await q('.fx-drawer').getByText('批次详情',{exact:true}).waitFor();
  for(const action of ['pass','release','ship']){
    await q('[data-do="batch.decide"][data-extra="'+action+'"]').click();
    if(action==='pass'){
      await fill({quantity:1});
      assert.equal(await q('.qa-reading:visible').count(),1);
      await fill({quantity:5});
      assert.equal(await q('.qa-reading:visible').count(),2);
      await q('.qa-reading [name=value]').first().fill('5.010');
      await q('.qa-reading [name=value]').last().fill('5.012');
      await snap('qa-inspect');
      await click('add-measure','.fx-modal');
      for(const [key,value] of Object.entries({feature:'孔径',value:'20.010',lower:'19.98',upper:'20.02'})){
        await q('.fx-measure [name='+key+']').fill(value);
      }
    }
    if(action==='ship'){
      await fill({quantity:6});
      assert.equal(await q('[data-shipment]').innerText(),'图版 B · 可交 5 件，超出 1 件。');
      assert.equal(await q('.fx-modal form').evaluate(form=>form.checkValidity()),false);
    }
    await edit({quantity:5});
  }
  await click('open-order');
  await q('.fx-drawer').getByText('已交付').first().waitFor();
  await page.reload();
  await view('orders');
  await q('[data-action="order"]').first().click();
  await q('.fx-drawer .fx-line').filter({hasText:'已放行 / 已交付'}).getByText('5 / 5 件',{exact:true}).waitFor();
  assert.match(await q('.fx-drawer').innerText(),/已交付\s*5 件/);
  await q('.fx-history summary').click();
  await q('.fx-result').getByText('20.010 mm',{exact:true}).waitFor();
  await q('.fx-history summary').click();
  const selected=q('.cockpit-card[data-selected=true]');
  assert.ok(await selected.evaluate(el=>{
    const frame=el.closest('.cockpit-scroll').getBoundingClientRect(),card=el.getBoundingClientRect();
    return card.left>=frame.left-1&&card.right<=frame.right+1;
  }),'Opening a drawer must keep the selected order visible');
  await q('.ask-launch').click();
  await q('.ask-compose textarea').fill('这单还能发 1 件吗？');
  await q('.ask-compose button').click();
  await q('.ask-card').filter({hasText:'可交 0 件'}).first().waitFor();
  await snap('11-assistant');
  await q('[aria-label="关闭助手"]').click();
  await click('theme');
  await snap('08-delivery');
  await page.setViewportSize({width:390,height:844});
  await snap('09-mobile');
  await click('close','.fx-drawer');
  await view('resources');
  assert.match(await q('.fx-main .rs-spec-card').filter({hasText:'AL-01'}).innerText(),/可用量\s*45 件/);
  assert.ok(await q('.rs-spec-grid').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Narrow-screen cards must fit the viewport');
  await snap('10-mobile-resources');
  await click('account');await click('password');
  const nextSecret='ui-'+randomUUID();
  await fill({previous:secret,password:nextSecret,repeat:nextSecret});
  await q('.fx-modal [type=submit]').click();
  await q('.fx-login').waitFor();
  assert.equal(await theme(),'dark');
  assert.ok(await q('.fx-welcome').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await snap('login-mobile');
  await fill({login:'admin',password:nextSecret});
  await q('.fx-login [type=submit]').click();
  await view('orders');
  await q('[data-action="order"]').first().click();
  await q('.fx-history summary').click();
  await q('.fx-result').getByText('20.010 mm',{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await click('close','.fx-drawer');
  await click('directory.import','.fx-main','orders');
  const csv='订单编号,客户,客户单号,交期,产品编号,数量,备注\n'+Array.from({length:10},(_,i)=>
    'SO-B'+(100+i)+',启航精密,PO-'+i+',2031-06-20,PL-10,20,交班测试').join('\n');
  await q('[name=csv]').setInputFiles({name:'orders.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await q('[data-import]').getByText(/10 单.*校验通过/).waitFor();
  await snap('qa-import');
  await edit({});
  await view('tasks');await click('shift.confirm');
  await q('[data-sh-totals]').getByText(/发货 5/).waitFor();
  const grouped=q('.sh-order').filter({hasText:'SO-010'});
  await grouped.getByText('净交付 5 件').waitFor();
  await grouped.locator('[data-sh-order]').click();
  await q('[data-sh-selection] strong').getByText('SO-010').waitFor();
  await q('[data-sh-focus]').selectOption('shipments');
  await q('.sh-voucher').filter({hasText:'SO-010'}).getByText('登记交付 · 5',{exact:true}).waitFor();
  await q('[data-sh-back]').click();
  await grouped.getByText('净交付 5 件').waitFor();
  await snap('qa-shift-orders');
  await q('[data-sh-focus]').selectOption('shipments');
  await q('.sh-voucher').filter({hasText:'SO-010'}).getByText('登记交付 · 5',{exact:true}).waitFor();
  await fill({paperReports:5,paperShipments:4});
  assert.equal(await q('.fx-modal form').evaluate(form=>form.checkValidity()),false);
  await fill({note:'补核 1 件签收凭据'});
  const endTime=q('[data-shift=end]');
  await endTime.fill('23:58');
  assert.equal(await q('.fx-modal [name=paperShipments]').inputValue(),'');
  await endTime.fill('00:00');
  await q('[data-sh-totals]').getByText(/发货 5/).waitFor();
  assert.equal(await q('.fx-modal [name=paperShipments]').inputValue(),'4');
  assert.equal(await q('.fx-modal [name=note]').inputValue(),'补核 1 件签收凭据');
  await snap('qa-shift');
  await edit({});
  await click('shift.confirm');
  await q('.sh-list summary').click();
  await q('.sh-record').getByText('补核 1 件签收凭据').waitFor();
  await click('cancel','.fx-modal');
  await click('account');await click('exit');
  await q('.fx-login').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: setup, permissions, scoped search, revocation, files, approval, change, stock, work, measurements, shipment, reload, mobile, password and logout.');
}
try{await verify();}
catch(error){
  console.log('Browser errors:',errors);
  if(page&&!page.isClosed()){
    await page.locator('.fx-key').evaluateAll(nodes=>nodes.forEach(node=>node.remove())).catch(()=>{});
    await snap('failure').catch(()=>{});
    console.log((await page.locator('body').innerText()).slice(-700));
  }
  throw error;
}finally{
  await pilot?.close();
  await browser?.close();
  if(service&&service.exitCode===null){const exit=once(service,'exit');service.kill();await exit;}
  await rm(temp,{recursive:true,force:true});
}
