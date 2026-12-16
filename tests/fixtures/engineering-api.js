import spec from '../../docs/minimom-engineering.openapi.json' with {type:'json'};
import {readSamples} from './readonly.js';

const reads=Object.values(spec.paths).map(({get})=>get);

// Only the development server and tests import these examples.
export function readEngineeringSamples(params=new URLSearchParams()){
  const data=readSamples();
  data.me.grants.push(...new Set(reads.map(read=>read['x-grant'])),'documents.read');
  Object.assign(data['orders/ord-26'].item.items[0].batches[0],{packageId:'pack-5',packageCode:'P005',drawing:'D'});
  for(const read of reads){
    const example=read.responses['200'].content['application/json'].example;
    data[read['x-example-route']]=structuredClone(example);
  }
  const page=data.resources;
  page.items=page.items.filter(row=>(!params.get('type')||row.type===params.get('type'))&&
    ((!params.get('purpose')&&!params.get('target'))||row.models.some(model=>
      (!params.get('purpose')||model.purpose===params.get('purpose'))&&(!params.get('target')||model.target===params.get('target')))));
  page.total=page.items.length;
  const key='setup-revisions/setup-4/manifest';
  const source=params.get('purpose')==='nc-simulation'?data['manifests/mf-6']:data[key];
  if(params.get('purpose')===source.item.purpose&&params.get('target')===source.item.target)data[key]=structuredClone(source);
  else delete data[key];
  return data;
}
