// Real, independent loopback protocol processes. Never reuse the running shop or its credentials.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {access} from 'node:fs/promises';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function labPorts(count=4){
  const listeners=Array.from({length:count},()=>createServer());
  try{
    await Promise.all(listeners.map(async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');}));
    return listeners.map(s=>s.address().port);
  }finally{for(const s of listeners)s.close();}
}

export async function prepareLab({base,cwd,python,temp,env,secret}){
  const agent=process.env.MINIMOM_AGENT_BIN||resolve(cwd,'.local/v0999/mtc/usr/bin/agent');
  await access(agent);
  const endpoints=await labPorts();
  delete env.MINIMOM_MDC_DIRECTORY;
  execFileSync(python,['-m','examples.mdc_browser'],{cwd,env:{
    ...env,MDC_UI_TEMP:temp,MDC_UI_ACCOUNT:secret,MDC_UI_PORTS:endpoints.join(',')
  }});
  const folder=resolve(temp,'mdc');
  env.MINIMOM_MDC_DIRECTORY=folder;
  const children=[];
  function start(file,args,path=cwd){
    const child=spawn(file,args,{cwd:path,env,stdio:['ignore','ignore','inherit']});
    children.push(child);return child;
  }
  const launchAgent=()=>start(agent,['run','agent.cfg'],folder);
  let mt=launchAgent();
  const sim=start(python,['-m','minimom.mdc','simulate','--directory',folder,'--shdr-port',String(endpoints[3])]);
  const capture=()=>start(python,['-m','minimom.mdc','collect','--directory',folder,'--origin',base]);
  const end=async child=>{
    if(child.exitCode===null&&!child.signalCode){const done=once(child,'exit');child.kill();await done;}
  };
  return {
    async close(){for(const child of children.reverse())await end(child);},
    async check({page,q,click,fill,edit,snap,secret,service}){
      await fill({login:'admin',password:secret});
      await q('.fx-login [type=submit]').click();
      await q('.fx-heading-title small').filter({hasText:'含模拟采集数据'}).waitFor();
      await click('work-area');
      await q('#area-list [data-do=scope]').filter({hasText:'模拟车间'}).click();
      await q('.fx-scope').filter({hasText:'模拟车间'}).waitFor();
      const get=async path=>{
        const res=await page.request.get(base+'/api/v1/workshops/main/'+path);
        assert.equal(res.status(),200,path);return res.json();
      };
      const devices=async()=>get('devices');
      async function until(predicate,timeout=23000){
        const deadline=Date.now()+timeout;
        do{
          if(await predicate())return;
          await delay(550);
        }while(Date.now()<deadline);
        throw Error('No expected change: '+predicate.toString().slice(0,160));
      }
      const data=await get('workspace');
      const stations=data.stations.slice().sort((a,b)=>a.code.localeCompare(b.code));
      assert.deepEqual(stations.map(s=>s.code),['SIM-01','SIM-02','SIM-03']);
      assert.ok(data.tasks.every(t=>t.state==='running'&&t.done===0));
      const [first,second,third]=stations.map(st=>st.id);
      const detail=station=>get('devices?stationId='+station+'&window=360');
      assert.equal(sim.exitCode,null);
      const collector=capture();
      await until(async()=>{const info=await devices();return info.stations.length===3&&info.stations.every(s=>s.quality==='valid'&&s.readings?.rpm!=null);});
      const old=await devices();
      await until(async()=> (await devices()).stations.every(s=>s.capturedAt>old.stations.find(x=>x.id===s.id).capturedAt));
      assert.equal((await detail(first)).adapter.protocol,'OPC UA');
      assert.equal((await detail(second)).adapter.protocol,'MTConnect');
      assert.equal((await detail(third)).adapter.protocol,'OPC UA');
      if(!await q('.workshop-info [data-do=locate]').first().isVisible())await q('.workshop-info summary').click();
      await q('.workshop-info [data-telemetry]').nth(2).waitFor();
      await snap('mc-workshop');
      await click('mc-board');
      const board=q('.mc-board');
      await board.locator('.mb-row .mb-chart svg').nth(2).waitFor();
      assert.equal(await board.locator('.mb-row').count(),3);
      await snap('mc-board');
      for(const width of [920,390]){
        await page.setViewportSize({width,height:844});
        assert.ok(await board.evaluate(d=>[d,d.querySelector('.mb-scroll')].every(x=>x.scrollWidth<=x.clientWidth+2)));
        if(width===390)await snap('mc-board-phone');
      }
      await page.setViewportSize({width:1440,height:900});
      await board.locator('[data-state="lost"]').click();
      await board.locator('.mb-items .mb-empty').waitFor();
      await board.locator('[data-state="all"]').click();
      await board.locator('.mb-row').filter({hasText:'SIM-02'}).click();
      await q('#monitor h1').filter({hasText:'SIM-02'}).waitFor();
      await click('return-workshop','#monitor');
      await click('close','.fx-drawer');
      if(!await q('.workshop-info [data-do=locate]').first().isVisible())await q('.workshop-info summary').click();
      await q('.workshop-info [data-do=locate]').filter({hasText:'SIM-03'}).click();
      await q('.fx-drawer .mc-strip').waitFor();
      await snap('mc-detail');
      await click('monitor');
      const press=(key,id)=>q('#monitor [data-action="monitor-'+key+'"][data-id="'+id+'"]:visible').first().click();
      await q('.eq-model canvas').waitFor({timeout:30000});
      await until(async()=>await q('#monitor-readings strong').allTextContents().then(v=>v.length===4&&v.every(x=>x!=='—')));
      assert.equal(await q('#monitor .monitor-source').innerText(),'OPC UA · SIM-EQ-03');
      assert.doesNotMatch(await q('#monitor .monitor-left').innerText(),/模拟采[样集]|不作为本批加工凭据/);
      await snap('mc-overview');
      await q('.ip-chart .rt-line').nth(1).waitFor({state:'attached'});
      const latestStamp=q('#monitor-updated'),caption=q('.ip-snapshot');
      const initialStamp=await latestStamp.innerText();
      await q('#monitor-chart').press('ArrowLeft');
      const initialCursor=await caption.innerText();
      assert.match(initialCursor,/历史/);
      await until(async()=>await latestStamp.innerText()!==initialStamp);
      assert.equal(await caption.innerText(),initialCursor);
      await q('[data-ip-latest]').click();
      await q('.ip-snapshot').filter({hasText:'峰值'}).waitFor();
      await press('view','analysis');
      const when=q('.rt-snap-head time');
      await when.waitFor();
      const beforeLive=await when.innerText();
      await until(async()=>await when.innerText()!==beforeLive);
      await q('.rt-main [data-rt="pin"]').click();
      const held=await when.innerText();
      await delay(2200);
      assert.equal(await when.innerText(),held);
      await q('.rt-main [data-rt="live"]').click();
      await until(async()=>await when.innerText()!==held);
      await press('tab','archive');
      await click('mc-check','#monitor');
      await q('.mc-point-table').waitFor();
      assert.equal(await q('.mc-point-table>div').count(),12);
      await q('[data-test-channel]').click();
      await q('.mc-diagnostics [role=status]').filter({hasText:'连接正常'}).waitFor();
      await snap('mc-diagnostics');
      await q('.mc-diagnostics [data-compare]').click();
      const check=q('.fx-modal[aria-labelledby="fx-form-title"]');
      await check.locator('select[name=check_state]').selectOption('match');
      await check.locator('select[name=check_rpm]').selectOption('different');
      await check.locator('input[name=note]').fill('模拟面板转速存在偏差，待复查倍率');
      await snap('mc-point-review');
      // Wait for the saved revision. The form closes before the workspace refresh finishes.
      await edit({});
      await click('mc-check','#monitor');
      await q('.mc-commission summary').click();
      await q('.mc-commission article').filter({hasText:'模拟面板转速存在偏差'}).waitFor();
      assert.match(await q('.mc-commission').innerText(),/上次发现偏差/);
      await snap('mc-point-history');
      await page.keyboard.press('Escape');
      await q('.mc-diagnostics').waitFor({state:'hidden'});
      await press('tab','trend');
      await press('analysis','efficiency');
      await q('.mc-duration').waitFor();
      await click('mc-window','#monitor','86400');
      await q('[data-do=mc-window][data-id="86400"][aria-pressed=true]').waitFor();
      await q('.mc-duration').waitFor();
      await snap('mc-statistics');
      await press('tab','guard');
      const mg=(act,id='')=>click('mg-'+act,'#monitor',id);
      const contains=(selector,text,timeout=24500)=>q(selector).filter({hasText:text}).first().waitFor({timeout});
      const launch=async key=>{
        await mg('exercise',key);
        await q('.mg [data-do="mg-exit"]').waitFor();
      };
      const finished=async sid=>{
        await until(async()=>!!(await detail(sid)).trials[0].finished,28000);
        await q('[data-do="mg-exit"]').waitFor({state:'hidden'});
      };
      const setAction=async (key,mode,action)=>{
        await mg('rule',key);
        await mg('mode',mode);
        await mg('action',action);
        await q('.mg-access[data-access=missing]').waitFor();
        assert.ok(await q('[data-do=mg-apply]').isDisabled());
        await snap('mc-license-link');
        await mg('archive',action);
        await q('.mg-grant[data-target=true][data-permit="'+action+'"]').waitFor();
        if(mode==='auto'){
          await contains('.mg-permit-guide','需在此选择');
          await q('[data-do=mg-level-permit][data-id=manual][aria-pressed=true]').waitFor();
          await mg('level-permit','auto');
          assert.equal(await q('.mg-permit-guide').count(),0);
          await snap('mc-permit-auto');
        }
        await snap('mc-permit');
        await mg('save-permit',action);
        await contains('.mg-archive','已授权 1 / 3');
        await mg('back');
        await q('.mg-access[data-access=ready]').waitFor();
        await q('[data-do=mg-action][aria-pressed=true][data-id="'+action+'"]').waitFor();
        await q('[data-do=mg-apply]:enabled').waitFor();
        await snap('mc-approved-'+mode);
        if(mode==='manual'){
          await mg('mode','auto');
          await contains('.mg-access[data-access=limited]','仅限人工确认');
          assert.ok(await q('[data-do=mg-apply]').isDisabled());
          await snap('mc-limited');
          await mg('archive',action);
          await contains('.mg-permit-guide','仅允许人工确认');
          await mg('back');
          await mg('mode','manual');
        }
        await mg('apply');
        if(mode==='auto')await mg('apply','yes');
        await q('[data-mg=response]').waitFor();
      };
      const simulate=async scenario=>{
        await press('tab','archive');
        if(!await q('[data-evidence="diagnostic-lab"][open]').count())await q('[data-evidence="diagnostic-lab"] summary').first().click();
        await click('mc-start','#monitor',scenario);
        await q('.mc-choices [data-id="production"]').waitFor();
      };
      const ended=()=>q('.mc-choices [data-id="production"]').waitFor({state:'hidden',timeout:27000});
      await contains('.mg-editor','仅报警');
      await contains('.mg-dispatch','无需授权');
      assert.equal(await q('.mg-dispatch button').count(),0);
      await snap('mc-templates');
      const visibleAction=()=>q('.mg-foot .mg-primary').evaluate(el=>{
        const box=el.getBoundingClientRect(),window=el.closest('#monitor-bottom-content').getBoundingClientRect();
        return box.top>=window.top-1&&box.bottom<=window.bottom+1;
      });
      assert.ok(await visibleAction(),'main action is visible immediately');
      for(const [width,height] of [[1366,768],[1024,768],[390,844]]){
        await page.setViewportSize({width,height});
        assert.ok(await q('#monitor-bottom-content').evaluate(d=>d.scrollWidth<=d.clientWidth+2));
        if(width>900)assert.ok(await visibleAction(),'main action is reachable at '+width);
        await snap('mc-templates-'+width);
      }
      await page.setViewportSize({width:1440,height:900});
      await mg('rule','overload');
      await mg('level','2');
      await mg('mode','manual');
      await q('.mg-access[data-access=missing]').waitFor();
      assert.ok(await q('[data-do=mg-apply]').isDisabled());
      for(const [width,height] of [[2490,1280],[1440,900],[1366,768],[1024,768],[820,1024],[390,844]]){
        await page.setViewportSize({width,height});
        const action=q('[data-do=mg-archive][data-id=hold]');
        // A signal refresh may replace the button while Playwright waits for stable bounds.
        // Scroll and measure the current button in the same render pass.
        assert.ok(await action.evaluate(el=>{
          el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
          const box=el.getBoundingClientRect();
          const pane=el.closest('#monitor-bottom-content').getBoundingClientRect();
          return box.width>0&&box.height>0&&box.top>=Math.max(pane.top,0)-1&&
            box.bottom<=Math.min(pane.bottom,innerHeight)+1;
        }),'equipment permission is reachable at '+width);
        assert.ok(await q('#monitor-bottom-content').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
        const distance=await q('.mg-dispatch').evaluate(el=>{
          const a=el.querySelector('[aria-pressed=true]').getBoundingClientRect();
          const b=el.querySelector('[data-do=mg-archive]').getBoundingClientRect();
          return Math.hypot(Math.max(0,b.left-a.right,a.left-b.right),Math.max(0,b.top-a.bottom,a.top-b.bottom));
        });
        assert.ok(distance<190,'equipment permission close to selected action at '+width);
        if(width===390)assert.ok(await q('.mg-action-pair').evaluate(el=>el.clientWidth>=el.parentElement.clientWidth-2));
        await snap('mc-authorize-'+width);
      }
      const stopAction=q('[data-do=mg-action][data-id=stop]');
      await stopAction.press('Enter');
      assert.ok(await stopAction.evaluate(el=>el===el.ownerDocument.activeElement));
      await mg('archive','stop');
      await q('.mg-grant[data-target=true][data-permit=stop] .mg-grant-edit').waitFor();
      await snap('mc-permit-mobile');
      await mg('back');
      await q('[data-do=mg-action][data-id=stop][aria-pressed=true]').waitFor();
      await q('[data-do=mg-level][data-id="2"][aria-pressed=true]').waitFor();
      await q('[data-do=mg-mode][data-id=manual][aria-pressed=true]').waitFor();
      await contains('.mg-metrics','80%');
      assert.ok(await q('[data-do=mg-apply]').isDisabled());
      await snap('mc-authorize-return');
      await page.setViewportSize({width:1440,height:900});
      await click('theme');
      await snap('mc-authorize-dark');
      await mg('reset');
      await mg('rule','breakage');
      await mg('tab','adaptive');
      await q('.mg-access-card[data-access=missing] .mg-access-link').waitFor();
      assert.ok(await q('[data-do=mg-start]').isDisabled());
      await snap('mc-adaptive-dark');
      await click('theme');
      await snap('mc-adaptive-light');
      await mg('tab','templates');
      await q('[data-mg=sample]').selectOption('gap');
      await contains('.mg-test','未触发');
      await q('[data-mg=sample]').selectOption('typical');
      await mg('tune');
      await q('[data-mg=threshold]').press('ArrowLeft');
      await contains('.mg-metrics','64%');
      await mg('reset');await mg('tune');
      await launch('breakage');
      await finished(third);
      const initial=await detail(third);
      assert.equal(initial.guard.runs[0].decision,'alert');
      assert.ok(!initial.guard.runs[0].requested&&!initial.incidents[0].feedback);
      await setAction('breakage','auto','stop');
      await launch('breakage');
      await contains('.mg-notice','已反馈停止');
      await mg('record');
      await contains('.mg-decision','已反馈进给与主轴停止');
      await until(async()=>(await detail(third)).incidents[0].feedback?.state==='stopped');
      const hit=await detail(third);
      assert.equal(hit.incidents[0].category,'breakage');
      assert.equal(hit.incidents[0].feedback.state,'stopped');
      assert.equal((await detail(second)).incidents.length,0);
      await snap('mc-monitoring');
      await click('open-playback','.mg');
      await q('.fx-playback output').waitFor();
      await snap('mc-playback');
      await page.keyboard.press('Escape');
      await finished(third);
      await mg('tab','templates');
      if(process.env.MDC_LONG_CHECK==='1'){
        await q('[data-mg=response]').selectOption('ack');
        await launch('breakage');
        await contains('.mg-notice','动作未证实');
        const ack=(await detail(third)).guard.runs[0];
        assert.ok(ack.acknowledged&&!ack.verified&&!ack.stopped);
        await finished(third);
      }
      await q('[data-mg=response]').selectOption('timeout');
      await launch('breakage');
      await contains('.mg-notice','反馈超时');
      await finished(third);
      await press('tab','archive');
      await mg('revoke','stop');
      await mg('save-permit','stop');
      await contains('.mg-archive','已授权 0 / 3');
      assert.equal((await detail(third)).guard.templates.breakage.mode,'alert');
      await simulate('missing');
      await until(async()=>(await detail(third)).samples.at(-1)?.loadPct==null);
      await ended();
      await simulate('offline');
      await until(async()=>(await devices()).stations.find(s=>s.id===third).quality==='offline');
      await ended();
      await until(async()=>(await devices()).stations.every(s=>s.quality==='valid'));
      assert.doesNotMatch(await q('[data-eq-station]').innerText(),/采集过期/);
      await press('tab','trend');
      await press('analysis','trend');
      const options=q('[data-rt-events] option');
      await until(async()=>/离线/.test((await options.allTextContents()).join()));
      const locate=async name=>{
        const value=await options.filter({hasText:name}).first().getAttribute('value');
        await q('[data-rt-events]').selectOption(value);
      };
      await locate('参数缺失');
      assert.equal(await q('.rt-plot .rt-val.rt-signal-3').evaluate(n=>n.firstChild.textContent),'—');
      await locate('离线');
      assert.equal(await q('.rt-plot .rt-val').evaluateAll(ns=>ns.filter(n=>n.firstChild.textContent==='—').length),4);
      await locate('疑似断刀');
      await q('.rt-message').filter({hasText:'疑似断刀'}).first().waitFor();
      await snap('mc-trace');
      await q('[data-eq-station]').selectOption(second);
      await q('#monitor .monitor-source').filter({hasText:/^MTConnect · SIM-EQ-02$/}).waitFor();
      await q('.rt-source').filter({hasText:'实时跟随'}).waitFor();
      assert.equal(await q('.rt-comparison').count(),0);
      await press('tab','guard');
      await setAction('chipping','manual','stop');
      await launch('chipping');
      await contains('.mg-notice','等待人工确认');
      await press('view','inspection');
      await contains('.ip-warning','受控停止未发送');
      assert.equal(await q('.ip-live [data-do=mg-accept]').count(),0);
      assert.equal(await q('.ip-record').count(),0);
      await snap('mc-inspection-request');
      await q('.ip-warning [data-record]').click();
      await contains('.mg-decision','等待人工确认');
      assert.equal((await detail(second)).guard.runs[0].requested,undefined);
      await snap('mc-pending');
      await mg('accept');
      await contains('.mg-decision','已反馈进给与主轴停止');
      await until(async()=>(await detail(second)).incidents[0].feedback?.state==='stopped');
      const mtHit=await detail(second);
      assert.equal(mtHit.incidents[0].category,'chipping');
      assert.equal(mtHit.incidents[0].feedback.state,'stopped');
      await finished(second);
      await mg('tab','adaptive');
      assert.ok(await q('[data-do=mg-start]').isDisabled());
      await snap('mc-adaptive');
      await mg('archive','adaptive');
      await mg('save-permit','adaptive');
      await contains('.mg-archive','已授权 2 / 3');
      await mg('back');
      assert.ok(!(await detail(second)).guard.runs[0].adaptive);
      await contains('.mg-access-card[data-access=ready]','已授权');
      await contains('.mg-editor','未启动');
      await snap('mc-adaptive-licensed');
      await mg('start');
      await until(async()=>(await detail(second)).guard.runs[0]?.points?.some(p=>p[3]!=null&&p[3]<100));
      await until(async()=>/反馈倍率 [89]\d%/.test(await q('.mg-readout').innerText()));
      await snap('mc-adaptive-running');
      await mg('exit');
      await contains('.mg-editor','已结束');
      if(process.env.MDC_LONG_CHECK==='1'){
        await mg('preview');
        await q('[data-mg=condition]').selectOption('alarm');
        await mg('start');
        await contains('.mg-editor','报警退出');
        await snap('mc-adaptive-exit');
        await mg('preview');
        await q('[data-mg=condition]').selectOption('high');
        await mg('start');
        await contains('.mg-editor','监护报警退出');
        const tripped=(await detail(second)).guard.runs[0];
        assert.equal(tripped.guardTrip,'overload');
        assert.equal(tripped.requested,undefined);
        await until(async()=>(await detail(second)).incidents.some(i=>i.ref===tripped.id));
        await mg('record',tripped.id);
        await contains('.mg-editor','持续过载');
        await contains('.mg-decision','自适应已退出');
        await q('.mg-decision .mg-plot .is-hit').waitFor();
        await snap('mc-guard-trip');
        await mg('round',tripped.id);
        await contains('.mg-editor','监护报警退出');
        await mg('preview');
        await mg('round',tripped.id);
        await contains('.mg-editor','监护报警退出');
        await mg('preview');
        await q('[data-mg=condition]').selectOption('rising');
        await mg('start');
        await contains('.mg-editor','本轮调节中');
        await press('tab','archive');
        await mg('revoke','adaptive');
        await mg('save-permit','adaptive');
        await contains('.mg-archive','已授权 1 / 3');
        assert.equal((await detail(second)).guard.runs[0].end,'revoked');
      }
      // Stop only this throwaway Agent. UA machines must keep changing while it is absent.
      await end(mt);
      const offline=async sid=>(await devices()).stations.find(s=>s.id===sid);
      await until(async()=>['offline','stale'].includes((await offline(second)).quality));
      const before=(await offline(first)).capturedAt;
      await until(async()=>(await offline(first)).capturedAt>before);
      mt=launchAgent();
      await until(async()=>(await offline(second)).quality==='valid');
      // Hold only this temporary API, causing offline buffering and a retry after restart.
      const prev=await detail(first);
      service.kill('SIGSTOP');
      try{await delay(6350);await end(collector);}finally{service.kill('SIGCONT');}
      capture();
      await until(async()=>{const info=await detail(first);return info.samples.length>=prev.samples.length+6&&info.health.pending<2;});
      const newest=(await detail(first)).samples;
      assert.equal(new Set(newest.map(s=>s.seq)).size,newest.length);
      const index=newest.findIndex(s=>s.seq===prev.samples.at(-1).seq);
      assert.ok(index>=0&&Date.parse(newest[index+6].capturedAt)-Date.parse(newest[index].capturedAt)<=7100);
      if(process.env.MDC_LONG_CHECK==='1'){
        await q('[data-eq-station]').selectOption(first);
        await press('tab','guard');
        await setAction('breakage','auto','hold');
        await q('[data-mg=response]').selectOption('reject');
        await launch('breakage');
        await contains('.mg-notice','请求被拒');
        const refusal=await detail(first);
        assert.equal(refusal.trials[0].decision,'rejected');
        assert.equal(refusal.trials[0].stopped,null);
        assert.ok(!refusal.incidents[0].feedback);
        await finished(first);
        await q('[data-eq-station]').selectOption(third);
        await press('tab','guard');
        await simulate('reference');
        await q('.mc-choices [data-id="production"]').waitFor({state:'hidden',timeout:98000});
        const data=await detail(third);
        const trial=data.trials[0];
        assert.equal(trial.scenario,'reference');
        assert.equal(trial.finished-trial.started,81000);
        const frame=data.samples.filter(x=>Date.parse(x.capturedAt)>=trial.started&&Date.parse(x.capturedAt)<trial.finished);
        assert.equal(frame.length,74);
        assert.equal(frame.find(x=>x.incident)?.incident?.ref,trial.id);
        assert.equal(frame.filter(x=>x.feedback).at(-1)?.feedback?.state,'stopped');
        assert.ok(frame.some(x=>x.loadPct==null&&x.state==='running'));
        await q('[data-eq-station]').selectOption(first);
        await press('tab','trend');
        await press('analysis','efficiency');
        await q('.mc-compare').filter({hasText:'同程序段切削负载'}).waitFor();
        await q('.mc-compare').filter({hasText:'监护事件 1 项 · 机床告警 0 次'}).waitFor();
        await snap('mc-statistics-full');
        await press('analysis','trend');
        await q('.rt-plot .rt-line').first().waitFor();
        await q('.rt-plot').press('ArrowLeft');
        await snap('mc-trace-full');
        await press('view','inspection');
        await q('.eq-model canvas').waitFor();
        const cutting=async()=>q('#monitor-readings strong').allTextContents().then(v=>v.length===4&&v.every(x=>Number(x)>0));
        await until(cutting,45000);
        await snap('mc-overview-live');
        await page.setViewportSize({width:2540,height:1280});
        await until(async()=>await q('.ip-chart svg').first().evaluate(el=>el.clientWidth>1500));
        await until(cutting,45000);
        await snap('mc-overview-wide');
        await q('.ip-record [data-do="eq-trace"]').click();
        await contains('.ip-snapshot','历史');
        const fixed=await caption.innerText(),stampNow=await latestStamp.innerText();
        await until(async()=>await latestStamp.innerText()!==stampNow);
        assert.equal(await caption.innerText(),fixed);
        await snap('mc-overview-event');
        await q('[data-ip-latest]').click();
        await page.setViewportSize({width:1440,height:900});
      }
      await click('return-workshop','#monitor');
      await click('close','.fx-drawer');
      await click('mc-board');
      await board.locator('.mb-row .mb-chart svg').nth(2).waitFor();
      await snap('mc-board-live');
      assert.ok((await get('workspace')).tasks.every(t=>t.done===0));
      assert.ok(children.filter(c=>c.exitCode===null&&!c.signalCode).length>=3);
    }
  };
}
