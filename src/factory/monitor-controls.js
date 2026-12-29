import {palette} from '../monitor/timeline.js';
import {drawMeasurements,observationTime,updateTelemetry} from './measurements.js';
import {stationInfo} from './station-data.js';
import {createStationModel} from './station-model.js';
import {runAnalysis} from './run-analysis.js';
import {paintLive,toggleMetric} from './inspection-panel.js';
import {inspectionTrendView} from './inspection-trend.js';

const selectors=['#monitor','.monitor-left','.monitor-right','.monitor-lower','.monitor-investigation','#monitor-bottom-content','.monitor-tabs'];
const partMetrics={spindle:[0,3],table:[2],tool:[3,1],panel:[3]};

export function createMonitor(s,render,handle){
  let panel,station,readings,connected;
  const timeline=runAnalysis(handle);
  const inspection=inspectionTrendView(handle);
  const model=createStationModel(id=>{
    const options=s.monitor;
    if(connected)options.inspectionMetrics=partMetrics[id];
    else options.metrics=partMetrics[id];
    options.analysis=!connected&&id==='panel'?'joint':'trend';
    options.tab='trend';
    render();
  });
  const chart=new ResizeObserver(draw);
  function draw(){
    if(!panel?.querySelector('canvas#monitor-chart'))return;
    const options={...s.monitor,expanded:s.monitor.view==='analysis'};
    drawMeasurements(panel,options,readings);
    const colors=palette().ink;
    for(const input of panel.querySelectorAll('[data-monitor-metric]')){
      input.style.accentColor=colors[Number(input.dataset.monitorMetric)];
    }
  }
  function clear(){
    panel=null;station=null;readings=null;chart.disconnect();model.clear();timeline.clear();inspection.clear();
  }
  function paint(ctx){
    if(!panel||station!==s.id)return;
    const info=stationInfo(ctx,ctx.d.stations.find(st=>st.id===station),s.taskId);
    readings=info.observations;
    updateTelemetry(panel,info);
    paintLive(panel,info);
    for(const timer of panel.querySelectorAll('[data-mg-remaining]')){
      const left=Math.max(0,Math.ceil((Number(timer.dataset.mgRemaining)-observationTime(readings))/1000));
      if(timer.textContent!==String(left))timer.textContent=left;
      const accept=panel.querySelector('[data-do="mg-accept"]');
      if(accept&&!left)accept.disabled=true;
    }
    model.reading(info.sample);
    inspection.paint(ctx,info);
    timeline.paint(ctx,info);
    draw();
  }
  function sync(main,ctx,info){
    chart.disconnect();
    if(!info||s.view!=='monitor')return clear();
    panel=main.querySelector('#monitor');
    station=info.station.id;
    connected=!!info.channel&&!info.manual;
    readings=info.observations;
    updateTelemetry(panel,info);
    paintLive(panel,info);
    inspection.sync(panel,ctx,info);
    timeline.sync(panel,ctx,info);
    model.sync(main,ctx,info);
    const plot=panel.querySelector('.monitor-chart-wrap');
    if(plot)chart.observe(plot);
    draw();
  }
  // A background refresh or a metric selection should not close a route,
  // jump to the top of a phone screen, or reset the model camera.
  function preserve(){
    if(!panel||s.view!=='monitor'||station!==s.id)return;
    const scroll=selectors.map(selector=>{
      const el=selector==='#monitor'?panel:panel.querySelector(selector);
      return [selector,el?.scrollTop||0,el?.scrollLeft||0];
    });
    const opened=panel.querySelector('.monitor-left details')?.open;
    const tab=panel.querySelector('#monitor-bottom-content')?.dataset.tab;
    const guardPage=panel.querySelector('[data-guard-page]')?.dataset.guardPage;
    const active=panel.contains(document.activeElement)?document.activeElement:null;
    const focused=active?.dataset.mg;
    const reading=active?.closest('[data-action="monitor-metric"]')?.dataset.id;
    const record=active?.dataset.record;
    const trendFocus=active?.closest('.ip-trend')?active:null;
    const choice=active?.matches('.mg-setup button, .mg-grant-edit .mg-choice')?active.dataset:null;
    const expanded=new Set([...panel.querySelectorAll('details[data-evidence][open]')].map(el=>el.dataset.evidence));
    return ()=>{
      if(!panel)return;
      if(trendFocus?.isConnected)trendFocus.focus({preventScroll:true});
      if(record)for(const btn of panel.querySelectorAll('[data-record]')){
        if(btn.dataset.record===record)btn.focus({preventScroll:true});
      }
      if(reading!=null)panel.querySelector('[data-action="monitor-metric"][data-id="'+reading+'"]')?.focus({preventScroll:true});
      if(focused)panel.querySelector('[data-mg="'+focused+'"]')?.focus({preventScroll:true});
      if(choice)for(const btn of panel.querySelectorAll('.mg-setup button, .mg-grant-edit .mg-choice')){
        if(btn.dataset.do===choice.do&&btn.dataset.id===choice.id){
          btn.focus({preventScroll:true});
          break;
        }
      }
      if(opened)panel.querySelector('.monitor-left details')?.setAttribute('open','');
      if(tab===s.monitor.tab)for(const el of panel.querySelectorAll('details[data-evidence]')){
        if(expanded.has(el.dataset.evidence))el.open=true;
      }
      for(const [selector,y,x] of scroll){
        if(selector==='#monitor-bottom-content'&&(s.monitor.tab!==tab||
          guardPage!==panel.querySelector('[data-guard-page]')?.dataset.guardPage))continue;
        const el=selector==='#monitor'?panel:panel.querySelector(selector);
        el?.scrollTo(x,y);
      }
    };
  }
  function switchMode(deep,reset=false){
    const options=s.monitor;
    options.view=deep?'analysis':'inspection';
    if(reset){
      options.tab=panel.dataset.manual==='true'?'events':'trend';
      options.analysis='trend';
    }
    if(connected){
      if(deep&&inspection.target())options.traceAt=inspection.target();
      if(!deep&&options.tab==='trend')options.analysis='trend';
    }else{
      if(!deep)options.range=180;
      if(options.tab==='trend'&&options.analysis==='trend')options.metrics=deep?[3,1,2]:[3,1];
    }
    render(true);
    panel.querySelector('.monitor-modes [aria-pressed=true]')?.focus({preventScroll:true});
  }
  function click(el){
    const {action:shared,do:local,id}=el.dataset;
    const action=local||shared,options=s.monitor;
    switch(action){
      case 'monitor-view':return switchMode(id==='analysis',id==='inspection');
      case 'monitor-expand':return switchMode(options.view!=='analysis');
      case 'monitor-tab':case 'monitor-link':
        if(s.monitor.guard){s.monitor.guard.permit=null;s.monitor.guard.confirm=null;s.monitor.guard.from=null;}
        if(['guard','archive'].includes(id)&&readings?.guard){
          options.view='analysis';
          if(id==='guard'&&action==='monitor-link'){
            const record=el.dataset.record||'';
            if(options.guard){options.guard.tab='review';options.guard.focus=record;}
            else options.guardReview=record||true;
          }
        }
        options.tab=id;
        if(id==='events')options.filter='pending';
        break;
      case 'monitor-metric':
        options.inspectionMetrics=options.tab==='trend'&&options.analysis==='trend'?
          toggleMetric(options.inspectionMetrics,Number(id)):[Number(id)];
        options.analysis='trend';options.tab='trend';
        render();
        panel.querySelector('[data-action="monitor-metric"][data-id="'+id+'"]')?.focus({preventScroll:true});
        return;
      case 'monitor-joint':case 'monitor-analysis':{
        const target=action==='monitor-joint'?'joint':id;
        options.tab='trend';
        if(target==='joint'&&connected){
          options.analysis='trend';
          return switchMode(true);
        }
        options.analysis=target;
        break;
      }
      case 'eq-trace':
        if(panel.querySelector('.ip-trend')){
          if(!options.inspectionMetrics.includes(3)){
            options.inspectionMetrics=[3,options.inspectionMetrics[0]];
            render();
          }
          inspection.locate(id);
          panel.querySelector('.ip-trend').scrollIntoView({block:'nearest'});
          return;
        }
        Object.assign(options,{view:'analysis',tab:'trend',analysis:'trend',traceAt:id});
        break;
      case 'eq-issue':s.taskId=id;options.tab='events';options.filter='pending';break;
      case 'eq-filter':options.filter=id;options.recordLimit=20;break;
      case 'eq-more-orders':options.extraOrders=(options.extraOrders||0)+12;break;
      case 'eq-more-records':options.recordLimit=(options.recordLimit||20)+20;break;
      case 'eq-scope':options.batchOnly=id==='batch';options.recordLimit=20;break;
      case 'eq-list':options.history=id==='history';break;
      case 'eq-job':s.taskId=id;s.routeBatch='';options.history=false;break;
      default:return model.click(action,id);
    }
    render();
    if(['eq-filter','eq-list','eq-scope'].includes(action))panel.querySelector('#monitor-bottom-content')?.scrollTo(0,0);
    const selected=panel.querySelector('.monitor-tabs [aria-pressed=true]');
    const target=panel.querySelector('[data-action="'+action+'"][aria-pressed=true]')||
      panel.querySelector('[data-do="eq-filter"][aria-pressed=true]')||selected;
    target?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest',inline:'nearest'});
    if(action==='monitor-link'&&panel.scrollHeight>panel.clientHeight+1)
      panel.querySelector('.monitor-program').scrollIntoView({block:'start'});
    if(action==='monitor-link'&&id==='guard'&&el.dataset.record&&!readings?.guard){
      const item=[...panel.querySelectorAll('[data-case-id]')].find(row=>row.dataset.caseId===el.dataset.record);
      item?.scrollIntoView({block:'nearest'});
    }
  }
  function change(el){
    if(el.matches('[data-monitor-metric]')){
      s.monitor.metrics=[...panel.querySelectorAll('[data-monitor-metric]:checked')].map(i=>Number(i.dataset.monitorMetric));
      panel.querySelectorAll('[data-action=monitor-metric]').forEach(b=>
        b.setAttribute('aria-pressed',String(s.monitor.metrics.includes(Number(b.dataset.id)))));
      draw();
    }else if(el.id==='monitor-range'){
      if(el.closest('.ip-trend')){inspection.changeRange(Number(el.value));return true;}
      s.monitor.range=Number(el.value);
      draw();
    }else return false;
    return true;
  }
  function escape(){
    if(!panel)return false;
    if(inspection.escape())return true;
    if(timeline.escape())return true;
    if(s.monitor.view==='analysis'){switchMode(false);return true;}
    return model.closePart();
  }
  return {sync,paint,preserve,click,change,clear,escape,visible:model.visible};
}
