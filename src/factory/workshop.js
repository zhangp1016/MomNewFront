import {signalLabel} from './measurements.js';
import {liveCaption} from './collection.js';
import {stats,filterMatch,stateOf,routeFor,displayPanel,applyDisplay,studioView} from './shop-view.js';
import {bar,btn,esc,hint,icon,link,lookup,primary} from './ui.js';
import {stationDrawer} from './station-detail.js';
import {stationWork,workStatus} from './station-data.js';

import {areaName,areaPicker,canInArea,fullArea,currentArea} from './areas.js';
import {pendingCount} from './transfers.js';
import {buildPlan,roomPlan,sceneItems,vacantStation} from './floor-plan.js';

export function planMap(d,plan,selected,errors,editing=false,options={}){
  const {width,depth,markings,walls}=plan.room;
  const {prefs=studioView,dimmed}=options;
  const side=(prefs.walls?walls:[]).map(w=>'wall-'+w).join(' ');
  return `<div class="fx-floor-wrap"><div class="fx-map fx-floor ${side}" data-markings="${markings&&prefs.markings}" style="--ratio:${width/depth};--gx:${100/width}%;--gz:${100/depth}%" aria-label="车间平面图">
    ${sceneItems(d,plan,errors).filter(i=>i.device||prefs.fixtures).map(i=>{
      const type=editing?'data-pick':i.device?'data-do="locate" data-id':'data-facility';
      const tag=i.device||editing?'button':'span';
      return `<${tag} ${type}="${esc(i.id)}" class="fx-shape kind-${i.type}" title="${esc(i.label)}" data-invalid="${i.invalid}" data-muted="${!!(i.device&&dimmed?.(i.id))}" aria-pressed="${i.id===selected}"
        data-reserved="${i.reserved}" data-installing="${i.pending}"
        style="left:${(i.x/width+.5)*100}%;top:${(i.z/depth+.5)*100}%;width:${i.modelWidth/width*100}%;height:${i.modelDepth/depth*100}%;--rot:${-i.angle}deg"><b>${esc(i.label)}${i.reserved?'<small>预留</small>':i.pending?'<small>待保存</small>':''}</b></${tag}>`;
    }).join('')}</div></div>`;
}

export function workshop(ctx){
  const {d,s,can,prefs=studioView}=ctx;
  const area=ctx.sceneArea||currentArea(d);
  const local=d.stations.filter(st=>st.areaId===area);
  const stations=local.filter(st=>st.active);
  const station=lookup(stations,s.id);
  const channels=d.channels?.filter(c=>stations.some(st=>st.id===c.stationId))||[];
  const picker=areaPicker(d,area);
  const name=area?areaName(d,area):'未分配工位';
  const layout=roomPlan(d,area)&&buildPlan(d,area);
  const visible=layout?.items.some(i=>i.placed);
  const unplaced=layout?.items.filter(i=>!i.placed).map(i=>i.stationId)||[];
  const full=canInArea(ctx,area,'layout.edit')&&fullArea(d,area);
  const tasks=canInArea(ctx,area,'tasks.read')?(d.tasks||[]).filter(t=>t.areaId===area):null;
  const pending=tasks?pendingCount(d,area):0;
  const incidents=stations.filter(st=>st.openCases&&!vacantStation(d,st));
  const matches=stations.filter(st=>filterMatch(d,st,s.workFilter));
  const directory=matches.map(st=>{
    const filtered=s.workFilter&&tasks?.filter(t=>t.stationId===st.id&&stateOf(t)===s.workFilter);
    if(filtered?.length)return filtered.map(t=>`<div class="fx-pair">${link('locate',st.code,st.id,t.id)}${esc(t.batchNo+' · '+t.name)}</div>`).join('');
    const signal=signalLabel(st);
    const label=vacantStation(d,st)?'预留工位 · 未安装设备':st.openCases?signal+' · '+st.openCases+' 项待核查':
      st.quality!=='missing'&&st.type!=='qc'?signal:st.name;
    const adapter=d.channels?.find(c=>c.stationId===st.id)?.adapter;
    return `<div class="mc-station"><div class="fx-pair">${link('locate',st.code,st.id)}${esc(label)}</div>`+
      (adapter||st.quality==='valid'?`<div class="mc-live"><small data-telemetry="${esc(st.id)}">${esc(liveCaption(st))}</small>
        <small>${esc(adapter?.protocol||'')}</small></div>`:'')+'</div>';
  }).join('')||hint('当前筛选下没有匹配的工位。');
  const heading=`<div class="workshop-heading fx-scene-heading">
    ${picker||`<h2>${esc(name)}</h2>`}
    <button type="button" data-do="toggle-overview" aria-label="展开或收起车间概况"
      aria-expanded="${!station}" aria-controls="overview-body">${icon(station?'plus':'minus')}</button></div>`;
  const overview=`${heading}
    <div id="overview-body" ${station?'hidden':''}>
    <div id="kpis" class="fx-stats">${stats(tasks,stations,s.workFilter)}</div>
    ${channels.length?`<button type="button" data-do="mc-board" class="mc-shop"><span>${icon('machine')}多机监测</span>
      <b>${stations.filter(st=>st.quality==='valid').length} / ${channels.length} 数据有效</b>${icon('arrow')}</button>`:''}
    ${incidents.length?bar(...incidents.slice(0,3).map(st=>btn('monitor-incidents',st.code+' · '+st.openCases+' 项监护待核查',st.id,'warning','ui-link'))):''}
    ${pending?bar(btn('area-transfers','待交接 · '+pending+' 批',area,'process','ui-link')):''}
    ${unplaced.length?hint(unplaced.length+' 个工位待摆放，可从工位列表查看'):''}
    <details class="machine-directory"><summary>${icon('list')} 工位列表 ${icon('chevron')}</summary>${directory}</details></div>`;
  const board=tasks?btn('production-board','生产大屏',area,'machine',visible?'fx-camera':'ui-secondary'):'';
  const toolbar=bar(...[['angle','斜视','product'],['top','俯视','layout'],['reset','复位','reset'],['pan','平移','locate'],['plan',s.plan?'三维':'平面','grid']].map(([k,title,i])=>
    btn('camera',title,k,i,'fx-camera '+((s.pan&&k==='pan')||s.camera===k?'is-active':''))),
    btn('display-settings','显示','','sliders','fx-camera '+(s.displayOpen?'is-active':'')),board)+(s.displayOpen?displayPanel(prefs):'');
  const empty=`<section class="fx-start"><div class="fx-start-icon">${icon('shop')}</div>
    <h1>${esc(name)}</h1><p>${full?'添加工位，开始布置车间。':'当前没有可见的启用工位，请联系管理员分配工位。'}</p>
    ${bar(board,full&&primary('view','布置车间','stations','layout'),full&&!local.length&&btn('station.template','使用六工位布局','','grid'))}
    ${full?hint(local.length?'可在编辑布局时重新启用已有工位。':'可添加设备实物、辅助设施或独立工位，也可用六工位布局快速开始。'):''}</section>`;
  const awaiting=`<section class="fx-start"><div class="fx-start-icon">${icon('layout')}</div>
    <h1>车间尚未布置</h1><p>${full?'在账号菜单的「车间布局」中点击「编辑布局」，即可摆放已有工位。':'可在工位列表中查看任务和设备信息。'}</p>${bar(board)}</section>`;
  const result={body:visible?'':stations.length?awaiting:empty,overview:stations.length||visible?overview:picker,
    toolbar:visible?toolbar:'',plan:layout&&visible?planMap(d,layout,s.id,undefined,false,{prefs,dimmed:id=>!filterMatch(d,{id},s.workFilter)}):''};
  if(station)result.drawer=stationDrawer(ctx,station);
  return result;
}

// Keep one Three.js context per page. All signals come from the authenticated service.
export function sceneController(select,fallback){
  let scene,mounting,latest,machines=[],lastLayout='',lastPrefs='',focus='',scope,failed=false;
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
    const area=studio?.areaId||ctx.sceneArea||currentArea(d);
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
    const prefs=studio?studioView:ctx.prefs;
    const settings=JSON.stringify(prefs);
    if(settings!==lastPrefs){applyDisplay(scene,prefs);lastPrefs=settings;}
    const route=!studio&&prefs.route?routeFor(d,s.routeBatch,layout):null;
    const selected=studio?(studio.preview?'':studio.selected):s.id;
    const ids=route?.ids||(!studio?.editing&&layout.some(i=>i.id===selected)?[selected]:[]);
    scene.setEditing(Boolean(studio?.editing&&!studio.preview),selected,!!studio&&!studio.editing);
    scene.setZone(lookup(d.areas,area)?.code);
    scene.setTheme(document.documentElement.dataset.theme==='light');
    scene.setPan(studio?studio.pan:s.pan);
    scene.update(m=>{
      const a=lookup(d.stations,m.id),t=a&&ctx.can('tasks.read')&&stationWork(d,a.id)[0];
      const dimmed=!studio&&(route?!ids.includes(m.id):!filterMatch(d,m,s.workFilter));
      const label=m.reserved?'预留工位':m.pending?'待保存':signalLabel(a);
      const state=['离线','采集过期'].includes(label)?'未采集':label;
      return {state,dimmed,observed:true,task:t?workStatus(t):'',html:`<span class="tag-top"><strong>${esc(m.label)}</strong><span class="pill">${label}${a?.openCases?' · 待核查':''}</span></span>
        <span class="tag-task">${esc(t?t.name+' · '+workStatus(t):m.name)}</span><span class="tag-assignee">${esc(t?.operator||a?.owner||'未分配')}</span>`};
    },ids,selected,route);
    const camera=studio?.camera||s.camera;
    const next=JSON.stringify([area,!!studio,studio?.editing,camera,ids,studio?.reset??s.reset]);
    if(next!==focus){scene.view(camera,ids);focus=next;}
  }
  return {sync,failed:()=>failed,groundPoint:event=>scene?.groundPoint(event)};
}
