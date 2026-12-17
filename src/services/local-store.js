// Domain records keep their v1 keys. Reading defaults never writes them back.
const requested=new URLSearchParams(globalThis.location?.search).get('case');
export const pilot=['valve','valve-ready'].includes(requested)?requested:null;
export const namespaced=key=>pilot?'minimom-'+pilot+':'+key:key;
const rawKeys={
  people:'workshop-people-v1',
  engineering:'workshop-engineering-v1',
  orders:'workshop-orders-v1',
  versions:'workshop-process-versions-v1',
  catalog:'workshop-product-catalog-v1',
  categories:'workshop-product-categories-v1',
  report:'workshop-demo-v1',
  layout:'workshop-layout-v1'
};
export const keys=Object.freeze(Object.fromEntries(Object.entries(rawKeys).map(([id,key])=>[id,namespaced(key)])));
const titles={people:'人员与工位',engineering:'技术资料与资源',orders:'订单',versions:'工艺版本',catalog:'产品档案',categories:'产品分类',report:'终检记录',layout:'车间布局'};

export function createLocalStore(resolve=()=>globalThis.localStorage){
  // Keep the exact bytes that built the screen. Never save over a newer tab or a damaged record.
  const known=new Map(),issues=new Map();
  let changed=()=>{};
  function issue(name,kind){
    const reason={
      unavailable:'无法访问浏览器本地存储，请检查浏览器设置。',
      invalid:'本地数据格式异常，原始记录已保留。当前显示演示数据，请先恢复原始记录。',
      newer:'已由其他标签页更新。请保留需要的填写内容，再读取更新。',
      full:'浏览器存储空间不足。请缩小附件或释放空间后重试。'
    }[kind];
    const message=kind==='unavailable'?reason:titles[name]+(kind==='newer'?reason:' · '+reason);
    issues.set(name,{kind,message});changed();
    return new Error(message);
  }
  function get(name){
    try{return resolve().getItem(keys[name]);}catch{throw issue(name,'unavailable');}
  }
  function read(name,fallback,valid){
    let raw;
    try{raw=get(name);}catch{return fallback();}
    known.set(name,raw);
    // A previous quota error is only cleared by a successful write.
    if(issues.get(name)?.kind!=='full')issues.delete(name);
    if(raw==null)return fallback();
    try{
      const value=JSON.parse(raw);
      if(valid(value))return value;
    }catch{ /* Malformed JSON is handled like a failed structural check. */ }
    issue(name,'invalid');
    return fallback();
  }
  function check(...names){
    for(const name of names){
      const problem=issues.get(name);
      if(problem&&problem.kind!=='full')throw new Error(problem.message);
      const raw=get(name);
      if((known.get(name)??null)!==raw)throw issue(name,'newer');
    }
  }
  function write(name,value,...dependencies){
    check(name,...dependencies);
    const raw=JSON.stringify(value);
    try{resolve().setItem(keys[name],raw);}
    catch(error){throw issue(name,error?.name==='QuotaExceededError'?'full':'unavailable');}
    known.set(name,raw);
    if(issues.delete(name))changed();
  }
  function external(key){
    const name=Object.keys(keys).find(n=>keys[n]===key);
    if(!name&&key!==null)return false;
    const affected=name?[name]:Object.keys(keys);
    let pending=false;
    for(const id of affected){
      try{
        if(known.has(id)&&known.get(id)!==get(id)){issue(id,'newer');pending=true;}
      }catch{pending=true;}
    }
    return pending;
  }
  return {
    read,write,check,external,
    problems:()=>[...issues.values()],
    observe(listener){changed=listener;}
  };
}

export const localStore=createLocalStore();

// Serialize read/check/commit across supporting same-origin tabs. Keep the original lock name.
export function serializedWrite(commit){
  const locks=globalThis.navigator?.locks;
  return locks?locks.request('minimom-orders',commit):commit();
}

// Display settings and simulated statistics are optional. They never block business records.
export function readPreference(key){
  try{return globalThis.localStorage.getItem(key);}catch{return null;}
}
export function savePreference(key,value){
  try{globalThis.localStorage.setItem(key,value);return true;}catch{return false;}
}
