import assert from 'node:assert/strict';
import test from 'node:test';

// Each import reads the same server markers as a fresh page load.
async function page(url,markers={}){
  const location=globalThis.location,document=globalThis.document;
  try{
    globalThis.location=new URL(url);
    globalThis.document={querySelector:selector=>{
      const name=selector.match(/minimom-(.+)"/)?.[1];
      return {content:markers[name]};
    }};
    return await import('../src/services/site.js?'+encodeURIComponent(url));
  }finally{
    if(document===undefined)delete globalThis.document;
    else globalThis.document=document;
    if(location===undefined)delete globalThis.location;
    else globalThis.location=location;
  }
}

test('Only the local 8200 workspace gets a developer label',async()=>{
  const stable=await page('http://localhost:8100/?port=8200&experience=active');
  assert.equal(stable.development,false);
  assert.equal(stable.siteTitle('MiniMOM'),'MiniMOM');
  assert.equal(stable.siteRoot,'');
  const other=await page('https://example.test:8200/');
  assert.equal(other.development,false);
  const dev=await page('http://localhost:8200/?experience=active',{experience:'available'});
  assert.equal(dev.siteTitle('MiniMOM'),'[开发 8200] MiniMOM');
  assert.equal(dev.siteRoot,'');
  assert.equal(dev.hasTraining,true);
});

test('Development mode does not change the server-selected practice and experience namespaces',async()=>{
  const practice='0123456789abcdef01234567';
  for(const port of [8100,8200]){
    const app='http://127.0.0.1:'+port+'/experience/';
    const shared=await page(app+'?practice='+practice,{experience:'active'});
    assert.equal(shared.siteRoot,'/experience');
    const standalone=await page(app+'p/'+practice+'/',{experience:'active',practice});
    assert.equal(standalone.siteRoot,'/experience/p/'+practice);
    assert.equal(standalone.development,port===8200);
  }
});
