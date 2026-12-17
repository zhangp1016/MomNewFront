import {scopeGrants,resource,readEngineering,engineeringReads,resourceTypes} from './engineering-api.js';
import {ApiError,createReader} from './http.js';
import {dateIndex,stages} from '../order-timeline.js';
import {metrics,orderStates} from './order-query.js';
import {identity,collection,detail,station,product,task,version,orderRow,orderDetail,summary,ensure} from './contracts.js';

const resources={resources:['resources',resource],workshop:['stations',station],process:['products',product],operator:['tasks',task]};
const readGrants={...scopeGrants,workshop:'stations.read',orders:'orders.read',process:'products.read',
  operator:'tasks.read',order:'orders.detail',version:'versions.read'};
export function canRead(person,view){
  return Boolean(Object.hasOwn(readGrants,view)&&person?.grants.includes(readGrants[view]));
}
function path(person,view){
  if(!canRead(person,view))throw new ApiError('forbidden');
  return ['workshops',person.workshop.id];
}
export function orderCriteria({filter,stageFilter,metric,orderSort,customer}){
  ensure(['all',...stages.map(s=>s.id)].includes(stageFilter)&&['all',...metrics].includes(metric));
  ensure(['id','due'].includes(orderSort));
  const state=filter==='异常订单'?'exception':Object.keys(orderStates).find(key=>orderStates[key]===filter);
  ensure(filter==='全部'||state);
  const scope={stage:stageFilter==='all'?undefined:stageFilter,state,customerId:customer||undefined};
  return {scope,query:{...scope,metric:metric==='all'?undefined:metric,sort:orderSort}};
}
function append(page,previous,key){
  if(previous&&(previous.key!==key||previous.snapshotId!==page.snapshotId||previous.total!==page.total))
    throw new ApiError('conflict');
  const items=previous?[...previous.items,...page.items]:page.items;
  const consumed=previous?[...previous.consumed,previous.nextCursor]:[];
  ensure(new Set(items.map(row=>row.id)).size===items.length);
  ensure(page.nextCursor?items.length<page.total&&!consumed.includes(page.nextCursor):items.length===page.total);
  return {...page,items,consumed,key};
}

export function createApiRepository(read=createReader()){
  const scoped=person=>(parts,opts)=>read(parts,{...opts,scope:person.scopeRevision});
  const pageOf=async(person,view,endpoint,query,parser,signal,previous)=>{
    const parts=[...path(person,view),endpoint];
    const key=JSON.stringify([person.id,person.workshop.id,person.scopeRevision,view,query]);
    if(previous&&(!previous.nextCursor||key!==previous.key))throw new ApiError('conflict');
    const data=await scoped(person)(parts,{signal,query:{...query,limit:36,cursor:previous?.nextCursor,snapshotId:previous?.snapshotId}});
    return append(collection(data,person,parser),previous,key);
  };
  return {
    async me(signal){
      try{return identity(await read(['me'],{signal}));}
      catch(error){
        if(error.code==='notFound')throw new ApiError('unconfigured',error);
        throw error;
      }
    },
    async list(person,view,options,signal,previous=null){
      if(view!=='orders'){
        if(!Object.hasOwn(resources,view))throw new ApiError('forbidden');
        const [endpoint,parser]=resources[view];
        const query={};
        if(view==='resources'){
          if(options?.type){ensure(Object.hasOwn(resourceTypes,options.type));query.type=options.type;}
          if(options?.purpose){ensure(['cam','nc-simulation','display','engineering'].includes(options.purpose));query.purpose=options.purpose;}
          if(options?.target){ensure(typeof options.target==='string');query.target=options.target;}
        }
        return pageOf(person,view,endpoint,query,parser,signal,previous);
      }
      const {scope,query}=orderCriteria(options);
      const page=await pageOf(person,view,'orders',query,orderRow,signal,previous);
      const aggregate=previous?.aggregate??summary(await scoped(person)([...path(person,view),'orders','summary'],
        {signal,query:{...scope,snapshotId:page.snapshotId}}),person);
      if(page.snapshotId!==aggregate.snapshotId)throw new ApiError('conflict');
      const matched=options.metric==='all'?aggregate.scopeCount:aggregate.counts[options.metric];
      ensure(matched===page.total);
      ensure(!options.customer||aggregate.customers.some(c=>c.id===options.customer));
      for(const row of page.items){
        ensure(!scope.customerId||row.order.customerId===scope.customerId);
        ensure(!scope.stage||scope.stage===row.stage);
        if(scope.state==='exception')ensure(row.risks.some(r=>r.type==='exception'));
        else if(scope.state)ensure(row.order.state===orderStates[scope.state]);
      }
      return {...page,aggregate,model:{...aggregate,matched,visible:page.items,nextCursor:page.nextCursor,
        today:dateIndex(person.workshop.businessDate)}};
    },
    async get(person,view,id,signal){
      if(Object.hasOwn(engineeringReads,view))return readEngineering(scoped(person),path(person,view),view,id,person,signal);
      if(view!=='order'&&view!=='version')throw new ApiError('forbidden');
      const parts=[...path(person,view),view==='order'?'orders':'versions',id];
      return detail(await scoped(person)(parts,{signal}),person,id,view==='order'?orderDetail:version);
    }
  };
}
