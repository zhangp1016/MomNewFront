import {taskStates} from '../services/contracts.js';
import {bar,btn,esc,group,hint,icon,link,lookup,primary,row,section,tag} from './ui.js';

import {areaLabel,currentArea} from './areas.js';
import {pendingCount} from './transfers.js';

function current(d,id){
  const tasks=d.tasks?.filter(t=>t.stationId===id&&t.state!=='completed')||[];
  return tasks.find(t=>t.state==='running'||t.state==='blocked')||tasks.find(t=>t.state==='ready')||tasks[0];
}
export function workshop({p,d,s,can}){
  const stations=d.stations.filter(st=>st.active);
  const station=lookup(stations,s.id);
  const full=can('layout.edit')&&d.factory.areaFull;
  const tasks=d.tasks||[];
  const overview=`<h2>${esc(areaLabel(d))}</h2>
    <div class="fx-stats">${[['工位',stations.length],['执行中',tasks.filter(t=>t.state==='running').length],
      ['暂停',tasks.filter(t=>t.state==='blocked').length],['待判定',tasks.filter(t=>t.state==='pendingInspection').length]]
      .map(([k,n])=>`<div><strong>${n}</strong><small>${k}</small></div>`).join('')}</div>
    ${pendingCount(d)?bar(btn('view','待交接 · '+pendingCount(d)+' 批','transfers','process','ui-link')):''}
    <details><summary>${icon('list')} 工位列表 ${icon('chevron')}</summary>${stations.map(st=>`<div class="fx-pair">${link('locate',st.code,st.id)}${esc(st.name)}</div>`).join('')}</details>`;
  const toolbar=bar(...[['angle','斜视','product'],['top','俯视','layout'],['reset','复位','reset'],['pan','平移','locate'],['plan',s.plan?'三维':'平面','grid']].map(([k,title,i])=>
    btn('camera',title,k,i,'fx-camera '+((s.pan&&k==='pan')||s.camera===k?'is-active':''))));
  const empty=`<section class="fx-start"><div class="fx-start-icon">${icon('shop')}</div>
    <h1>${esc(areaLabel(d))}</h1><p>${full?'添加工位，开始布置车间。':'当前没有可见的启用工位，请联系管理员分配工位。'}</p>
    ${bar(full&&primary('station.save','新增工位'),full&&!d.stations.length&&btn('station.template','使用六工位布局','','layout'))}
    ${full?hint(d.stations.length?'可从右上角账号菜单的「工位管理」重新启用工位。':'布局模板仅创建工位，不生成生产数据。'):''}</section>`;
  const plan=`<div class="fx-map" aria-label="车间平面图">${stations.map(st=>`<button data-do="locate" data-id="${st.id}" style="left:${(st.x+12)/24*100}%;top:${(st.z+11)/22*100}%" aria-pressed="${st.id===s.id}">${icon('machine')}<b>${esc(st.code)}</b></button>`).join('')}</div>`;
  const result={body:stations.length?'':empty,overview:stations.length?overview:'',toolbar:stations.length?toolbar:'',plan:stations.length?plan:''};
  if(station){
    const work=tasks.filter(t=>t.stationId===station.id&&t.state!=='completed');
    const asset=d.resources?.filter(r=>r.type==='machine').flatMap(r=>r.assets).find(a=>a.stationId===station.id&&a.active);
    result.drawer={title:'工位详情',ref:station.code,symbol:'machine',body:
      section('machine',station.name,station.type==='qc'?'人工工位':'未采集',row('默认负责人',station.owner)+row('绑定实物',asset?.code)+row('位置',station.x+' , '+station.z))+
      section('tasks','关联任务',work.length+' 项',work.map(t=>group(t.product,t.orderNo+' · '+t.name,tag(taskStates[t.state],'info'),row('任务进度',t.done+' / '+t.quantity)+
        bar(link('open-task','查看任务',t.id),can('orders.detail')&&lookup(d.orders,t.orderId)&&link('open-order','订单详情',t.orderId)))).join('')||hint('暂无在制任务。')),
      actions:bar(can('layout.edit')&&btn('station.save','编辑工位',station.id,'edit'),btn('open-station','查看工位档案',station.id,'clipboard'))};
  }
  return result;
}

// Keep one Three.js context for the lifetime of a signed-in page. No simulated machine signals.
export function sceneController(select,fallback){
  let scene,mounting,latest,machines=[],lastLayout='',focus='',scope,failed=false;
  const root=document.querySelector('#world');
  function sync(ctx){
    latest=ctx;
    const {s,d}=ctx;
    if(scope!==ctx.p.scopeRevision){
      scope=ctx.p.scopeRevision;
      if(lastLayout)scene.setLayout([]);
      machines.length=0;
      lastLayout=focus='';
    }
    const stations=d.stations?.filter(a=>a.active)||[];
    const active=s.view==='workshop'&&!s.plan&&stations.length>0&&!failed;
    scene?.setActive(active);
    root.hidden=!active;
    if(!active)return;
    if(!scene){
      if(!mounting)mounting=import('../scene.js').then(({mountScene})=>{
        scene=mountScene(root,machines,code=>select(latest.d.stations.find(st=>st.code===code)?.id),()=>{});
        scene.onContextChange(interrupted=>{if(interrupted){failed=true;fallback();}});
        document.body.dataset.scene='ready';
        sync(latest);
      }).catch(()=>{failed=true;fallback();});
      return;
    }
    const layout=stations.map(a=>({...a,id:a.code,device:true,kind:a.type,model:''}));
    const signature=JSON.stringify(layout);
    if(signature!==lastLayout){
      if(lastLayout)scene.setLayout([]);
      machines.splice(0,machines.length,...layout);
      scene.setLayout(layout);lastLayout=signature;focus='';
    }
    const code=lookup(stations,s.id)?.code;
    const ids=code?[code]:[];
    scene.setZone(lookup(d.areas,currentArea(d))?.code);
    scene.setTheme(document.documentElement.dataset.theme==='light');
    scene.setPan(s.pan);
    scene.update(m=>{
      const a=stations.find(v=>v.code===m.id),t=a&&current(d,a.id);
      const state=a?.type==='qc'?'人工工位':'未采集';
      return {state,task:t?taskStates[t.state]:'',html:`<span class="tag-top"><strong>${esc(m.id)}</strong><span class="pill">${state}</span></span>
        <span class="tag-task">${esc(t?t.name+' · '+taskStates[t.state]:m.name)}</span><span class="tag-assignee">${esc(t?.operator||a?.owner||'未分配')}</span>`};
    },ids,code);
    const next=JSON.stringify([s.camera,code,s.reset]);
    if(next!==focus){scene.view(s.camera,ids);focus=next;}
  }
  return {sync,failed:()=>failed};
}
