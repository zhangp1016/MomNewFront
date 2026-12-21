// A private loopback model and a disposable factory created by check-factory.mjs.
// No machine network, user credentials, or external AI service is involved.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';

export async function startPilot(base,env){
  const calls=[];
  const local=createServer(async(req,res)=>{
    let body='';
    for await(const part of req)body+=part;
    calls.push({url:req.url,body,auth:req.headers.authorization});
    const name=calls.length===1?'listStations':'invalidTool';
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{type:'function',
      function:{name,arguments:'{}'}}]}}]}));
  });
  local.listen(0,'127.0.0.1');
  await once(local,'listening');
  Object.assign(env,{MINIMOM_AI_MODE:'intranet',MINIMOM_AI_MODEL:'local-test',
    MINIMOM_AI_URL:'http://127.0.0.1:'+local.address().port+'/v1/chat/completions'});
  return {close:()=>new Promise(resolve=>local.close(resolve)),async check(helpers){
    await verifyDevices(helpers,base,calls);
  }};
}

async function verifyDevices({page,q,view,click,edit,fill,snap,open,tab,press,eq,fit},base,calls){
  const waitText=(sel,pattern)=>q(sel).filter({hasText:pattern}).first().waitFor();
  const asset=async ()=>{
    await view('resources');
    await q('tr[data-do]').filter({hasText:'VMC-850'}).first().click();
    await q('.fx-drawer [data-section=machine]:not([open]) > summary').click();
    await waitText('.fx-drawer','EQ-02');
  };
  await asset();
  const network=(where,state)=>waitText(where+' [data-state-key=network] dd',state);
  await network('.fx-drawer','未联网');
  await click('device.open');
  await fill({serial:'LAB-001',controller:'通用只读',source:'隔离联调网关',staleSeconds:300});
  await q('.fx-modal [type=submit]').click();
  const key=q('.fx-key');
  await key.waitFor();
  const [channelId,token]=await key.locator('code').allTextContents();
  assert.ok(token.length===64&&channelId.length>0);
  await key.locator('[type=submit]').click();
  await key.waitFor({state:'detached'});
  await waitText('.fx-drawer','隔离联调网关');
  await network('.fx-drawer','待采样');
  assert.ok(!await page.evaluate(value=>JSON.stringify([localStorage,sessionStorage]).includes(value),token));
  await snap('101-readonly');
  const post=async(samples,status=200)=>{
    const reply=await fetch(base+'/api/v1/device-observations',{method:'POST',
      headers:{Origin:base,'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({channelId,samples})});
    const payload=await reply.json();
    assert.equal(reply.status,status,payload.code);
    return payload;
  };
  // Sample #25 must lie outside the shortest live window even on fast machines.
  const now=Date.now()-10000;
  const sample=(seq,overrides={})=>({seq,state:'running',
    capturedAt:new Date(now+(seq-49)*1000).toISOString(),rpm:1800,loadPct:40+seq%13,
    powerKw:2.5,feedMmMin:120,tool:'T04',program:'O805',block:'N'+Math.floor(seq/8)*10,...overrides});
  const data=Array.from({length:50},(_,i)=>sample(i));
  data[25].incident={ref:'CAP-1',category:'chipping',source:'只读网关',policy:'现场 V2',detail:'疑似崩刃 · 核实刀具'};
  data[27].feedback={ref:'CAP-1',source:'机床反馈',state:'stopped'};
  const report=execFileSync('.venv/bin/python',['-m','minimom.gateway','--send'],{
    cwd:'backend',input:JSON.stringify(data),encoding:'utf8',
    env:{...process.env,MINIMOM_GATEWAY_ORIGIN:base,MINIMOM_GATEWAY_CHANNEL:channelId,MINIMOM_GATEWAY_KEY:token}
  });
  assert.equal(JSON.parse(report).accepted,50);
  assert.equal((await post([data[25]])).duplicates,1);
  await network('.fx-drawer','已联网');
  await snap('install-online');
  await click('account');await click('view','.fx-menu','stations');
  await q('.st-objects button').filter({hasText:'CNC-02'}).click();
  await network('#layout-editor','已联网');
  await q('#world .machine-tag[data-state="运行"]').filter({hasText:'CNC-02'}).waitFor();
  await snap('install-online-layout');
  await q('[data-tool=exit]').click();
  await view('workshop');
  await open('CNC-02');
  await waitText('.fx-drawer','隔离联调网关');
  await waitText('.fx-drawer','1 项监护待核查');
  await waitText('.fx-drawer .pill','运行');
  assert.match(await q('.fx-drawer [data-latest-signal]').innerText(),/\d{2}:\d{2}:\d{2}/);
  await snap('102-signal');
  await click('monitor');
  await waitText('#monitor-readings','1800');
  assert.match(await q('#monitor-state').innerText(),/运行/);
  await waitText('.ip-live','机床实况');
  await waitText('#monitor-pending','待复核');
  assert.equal(await q('#monitor-guard-mode,.ip-live .metric-spark,.ip-live [data-live-alarm]').count(),0);
  assert.deepEqual(await q('#monitor-readings [aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),['3','2']);
  // A flat feed trace is a visible stroke with zero geometric height.
  await q('.ip-chart .rt-line').nth(1).waitFor({state:'attached'});
  await waitText('.ip-chart','mm/min');
  await fit(1440,1050);
  await snap('103-readings');
  const inspection=q('.ip-chart .rt-plot');
  const eventMarker=inspection.locator('[data-marker="25"]');
  await eventMarker.hover();
  await waitText('.ip-snapshot','疑似崩刃');
  await page.mouse.down();
  const marker=await eventMarker.boundingBox();
  await page.mouse.move(marker.x-42,marker.y+20,{steps:5});
  await page.mouse.up();
  assert.ok(Number(await inspection.getAttribute('aria-valuenow'))<25);
  await waitText('.ip-snapshot','历史');
  await q('[data-ip-latest]').click();
  await press('metric','0');
  await waitText('.ip-chart','r/min');
  assert.deepEqual(await q('#monitor-readings [aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),['0','3']);
  await press('metric','0');
  assert.equal(await q('.ip-chart .rt-line').count(),1);
  await press('metric','2');
  await q('#monitor-range').selectOption('360');
  await eq('eq-trace');
  await waitText('.ip-snapshot','N30');
  assert.match(await q('.ip-snapshot').innerText(),/疑似崩刃/);
  assert.equal(await q('#ip-block').innerText(),'N60');
  await snap('103-inspection-history');
  await click('theme');
  assert.match(await q('.ip-snapshot').innerText(),/疑似崩刃/);
  await snap('103-inspection-dark');
  await click('theme');
  await q('#monitor-chart').press('ArrowRight');
  assert.doesNotMatch(await q('.ip-snapshot').innerText(),/疑似崩刃/);
  await page.keyboard.press('Escape');
  await waitText('.ip-snapshot','峰值');
  for(const [width,height] of [[2500,1280],[1366,768],[1024,768],[925,740],[768,950],[390,844],[320,730]]){
    await fit(width,height);
    assert.ok(await q('.ip-trend').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(width<=768)await q('.ip-live').scrollIntoViewIfNeeded();
    await snap('103-cards-'+width);
  }
  await fit(1440,1000);
  // The snapshot is read from retained history, not a nearby point in the live plot.
  const polled=seconds=>page.waitForResponse(r=>r.url().includes('/devices?')&&
    new URL(r.url()).searchParams.get('window')===String(seconds)&&r.ok());
  const narrow=polled(30);
  await q('#monitor-range').selectOption('30');
  await narrow;
  const anchored=page.waitForResponse(r=>r.url().includes('/device-history?')&&r.ok());
  await eq('eq-trace');
  await anchored;
  await waitText('.ip-snapshot','N30');
  assert.equal(await q('#monitor-range').inputValue(),'120');
  assert.equal(await q('#ip-block').innerText(),'N60');
  await snap('103-inspection-archive');
  const observations=/\/devices\?/;
  const losePoll=route=>route.abort('connectionfailed');
  await page.route(observations,losePoll);
  try{
    await waitText('.ip-live [data-ip-age]','未更新');
    assert.deepEqual(await q('#monitor-readings strong').allTextContents(),['—','—','—','—']);
    assert.equal(await q('#monitor-tool').innerText(),'—');
    assert.equal(await q('.ip-context button').count(),0);
    assert.match(await q('.ip-snapshot').innerText(),/N30/);
    await snap('103-inspection-interrupted');
  }finally{
    await page.unroute(observations,losePoll);
  }
  await waitText('#ip-block','N60');
  assert.match(await q('.ip-snapshot').innerText(),/N30/);
  await q('[data-ip-latest]').click();
  assert.equal(await q('#monitor-range').inputValue(),'30');
  // Changing the machine must drop the cursor, old channel and selected metrics.
  const wide=polled(120);
  await q('#monitor-range').selectOption('120');
  await wide;
  await eventMarker.waitFor({state:'attached'});
  await inspection.press('Home');
  await waitText('.ip-snapshot','历史');
  await press('metric','0');
  await waitText('.ip-snapshot','历史');
  const stations=q('[data-eq-station]'),current=await stations.inputValue();
  await stations.selectOption(await stations.locator('option').filter({hasText:'QC-01'}).getAttribute('value'));
  await q('#monitor[data-manual=true]').waitFor();
  assert.equal(await q('.ip-live,.ip-trend').count(),0);
  await stations.selectOption(current);
  await waitText('#ip-block','N60');
  await waitText('.ip-snapshot','峰值');
  assert.equal(await q('#monitor-range').inputValue(),'180');
  assert.deepEqual(await q('#monitor-readings [aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),['3','2']);
  await eventMarker.waitFor({state:'attached'});
  await eq('open-playback');
  await waitText('.fx-playback output','50 / 50');
  await q('[data-player=prev]').click();
  await waitText('.fx-playback output','49 / 50');
  const imported={name:'工位.ndjson',mimeType:'application/x-ndjson',buffer:Buffer.from(
    [sample(1,{rpm:700}),sample(0),sample(1,{rpm:700})].map(x=>JSON.stringify(x)).join('\n'))};
  await q('.fx-playback input[type=file]').setInputFiles(imported);
  await waitText('.fx-playback-meta','已去重 1 条');
  await q('[data-player=play]').click();
  await waitText('.fx-playback output','2 / 2');
  await waitText('.fx-playback-metrics','700');
  await q('.fx-playback input[type=file]').setInputFiles('backend/examples/device-readonly.ndjson');
  await waitText('.fx-playback output','1 / 9');
  await waitText('.fx-playback-meta','已去重 1 条');
  await q('.fx-playback-events button').filter({hasText:'疑似崩刃'}).click();
  await waitText('.fx-playback-meta','#5');
  await waitText('.fx-playback-metrics','900');
  await snap('108-import');
  await q('.fx-playback-source select').selectOption('example');
  await waitText('.fx-playback output','1 / 90');
  await q('[data-step="66"]').click();
  await fit(390,850);
  assert.ok(await q('.fx-playback-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await snap('104-mobile');
  await q('[data-player=exit]').click();
  await fit(1440,1000);
  await waitText('#monitor-readings','1800');
  await press('view','analysis');
  // Follow the original controller readings across playback, tabs, and anchored history.
  const plot=q('.rt-plot'),snapshot=q('.rt-inspector');
  const run=id=>q('.rt-panel [data-rt="'+id+'"]').first().click();
  await waitText('.rt-inspector','#49');
  assert.equal(await plot.locator('.rt-line').count(),4);
  await q('[data-rt-events]').selectOption('p25');
  assert.match(await snapshot.innerText(),/#25/);
  assert.match(await snapshot.innerText(),/N30/);
  assert.match(await snapshot.innerText(),/疑似崩刃/);
  await snap('103a-incident');
  await run('before');
  assert.equal(await q('.rt-comparison tbody tr').count(),4);
  assert.ok(await snapshot.evaluate(p=>p.scrollWidth<=p.clientWidth+1));
  assert.equal(await q('.rt-comparison tbody tr:nth-child(2) td:last-child').innerText(),'+8');
  await plot.press('ArrowRight');
  await waitText('.rt-inspector','#26');
  await run('next');
  assert.match(await snapshot.innerText(),/停止反馈/);
  assert.match(await snapshot.innerText(),/信号矛盾/);
  await q('[data-seconds="30"]').click();
  await snap('103b-compare');
  for(const width of [925,390]){
    await fit(width,844);
    assert.ok(await snapshot.evaluate(p=>p.scrollWidth<=p.clientWidth+1));
  }
  await fit(1440,1000);
  await tab('archive');await tab('trend');
  assert.match(await snapshot.innerText(),/#27/);
  assert.equal(await q('.rt-comparison').count(),1);
  await q('.rt-comparison [data-rt="segment"]').click();
  await waitText('.rt-inspector','#17');
  await run('pin');
  const box=await plot.boundingBox();
  await page.mouse.move(box.x+box.width*.76,box.y+box.height*.54);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.38,box.y+box.height*.54,{steps:8});
  await page.mouse.up();
  assert.ok(Number(await plot.getAttribute('aria-valuenow'))<27);
  await q('[data-rt-rate]').selectOption('8');
  const starting=await q('[data-rt-scrub]').inputValue();
  await run('play');
  await page.waitForFunction(start=>document.querySelector('[data-rt-scrub]').value!==start,starting);
  await run('play');
  await run('live');
  await waitText('.rt-inspector','#49');
  for(const width of [1024,768,390]){
    await fit(width,844);
    await snap('103c-trace-'+width);
  }
  await fit(1440,1000);
  await press('view','inspection');
  await eq('eq-trace');
  await waitText('.ip-snapshot','N30');
  await press('view','analysis');
  await waitText('.rt-inspector','#25');
  await run('history');
  await q('.rt-panel [type=submit]').click();
  await q('.rt-panel:not([aria-busy])').waitFor();
  await run('earlier');
  await waitText('.rt-note','指定时段没有采样');
  await run('later');
  await q('.rt-panel:not([aria-busy])').waitFor();
  await run('live');
  await waitText('.rt-inspector','#49');
  await tab('guard');
  await waitText('.fx-device-record','信号矛盾');
  assert.equal(await q('.fx-device-record').count(),1);
  await snap('105-guard');
  await eq('open-playback');
  await waitText('.fx-playback-meta','#25');
  assert.equal(await q('.fx-playback-source select').inputValue(),'window');
  await q('[data-player=exit]').click();
  const act=async (cmd,decision,note)=>{
    await q('[data-do="'+cmd+'"][data-extra="'+decision+'"]').first().click();
    if(decision==='verify')await q('form [name=finding]').selectOption('chipping');
    await edit({note});
  };
  await act('guard.act','request','请检查现场刀具、影响工序及反馈通道');
  await act('guard.act','verify','现场已核验刀具，原始反馈信号仍需单独核实');
  await waitText('.fx-device-record','现场核验 · 确认崩刃');
  await press('view','inspection');
  await waitText('#monitor-pending','已核验 · 待归档');
  await post([sample(50,{capturedAt:new Date().toISOString(),state:'alarm',alarm:'冷却液液位低',feedMmMin:0})]);
  await waitText('.ip-live [data-live-alarm]','冷却液液位低');
  assert.match(await q('.ip-live [data-live-alarm] time').innerText(),/^\d{2}:\d{2}:\d{2}$/);
  assert.doesNotMatch(await q('.ip-live').innerText(),/待核查|待归档/);
  await snap('103-alarm');
  await q('#monitor-pending [data-record]').click();
  await waitText('.fx-device-record','现场已核验刀具');
  await act('guard.act','close','结论已记录，保留原始反馈');
  await waitText('.monitor-attachment','已归档');
  await eq('guard.report');
  await q('form [name=category]').selectOption('breakage');
  await edit({note:'人工上报待复核'});
  await waitText('.fx-device-record','人工上报待复核');
  await tab('program');
  await eq('open-task');
  const shortcut=q('.fx-drawer [data-do=task-program]');
  if(!await shortcut.isVisible())await q('.fx-drawer summary').filter({hasText:'随工资料'}).click();
  await shortcut.click();
  await waitText('.monitor-section-head','LOT-08');
  await eq('program.issue');
  await waitText('.fx-handoff-target','LOT-08');
  await edit({});
  const download=async(action,expected)=>{
    const event=page.waitForEvent('download');
    await eq(action);
    const file=await event;
    assert.equal(await readFile(await file.path(),'utf8'),expected);
  };
  await download('program-take','(work instruction sample)');
  await act('program.act','receive','已现场核对编号及目标实物');
  await eq('program.return');
  await q('form [name=file]').setInputFiles({name:'B-008-return.NC',mimeType:'text/plain',buffer:Buffer.from('(comparison fixture)')});
  await edit({});
  await waitText('.fx-device-record','回传有差异');
  await waitText('#monitor-bottom-content','1 份待复核');
  await download('program-return-file','(comparison fixture)');
  await act('program.act','review','存在差异，回传件仅归档，继续使用已批准附件');
  await waitText('.fx-device-record','差异已复核');
  await q('.fx-device-record .fx-device-trail summary').last().click();
  await fit(1440,1020);
  await snap('106-issue');
  await post([sample(51,{capturedAt:new Date().toISOString(),block:'N90'})]);
  await waitText('#monitor-bottom-content','N90');
  assert.equal(await q('.fx-device-record .fx-device-trail[open]').count(),1);
  await fit(390,850);
  await fit(1440,1020);
  await press('view','inspection');
  await post([{seq:52,capturedAt:new Date().toISOString(),state:'offline'}]);
  await waitText('#monitor-state','离线');
  await waitText('.ip-live','采集通道离线');
  assert.equal(await q('.ip-live [data-live-alarm]').count(),0);
  assert.equal(await q('#ip-block').innerText(),'—');
  assert.deepEqual(await q('#monitor-readings strong').allTextContents(),['—','—','—','—']);
  await q('.ask-launch').click();
  const opt=q('.ask-model input');
  assert.equal(await opt.isChecked(),false);
  const ask=async(prompt,match)=>{
    await opt.check();
    await q('.ask-panel textarea').fill(prompt);
    await q('.ask-panel textarea').press('Enter');
    await waitText('.ask-content',match);
    assert.equal(await opt.isChecked(),false);
  };
  await ask('请查启航精密 CNC-02 的机床运行状态','工位与采集');
  assert.equal(calls.length,1);
  const entry=calls[0];
  assert.equal(entry.url,'/v1/chat/completions');
  assert.equal(entry.auth,undefined);
  assert.doesNotMatch(entry.body,/CNC|启航|SO-017|CAP-1|T04|O805|LOT-08/);
  assert.equal(JSON.parse(entry.body).messages.at(-1).content,'机床 运行 状态');
  await snap('107-assistant');
  await ask('查看设备状态','本地规则查证');
  await q('#mom-assistant [data-close]').click();
  await asset();
  await network('.fx-drawer','已离线');
  await click('asset-monitor');
  await waitText('#monitor-state','离线');
  await asset();
  // The inspector stays mounted while the device sends new readings.
  await click('account');await click('view','.fx-menu','stations');
  await q('.st-objects button').filter({hasText:'CNC-02'}).click();
  await network('#layout-editor','已离线');
  await q('[data-tool=edit]').click();
  const coordinate=q('[data-field=x]');
  await coordinate.fill('-5.9');
  await post([sample(53,{capturedAt:new Date().toISOString(),state:'idle'})]);
  await network('#layout-editor','已联网');
  await q('#world .machine-tag[data-state="待机"]').filter({hasText:'CNC-02'}).waitFor({state:'attached'});
  assert.equal(await coordinate.inputValue(),'-5.9');
  assert.ok(await coordinate.evaluate(el=>el===document.activeElement));
  assert.ok(await q('[data-tool=binding]').isDisabled());
  await q('[data-tool=cancel]').click();await q('.st-dialog [value=discard]').click();
  await q('[data-tool=exit]').click();
  await network('.fx-drawer','已联网');
  await click('device.close');await edit({});
  await q('[data-do="device.open"]').waitFor();
  await network('.fx-drawer','未联网');
  await post([sample(49)],401);
  await click('account');
  await click('view','.fx-menu','audit');
  await click('assistant-usage');
  await waitText('.fx-usage','内网 2');
  assert.match(await q('.fx-usage').innerText(),/已查证 1/);
  assert.match(await q('.fx-usage').innerText(),/已降级 1/);
  await snap('109-usage');
  await fit(390,850);
  await click('assistant-hide');
}
