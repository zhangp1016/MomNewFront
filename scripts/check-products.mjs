// Exercise the shipped bundle with a disposable, newly commissioned factory only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

async function seed(page){
  const origin=new URL(page.url()).origin;
  const me=await (await page.request.get(origin+'/api/v1/me')).json();
  const headers={Origin:origin,'X-MiniMOM-Scope':me.scopeRevision};
  const site=origin+'/api/v1/workshops/'+me.workshop.id;
  const d=await (await page.request.get(site+'/workspace',{headers})).json();
  assert.equal(d.products.length,0);
  const category=name=>d.productCategories.find(n=>n.name===name)?.id;
  let revision=d.revision;
  async function write(kind,values){
    const r=await page.request.post(site+'/commands',{headers,data:{revision,nonce:randomUUID(),command:{kind,...values}}});
    assert.ok(r.ok(),await r.text());
    const data=await r.json();revision=data.revision;
    return data.id;
  }
  const samples=[
    ['P-0316','液压阀块','华辰液压','FK-210','6061 铝','液压阀块','HC-077'],
    ['P-0421','液压阀块','海川装备','FK-210','45 钢','液压阀块','HC-078'],
    ['P-0289','传动轴','海川装备','CD-024','40Cr','传动轴','CS-117'],
    ['P-0501','模具底板','恒远模具','MB-102','P20','模具板','HY-312'],
    ['P-0193','定位法兰','华辰液压','FL-080','45 钢','法兰','FL-240'],
    ['P-0128','泵体外壳','海川装备','BT-037','HT250','壳体','BT-770'],
    ['P-0524','夹紧座','恒远模具','JZ-014','45 钢',null,'HY-521'],
    ['P-1030','精密轴套','江北传动','ZT-07','40Cr','轴套','JL-32'],
    ['P-1041','输出轴','江北传动','SC-17','40Cr','阶梯轴','JL-34'],
    ['P-1054','轴承支架','华辰液压','ZJ-038','Q235','支架','HC-048'],
    ...Array.from({length:12},(_,i)=>['P-2'+(100+i),'定位板 '+(i+1),'配套客户 '+String(i+1).padStart(2,'0'),'DWG-'+(100+i),'Q235','连接板','PZ-'+i]),
    ['P-9999','已停用旧件','华辰液压','OLD-09','45 钢','法兰','STOP'],
  ];
  for(const [code,name,customer,drawingNo,material,group,partNo] of samples){
    const productId=await write('product.save',{code,name,customer,drawingNo,material,partNo,categoryId:category(group)||null,
      active:code!=='P-9999',tags:code==='P-0316'?['试制件','小批量']:[]});
    if(!['P-0316','P-0421','P-0289','P-0193','P-0128'].includes(code))continue;
    const release=async(version,drawing,publish=true)=>{
      const id=await write('version.save',{version,drawing,productId,operations:[{name:code==='P-0289'?'车削':'精铣',stationId:d.stations[0].id}]});
      for(const action of publish?['submit','approve','publish']:['submit'])await write('version.decide',{id,action});
    };
    if(code==='P-0316'){await release('V3','B');await release('V4','C',false);}
    else await release('V1','A');
  }
}
export async function checkProducts({page,q,view,click,fill,edit,snap,secret}){
  page.setDefaultTimeout(11500);
  const ready=()=>q('.pc-results[aria-busy=false]').waitFor();
  const row=code=>q('.pc-rows tbody tr').filter({hasText:code});
  const card=code=>q('.pc-cards article').filter({hasText:code});
  const activeView=()=>q('.lp-view-switch [aria-pressed=true]').getAttribute('data-id');
  const show=async id=>{
    await click('product-style','main',id);
    await ready();
    assert.equal(await activeView(),id);
  };
  const node=name=>q('.pc-tree [data-do=pc-node]').filter({hasText:name}).first();
  const change=async (key,value)=>{await q('.pc-list [data-pc-filter='+key+']').selectOption(value);await ready();};
  const search=async (words,code)=>{
    await q('.pc-list [data-pc-query]').fill(words);
    await page.waitForResponse(r=>r.url().includes('/product-catalog?')&&new URL(r.url()).searchParams.get('q')===words&&r.ok());
    await ready();await row(code).waitFor();
  };
  const clear=async()=>{await click('pc-clear','.pc-list');await ready();};
  const fit=async (name,width,height)=>{
    await page.setViewportSize({width,height});await page.evaluate(()=>document.fonts.ready);
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('.fx-main,.fx-fields,.pc-page,.pc-layout,.pc-list,.pc-directory,.pc-toolbar,.lp-view-switch,.pc-rows,.pc-filters,.pc-picker,.pc-picker section,.pc-pick-row,.pc-cards,.pc-results,.fx-drawer')]
      .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+3).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
    await snap('catalog-'+name);assert.deepEqual(overflow,[],name+' has horizontal overflow');
  };
  await fill({password:secret,repeat:secret});await q('.fx-login [type=submit]').click();
  await click('station.template');await edit({});
  await view('products');await ready();
  await q('.pc-list').getByText('还没有产品').waitFor();
  assert.equal(await activeView(),'cards');
  await seed(page);
  await page.reload();await view('products');await ready();
  assert.equal(await activeView(),'cards');
  await card('P-0128').waitFor();
  await show('cards');
  await fit('default',1440,900);
  // Adaptive pagination can replace the initial rows during a reload. Query
  // and measure the currently attached pane in the same browser task.
  const grip=q('.pc-divider'),treeWidth=()=>page.evaluate(()=>document.querySelector('.pc-directory').offsetWidth);
  const automatic=await treeWidth();
  await grip.press('ArrowLeft');
  assert.equal(await treeWidth(),automatic-8);
  await page.reload();await view('products');await ready();
  assert.equal(await treeWidth(),automatic-8,'remember the user-selected directory width');
  await grip.press('Enter');
  assert.equal(await treeWidth(),automatic);
  await show('table');
  await q('.pc-list [data-list-size]').selectOption('20');await ready();
  assert.equal(await q('.pc-rows tbody tr').count(),20);
  await row('P-0316').getByText('图 B · V3').waitFor();
  await row('P-0316').getByText('V4 待审核').waitFor();
  await fit('library',1440,900);
  await click('theme');await fit('dark',1280,800);await click('theme');
  await fit('medium',960,720);await fit('phone',390,844);await fit('small',320,640);
  await show('cards');await card('P-0128').waitFor();
  await fit('cards-small',320,640);
  await show('table');
  await q('.lp-compact summary').click();
  await click('pc-more');await fit('short',1366,590);
  assert.ok(await q('.pc-results').evaluate(el=>el.clientHeight>150));
  await click('pc-more');
  await page.setViewportSize({width:1440,height:900});
  const scrollTop=()=>q('.pc-results').evaluate(el=>el.scrollTop);
  await row('P-2106').scrollIntoViewIfNeeded();
  const previous=await scrollTop();assert.ok(previous>100);
  await row('P-2106').click();await q('.fx-drawer').getByText('PZ-6').waitFor();
  await q('.pc-directory').waitFor();
  const withDrawer=await scrollTop();
  await click('open-book','','product');await click('book-close');
  await q('.pc-directory').waitFor();
  const afterBook=await scrollTop();await click('close','.fx-drawer');
  const afterClose=await scrollTop();
  assert.ok(Math.abs(afterClose-previous)<5,'list position changed '+JSON.stringify({previous,withDrawer,afterBook,afterClose}));
  await click('pc-mode','','customer');
  const tree=q('.pc-tree');
  const top=await tree.evaluate(el=>{el.scrollTop=150;return el.scrollTop;});
  assert.ok(top>0);
  await row('P-2106').click();await q('.fx-drawer').getByText('PZ-6').waitFor();
  assert.equal(await tree.evaluate(el=>el.scrollTop),top);
  await click('pc-mode','','category');
  await click('pc-mode','','customer');
  assert.equal(await tree.evaluate(el=>el.scrollTop),top);
  assert.ok(await q('.fx-drawer').isVisible());
  await click('pc-collapse');
  await click('close','.fx-drawer');
  assert.equal(await q('[data-do=pc-collapse]').getAttribute('aria-expanded'),'false');
  await click('pc-collapse');
  assert.equal(await tree.evaluate(el=>el.scrollTop),top);
  await q('[data-pc-dir-filter]').fill('配套客户 10');
  assert.equal(await q('.pc-tree [data-do=pc-node]').count(),1);
  await node('配套客户 10').click();await ready();await row('P-2109').waitFor();
  assert.equal(await scrollTop(),0);
  await clear();await click('pc-mode','','category');
  await node('箱体类零件').click();await ready();
  assert.equal(await q('.pc-rows tbody tr').count(),3);
  await click('pc-mode','','customer');await node('华辰液压').click();await ready();
  assert.equal(await q('.pc-rows tbody tr').count(),1);
  await row('P-0316').waitFor();await fit('customer',1440,900);
  await row('P-0316').locator('input').check();
  const requests=[];
  const trackCatalog=request=>{if(request.url().includes('/product-catalog?'))requests.push(request.url());};
  page.on('request',trackCatalog);
  await show('cards');
  assert.equal(await q('.pc-cards article').count(),1);
  assert.ok(await card('P-0316').locator('input').isChecked());
  await show('table');
  assert.ok(await row('P-0316').locator('input').isChecked());
  page.off('request',trackCatalog);
  assert.deepEqual(requests,[],'changing view should not reload a complete filtered page');
  await click('pc-deselect');
  await click('pc-collapse');await q('.pc-list [data-pc-filter=customer]').waitFor();
  await clear();await click('pc-collapse');await click('pc-mode','','category');
  await click('pc-more');await change('operation','精铣');await change('tag','试制件');
  assert.equal(await q('.pc-rows tbody tr').count(),1);
  await change('state','ready');await row('P-0316').waitFor();
  await clear();await search('fk210 海川','P-0421');
  assert.equal(await q('.pc-rows tbody tr').count(),1);
  await search('HC077','P-0316');await show('cards');
  assert.equal(await q('.pc-list [data-pc-query]').inputValue(),'HC077');
  assert.equal(await q('.pc-cards article').count(),1);
  await card('P-0316').getByText('试制件').waitFor();await clear();
  await q('.pc-cards article').first().waitFor();await fit('cards',1440,900);
  await show('table');await row('P-0316').locator('[data-do=pc-star]').click();
  await row('P-0316').locator('.pc-star[aria-pressed=true]').waitFor();
  await click('pc-view','','favorite');await ready();
  assert.equal(await q('.pc-rows tbody tr').count(),1);
  await row('P-0316').click();await q('.fx-drawer').getByText('HC-077').waitFor();
  await q('.fx-drawer').getByText('图纸 B · 工艺 V3').waitFor();
  await q('.fx-drawer .pa-pending').filter({hasText:'V4'}).getByText('待审核').waitFor();
  await fit('detail',1440,900);
  await click('open-book','','product');await q('.pa-meta summary').click();await click('product.copy');
  assert.match(await q('[name=categoryId] option:checked').innerText(),/液压阀块/);
  assert.equal(await q('.fx-modal [name=customer]').inputValue(),'');
  await edit({code:'P-3100',name:'液压阀块改型',customer:'新锐机械',drawingNo:'FK-3100',tags:'试制件、首单'});
  await q('.pa-meta[open]').waitFor();
  await q('.pc-relative').filter({hasText:'P-0316'}).waitFor();
  assert.equal(await q('.pc-relative').count(),2);
  await fit('family',1440,900);
  await click('book-close');await click('close','.fx-drawer');await clear();
  await click('pc-view','','recent');await ready();await row('P-3100').waitFor();await clear();
  await click('pc-manage');await q('.pc-manager').waitFor();await fit('categories',1440,900);
  assert.ok(await q('[data-pc-manager-filter]').evaluate(el=>el.offsetHeight>=38&&el.offsetWidth>500));
  await q('[data-pc-manager-filter]').fill('液压阀块');await q('[data-pc-manager-filter]').press('Enter');
  assert.equal(await q('.pc-manager>div:visible').count(),1);
  await q('.pc-manager').getByText('箱体类零件 / 液压阀块').waitFor();
  await q('.fx-modal [type=submit]').click();await edit({name:'专用零件'});await ready();
  await click('pc-manage');
  await q('.pc-manager>div').filter({hasText:'专用零件'}).locator('[data-do="category.save"]').first().click();
  await edit({name:'限位板'});await ready();
  await clear();await change('size','10');
  await row('P-0524').locator('input').check();
  await click('pc-page','.pc-pagination','2');await ready();
  await q('.pc-rows tbody tr').first().locator('input').check();
  await q('.pc-selection').getByText('已选 2 个产品').waitFor();
  await click('product.classify');await q('.fx-modal [data-pc-choice] input').fill('限位');
  await q('.fx-modal [data-pc-choice] input').press('Enter');
  assert.match(await q('[name=categoryId] option:checked').innerText(),/限位板/);
  await q('.fx-modal [name=batchConfirm]').check();
  await edit({categoryId:'专用零件 / 限位板'});await ready();
  await row('P-0524').waitFor();assert.equal(await q('.pc-rows tbody tr').count(),2);
  await click('pc-manage');await q('.pc-manager>div').filter({hasText:'限位板'}).locator('[data-do="category.save"]').last().click();
  await edit({name:'限位连接板'});await ready();
  await row('P-0524').getByText('限位连接板').waitFor();
  await click('product.save');
  assert.match(await q('[name=categoryId] option:checked').innerText(),/限位连接板/);
  await fit('new-product',1440,900);
  await click('cancel','.fx-modal');await clear();
  await page.reload();await view('products');await ready();
  assert.equal(await activeView(),'cards');
  await click('pc-view','','favorite');await ready();await card('P-0316').waitFor();
  await click('quick');await q('.fx-quick input').fill('PZ-11');
  await q('.fx-quick [role=option]').filter({hasText:'P-2111'}).click();
  await q('.fx-drawer').getByText('PZ-11').waitFor();
  await view('orders');await click('order.create');
  await fill({number:'SO-CAT-01',customer:'海川装备',due:'2027-12-10',quantity:6});
  assert.equal(await q('.fx-modal [name=product]').inputValue(),'');
  await click('pick-product');
  await q('.pc-pick-row').first().waitFor();
  assert.match(await q('.pc-pick-row').first().innerText(),/海川装备/);
  await fit('picker',1440,900);await fit('picker-mobile',390,844);
  await page.setViewportSize({width:1440,height:900});
  await q('.pc-picker [data-pc-filter=view]').selectOption('favorite');
  await q('.pc-pick-row').filter({hasText:'P-0316'}).waitFor();
  assert.equal(await q('.pc-pick-row').count(),1);
  await click('pc-clear','.pc-picker');await q('.pc-pick-row').first().waitFor();
  assert.equal(await q('.pc-picker [data-pc-filter=view]').inputValue(),'all');
  await q('.pc-picker [data-pc-query]').fill('FK-210');
  await q('.pc-pick-row').filter({hasText:'P-0421'}).waitFor();
  assert.equal(await q('.pc-pick-row').count(),2);
  await q('.pc-picker [data-only]').check();
  await q('.pc-pick-row').first().waitFor();assert.equal(await q('.pc-pick-row').count(),1);
  await q('.pc-pick-row').first().click();
  await q('.fx-modal .pc-open-picker').getByText(/海川装备/).waitFor();
  const first=await q('.fx-modal [name=product]').inputValue();assert.ok(first);
  await click('pick-product');await q('.pc-picker [data-pc-query]').fill('OLD-09');
  await q('.pc-picker').getByText(/没有匹配的启用产品/).waitFor();
  await page.keyboard.press('Escape');await q('.pc-picker').waitFor({state:'hidden'});
  assert.equal(await q('.fx-modal [name=product]').inputValue(),first);
  await click('add-item');
  await q('.fx-modal [data-do=pick-product]').last().click();
  await q('.pc-picker [data-pc-query]').fill('HC-077');
  await q('.pc-pick-row').filter({hasText:'P-0316'}).click();
  await q('.pc-cross').getByText(/第 2 行/).waitFor();
  await q('.fx-modal [type=submit]').click();
  await q('.fx-modal [role=alert]').getByText(/请核对客户/).waitFor();
  await q('.pc-cross input').check();
  await fill({customer:'华辰液压'});assert.equal(await q('.pc-cross input').isChecked(),false);
  await fill({customer:'海川装备'});await q('.pc-cross input').check();
  await fit('order',1440,960);
  await q('[data-save-draft]').click();await q('.fx-toast').getByText(/已暂存/).waitFor();
  await page.reload();await view('orders');await click('open-book','','drafts');
  await q('[data-do="order.create"][data-extra=draft]').click();
  assert.equal(await q('.pc-choice').count(),2);assert.equal(await q('.pc-line [name=product]').first().inputValue(),first);
  await q('.pc-cross input').check();await edit({});
  await q('.fx-drawer').getByText(/SO-CAT-01/).first().waitFor();
}
