import {newUuid} from './uuid.js';
import {siteRoot} from '../services/site.js';
import {prepareIndex} from './operation-pages.js';
import {identity} from '../services/contracts.js';

const errors={
  practice_full:'本机的独立练习已达上限，请继续已有练习，或联系管理员归档。',
  practice_unavailable:'练习样板暂不可用。请继续已有练习或联系管理员检查样板。',
  check_receipt:'提交结果待核对。先查回执，避免重复登记。',
  conversation_missing:'会话已删除、到期或不在当前授权范围内。',conversation_changed:'这条会话已在别处更新，请从历史重新打开。',
  conversation_full:'这条会话已达到 50 轮，请新建会话。',invalid_pins:'常用动作不能重复，最多选 4 项。',assistant_sensitive:'请移除问题中的密钥、密码或令牌。',
  assistant_vault:'密钥存储不可用，请检查服务端主密钥后重试。',external_disabled:'部署策略未允许公网模型，或尚未确认外发。',
  model_destination:'请选择服务端已批准的内网地址。',model_rekey:'服务或地址有变化，请重新输入密钥。',model_key_required:'DeepSeek 需要有效密钥。',
  invalid_model_key:'请检查密钥，不能包含空白或非英文符号。',model_budget:'测试额度已用完，请稍后重试。',model_changed:'服务配置已经变化，请重新打开设置。',
  model_test_required:'测试已过期或配置有变化，请重新测试。',model_unreachable:'连接失败或超时，请核对模型服务。原配置仍然有效。',
  model_authorization:'模型服务拒绝认证，请核对密钥和接口权限。原配置仍然有效。',model_not_found:'模型或接口不存在，请核对 API 地址和模型名称。',
  model_throttled:'模型服务限流或额度不足，请稍后再试。',model_incompatible:'服务未通过只读工具测试，请核对密钥、模型名和工具调用支持。原配置仍然有效。',
  program_retry:'此取件请求已处理，请核实后重新取件。',program_pending:'此程序存在未完成的交接或差异，请先处理。',
  program_expired:'交接单已过期，请撤销原单并重新核对目标设备及批准版。',
  program_unavailable:'目标工序、批准版本或已安装设备已变化，请核对交接信息。',model_consent:'模型配置有变化，请刷新后确认服务类型。',
  point_sample_stale:'核对帧已过期或设备已离线，请重新打开采集诊断取样。',mapping_changed:'点表已经变化，请重新核对采集配置。',
  service_detail:'请填写处理记录，登记换刀时还需填写刀号。',service_date:'请检查保养日期。下次保养不能早于工厂当前日期。',
  invalid_comparison:'请核对执行状态，只记录本帧具有有效读数的点位。',
  channel_exists:'此工位已有采集通道。请先核对现有采集配置。',channel_closed:'此采集通道已经停用。',
  sample_clock:'请核对采集时间与时区。',sample_conflict:'相同采样序号的内容不一致。',
  invalid_operation:'新增文件的工序已调整，请重新核对。',duplicate_operation:'工序号重复，请为各道工序设置不同编号。',
  draft_size:'每次随草稿上传的原件合计不能超过 10 MB，请分次保存或先在文件管理中上传。',
  drawing_mismatch:'引用的图纸与工艺标注的图版不同，请更换或移除旧图后再送审。',
  reuse_confirmation:'图版或工序已变更，请更换沿用的程序、检验文件或填写核对依据。',
  program_scope:'请把加工程序分配给具体工序，不能作为通用文件。',missing_documents:'工序必需资料不齐，请补齐后再送审。',
  duplicate_file:'请勿重复选择共用资料与工序专用资料。',too_many_files:'每个工艺版本最多关联 80 份文件。',
  preview_unavailable:'该原件不支持在线预览，请联系工艺员提供 PDF、图片或文本作业卡。',
  factory_required:'请切换到全厂范围并确认管理权限。',scene_default:'系统预置只读，可从选用列表隐藏。',scene_source:'请使用本规格有效的自包含 GLB 2.0 文件。两份外观须为同一版本。',
  preset_hidden:'该预置已从选用列表隐藏，请改选其他外观或先恢复选用。',engineering_only:'只有工程模型可以发布给接入软件。',
  invalid_model_client:'所选软件未启用，请刷新后重新选择。',license_confirmation:'请先核对文件授权范围并确认发布。',
  scene_in_use:'该外观仍被车间布局引用，请先替换或移除。',scene_source_in_use:'请先停用引用此文件的外观。',scene_unavailable:'外观已停用或不适用于此元素。',
  appearance_type:'外观结构与设备或安装工位不符，请核对设备类型。',appearance_pinned:'已安装设备的外观由资源库管理，请在资源详情中更换。',
  station_type_required:'请先在设备规格中确认设备类型。',station_type_mismatch:'目标工位不接受该设备类型，请选择匹配的工位。',
  installation_type_unavailable:'类型已停用或不存在，请刷新后重新选择。',
  installation_type_duplicate:'类型名称已存在，请修改名称。',station_prefix_duplicate:'该工位编号前缀已使用，请更换前缀。',
  installation_structure:'已被引用的设备类型不能更改结构。请新增类型或先解除引用。',
  installation_rule_invalid:'请核对设备与工位的作业方式。人工、检验和加工工位分别匹配。',
  installation_rule_in_use:'已有设备依赖该匹配规则，请先移机或卸下设备，已有关系保持不变。',
  installation_type_limit:'该类别已达 200 种类型上限。',station_route_in_use:'工位仍被工艺路线引用。请先调整工艺，或选择保留空工位。',
  station_type_in_use:'已有实物安装在其他类型的工位上，请先核对安装关系。',
  station_type_appearance:'规格默认外观或单机外观与所选类型不符，请先核对并解除不匹配的外观。',
  invalid_station_type:'请核对设备规格与适用工位类型。',storage_required:'请填写具体存放点。',
  uninstall_required:'此设备仍在工位上，请明确选择卸下设备并填写存放点。',
  appearance_override:'所选工位有单机例外，请先在实物详情中恢复沿用规格。',appearance_in_use:'当前外观仍为规格默认或单机指定，请先更换。',
  appearance_unchanged:'当前选择已生效。若要更新已安装的设备，请勾选对应工位。',
  layout_outside:'模型占地超出车间边界，请调整位置或尺寸。',layout_overlap:'模型占地重叠或工位间距不足 2 米，请调整位置。',
  layout_asset_duplicate:'同一台设备只能安装一次，请检查布局草稿。',layout_asset_installed:'设备已安装，请先核对原工位。',
  layout_asset_appearance:'设备外观已变化，请在资源库核对规格或单机外观后重新摆放。',
  layout_stations:'请核对工位清单与模型类型。',layout_duplicate:'同一设施重复提交，请核对布局。',
  password_unchanged:'新密码不能与当前密码相同。',incorrect_password:'当前密码不正确，请重新输入。',
  shift_date:'请选择已开始的班次，跨夜班按开始日期查询。',shift_reason:'纸单与系统数量存在差异，请记录核对情况。',opening_step:'请选择已完成前序交接的接续工序并核实原单。',
  independent_review:'该工艺要求异人复核，请由编制人和送审人以外的人员审核。',independent_inspection:'该批启用异人复核，请由未参与报工的人员检查和放行。',
  missing_measurements:'有必检项目或抽样件数未完成，请补齐实测。',sample_count:'请核对抽样数。首件只检 1 件，终检合计最多 30 个读数。',
  duplicate_check:'检验项目名称重复。',check_unit:'单位须与发布的检验要求一致。',gauge_required:'请为必检项目选择有效量具。',
  invalid_limits:'检验下限不能高于上限。',out_of_tolerance:'有实测值超差，请核对尺寸或登记返工。',not_a_gauge:'请选择有效的量具。',
  session_required:'登录已过期或账号权限已变更，请重新登录。',credentials_rejected:'账号、工号或密码不正确，或账号已停用。',
  area_required:'请选择操作所属车间。',area_denied:'没有该车间的权限，请核对人员授权。',duplicate_area:'同一车间只能配置一组岗位和工位。',
  last_area:'工厂至少需要保留一个启用的车间。',no_active_area:'没有可用车间，请联系管理员调整授权。',
  area_busy:'车间仍有未完工工序，请先完成生产和交接。',area_staff:'请先在人员与权限中调整此车间的人员授权。',
  area_history:'车间存在历史引用，请使用停用功能。',area_not_empty:'请先处理车间内的工位和实物。仅无关联的空车间可删除。',
  station_area_fixed:'已有工位保留原车间归属。如需移机，请在资源库更改安装工位。',wrong_area:'该实物属于其他车间，请先调整存放范围。',
  transfer_count:'请按整批数量转出。',receipt_required:'请核对实收数量，数量不符时先登记差异。',handoff_required:'跨车间交接尚未完成，请先核对交接单。',
  decision_expired:'试算基准已超过 15 分钟或跨过业务日。请重新打开“比较安排”。',
  decision_changed:'工时、日历或计算依据已更新，请重新打开“比较安排”后再核对。',
  decision_disabled:'管理员已暂停交付试算。仍可查询今日交付、生产简报和交付风险。',
  decision_recorded:'这次试算已记录，请在决策复盘中查看。',
  decision_unconfirmed:'此方案仍有未核实的条件，暂不能记录为采纳。可记录调整或暂不采纳的原因。',
  scope_changed:'当前账号或授权已变化，正在重新读取。',try_later:'尝试次数过多，请一分钟后再试。',
  setup_closed:'初始化入口已关闭，请使用已有账号登录。',access_denied:'当前账号无此权限，请联系管理员。',
  display_exclusive:'大屏专用账号不能兼任其他岗位。',invalid_roles:'请选择有效岗位。',password_required:'新建人员需要设置初始密码。',protected_account:'当前账号受保护。',
  operator_unavailable:'该员工未启用或没有此工位的作业权限。',handover_required:'该员工有在制任务，请先在现场任务中交接。',
  station_denied:'没有该工位的权限。',station_in_use:'请先处理在制任务，停用工位前还需卸下设备。',station_busy:'工位已有运行或暂停中的任务。',
  simulation_busy:'该机床正在联调，请等待完成或结束当前场景。',simulation_only:'仅已登记的本机模拟设备支持联调。',
  simulator_offline:'模拟采集尚未就绪，请检查采集诊断。',
  guard_changed:'许可或模板已变更，请核对最新配置后重试。',guard_unlicensed:'当前机床未授权该动作或许可已到期。',
  guard_ended:'本次演练已结束或请求不再有效。',guard_disabled:'模板已关闭，请重新核对。',
  guard_threshold:'判断阈值超出该模板允许范围。',
  lathe_only:'80 秒样例仅用于模拟数控车床。',
  inactive_station:'此工位已停用。',order_scope:'当前工位权限不足以操作整张订单。',order_closed:'已交付的订单不可修改。',
  duplicate_record:'编号、登录名或版本已存在，请核对后再提交。',duplicate_station:'请勿重复选择工位。',position_occupied:'工位间距过小，请调整坐标。',
  invalid_state:'当前状态不允许此操作，请刷新后核对。',validation_failed:'请核对必填项、长度、日期和数量。',reason_required:'请填写处理原因。',
  category_missing:'分类已变更，请刷新目录。',category_name:'请填写分类名称，避开「全部产品」「全部分类」「未分类」。',
  category_cycle:'不能移动到自身或下级分类。',category_depth:'目录最多三级，请调整上级分类。',category_duplicate:'同级已有该分类，请换一个名称。',
  category_in_use:'分类仍有产品或子类，请先移出。',factory_directory_only:'管理分类需要全厂产品维护权限。',product_selection:'选中的产品有变更，请重新选择。',
  product_tag:'业务标记最多 12 个，每个不超过 40 个字。',
  invalid_query:'请检查筛选条件，搜索时最多输入 12 个关键词。',
  product_disabled:'此产品已停用。',version_required:'请选择该产品已发布的工艺版本。',batch_locked:'批次已有作业、已分配、已暂停或属于关联批次，无法进行此变更。',
  order_allocated:'请填写不同的数量。缩减至已下达数量以下时，请先撤回批次。',
  correction_stale:'该笔已不是最近一次报工，请刷新核对。',correction_count:'只能冲减本次实报数量，少报时请追加报工。',
  correction_locked:'下游已交接、开工、判定或原报工已更正。请核对批次履约记录。',
  replacement_limit:'补投量超过原批尚未补投的报废量。',first_required:'请先报 1 件并通过首件检验。',
  delivery_limit:'请核对该交付单中原批次的净交付量。',return_busy:'该批次正在返修，完成后再办理退回。',
  invalid_plan:'计划完工日期不能早于计划开工日期。',
  delivery_date:'交付日期应在订单登记日和今天之间。',
  drawing_duplicate:'同客户、图号、版次的原件已收到，请勿重复上传。',drawing_conflict:'此版次已有不同的原件，请在来图收件箱核对并使用经确认的新版本。',
  drawing_identity:'客户或图号与目标产品不一致。',drawing_outdated:'新批次须选择已关联适用图纸的有效工艺。',product_identity_locked:'已有文件或工艺时不能变更客户和图号，可从完整档案派生新产品。',
  signature_required:'请先完成质量会签。',technical_hold:'技术暂停中，请由变更负责人复核并解除后再操作。',
  inactive_model:'该模型或所属规格已停用，不能继续下载。',bundle_size:'所选原件合计超过 128 MB，请分批下载。',
  model_size:'通用工程、编程用和仿真用模型支持 64 MB 以内的非空原件，车间展示模型限 10 MB。',
  csv_format:'列名或分隔符有误，请按模板填写。',csv_rows:'每次请登记 1 至 100 条数据。',csv_conflict:'编号或分类已变更，请重新选择文件核对。',
  stock_return:'退回数量超过本次领用的未退数量。',stock_reserved:'剩余数量不足以覆盖已报工用量。',stock_same:'实盘数量与账面一致，无需调整。',stock_limit:'退回后库存超过数量上限。',
  stock_consumed:'已扣减的材料或耗材不能按器具归还。',requirement_limit:'本批用量超过上限，请减少下达数量。',
  version_locked:'已提交的版本不可修改，请新建版本。',over_allocated:'下达数量超过订单行剩余数量。',file_size:'请上传 10 MB 以内的非空文件。',
  invalid_name:'文件名中不能有路径。',file_denied:'当前身份不能使用所选文件。',file_damaged:'文件校验失败，请联系管理员。',
  number_rules:'编号规则不完整，请刷新后再试。',number_prefix:'不同编号对象需要使用不同前缀。',number_exhausted:'当前前缀的流水号已用完，请更换前缀。',
  resource_identity:'实物编号、所属规格、计量单位和管理方式不可变更。',resource_in_use:'请先停用该规格下的实物。',asset_busy:'实物正在使用或领用数量不正确。',
  resource_disabled:'资源已停用。',single_asset:'逐件管理的实物数量应为 1。',machine_bound:'此工位已有设备，请先卸下原设备。',invalid_expiry:'有效期不能早于业务日期。',
  invalid_asset:'所选实物不可用。',invalid_requirement:'资源需求重复或已停用。',wrong_station:'该实物已分配到其他工位。',gauge_overdue:'量具未校准或已过期。',
  stock_shortage:'库存不足，请核对材料批次。',missing_resources:'尚未领齐该工序要求的资源。',part_required:'需选择本版本的零件模型。',
  machine_required:'请先核对工位已安装的设备及对应型号。',stock_required:'请选择毛坯模型。',model_mismatch:'请使用相同用途和目标软件的有效工程模型。',
  already_claimed:'任务已被领取或尚未就绪。',not_operator:'当前任务属于其他操作工，请先交接。',
  excess_report:'报工数量超过本工序剩余数量。',excess_inspection:'数量超过待检数量。',excess_freeze:'超过可冻结数量。',excess_unfreeze:'超过冻结数量。',
  excess_release:'超过可放行数量。',excess_delivery:'超过该图版剩余可交数量，请核对放行与交付记录。',
  delivery_drawing:'订单行没有匹配该图版的有效批次，请核对图版后再交付。',
  revision_conflict:'其他人已更新车间数据，请刷新并核对后再提交。',idempotency_conflict:'此提交号已使用，请核对最新记录。',
  storage_not_ready:'数据库尚未就绪，请检查迁移状态。',module_not_connected:'尚未初始化这个车间。',not_found:'记录不存在或超出授权范围。',
  offline:'无法连接服务，请检查网络后重试。',timeout:'响应超时，请保留表单并重试同一笔提交。'
};

export class ServiceError extends Error{
  constructor(code,status=0){
    super(errors[code]||'服务暂时不可用，请稍后重试。');
    this.code=code;this.status=status;
  }
}
const base=siteRoot+'/api/v1';
export const sitePath=person=>'/workshops/'+encodeURIComponent(person.workshop.id);
export async function request(path,{method='GET',person,body,binary=false,signal,model}={}){
  const headers={};
  if(person)headers['X-MiniMOM-Scope']=person.scopeRevision;
  if(body)headers['Content-Type']='application/json';
  if(model){
    headers['Content-Type']='application/octet-stream';
    const metadata=new TextEncoder().encode(JSON.stringify(body));
    // A selection of 200 workstations can exceed a proxy's per-header limit.
    if(body.command.kind==='appearance.upload'){
      headers['X-MiniMOM-Model']='json:'+metadata.byteLength;
      model=new Blob([metadata,model]);
    }else headers['X-MiniMOM-Model']=btoa(String.fromCharCode(...metadata));
  }
  let response;
  try{
    response=await fetch(base+path,{method,headers,credentials:'same-origin',cache:'no-store',
      body:model||(body?JSON.stringify(body):undefined),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(16000)]):AbortSignal.timeout(model||binary?125000:16000)});
  }catch(error){throw new ServiceError(error.name==='TimeoutError'?'timeout':'offline');}
  if(!response.ok){
    const result=await response.json().catch(()=>null);
    throw new ServiceError(result?.error?.code,response.status);
  }
  if(response.status===204)return;
  return binary?response.blob():response.json();
}
export const enter=(data,setup)=>request('/account/'+(setup?'setup':'login'),{method:'POST',body:data});
// Upgrade an existing pre-0.99.15 tab once. Scene changes never call this endpoint.
export const restoreBusiness=person=>request('/account/scope',{method:'POST',person,body:{areaId:null,authorized:true}});
const terminalKey=siteRoot+'minimom-terminal-v1';
export function terminal(){
  try{
    const value=JSON.parse(localStorage.getItem(terminalKey));
    if(value&&typeof value.areaId==='string'&&/^[a-f0-9]{32}$/.test(value.areaId))return value;
  }catch{/* The browser may disallow device preferences. */}
  return {};
}
export function saveTerminal(value){
  try{
    if(value.areaId)localStorage.setItem(terminalKey,JSON.stringify(value));
    else localStorage.removeItem(terminalKey);
  }catch{throw Error('浏览器未允许保存本机偏好。');}
}
export const logout=()=>request('/session',{method:'DELETE'});
export const account=async()=>identity(await request('/me'));
export const revision=(p,signal)=>request(sitePath(p)+'/revision',{person:p,signal});
export const previewPage=(p,id,task,page,signal)=>request(sitePath(p)+'/files/'+encodeURIComponent(id)+'/preview/'+page+
  (task?'?taskId='+encodeURIComponent(task):''),{person:p,signal});
export async function readWorkspace(p,signal,compact=false){
  const data=await request(sitePath(p)+'/workspace'+(compact?'?catalog=compact&operations=index':''),{person:p,signal});
  if(data.workshopId!==p.workshop.id||!Number.isSafeInteger(data.revision))throw new ServiceError('scope_changed');
  return prepareIndex(data);
}
export function commit(p,revision,nonce,command){
  if(['model.upload','appearance.upload','facility.upload'].includes(command.kind)&&command.file){
    const {file,...metadata}=command;
    return request(sitePath(p)+'/model-originals',{method:'POST',person:p,model:file,body:{revision,nonce,command:metadata}});
  }
  const suffix=command.kind.endsWith('.upload')||command.kind==='program.return'?'/uploads':'/commands';
  return request(sitePath(p)+suffix,{method:'POST',person:p,body:{revision,nonce,command}});
}
export async function download(person,id,name){
  const blob=await request(sitePath(person)+'/files/'+encodeURIComponent(id),{person,binary:true});
  saveBlob(blob,name);
}
export async function downloadModels(person,ids){
  const blob=await request(sitePath(person)+'/model-files?ids='+ids.map(encodeURIComponent).join(','),{person,binary:true});
  saveBlob(blob,'MiniMOM-工程模型.zip');
}
export function saveBlob(blob,name){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}

export async function takeProgram(person,revision,issue,returned=false){
  const path=sitePath(person)+(returned?'/program-returns/'+encodeURIComponent(issue.id):'/program-download');
  const body=returned?undefined:{revision,nonce:newUuid(),command:{kind:'program.take',id:issue.id}};
  const blob=await request(path,{method:returned?'GET':'POST',person,body,binary:true});
  const expected=returned?issue.returned:issue.target;
  if(crypto.subtle){
    const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
    if(Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')!==expected.sha256)throw new ServiceError('file_damaged');
  }
  saveBlob(blob,expected.name);
}
