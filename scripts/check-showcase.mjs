// Run the seven exercises from the operator's guide on a freshly built, disposable training site.
import assert from 'node:assert/strict';

export async function checkShowcase({page,q,view,click,fill,edit,base,snap}){
  const shared=base+'/experience/api/v1/workshops/main/';
  let api=shared;
  const modal='.fx-modal[open]';
  const field=name=>q(modal+' [name="'+name+'"]').first();
  const action=(kind,extra)=>q('.fx-drawer [data-do="'+kind+'"][data-extra="'+extra+'"]').first();
  const workspace=async(path=api)=>{
    const result=await page.request.get(path+'workspace');
    assert.equal(result.status(),200);
    return result.json();
  };
  const order=(d,num)=>d.orders.find(o=>o.orderNo==='SO-'+num);
  const line=(d,num)=>order(d,num).items[0];
  const batch=(d,num)=>line(d,num).batches[0];
  const asset=(d,code)=>d.resources.flatMap(r=>r.assets).find(a=>a.code===code);
  const search=async term=>q('main [data-search]').first().fill(term);
  const outside=[];
  page.on('request',r=>{if(r.url().startsWith(base+'/api/'))outside.push(r.url());});
  await q('a.fx-trial-entry').click();
  const login=async role=>{
    if(await q('[data-do=account]').isVisible()){
      await click('account');
      await click('exit');
    }
    await q('select[name=profile]').selectOption(role);
    await q('form.fx-login [type=submit]').click();
    await q('[data-do=account]').waitFor();
    assert.equal(new URL(page.url()).pathname,new URL(api).pathname.split('api/')[0]);
  };
  const task=async(num,filter)=>{
    await view('tasks');
    await q('main .tk-toolbar').waitFor();
    if(filter)await click('list-filter','main',filter);
    await search('SO-'+num);
    await q('main [data-do=select]').filter({hasText:'SO-'+num}).first().click();
    await q('.fx-drawer').waitFor();
  };
  const openOrder=async num=>{
    await view('orders');
    await search('SO-'+num);
    await q('main').getByText('SO-'+num,{exact:true}).first().click();
    await q('.fx-drawer').waitFor();
  };
  const openRow=async num=>{
    const key='MO-'+num+'-01';
    await search(key);
    await q('main tr[data-do]').filter({hasText:key}).first().click();
    await q('.fx-drawer').waitFor();
  };
  const transfer=async(role,operation,quantity,note,state)=>{
    await login(role);
    await view('tasks');
    await click('area-transfers','main');
    await openRow(1058);
    await action('handoff.act',operation).click();
    await edit({quantity,note});
    const item=(await workspace()).transfers.find(t=>t.batchNo==='MO-1058-01');
    assert.equal(item.state,state);
  };
  const quality=async role=>{
    await login(role);
    await view('orders');
    await click('view','main','quality');
    await openRow(1060);
  };

  await login('qa');
  const start=await workspace();
  assert.equal(start.orders.length,44);
  assert.equal(start.cancelledOrders.length,1);
  assert.equal(batch(start,1054).tasks[0].done,1);
  await task(1054);
  await q('.fx-drawer').getByText(/首件复验 1 件 · 批量 16 件/).first().waitFor();
  await snap('first-quantity');
  await click('task.first','.fx-drawer');
  await field('decision').selectOption('accept');
  await field('gaugeId').selectOption(asset(start,'G-BOR-2').id);
  await fill({value:'16.012',reason:'退修后复测合格'});
  await snap('first-recheck');
  await edit({});
  await login('mill');
  await view('tasks');
  await q('main .tk-toolbar').waitFor();
  await q('main').getByRole('button',{name:/^未完成/}).first().click();
  await search('SO-1059');
  const waiting=q('main .tk-card').filter({hasText:'MO-1054-01'}).filter({hasText:'SO-1059'});
  await waiting.first().waitFor();
  assert.match(await waiting.first().innerText(),/毛坯 14\/20 · 2 种器具占用/);
  await snap('station-and-supplies');
  await task(1054);
  // Completing SO-1054 changes the operator's file scope. A second tab must
  // re-read its authorized workspace without leaving SO-1055 or losing the filter.
  const other=await page.context().newPage();
  try{
    await other.goto(page.url());
    await other.locator('nav [data-do=view][data-id=tasks]').filter({visible:true}).first().click();
    const filter=other.locator('main [data-search]').first();
    await filter.fill('SO-1055');
    const otherTask=other.locator('main [data-do=select]').filter({hasText:'SO-1055'}).first();
    await otherTask.waitFor();
    await page.bringToFront();
    await click('task.report','.fx-drawer');
    const previous=await otherTask.elementHandle();
    await Promise.all([
      other.waitForResponse(r=>r.ok()&&r.url().startsWith(shared+'workspace'),{timeout:35000}),
      edit({quantity:15,note:'首件通过，补完本序'}).then(()=>other.bringToFront())
    ]);
    await other.waitForFunction(old=>!old.isConnected,previous);
    await otherTask.waitFor();
    assert.equal(await filter.inputValue(),'SO-1055');
    assert.equal(await other.locator('main .tk-toolbar').count(),1);
  }finally{await other.close();}
  const steps=(await workspace()).tasks.filter(t=>t.batchNo==='MO-1054-01');
  assert.equal(steps.find(t=>t.step===1).done,16);
  assert.equal(steps.find(t=>t.step===2).state,'ready');

  await transfer('mill','receive',13,'少 1 件，等发出方复核','discrepancy');
  await transfer('turn','resolve',14,'清点后补齐 1 件，整盘重发','transit');
  await transfer('mill','receive',14,'复点一致','received');

  await login('qa');
  await task(1053);
  await click('open-quality','.fx-drawer');
  await action('batch.decide','pass').click();
  await fill({quantity:8});
  const rows=q('.qa-reading:visible');
  assert.equal(await rows.count(),4);
  const values=[['24.000','G-CAL-2'],['24.002','G-CAL-2'],['12.000','G-DEP-2'],['90.000','G-CMM-2']];
  for(const [i,[value,gauge]] of values.entries()){
    await rows.nth(i).locator('[name=value]').fill(value);
    await rows.nth(i).locator('[name=gaugeId]').selectOption(asset(start,gauge).id);
  }
  await snap('final-inspection');
  await edit({});
  await action('batch.decide','release').click();
  await edit({quantity:8});
  assert.equal(order(await workspace(),1053).available,8);

  await quality('qa');
  await q('.fx-drawer').getByText(/你参与了本批报工，需其他人复核/).first().waitFor();
  assert.equal(await action('batch.decide','release').count(),0);
  await snap('independent-review');
  await quality('admin');
  assert.equal(batch(await workspace(),1060).released,0);
  await action('batch.decide','release').click();
  await edit({quantity:10,note:'另人复核通过'});
  assert.equal(order(await workspace(),1060).available,10);

  await login('plan');
  await openOrder(1052);
  await action('batch.decide','ship').click();
  await edit({quantity:6,note:'A 图尾数'});
  const shipped=order(await workspace(),1052);
  assert.deepEqual([shipped.shipped,shipped.outstanding,shipped.deliveries.length],[16,0,2]);

  await login('mill');
  await task(1059,'claimable');
  assert.match(await q('main .tk-supply').first().innerText(),/14\/20/);
  await action('task.act','claim').waitFor();
  // A claimable operation has no file grant for this operator yet.
  await q('main .tk-card .tk-art svg').first().waitFor();
  await snap('stock-on-card');
  await action('task.act','claim').click();
  await edit({});
  // It has left the claimable queue. Open it in the operator's own work.
  await task(1059,'work');
  await q('main .tk-card .tk-art img').first().waitFor();
  await q('.fx-drawer [data-do="task.use"]').first().waitFor();
  await snap('stock-after-claim');
  await click('task.use','.fx-drawer');
  const stock=asset(await workspace(),'L-P-708-01');
  assert.equal(stock.balance,14);
  await field('assetId').selectOption(stock.id);
  await fill({quantity:20});
  const refusal=page.waitForResponse(r=>r.url()===api+'commands');
  await q(modal+' [type=submit]').click();
  const rejected=await refusal;
  assert.equal(rejected.status(),409);
  assert.equal((await rejected.json()).error.code,'stock_shortage');
  assert.equal(asset(await workspace(),stock.code).balance,14);
  await snap('material-shortage');
  await edit({quantity:14});
  assert.equal(asset(await workspace(),stock.code).balance,0);

  await login('plan');
  await openOrder(1064);
  await click('batch.dispatch','.fx-drawer');
  await fill({number:'MO-1064-02',quantity:5});
  assert.ok(await field('quantity').evaluate(e=>e.validity.rangeOverflow));
  await edit({quantity:4});
  const last=line(await workspace(),1064);
  assert.equal(last.unplanned,0);
  assert.deepEqual(last.batches.map(b=>b.quantity).sort(),[2,4]);
  await page.reload();
  await q('[data-do=account]').waitFor();
  assert.equal(order(await workspace(),1052).outstanding,0);
  // After shipping on the shared site, open a pristine sample, change it and
  // keep both the shared progress and the new site's isolated role/session.
  await click('account');
  await click('exercises');
  await snap('practice-picker');
  await q('.fx-exercises [data-start]').click();
  await page.waitForURL(/\/experience\/p\/[0-9a-f]{24}\/$/);
  const run=page.url();
  api=run+'api/v1/workshops/main/';
  await q('[data-demo-clock]').waitFor();
  await snap('practice-entry');
  await login('admin');
  assert.equal(order(await workspace(),1052).outstanding,6);
  assert.equal(order(await workspace(shared),1052).outstanding,0);
  await view('orders');
  for(const mode of ['履约看板','列表']){
    await q('main').getByRole('button',{name:mode,exact:true}).first().click();
    for(const [num,label] of [[1060,'待放行 10 件'],[1048,'待发货 6 件'],[1052,'已交 10/16 · 待发货 6 件']]){
      await search('SO-'+num);
      await q('main .cockpit-delivery').filter({hasText:label}).first().waitFor();
    }
  }
  await openOrder(1052);
  await q('.fx-drawer').getByText('已交 10/16 · 待发货 6 件',{exact:true}).first().waitFor();
  await action('batch.decide','ship').click();
  await edit({quantity:2,note:'副本部分交付'});
  await login('plan');
  assert.equal(order(await workspace(),1052).outstanding,4);
  assert.equal(order(await workspace(shared),1052).outstanding,0);
  await click('account');await click('shared-training');
  await page.waitForURL(base+'/experience/');
  await q('[data-do=account]').waitFor();
  await click('account');await click('exercises');
  assert.equal(await q('.fx-exercises a').first().getAttribute('href'),new URL(run).pathname);
  await snap('practice-resume');
  assert.deepEqual(outside,[]);
}
