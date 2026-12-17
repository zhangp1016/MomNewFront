import {taskStates} from '../services/contracts.js';
import {bar,btn,esc,hint,icon,link,lookup,primary} from './ui.js';
import {stationDrawer} from './station-detail.js';
import {stationWork} from './station-data.js';

import {areaLabel,currentArea} from './areas.js';
import {pendingCount} from './transfers.js';
import {buildPlan,roomPlan,sceneItems} from './floor-plan.js';

export function planMap(d,plan,selected,errors,editing=false){
  const {width,depth,markings,walls}=plan.room;
  const side=walls.map(w=>'wall-'+w).join(' ');
  return `<div class="fx-floor-wrap"><div class="fx-map fx-floor ${side}" data-markings="${markings}" style="--ratio:${width/depth};--gx:${100/width}%;--gz:${100/depth}%" aria-label="车间平面图">
    ${sceneItems(d,plan,errors).map(i=>{
      const type=editing?'data-pick':i.device?'data-do="locate" data-id':'data-facility';
      const tag=i.device||editing?'button':'span';
      return `<${tag} ${type}="${esc(i.id)}" class="fx-shape kind-${i.type}" title="${esc(i.label)}" data-invalid="${i.invalid}" aria-pressed="${i.id===selected}"
        style="left:${(i.x/width+.5)*100}%;top:${(i.z/depth+.5)*100}%;width:${i.modelWidth/width*100}%;height:${i.modelDepth/depth*100}%;--rot:${-i.angle}deg"><b>${esc(i.label)}</b></${tag}>`;
    }).join('')}</div></div>`;
}

export function workshop(ctx){
  const {d,s,can}=ctx;
  const stations=d.stations.filter(st=>st.active);
  const station=lookup(stations,s.id);
  const area=currentArea(d);
  const layout=roomPlan(d,area)&&buildPlan(d,area);
  const visible=layout?.items.some(i=>i.placed);
  const unplaced=layout?.items.filter(i=>!i.placed).map(i=>i.stationId)||[];
  const full=can('layout.edit')&&d.factory.areaFull;
  const tasks=can('tasks.read')?d.tasks||[]:null;
  const overview=`<h2 class="workshop-heading"><button type="button" data-do="toggle-overview"
    aria-expanded="${!station}" aria-controls="overview-body">${esc(areaLabel(d))}${icon('chevron')}</button></h2>
    <div id="overview-body" ${station?'hidden':''}>
    <div id="kpis" class="fx-stats">${[['工位',stations.length],['执行中',tasks?.filter(t=>t.state==='running').length??'—'],
      ['暂停',tasks?.filter(t=>t.state==='blocked').length??'—'],['待判定',tasks?.filter(t=>t.state==='pendingInspection').length??'—']]
      .map(([k,n])=>`<div><strong>${n}</strong><span>${k}</span></div>`).join('')}</div>
    ${pendingCount(d)?bar(btn('view','待交接 · '+pendingCount(d)+' 批','transfers','process','ui-link')):''}
    ${unplaced.length?hint(unplaced.length+' 个工位待摆放，可从工位列表查看'):''}
    <details class="machine-directory"><summary>${icon('list')} 工位列表 ${icon('chevron')}</summary>${stations.map(st=>`<div class="fx-pair">${link('locate',st.code,st.id)}${esc(st.name)}</div>`).join('')}</details></div>`;
  const toolbar=bar(...[['angle','斜视','product'],['top','俯视','layout'],['reset','复位','reset'],['pan','平移','locate'],['plan',s.plan?'三维':'平面','grid']].map(([k,title,i])=>
    btn('camera',title,k,i,'fx-camera '+((s.pan&&k==='pan')||s.camera===k?'is-active':''))));
  const empty=`<section class="fx-start"><div class="fx-start-icon">${icon('shop')}</div>
    <h1>${esc(areaLabel(d))}</h1><p>${full?'添加工位，开始布置车间。':'当前没有可见的启用工位，请联系管理员分配工位。'}</p>
    ${bar(full&&primary('view','布置车间','stations','layout'),full&&!d.stations.length&&btn('station.template','使用六工位布局','','grid'))}
    ${full?hint(d.stations.length?'可在编辑布局时重新启用已有工位。':'从资源库选择模型，或用六工位布局快速开始。'):''}</section>`;
  const awaiting=`<section class="fx-start"><div class="fx-start-icon">${icon('layout')}</div>
    <h1>车间尚未布置</h1><p>${full?'在账号菜单的「车间布局」中点击「编辑布局」，即可摆放已有工位。':'可在工位列表中查看任务和设备信息。'}</p></section>`;
  const result={body:visible?'':stations.length?awaiting:empty,overview:stations.length||visible?overview:'',
    toolbar:visible?toolbar:'',plan:layout&&visible?planMap(d,layout,s.id):''};
  if(station)result.drawer=stationDrawer(ctx,station);
  return result;
}

// Keep one Three.js context for the lifetime of a signed-in page. No simulated machine signals.
export function sceneController(select,fallback){
  let scene,mounting,latest,machines=[],lastLayout='',focus='',scope,failed=false;
  const root=document.querySelector('#world');
  function sync(ctx,studio=null){
    latest={ctx,studio};
    const {s,d}=ctx;
    if(scope!==ctx.p.scopeRevision){
      scope=ctx.p.scopeRevision;
      if(lastLayout)scene.setLayout([]);
      machines.length=0;
      lastLayout=focus='';
    }
    const area=studio?.areaId||currentArea(d);
    const plan=studio?.plan||(s.view==='workshop'&&roomPlan(d,area)&&buildPlan(d,area));
    const active=Boolean(plan&&!failed&&(studio?studio.camera!=='plan':!s.plan&&plan.items.some(i=>i.placed)));
    scene?.setActive(active);
    root.hidden=!active;
    if(!active)return;
    if(!scene){
      if(!mounting)mounting=import('../scene.js').then(({mountScene})=>{
        scene=mountScene(root,machines,id=>latest.studio?latest.studio.select(id):select(id),
          (id,x,z)=>latest.studio?.move(id,x,z),item=>{
            const actor=latest.ctx.p;
            return import('./display-glb.js').then(m=>m.loadAppearance(actor,item));
          });
        scene.onContextChange(interrupted=>{
          failed=interrupted;
          if(interrupted)(latest.studio?.fallback||fallback)();
        });
        document.body.dataset.scene='ready';
        sync(latest.ctx,latest.studio);
      }).catch(()=>{failed=true;(latest.studio?.fallback||fallback)();});
      return;
    }
    const layout=sceneItems(d,plan,studio?.errors);
    const signature=JSON.stringify(layout);
    scene.setRoom(plan.room);
    if(signature!==lastLayout){
      machines.splice(0,machines.length,...layout);
      scene.setLayout(layout);
      lastLayout=signature;
    }
    const selected=studio?(studio.preview?'':studio.selected):s.id;
    const ids=!studio?.editing&&layout.some(i=>i.id===selected)?[selected]:[];
    scene.setEditing(Boolean(studio?.editing&&!studio.preview),selected,!!studio&&!studio.editing);
    scene.setZone(lookup(d.areas,area)?.code);
    scene.setTheme(document.documentElement.dataset.theme==='light');
    scene.setPan(studio?studio.pan:s.pan);
    scene.update(m=>{
      const a=lookup(d.stations,m.id),t=a&&ctx.can('tasks.read')&&stationWork(d,a.id)[0];
      const state=a?.type==='qc'?'人工工位':'未采集';
      return {state,task:t?taskStates[t.state]:'',html:`<span class="tag-top"><strong>${esc(m.label)}</strong><span class="pill">${state}</span></span>
        <span class="tag-task">${esc(t?t.name+' · '+taskStates[t.state]:m.name)}</span><span class="tag-assignee">${esc(t?.operator||a?.owner||'未分配')}</span>`};
    },ids,selected);
    const camera=studio?.camera||s.camera;
    const next=JSON.stringify([area,!!studio,studio?.editing,camera,ids,studio?.reset??s.reset]);
    if(next!==focus){scene.view(camera,ids);focus=next;}
  }
  return {sync,failed:()=>failed,groundPoint:event=>scene?.groundPoint(event)};
}
