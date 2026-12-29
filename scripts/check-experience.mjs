import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function checkExperience({page,q,view,click,fill,edit,base,snap}){
  const outside=[];
  const has=part=>page.getByText(part,{exact:false}).filter({visible:true}).first().waitFor();
  const findProduct=async code=>{
    await q('main [data-pc-query]').fill(code);
    const card=q('.pc-results:not([inert])[aria-busy=false] .pc-cards article').filter({hasText:code});
    await card.waitFor();
    return card;
  };
  // A long fixed page pans inside the results. The list controls stay put.
  const scrollTable=async()=>{
    const rows=q('.fx-main .table-wrap tbody tr');
    await q('main [data-list-size]').selectOption('20');
    await rows.first().hover();
    const box=q('main .lp-window');
    const height=await box.evaluate(el=>el.scrollHeight);
    const footer=await q('.fx-page-nav').boundingBox();
    assert.ok(await box.evaluate(el=>el.scrollHeight>el.clientHeight));
    await page.mouse.wheel(0,height);
    await page.waitForFunction(()=>{
      const box=document.querySelector('main .lp-window');
      return box.scrollTop+box.clientHeight>=box.scrollHeight-2;
    });
    assert.deepEqual(await q('.fx-page-nav').boundingBox(),footer);
    assert.equal(await q('.fx-main').evaluate(el=>el.scrollTop),0);
    await rows.last().hover();await page.mouse.wheel(0,-height);
    await page.waitForFunction(()=>document.querySelector('.lp-window').scrollTop===0);
  };
  const preview=async()=>{
    const img=q('dialog.fx-preview[open] img');
    await img.waitFor();
    assert.ok(await img.evaluate(async el=>{await el.decode();return el.naturalWidth>200;}));
    await click('end-preview');
  };
  const login=async role=>{
    await q('select[name=profile]').selectOption(role);
    await q('form.fx-login button[type=submit]').click();
    await q('[data-do=account]').waitFor();
    assert.equal(new URL(page.url()).pathname,'/experience/');
  };
  const leave=async()=>{
    await click('account');
    await click('exit');
    await q('select[name=profile]').waitFor();
  };
  page.on('request',req=>{if(req.url().startsWith(base+'/api/'))outside.push(req.url());});
  await q('a.fx-trial-entry').click();
  await q('select[name=profile]').waitFor();
  assert.equal(await q('select[name=profile] option').count(),6);
  await snap('experience-login');
  await login('admin');
  await view('orders');
  for(const n of [1002,1003,1004,1008,1015,1016,1018,1021])await has('SO-'+n);
  await snap('experience-orders');
  // Training accounts are shared. Verify read-only assistance on the same production
  // records as the task page, without storing anyone's conversation on that account.
  const assistant=q('#mom-assistant');
  await q('.ask-launch').click();
  await assistant.getByText('体验身份仅使用临时会话。').waitFor();
  assert.ok(!await assistant.locator('[data-history]').isVisible());
  await assistant.locator('textarea').fill('SO-1009 哪些批次待检？');
  await assistant.locator('textarea').press('Enter');
  await assistant.locator('.ask-card').filter({hasText:'首件待验'}).waitFor();
  await assistant.getByText(/定位检验任务/).first().click();
  await q('.fx-drawer').filter({hasText:'SO-1009'}).waitFor();
  await assistant.locator('.ask-card').filter({hasText:'首件待验'}).waitFor();
  await snap('119-assistant-inspection');
  await click('task.first','.fx-drawer');
  await q('.fx-modal select[name=decision]').waitFor();
  await click('cancel','.fx-modal');
  await q('.fx-modal').waitFor({state:'hidden'});
  await q('.fx-drawer [data-do="task.first"]').waitFor();
  await assistant.locator('.ask-card').filter({hasText:'首件待验'}).waitFor();
  await assistant.locator('[data-close]').click();
  await assistant.locator('[data-confirm]').click();
  await view('orders');
  await q('[data-action=order-view][data-id=table]').click();
  await scrollTable();
  await click('open-book','','drafts');
  await has('SO-0999');
  assert.doesNotMatch(await q('body').innerText(),/SO-1000/);
  await view('resources');
  await q('main .rs-spec-card').first().waitFor();
  await click('resource-style','main','table');
  await scrollTable();
  const desktop=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  await q('main .lp-compact').waitFor();
  assert.equal(await q('main .lp-compact[open]').count(),0);
  assert.ok(await q('.rs-ledger tbody tr').first().evaluate(row=>
    row.cells[0].offsetWidth>row.clientWidth*.7&&row.cells[2].offsetWidth>row.clientWidth*.3
  ),'resource cards must not inherit desktop column widths');
  await scrollTable();
  await page.setViewportSize(desktop);
  await view('products');
  const flange=await findProduct('F-301');
  await flange.getByText('四孔连接法兰',{exact:true}).click();
  await q('.pc-cover img').waitFor();
  const drawer=q('.fx-drawer');
  await drawer.getByText('HX-F-301-B-DWG.pdf',{exact:true}).first().waitFor();
  assert.match(await drawer.innerText(),/当前图版与适用工艺 · 9 份/);
  assert.ok(!await drawer.getByText('HX-F-301-A-DWG.pdf',{exact:true}).first().isVisible());
  await snap('experience-product');
  await q('.pc-cover').click();
  await preview();
  const listing='HX-F-301-B-OP20-O13012.nc';
  await click('open-book','','product');
  await q('.pa-view .pa-content img').waitFor();
  assert.match(await q('.pa-reference').innerText(),/图纸 B\s*\/\s*工艺 B\.1/);
  assert.equal(await q('.pa-common .pa-file').count(),4);
  assert.equal(await q('.pa-op .pa-file').count(),5);
  await q('.pa-op').filter({hasText:'OP30'}).getByText('无需程序').waitFor();
  await snap('experience-archive');
  await q('.pa-op').filter({hasText:'OP20'}).getByText('O13012',{exact:true}).click();
  const file=q('.pa-view');
  await file.locator('pre').filter({hasText:'O13012'}).waitFor();
  const pending=page.waitForEvent('download');
  await file.locator('[data-do=download]').first().click();
  const download=await pending;
  assert.equal(download.suggestedFilename(),listing);
  const raw=await readFile(await download.path(),'ascii');
  assert.match(raw,/O13012\r?\n\(OFFLINE TRAINING/);
  assert.match(raw,/HX-F-301-B REV B ROUTE B\.1 OP20 VMC-03/);
  assert.doesNotMatch(raw,/^N\d+\s+G/m);
  const basis=q('[data-arc-basis]');
  await basis.selectOption(await basis.locator('option').filter({hasText:'MO-1001-01'}).getAttribute('value'));
  await q('.pa-notice').getByText('技术暂停').waitFor();
  assert.match(await file.innerText(),/HX-F-301-A-DWG\.pdf/);
  assert.doesNotMatch(await q('.pa-library').innerText(),/O1301[12]/);
  await q('.pa-op').filter({hasText:'OP20'}).getByText('O03012',{exact:true}).click();
  await file.locator('pre').filter({hasText:'O03012'}).waitFor();
  await click('arc-mode','','type');
  await q('[data-arc-filter=kind]').selectOption('program');
  assert.equal(await q('.pa-index .pa-file').count(),2);
  await click('book-tab','','change');
  await page.getByText('并排核对图纸原件',{exact:true}).click();
  await q('.pa-versus img').nth(1).waitFor();
  await page.getByText('并排核对 OP20 程序原件',{exact:true}).click();
  await q('.pa-versus pre').nth(1).waitFor();
  const pair=await q('.pa-versus pre').allTextContents();
  assert.match(pair[0],/O03012/);
  assert.match(pair[1],/O13012/);
  await page.setViewportSize({width:320,height:640});
  await click('book-tab','','orders');
  await q('.pa-work-log summary').first().click();
  assert.ok(await q('.fx-main').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'narrow screen order trace overflow');
  await page.setViewportSize({width:1440,height:900});
  await q('.pa-lot').filter({hasText:'MO-1001-01'}).getByText('本批资料').click();
  await q('.pa-notice').getByText('技术暂停').waitFor();
  await click('book-tab','','orders');
  await q('.fx-item').filter({hasText:'MO-1001-01'}).getByText('查看订单').click();
  await click('open-batch-files','.fx-drawer');
  await q('.pa-notice').getByText('技术暂停').waitFor();
  await click('business-back','.pa-root');
  await q('.fx-drawer').getByText('SO-1001',{exact:true}).first().waitFor();
  // Change just the program on a copy. None of the existing lots or other operations should move.
  await view('products');
  await flange.getByText('四孔连接法兰',{exact:true}).click();
  await click('open-book','','product');
  await click('arc-mode','','all');
  await q('[data-arc-filter=kind]').selectOption('program');
  await q('[data-arc-filter=filter]').selectOption('history');
  assert.equal(await q('.pa-index .pa-file').count(),2);
  await q('[data-arc-query]').fill('O03012');
  // The old preview may already contain the selected program during the search debounce.
  await q('.pa-filters small').filter({hasText:/^1 份$/}).waitFor();
  await q('.pa-view pre').filter({hasText:'O03012'}).waitFor();
  assert.equal(await q('.pa-index .pa-file').count(),1);
  await click('arc-mode','','steps');
  assert.doesNotMatch(await q('.pa-library').innerText(),/O03012/);
  await click('version.copy');
  const form=q('.fx-modal[open]');
  const second=form.locator('[data-op]').nth(1);
  const nc=second.locator('[data-ref]').filter({hasText:'O13012'});
  await fill({version:'B.2',drawing:'C',note:'仅替换 OP20 的程序原件'});
  await second.locator('.rt-review[open]').waitFor();
  await fill({drawing:'B'});
  await nc.locator('[data-rt=replace]').click();
  await second.getByText('OP20 缺少加工程序',{exact:true}).waitFor();
  await second.locator('[data-rt=cancel-upload]').click();
  await nc.waitFor();
  await nc.locator('[data-rt=replace]').click();
  await second.locator('[name=original]').setInputFiles({
    name:'OP20-B-2.NC',mimeType:'text/plain',buffer:Buffer.from('TRAINING ONLY - REVISION B.2')
  });
  await second.locator('[name=uploadVersion]').fill('B.2');
  await snap('experience-change-nc');
  await edit({});
  const entry=q('[data-route-id]').filter({hasText:'工艺 B.2'});
  await entry.waitFor();
  await q('.pa-diff').getByText('OP20 · 资料变更').waitFor();
  assert.doesNotMatch(await q('.pa-diff').innerText(),/OP10|OP30|OP20\.pdf|DWG/);
  for(const action of ['submit','approve','publish']){
    await entry.locator('[data-do="version.decide"][data-extra="'+action+'"]').click();
    await edit({});
  }
  await entry.getByText('新批可用').waitFor();
  await click('book-tab','','production');
  await has('请选择一套新批适用工艺');
  assert.equal(await q('.pa-file').count(),0);
  await basis.selectOption({label:'新批 · 图纸 B / 工艺 B.2'});
  await q('.pa-op [title^="OP20-B-2.NC"]').click();
  await file.locator('pre').filter({hasText:'TRAINING ONLY - REVISION B.2'}).waitFor();
  await basis.selectOption(await basis.locator('option').filter({hasText:'MO-1011-01'}).getAttribute('value'));
  await q('.pa-op').getByText('O13012',{exact:true}).waitFor();
  assert.doesNotMatch(await q('.pa-library').innerText(),/OP20-B-2/);
  await view('tasks');
  await q('.tk-more select').selectOption('all');
  await click('task-layout','main','table');
  await scrollTable();
  await click('ops-page','','2');
  await q('.fx-page-nav').filter({hasText:'21–40 / 共 58'}).waitFor();
  await click('select');
  await has('随工资料');
  await leave();

  await login('plan');
  await view('orders');
  await click('open-book','','drafts');
  await has('SO-1000');
  assert.doesNotMatch(await q('body').innerText(),/SO-0999/);
  await leave();
  for(const [role,area,key] of [['tech','products','F-301'],['mill','tasks','SO-1011'],['qa','tasks','SO-1009']]){
    await login(role);
    await view(area);
    if(area==='products')await findProduct(key);
    if(role==='mill'){
      assert.equal(await q('.tk-toolbar [data-id=work]').getAttribute('aria-pressed'),'true');
      assert.doesNotMatch(await q('.tk-grid').innerText(),/SO-1011/);
      await click('list-filter','.tk-toolbar','claimable');
    }
    if(role==='qa')assert.equal(await q('.tk-toolbar [data-id=inspect]').getAttribute('aria-pressed'),'true');
    await has(key);
    if(role==='mill'){
      await click('area-transfers');
      await has('MO-1011');
    }
    if(role==='qa'){
      await q('.ask-launch').click();
      await assistant.locator('textarea').fill('SO-1009 哪些批次待检？');
      await assistant.locator('textarea').press('Enter');
      await assistant.locator('.ask-card').filter({hasText:'首件待验'}).waitFor();
      assert.doesNotMatch(await assistant.innerText(),/待判定 0 件/);
      await assistant.locator('[data-close]').click();
      await assistant.locator('[data-confirm]').click();
      await q('[data-do=select]').filter({hasText:'SO-1009'}).filter({hasText:'首件待验'}).first().click();
      await click('task.first');
      await q('.fx-modal select[name=decision]').selectOption('accept');
      await edit({reason:'体验核对，轴颈按 A 版图纸确认通过'});
      await q('[data-do="task.first"]').waitFor({state:'hidden'});
    }
    await leave();
  }

  await page.setViewportSize({width:390,height:844});
  await login('turn');
  await view('tasks');
  assert.equal(await q('.tk-toolbar [data-id=work]').getAttribute('aria-pressed'),'true');
  assert.equal(await q('.tk-toolbar [data-id=inspect]').count(),0);
  await has('SO-1008');
  await q('.ask-launch').click();
  await assistant.locator('[data-kind=tasks]').first().waitFor();
  assert.equal(await assistant.locator('[data-kind=draft],[data-kind=delivery]').count(),0);
  await assistant.locator('[data-kind=tasks]').first().click();
  await assistant.locator('.ask-card').filter({hasText:'我的待办'}).waitFor();
  assert.match(await assistant.innerText(),/SO-1008/);
  assert.doesNotMatch(await assistant.innerText(),/SO-1011|首件待验/);
  await assistant.locator('[data-close]').click();
  await assistant.locator('[data-confirm]').click();
  assert.doesNotMatch(await q('body').innerText(),/首件待验/);
  const task=q('[data-do=select]').filter({hasText:'SO-1008'}).first();
  const detail=page.waitForResponse(r=>r.url().endsWith('/operations/page'));
  await task.click();
  await q('.fx-drawer:visible').waitFor();
  const response=await detail;
  assert.equal(response.status(),200);
  const available=(await response.json()).tasks;
  assert.deepEqual([...new Set(available.map(t=>t.orderNo))],['SO-1008']);
  assert.ok(available.every(t=>t.stationCode.startsWith('TC-')),'turning operators only see their stations');
  await has('HX-T-201-A-OP10-O02011.nc');
  assert.doesNotMatch(await q('body').innerText(),/OP20/);
  await click('preview-file');
  await has('受控预览');
  await preview();
  await click('task.report');
  await q('form input[name=quantity]').fill('1');
  await has('提交后累计 13 件 · 剩余 7 件');
  await snap('experience-report');
  await edit({quantity:1});
  await has('13 / 20 件');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await leave();
  assert.deepEqual(outside,[],'The training site made a request to the primary API');
}
