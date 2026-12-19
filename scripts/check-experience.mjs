import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function checkExperience({page,q,view,click,edit,base,snap}){
  const outside=[];
  const has=part=>page.getByText(part,{exact:false}).filter({visible:true}).first().waitFor();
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
  await click('open-book','','drafts');
  await has('SO-0999');
  assert.doesNotMatch(await q('body').innerText(),/SO-1000/);
  await view('products');
  await page.getByText('四孔连接法兰',{exact:true}).first().click();
  await q('.pc-cover img').waitFor();
  const drawer=q('.fx-drawer');
  await drawer.getByText('HX-F-301-B-DWG.pdf',{exact:true}).first().waitFor();
  assert.match(await drawer.innerText(),/当前图版与适用工艺 · 9 份/);
  assert.ok(!await drawer.getByText('HX-F-301-A-DWG.pdf',{exact:true}).first().isVisible());
  await snap('experience-product');
  await q('.pc-cover').click();
  await preview();
  const listing='HX-F-301-B-OP20-O13012.nc';
  const file=drawer.locator('.fx-item').filter({hasText:listing}).first();
  const pending=page.waitForEvent('download');
  await file.locator('[data-do=download]').first().click();
  const download=await pending;
  assert.equal(download.suggestedFilename(),listing);
  const raw=await readFile(await download.path(),'ascii');
  assert.match(raw,/O13012\r?\n\(OFFLINE TRAINING/);
  assert.match(raw,/HX-F-301-B REV B ROUTE B\.1 OP20 VMC-03/);
  assert.doesNotMatch(raw,/^N\d+\s+G/m);
  await view('tasks');
  await q('select[aria-label=任务状态]').selectOption('all');
  await click('ops-page','','2');
  await q('.fx-page-nav').filter({hasText:'37–58 / 58'}).waitFor();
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
    await has(key);
    if(role==='mill'){
      await click('area-transfers');
      await has('MO-1011');
    }
    if(role==='qa'){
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
  await has('SO-1008');
  assert.doesNotMatch(await q('body').innerText(),/首件待验/);
  await q('[data-do=select]').filter({hasText:'SO-1008'}).first().click();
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
