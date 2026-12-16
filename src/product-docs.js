import {icon} from './components/icons.js';
import {escapeHtml} from './workflow.js';
export const documentKinds={route:'工艺卡',fixture:'装夹示意',inspection:'检验规范',drawing:'图纸',process:'工艺文件',program:'NC 加工程序',other:'其他附件'};
export function documentRows(versions){
  return versions.flatMap(version=>(version.files??[]).map((file,index)=>({version,file,index})));
}
export function filePreview(file){
  if(!file)return {kind:'none'};
  if(file.text!=null)return {kind:'text',text:String(file.text).slice(0,24000),truncated:String(file.text).length>24000};
  if(!file.content)return {kind:'none'};
  let bytes;
  try{bytes=Uint8Array.from(atob(file.content),c=>c.charCodeAt(0));}catch{return {kind:'none'};}
  const extension=file.name?.split('.').at(-1)?.toLowerCase();
  const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',pdf:'application/pdf'}[extension];
  if(mime)return {kind:extension==='pdf'?'pdf':'image',mime,bytes};
  if(bytes.includes(0))return {kind:'unsupported'};
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return {kind:'text',text:text.slice(0,24000),truncated:text.length>24000};
  }catch{return {kind:'unsupported'};}
}
export function fileSize(file){
  const bytes=file.size??(file.text!=null?new TextEncoder().encode(file.text).length:Math.max(0,Math.floor((file.content?.length??0)*3/4)-(file.content?.match(/=+$/)?.[0].length??0)));
  return bytes<1024?bytes+' B':(bytes/1024).toFixed(1)+' KB';
}
export function fileActions(version,index){
  const file=version.files[index];
  const attrs=`data-id="${escapeHtml(version.id)}" data-file-index="${index}"`;
  const label=escapeHtml(file.name);
  return `<div class="file-actions">
    <button data-action="preview-product-file" ${attrs} aria-label="预览 ${label}">${icon('eye')}预览</button>
    <button data-action="download-product-file" ${attrs} aria-label="下载 ${label}">${icon('download')}下载</button>
  </div>`;
}

export function documentTable(rows){
  return rows.length?`<div class="table-wrap"><table class="product-doc-table"><thead><tr>
    <th>文件</th><th>类型</th><th>文件版本</th><th>所属工艺</th><th>大小</th><th>操作</th></tr></thead>
    <tbody>${rows.map(({version,file,index})=>`<tr>
      <td><div class="work-filename">${icon(file.kind==='program'?'program':file.kind==='drawing'?'drawing':'file')}
      <strong>${escapeHtml(file.name)}</strong></div></td>
      <td>${escapeHtml(documentKinds[file.kind]??'附件')}</td><td>${escapeHtml(file.version)}</td>
      <td>${escapeHtml(version.version)} · ${escapeHtml(version.lifecycle)}</td>
      <td>${fileSize(file)}</td><td>${fileActions(version,index)}</td></tr>`).join('')}</tbody></table></div>`:
    '<p class="work-empty">当前范围没有匹配的资料</p>';
}
