import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {presetShape} from '../src/machines/presets.js';
import {testModel} from './check-layouts.mjs';

// Generate our own distinct sample workshop and inspection GLBs in memory.
async function companyLathe(detail){
  const root=presetShape('compact','',2.85,2.10,{inspection:detail});
  root.traverse(mesh=>{
    if(mesh.material?.color.getHex()===0x0a847d)mesh.material.color.setHex(detail?0x114894:0x2465a4);
  });
  const old=globalThis.FileReader;
  globalThis.FileReader=class{
    async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
  };
  try{
    const buffer=Buffer.from(await new GLTFExporter().parseAsync(root,{binary:true}));
    return {name:detail?'LT-50-detail.glb':'LT-50.glb',mimeType:'model/gltf-binary',buffer};
  }finally{
    root.traverse(mesh=>{mesh.material?.dispose();mesh.geometry?.dispose();});
    if(old)globalThis.FileReader=old;else delete globalThis.FileReader;
  }
}

export async function checkResources({page,q,view,click,fill,edit,snap,secret}){
  page.setDefaultTimeout(18000);
  const editor=q('.rs-editor');
  const rs=(key,value)=>editor.locator('[data-rs="'+key+'"]'+(value?'[data-value="'+value+'"]':''));
  const section=label=>q('.fx-drawer summary').filter({hasText:label}).first();
  const open=async label=>{
    const el=section(label);
    if(!await el.evaluate(el=>el.parentElement.open))await el.click();
  };
  const select=async label=>rs('pick').filter({hasText:label,visible:true}).first().click();
  const preview=async()=>{
    await editor.locator('[data-host] canvas').waitFor();
    await delay(480);
  };
  const configure=async()=>{
    await click('appearance-edit','.fx-drawer');
    await editor.waitFor();
  };
  const discardPrompt=editor.getByRole('alertdialog',{name:'放弃未保存的修改？'});
  const checkDiscard=async()=>{
    await discardPrompt.waitFor();
    assert.ok(await editor.locator('footer').isHidden());
    assert.equal(await editor.locator('button:visible:not([inert] *)').count(),2);
    assert.ok(await rs('continue').evaluate(el=>el===document.activeElement));
    assert.ok(await discardPrompt.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight));
  };
  const apply=async()=>{
    await editor.locator('[type=submit]:enabled').waitFor({timeout:16000}).catch(async err=>{
      throw Error(err.message+' · '+await editor.locator('[data-status]').innerText());
    });
    const [response]=await Promise.all([page.waitForResponse(r=>/\/(commands|model-originals)$/.test(r.url())),editor.locator('[type=submit]').click()]);
    assert.equal(response.status(),200,await response.text());
    await editor.waitFor({state:'hidden'});
  };
  const install=async (code,station)=>{
    await click('asset.new');
    await q('.fx-modal [data-destination=install]').click();
    const el=q('.fx-modal [name=stationId]');
    assert.doesNotMatch(await el.innerText(),/CNC-01|QC-01/);
    await el.selectOption(await el.locator('option').filter({hasText:station}).getAttribute('value'));
    await q('[data-install-info]').filter({hasText:/./}).waitFor();
    await edit({code,source:'工厂自有'});
  };
  const single=async()=>{
    await open('实物与安装');
    await q('.fx-drawer [data-do=appearance-edit]').filter({hasText:'单机外观'}).last().click();
    await editor.getByText(/001 · 车床 · EQ-002/).waitFor();
  };
  const tag=(code,attrs='')=>q('.machine-tag'+attrs).filter({hasText:code});
  const inspect=async(code,attrs)=>{
    await tag(code).click();
    await click('monitor','.fx-drawer');
    await q('#monitor-model'+attrs).waitFor();
  };
  const back=async()=>{
    await click('return-workshop');
    await click('close','.fx-drawer');
  };
  const ledger=async()=>{
    await view('resources');
    await click('resource-style','main','table');
    await q('.rs-ledger tbody tr').filter({hasText:'001'}).first().getByText('查看').click();
    await section('三维外观').waitFor();
  };
  await fill({password:secret,repeat:secret});
  await q('.fx-login [type=submit]').click();
  await click('station.template');await edit({});
  await q('#world canvas').waitFor({timeout:20000});
  await view('resources');
  for(const [name,code,type,unit] of [
    ['铝合金方坯','AL-01','material','件'],['阀块专用夹具','F-01','fixture','套'],
    ['立式加工中心','VMC-850','machine','台'],['车床','001','machine','台']
  ]){
    await click('resource.save');
    await q('.fx-modal [name=type]').selectOption(type);
    if(type==='machine')await q('.fx-modal [name=stationType]').selectOption(code==='001'?'lathe':'vmc');
    await edit({name,code,unit,brand:code==='001'?'红星':''});
  }
  assert.equal(await q('.rs-spec-card').count(),4);
  await click('resource-style','main','table');
  assert.equal(await q('.rs-ledger tbody tr').count(),4);
  await q('.fx-drawer .rs-choice').getByText('标准数控车床',{exact:true}).waitFor();
  await snap('94-start');
  await configure();
  assert.equal(await editor.locator('.rs-list .rs-option').count(),3);
  await rs('all').click();
  assert.equal(await editor.locator('.rs-grid .rs-option').count(),12);
  await delay(300);await snap('94-presets');
  await rs('back').click();
  await select('紧凑型数控车床');await preview();
  await snap('94-choice');
  await rs('camera','front').click();
  await apply();
  // A matching shape and even an identical location string cannot install a machine.
  await click('asset.new');
  await edit({code:'EQ-001',source:'工厂自有',location:'CNC-03'});
  const expectState=async(selector,states)=>{
    const cells=q(selector+' [data-install-status] dd');
    await cells.first().waitFor();
    assert.deepEqual(await cells.allTextContents(),states);
  };
  const tool=name=>q('.fx-studio [data-tool="'+name+'"]').click();
  const selectStation=async()=>{
    await click('account');await click('view','.fx-menu','stations');
    await q('.fx-studio[data-mode=browse]').waitFor();
    await q('.st-objects button').filter({hasText:'CNC-03'}).click();
  };
  await expectState('.fx-drawer',['无工位','未安装','未联网']);
  await selectStation();
  await expectState('#layout-editor',['已摆放','未安装','未联网']);
  await delay(550);await snap('install-layout-empty');
  await tool('binding');
  const chooseAsset=q('.fx-modal select[name=asset]');
  await chooseAsset.selectOption({index:1});
  assert.match(await q('.fx-modal [data-install-info]').innerText(),/安装到 CNC-03/);
  await snap('install-form');
  await edit({});
  assert.match(await q('.fx-toast').innerText(),/设备 EQ-001 已安装到 CNC-03/);
  await expectState('#layout-editor',['已摆放','已安装','未联网']);
  await q('#layout-editor').getByText('EQ-001',{exact:true}).waitFor();
  await delay(500);await snap('install-layout');
  await tool('exit');await open('实物与安装');
  await expectState('.fx-drawer',['已摆放','已安装','未联网']);
  await q('.fx-drawer').getByText('当前位置',{exact:true}).waitFor();
  await snap('install-resource');
  await click('asset.save','.fx-drawer');
  const stationField=q('.fx-modal [name=stationId]');
  const destination=mode=>q('.fx-modal [data-destination='+mode+']').click();
  assert.ok(await stationField.isHidden());
  await destination('move');
  assert.doesNotMatch(await stationField.innerText(),/CNC-03|QC-01|CNC-01/);
  const other=await stationField.locator('option').filter({hasText:'CNC-05'}).getAttribute('value');
  await stationField.selectOption(other);
  await snap('equipment-move');
  assert.equal(await q('.fx-modal [type=submit]').innerText(),'确认移机');
  await edit({});
  assert.match(await q('.fx-toast').innerText(),/设备 EQ-001 已从 CNC-03 移至 CNC-05/);
  await click('asset.save','.fx-drawer');
  await destination('move');
  const sid=await stationField.locator('option').filter({hasText:'CNC-03'}).getAttribute('value');
  await stationField.selectOption(sid);
  await edit({});
  await click('asset.save','.fx-drawer');
  await destination('remove');
  assert.equal(await q('.fx-modal [name=location]').inputValue(),'');
  assert.ok(!await q('.fx-modal form').evaluate(el=>el.checkValidity()));
  await q('.fx-modal [name=location]').fill('车削区 03 号位');
  await snap('equipment-remove');
  await q('.rs-caution').filter({hasText:'采集密钥'}).waitFor();
  assert.equal(await q('.fx-modal [type=submit]').innerText(),'确认卸下');
  await edit({});
  assert.match(await q('.fx-toast').innerText(),/设备 EQ-001 已从 CNC-03 卸下/);
  await expectState('.fx-drawer',['无工位','未安装','未联网']);
  assert.doesNotMatch(await q('.fx-drawer [data-section=machine]').innerText(),/全厂共享/);
  await view('workshop');
  const free=tag('CNC-03','[data-reserved=true]');
  await free.click();
  assert.equal(await free.getAttribute('data-model-id'),null);
  assert.equal(await q('.fx-drawer [data-do=monitor]').count(),0);
  assert.match(await q('.fx-drawer').innerText(),/未安装设备/);
  assert.doesNotMatch(await q('.fx-drawer').innerText(),/三维外观|紧凑型数控车床/);
  await ledger();await open('实物与安装');
  await click('asset.save','.fx-drawer');
  await destination('install');
  await stationField.selectOption(sid);
  assert.equal(await q('.fx-modal [type=submit]').innerText(),'确认安装');
  await snap('install-ledger-form');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:780});await delay(140);
    assert.ok(await q('.fx-modal .fx-fields').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'installation dialog overflow '+width);
  }
  await page.setViewportSize({width:1440,height:900});
  await edit({});
  await selectStation();
  await expectState('#layout-editor',['已摆放','已安装','未联网']);
  await tool('edit');
  await q('[data-field=x]').fill('6.1');
  assert.ok(await q('[data-tool=binding]').isDisabled());
  await tool('undo');
  await tool('binding');
  await q('.rs-caution').waitFor();
  await q('.fx-modal [data-reuse-point]').click();
  assert.equal(await q('.fx-modal [name=location]').inputValue(),'车削区 03 号位');
  await edit({});
  await expectState('#layout-editor',['已摆放','未安装','未联网']);
  await tool('cancel');await tool('binding');
  await chooseAsset.selectOption({index:1});await edit({});
  await tool('exit');
  // Cancelling a changed appearance should replace the actions without losing the draft.
  await configure();await select('平床身车床');await preview();
  await rs('cancel').last().click();await checkDiscard();
  await snap('appearance-discard');
  await rs('continue').click();
  assert.ok(await rs('cancel').last().evaluate(el=>el===document.activeElement));
  assert.equal(await editor.locator('[data-name]').innerText(),'平床身车床');
  await q('[data-sync]:enabled').check();
  await page.keyboard.press('Escape');await checkDiscard();
  await page.keyboard.press('Escape');await discardPrompt.waitFor({state:'hidden'});
  assert.ok(await q('[data-sync]:enabled').isChecked());
  await rs('cancel').first().click();await checkDiscard();
  await rs('discard').click();await editor.waitFor({state:'hidden'});
  await configure();
  assert.equal(await editor.locator('[data-name]').innerText(),'紧凑型数控车床');
  await rs('cancel').last().click();await editor.waitFor({state:'hidden'});
  await install('EQ-002','CNC-05');
  await single();await select('平床身车床');await apply();
  await view('workshop');
  await tag('CNC-03','[data-shape=compact]').waitFor();
  await tag('CNC-05','[data-shape=flat]').waitFor();
  await delay(850);await snap('94-workshop');
  await inspect('CNC-03','[data-shape=compact]');
  await q('.eq-model-tag').filter({hasText:'紧凑型数控车床'}).waitFor();
  await q('[data-mapped-parts] [data-id=spindle]').waitFor();
  assert.equal(await q('[data-mapped-parts] [data-id=tool]').count(),0);
  await delay(650);await snap('94-inspection');
  await back();await ledger();
  await open('工程模型');
  await click('model.upload','.fx-drawer');
  await q('.fx-modal [name=file]').setInputFiles({name:'LT-50-A1.step',mimeType:'application/octet-stream',buffer:Buffer.from('sample')});
  await edit({version:'A.1',license:'公司内部使用',source:'工艺科',notes:'装配参考'});
  await ledger();await delay(400);await snap('94-ledger');
  await configure();await select('标准数控车床');
  assert.equal(await q('[data-sync]:checked').count(),0);
  assert.equal(await q('[data-sync]:disabled').count(),1);
  await apply();
  await q('.fx-drawer').getByText(/1 台仍用原外观/).waitFor();
  await configure();await rs('tab','owned').click();
  await editor.locator('[name=light]').setInputFiles(await companyLathe(false));
  await editor.locator('[name=shared]').uncheck();
  await editor.locator('[name=detail]').setInputFiles(await companyLathe(true));
  await fill({name:'LT-50 数控车床',version:'V1',width:2.85,depth:2.1});
  await preview();
  await rs('quality','detail').click();await preview();
  await q('[data-part-count]').filter({hasText:'可定位 3 个'}).waitFor();
  await q('[data-sync]:enabled').check();
  await rs('cancel').last().click();await checkDiscard();
  await page.keyboard.press('Enter');await discardPrompt.waitFor({state:'hidden'});
  assert.ok(await q('[data-sync]:enabled').isChecked());
  await snap('94-upload');await apply();
  await q('.rs-ledger tbody tr').filter({hasText:'001'}).filter({hasText:'A.1'}).filter({hasText:'企业自有'}).waitFor();
  await page.reload();await view('workshop');
  await tag('CNC-03','[data-appearance=glb]').waitFor();
  await tag('CNC-05','[data-shape=flat]').waitFor();
  await delay(500);await snap('94-company');
  await inspect('CNC-03','[data-appearance=detail]');
  await q('.eq-model-tag').filter({hasText:'精细版'}).waitFor();
  await delay(650);await snap('94-detail');
  await q('[data-mapped-parts] [data-id=panel]').click();
  await q('#monitor-part-info').getByText(/控制台/).waitFor();
  await q('[data-action=monitor-part-focus]').click();
  await delay(400);await snap('94-part');await back();
  await page.route('**/scene-models/*/detail',r=>r.fulfill({status:200,body:'broken'}));
  await inspect('CNC-03','[data-appearance=glb]');
  await q('.eq-model-tag').filter({hasText:'精细版不可用'}).waitFor();
  assert.equal(await q('.monitor-side [data-action=monitor-part]').count(),0);
  await back();await page.unroute('**/scene-models/*/detail');
  await page.route('**/scene-models/*/*',r=>r.fulfill({status:200,body:'broken'}));
  await inspect('CNC-03','[data-appearance=fallback]');
  await q('.eq-model-tag').filter({hasText:'内置外观'}).waitFor();
  await back();await page.unroute('**/scene-models/*/*');
  await ledger();await single();await rs('follow').click();await apply();
  await view('workshop');await tag('CNC-05','[data-appearance=glb]').waitFor();
  await ledger();await click('theme');await configure();await preview();
  for(const width of [1024,768,390,320]){
    await page.setViewportSize({width,height:800});
    await delay(350);
    assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'dialog overflow '+width);
    if(width===390)await snap('94-mobile');
  }
  await rs('tab','system').click();await select('平床身车床');await preview();
  await rs('cancel').last().click();
  for(const width of [320,390,1024]){
    await page.setViewportSize({width,height:800});
    await checkDiscard();
    if(width===390)await snap('appearance-discard-mobile');
  }
  await rs('discard').click();
  await editor.waitFor({state:'hidden'});
  await page.setViewportSize({width:1440,height:900});
  await click('close','.fx-drawer');
  await click('list-filter','main','facilities');
  await click('scene.model');
  await q('.fx-modal [name=origin][value=upload]').check();
  await q('.fx-modal [name=file]').setInputFiles({name:'rack.glb',mimeType:'model/gltf-binary',buffer:testModel()});
  await edit({code:'RA-01',name:'零件货架',width:1.85,depth:0.90});
  await q('.fx-drawer [data-visual] canvas').waitFor();
  assert.equal(await q('main .rs-models tbody tr').count(),4);
  await q('main .rs-models tr[data-selected=true] canvas.rs-thumb').waitFor();
  await click('resource-style','main','cards');
  await q('main .rs-spec-card[data-selected=true] canvas.rs-thumb').waitFor();
  assert.match(await q('main .rs-spec-card[data-selected=true]').innerText(),/RA-01/);
  await click('resource-style','main','table');
  await q('main .lp-chips [data-id=""]').click();
  assert.equal(await q('.rs-ledger tbody tr').count(),4);
  await selectStation();
  await tool('edit');await tool('remove');await tool('save');
  await q('.fx-studio[data-mode=browse]').waitFor();
  await q('.st-objects button').filter({hasText:'CNC-03'}).click();
  await expectState('#layout-editor',['待摆放','已安装','未联网']);
  await page.setViewportSize({width:390,height:850});
  await tool('inspect');
  await expectState('#layout-editor',['待摆放','已安装','未联网']);
  assert.ok(await q('#layout-editor .st-inner').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await snap('install-mobile');
  await tool('exit');
  await page.setViewportSize({width:1440,height:900});
  await ledger();await open('实物与安装');
  await expectState('.fx-drawer .fx-item:has-text("EQ-001")',['待摆放','已安装','未联网']);
}
