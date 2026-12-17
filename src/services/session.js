// Only the same-origin backend can advertise a session method via GET /me.
// Session creation and revocation are separate from the read-only business transport.
import {ApiError} from './http.js';

export async function changeSession(method,mode,code,signal){
  if(!['ticket','preview'].includes(mode)||!['POST','DELETE'].includes(method))throw new ApiError('forbidden');
  const login=method==='POST';
  const response=await fetch('/api/v1/session',{
    method,credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{Accept:'application/json',...(login?{'Content-Type':'application/json'}:{})},
    body:login?JSON.stringify(mode==='ticket'?{ticket:code}:{}):undefined,
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])
  }).catch(error=>{
    if(signal.aborted)throw error;
    throw new ApiError(error.name==='TimeoutError'?'timeout':'offline');
  });
  if(response.status!==204)throw new ApiError(response.status===401?'session':response.status===429?'busy':'server',
    {status:response.status,requestId:response.headers.get('x-request-id')});
}
