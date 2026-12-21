import {test} from 'node:test';
import assert from 'node:assert/strict';
import {guardWorkspace,guardArchive} from '../src/factory/guard-workspace.js';
import {guardState,templates} from '../src/factory/guard-policy.js';

function scene(rights){
  const rules=Object.fromEntries(Object.entries(templates).map(([key,meta])=>{
    const [threshold,count]=meta.levels[1];
    return [key,{threshold,count,enabled:true,mode:'alert',action:null}];
  }));
  const guard={rights,ready:true,runs:[],permits:{},templates:rules};
  const channel={stationId:'A',id:'C'},observations={guard,channel};
  const ctx={s:{id:'A',monitor:{}},d:{observations},can:()=>false};
  const info={station:{code:'A',name:'车床'},channel,observations};
  return {guard,state:guardState(ctx),view:()=>guardWorkspace(ctx,info),archive:()=>guardArchive(ctx,info,'')};
}

test('非管理员可查看本机许可，未授权时只引导联系管理员',()=>{
  const {state,view,archive}=scene({configure:true,operate:true,authorize:false});
  state.tab='adaptive';
  assert.match(view(),/查看设备许可/);
  assert.match(view(),/请联系管理员/);
  assert.doesNotMatch(view(),/去设备档案授权/);
  state.from={tab:'adaptive',key:'adaptive',mode:'manual'};
  assert.match(archive(),/data-permit="adaptive" data-target="true"/);
  assert.doesNotMatch(archive(),/data-do="mg-(permit|revoke|save-permit)"/);
});

test('有自适应进给许可但人员没有操作权时仅能试算',()=>{
  const {guard,state,view}=scene({authorize:false,configure:false,operate:false});
  state.tab='adaptive';
  guard.permits.adaptive={level:'manual',until:Date.now()+60000};
  const html=view();
  assert.match(html,/data-access="ready"/);
  assert.match(html,/当前角色仅可试算/);
  assert.match(html,/data-do="mg-start"[^>]+disabled/);
  assert.doesNotMatch(html,/data-do="mg-archive"/);
});

test('自动请求草稿只检查所选动作，打开档案不默认选择自动授权',()=>{
  const {guard,state,view,archive}=scene({authorize:true,configure:true,operate:true});
  const base=guard.templates.breakage;
  state.drafts.breakage={base,rule:{...base,mode:'auto',action:'stop'}};
  guard.permits.hold={level:'auto',until:Date.now()+60000};
  assert.match(view(),/data-access="missing"/);
  assert.match(view(),/data-do="mg-apply"[^>]+disabled/);
  state.from={tab:'templates',key:'stop',mode:'auto'};
  state.permit={key:'stop',level:'manual'};
  assert.match(archive(),/data-do="mg-level-permit" data-id="manual"[^>]*aria-pressed="true"/);
  assert.match(archive(),/需在此选择「含自动请求」/);
  state.permit.level='auto';
  assert.doesNotMatch(archive(),/需在此选择/);
  assert.match(archive(),/仍须在模板中单独应用/);
  assert.equal(guard.templates.breakage.mode,'alert');
});
