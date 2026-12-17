import {defineConfig,loadEnv} from 'vite';
import {contractSamples} from './scripts/contract-samples.mjs';
import {readFileSync} from 'node:fs';

const packageFile=new URL('./package.json',import.meta.url);

// The normal build keeps three.js, the machine models and the sample sheet out of the first
// payload. `vite build --mode offline` folds everything back into one script and one stylesheet
// so scripts/build-offline.mjs can inline them into a single HTML file.
export default defineConfig(({mode})=>{
  const source=loadEnv(mode,process.cwd(),'VITE_').VITE_DATA_SOURCE??'demo';
  if(!['demo','api'].includes(source))throw new Error('VITE_DATA_SOURCE must be demo or api.');
  const apiOnly=mode==='api'||source==='api',offline=mode==='offline';
  if(apiOnly&&offline)throw new Error('The offline demo cannot be built with VITE_DATA_SOURCE=api.');
  return {
    base:'./',
    define:{__MOM_API_ONLY__:JSON.stringify(apiOnly),__MOM_OFFLINE__:JSON.stringify(offline)},
    plugins:[!apiOnly&&!offline&&contractSamples(),{
      name:'application-version',
      transformIndexHtml(html){
        const {version}=JSON.parse(readFileSync(packageFile,'utf8'));
        const tag=apiOnly?'<meta name="minimom-client" content="api">':'';
        return html.replace('__MOM_VERSION__',version).replace('</head>',tag+'</head>');
      }
    }],
    build:mode==='offline'
      ?{modulePreload:false,assetsInlineLimit:Number.MAX_SAFE_INTEGER,chunkSizeWarningLimit:30000,rollupOptions:{output:{codeSplitting:false}}}
      :{chunkSizeWarningLimit:2000}
  };
});
