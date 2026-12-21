// Real, independent loopback protocol processes. Never reuse the running shop or its credentials.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {access} from 'node:fs/promises';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function ports(){
  const listeners=Array.from({length:4},()=>createServer());
  try{
    await Promise.all(listeners.map(async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');}));
    return listeners.map(s=>s.address().port);
  }finally{for(const s of listeners)s.close();}
}

export async function prepareLab({base,cwd,python,temp,env,secret}){
  const agent=process.env.MINIMOM_AGENT_BIN||resolve(cwd,'.local/v0999/mtc/usr/bin/agent');
  await access(agent);
  const endpoints=await ports();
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
      await snap('mc-overview');
      await press('view','analysis');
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
      const simulate=async scenario=>{
        await click('mc-start','#monitor',scenario);
        await q('.mc-choices [data-id="production"]').waitFor();
      };
      const ended=()=>q('.mc-choices [data-id="production"]').waitFor({state:'hidden',timeout:27000});
      await simulate('breakage');
      await q('.mc-lab').filter({hasText:'已收到停止反馈'}).waitFor({timeout:22000});
      const hit=await detail(third);
      assert.equal(hit.incidents[0].category,'breakage');
      assert.equal(hit.incidents[0].feedback.state,'stopped');
      assert.equal((await detail(second)).incidents.length,0);
      await snap('mc-monitoring');
      await click('mc-replay','.mc-lab');
      await q('.fx-playback output').waitFor();
      await snap('mc-playback');
      await page.keyboard.press('Escape');
      await ended();
      await simulate('timeout');
      await q('.mc-lab').filter({hasText:'响应超时，结果未知'}).waitFor({timeout:22500});
      await ended();
      await simulate('missing');
      await until(async()=>(await detail(third)).samples.at(-1)?.loadPct==null);
      await ended();
      await simulate('offline');
      await until(async()=>(await devices()).stations.find(s=>s.id===third).quality==='offline');
      await ended();
      await until(async()=>(await devices()).stations.every(s=>s.quality==='valid'));
      assert.doesNotMatch(await q('[data-eq-station]').innerText(),/采集过期/);
      await q('[data-eq-station]').selectOption(second);
      await press('tab','guard');
      await simulate('chipping');
      await q('.mc-lab').filter({hasText:'已收到停止反馈'}).waitFor({timeout:22000});
      const mtHit=await detail(second);
      assert.equal(mtHit.incidents[0].category,'chipping');
      assert.equal(mtHit.incidents[0].feedback.state,'stopped');
      await ended();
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
        await simulate('reject');
        await q('.mc-lab').filter({hasText:'虚拟设备拒绝请求'}).waitFor({timeout:22000});
        const refusal=await detail(first);
        assert.equal(refusal.trials[0].decision,'rejected');
        assert.equal(refusal.trials[0].stopped,null);
        assert.ok(!refusal.incidents[0].feedback);
        await ended();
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
        await press('view','inspection');
        await q('.eq-model canvas').waitFor();
        await until(async()=>await q('#monitor-readings strong').allTextContents().then(v=>v.length===4&&v.every(x=>x!=='—')));
        await snap('mc-overview-live');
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
