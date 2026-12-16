import {readEngineeringSamples} from '../tests/fixtures/engineering-api.js';

// Dev only, on its own prefix. Never intercept a real /api request.
export function contractSamples(){
  return {
    name:'minimom-contract-samples',apply:'serve',
    configureServer(server){
      server.middlewares.use('/__minimom_samples/v1',(req,res)=>{
        const {pathname,searchParams:params}=new URL(req.url,'http://localhost');
        const values=readEngineeringSamples(params);
        const root='/workshops/'+values.me.workshop.id+'/';
        const key=pathname==='/me'?'me':pathname.startsWith(root)?pathname.slice(root.length):'';
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.setHeader('Cache-Control','no-store');
        if(req.method!=='GET'||!Object.hasOwn(values,key)){
          res.statusCode=req.method!=='GET'?405:404;
          res.end('{}');return;
        }
        if(key==='orders'||key==='orders/summary'){
          const row=values.orders.items[0],summary=values['orders/summary'];
          const matches=(!params.get('customerId')||params.get('customerId')===row.customer.id)&&
            (!params.get('stage')||params.get('stage')===row.stage)&&
            (!params.get('state')||[row.state,'exception'].includes(params.get('state')));
          if(!matches){
            summary.scopeCount=0;
            for(const name of Object.keys(summary.counts))summary.counts[name]=0;
          }
          if(!matches||params.has('metric')&&!summary.counts[params.get('metric')]){
            values.orders.items=[];values.orders.total=0;
          }
        }
        res.end(JSON.stringify(values[key]));
      });
    }
  };
}
