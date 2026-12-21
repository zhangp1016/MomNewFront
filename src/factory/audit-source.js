import {request,sitePath} from './api.js';
import {pageRange,pager} from './list-pages.js';

// Small factories already have the entire log in the authorized projection.
// Once the 100-entry preview can be incomplete, search and page in SQL.
export function createAuditBrowser({render,handle}){
  let current;
  function cancel(){
    clearTimeout(current?.timer);
    current?.controller.abort();
    current=null;
  }
  function sync({d,p,s,lists}){
    if(s.view!=='audit'||!d.changes||d.changes.length<100){
      cancel();return;
    }
    const keyword=s.q.trim();
    const state=lists.register('audit','table',keyword);
    const body={revision:d.revision,page:state.page,size:state.size,q:keyword};
    const key=JSON.stringify(body);
    if(current?.source!==d||current.key!==key){
      cancel();
      const controller=new AbortController();
      const pending=current={source:d,key,controller};
      pending.timer=setTimeout(async()=>{
        try{
          const data=await request(sitePath(p)+'/audit/page',{method:'POST',body,person:p,signal:controller.signal});
          if(pending!==current)return;
          pending.data=data;
          state.page=data.page;
          pending.key=JSON.stringify({...body,page:data.page});
        }catch(e){
          if(pending!==current)return;
          pending.error=e.message;
          if(e.status===401||e.status===403||e.code==='revision_conflict')handle(e);
        }
        if(current===pending)render();
      },keyword?160:0);
    }
    const {data,error}=current;
    const items=data?.items||[];
    const range=pageRange(data?.total||0,state.page,state.size);
    lists.use({state,ids:items.map(r=>String(r.revision)),range,selected:-1,serverPaged:true,loading:!error&&!data});
    const bar=pager(range,{name:'audit',fixed:state.fixed,disabled:!data});
    return {items,loading:!error&&!data,error,wrap:(head,content)=>`<div class="lp-head">${head}</div>${content}${bar}`};
  }
  return {sync,cancel};
}
