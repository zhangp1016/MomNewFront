// A deployment configured for API data never honors a switch back to local samples.
export function sourceFor({apiOnly=false,offline=false,samples=false,search=''}={}){
  if(apiOnly)return 'api';
  const sources=new URLSearchParams(search).getAll('source');
  if(!sources.length)return 'demo';
  if(samples&&!offline&&sources.length===1&&sources[0]==='sample')return 'sample';
  if(sources.length!==1||!['api','demo'].includes(sources[0]))return 'invalid';
  return offline&&sources[0]==='api'?'invalid':sources[0];
}
