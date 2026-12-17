import {sourceFor} from './services/source.js';

function startupError(message){
  const root=document.querySelector('#app');
  const title=document.createElement('h1'),detail=document.createElement('p');
  title.textContent='MiniMOM';
  detail.setAttribute('role','alert');
  detail.textContent=message;
  const retry=document.createElement('button');
  retry.textContent='重新加载';
  retry.onclick=()=>location.reload();
  root.replaceChildren(title,detail,retry);
}

async function start(){
  const source=sourceFor({apiOnly:__MOM_API_ONLY__,offline:__MOM_OFFLINE__||location.protocol==='file:',
    samples:import.meta.env.DEV,search:location.search});
  document.body.dataset.source=source;
  if(__MOM_API_ONLY__ && document.querySelector('meta[name="minimom-service"][content="factory"]') &&
     new URLSearchParams(location.search).get('view')!=='readonly'){
    const {mountFactory}=await import('./factory/app.js');
    await mountFactory();
    return;
  }
  if(!__MOM_API_ONLY__&&source==='demo'){
    if(new URLSearchParams(location.search).get('case')==='valve-ready'){
      const {initializeExample}=await import('./engineering/pilot.js');
      try{await initializeExample();}
      catch(error){
        startupError('无法准备独立演示数据。请检查浏览器存储和可用空间。'+error.message);
        return;
      }
    }
    await import('./main.js');
  }else if(!__MOM_OFFLINE__&&(source==='api'||source==='sample')){
    const {mountApi}=await import('./api-app.js');
    mountApi({source,locked:__MOM_API_ONLY__});
  }else startupError('数据源不可用，请核对访问地址。');
}
start().catch(error=>{
  console.error(error);
  startupError('前端资源加载失败，请重试。');
});
