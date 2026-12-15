import {defineConfig} from 'vite';
import {readFileSync} from 'node:fs';

const packageFile=new URL('./package.json',import.meta.url);

// The normal build keeps three.js, the machine models and the sample sheet out of the first
// payload. `vite build --mode offline` folds everything back into one script and one stylesheet
// so scripts/build-offline.mjs can inline them into a single HTML file.
export default defineConfig(({mode})=>({
  base:'./',
  plugins:[{
    name:'application-version',
    transformIndexHtml(html){
      const {version}=JSON.parse(readFileSync(packageFile,'utf8'));
      return html.replace('__MOM_VERSION__',version);
    }
  }],
  build:mode==='offline'
    ?{modulePreload:false,assetsInlineLimit:Number.MAX_SAFE_INTEGER,chunkSizeWarningLimit:30000,rollupOptions:{output:{codeSplitting:false}}}
    :{chunkSizeWarningLimit:2000}
}));
