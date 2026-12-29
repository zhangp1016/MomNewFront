import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

// Uses the real API, with a temporary installation created by check-factory.
export async function checkMonitor({page,q,view,click,fill,edit,snap,secret,afterSeed}){
  const equipment=name=>q('.workshop-info [data-do=locate]').filter({hasText:name});
  const open=async name=>{
    const toggle=q('.workshop-heading button[aria-expanded=false]');
    if(await toggle.isVisible())await toggle.click();
    if(!await equipment(name).isVisible())await q('.workshop-info summary').click();
    await equipment(name).click();
    await q('.fx-drawer :is([data-section=overview],[data-section=equipment-record])').waitFor();
  };
  const eq=(action,id='')=>click(action,'.eq-page',id);
  const control=(action,id='')=>q('#monitor [data-action="monitor-'+action+'"]'+(id?'[data-id="'+id+'"]':'')).filter({visible:true}).first();
  const press=(action,id)=>control(action,id).click();
  const tab=id=>press('tab',id);
  const model=()=>q('.eq-model canvas').waitFor({timeout:24000});
  const capture=async name=>{
    if(!process.env.FACTORY_SCREENSHOTS)return;
    await delay(400);
    await snap(name);
    // Focused captures allow a direct comparison without the application navigation.
    if(['61-machine-drawer','62-inspection','63-analysis'].includes(name)){
      await q(name==='61-machine-drawer'?'#detail':'#monitor').screenshot({
        path:`backend/.local/factory-ui/${name}.jpg`,quality:84,animations:'disabled'
      });
    }
  };
  const fit=async(width,height=900)=>{
    await page.setViewportSize({width,height});await delay(280);
    for(const selector of ['.fx-main','#monitor','.monitor-heading','.monitor-camera','.monitor-overview','.monitor-program','.monitor-investigation','#monitor-bottom-content','.monitor-left','.monitor-right']){
      const sizes=await q(selector).evaluateAll(nodes=>nodes.map(n=>[n.scrollWidth,n.clientWidth]));
      for(const [scroll,client] of sizes)assert.ok(scroll<=client+2,selector+' overflow '+scroll+' > '+client+' at '+width);
    }
  };
  await fill({password:secret,repeat:secret});
  await q('.fx-login [type=submit]').click();
  await click('station.template');await edit({});
  await open('CNC-05');
  assert.equal(await q('.fx-drawer [data-do=open-order]').count(),0);
  assert.match(await q('.fx-drawer').innerText(),/暂无在制任务/);
  assert.equal(await q('#overview-body').isVisible(),false);
  await click('toggle-overview');
  assert.equal(await q('#overview-body').isVisible(),true);
  await click('toggle-overview');
  await capture('59-idle-drawer');
  assert.match(await q('.fx-drawer').innerText(),/工位详情[\s\S]*未安装设备/);
  assert.doesNotMatch(await q('.fx-drawer').innerText(),/三维外观|设备全景监控|未采集/);
  assert.equal(await q('.fx-drawer [data-do=monitor]').count(),0);
  await click('station-stock','.fx-drawer');
  await click('resource.save');
  await q('form [name=type]').selectOption('machine');
  await q('form [name=stationType]').selectOption('vmc');
  await edit({name:'立式加工中心',code:'VMC-850',unit:'台',specification:'三轴立式 · 850 mm'});
  await click('asset.new');
  const choose=async (selector,name)=>{
    const v=await q(selector+' option').filter({hasText:name}).getAttribute('value');
    await q(selector).selectOption(v);
  };
  await edit({code:'EQ-02',source:'自有设备',location:'精加工区'});
  await view('workshop');await open('CNC-02');
  await q('.fx-drawer [data-do=binding]').waitFor();
  await capture('51-vacant-workstation');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:780});await delay(180);
    const panel=q('.fx-drawer');
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await panel.locator('[data-do=binding]').isVisible());
  }
  await page.setViewportSize({width:1440,height:900});
  // Downstream suites share this fixture and start with an empty conversation history.
  if(!afterSeed){
    await q('.fx-drawer [data-ask]').click();
    const reply=q('#mom-assistant .ask-card').filter({hasText:'未安装设备'}).first();
    await reply.getByText('工位详情 · CNC-02',{exact:true}).click();
    assert.equal(await q('#monitor').count(),0);
    await q('.fx-drawer [data-do=binding]').waitFor();
  }
  await click('binding','.fx-drawer');
  await choose('.fx-modal [name=asset]','EQ-02');
  await edit({});
  await q('.fx-drawer [data-do=monitor]').waitFor();
  const archive=q('.fx-drawer [data-section=equipment-record]');
  assert.equal(await archive.evaluate(el=>el.open),false);
  await archive.locator('summary').click();
  assert.match(await q('.fx-drawer').innerText(),/未接入采集[\s\S]*三维外观/);
  await archive.locator('summary').click();
  await capture('52-installed-workstation');
  await view('products');await click('product.save');
  await edit({code:'B-008',name:'精密阀体',categoryId:'箱体类零件 / 液压阀块',material:'铝合金',customer:'启航精密',drawingNo:'DWG-08'});
  await click('file.upload');
  await q('form [name=type]').selectOption('process');
  await q('[name=file]').setInputFiles({name:'阀体加工说明.txt',mimeType:'text/plain',buffer:Buffer.from('A.1')});
  await edit({version:'A.1'});
  await click('file.upload');
  await q('form [name=type]').selectOption('program');
  await q('[name=file]').setInputFiles({name:'B-008-OP10.NC',mimeType:'text/plain',buffer:Buffer.from('(work instruction sample)')});
  await edit({version:'V1.0'});
  await click('arc-mode','','steps');await click('version.new');
  for(const [target,file] of [['.rt-common','阀体加工说明.txt'],['[data-op]','B-008-OP10.NC']]){
    const section=q(target);
    await section.locator('[data-rt=choose]').click();
    await section.locator('[data-rt=use]').filter({hasText:file}).click();
    await section.locator('[data-rt=close]').click();
  }
  await q('[data-op] .rt-conditions summary').click();
  await q('[data-op] [name=requires][value=program]').check();
  await q('[data-rt=add]').click();
  for(const [i,name,code] of [[0,'精铣','CNC-02'],[1,'终检','QC-01']]){
    const op=q('[data-op]').nth(i);
    await op.locator('[name=step]').fill(name);
    await op.locator('[name=station]').selectOption(await op.locator('[name=station] option').filter({hasText:code}).getAttribute('value'));
  }
  await edit({version:'A.1',drawing:'A'});
  for(const action of ['submit','approve','publish']){
    await q('[data-do="version.decide"][data-extra="'+action+'"]').click();await edit({});
  }
  await view('orders');await click('order.create');
  await click('pick-product');await q('.pc-pick-row').filter({hasText:'B-008'}).click();
  await edit({number:'SO-017',customer:'启航精密',due:'2027-02-08',quantity:24});
  for(const [number,quantity] of [['LOT-08',16],['LOT-09',8]]){
    await click('batch.dispatch');await edit({number,quantity});
  }
  await view('tasks');await q('.tk-grid .tk-card').filter({hasText:'LOT-08'}).filter({hasText:'精铣'}).click();
  await click('task.act');await edit({});
  await click('task.report');await edit({quantity:6});
  if(afterSeed)return afterSeed({page,q,view,click,edit,fill,snap,open,tab,press,eq,model,fit});
  await click('locate','.fx-drawer');
  await q('.fx-drawer').getByText(/6 \/ 16 件/).waitFor();
  await choose('.fx-drawer [data-station-task]','LOT-09');
  await q('.fx-drawer').getByText(/0 \/ 8 件/).waitFor();
  assert.match(await q('.fx-drawer').innerText(),/正在加工 LOT-08/);
  await choose('.fx-drawer [data-station-task]','LOT-08');
  await q('.fx-batch-route summary').click();
  assert.match(await q('.fx-batch-route').innerText(),/终检.*QC-01/);
  await click('route-toggle');
  await click('route-step');
  await q('.fx-drawer [data-do=monitor]').getByText('检验工位全景').waitFor();
  await click('route-step');
  await q('.fx-drawer').getByText(/6 \/ 16 件/).waitFor();
  await page.setViewportSize({width:1440,height:1050});
  assert.equal(await q('.fx-drawer .detail-card').count(),3);
  assert.equal(await q('.fx-drawer .detail-card[open]').count(),1);
  assert.ok(await q('.fx-drawer .fx-device-glance').isVisible());
  assert.ok(await q('.fx-drawer [data-section=production][open]').isVisible());
  await q('.fx-drawer [data-ask]').waitFor();
  // Re-open through the actual 3D machine label, not only a deep link.
  await click('close','.fx-drawer');
  assert.equal(await q('#overview-body').isVisible(),true);
  await q('[data-do=shop-filter][data-id=running]').click();
  assert.equal(await q('.machine-directory [data-do=locate]').count(),1);
  await q('[data-do=shop-filter][data-id=running]').click();
  await click('display-settings');
  await q('[data-layer=fixtures]').uncheck();
  await click('reset-display');
  assert.equal(await q('[data-layer=fixtures]').isChecked(),true);
  await click('display-settings');
  await q('.machine-tag[aria-label^="CNC-02"]').click();
  await q('.info-drawer[data-type=machine] .panel-foot [data-do=monitor]').waitFor();
  assert.deepEqual(await q('.fx-drawer [data-section]').evaluateAll(ns=>ns.map(n=>n.dataset.section)),['equipment-record','production','orders']);
  assert.equal(await q('#overview-body').isVisible(),false);
  await q('.fx-drawer [data-section=orders] summary').click();
  await q('.fx-drawer').getByText('启航精密').waitFor();
  await click('open-order','.fx-drawer');
  await q('.fx-drawer h2').getByText('订单详情').waitFor();
  await click('back-to-equipment');
  await q('.fx-drawer').getByText(/6 \/ 16 件/).waitFor();
  await capture('61-machine-drawer');
  await q('.fx-drawer [data-ask]').click();
  await q('#mom-assistant .ask-card h3').getByText(/CNC-02/).waitFor();
  await q('#mom-assistant [data-close]').click();
  await click('monitor');await model();
  assert.equal(await q('[data-eq-station] option').count(),2);
  assert.doesNotMatch(await q('[data-eq-station]').innerText(),/CNC-05/);
  const pageText=()=>q('.eq-page').innerText();
  assert.match(await pageText(),/EQ-02/);
  assert.match(await pageText(),/6 \/ 16 件/);
  assert.doesNotMatch(await pageText(),/MO-0249|模拟采样|演示数据|未发现异常/);
  await fit(1440,1050);await capture('62-inspection');
  const [left,center,right,analysis]=await Promise.all(['.monitor-left','.monitor-center','.monitor-right','.monitor-program'].map(sel=>q(sel).boundingBox()));
  assert.ok(left.x+left.width<=center.x&&center.x+center.width<=right.x&&right.y+right.height<=analysis.y+1);
  assert.equal(await q('.monitor-camera button').count(),5);
  assert.deepEqual(await q('.monitor-tabs button').allTextContents().then(labels=>labels.map(v=>v.trim())),['运行分析','加工监护','程序与版本','异常与质量','刀具与维保','设备档案']);
  assert.equal(await q('#monitor-readings').count(),0);
  assert.match(await q('.fx-unlinked').innerText(),/未联网[\s\S]*LOT-09[\s\S]*现场报工/);
  assert.equal(await q('.monitor-tabs button').count(),6);
  assert.match(await q('.fx-unlinked-log').innerText(),/最近作业[\s\S]*报工/);
  // Unconnected equipment may replay a fixture, but it must never populate live readings.
  await eq('open-playback');
  await q('.fx-playback output').getByText('1 / 90',{exact:true}).waitFor();
  await q('.fx-playback [data-step="66"]').click();
  await q('.fx-playback output').getByText('67 / 90').waitFor();
  await capture('62a-playback');
  await page.keyboard.press('Escape');
  await q('.fx-playback').waitFor({state:'detached'});
  assert.equal(await q('#monitor-readings').count(),0);
  assert.ok(await control('trajectory').isDisabled());
  await q('#monitor-pending [data-action=monitor-link]').click();
  await eq('eq-filter','batch');
  assert.match(await q('.fx-batch-line').innerText(),/精铣/);
  assert.ok(await q('.fx-batch-line [data-kind=report]').count());
  await eq('eq-filter','tasks');
  await eq('eq-list','history');
  await q('#monitor-bottom-content').getByText('暂无对应工序。').waitFor();
  await eq('eq-list','current');await eq('eq-job');
  assert.match(await q('#monitor-batch option:checked').innerText(),/LOT-09/);
  await choose('.eq-page [data-station-task]','LOT-08');
  await tab('tools');
  await q('#monitor-bottom-content').getByText('上次换刀登记').waitFor();
  assert.equal(await q('#monitor').getAttribute('data-expanded'),'false');
  await tab('guard');
  assert.match(await pageText(),/不能下发控制指令/);
  await q('#monitor-bottom-content .monitor-attachment summary').click();
  await q('#monitor-bottom-content').getByText('无停机回执').waitFor();
  await tab('program');
  await q('.monitor-files').getByText('阀体加工说明.txt').waitFor();
  assert.match(await q('#monitor-bottom-content').innerText(),/机床回读/);
  assert.match(await q('#monitor-bottom-content h3').first().innerText(),/B-008-OP10.NC/);
  await capture('70-program');
  await press('joint');
  await q('#monitor-code-slot').getByText(/未采集程序段位置/).waitFor();
  await press('view','analysis');
  await q('[data-monitor-metric="3"]').uncheck();
  await q('[data-monitor-metric="0"]').check();
  await q('[data-monitor-metric="1"]').uncheck();
  await q('#monitor-chart').waitFor();
  assert.deepEqual(await q('[data-monitor-metric]:checked').evaluateAll(ns=>ns.map(n=>n.dataset.monitorMetric)),['0']);
  await q('[data-monitor-metric="3"]').check();
  await q('#monitor-range').selectOption('120');
  await press('analysis','joint');
  await q('#monitor-code-slot').getByText(/未采集程序段位置/).waitFor();
  await press('analysis','efficiency');
  await q('#monitor-efficiency').getByText('工序执行统计').waitFor();
  await press('analysis','trend');
  await press('expand');
  await press('mode','inside');await press('part','tool');
  await q('#monitor-part-info').getByText('刀具未采集').waitFor();
  await press('part-focus');await press('mode','透视');await press('angle');
  const original=await q('.eq-model canvas').elementHandle();
  await choose('.eq-page [data-station-task]','LOT-09');
  assert.ok(await original.evaluate(node=>node.isConnected),'task switch must reuse the model');
  await eq('open-order');
  await q('.fx-drawer h2').getByText('订单详情').waitFor();
  await click('back-to-equipment');await model();
  assert.match(await q('#monitor-batch option:checked').innerText(),/LOT-09/);
  await choose('.eq-page [data-station-task]','LOT-08');
  await press('view','analysis');
  await q('.monitor-investigation').getByText(/报工/).first().waitFor();
  await fit(1440,935);
  assert.equal(await q('.monitor-overview').isVisible(),false);
  assert.ok(await q('#monitor-zoom .eq-model canvas').isVisible());
  const chart=await q('.monitor-program').boundingBox();
  assert.ok(chart.x+chart.width<=(await q('.monitor-investigation').boundingBox()).x+1);
  await capture('63-analysis');
  await press('expand');
  assert.equal(await q('#monitor').getAttribute('data-expanded'),'false');
  await press('expand');
  assert.equal(await q('#monitor').getAttribute('data-expanded'),'true');
  await tab('guard');assert.match(await pageText(),/不能下发控制指令/);
  await tab('program');await q('#monitor-bottom-content').getByText('阀体加工说明.txt').waitFor();
  await tab('events');await tab('tools');await tab('archive');
  assert.match(await pageText(),/EQ-02/);
  await eq('open-resource');await q('.fx-drawer').getByText('EQ-02',{exact:true}).waitFor();
  await click('back-to-equipment');await model();
  await click('theme');await capture('64-archive-dark');
  await choose('[data-eq-station]','QC-01');await model();
  assert.equal(await q('.eq-page [data-id=guard]').count(),0);
  await press('view','inspection');
  assert.match(await pageText(),/检验任务/);
  assert.doesNotMatch(await pageText(),/主轴|加工监护|机床参数/);
  assert.match(await q('.monitor-manual').innerText(),/本单待判定\s+0 件/);
  await capture('65-qc-dark');
  await choose('[data-eq-station]','CNC-02');await model();
  await fit(1440,1050);
  await capture('66-inspection-dark');
  for(const width of [1280,1024,920,768,390,320]){
    await fit(width,780);
    if(width===390)await capture('67-compact');
  }
  await press('view','analysis');await tab('guard');
  for(const width of [320,390,768,1024,1440]){
    await fit(width,845);
    const tabBar=await q('.monitor-tabs').boundingBox();
    assert.ok(tabBar.y+tabBar.height<845,'analysis tabs should be visible at '+width);
    if(width===390)await capture('69-compact-analysis');
  }
  await tab('trend');await eq('open-task');
  await q('.fx-drawer [data-do="task.act"][data-extra=block]').click();
  await edit({note:'更换装夹后待复核'});
  await click('locate','.fx-drawer');
  await q('.fx-drawer').getByText('更换装夹后待复核').waitFor();
  await click('monitor');await model();
  await q('#monitor-pending').getByText('更换装夹后待复核').waitFor();
  await q('#monitor-pending .monitor-pending-card').click();
  await q('#monitor-bottom-content').getByText('更换装夹后待复核').first().waitFor();
  await fit(1440,935);
  const [status,batch]=await Promise.all(['.fx-tag','small'].map(tag=>q('.mw-event>div:first-child '+tag).first().boundingBox()));
  assert.ok(status.y+status.height<=batch.y+1,'batch and status should not overlap');
  await capture('68-quality');
  const lost=await q('.eq-model canvas').evaluate(canvas=>{
    const extension=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    extension?.loseContext();return !!extension;
  });
  if(lost){
    await q('.eq-unavailable button').click();
    await model();
    assert.match(await pageText(),/更换装夹后待复核/);
  }
  await page.keyboard.press('Escape');await q('.fx-drawer [data-do=monitor]').waitFor();
  // Starting from a second order must keep its batch even while LOT-08 occupies CNC-02.
  await view('orders');await click('order.create');
  await click('pick-product');await q('.pc-pick-row').filter({hasText:'B-008'}).click();
  await edit({number:'SO-018',customer:'启航精密',due:'2027-02-09',quantity:9});
  await click('batch.dispatch');await edit({number:'LOT-10',quantity:9});
  await click('locate','.fx-drawer');
  await q('.fx-drawer').getByText('工序进度 · 0 / 9 件',{exact:true}).waitFor();
  assert.match(await q('.fx-drawer').innerText(),/已暂停 LOT-08/);
  await click('monitor');await model();
  assert.match(await q('#monitor-batch option:checked').innerText(),/LOT-10/);
  await eq('return-workshop');await click('business-back','.fx-drawer');
  assert.match(await q('.fx-drawer').innerText(),/SO-018/);
  await view('tasks');await q('.tk-grid .tk-card').filter({hasText:'LOT-10'}).filter({hasText:'精铣'}).click();
  assert.match(await q('.fx-drawer').innerText(),/LOT-08 占用/);
  assert.equal(await q('.fx-drawer [data-do="task.act"][data-extra=claim]').count(),0);
  await click('locate','.fx-drawer');
  assert.match(await q('.fx-drawer [data-station-task] option:checked').innerText(),/LOT-10/);
  await click('business-back','.fx-drawer');
  assert.match(await q('.fx-drawer').innerText(),/LOT-10/);
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type.startsWith('webgl')?null:get.call(this,type,...args);};
  });
  await page.reload();
  await q('.fx-main .fx-floor').waitFor({timeout:20000});await open('CNC-02');
  await click('monitor');await q('.eq-unavailable').waitFor();
  assert.match(await pageText(),/6 \/ 16 件/);
  await eq('return-workshop');await q('.fx-floor').waitFor();
  await click('close','.fx-drawer');
  await q('.fx-floor button').filter({hasText:'CNC-02'}).click();
  assert.equal(await q('.info-drawer .detail-card').count(),3);
  await q('.fx-drawer [data-do=monitor]').waitFor();
}
