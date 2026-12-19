import {escapeHtml as esc} from '../components/html.js';
import {icon} from '../components/icons.js';
import {card,summary} from '../detail-cards.js';
import {emptyState} from '../components/controls.js';
export {esc,icon,emptyState};
export const lookup=(list,id)=>list?.find(item=>item.id===id);
export const match=(query,...values)=>values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
export const text=(a,b)=>`<b>${esc(a)}</b><small>${esc(b)}</small>`;
export const tag=(label,tone='neutral')=>`<span class="fx-tag" data-tone="${tone}">${esc(label)}</span>`;
export const when=value=>new Date(value).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
export const btn=(action,label,id='',symbol='',css='ui-secondary',extra='')=>`<button type="button" class="${css}" data-do="${action}" data-id="${esc(id)}" data-extra="${esc(extra)}" title="${esc(label)}">${symbol?icon(symbol):''}<span>${esc(label)}</span></button>`;
export const primary=(action,label,id='',symbol='plus',extra='')=>btn(action,label,id,symbol,'ui-primary',extra);
export const link=(action,label,id='',extra='')=>btn(action,label,id,'','ui-link',extra);
export const bar=(...actions)=>actions.some(Boolean)?'<div class="fx-actions">'+actions.filter(Boolean).join('')+'</div>':'';
export const section=(symbol,label,note,content,open=true)=>card(symbol,symbol,label,summary(note),content,open);
export const row=(title,value)=>`<div class="fx-line"><span>${esc(title)}</span><b>${esc(value??'—')}</b></div>`;
export const group=(name,note,status,body)=>`<article class="fx-item"><div class="fx-pair"><div>${text(name,note)}</div>${status}</div>${body}</article>`;
export const hint=message=>`<p class="fx-hint">${esc(message)}</p>`;
export const title=(symbol,label,note,buttons='')=>`<header class="fx-heading"><div class="fx-heading-title"><span>${icon(symbol)}</span><div><h1>${esc(label)}</h1><small>${esc(note)}</small></div></div>${buttons}</header>`;
export const find=(query,label='搜索名称或编号')=>`<label class="fx-find">${icon('search')}<input type="search" data-search autocomplete="off" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(query)}"></label>`;
export function option(key,label,value){
  return `<option value="${esc(key)}" ${String(value)===String(key)?'selected':''}>${esc(label)}</option>`;
}
export const listOptions=(list,value)=>list.map(([k,n])=>option(k,n,value)).join('');
export const filter=(name,items,current)=>`<select data-filter aria-label="${esc(name)}">${listOptions(items,current)}</select>`;
export const tools=(...items)=>'<div class="fx-tools">'+items.join('')+'</div>';
export function table(headers,rows,selected,empty='暂无记录',note=''){
  if(!rows.length)return emptyState(empty,note);
  return `<div class="table-wrap fx-records"><table><thead><tr>${headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')}<th scope="col">操作</th></tr></thead>
    <tbody>${rows.map(([id,...cells])=>`<tr data-do="select" data-id="${esc(id)}" data-selected="${id===selected}">${cells.map((cell,i)=>'<td data-label="'+esc(headers[i])+'">'+cell+'</td>').join('')}
    <td>${btn('select','查看',id,'arrow','ui-link')}</td></tr>`).join('')}</tbody></table></div>`;
}
export const input=(name,label,value='',type='text',attrs='required',wide=false)=>
  `<label class="fx-field ${wide?'fx-wide':''}"><span>${esc(label)}</span><input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
export const count=(name,label,value=1,max=10000000)=>input(name,label,value,'number',`required min="1" max="${max}" step="1"`);
export const select=(name,label,list,value='',wide=false,required=true)=>`<label class="fx-field ${wide?'fx-wide':''}"><span>${esc(label)}</span><select name="${name}" ${required?'required':''}>${listOptions(list,value)}</select></label>`;
export const check=(name,label,value,checked=false)=>`<label class="fx-check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked?'checked':''}>${esc(label)}</label>`;
export const choices=(label,content)=>`<fieldset class="fx-wide fx-choices"><legend>${esc(label)}</legend>${content}</fieldset>`;
export const items=(list,format=item=>item.code+' · '+item.name)=>list.map(item=>[item.id,format(item)]);
export const note=(label='备注',required=false,value='')=>input('note',label,value,'text',(required?'required ':'')+'maxlength="240"',true);
export const fileInput=()=>input('file','选择原件 · 最大 10 MB','','file','required',true);
export const lines=(title,action,entries)=>`<section class="fx-block fx-wide"><div class="fx-pair"><b>${esc(title)}</b>${btn(action,'添加一行','','plus','ui-link')}</div><div data-lines>${entries}</div></section>`;
export const removeRow=()=>btn('remove-line','移除','','close','ui-link');
export const data=(form)=>Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,form.elements.namedItem(key)?.type==='number'?Number(value):value]));
export const fields=(title,kind,html,id='',save='保存',read=data)=>({title,kind,html,id,save,read});
export function confirm(title,kind,id,label,content,values={}){
  return fields(title,kind,hint(content),id,label,()=>values);
}
export const formatSize=size=>size>=1048576?(size/1048576).toFixed(1)+' MB':Math.max(1,Math.round(size/1024))+' KB';
export const stationTypes={mill:'铣削与加工中心',lathe:'车床',drill:'立式钻床',qc:'人工检验工位'};
export const fileTypes={drawing:'图纸',image:'产品图片',route:'工艺路线',program:'加工程序',inspection:'检验资料',fixture:'夹具图',part:'零件模型',process:'工艺文件'};
export const resourceTypes={machine:'制造设备',fixture:'工装夹具',toolAssembly:'刀具与刀柄',material:'材料与毛坯',gauge:'检测与量具'};
export const versionStates={draft:'草稿',submitted:'待审核',approved:'待发布',returned:'已退回',published:'已发布',archived:'已停用'};
export const stateTag=state=>tag(versionStates[state],({published:'ok',submitted:'warn',approved:'info',returned:'danger'})[state]);
export const purposes={engineering:'通用工程',cam:'编程用','nc-simulation':'仿真用',display:'车间展示'};
export const previewable=f=>['drawing','route','process','inspection','fixture','image'].includes(f.kind)&&/\.(pdf|png|jpe?g|tiff?|webp|bmp|txt|md|csv)$/i.test(f.name);
export function filesHtml(ctx,files,taskId=''){
  return files.map(f=>group(f.name,[fileTypes[f.kind],f.version,formatSize(f.size)].join(' · '),
    bar(previewable(f)&&(taskId||ctx.can('engineering.read'))&&link('preview-file','预览',f.id,taskId),
      taskId&&f.kind==='program'?tag('工序附件'):ctx.can('documents.download')?btn('download','下载',f.id,'download','ui-link',f.name):!previewable(f)&&tag('资料信息')),'' )).join('')||hint('暂无可查看的文件');
}
