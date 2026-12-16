// Isolated, local-only UI acceptance. Requires Playwright and a running Vite server or the offline file.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const offline=process.argv.includes('--offline');
const base=offline?pathToFileURL(resolve(process.env.FRONTEND_OFFLINE_FILE||'MiniMOM-Workshop-Demo.html')):
  new URL(process.env.FRONTEND_DEV_URL||'http://localhost:5173/');
assert.ok(offline||['localhost','127.0.0.1','[::1]'].includes(base.hostname));
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
  args:['--enable-unsafe-swiftshader','--disable-background-networking','--disable-extensions']});
async function run(scenario){
  const page=await browser.newPage({viewport:{width:1366,height:820},locale:'zh-CN',reducedMotion:'reduce'});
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
  url.search=scenario==='trace'?'source=demo&case=valve-ready&view=delivery':
    scenario==='api'?'source=sample':'source=demo&case=valve';
  await page.goto(url.href,{waitUntil:'domcontentloaded'});
  if(scenario==='api'){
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
    await go('eng-asset');
    await confirm({code:'Z01-01',location:'A 区',source:'手工台账'});
    assert.match(await seen('.rs-drawer'),/Z01-01/);
    await go('eng-toggle-resource',null,'.rs-asset');
    await confirm({note:'送检'});
    assert.match(await seen('.rs-drawer'),/已停用/);
    await go('eng-group','gauge');
    await go('eng-spec-detail','gauge');
    await go('eng-calibrate','q2');
    await confirm({from:'2026-07-01',to:'2031-07-01',certificate:'CAL-003'});
    await q('.rs-asset').filter({hasText:'Q-01-002'}).locator('summary').click();
    assert.match(await seen('.rs-drawer'),/CAL-003/);
    await go('eng-group');
    await q('#resource-query').fill('6102');
    assert.equal(await q('.rs-name').count(),1);
    await page.reload();
    await nav('resources');
    assert.match(await seen('#resources'),/支撑座/);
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
  await page.close();
  console.log('OK',scenario);
}
try{
  const scenarios=['versions','inventory','resources','trace',...(offline||process.argv.includes('--dist')?[]:['api'])];
  for(const scenario of scenarios)await run(scenario);
}finally{await browser.close();}
