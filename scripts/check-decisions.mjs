// Promote a fresh synthetic factory into a disposable test site. Never attach to the user's port.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

export function prepare({python,cwd,temp,env,secret}){
  execFileSync(python,['-c',`
import asyncio,os,sys
from pathlib import Path
from examples.experience.install import install
from examples.experience.promote import local_settings,stage
from minimom.app import create_app
sys.path.insert(0,"tests")
from test_factory import BASE,ADMIN,http,checked

async def run(path):
    original=path/"ui.db"
    app=create_app(local_settings(original))
    async with app.router.lifespan_context(app):
        async with http(app) as admin:
            await checked(admin.post(BASE+"/account/setup",json={**ADMIN,
                 "password":os.environ["UI_EPHEMERAL"],"name":"验收","manager":"管理员"}),204)
    await install(path/"training")
    await stage(original,path/"training"/"experience.sqlite3",path/"primary")

asyncio.run(run(Path(sys.argv[1])))
`,temp],{cwd,env:{...env,UI_EPHEMERAL:secret}});
  env.MINIMOM_DATABASE_URL='sqlite+aiosqlite:///'+resolve(temp,'primary/minimom.sqlite3');
}

export async function checkDecisions({page,q,view,fill,snap,secret,python,temp}){
  await fill({login:'admin',password:secret});
  await q('.fx-login [type=submit]').click();
  await q('[data-do=account]').waitFor();
  await view('orders');
  const writes=[];
  page.on('request',r=>{
    if(r.method()==='POST'&&r.url().includes('/api/')&&!r.url().includes('/assistant/')&&!r.url().endsWith('/operations/page'))writes.push(r.url());
  });
  const panel=q('#mom-assistant');
  const click=selector=>panel.locator(selector).click();
  const fits=async()=>{
    for(const sel of ['.ask-scroll','.ask-card','.da-report']){
      const dim=await panel.locator(sel).evaluate(e=>[e.clientWidth,e.scrollWidth]);
      assert.ok(dim[1]<=dim[0]+1,sel+': '+dim);
    }
  };
  const has=part=>panel.locator('.ask-card').filter({hasText:part}).waitFor();
  const ask=async(question,expected)=>{
    await panel.locator('textarea').fill(question);
    await panel.locator('textarea').press('Enter');
    await has(expected);
  };
  await q('.ask-launch').click();
  await click('[data-kind=today]');
  await has(/5 单欠 59 件/);
  await has(/17 件[\s\S]*18 件[\s\S]*24 件/);
  await has(/QC-02 · 待检及复检 18 件/);
  await has(/交付人员 · 已放行可交 17 件/);
  await fits();await snap('140-delivery');
  await click('[data-prompt^=等质检]');
  await has(/最多可交 35 件/);
  await ask('截至今天一共欠多少？',/7 单欠 91 件/);
  await ask('还有哪些订单没有下达？',/171 件/);
  await has(/141 件/);
  await ask('查看生产简报',/按登记日对照/);
  await has(/相同条件的净报工/);
  await snap('141-brief');
  await click('[data-prompt^=可交量]');
  await has('暂无上次静默记录');
  await has('无法从当前数据还原');
  await ask('SO-1018 的交付卡点',/返工中 2 件/);
  await has(/补投中 1 件/);
  await ask('查看交付试算与方案比较',/日历与工时/);
  await has(/缺少工作日或班次/);
  await click('[data-plan=example]');
  await has(/示例采用周一/);
  await has(/前序占用结束时间待核实/);
  await fits();await snap('142-trial');
  await panel.locator('[data-choice=strategy]').selectOption('priority');
  await click('[data-plan=run]');
  await has(/优先插单 · SO-1018/);
  assert.equal(await panel.locator('[data-plan=record]').count(),0);
  const focusOrder=async code=>{
    const selector=panel.locator('[data-choice=focus]');
    await selector.selectOption(await selector.locator('option').filter({hasText:code}).getAttribute('value'));
  };
  await focusOrder('SO-1015');
  await panel.locator('[data-choice=strategy]').selectOption('split');
  await panel.locator('[data-choice=quantity]').fill('4');
  await click('[data-plan=run]');
  await has(/分批沟通 · SO-1015/);
  await has(/未登记客户分批许可/);
  assert.equal(await panel.locator('[data-plan=record]').count(),0);
  await panel.locator('[data-choice=quantity]').fill('17');
  await has(/比较条件已更改/);
  assert.equal(await panel.locator('.ask-card').getByText(/分批沟通 · SO-1015/).count(),0);
  await click('[data-plan=run]');
  await has(/已放行可交数量不足/);
  await focusOrder('SO-1018');
  await panel.locator('[data-choice=strategy]').selectOption('baseline');
  await click('[data-plan=reset]');
  await has(/工时待配置/);
  await click('[data-plan=edit]');
  await click('[data-plan=add-shifts]');
  await panel.locator('[data-field=weekdays]').first().check();
  await panel.locator('[data-field=dispatch]').fill('17:00');
  await click('[data-part=rates] summary');
  await click('[data-plan=add-rates]');
  await panel.locator('[data-field=unit]').fill('3');
  await fits();await snap('143-decision-editor');
  await click('[data-plan=persist]');
  await click('[data-confirm]');
  await has('设置 v1');
  await ask('SO-1018 比较安排',/协调建议/);
  await panel.locator('summary').filter({hasText:'记录本次选择'}).click();
  await panel.locator('[data-reason]').fill('等待核实工位占用');
  await click('[data-plan=record]');
  await click('[data-confirm]');
  await has(/已记录本次选择/);
  // Test-only frozen examples on this disposable desktop. Never rewrite live order dates.
  execFileSync(python,['-c',`
import json,sqlite3,sys,time,uuid
from pathlib import Path
from datetime import datetime,timedelta
from zoneinfo import ZoneInfo
db=Path(sys.argv[1]).resolve()
assert db.parent.parent.name.startswith("browser-") and db.name=="minimom.sqlite3"
today=datetime.now(ZoneInfo("Asia/Shanghai")).date()
with sqlite3.connect(db) as conn:
    rev=conn.execute("select revision from workspaces where workshop_id='main'").fetchone()[0]
    orders=conn.execute("select id,number,delivered from sales_orders where cancel_reason is null order by number").fetchall()
    for lead in (1,3):
        due=(today-timedelta(days=1)).isoformat()
        day=(today-timedelta(days=lead+1)).isoformat()
        rows=[]
        for i,(oid,number,done) in enumerate(orders):
            late=done is None or done>due
            estimate=today.isoformat() if (not late or i%3==1) else due if i%3==0 else None
            rows.append(dict(id=oid,number=number,due=due,manual=due,available=0,outstanding=1,
                aim="dispatch",ready=None,delivery=estimate,latest=None,focus="",signals=[],
                gaps=[] if estimate else ["缺少工位工时"],verdict="late" if estimate else "unknown"))
        # Three historical orders no longer available. The archive must retain them
        # without including them in precision or offering a current order link.
        for k in range(3):
            rows.append(dict(rows[0],id="archived-"+str(k),number="LEGACY-"+str(k)))
        item=dict(day=day,rule="queue-1",rows=rows,zone="Asia/Shanghai")
        conn.execute("insert into decision_records(id,workshop_id,kind,recorded_at,token,revision,profile_version,evidence) values(?,'main','shadow',?,?,?,?,?)",
             (uuid.uuid4().hex,int(time.time())-86400*(lead+1),"shadow-"+day,rev,1,json.dumps(item)))
`,resolve(temp,'primary/minimom.sqlite3')]);
  await ask('查看决策复盘',/暂不采纳/);
  await has(/交期预警核对/);
  await click('[data-days="3"]');
  await panel.locator('[data-days="3"][aria-pressed=true]').waitFor();
  await panel.locator('[data-review-filter]').selectOption('miss');
  await panel.locator('.dr-case summary').filter({hasText:'漏报'}).first().click();
  await panel.locator('.dr-case[open] select').selectOption('duration');
  await click('.dr-case[open] [data-plan=review-note]');
  await click('[data-confirm]');
  await panel.locator('.dr-case summary').filter({hasText:'已归因'}).first().waitFor();
  await panel.locator('[data-review-filter]').selectOption('reviewed');
  await panel.locator('.dr-case').nth(1).waitFor({state:'detached'});
  await panel.locator('.dr-case summary').filter({hasText:'已归因'}).first().click();
  await panel.locator('.dr-case[open]').filter({hasText:'工时估计偏差'}).waitFor();
  await fits();await snap('144-review');
  await page.setViewportSize({width:390,height:805});
  await panel.locator('.dr-case[open]').scrollIntoViewIfNeeded();
  await fits();await snap('145-review-mobile');
  await panel.locator('[data-review-filter]').selectOption('all');
  await panel.locator('.dr-case').nth(7).waitFor();
  const full=panel.locator('[data-history-record]').filter({hasText:'静默试算'}).first();
  await full.locator('summary').click();
  await full.locator('[data-plan=record-page]').last().click();
  await panel.locator('[data-history-record][open] .da-controls small').filter({hasText:/21–/}).waitFor();
  await fits();
  await click('[data-history-record][open] [data-offset="0"]');
  await panel.locator('[data-history-record][open] .da-controls small').filter({hasText:/^1–20/}).waitFor();
  await click('[data-plan=review-page][data-offset="8"]');
  await panel.locator('[data-plan=review-page][data-offset="0"]').waitFor();
  await fits();
  await panel.locator('.dr-case summary').first().click();
  const target=(await panel.locator('.dr-case[open] summary').innerText()).match(/SO-\d+/)[0];
  await click('.dr-case[open] [data-link]');
  if(await panel.locator('[data-confirm]').isVisible())await click('[data-confirm]');
  await q('.fx-drawer:visible').getByText(target,{exact:true}).first().waitFor();
  await q('.fx-drawer:visible').getByText('客户',{exact:true}).first().waitFor();
  await snap('145-order-mobile');
  await q('.ask-launch').click();
  await ask('QC-02 影响哪些订单？',/终检待判/);
  await has(/18 件/);
  await click('[data-new]');
  await ask('比较安排',/日历与工时/);
  await fits();
  await click('[data-plan=edit]');
  await fits();
  await snap('146-editor-mobile');
  assert.deepEqual(writes,[]);
}
