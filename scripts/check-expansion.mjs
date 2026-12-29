// Private training database and ephemeral protocol ports. Never attach to a running installation.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {access,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {labPorts} from './check-mdc.mjs';

export async function prepareExpansion({base,cwd,python,temp,env}){
  const database=resolve(temp,'primary/minimom.sqlite3'),directory=resolve(temp,'primary/mdc');
  assert.equal(env.MINIMOM_DATABASE_URL,'sqlite+aiosqlite:///'+database);
  const extend=()=>execFileSync(python,['-m','examples.experience.expand','--database',database,'--directory',directory],
    {cwd,env,encoding:'utf8'});
  assert.match(extend(),/10 active machines/);
  assert.match(extend(),/Already expanded/);
  // MTConnect requires the optional native agent. Keep the nine OPC UA checks portable.
  const agent=env.MINIMOM_AGENT_BIN&&resolve(env.MINIMOM_AGENT_BIN);
  const [mt,shdr,...ua]=await labPorts(11);
  const sourceFile=resolve(directory,'sources.json');
  const sites=JSON.parse(await readFile(sourceFile,'utf8'));
  assert.equal(sites.filter(s=>s.protocol==='opcua').length,ua.length);
  assert.deepEqual(sites.filter(s=>s.protocol==='mtconnect').map(s=>s.name),['VMC-02']);
  for(const site of sites){
    assert.ok(site.simulated);
    site.endpoint=site.protocol==='opcua'?`opc.tcp://127.0.0.1:${ua.pop()}/minimom/`:`http://127.0.0.1:${mt}`;
  }
  await writeFile(sourceFile,JSON.stringify(sites));
  const names=sites.filter(s=>agent||s.protocol==='opcua').map(s=>s.name);
  let bridge;
  if(agent){
    await access(agent);
    const folder=resolve(directory,'mtconnect'),file=resolve(folder,'agent.cfg');
    const template=await readFile(file,'utf8');
    assert.match(template,/Port = 5062/);assert.match(template,/Port = 7872/);
    await writeFile(file,template.replace('Port = 5062','Port = '+mt).replace('Port = 7872','Port = '+shdr));
    bridge=spawn(agent,['run','agent.cfg'],{cwd:folder,env,stdio:['ignore','ignore','inherit']});
    await once(bridge,'spawn');
  }
  const simulated=spawn(python,['-c',`
import asyncio,sys
from pathlib import Path
from minimom.mdc import simulator, collector
from minimom.mdc.profiles import registry

async def check(directory, origin):
    sites = {k:s for k,s in registry(directory).items() if s.name in sys.argv[4:]}
    async with asyncio.TaskGroup() as group:
        group.create_task(simulator.run(sites,directory,int(sys.argv[3])))
        await asyncio.sleep(3)
        group.create_task(collector.run(sites,directory,origin))

asyncio.run(check(Path(sys.argv[1]),sys.argv[2]))
`,directory,base,String(shdr),...names],{cwd,env,stdio:['ignore','ignore','pipe']});
  let log='';
  simulated.stderr.on('data',chunk=>{log=(log+chunk).slice(-760);});
  return {
    async close(){
      for(const child of [simulated,bridge]){
        if(child&&child.exitCode===null&&!child.signalCode){
          const done=once(child,'exit');child.kill();await done;
        }
      }
    },
    async check({page,q,view,click,fill,snap,secret}){
      await fill({login:'admin',password:secret});await q('.fx-login [type=submit]').click();
      await q('[data-do=account]').waitFor();
      const get=async path=>{
        const res=await page.request.get(base+'/api/v1/workshops/main/'+path);
        assert.equal(res.status(),200,path);return res.json();
      };
      const data=await get('workspace');
      assert.equal(data.stations.filter(s=>s.active).length,12);
      const retired=data.stations.find(s=>s.code==='VMC-04');
      assert.equal(retired.active,false);
      assert.equal(data.channels.length,10);
      assert.ok(!data.channels.some(c=>c.stationId===retired.id));
      const finished=data.tasks.filter(t=>t.stationId===retired.id);
      assert.equal(finished.length,3);
      assert.ok(finished.every(t=>t.state==='completed'&&t.version==='A.1'));
      const bottom=data.tasks.find(t=>t.batchNo==='MO-1036-01'&&t.step===1);
      assert.deepEqual([bottom.stationCode,bottom.version,bottom.done,bottom.quantity,bottom.state],
        ['VMC-01','A.2',15,24,'blocked']);
      assert.equal(bottom.uses.length,1);
      const slots=data.tasks.filter(t=>t.orderNo==='SO-1025'||t.orderNo==='SO-1038')
        .filter(t=>t.step===2&&t.state!=='completed');
      assert.deepEqual(slots.map(t=>t.quantity).sort((a,b)=>a-b),[1,2,20]);
      assert.ok(slots.every(t=>t.stationCode==='VMC-03'&&t.version==='A.2'));
      for(const task of [bottom,...slots]){
        assert.ok(task.files.some(f=>f.kind==='program'&&f.version==='A.2'));
        assert.ok(task.files.some(f=>f.kind==='route'&&f.version==='A.2'));
        assert.ok(task.files.some(f=>f.kind==='drawing'&&f.version==='A'));
      }
      assert.equal(data.layouts.length,2);
      for(const plan of data.layouts){
        assert.equal(plan.fixtures.length,10);
        assert.equal(plan.stations.length,6);
        assert.ok(!plan.stations.some(s=>s.id===retired.id));
        const rows=new Set(plan.stations.map(s=>s.z));
        assert.equal(rows.size,3);
        assert.ok(plan.stations.every(s=>s.placed&&s.angle===0));
        for(const z of rows){
          assert.deepEqual(plan.stations.filter(s=>s.z===z).map(s=>s.x).sort((a,b)=>a-b),[-6.2,6.2]);
        }
        for(const item of [...plan.stations,...plan.fixtures]){
          const model=data.sceneModels.find(m=>m.id===item.modelId);
          const span=item.angle===0?model.width:model.depth;
          assert.ok(Math.abs(item.x)-span/2>=2.2,'Keep the full centre aisle clear');
        }
      }
      assert.equal(data.orders.length,39); // SO-1005 is in the cancelled archive.
      assert.deepEqual(data.cancelledOrders.map(o=>o.orderNo),['SO-1005']);
      assert.equal(data.orders.filter(o=>Number(o.orderNo.slice(3))>=1022).length,19);
      assert.equal(data.productCatalog.active,18);
      for(const [code,name] of [['TC-03','斜床身数控车床'],['TC-04','宽体数控车床']]){
        const id=data.stations.find(s=>s.code===code).id;
        const pose=data.layouts.flatMap(p=>p.stations).find(s=>s.id===id);
        const model=data.sceneModels.find(m=>m.id===pose.modelId);
        assert.ok(model.custom&&model.name.includes(name)&&model.width>=3.5);
      }
      const ids=names.map(name=>data.stations.find(s=>s.code===name).id);
      const channels=async()=> (await get('devices')).stations.filter(s=>ids.includes(s.id));
      for(let i=0;;i++){
        const live=await channels();
        if(live.length===names.length&&live.every(s=>s.quality==='valid'&&s.readings?.rpm!=null&&s.readings.mode))break;
        if(simulated.exitCode!==null||(bridge&&bridge.exitCode!==null)||i>90)throw Error(`Expected ${names.length} active streams. `+log);
        await delay(500);
      }
      console.log('Live protocol streams:',names.length,'(MTConnect '+(agent?'included':'skipped')+')');
      const start=await channels();
      const text=(sel,content)=>q(sel).filter({hasText:content}).first().waitFor();
      const tab=id=>clickMonitor('tab',id);
      const clickMonitor=(what,id)=>q(`#monitor [data-action="monitor-${what}"][data-id="${id}"]:visible`).first().click();
      const fit=async(width,height)=>{
        await page.setViewportSize({width,height});await delay(220);
        for(const sel of ['#monitor-bottom-content','.mw-plan','.mw-event','.mw-service','.fx-device-record']){
          assert.equal(await q(sel+':visible').evaluateAll(ns=>ns.filter(n=>n.scrollWidth>n.clientWidth+2).length),0,sel);
        }
      };
      const open=async(name,code,tag)=>{
        if(!await q('[data-do=work-area]:visible').count())await q('nav [data-do=view]').first().click();
        await fit(1914,982);
        await click('work-area');await q('#area-list [data-do=scope]').filter({hasText:name}).click();
        await text('.workshop-info .fx-scope',name);
        if(agent||tag==='turning')await text('.mc-shop b','5 / 5 数据有效');
        const count=6;
        const tags=q('.machine-tag:visible');
        await tags.nth(count-1).waitFor();
        if(tag==='turning')await q('.machine-tag[data-appearance="glb"]:visible').nth(1).waitFor();
        await delay(1500);await snap('arranged-'+tag);
        assert.equal(await tags.count(),count);
        assert.equal(await tags.filter({hasText:'VMC-04'}).count(),0);
        await click('camera','','top');await delay(1000);
        assert.equal(await tags.count(),count);
        await snap('arranged-'+tag+'-top');
        await click('camera','','angle');
        await fit(1440,900);
        const equipment=q('.workshop-info [data-do=locate]').filter({hasText:code});
        if(!await equipment.isVisible())await q('.workshop-info summary').click();
        await equipment.waitFor();await delay(1350);await snap('expanded-'+tag);
        await equipment.click();await click('monitor','.fx-drawer');
        await q('.eq-model canvas').waitFor({timeout:30000});
        if(tag==='turning'){
          const choose=q('[data-eq-station]');
          for(const [key,name] of [['TC-03','斜床身数控车床'],['TC-04','宽体数控车床']]){
            if(key!==code)await choose.selectOption(data.stations.find(s=>s.code===key).id);
            await text('.eq-model-tag',name);
            await q('#monitor [data-action="monitor-part"][data-id="panel"]:enabled').first().waitFor();
            await delay(550);await snap('arranged-'+key);
          }
          await choose.selectOption(data.stations.find(s=>s.code===code).id);
          await text('.eq-model-tag','斜床身数控车床');
        }
        await clickMonitor('view','analysis');
      };
      await open('精密车削车间','TC-03','turning');
      await tab('program');await text('.fx-device-record','回传一致');
      await text('#monitor-bottom-content','O01031');await snap('expanded-matched');
      await tab('tools');await text('.mw-service','已更换粗车刀片');
      await click('return-workshop','.eq-page');
      await open('数控铣削车间','VMC-05','milling');
      await tab('program');await text('.fx-device-record','回传有差异');
      await text('#monitor-bottom-content','已人工回传');
      await text('#monitor-bottom-content','1 份待复核');
      await snap('expanded-review');await fit(390,844);await snap('expanded-review-mobile');
      await fit(1440,900);await tab('events');await text('.mw-event','崩刃');
      await snap('expanded-pending');
      await click('eq-filter','.eq-page','quality');
      await text('.eq-event','刀片');await text('.eq-event','QC-02');
      await q('.mw-readings summary').first().click();
      await q('.mw-readings .fx-result:visible').first().waitFor();
      await snap('expanded-quality');
      await click('eq-scope','.eq-page','batch');
      assert.equal(await q('.eq-event').filter({hasNotText:'MO-1037'}).count(),0);
      assert.equal(await q('.mw-readings').count(),0);
      await tab('tools');await text('.mw-plan','今日到期');
      await text('.mw-service','液位传感器');await snap('expanded-tools');
      await click('theme');await fit(390,844);await snap('expanded-tools-mobile');
      await fit(1440,900);await click('theme');
      const station=q('[data-eq-station]');
      await station.selectOption(await station.locator('option').filter({hasText:'VMC-06'}).getAttribute('value'));
      await tab('events');await click('eq-filter','.eq-page','quality');
      await click('eq-scope','.eq-page','station');
      await text('.eq-event[data-kind=rework]','MO-1025');
      await text('.eq-event[data-kind=scrap]','MO-1025');
      await text('.mw-record-summary','2 项超差');
      await q('.eq-event[data-kind=rework] .mw-readings summary').first().click();
      await text('.eq-event[data-kind=rework] .mw-readings .fx-result:visible','超差');
      await fit(390,844);await snap('expanded-rework-mobile');
      await fit(2552,1308);
      await view('resources');
      await q('[data-do=resource-style][data-id=cards][aria-pressed=true]').waitFor();
      const specs=q('main .rs-spec-card');
      const pageSize=q('main [data-list-size]');
      await specs.nth(14).waitFor();
      assert.equal(await pageSize.inputValue(),'auto');
      assert.equal(await specs.count(),15);
      assert.ok(await specs.last().evaluate(el=>{
        const box=el.closest('.lp-window');
        return el.getBoundingClientRect().bottom<=box.getBoundingClientRect().bottom+1&&box.scrollHeight<=box.clientHeight+1;
      }));
      await snap('expanded-resource-default');
      // Keep all cards mounted while opening the drawer to detect even one empty frame.
      await pageSize.selectOption('20');
      await specs.nth(19).waitFor();
      assert.equal(await specs.count(),20);
      const models='main [data-card-model] canvas.rs-thumb';
      await q(models).nth(3).waitFor();
      // Check each grid replacement before the next paint. Waiting for the canvases
      // after a click would miss the single frame where the fallback icons flashed.
      const checkPreviews=await page.evaluateHandle(sel=>{
        const ids=()=>Array.from(document.querySelectorAll(sel),c=>c.parentElement.dataset.cardModel);
        const expected=ids(),gaps=[];
        const observer=new MutationObserver(()=>{
          const visible=new Set(ids());
          for(const id of expected)if(!visible.has(id))gaps.push(id);
        });
        observer.observe(document.querySelector('main'),{childList:true});
        return ()=>{observer.disconnect();return gaps;};
      },models);
      const inspected=specs.nth(3);
      await inspected.click();
      await q('.fx-drawer').waitFor();
      await click('close','.fx-drawer');
      assert.deepEqual(await checkPreviews.evaluate(stop=>stop()),[],'Cached machine thumbnails disappeared during redraw');
      await checkPreviews.dispose();
      await page.mouse.move(5,5);
      assert.ok(await inspected.evaluate(el=>el.classList.contains('lp-last')&&getComputedStyle(el).boxShadow==='none'));
      assert.ok(await specs.last().evaluate(el=>{
        const card=el.getBoundingClientRect(),edge=el.closest('.lp-window').getBoundingClientRect().bottom;
        return card.top<edge&&card.bottom>edge;
      }));
      await snap('expanded-resource-fixed');
      await specs.last().scrollIntoViewIfNeeded();
      assert.ok(await specs.last().evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.lp-window').getBoundingClientRect().bottom+1));
      await pageSize.selectOption('auto');
      // Keep 8 machine cards on page one to exercise all 4 company models on page two.
      await fit(1600,960);
      await click('list-filter','main','machine');
      await q('.rs-spec-card img').first().waitFor();await delay(600);await snap('expanded-resources');
      assert.equal(await specs.count(),8);
      await q('main [data-list-move="1"]').click();
      await page.waitForFunction(sel=>document.querySelectorAll(sel).length===4,models);
      assert.ok(await q(models).evaluateAll(items=>items.every(canvas=>{
        const rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
        return rgba.some((x,i)=>i%4===3&&x>0);
      })));
      await snap('expanded-company-models');
      await click('resource-style','main','table');
      assert.equal(await q(models).count(),0);
      // The two shops share three facility designs. Placements are counted per
      // visible instance, without changing the 42 inventory specifications.
      await fit(1960,960);
      await click('list-filter','main','facilities');
      const facilities=q('main .rs-models tbody tr');
      await facilities.nth(2).waitFor();
      assert.equal(await facilities.count(),3);
      assert.match(await q('main .fx-heading').innerText(),/3 款辅助设施 · 20 处布局引用 · 不计入库存/);
      assert.equal(await q('main .lp-chips [data-id=""] b').innerText(),'42');
      await click('resource-style','main','cards');
      const cart=specs.filter({hasText:'SYS-CART'});
      assert.match(await cart.innerText(),/2 个车间 · 4 处布局引用/);
      await cart.click();await q('.fx-drawer').waitFor();await page.mouse.move(4,5);await delay(300);
      await snap('expanded-facilities-cards');
      await click('resource-style','main','table');await page.mouse.move(4,5);await delay(280);
      assert.match(await q('main .rs-models tr[data-selected=true]').innerText(),/SYS-CART/);
      await snap('expanded-facilities-table');
      await click('close','.fx-drawer');
      await fit(2552,1308);await click('resource-style','main','cards');
      await q('main [data-search]').fill('SYS-CART');
      assert.equal(await specs.count(),1);
      assert.equal(await q(models).count(),0);
      await q('main [data-search]').fill('');
      await click('list-filter','main','machine');
      // Switching back restores the small-screen page before the next grid measurement.
      await specs.nth(11).waitFor();
      assert.equal(await specs.count(),12);
      const end=await channels();
      assert.ok(start.every(a=>end.some(b=>a.id===b.id&&b.capturedAt>a.capturedAt)));
      // The expanded catalog fits two complete rows in five columns.
      await fit(2552,1308);
      await view('products');
      const cards=q('main .pc-cards article');
      await cards.nth(9).waitFor();
      assert.equal(await cards.count(),10);
      assert.equal(await q('main [data-list-size]').inputValue(),'auto');
      const firstPage=await cards.evaluateAll(items=>items.map(el=>el.dataset.id));
      const firstWidth=(await cards.first().boundingBox()).width;
      assert.ok(firstWidth>=400&&firstWidth<=480);
      await q('main [data-list-move="1"]').click();
      await page.waitForFunction(()=>document.querySelectorAll('.pc-results[aria-busy=false] .pc-cards article').length===8);
      assert.equal((await cards.first().boundingBox()).width,firstWidth);
      assert.equal(new Set([...firstPage,...await cards.evaluateAll(items=>items.map(el=>el.dataset.id))]).size,18);
      assert.ok(await q('main [data-list-move="1"]').isDisabled());
      await q('main [data-list-move="-1"]').click();
      await cards.nth(9).waitFor();
      const viewed=cards.filter({hasText:'F-302'});
      await viewed.click();
      await q('.fx-drawer .pc-cover img').waitFor();
      await click('close','.fx-drawer');
      await page.mouse.move(5,5);
      assert.ok(await viewed.evaluate(el=>el.classList.contains('lp-last')&&getComputedStyle(el).boxShadow==='none'));
      const window=q('main .pc-results');
      const positions=()=>page.evaluate(()=>['.pc-directory','.pc-filters','.fx-page-nav'].map(s=>document.querySelector(s).getBoundingClientRect().top));
      const fixed=await positions();
      const layout=await window.evaluate(el=>{
        const items=[...el.querySelectorAll('article')],top=items[0].offsetTop;
        const bottom=el.getBoundingClientRect().bottom,last=items.at(-1).getBoundingClientRect();
        return [items.filter(item=>item.offsetTop===top).length,last.top<bottom,last.bottom>bottom];
      });
      assert.deepEqual(layout,[5,true,false]);
      await snap('product-rows-auto');
      await pageSize.selectOption('20');
      await cards.nth(17).waitFor();
      await snap('product-rows-top');
      await window.hover();await page.mouse.wheel(0,1600);
      await page.waitForFunction(()=>{
        const box=document.querySelector('.pc-results');
        return box.scrollTop>0&&box.scrollTop+box.clientHeight>=box.scrollHeight-1;
      });
      assert.deepEqual(await positions(),fixed);
      assert.ok(await cards.last().evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.pc-results').getBoundingClientRect().bottom+1));
      await snap('product-rows-bottom');
    }
  };
}
