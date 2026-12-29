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
  const verifyFullRows=async(cards,shot)=>{
    const {width,height}=page.viewportSize();
    assert.ok(await cards.last().evaluate(el=>{
      const box=el.closest('.lp-window');
      return box.scrollTop<=1&&el.getBoundingClientRect().bottom<=box.getBoundingClientRect().bottom+1&&box.scrollHeight<=box.clientHeight+1;
    }),'the final card must be fully visible in '+(shot||cards.toString())+' at '+width+'x'+height);
    if(shot)await snap(shot);
  };
  const verifyCardScroll=async(cards,shot)=>{
    const window=q('main .lp-window');
    const positions=()=>page.evaluate(()=>['.lp-head','.fx-page-nav'].map(sel=>document.querySelector('main '+sel).getBoundingClientRect().top));
    const before=await positions();
    assert.ok(await cards.last().evaluate(el=>{
      const rect=el.getBoundingClientRect(),edge=el.closest('.lp-window').getBoundingClientRect().bottom;
      return rect.top<edge&&rect.bottom>edge;
    }),'the partial last row should be visible in '+shot);
    await snap(shot+'-top');
    await window.hover();await page.mouse.wheel(0,1600);
    await page.waitForFunction(()=>{
      const box=document.querySelector('main .lp-window');
      return box.scrollTop>0&&box.scrollTop+box.clientHeight>=box.scrollHeight-1;
    });
    assert.deepEqual(await positions(),before);
    assert.ok(await cards.last().evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.lp-window').getBoundingClientRect().bottom+1));
    await page.mouse.move(5,5);await frame();await snap(shot+'-bottom');
    await window.evaluate(el=>{el.scrollTop=0;});
  };
  const checkGrid=async(cards,columns)=>{
    const grid=await cards.evaluateAll(items=>{
      const first=items[0].getBoundingClientRect(),window=items[0].closest('.lp-window');
      const bounds=items.map(el=>el.getBoundingClientRect());
      return {columns:bounds.filter(r=>r.top===first.top).length,width:first.width,
        gap:bounds[1]?.left-first.right,equal:bounds.every(r=>Math.abs(r.width-first.width)<1),
        overflow:[window,...items].some(el=>el.scrollWidth>el.clientWidth+1)};
    });
    assert.equal(grid.columns,columns);
    assert.ok(grid.width<=480&&grid.equal&&!grid.overflow,JSON.stringify(grid));
    if(columns>1)assert.ok(grid.gap>=12);
    return grid.width;
  };
  const responsiveCards=async(cards,kind)=>{
    // Width, height, standard columns and appearance columns. Switch back to
    // desktop at the end so that paging and selection tests share a baseline.
    for(const [w,h,columns,visuals] of [
      [2552,1308,5,6],[2560,1308,5,6],[1920,1080,4,5],[1536,864,3,4],
      [1366,768,3,4],[1280,720,3,3],[1024,768,2,3],[768,1024,2,2],
      [390,844,1,1],[320,690,1,1],[1440,900,3,4]
    ]){
      await resize(w,h);await frame();
      const width=await checkGrid(cards,kind==='visuals'?visuals:columns);
      await verifyFullRows(cards);
      if(w===2552)assert.ok(width>=(kind==='visuals'?380:400),kind+' width '+width);
      if(w===1440&&kind!=='products'&&kind!=='visuals')assert.equal(await cards.count(),6);
    }
  };
  const verifyPages=async(first,ids,count)=>{
    const all=[...first];
    for(let i=1;i<Math.ceil(count/first.length);i++){
      await move(1);all.push(...await ids());
    }
    assert.equal(all.length,count);assert.equal(new Set(all).size,count);
    assert.ok(await q('main [data-list-move="1"]').isDisabled());
  };
  const verifyReflow=async card=>{
    const selected=await card.getAttribute('data-id');
    await card.click();await ready();
    card=q('main .lp-window [data-selected=true][data-id]');
    for(const w of [1060,1440]){
      await resize(w,1000);
      assert.equal(await card.getAttribute('data-id'),selected);
      assert.ok(await card.evaluate(el=>{
        const box=el.closest('.lp-window').getBoundingClientRect(),rect=el.getBoundingClientRect();
        return el.dataset.selected==='true'&&rect.top>=box.top-1&&rect.bottom<=box.bottom+1;
      }),'the open card should remain visible after a column change');
    }
  };
  const lastStyle=async el=>{
    await page.mouse.move(5,5);await ready();
    return el.evaluate(node=>{
      const css=getComputedStyle(node);
      return [node.classList.contains('lp-last'),css.backgroundColor,css.borderColor,css.borderWidth,css.boxShadow];
    });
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
    assert.ok(await q('main .lp-last').evaluate(el=>!getComputedStyle(el).boxShadow.includes('inset')));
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
  await click('close','.fx-drawer');await ready();
  assert.ok(await lastCard.evaluate(el=>el.classList.contains('lp-last')&&!getComputedStyle(el).boxShadow.includes('inset')));
  await orderView('table');
  const category=q('main [aria-label="按资源类别筛选"] [aria-pressed=true]');
  const categoryChip=id=>q('main .rs-results-tools [data-do=list-filter][data-id="'+id+'"]');
  const activeStyle=()=>q('main .lp-view-switch [aria-pressed=true]').getAttribute('data-id');
  const switchAppearance=()=>q('main .lp-view-switch').evaluate(group=>[group,...group.children].map(el=>{
    const css=getComputedStyle(el);
    return [el.textContent,el.offsetWidth,el.offsetHeight,css.color,css.backgroundColor,css.borderRadius,css.fontWeight,css.gap,css.padding];
  }));
  let resourceSwitch,resourceMark;
  for(const [name,count,height] of [['orders',20,82],['resources',29,79],['tasks',27,73],['products',12,57]]){
    if(name!=='orders')await open(name);
    if(name==='resources'){
      assert.equal(await activeStyle(),'cards');
      resourceSwitch=await switchAppearance();
      await click('resource-tab','main','visuals');await ready();
      await responsiveCards(q('main .rs-visual-card'),'visuals');
      await click('resource-tab','main','stock');await ready();
      await frame();await snap('resource-default');
      const cards=q('main .rs-spec-card');
      await responsiveCards(cards,name);
      const fullWidth=await checkGrid(cards,3);
      await resize(1440,1000);
      const ids=()=>cards.evaluateAll(nodes=>nodes.map(el=>el.dataset.id));
      const first=await ids();
      assert.equal(first.length,6,'only the two complete rows');
      await verifyReflow(cards.nth(3));await click('close','.fx-drawer');
      resourceMark=await lastStyle(cards.nth(3));
      assert.equal(resourceMark[0],true);assert.equal(resourceMark[4],'none');
      await q('main .lp-window').evaluate(el=>{el.scrollTop=0;});
      await verifyFullRows(cards,'resource-rows');
      await verifyPages(first,ids,count);
      await jump(1);assert.deepEqual(await ids(),first);
      await setSize(10);
      await resize(1280,720);assert.equal(await cards.count(),10);
      await setSize('auto');assert.equal(await cards.count(),3);
      await resize(1024,768);await frame();await snap('resource-tablet');
      assert.ok(await q('.rs-results-tools .lp-chips').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'tablet categories clipped');
      await resize(1440,900);
      const families=['machine','fixture','toolAssembly','material','gauge'];
      let sum=0;
      for(const family of families){
        const expected=Number(await categoryChip(family).locator('b').innerText());
        sum+=expected;
        await categoryChip(family).click();await ready();
        assert.equal(await category.getAttribute('data-id'),family);
        assert.equal(await total(),expected);
        assert.equal(await categoryChip(family).getAttribute('aria-pressed'),'true');
        assert.ok(await q('main .rs-spec-card').evaluateAll((rows,key)=>rows.length>0&&rows.every(r=>r.dataset.family===key),family));
      }
      assert.equal(sum,count);
      await click('resource-status','main','unconfirmed');await ready();
      assert.equal(await category.getAttribute('data-id'),'gauge');
      assert.equal(await q('[data-catalog=availability]').inputValue(),'unconfirmed');
      assert.equal(await total(),0);
      await categoryChip('machine').click();await ready();
      assert.equal(await total(),0);
      await click('resource-status','main','unconfirmed');await ready();
      assert.equal(await total(),5);
      await categoryChip('fixture').click();await ready();
      assert.equal(await categoryChip('fixture').getAttribute('aria-pressed'),'true');
      await q('main [data-search]').fill('FC-01');await ready();
      assert.equal(await total(),1);
      assert.equal(await checkGrid(cards,1),fullWidth,'the last specification keeps its width');
      assert.equal(await categoryChip('machine').locator('b').innerText(),'0');
      await categoryChip('facilities').click();await ready();
      assert.equal(await category.getAttribute('data-id'),'facilities');
      assert.equal(await total(),3);
      assert.equal(await q('main [data-search]').inputValue(),'');
      assert.equal(await categoryChip('facilities').getAttribute('aria-pressed'),'true');
      assert.equal(await q('main h1').innerText(),'制造资源库');
      assert.equal(await q('main [data-do=resource-tab][data-id=stock]').getAttribute('aria-pressed'),'true');
      assert.deepEqual(await switchAppearance(),resourceSwitch);
      const models=q('main .rs-spec-card[data-family=facilities]');
      assert.equal(await checkGrid(models,3),fullWidth);
      await models.nth(1).click();await ready();
      const modelId=await models.nth(1).getAttribute('data-id');
      await click('resource-style','main','table');await ready();
      assert.equal(await rows.count(),3);
      assert.equal(await q('main .rs-models tr[data-selected=true]').getAttribute('data-id'),modelId);
      assert.equal(await q('.fx-drawer h2').innerText(),'设施详情');
      await click('resource-style','main','cards');await ready();
      assert.equal(await models.nth(1).getAttribute('aria-pressed'),'true');
      await click('close','.fx-drawer');await ready();
      await click('resource-status','main','disabled');await ready();
      assert.equal(await total(),0);
      assert.equal(await q('.rs-status [aria-pressed=true]').getAttribute('data-id'),'disabled');
      await click('resource-status','main','disabled');await ready();
      assert.equal(await q('main [aria-label="设施类型"],main [aria-label="资源类别"]').count(),0);
      await q('main [data-search]').fill('SYS-CART');await ready();
      assert.equal(await total(),1);
      assert.match(await models.first().innerText(),/SYS-CART/);
      await q('main [data-search]').fill('');await ready();
      await resize(640,720);
      assert.ok(await models.count()<await total());
      await models.first().click();await ready();await click('close','.fx-drawer');
      assert.deepEqual(await lastStyle(models.first()),resourceMark);
      await verifyFullRows(models,'resource-models');
      await resize(1440,900);
      await categoryChip('fixture').click();await ready();
      assert.equal(await activeStyle(),'cards');
      assert.equal(await category.getAttribute('data-id'),'fixture');
      assert.equal(await q('main [data-search]').inputValue(),'FC-01');
      await q('main [data-search]').fill('');await categoryChip('').click();await ready();
      await click('resource-style','main','table');await ready();
    }
    if(name==='tasks'){
      const cards=q('main .tk-grid .tk-card'),strip=q('.tk-toolbar .lp-chips');
      const more=strip.locator('select');
      const taskView=async key=>{await click('task-layout','main',key);await ready();};
      const shortcut=async key=>{await strip.locator('[data-id="'+key+'"]').click();await ready();};
      const ids=()=>cards.evaluateAll(nodes=>nodes.map(el=>el.dataset.id));
      assert.equal(await activeStyle(),'cards');
      assert.deepEqual((await switchAppearance()).slice(1,3),resourceSwitch.slice(1));
      assert.equal(await q('.fx-tools [data-filter]').count(),0);
      assert.equal(await strip.locator('b').count(),1);
      assert.equal(await strip.locator('b').innerText(),String(count));
      await frame();
      await cards.locator('.tk-art img').first().waitFor();
      await snap('task-default');
      await responsiveCards(cards,name);
      await resize(1440,1000);
      const first=await ids();
      assert.equal(first.length,6);
      await verifyReflow(cards.nth(3));await snap('task-drawer');
      const selected=first[3];
      await taskView('table');
      assert.equal(await q('main tr[data-selected=true]').getAttribute('data-id'),selected);
      await taskView('board');
      assert.equal(await q('.lp-track [data-selected=true]').getAttribute('data-id'),selected);
      await taskView('cards');
      assert.equal(await q('main .tk-grid [data-selected=true]').getAttribute('data-id'),selected);
      await click('close','.fx-drawer');await ready();
      assert.deepEqual(await lastStyle(cards.nth(3)),resourceMark);
      await q('main .lp-window').evaluate(el=>{el.scrollTop=0;});
      await verifyFullRows(cards,'task-rows');
      await verifyPages(first,ids,count);
      await resize(1440,900);
      await more.selectOption('completed');await ready();
      assert.equal(await pageNumber(),1);
      assert.equal(await total(),31);
      assert.equal(await strip.locator('button[aria-pressed=true]').count(),0);
      assert.equal(await strip.locator('b').innerText(),'31');
      const boardCards=q('main .lp-track .tk-card');
      const cardBounds=locator=>locator.evaluateAll(nodes=>nodes.map(n=>{
        const {left,top,width,bottom}=n.getBoundingClientRect();
        return {left,top,width,bottom};
      }));
      const checkLane=async columns=>{
        const track=q('main .fx-field-board>section:only-child .lp-track');
        const available=await track.evaluate(el=>el.clientWidth);
        const width=Math.min(420,(available+14)/columns-14);
        const bounds=await cardBounds(boardCards);
        assert.equal(bounds.filter(r=>r.top===bounds[0].top).length,Math.min(columns,bounds.length));
        assert.ok(bounds.every((r,i)=>Math.abs(r.width-width)<1&&
          Math.abs(r.left-bounds[0].left-i%columns*(bounds[0].width+14))<1),JSON.stringify(bounds.slice(0,6)));
        if(bounds[columns])assert.equal(bounds[columns].top-bounds[0].bottom,14);
        assert.ok(await track.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        return bounds[0].width;
      };
      await taskView('board');
      assert.equal(await boardCards.count(),24);
      for(const [w,h,columns] of [[2552,1308,5],[1024,768,3],[768,1024,2],[390,844,1],[1440,900,4]]){
        await resize(w,h);await checkLane(columns);
      }
      // The selected task moves between rows when the drawer and viewport change.
      const selectedCard=boardCards.nth(15),openId=await selectedCard.getAttribute('data-id');
      await selectedCard.click();await ready();
      for(const [w,columns] of [[1440,3],[1280,2],[1820,4]]){
        await resize(w,900);await checkLane(columns);
        assert.equal(await selectedCard.getAttribute('data-selected'),'true');
        assert.ok(await selectedCard.evaluate(el=>{
          const rect=el.getBoundingClientRect(),track=el.closest('.lp-track').getBoundingClientRect();
          return rect.top>=track.top-1&&rect.bottom<=track.bottom+1;
        }),'open task scrolled out after resizing to '+w);
      }
      await click('close','.fx-drawer');await ready();
      assert.equal(await q('main .lp-track .lp-last').getAttribute('data-id'),openId);
      await resize(1440,900);
      await click('list-lane','main','done');await ready();
      assert.equal(await boardCards.count(),31);
      await taskView('cards');
      await shortcut('inspect');
      assert.equal(await strip.locator('b').count(),1);
      assert.equal(await cards.locator('.fx-tag').filter({hasNotText:/首件待验|待判定/}).count(),0);
      const inspections=await ids();
      await resize(2552,1308);
      await taskView('board');
      assert.equal(await q('.fx-field-board>section').count(),1);
      assert.deepEqual(await boardCards.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),inspections);
      assert.ok(inspections.length>=2);
      const sparseWidth=await checkLane(5);
      assert.equal(sparseWidth,420);
      await snap('task-board-inspect');
      await q('main [data-search]').fill('SO-1009');await ready();
      assert.equal(await boardCards.count(),1);
      assert.equal(await checkLane(5),sparseWidth);
      await resize(390,844);
      await checkLane(1);
      await resize(640,850);await taskView('cards');
      assert.equal(await checkGrid(cards,1),480);
      await resize(2552,1308);await q('main [data-search]').fill('');await ready();
      await shortcut('');await taskView('board');
      assert.ok(await q('.fx-field-board>section').count()>1);
      assert.ok((await cardBounds(q('.fx-field-board>section'))).every(r=>r.width===sparseWidth));
      await resize(1440,900);
      const normalWidth=(await cardBounds(q('.fx-field-board>section')))[0].width;
      await shortcut('inspect');
      assert.ok(Math.abs(await checkLane(4)-normalWidth)<1);
      await taskView('cards');
      await shortcut('issues');
      assert.equal(await cards.locator('.fx-tag').filter({hasNotText:/技术暂停|已暂停|交接差异/}).count(),0);
      await shortcut('');
      await q('main [data-search]').fill('SO-1008');await ready();
      const result=await total();
      assert.ok(result>0&&result<count);
      await taskView('board');
      assert.equal(await q('main .lp-track button.tk-card').count(),result);
      await taskView('table');assert.equal(await total(),result);
      await taskView('cards');assert.equal(await total(),result);
      await q('main [data-search]').fill('');await ready();
      for(const [w,h] of [[1920,1080],[1024,768],[768,1024],[390,844],[320,640],[844,390]]){
        await resize(w,h);await frame();
        assert.ok(await strip.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'shortcut overflow at '+w);
        assert.ok(await q('.tk-grid').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'card overflow at '+w);
        assert.ok(await q('[data-do=task-layout][data-id=board]').isVisible());
        if(w===390||w===320){
          assert.equal(await q('.tk-compact .lp-compact[open]').count(),0);
          await more.selectOption('issues');await ready();
          assert.ok(await strip.locator('[data-id=issues]').isVisible());
          assert.ok(await strip.locator('[data-id=issues]').evaluate(el=>el===document.activeElement));
          assert.ok(await cards.locator('.tk-head strong,.tk-head small').evaluateAll(nodes=>nodes.length&&nodes.every(el=>el.offsetWidth&&el.scrollWidth<=el.clientWidth+1)),'station or workshop truncated at '+w);
          await snap('task-phone-'+w);
          await shortcut('');
        }
      }
      await resize(1440,900);
      await taskView('table');
    }
    if(name==='products'){
      assert.equal(await activeStyle(),'cards','resource table selection must not change the product default');
      assert.deepEqual(await switchAppearance(),resourceSwitch);
      const cards=q('main .pc-cards article');
      assert.ok(await cards.count()>0);
      await frame();await snap('product-default');
      await responsiveCards(cards,name);
      const cardIds=()=>cards.evaluateAll(nodes=>nodes.map(el=>el.dataset.id));
      const firstPage=await cardIds();
      assert.equal(firstPage.length,3,'three columns with one complete row');
      await verifyFullRows(cards,'product-rows');
      await verifyPages(firstPage,cardIds,count);
      await jump(1);
      assert.deepEqual(await cardIds(),firstPage);
      await setSize(10);await resize(1280,720);
      assert.equal(await cards.count(),10,'a fixed page ignores the visible row count');
      await resize(1440,900);await setSize('auto');
      assert.deepEqual(await cardIds(),firstPage);
      const covers=await cards.locator('.pc-photo').evaluateAll(images=>images.map(img=>img.getBoundingClientRect().top));
      assert.ok(covers.length>=2&&Math.abs(covers[0]-covers[1])<=1,'product covers misaligned');
      const tree=q('main .pc-directory'),grip=q('main .pc-divider');
      const width=()=>tree.evaluate(el=>el.offsetWidth);
      const initial=await width();
      await cards.first().getByRole('button',{name:'查看档案'}).click();await ready();
      await q('.fx-drawer .pc-cover img').waitFor();
      assert.equal(await width(),initial);
      for(const [w,h] of [[1440,900],[1280,800],[1366,768],[1152,720],[1024,768],[901,700],[1920,1080],[1240,540]]){
        await resize(w,h);await frame();
        await snap('product-tree-'+w);
        assert.ok(await tree.isVisible()&&await q('.pc-sidebar').isVisible());
        const overflow=await page.evaluate(()=>[...document.querySelectorAll('.pc-layout,.pc-list,.pc-tree,.pc-list .lp-head,.pc-results,.pc-toolbar,.pc-cards,.fx-drawer')]
          .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
        assert.deepEqual(overflow,[],'product drawer overlap at '+w+'px '+JSON.stringify(overflow));
        assert.ok(await q('.pc-filters').first().evaluate(el=>el.offsetHeight<90),'tall filter bar at '+w+'px');
      }
      await resize(1440,900);
      const second=await cards.nth(1).getAttribute('data-id');
      const selectedProduct=q('main .pc-cards article[data-selected=true]');
      await cards.nth(1).click();await ready();
      assert.equal(await selectedProduct.getAttribute('data-id'),second);
      assert.equal(await width(),initial);
      await grip.press('ArrowRight');await ready();
      assert.equal(await width(),initial+8);
      await grip.press('End');await ready();
      assert.equal(await width(),320);
      await resize(1024,768);
      assert.ok(await width()<320);
      assert.equal(await selectedProduct.getAttribute('data-id'),second);
      assert.ok(await selectedProduct.evaluate(card=>{
        const box=card.closest('.lp-window').getBoundingClientRect(),r=card.getBoundingClientRect();
        return r.top>=box.top-1&&r.top+40<=box.bottom;
      }),'selected product scrolled out of view after switching to one column');
      await resize(1440,900);
      assert.equal(await width(),320);
      await grip.press('Enter');await ready();
      assert.equal(await width(),initial);
      const area=await grip.boundingBox();
      await page.mouse.move(area.x+7,area.y+20);await page.mouse.down();
      await page.mouse.move(area.x+47,area.y+20,{steps:6});await page.mouse.up();await ready();
      assert.equal(await width(),initial+40);
      await click('pc-collapse');await ready();
      assert.ok(!await tree.isVisible()&&await q('.fx-drawer').isVisible());
      await click('pc-collapse');await ready();
      assert.equal(await width(),initial+40);
      await resize(390,844);
      assert.ok(!await tree.isVisible()&&await q('.fx-drawer').isVisible());
      await click('close','.fx-drawer');await ready();
      await resize(1440,900);
      assert.deepEqual(await lastStyle(cards.nth(1)),resourceMark,'product and resource cards should share the last-viewed style');
      assert.equal(await width(),initial+40);
      await grip.dblclick();await ready();
      assert.equal(await width(),initial);
      await click('product-style','main','table');await ready();
      await click('product-style','main','cards');await ready();
      await resize(390,844);await frame();
      assert.equal(await q('main .lp-compact[open]').count(),0);
      assert.ok(await q('[data-do=product-style][data-id=table]').isVisible());
      await snap('product-cards-mobile');
      await click('product-style','main','table');await ready();
      assert.equal(await activeStyle(),'table');
      await click('product-style','main','cards');await ready();
      await resize(1440,900);
      await click('product-style','main','table');await ready();
    }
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
    if(name==='products'){
      // In the card layout the last visible table row belongs to a later page.
      const selected=await rows.last().getAttribute('data-id');
      await rows.last().click();await ready();
      await click('product-style','main','cards');await ready();
      assert.equal(await q('main .pc-cards article[data-selected=true]').getAttribute('data-id'),selected);
      assert.equal(await q('.lp-neighbors span').innerText(),'10 / 12');
      await click('product-style','main','table');await ready();
      assert.equal(await q('main tr[data-selected=true]').getAttribute('data-id'),selected);
      await q('.fx-drawer .pc-cover img').waitFor();
      await snap('product-tree-list');
      assert.equal(await size.inputValue(),'10');
      await click('close','.fx-drawer');await ready();
      await q('main .lp-window').evaluate(el=>{el.scrollTop=0;});
    }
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
      const cards=q('main .rs-spec-card');
      await click('resource-style','main','cards');await ready();await frame();
      assert.equal(await size.inputValue(),'auto');
      assert.ok(await cards.count()>1);
      await snap('resource-cards');
      await setSize(10);await move(1);
      const selected=await cards.nth(3).getAttribute('data-id');
      await cards.nth(3).click();await ready();
      assert.equal(await cards.filter({has:q('strong')}).count(),10);
      await click('resource-style','main','table');await ready();
      assert.equal(await q('main tr[data-selected=true]').getAttribute('data-id'),selected);
      assert.equal(await q('main tr[data-selected=true] td:first-child').evaluate(el=>getComputedStyle(el).boxShadow),'none');
      await click('resource-style','main','cards');await ready();
      assert.equal(await q('main .rs-spec-card[data-selected=true]').getAttribute('data-id'),selected);
      await click('close','.fx-drawer');await ready();
      await setSize('auto');
      await click('list-filter','main','machine');assert.equal(await total(),5);
      assert.ok(await cards.locator('img').count()>0);
      await snap('resource-machines');
      await click('resource-style','main','table');await ready();
      assert.equal(await total(),5);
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
      await q('.tk-more select').selectOption('all');await ready();assert.equal(await total(),58);
      await move(1);await click('task-layout','main','board');await ready();await snap('task-board');
      assert.equal((await q('.fx-field-board h2 .fx-tag').allTextContents()).reduce((sum,n)=>sum+Number(n),0),58);
      const task=q('main .fx-task-card').first();
      await task.click();await ready();await click('close','.fx-drawer');
      assert.deepEqual(await lastStyle(task),resourceMark);
      await click('task-layout','main','table');await ready();assert.equal(await pageNumber(),2);
      await click('list-filter','main','issues');assert.equal(await pageNumber(),1);
    }
  }
  async function clickOrderClear(){
    await q('[data-action=clear-order-filters]').first().click();await ready();
  }
  await open('resources');assert.equal(await pageNumber(),2);
  await open('tasks');assert.equal(await q('.tk-toolbar [data-id=issues]').getAttribute('aria-pressed'),'true');
  await open('products');
  assert.equal(await activeStyle(),'table');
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
  await verifyCardScroll(q('main .fx-queue [data-list-row]'),'approval-rows');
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
    if(width===390){
      await click('resource-style','main','cards');await ready();await frame();
      assert.ok(await q('.rs-spec-grid').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await snap('resource-cards-mobile');
      await categoryChip('gauge').click();await ready();
      assert.ok(await categoryChip('gauge').evaluate(el=>{
        const rect=el.getBoundingClientRect(),strip=el.parentElement.getBoundingClientRect();
        return rect.left>=strip.left-1&&rect.right<=strip.right+1;
      }));
      await snap('resource-gauge-mobile');
      await categoryChip('').click();await ready();
      await click('resource-style','main','table');await ready();
    }
    if(width===360){
      assert.ok(await categoryChip('').isVisible());
      await q('main .lp-compact summary').click();
      await snap('resource-phone-filters');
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
  await open('tasks');assert.equal(await activeStyle(),'cards');assert.equal(await total(),27);
  await open('resources');
  assert.equal(await activeStyle(),'cards');
  assert.equal(await size.inputValue(),'auto');
  await open('products');
  assert.equal(await activeStyle(),'cards');
  // A sparse final page collapses empty auto-fit tracks to 0px. Stress the
  // shared order/receipt panel grid with disposable, browser-only draft rows.
  await page.route('**/workspace?catalog=compact&operations=index',async route=>{
    const response=await route.fetch();
    const data=await response.json();
    assert.ok(data.drafts.length);
    data.drafts=Array.from({length:19},(_,i)=>({...data.drafts[0],id:'mock-'+i,number:'TEST-'+(i+1)}));
    await route.fulfill({response,json:data});
  });
  await page.reload();await open('orders');await click('open-book','main','drafts');await ready();
  assert.equal(await total(),19);
  const draftRows=q('main .lp-items .fx-sheet');
  const capacity=await draftRows.count();
  assert.equal(capacity,9,'three columns of drafts with a partial third row');
  const lastPage=1+18/capacity;
  await jump(lastPage);
  assert.equal(await pageNumber(),lastPage,'a sparse final row must not change the page size');
  assert.equal(await draftRows.count(),1);
  assert.match(await draftRows.first().innerText(),/TEST-19/);
  await move(-1);assert.equal(await pageNumber(),lastPage-1);
  assert.equal(await draftRows.count(),capacity);
  assert.deepEqual(errors,[]);
}
