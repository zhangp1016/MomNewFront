// Disposable loopback factory, actual authorization, data ingestion and projection. No production service.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function checkWallboard({page,q,click,fill,edit,base,snap,secret,temp}){
  const path='/api/v1/workshops/main';
  const keys=JSON.parse(await readFile(join(temp,'primary/mdc/credentials.json'),'utf-8'));
  assert.equal(Object.keys(keys).length,5);
  // Commission 10 minutes of real fixture observations, including gaps and short alarms.
  const end=Math.floor(Date.now()/10000)*10000;
  const history=i=>Array.from({length:60},(_,j)=>{
    const state=(i===4&&j>=55||i===2&&j===17)?'alarm':i===2&&j>46?'idle':(j+i*5)%(15+i)<(3+i)?'idle':'running';
    const rpm=state==='running'?Math.round([1840,1420,2260,3580,2490][i]*(1+Math.sin(j+i)*.08)):0;
    return {seq:j+1,capturedAt:new Date(end-(60-j)*10000+2000).toISOString(),state,rpm};
  }).filter((_,j)=>i!==1||j<28||j>33);
  const tick=async(seq,only)=>{
    for(const [i,[channelId,key]] of Object.entries(keys).entries()){
      if(only!=null&&only!==i)continue;
      const sample={seq:100+seq,capturedAt:new Date().toISOString(),state:['running','running','idle','running','alarm'][i],
        rpm:[1840+seq,1420,0,3580,0][i],program:'PRIVATE-NC'};
      const res=await fetch(base+'/api/v1/device-observations',{method:'POST',
        headers:{Origin:base,'Content-Type':'application/json',Authorization:'Bearer '+key},
        body:JSON.stringify({channelId,samples:seq===1?[...history(i),sample]:[sample]})});
      assert.equal(res.status,200);
    }
  };
  await fill({login:'admin',password:secret});
  await q('.fx-login [type=submit]').click();
  await q('[data-do=account]').waitFor();
  const board=q('[data-do=production-board]');
  assert.equal(await board.count(),1);
  const get=async url=>{
    const res=await page.request.get(base+url);
    assert.equal(res.status(),200);
    return res.json();
  };
  const previous=await get(path+'/workspace');
  assert.equal(previous.resources.filter(s=>s.code.startsWith('PCT-')&&s.appearanceId).length,4);
  const reads=[];
  page.on('request',r=>{if(r.url().includes('/api/'))reads.push([r.method(),new URL(r.url()).pathname]);});
  await tick(1);
  await snap('wb-entry');
  const response=page.waitForResponse(r=>r.url().endsWith('/wallboard'));
  await board.click();
  const reply=await response;
  assert.equal(reply.status(),200);
  const projection=await reply.json();
  assert.equal(projection.stations.length,7);
  assert.equal(projection.delivery.open,previous.orders.filter(o=>!o.deliveredOn&&o.stage!=='delivered').length);
  assert.equal(projection.output.at(-1).reported-projection.output.at(-1).corrected,539);
  for(const field of ['customer','operator','program','PRIVATE-NC','SO-10','fileId','assetId','password'])
    assert(!JSON.stringify(projection).includes(field),field);
  await q('.wb-row').nth(6).waitFor();
  assert.equal(await q('.wb-source').innerText(),'模拟采集');
  // A multi-resolution screenshot pass can outlast the test channel's freshness window.
  // Assert the live percentage on the initial projection, before capturing the eight sizes.
  assert.equal(await q('.wb-ring b').first().innerText(),'60%');
  await page.evaluate(()=>document.fonts.ready);
  const fits=async(w,h)=>{
    await page.setViewportSize({width:w,height:h});
    await page.waitForTimeout(140);
    await snap('wb-'+w);
    const sizes=await page.evaluate(()=>Array.from(document.querySelectorAll('.wb,.wb-kpis,.wb-pane,.wb-devices,.wb-issues,.wb-top,.wb-row,.wb-issue')).map(el=>({
      key:el.className,x:el.scrollWidth-el.clientWidth,y:el.scrollHeight-el.clientHeight
    })).filter(d=>d.x>2||d.y>2&&!(d.key.startsWith('wb')&&!d.key.includes('-')&&innerWidth<941)));
    assert.deepEqual(sizes,[],w+'x'+h+' '+JSON.stringify(sizes));
  };
  for(const [w,h] of [[1920,1080],[1366,768],[1280,720],[1024,640],[768,1024],[390,844],[3840,2160],[320,640]])await fits(w,h);
  await page.setViewportSize({width:1440,height:900});
  assert.equal(await q('.wb-sum').innerText(),'539 件次');
  assert.equal(await q('.wb-track').count(),5);
  assert.equal(await q('.wb-timeline svg path').count(),5);
  assert.ok((await q('.wb-timeline path').nth(1).getAttribute('d')).split('M').length>=3,'signal gap must break the line');
  assert(await q('.wb-track i.gray').count());
  assert(await q('.wb-track i.red').count());
  assert.equal(await q('.wb-phases>div').count(),5);
  await q('.wb-series [data-wall=days]').click();
  assert.equal(await q('.wb-day').last().locator('small').innerText(),'今天');
  await snap('wb-days');
  await q('[data-wall=shift]').click();
  await q('.wb-curve svg').waitFor();
  assert.equal(await q('.wb-sum').innerText(),'539 件次');
  await snap('wb-shift');
  await q('.wb-period select').selectOption('two');
  assert.match(await q('.wb-period b').innerText(),/08:00|20:00/);
  await q('.wb-period select').selectOption('three');
  assert.match(await q('.wb-period b').innerText(),/00:00|08:00|16:00/);
  await q('.wb-period select').selectOption('day');
  await q('.wb-series [data-wall=stations]').click();
  // A signal expiring while the cursor moves can legitimately reset the list to
  // the highest priority alert. Traverse one frozen set, then test live refresh.
  const pause=q('[data-wall=pause]');
  await pause.click();
  await q('.wb-status').filter({hasText:'已暂停'}).waitFor();
  const issuePage=q('[data-wall-page=issues] span');
  const [startPage,totalPages]=(await issuePage.innerText()).split(' / ').map(Number);
  assert.ok(totalPages>=2&&startPage>0&&startPage<=totalPages);
  let foundHandoff=false;
  for(let offset=0;offset<totalPages;offset++){
    const expected=(startPage-1+offset)%totalPages+1;
    assert.equal(await issuePage.innerText(),expected+' / '+totalPages);
    if(await q('.wb-issue').filter({hasText:'待接收'}).first().isVisible())foundHandoff=true;
    await q('[data-wall=issues-next]').click();
  }
  assert.ok(foundHandoff,'handoff must appear on an issue page');
  assert.equal(await issuePage.innerText(),startPage+' / '+totalPages);
  await q('[data-wall=issues-prev]').click();
  assert.equal(await issuePage.innerText(),(startPage===1?totalPages:startPage-1)+' / '+totalPages);
  const frame=await q('.wb-devices').innerText();
  await tick(2);
  await page.waitForResponse(r=>r.url().endsWith('/wallboard'));
  assert.equal(await q('.wb-devices').innerText(),frame);
  await tick(3);
  await pause.click();
  await q('.wb-speed').filter({hasText:'1,843'}).waitFor();
  assert(reads.every(([verb,url])=>verb==='GET'&&/\/(me|wallboard)$/.test(url)),JSON.stringify(reads));
  const scope=q('.wb-scope select');
  await scope.selectOption({index:1});
  await page.waitForFunction(()=>document.querySelectorAll('.wb-row').length===3);
  assert(!await q('.wb-kpis').innerText().then(t=>t.includes('订单')));
  await snap('wb-area');
  await page.context().setOffline(true);
  await q('.wb-status').filter({hasText:'连接中断'}).waitFor();
  await snap('wb-offline');
  await q('.wb-message').filter({hasText:'等待服务恢复'}).waitFor({timeout:35000});
  assert.equal(await q('.wb-row,.wb-kpis strong,.wb-issue,.wb-ring,.wb-day,.wb-phases b').count(),0);
  await page.context().setOffline(false);
  await q('.wb-status').waitFor({state:'hidden'});
  await q('.wb-signal').filter({hasText:'已过期'}).first().waitFor();
  assert.equal(await q('.wb-ring b').innerText(),'—');
  assert.equal(await q('.wb-ring span').innerText(),'无读数');
  assert.ok((await q('.wb-kpis').innerText()).includes('无有效读数'));
  await snap('wb-expired');
  await tick(4,0);
  await q('.wb-ring span').filter({hasText:'已知运行'}).waitFor();
  assert.equal(await q('.wb-ring b').innerText(),'1台');
  await snap('wb-partial');
  const full=q('[data-wall=fullscreen]');
  await full.click();
  await page.waitForFunction(()=>!!document.fullscreenElement);
  await full.click();
  await page.waitForFunction(()=>!document.fullscreenElement);
  await q('[data-wall=back]').click();
  await q('.fx-heading-title').waitFor();
  assert.equal((await get(path+'/workspace')).revision,previous.revision);
  await click('account');
  await click('view','.fx-menu','staff');
  await click('person.save','.fx-main');
  const block=q('[data-access]').filter({hasText:'精密车削车间'});
  await block.locator('[name=areas]').check();
  await block.locator('[name=roles][value=lead]').check();
  await block.locator('[name=roles][value=display]').check();
  assert(!await block.locator('[name=roles][value=lead]').isChecked());
  await block.locator('[name=all]').check();
  await edit({name:'车削电视',code:'TV-01',login:'tv01',password:secret});
  await q('.fx-drawer').getByText('车削电视').first().waitFor();
  await click('view','nav','factory');
  await click('work-area');
  await q('#area-list [data-do=scope]').nth(1).click();
  await board.waitFor();
  assert.equal(await board.count(),1);
  await board.click();
  await q('.wb-row').first().waitFor();
  assert.equal(await q('.wb-row').count(),3);
  await q('.wb-scope select').selectOption({index:0});
  await q('.wb-row').nth(6).waitFor();
  await q('[data-wall-page=issues] span').filter({hasText:'2 /'}).waitFor({timeout:22000});
  // More stations than fit on a television. Use the regular area commands in the disposable lab.
  if(!process.argv.includes('--soak')){
    async function create(command){
      const who=await get('/api/v1/me');
      const revision=(await get(path+'/workspace')).revision;
      const r=await page.request.post(base+path+'/commands',{
        headers:{Origin:base,'X-MiniMOM-Scope':who.scopeRevision},
        data:{revision,nonce:crypto.randomUUID(),command}
      });
      const response=await r.json();
      assert.equal(r.status(),200,JSON.stringify(response).slice(0,140));
      return response.id;
    }
    for(const [code,name] of [['X03','三号钣金精密加工与产品检测车间'],['X04','四号机加车间']]){
      const areaId=await create({kind:'area.save',code,name});
      await create({kind:'station.template',areaId});
    }
    await page.reload();
    await q('[data-wall-page=stations] span').filter({hasText:'1 / 3'}).waitFor();
    await page.setViewportSize({width:1366,height:768});
    const visible=()=>q('.wb-row .wb-station strong').allTextContents();
    const all=await visible();
    assert.equal(all.length,7);
    await q('[data-wall-page=stations] span').filter({hasText:'2 / 3'}).waitFor({timeout:22000});
    all.push(...await visible());
    await q('[data-wall=stations-next]').click();
    assert.equal(await q('.wb-row').count(),5);
    all.push(...await visible());
    assert.equal(new Set(all).size,19);
    await snap('wb-four-areas');
    await q('[data-wall=stations-next]').click();
    assert.deepEqual(await visible(),all.slice(0,7));
  }
  await page.context().clearCookies();
  await q('.wb-restart').waitFor();
  assert.equal(await q('.wb-row').count(),0);
  await page.goto(base);
  await q('.fx-login').waitFor();
  await fill({login:'tv01',password:secret});
  reads.length=0;
  await q('.fx-login [type=submit]').click();
  await q('.wb-row').first().waitFor();
  assert.equal(await q('.wb-row').count(),3);
  assert(!reads.some(([,url])=>url.endsWith('/workspace')));
  assert.equal(await q('[data-wall=back],nav,[data-do=account]').count(),0);
  assert(!await q('.wb-scope').isVisible());
  await tick(5);
  await q('.wb-speed').filter({hasText:'1,845'}).waitFor();
  await snap('wb-tv');
  if(process.argv.includes('--soak'))await soak({page,reads,q,tick,snap});
  await q('[data-wall=exit]').click();
  await q('.fx-login').waitFor();
}

// Optional elapsed-time gate. The isolated service and Chromium process are owned by check-factory.
async function soak({page,q,reads,tick,snap}){
  const minutes=Number(process.env.MINIMOM_BOARD_MINUTES||480);
  assert.ok(Number.isInteger(minutes)&&minutes>0&&minutes<=480);
  const start=Date.now(),target=start+minutes*60000;
  const interrupt=process.argv.includes('--interrupt-channels');
  let seq=5,responses=0,posted=0,last=start,longest=0,checkpoint=start,recoveries=0;
  const warnings=[],issues=new Set();
  await q('.wb-period select').selectOption('three');
  const receive=response=>{
    if(!response.url().includes('/wallboard')||response.status()!==200)return;
    const now=Date.now();responses++;longest=Math.max(longest,now-last);last=now;
  };
  page.on('response',receive);
  console.log('Soak start',new Date(start).toISOString(),'minutes',minutes);
  while(Date.now()<target){
    // About once every 15 minutes, let the second signal age out, then both, then recover.
    const phase=interrupt?(seq-5)%220:-1;
    const partial=phase>=15&&phase<26,stopped=phase>=26&&phase<37;
    ++seq;
    if(!stopped){
      await tick(seq,partial?0:undefined);
      posted+=partial?1:5;
    }
    await page.waitForTimeout(3900);
    const sample=await page.evaluate(()=>({
      count:document.querySelectorAll('.wb-row').length,
      curves:document.querySelectorAll('.wb-timeline svg path').length,
      speed:document.querySelector('.wb-speed')?.textContent,
      health:document.querySelector('.wb-state .wb-unit')?.textContent,
      indicator:document.querySelector('.wb-ring b')?.textContent,
      legend:document.querySelector('.wb-ring span')?.textContent,
      scope:document.querySelector('.wb-static')?.textContent,
      shift:document.querySelector('.wb-period b')?.textContent,
      message:document.querySelector('.wb-status')?.textContent,
      terminal:!!document.querySelector('.wb-restart,.fx-login'),
      leak:!!document.querySelector('[data-wall=back],nav,[data-do=account]'),
      entries:document.querySelectorAll('*').length,
      heap:Math.round((performance.memory?.usedJSHeapSize||0)/1e6)
    }));
    assert.ok(!sample.leak&&!sample.terminal,'unexpected navigation or session end');
    if(sample.count){
      assert.equal(sample.count,3);
      assert.equal(sample.scope,'精密车削车间');
      if(Date.now()-start>60000)assert.equal(sample.curves,2,'missing spindle speed series');
      if(Date.now()-start>18000&&!stopped&&!(phase>=37&&phase<41)){
        const lag=1840+seq-Number(sample.speed.replaceAll(',',''));
        assert.ok(lag>=0&&lag<5,'the newest reading has not reached the display');
      }
    }
    assert.ok(Date.now()-last<18000,'no recent wallboard projection');
    const expected=phase>=15&&phase<41;
    if(sample.message||!sample.count||!expected&&sample.health!=='采集正常')
      warnings.push([seq,sample.health,sample.message]);
    if(phase===25||phase===36||phase===41){
      const target=phase===25?['有效 1 / 2','1台','已知运行']:
        phase===36?['有效 0 / 2','—','无读数']:['采集正常','100%','当前运行'];
      assert.deepEqual([sample.health,sample.indicator,sample.legend],target);
      if(phase===41)recoveries++;
    }
    if(sample.shift)issues.add(sample.shift);
    if(Date.now()-checkpoint>300000||seq===6||Date.now()>=target){
      checkpoint=Date.now();
      console.log(JSON.stringify({time:new Date().toISOString(),minutes:Math.round((checkpoint-start)/60000),
        frames:responses,posted,recoveries,longest,entries:sample.entries,heapMB:sample.heap,
        periods:[...issues],warnings:warnings.length}));
      if(seq===6||checkpoint>=target)await snap(seq===6?'wb-soak-start':'wb-soak-end');
    }
  }
  page.off('response',receive);
  assert.ok(!reads.some(([,url])=>url.endsWith('/workspace')),'TV requested private data');
  assert.ok(responses>=minutes*12,'refresh rate below 12 per minute');
  assert.ok(!warnings.length,JSON.stringify(warnings.slice(0,3)));
  console.log('PASS elapsed-time isolated display',minutes,'minutes',responses,'frames',longest,'ms max gap');
}
