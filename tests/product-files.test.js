import {test} from 'node:test';
import assert from 'node:assert/strict';
import {productFiles} from '../src/factory/product-files.js';

test('the current drawing comes first and other visible documents stay available for traceability',()=>{
  const old={kind:'drawing',version:'A',id:'1'},image={kind:'image',version:'B',id:'2'},
    current={kind:'drawing',version:'B',id:'3'},draft={kind:'process',version:'C',id:'4'};
  const product={currentDrawing:'B',files:[old,image,current,draft]};
  const versions=[
    {state:'published',effective:false,files:[old]},
    {state:'published',effective:true,files:[image,current,{id:'hidden'}]},
    {state:'draft',effective:false,files:[draft]}
  ];
  assert.deepEqual(productFiles(product,versions),{current:[current,image],others:[old,draft]});
  assert.deepEqual(productFiles(product,[]),{current:[current],others:[old,image,draft]});
  assert.deepEqual(product.files,[old,image,current,draft]);
});
