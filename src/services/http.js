import {siteRoot} from './site.js';
const messages={
  session:'登录会话无效或已过期，请重新登录后重试。',
  forbidden:'当前账号无权访问此数据，请核对角色和车间范围。',
  notFound:'未找到请求的资源，请核对接口地址或记录是否仍然存在。',
  conflict:'数据版本已变化，请刷新后重新核对。',
  invalid:'请求条件无法处理，请检查筛选条件。',
  busy:'请求过于频繁，请稍后重试。',
  offline:'无法连接服务，请检查网络或后端连接。',
  timeout:'接口响应超时，请稍后重试。',
  server:'服务暂时不可用，请稍后重试。',
  pending:'会话和权限已核对，当前模块尚未接入业务数据。可切换其他已授权模块。',
  format:'接口返回的数据与约定不符，请核对接口版本和字段。',
  unconfigured:'身份接口 /api/v1/me 未接通。请检查后端服务或同源代理。',
  html:'尚未接通后端。请检查 /api/v1 的服务或同源代理。'
};
const byStatus={401:'session',403:'forbidden',404:'notFound',409:'conflict',412:'conflict',422:'invalid',429:'busy',504:'timeout'};
export class ApiError extends Error{
  constructor(code,{status,requestId}={}){
    super(messages[code]??messages.server);
    this.name='ApiError';
    this.code=code;
    this.status=status;
    if(/^[a-zA-Z0-9_.-]{1,96}$/.test(requestId??''))this.requestId=requestId;
  }
}
export function apiError(error){
  return error instanceof ApiError?error:new ApiError('server');
}
export function segment(value){
  if(typeof value!=='string'||!value.trim()||value==='.'||value==='..')throw new ApiError('format');
  return encodeURIComponent(value);
}

// This transport has no write methods and accepts no user-supplied base URL.
export function createReader({transport=globalThis.fetch,timeout=8000,samples=false,onIdentity}={}){
  const prefix=samples&&import.meta.env?.DEV?'/__minimom_samples/v1/':siteRoot+'/api/v1/';
  return async function read(parts,{query={},signal,scope}={}){
    const resource=parts.map(segment).join('/');
    if(scope!=null&&!/^[a-f0-9]{64}$/.test(scope))throw new ApiError('format');
    const params=new URLSearchParams();
    for(const [key,value] of Object.entries(query))if(value!=null&&value!=='')params.set(key,String(value));
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    if(signal?.aborted)throw new DOMException('Canceled','AbortError');
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,timeout);
    try{
      const response=await transport(prefix+resource+(params.size?'?'+params:''),{
        method:'GET',headers:{Accept:'application/json',...(scope?{'X-MiniMOM-Scope':scope}:{})},credentials:'same-origin',cache:'no-store',
        redirect:'error',signal:controller.signal
      });
      const metadata={status:response.status,requestId:response.headers.get('x-request-id')};
      if(!samples&&!controller.signal.aborted&&resource==='me'&&[200,401].includes(response.status)){
        const mode=response.headers.get('x-minimom-session');
        onIdentity?.(['ticket','preview'].includes(mode)?mode:null,response.ok);
      }
      if(!samples&&response.status===503&&response.headers.get('x-minimom-module')==='pending')throw new ApiError('pending',metadata);
      if(!response.ok)throw new ApiError(byStatus[response.status]??'server',metadata);
      const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if(mime!=='application/json'&&!mime?.endsWith('+json'))throw new ApiError(mime==='text/html'?'html':'format',metadata);
      const payload=await response.json();
      if(controller.signal.aborted)throw new DOMException('Canceled','AbortError');
      return payload;
    }catch(error){
      if(signal?.aborted)throw new DOMException('Canceled','AbortError');
      if(controller.signal.aborted)throw new ApiError('timeout');
      if(error instanceof ApiError)throw error;
      throw new ApiError(error instanceof SyntaxError?'format':'offline');
    }finally{
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
    }
  };
}
