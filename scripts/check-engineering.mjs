// Isolated, local-only UI acceptance. Requires Playwright and a running Vite server or the offline file.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const offline=process.argv.includes('--offline');
const service=process.argv.includes('--service');
assert.ok(!(service&&offline));
const base=service?new URL(process.env.FRONTEND_SERVICE_URL||'http://localhost:8101/'):offline?pathToFileURL(resolve(process.env.FRONTEND_OFFLINE_FILE||'MiniMOM-Workshop-Demo.html')):
  new URL(process.env.FRONTEND_DEV_URL||'http://localhost:5173/');
assert.ok(offline||['localhost','127.0.0.1','[::1]'].includes(base.hostname));
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
  args:['--enable-unsafe-swiftshader','--disable-background-networking','--disable-extensions']});
async function run(scenario){
  const context=await browser.newContext({viewport:{width:1366,height:820},locale:'zh-CN',reducedMotion:'reduce'});
  const page=await context.newPage();
  const errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  const q=selector=>page.locator(selector);
  const seen=async selector=>(await q(selector).first().innerText()).replace(/\s+/g,' ');
  async function go(action,id,area=''){
    await q(area+' [data-action="'+action+'"]'+(id?'[data-id="'+id+'"]':'')).filter({visible:true}).first().click();
  }
  const nav=name=>go(name,null,'header.top nav');
  const tab=name=>go('order-work-tab',name);
  const ef='dialog[open] form.eng-form';
  const oid='MO-0255';
  const file=name=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from('样例 '+name)});
  async function fill(area,fields){
    for(const [key,value] of Object.entries(fields)){
      const node=q(area+' [name="'+key+'"]').first();
      if(typeof value==='boolean')await node.setChecked(value);
      else if(typeof value==='object')await node.setInputFiles(value);
      else if(await node.evaluate(n=>n.tagName)==='SELECT')await node.selectOption(value);
      else await node.fill(String(value));
    }
  }
  async function confirm(fields={}){
    await fill(ef,fields);
    await q(ef+' [type=submit]').first().click();
    try{await q(ef).waitFor({state:'hidden',timeout:3800});}
    catch(error){throw new Error((await q(ef).innerText())||error.message);}
  }
  async function receive(version){
    await go('eng-receive',null,'#process');
    await confirm({productId:'PR-002',customer:'恒越传动',drawingNo:'KH-042',partNo:'0412',version,
      source:'客户来图单 · SO-080',file:file(version)});
  }
  async function attach(kind,version){
    await q('[data-action=eng-attach][data-kind='+kind+']:visible').first().click();
    await confirm({version,file:file(kind+'-'+version)});
  }
  async function decide(action){
    await go('eng-decide-'+action);
    await confirm({note:'核对演示来图和适用批次'});
  }
  async function needs(ids){
    await go('eng-requirements');
    for(const id of ids)await q(ef+' [name="need"][value="'+id+'"]').check();
    await confirm();
  }
  const step=i=>q('.eng-steps button').nth(i).click();
  async function start(actor){
    await nav('operator');
    if(await q('[data-action=site-back]:visible').count())await go('site-back');
    await q('#site-actor').selectOption(actor);
    await go('production-task',oid);
  }
  async function report(quantity){
    const target='.partial-report';
    await fill(target,{quantity});
    if(await q(target+' [name=held]').count())await fill(target,{held:0});
    await q(target+' [type=submit]').click();
    await q(target+' [type=submit]').waitFor({state:'hidden'});
  }
  async function orderTab(key){
    await nav('orders');
    await go('order',oid);
    await go('order-work-open',oid);
    await tab(key);
  }
  async function revise(note,scope){
    await nav('process');
    await go('select-product','PR-002');
    await go('open-product-workspace','PR-002');
    await go('workspace-tab','overview');
    await go('eng-revise');
    await confirm({note,scope});
  }
  const url=new URL(base);
  url.search=['trace','assistant'].includes(scenario)?'source=demo&case=valve-ready&view=delivery':
    scenario==='api'?'source=sample':scenario==='people'?'source=demo':'source=demo&case=valve';
  const exchanges=[];
  if(service){
    url.search='source=demo'; // The API-only client must stay locked even with a stale demo link.
    page.on('request',req=>{
      const uri=new URL(req.url());
      if(uri.origin!==base.origin||uri.pathname.includes('__minimom_samples'))errors.push('unexpected origin');
      if(req.method()!=='GET')exchanges.push(req.method()+' '+uri.pathname);
    });
  }
  await page.goto(url.href,{waitUntil:'domcontentloaded'});
  const ask=async (message,expected)=>{
    const input=q('#mom-assistant[open] textarea');
    await input.fill(message);
    await input.press('Enter');
    await q('.ask-card').filter({hasText:expected}).waitFor();
  };
  if(scenario==='api'){
    if(service){
      await page.getByRole('button',{name:'进入联调样例'}).click();
      await q('.api-scope').waitFor();
      assert.equal(await q('body').getAttribute('data-source'),'api');
      assert.match(await seen('.api-top'),/联调样例/);
    }
    await q('.ask-launch:enabled').click();
    await ask('SO-1216-01 能再发 5 件吗？',/可交付 4 件，还差 1 件/);
    assert.match(await seen('.ask-card'),/10:18:20/);
    await ask('那 MC-17 能接下一批吗？',/无法确认/);
    assert.match(await seen('.ask-card'),/数据过期.*09:55:00/);
    await q('#mom-assistant [data-close]').click();
    await go('module','resources');
    await go('model');
    await q('.api-content h1').filter({hasText:/^模型修订$/}).waitFor();
    await go('refresh');
    await q('[data-action=back]').waitFor();
    assert.match(await seen('.api-content'),/模型修订.*M2/);
    await go('module','process');
    await go('productFiles');
    await go('package');
    await q('.api-content').getByText('文件受限',{exact:true}).first().waitFor();
    assert.match(await seen('.api-content'),/P005.*文件受限/);
    await go('order');
    await go('version');
    await go('setups');
    await q('[data-action=setupInput]').last().click();
    await q('.api-content').getByText('T03',{exact:true}).waitFor();
    await go('refresh');
    await q('.api-content').getByText('T03',{exact:true}).waitFor();
    await go('module','operator');
    await go('usage');
    await go('archive');
    await q('.api-content').getByText('历史输入清单',{exact:true}).waitFor();
    if(service){
      await go('module','workshop');
      await q('.api-card').filter({hasText:'数据过期'}).waitFor();
      const other=await page.context().newPage();
      await other.goto(base.href);
      await other.locator('.ask-launch:enabled').click();
      await other.locator('#mom-assistant[open]').waitFor();
      await go('sign-out');
      await q('#session-entry').waitFor();
      await other.locator('#session-entry').waitFor();
      assert.equal(await other.locator('#mom-assistant[open]').count(),0);
      assert.doesNotMatch(await other.locator('body').innerText(),/MC-17|SO-1216-01/);
      await other.close();
      assert.deepEqual(exchanges,['POST /api/v1/session','DELETE /api/v1/session']);
      assert.equal(await page.evaluate(()=>localStorage.length),0);
    }
  }else if(scenario==='people'){
    const memberForm='#person-editor';
    const choose=(name,value)=>q(memberForm+' [name="'+name+'"][value="'+value+'"]').check();
    const submit=id=>q(id+' [type=submit]').click();
    const proceed=()=>q('#action-dialog [value=confirm]').click();
    const open=async()=>{await go('account');await go('people-open');};
    await go('account');
    assert.match(await seen('#account-menu'),/管理员.*admin/);
    await go('account-info');
    assert.match(await seen('.pm-profile'),/人员与工位管理/);
    await go('close-editor');
    await open();
    assert.equal(await q('.pm-table [data-member]').count(),12);
    await q('#people-status').selectOption('multi');
    assert.equal(await q('.pm-table [data-member]').count(),3);
    await go('people-tab','roles');
    assert.equal(await q('.pm-presets button').count(),9);
    await go('people-template','technician');
    assert.match(await seen('#person-detail'),/工艺员.*产品与工艺.*王工/);
    await go('people-add','technician');
    assert.equal(await q(memberForm+' :checked').getAttribute('value'),'technician');
    assert.equal(await q(memberForm+' [name=code]').inputValue(),'G013');
    await q(memberForm+' [name=name]').fill('吴师傅');
    await choose('roles','operator');
    await q('#pm-rights summary').click();
    assert.match(await seen('#pm-rights'),/2 个角色.*产品与工艺.*现场作业/);
    await choose('stations','CNC-05');
    await submit(memberForm);
    assert.match(await seen('#action-message'),/CNC-05.*张师傅.*吴师傅/);
    await q('#action-dialog [value=cancel]').click();
    await q(memberForm+' [type=submit]:enabled').waitFor();
    assert.equal(await q(memberForm+' [name=stations]:checked').count(),1);
    await submit(memberForm);
    await proceed();
    await q(memberForm).waitFor({state:'hidden'});
    assert.match(await seen('#person-detail'),/G013.*吴师傅.*CNC-05.*工艺员.*操作工/);
    await go('people-status');
    assert.match(await seen('.app-notice'),/移交.*CNC-05/);
    await page.reload();
    await open();
    await q('#people-query').fill('cnc-05');
    const row=q('.pm-table [data-member]');
    assert.equal(await row.count(),1);
    const id=await row.getAttribute('data-member');
    await row.click();
    await go('people-edit',id);
    await q(memberForm+' [value=operator]').uncheck();
    await submit(memberForm);
    assert.match(await seen('#action-message'),/CNC-05.*未分配/);
    await q('#action-dialog [value=cancel]').click();
    await go('close-editor');
    await q('#discard-dialog [value=discard]').click();
    await q(memberForm).waitFor({state:'hidden'});
    await go('account');
    await go('account-switch');
    await q('#account-query').fill('老板');
    assert.equal(await q('#account-options button:visible').count(),1);
    assert.match(await seen('#account-options'),/刘总/);
    await q('#account-query').fill('g013');
    assert.equal(await q('#account-options button:visible').count(),1);
    await go('account-use',id);
    await q('#operator').waitFor();
    assert.equal(await q('#site-actor').count(),0);
    assert.match(await seen('.site-header'),/吴师傅.*G013.*CNC-05/);
    await nav('orders');
    assert.ok(await q('[data-action=new-order]').first().isDisabled());
    await page.reload();
    await go('account');
    assert.equal(await q('#account-menu [data-action=people-open]').count(),0);
    assert.match(await seen('#account-menu'),/吴师傅.*返回管理员/);
    await go('account-admin');
    await open();
    await go('people-tab','stations');
    await go('people-assign','CNC-05');
    await q('#station-editor select').selectOption('p8');
    await submit('#station-editor');
    await proceed();
    await q('#station-editor').waitFor({state:'hidden'});
    assert.match(await q('.pm-position').filter({hasText:'CNC-05'}).innerText(),/张师傅/);
    await go('people-tab','members');
    await go('people-detail',id);
    await go('people-status',id);
    await proceed();
    await q('#person-detail .pm-state[data-enabled=false]').waitFor();
    await go('account');
    await go('account-switch');
    assert.equal(await q('#account-options button[data-id="'+id+'"]').count(),0);
    await go('close-editor');
    await go('people-status',id);
    await proceed();
    await q('#person-detail .pm-state[data-enabled=true]').waitFor();
    await q('#person-detail [data-section=events] summary').click();
    assert.match(await seen('#person-detail .history'),/启用账号.*停用账号.*调整工位分配.*新增人员/);
    await go('people-close');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await q('#people').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await go('people-detail','p5');
    assert.ok(await q('#person-detail .panel-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await go('people-close');
    await go('people-back');
    await q('#people').waitFor({state:'hidden'});
    if(!offline){
      // An administrator disables an account while its tab has an unsaved order.
      const other=await context.newPage();
      other.on('pageerror',error=>errors.push(error.message));
      await other.goto(url.href);
      const click=action=>other.locator('[data-action="'+action+'"]:visible').first().click();
      await click('account');
      await click('account-switch');
      await other.locator('#account-options [data-id=p4]').click();
      await click('orders');
      await click('new-order');
      const form=other.locator('#order-editor');
      const fields={customer:'本机回归测试',due:'2027-03-03',product:'精密轴承座',quantity:'6'};
      for(const [name,value] of Object.entries(fields))await form.locator('[name="'+name+'"]').first().fill(value);
      await open();
      await go('people-detail','p4');
      await go('people-status','p4');
      await proceed();
      await q('#person-detail .pm-state[data-enabled=false]').waitFor();
      await form.getByRole('button',{name:'登记订单',exact:true}).click();
      await form.locator('#edit-error').filter({hasText:'其他标签页'}).waitFor();
      assert.equal(await form.locator('[name=customer]').inputValue(),fields.customer);
      assert.equal(await other.evaluate(()=>localStorage.getItem('workshop-orders-v1')),null);
      await click('close-editor');
      await other.locator('#discard-dialog [value=discard]').click();
      await other.getByRole('button',{name:'读取更新'}).click();
      await click('account');
      await other.locator('#account-menu').filter({hasText:'账号不可用'}).waitFor();
      await other.close();
    }
  }else if(scenario==='assistant'){
    const capture=()=>page.evaluate(()=>Object.entries(localStorage).filter(([k])=>/orders-v1|engineering-v1/.test(k)));
    await q('#order-delivery').waitFor();
    const before=await capture();
    assert.ok(before.length>0);
    await q('.ask-launch').click();
    await ask('C 版能发 51 件吗？',/可交付 30 件，还差 21 件/);
    await ask('先发 20 件 C 版',/带入交付表单/);
    await q('.ask-card [data-link]').first().click();
    assert.equal(await q('#order-delivery [name=quantity]').inputValue(),'20');
    assert.match(await seen('#order-delivery [name=drawingId] option:checked'),/C/);
    assert.deepEqual(await capture(),before);
    await page.reload();
    await go('account');
    await go('account-switch');
    await go('account-use','p1');
    await q('.ask-launch').click();
    await ask('先发 20 件 C 版',/可交付 30 件/);
    assert.doesNotMatch(await seen('.ask-card'),/带入交付表单/);
    await ask('登记来图 液压阀块 KH-042 D 版',/无权/);
    await page.keyboard.press('Escape');
    await q('#mom-assistant[open]').waitFor({state:'hidden'});
    assert.deepEqual(await capture(),before);
    await page.reload();
    await go('account');
    assert.match(await seen('#account-menu'),/刘总.*返回管理员/);
    await go('account-admin');
    await q('#query').fill('MO-0255 进度？');
    await q('#query').press('Enter');
    await q('.ask-card').filter({hasText:/MO-0255/}).waitFor();
    await ask('登记来图 液压阀块 KH-042 D 版',/KH-042/);
    await q('.ask-card [data-link]').first().click();
    assert.equal(await q(ef+' [name=version]').inputValue(),'D');
    assert.equal(await q(ef+' [name=drawingNo]').inputValue(),'KH-042');
    assert.deepEqual(await capture(),before);
  }else if(scenario==='trace'){
    const trace=q('.eng-detail').filter({hasText:'DN-080-C'});
    await trace.locator('summary').click();
    assert.match(await trace.innerText(),/P002[\s\S]*AL-6102[\s\S]*CAL-01/);
    await tab('technical');
    const basis=q('details.eng-detail').filter({hasText:'本批资料'}).last();
    await basis.locator('summary').click();
    await basis.locator('[data-action="eng-packet"][data-purpose="nc-simulation"]').click();
    const packet=JSON.parse(await q('dialog[open] pre').innerText());
    assert.equal(packet.files.find(f=>f.kind==='program').version,'V4');
    await go('close-editor');
    await tab('delivery');
    if(!await trace.evaluate(node=>node.open))await trace.locator('summary').click();
    await trace.getByText('AL-6102',{exact:true}).click();
    assert.match(await seen('.rs-drawer'),/AL-6102.*MO-0255/);
  }else if(scenario==='inventory'){
    await nav('resources');
    await go('theme');
    await go('eng-spec');
    await confirm({type:'fixture',name:'支撑座',code:'Z01',drawing:'K-911',datum:'底面基准',source:'测绘'});
    await q('#resource-query').fill('Z01');
    await go('eng-spec-detail');
    const ledger=q('#resource-detail details[data-section=production]');
    await ledger.locator('summary').click();
    await go('eng-asset');
    await confirm({code:'Z01-01',location:'A 区',source:'手工台账'});
    assert.match(await seen('.rs-drawer'),/Z01-01/);
    assert.equal(await q('#resource-query').inputValue(),'Z01');
    assert.ok(await ledger.locator('.rs-asset').isVisible());
    await q('#resource-filter').selectOption('ready');
    await go('eng-spec-detail');
    await go('eng-toggle-resource',null,'.rs-asset');
    await confirm({note:'送检'});
    assert.match(await seen('.rs-drawer'),/已停用/);
    assert.equal(await q('#resource-filter').inputValue(),'');
    await go('eng-group','gauge');
    await go('eng-spec-detail','gauge');
    const drawer=q('#resource-detail.info-drawer');
    const list=q('#resources');
    const [left,right]=await Promise.all([list.boundingBox(),drawer.boundingBox()]);
    assert.ok(left.x+left.width<right.x&&left.y===right.y&&left.height===right.height);
    assert.match(await seen('#resource-detail .panel-head'),/资源详情.*Q-01/);
    assert.equal(await drawer.locator('.panel-body>.detail-card').count(),5);
    assert.equal(await drawer.locator('.panel-foot [data-action=eng-asset]').count(),1);
    const overview=drawer.locator('details[data-section=overview]');
    await overview.locator('summary').click();
    await go('eng-calibrate','q2');
    await confirm({from:'2026-07-01',to:'2031-07-01',certificate:'CAL-003'});
    assert.equal(await overview.evaluate(node=>node.open),false);
    await q('.rs-asset').filter({hasText:'Q-01-002'}).locator('summary').click();
    assert.match(await seen('.rs-drawer'),/CAL-003/);
    await page.setViewportSize({width:375,height:780});
    assert.equal(await list.isVisible(),false);
    assert.ok(await drawer.locator('.panel-back').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await drawer.isVisible(),false);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'gauge');
    await go('eng-group');
    await go('eng-spec-detail','al');
    assert.match(await seen('#resource-detail .panel-foot'),/登记材料批次/);
    assert.ok(await drawer.locator('.panel-body').evaluate(n=>n.scrollWidth<=n.clientWidth));
    await go('eng-spec-close');
    await page.setViewportSize({width:1366,height:820});
    await go('eng-spec-detail','lathe');
    await q('#resource-query').fill('6102');
    assert.equal(await drawer.isVisible(),false);
    assert.equal(await q('.rs-name').count(),1);
    await page.reload();
    await nav('resources');
    assert.match(await seen('#resources'),/支撑座/);
    await go('eng-spec-detail','lathe');
    await nav('orders');
    assert.equal(await drawer.isVisible(),false);
  }else{
    await nav('process');
    await receive('B');
    await go('eng-create');
    await confirm({note:'来图 KH-042',scope:'恒越传动 · 指定图版'});
    if(scenario==='resources'){
      await needs(['vmc','fixture','tool','al']);
      await step(1);
      await needs(['gauge']);
      await step(0);
      await go('eng-setup');
      await confirm({partSource:'本地校验样件',partSize:'110,70,45',datum:'底面中心',frame:'原点 1',
        fixtureOrigin:'0,0,0',origin:'0,0,45',slot:'T06',requireSimulation:true});
      await go('eng-packet');
      assert.doesNotMatch(await seen('dialog[open] pre'),/ncFileId/);
      await go('close-editor');
      await go('eng-purpose','nc-simulation');
      assert.match(await seen('.set-work'),/缺少指定程序/);
      await go('eng-setup-back');
    }
    await attach('program','V3');
    await attach('fixture','J1');
    await step(1);
    await attach('inspection','Q1');
    await step(0);
    if(scenario==='resources'){
      assert.ok(await q('[data-action=eng-submit]').isDisabled());
      await go('eng-setups');
      await go('eng-purpose','nc-simulation');
      await go('eng-check');
      await confirm({verdict:'pass',report:'SIM-TEST-01',note:'演示校核记录，未进行真实仿真'});
      const download=page.waitForEvent('download');
      await go('eng-packet-export');
      assert.match((await download).suggestedFilename(),/nc-simulation-.*\.json$/);
      await go('eng-setup-back');
    }
    await go('eng-submit');
    await confirm();
    await decide('both');
    await nav('orders');
    await go('new-order');
    await fill('#order-editor',{customer:'恒越传动',customerNumber:'SO-080',due:'2027-02-10',product:'液压阀块',quantity:80});
    assert.match(await seen('#order-editor'),/P001/);
    await q('#order-editor [value=register]').click();
    await go('order-work-open',oid);
    await tab('plan');
    await q('#order-workspace [data-item-plan]').fill('30,50');
    await go('plan-item');
    await go('release-batch',null,'#order-workspace');
    await start('王师傅');
    if(scenario==='resources'){
      await confirm({'lot-al1':10,'lot-al2':20});
      await go('eng-exchange');
      await confirm({'serial-tool':'ta2',reason:'刀具轮换'});
      await report(30);
      await start('陈师傅');
      await q('.partial-report [name=held]').waitFor();
      const stored=()=>page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.includes('orders-v1')));
      const prior=await stored();
      await q('.ask-launch').click();
      await ask('本次报 12 件，2 件待判',/带入报工表单/);
      await q('.ask-card [data-link]').first().click();
      assert.equal(await q('.partial-report [name=quantity]').inputValue(),'12');
      assert.equal(await q('.partial-report [name=held]').inputValue(),'2');
      assert.deepEqual(await stored(),prior);
      await report(30);
      await orderTab('quality');
      await q('details.inspection-record').first().evaluate(node=>node.open=true);
      const form='.inspection-record-form:visible';
      await go('add-inspection-row',null,form);
      await fill(form,{defaultGauge:'q2',inspector:'检测员李工',serial:'0007',measureItem:'尺寸',
        requirement:'10 mm',actual:'10.0 mm',result:'合格'});
      await q(form+' [type=submit]').click();
      await q('#order-workspace').getByText(/校准已过期/).first().waitFor({state:'attached'});
      await tab('delivery');
      assert.match(await seen('#order-workspace'),/当前可交付\s*29 件/);
    }else{
      await report(30);
      await nav('process');
      await receive('C');
      await orderTab('plan');
      await go('eng-impact');
      await q(ef+' select').first().selectOption('keep');
      await q(ef+' select').last().selectOption('change');
      await confirm({evidence:'客户确认函 EC-042',note:'首批 30 件沿用 B，余量 50 件换 C。'});
      await revise('C 图调整程序及检验要求','第二批 50 件及后续按 C 图生产');
      await attach('program','V4');
      await step(1);
      await attach('inspection','Q2');
      await go('eng-submit');
      await confirm();
      await decide('cosign');
      await decide('both');
      await orderTab('plan');
      await go('release-batch');
      for(const [actor,quantity] of [['陈师傅',30],['王师傅',50],['陈师傅',50]]){
        await start(actor);
        await report(quantity);
      }
      await orderTab('delivery');
      const form='#order-delivery';
      await q(form+' [name=drawingId]').selectOption({index:2});
      await fill(form,{quantity:51});
      assert.match(await seen(form),/缺 1 件/);
      await fill(form,{quantity:20,reference:'DN-20-C'});
      await q(form+' [type=submit]').click();
      await q('#order-workspace').getByText('DN-20-C',{exact:true}).first().waitFor();
      assert.match(await seen('#order-workspace'),/当前可交付\s*60 件/);
      await revise('单独优化程序','后续 C 图订单');
      await attach('program','V5');
      await go('eng-submit');
      await confirm();
      await decide('both');
      await orderTab('technical');
      await go('eng-reorder');
      assert.match(await seen('#order-editor'),/建议 P003/);
    }
  }
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('OK',scenario);
}
try{
  const scenarios=service?['api']:['versions','inventory','resources','trace','people','assistant',...(offline||process.argv.includes('--dist')?[]:['api'])];
  for(const scenario of scenarios)await run(scenario);
}finally{await browser.close();}
