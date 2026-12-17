import {emptyEngineering,withResources,validEngineering,editEngineering} from '../engineering/store.js';
import {identify,identifyOrder} from '../product-identity.js';
import {localStore,serializedWrite,pilot} from './local-store.js';
import {commandRights,identityStamp,requireGrant} from './access.js';
import {changeDirectory,initialDirectory,validDirectory} from '../personnel/directory.js';
import {snapshot,readReport,persistReport} from '../data.js';
import {loadOrders,persistOrders,loadVersions,persistVersions,processTransition} from '../workflow.js';
import {loadCatalog,persistCatalog,productReference} from '../catalog.js';
import {loadCategories,migrateCatalog,persistCategories} from '../categories.js';
import {readLayout,saveLayout} from '../layout.js';

const orderRights=new Set(['changes.manage','orders.plan','quality.decide','deliveries.create','tasks.report','demo.reset']);
function stamp(entity,person,details={}){
  if(!entity.history?.length)return entity;
  const history=entity.history.slice();
  history[history.length-1]={...history.at(-1),id:crypto.randomUUID(),...identityStamp(person),
    recordedAt:new Date().toISOString(),...details};
  return {...entity,history};
}

function saveVersion(versions,version,person,catalog){
  const files=version.files.map(file=>({...file,id:file.id??crypto.randomUUID()}));
  const productId=productReference(version.name,catalog,version.productId);
  const record=stamp({...version,productId,files},person,{
    versionId:version.id,version:version.version,fileIds:files.map(file=>file.id)
  });
  const next=[...versions.filter(v=>v.id!==version.id),record];
  persistVersions(next);
  return next;
}

// A role can change while waiting for another browser tab's write lock.
// Check authorization again inside the lock, before changing any data.
export function createDemoRepository(identity){
  function commit(right,work){
    const requested=identity();
    requireGrant(requested,right);
    return serializedWrite(()=>{
      const person=identity();
      requireGrant(person,right);
      if(person.id!==requested.id)throw new Error('账号已切换，请重新提交。');
      if(person.roleIds)localStore.check('people');
      return work({...person,actionRight:right});
    });
  }
  return {
    load(){
      const engineering=withResources(localStore.read('engineering',emptyEngineering,value=>validEngineering(withResources(value))));
      const report=readReport(),custom=loadOrders(pilot==='valve-ready'?engineering.pilotOrder:null),versions=loadVersions(),categories=loadCategories();
      const current=snapshot(report,custom),catalog=migrateCatalog(loadCatalog(versions,current),categories);
      return {engineering,report,custom,current:current.map(o=>identifyOrder(o,catalog)),
        versions:versions.map(v=>identify(v,catalog)),categories,catalog,layout:readLayout()};
    },
    people:{
      load:()=>localStore.read('people',initialDirectory,validDirectory),
      async change(directory,request,context,confirmHandover){
        const result=changeDirectory(directory,request,identity(),context);
        // Validate first. No write lock is held while waiting for the operator.
        if(result.handovers.length&&!await confirmHandover?.(result.handovers))return null;
        return commit('people.manage',()=>{
          localStore.write('people',result.next,'layout','orders','report');
          return result;
        });
      }
    },
    engineering:{
      change(state,right,command){
        if(!['drawings.receive','products.edit','versions.review','versions.publish','quality.decide','resources.edit','assets.edit','gauges.calibrate'].includes(right))
          throw new Error('技术资料操作权限未定义。');
        return commit(right,person=>{
          localStore.check('engineering','catalog','versions','orders','report','layout');
          const change=editEngineering(state,person,command);
          localStore.write('engineering',change.next);
          return change;
        });
      }
    },
    orders:{
      change(right,previous,update){
        if(!orderRights.has(right))throw new Error('订单操作权限未定义。');
        return commit(right,person=>{
          localStore.check('orders','report','versions','layout','catalog','engineering');
          const result=update();
          let {report,custom,catalog}=previous();
          if(result.report){
            if(!['tasks.report','demo.reset'].includes(right))throw new Error('当前操作无法修改终检演示。');
            report=result.report;
            persistReport(report);
          }else{
            const order=stamp(result.order,person);
            custom=[...custom.filter(item=>item.id!==order.id),order].sort((a,b)=>a.id.localeCompare(b.id));
            persistOrders(custom);
          }
          return {custom,report,current:snapshot(report,custom).map(o=>catalog?identifyOrder(o,catalog):o)};
        });
      }
    },
    products:{
      save:next=>commit('products.edit',()=>persistCatalog(next)),
      categories:next=>commit('products.edit',()=>persistCategories(next)),
      draft:(versions,draft,catalog)=>commit('products.edit',person=>{
        localStore.check('catalog','versions','layout');
        if(draft.lifecycle!=='草稿'||!['草稿','已退回',undefined].includes(versions.find(v=>v.id===draft.id)?.lifecycle))
          throw new Error('仅可保存新草稿或修改未通过审核的版本。');
        return saveVersion(versions,draft,person,catalog);
      }),
      transition:(versions,id,action,note,catalog)=>commit(commandRights['pv-'+action],person=>{
        localStore.check('catalog','versions','layout');
        const version=processTransition(versions.find(v=>v.id===id),action,note,versions);
        return saveVersion(versions,version,person,catalog);
      })
    },
    layout:{save:next=>commit('layout.edit',()=>saveLayout(next))}
  };
}
