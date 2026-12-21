import assert from 'node:assert/strict';

// Called by check-factory with a new, independent training factory.
export async function checkListWindows({page,q,view,click,snap}){
  const errors=[];
  page.on('response',r=>{if(r.status()>=400&&r.status()!==401)errors.push([r.status(),new URL(r.url()).pathname]);});
  const paint=async()=>{
    await page.waitForFunction(()=>!document.querySelector('.pc-results[aria-busy=true],.fx-page-nav select:disabled'));
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))));
  };
  const ready=async()=>{await paint();await paint();};
  const open=async name=>{await view(name);await ready();};
  const resize=async(width,height)=>{await page.setViewportSize({width,height});await ready();};
  const rows=q('main .lp-window tbody tr');
  const field=q('main [data-list-page]');
  const size=q('main [data-list-size]');
  const pageNumber=async()=>Number(await field.inputValue());
  const total=async()=>Number((await q('main .lp-count').innerText()).match(/共\s*(\d+)/)[1]);
  const setSize=async value=>{await size.selectOption(String(value));await ready();};
  const jump=async value=>{await field.fill(String(value));await field.press('Enter');await ready();};
  const move=async delta=>{await q('main [data-list-move="'+delta+'"]').click();await ready();};
  const orderView=async id=>{await q('[data-action=order-view][data-id='+id+']').click();await ready();};
  const frame=async()=>{
    const info=await page.evaluate(()=>{
      const m=document.querySelector('main'),w=m.querySelector('.lp-window'),footer=m.querySelector('.fx-page-nav');
      return {overlap:document.querySelector('.fx-top').getBoundingClientRect().bottom-m.getBoundingClientRect().top,
        outer:[m.scrollTop,m.scrollHeight-m.clientHeight,m.scrollWidth-m.clientWidth],
        room:w.clientHeight,footer:footer&&footer.getBoundingClientRect().bottom<=m.getBoundingClientRect().bottom+1,
        width:footer&&footer.scrollWidth-footer.clientWidth};
    });
    assert.deepEqual(info.outer,[0,0,0]);
    assert.ok(info.overlap<=1&&info.room>=75&&info.width<=1&&info.footer,JSON.stringify(info));
  };
  const verifyInnerScroll=async()=>{
    const window=q('main .lp-window');
    const positions=()=>page.evaluate(()=>['.lp-head','.lp-window thead','.fx-page-nav'].map(k=>
      Math.round(document.querySelector('main '+k).getBoundingClientRect().y)));
    const before=await positions();
    await rows.first().hover();
    await page.mouse.wheel(0,1800);
    await page.waitForFunction(()=>document.querySelector('main .lp-window').scrollTop>20);
    await frame();
    assert.deepEqual(await positions(),before);
    await window.evaluate(el=>{el.scrollTop=0;});
  };
  const nextRecord=async (n,delta)=>{
    await click('list-record','.fx-drawer',String(delta));
    await q('.lp-neighbors span').filter({hasText:new RegExp('^'+n+' / ')}).waitFor();
    await q('.fx-scroll').filter({hasText:/正在读取/}).waitFor({state:'hidden'});
    await ready();
  };
  const verifyNeighbors=async()=>{
    const id=await rows.last().getAttribute('data-id');
    await rows.last().click();
    await q('.lp-neighbors span').filter({hasText:/^10 \/ /}).waitFor();
    await nextRecord(11,1);
    assert.equal(await pageNumber(),2);
    assert.notEqual(await rows.first().getAttribute('data-id'),id);
    await nextRecord(10,-1);
    assert.equal(await pageNumber(),1);
    await click('close','.fx-drawer');
    await ready();
    assert.equal(await q('main .lp-last').getAttribute('data-id'),id);
    assert.ok(await q('main .lp-last').evaluate(el=>{
      const box=el.closest('.lp-window').getBoundingClientRect(),r=el.getBoundingClientRect();
      return r.top>=box.top-1&&r.bottom<=box.bottom+1;
    }));
    await setSize('auto');
    assert.equal(await q('main .lp-last').getAttribute('data-id'),id);
    await jump(1);
  };

  await q('a.fx-trial-entry').click();
  await q('select[name=profile]').selectOption('admin');
  await q('form.fx-login [type=submit]').click();
  await q('[data-do=account]').waitFor();
  await open('orders');
  const counts=()=>q('.cockpit-kpis strong').allTextContents();
  const original=await counts();
  const lane=q('.cockpit-lane[data-stage=production] .cockpit-cards');
  assert.equal((await q('.cockpit-lane h2 b').allTextContents()).reduce((sum,n)=>sum+Number(n),0),20);
  assert.ok(await lane.evaluate(el=>{el.scrollTop=150;return el.scrollTop>0&&el.closest('main').scrollTop===0;}));
  const lastCard=q('.cockpit-card').last();
  await lastCard.locator('.cockpit-card-main').click();await ready();
  assert.ok(await lastCard.evaluate(el=>{
    const box=el.closest('.cockpit-scroll').getBoundingClientRect(),card=el.getBoundingClientRect();
    return card.left>=box.left-1&&card.right<=box.right+1;
  }));
  await click('close','.fx-drawer');
  await orderView('table');
  for(const [name,count,height] of [['orders',20,82],['resources',29,79],['tasks',27,73],['products',12,57]]){
    if(name!=='orders')await open(name);
    await resize(1280,720);
    const small=await rows.count();
    await resize(1920,1080);
    assert.ok(await rows.count()>small,name+' should fit more rows in a taller viewport');
    await resize(1440,900);
    assert.equal(await size.inputValue(),'auto');
    assert.equal(await total(),count);
    assert.ok(await rows.first().evaluate(el=>el.offsetHeight)>=height,'row height regression in '+name);
    await frame();
    await snap('lists-'+name);
    await setSize(10);
    assert.equal(await rows.count(),10);
    await verifyInnerScroll();
    await verifyNeighbors();
    await setSize(10);
    await jump(999);
    assert.equal(await pageNumber(),Math.ceil(count/10));
    assert.equal(await rows.count(),count%10||10);
    assert.ok(await q('[data-list-move="1"]').isDisabled());
    await move(-1);await jump(1);
    if(name==='orders'){
      assert.deepEqual(await counts(),original);
      await q('main [data-search]').fill('SO-1009');await ready();
      assert.equal(await total(),1);
      await q('main [data-search]').fill('no-such-order');await ready();
      assert.equal(await total(),0);assert.ok(await field.isDisabled());
      await clickOrderClear();
      await orderView('timeline');await setSize(20);
      await q('.cockpit-date-wrap').evaluate(el=>{el.scrollTop=160;});
      assert.ok(await q('.cockpit-date-heading').evaluate(el=>Math.abs(el.getBoundingClientRect().top-el.closest('.lp-window').getBoundingClientRect().top)<2));
      await orderView('table');
    }
    if(name==='resources'){
      await click('list-filter','main','machine');assert.equal(await total(),5);
      await click('resource-tab','main','engineering');await ready();
      await click('resource-tab','main','stock');await ready();
      assert.equal(await total(),5);
      await click('list-filter','main','');await move(1);
      const anchor=await rows.first().getAttribute('data-id');
      await click('resource-tab','main','engineering');await ready();
      await click('resource-tab','main','stock');await ready();
      assert.equal(await rows.first().getAttribute('data-id'),anchor);
    }
    if(name==='tasks'){
      // A portrait tablet and a half-width list must keep 'View' within reach.
      for(const [width,height] of [[768,1024],[1024,768]]){
        await resize(width,height);
        if(width===1024){await rows.first().click();await ready();}
        const box=q('main .lp-window');
        assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'task actions clipped at '+width);
        assert.ok(await rows.first().evaluate(row=>row.offsetHeight>=73));
        if(width===1024){await click('close','.fx-drawer');await ready();}
      }
      await resize(1440,900);
      await click('list-filter','main','all');assert.equal(await total(),58);
      await move(1);await click('task-layout');await ready();
      assert.equal((await q('.fx-field-board h2 .fx-tag').allTextContents()).reduce((sum,n)=>sum+Number(n),0),58);
      await click('task-layout');await ready();assert.equal(await pageNumber(),2);
      await click('list-filter','main','attention');assert.equal(await pageNumber(),1);
    }
  }
  async function clickOrderClear(){
    await q('[data-action=clear-order-filters]').first().click();await ready();
  }
  await open('resources');assert.equal(await pageNumber(),2);
  await open('tasks');assert.equal(await q('[aria-label=任务状态]').inputValue(),'attention');
  await open('products');
  // Establish a real recently-viewed list, then walk it without changing its sort order.
  for(let i=0;i<4;i++){
    const opened=page.waitForResponse(r=>r.url().endsWith('/mark')&&r.request().method()==='POST'&&r.ok());
    await rows.nth(i).click();await opened;
    await click('close','.fx-drawer');await ready();
  }
  await click('pc-view','main','recent');await ready();
  const recent=await rows.evaluateAll(list=>list.map(row=>row.dataset.id));
  assert.ok(recent.length>=4);
  await rows.first().click();
  for(let i=1;i<4;i++){
    await nextRecord(i+1,1);
    assert.equal(await q('main tr[data-selected=true]').getAttribute('data-id'),recent[i]);
  }
  await click('close','.fx-drawer');await click('pc-view','main','recent');await ready();
  await click('open-book','main','approval');
  await click('book-tab','main','all');await ready();await frame();
  const approval=q('.fx-queue [aria-pressed=true]');
  const item=await approval.getAttribute('data-id');
  await move(1);
  assert.notEqual(await approval.getAttribute('data-id'),item);
  await click('book-close');await ready();
  await click('account');await click('view','.fx-menu','audit');await ready();
  await rows.first().waitFor();await frame();
  assert.ok(await total()>100);
  await setSize(20);await jump(3);
  const firstRevision=await rows.first().getAttribute('data-id');
  await setSize(10);assert.equal(await pageNumber(),5);
  assert.equal(await rows.first().getAttribute('data-id'),firstRevision);
  await jump(9999);
  assert.equal(await rows.last().locator('td').first().textContent(),'#1');
  await q('main [data-search]').fill('不存在的操作记录');
  await page.waitForFunction(()=>document.querySelector('main .lp-count')?.textContent.includes('共 0 条记录')&&!document.querySelector('[data-list-size]').disabled);
  await click('theme');
  await open('resources');await setSize('auto');
  for(const [width,height] of [[1024,768],[390,844],[320,640],[360,640],[844,390]]){
    await resize(width,height);await frame();
    if(width===360){
      await q('main .lp-compact summary').click();
      await q('.lp-head [data-search]').fill('MC-TC-01');
      await q('main .lp-compact summary').click();
      assert.equal(await total(),1);
      await snap('lists-phone');
    }
  }
  await resize(1440,900);await open('orders');
  await orderView('table');await setSize(20);
  await page.reload();await open('orders');await orderView('table');
  assert.equal(await size.inputValue(),'20');
  await open('resources');
  assert.equal(await size.inputValue(),'auto');
  assert.deepEqual(errors,[]);
}
