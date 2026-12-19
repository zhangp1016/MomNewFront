import {request,sitePath} from './api.js';

export function assistantCall(person,path,body,signal){
  return request(sitePath(person)+'/assistant/'+path,{person,signal,method:body===undefined?'GET':'POST',body});
}
export const invalidSession=error=>error.status===401||['forbidden','session','scope_changed','session_required'].includes(error.code);
