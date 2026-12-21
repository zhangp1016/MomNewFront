import {esc} from './ui.js';
import {metrics,metricOrder} from '../monitor/telemetry.js';
import {clamp,clockAt,laneKeys} from './run-trace.js';

const digit=n=>Math.round(n*10)/10;
const text=(x,y,label,cls='',anchor='middle')=>`<text x="${digit(x)}" y="${digit(y)}" text-anchor="${anchor}" class="${cls}">${esc(label)}</text>`;
const line=(x,y,a,b,cls)=>`<path class="${cls}" d="M${digit(x)} ${digit(y)}L${digit(a)} ${digit(b)}"/>`;
const rect=(x,y,w,h,cls,r=0)=>`<rect class="${cls}" x="${digit(x)}" y="${digit(y)}" width="${digit(Math.max(0,w))}" height="${digit(h)}" rx="${r}"/>`;
const pixelWidth=s=>[...s].reduce((n,c)=>n+(c.charCodeAt(0)>255?13:7.4),0);
const laneTitles=['机床状态','程序段','刀具','报警与事件'];

function ceiling(rows,i){
  const max=Math.max(...rows.map(r=>r.values[i]??0),i===3?100:i===1?1:10);
  const order=10**Math.floor(Math.log10(max));
  return [1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*order>=max)*order;
}

function lane(key,rows,x,y,width,height){
  let html='';
  for(let j=0;j<rows.length;){
    const first=rows[j],label=first[key];
    let next=j+1;
    while(next<rows.length&&rows[next][key]===label&&
      (key!=='block'||rows[next].program===first.program)&&rows[next].valid===first.valid)next++;
    const left=Math.max(0,x(first.time)),right=next===rows.length?width:x(rows[next].time);
    const w=right-left;
    const tone=!first.valid?'gap':!label?'neutral':key!=='state'?key:
      first.state==='运行'?'running':first.state==='告警'?'danger':'neutral';
    const val=label||'—';
    if(w>0){
      html+=rect(left,y+1,w-Math.min(1.8,w*.2),height-2,'rt-band rt-'+tone,Math.min(3,w/4));
      if(w>pixelWidth(val)+7)html+=text(left+w/2,y+height/2,val,'rt-'+tone);
    }
    j=next;
  }
  return html;
}

function marks(events,x,y,width){
  let result='',right=-100;
  // All events remain in the picker even when adjacent labels won't fit in the track.
  const pts=events.map(e=>x(e.time));
  for(let i=0;i<events.length;i++){
    const e=events[i],p=pts[i],size=pixelWidth(e.label);
    if(e.tone!=='danger'&&p-right<9)continue;
    const after=pts.slice(i+1,i+2)[0]??width+7;
    const before=i?pts[i-1]:-6;
    const align=after-p>size+15?'start':p-Math.max(right,before)>size+15?'end':'';
    result+=`<g data-marker="${e.index}" class="rt-${e.tone}">${rect(p-6,y-10,12,20,'rt-target')}`+
      (e.tone==='danger'?`<path fill="currentColor" d="M${p} ${y-5}l5 5 -5 5 -5 -5z"/>`:
        `<circle cx="${p}" cy="${y}" r="4" fill="currentColor"/>`);
    if(align)result+=text(p+(align==='start'?8:-8),y,e.label,'rt-event-label',align);
    right=p+(align==='start'?size+9:0);
    result+='</g>';
  }
  return result;
}

function curve(rows,i,x,y){
  // Keep every point (bounded to 4 Hz × 361 s by the devices API), including single
  // sample impulses. Nulls break the path, and isolated readings get their own dot.
  let d='',dots='',last=false;
  for(const [j,row] of rows.entries()){
    const v=row.values[i];
    if(v==null){last=false;continue;}
    const px=digit(x(row.time)),py=digit(y(v));
    if(!last&&rows[j+1]?.values[i]==null)dots+=`<circle cx="${px}" cy="${py}" r="2.5" fill="currentColor"/>`;
    d+=(last?'L':'M')+px+' '+py;
    last=true;
  }
  return `<g class="rt-signal-${i}"><path class="rt-line" d="${d}"/>${dots}</g>`;
}

const ticks=[5000,10000,15000,20000,30000,60000,90000,120000,180000,360000];

// The small inspection plot shares the signal paths and scales with the expanded
// analysis. Only time is shared between tracks. Each retains its physical unit.
export function drawInspectionChart(host,{rows,start,end,markers},selected){
  const w=host.clientWidth,h=host.clientHeight;
  if(w<140||!h)return null;
  const label=w<430?92:w<850?114:132;
  const width=w-label-8,bottom=h-23,track=(bottom-5)/selected.length;
  const x=t=>(t-start)*width/(end-start);
  const axis=[];
  let body='',labels='';
  const intervals=[8,6,5,4,3,2].find(n=>width>=n*108&&(end-start)%(1000*n)===0)||1;
  for(let n=0;n<=intervals;n++){
    const t=start+(end-start)*n/intervals,p=x(t);
    body+=line(p,12,p,bottom,'rt-guide');
    labels+=text(label+clamp(p,26,width-26),bottom+13,clockAt(t).slice(w<430?3:0),'rt-tick');
  }
  for(const row of rows){
    if(!row.until)continue;
    body+=rect(x(row.time),12,x(row.until)-x(row.time),bottom-12,'rt-shade rt-gap');
  }
  selected.forEach((i,r)=>{
    const top=5+r*track+8,base=top+track-15,max=ceiling(rows,i);
    const y=v=>base-(base-top)*v/max;
    axis[i]=y;
    labels+=text(0,(top+base)/2-9,metrics[i].label,'ip-name rt-signal-'+i,'start')+
      text(0,(top+base)/2+9,metrics[i].unit,'ip-unit','start')+
      text(label-7,top,String(max),'rt-tick','end')+text(label-7,base,'0','rt-tick','end');
    body+=line(0,top,width,top,'rt-guide')+line(0,base,width,base,'rt-grid');
    if(track>=85)body+=line(0,y(max/2),width,y(max/2),'rt-guide');
    body+=curve(rows,i,x,y);
  });
  for(const row of markers){
    const p=x(row.time);
    body+=`<g data-marker="${row.index}">${line(p,10,p,bottom,'rt-pinned')}
      <path fill="currentColor" d="M${p} 0l5 5 -5 5 -5 -5z"/>${rect(p-8,0,16,bottom,'rt-target')}</g>`;
  }
  host.innerHTML=`<svg width="${w}" height="${h}" aria-hidden="true">${labels}
    <svg x="${label}" width="${width}" height="${h}">${body}</svg><g class="rt-focus"></g></svg>`;
  const focus=host.querySelector('.rt-focus');
  function pointer(row){
    if(!row){focus.replaceChildren();return;}
    const px=label+x(row.time);
    let html=line(px,6,px,bottom,'rt-cursor');
    for(const i of selected){
      const v=row.values[i];
      if(v!=null)html+=`<circle cx="${digit(px)}" cy="${digit(axis[i](v))}" r="4.5" class="rt-spot rt-signal-${i}"/>`;
    }
    focus.innerHTML=html;
  }
  return {pointer,time:clientX=>start+clamp((clientX-host.getBoundingClientRect().left-label)/width,0,1)*(end-start)};
}

export function drawRunChart(host,window,precise){
  const {rows,events,start,end}=window;
  const w=host.clientWidth,h=host.clientHeight;
  if(!w||!h)return null;
  const label=w<500?94:w<740?126:147,margin=8,width=w-label-margin;
  const cap=31,band=clamp(Math.floor((h-305)/4),21,28),baseline=cap+band*4+3;
  const bottom=h-26,track=(bottom-baseline)/4;
  const x=t=>(t-start)*width/(end-start);
  const axis=Array(4);
  let body='',labels='';
  for(let r=0;r<4;r++){
    const y=cap+r*band;
    labels+=text(1,y+band/2,laneTitles[r],'rt-caption','start');
    if(r===3)body+=line(0,y+band/2,width,y+band/2,'rt-grid')+marks(events,x,y+band/2,width);
    else body+=lane(laneKeys[r],rows,x,y,width,band);
  }
  for(const row of rows){
    if(row.valid&&!row.messages.some(m=>m.tone==='danger'))continue;
    const from=Math.max(x(row.time),0),to=x(rows[row.index-rows[0].index+1]?.time??end);
    body+=rect(from,baseline,Math.max(1.6,to-from),bottom-baseline,'rt-shade '+(row.valid?'rt-danger':'rt-gap'));
  }
  const span=end-start,step=ticks.find(t=>t>=span/Math.max(1,Math.floor(width/81)))||span;
  for(let t=Math.ceil(start/step)*step;t<=end;t+=step){
    const p=x(t);
    body+=line(p,baseline,p,bottom,'rt-guide');
    labels+=text(label+clamp(p,29,width-29),bottom+15,clockAt(t),'rt-tick');
  }
  metricOrder.forEach((i,r)=>{
    const top=baseline+r*track,base=top+track-10,max=ceiling(rows,i);
    const y=v=>base-(track-22)*v/max;
    axis[i]=y;
    const compact=w<500;
    labels+=text(1,top+track/2-11,metrics[i].label,'rt-caption','start');
    if(!compact){
      labels+=text(label-7,top+12,String(max),'rt-tick','end')+
        text(label-7,base,'0','rt-tick','end');
    }
    labels+=line(0,top,w,top,'rt-grid');
    body+=line(0,y(max/2),width,y(max/2),'rt-guide')+curve(rows,i,x,y);
  });
  labels+=line(0,bottom,w,bottom,'rt-grid');
  host.innerHTML=`<svg width="${w}" height="${h}" aria-hidden="true">
    ${labels}
    <svg x="${label}" y="0" width="${width}" height="${h}">${body}</svg>
    <g class="rt-focus"></g></svg>`;
  const focus=host.querySelector('.rt-focus');
  function pointer(row,pin){
    const px=label+clamp(x(row.time),0,width);
    let html='';
    if(pin&&pin.time>=start&&pin.time<=end){
      const ref=label+x(pin.time);
      html+=line(ref,cap,ref,bottom,'rt-pinned');
      if(Math.abs(ref-px)>75)html+=text(clamp(ref,label,w-8),16,'A','rt-reference');
    }
    html+=line(px,cap-4,px,bottom,'rt-cursor');
    const stamp=clockAt(row.time,precise),size=(precise?100:73)+(pin?14:0);
    const pos=clamp(px,label+size/2,w-size/2);
    html+=rect(pos-size/2,2,size,24,'rt-stamp',5)+text(pos,14,(pin?'B  ':'')+stamp,'rt-stamp-text');
    laneKeys.forEach((key,r)=>{
      const value=row[key]||'—';
      if(pixelWidth(value)<label-64)html+=text(label-8,cap+(r+.5)*band,value,'rt-meta','end');
    });
    metricOrder.forEach((i,r)=>{
      const v=row.values[i];
      const formatted=v==null?'—':String(i===1?v.toFixed(1):digit(v));
      const tight=pixelWidth(formatted)>39;
      html+=`<text x="1" y="${digit(baseline+(r+.5)*track+10)}" class="rt-val rt-signal-${i}${tight?' rt-long':''}">${formatted}<tspan class="rt-unit" dx="4">${metrics[i].unit}</tspan></text>`;
      if(v!=null)html+=`<circle cx="${px}" cy="${digit(axis[i](v))}" r="4.8" class="rt-spot rt-signal-${i}"/>`;
    });
    focus.innerHTML=html;
  }
  return {pointer,time:clientX=>start+clamp((clientX-host.getBoundingClientRect().left-label)/width,0,1)*span};
}
