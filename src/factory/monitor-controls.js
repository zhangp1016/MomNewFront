import {drawTimeline,palette} from '../monitor/timeline.js';
import {createStationModel} from './station-model.js';

const selectors=['#monitor','.monitor-left','.monitor-right','.monitor-lower','.monitor-investigation','#monitor-bottom-content','.monitor-tabs'];
const partMetrics={spindle:[0,3],table:[2],tool:[3,1],panel:[3]};

export function createMonitor(s,render){
  let panel,station;
  const model=createStationModel(id=>{
    const options=s.monitor;
    options.metrics=partMetrics[id];
    options.analysis=id==='panel'?'joint':'trend';
    options.tab='trend';
    render();
  });
  const chart=new ResizeObserver(draw);
  function draw(){
    if(!panel?.querySelector('#monitor-chart'))return;
    const options={...s.monitor,expanded:s.monitor.view==='analysis'};
    drawTimeline({panel,options,series:[]});
    const colors=palette().ink;
    for(const input of panel.querySelectorAll('[data-monitor-metric]')){
      input.style.accentColor=colors[Number(input.dataset.monitorMetric)];
    }
  }
  function clear(){
    panel=null;station=null;chart.disconnect();model.clear();
  }
  function sync(main,ctx,info){
    chart.disconnect();
    if(!info||s.view!=='monitor')return clear();
    panel=main.querySelector('#monitor');
    station=info.station.id;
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
    return ()=>{
      if(!panel)return;
      if(opened)panel.querySelector('.monitor-left details')?.setAttribute('open','');
      for(const [selector,y,x] of scroll){
        if(selector==='#monitor-bottom-content'&&s.monitor.tab!==tab)continue;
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
    if(!deep)options.range=180;
    if(options.tab==='trend'&&options.analysis==='trend')options.metrics=deep?[3,1,2]:[3,1];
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
        options.tab=id;
        if(id==='events')options.filter='pending';
        break;
      case 'monitor-metric':options.metrics=[Number(id)];options.analysis='trend';options.tab='trend';break;
      case 'monitor-joint':options.tab='trend';options.analysis='joint';break;
      case 'monitor-analysis':options.analysis=id;break;
      case 'eq-issue':s.taskId=id;options.tab='events';options.filter='pending';break;
      case 'eq-filter':options.filter=id;break;
      case 'eq-list':options.history=id==='history';break;
      case 'eq-job':s.taskId=id;s.routeBatch='';options.history=false;break;
      default:return model.click(action,id);
    }
    render();
    const selected=panel.querySelector('.monitor-tabs [aria-pressed=true]');
    const target=panel.querySelector('[data-action="'+action+'"][aria-pressed=true]')||
      panel.querySelector('[data-do="eq-filter"][aria-pressed=true]')||selected;
    target?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest',inline:'nearest'});
    if(['monitor-link','monitor-metric'].includes(action)&&panel.scrollHeight>panel.clientHeight+1)
      panel.querySelector('.monitor-program').scrollIntoView({block:'start'});
  }
  function change(el){
    if(el.matches('[data-monitor-metric]')){
      s.monitor.metrics=[...panel.querySelectorAll('[data-monitor-metric]:checked')].map(i=>Number(i.dataset.monitorMetric));
      panel.querySelectorAll('[data-action=monitor-metric]').forEach(b=>
        b.setAttribute('aria-pressed',String(s.monitor.metrics.includes(Number(b.dataset.id)))));
      draw();
    }else if(el.id==='monitor-range'){
      s.monitor.range=Number(el.value);
      draw();
    }else return false;
    return true;
  }
  function escape(){
    if(!panel)return false;
    if(s.monitor.view==='analysis'){switchMode(false);return true;}
    return model.closePart();
  }
  return {sync,preserve,click,change,clear,escape,visible:model.visible};
}
