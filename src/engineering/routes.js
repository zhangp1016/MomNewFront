import {setupIds,setupIssues} from '../resources/setups.js';
import {specIssues} from '../resources/usage.js';
import {uid,byId,required,ensure,audit,addRevision,documentFor,conflictStatus,documentTypes} from './documents.js';

export const sequence=i=>'OP'+String((i+1)*10).padStart(2,'0');
export const editable=p=>p&&['草稿','已退回'].includes(p.status);
export const needsFor=op=>op.kind==='qc'?['inspection']:['program',...(op.fixtureRequired?['fixture']:[])];
export function standardRoute(template){
  const mill=template!=='lathe';
  const machining={name:mill?'铣削':'车削',kind:mill?'mill':'lathe',machine:mill?'CNC-02':'CNC-05',fixtureRequired:true};
  const final={name:'终检',kind:'qc',machine:'QC-01',fixtureRequired:false};
  return (template==='inspect'?[final]:[machining,final]).map(op=>({
    operationId:uid('OP'),...op,instruction:'',references:{},requirements:[]
  }));
}
export function recordEvent(state,person,action,fields){
  state.events.push({id:uid('EV'),...audit(person),action,...fields});
}

export function createPlan(state,fields,person){
  const drawing=documentFor(state,fields.drawingId);
  ensure(drawing?.kind==='drawing'&&drawing.productId===fields.productId,'请先接收并选择本产品的客户来图。');
  ensure(!['同版异文','未选用'].includes(conflictStatus(state,drawing.id)),'请先核对同版原件。');
  const base=byId(state.packages,fields.basisId);
  ensure(!fields.basisId||base?.productId===fields.productId,'来源包与产品不一致。');
  const template=byId(state.packages,fields.template);
  const operations=base?structuredClone(base.operations):template?
    template.operations.map(op=>({...op,operationId:uid('OP'),references:{},setupId:null,setupIds:[],reviewRequirements:!!op.requirements.length,requirements:structuredClone(op.requirements)})):
    standardRoute(fields.template);
  const plan={id:uid('PLAN'),productId:drawing.productId,drawingId:drawing.id,drawing:drawing.version,
    title:required(fields.title,'方案名称'),route:required(fields.route,'工艺版次'),
    material:fields.material?.trim()||'',basisId:base?.id??null,operations,
    externalCard:!!fields.externalCard,cardId:base?.cardId??null,
    note:fields.note?.trim()||'',scope:fields.scope?.trim()||'',status:'草稿',revision:1,...audit(person)};
  state.plans.push(plan);
  recordEvent(state,person,base?'发起技术变更':'按图编制',{planId:plan.id,productId:plan.productId,note:plan.note});
  return plan;
}

export function updatePlan(state,id,person,change){
  const plan=byId(state.plans,id);
  ensure(editable(plan),'这份清单已冻结。请退回后再编辑，已发布内容需发起新变更。');
  change(plan);
  plan.status='草稿';
  plan.revision++;
  Object.assign(plan,audit(person));
  return plan;
}

export function revisePlan(state,id,fields,person){
  return updatePlan(state,id,person,plan=>{
    plan.title=required(fields.title,'方案名称');
    plan.route=required(fields.route,'工艺版次');
    plan.material=fields.material.trim();
    plan.note=fields.note.trim();
    plan.scope=fields.scope.trim();
    plan.externalCard=!!fields.externalCard;
    if(!plan.externalCard)plan.cardId=null;
    const drawing=documentFor(state,fields.drawingId);
    ensure(drawing?.productId===plan.productId&&drawing.kind==='drawing','图纸已不可用。');
    plan.drawingId=drawing.id;
    plan.drawing=drawing.version;
  });
}

export function changeOperation(state,planId,operationId,person,fields,machines){
  return updatePlan(state,planId,person,plan=>{
    let op=plan.operations.find(o=>o.operationId===operationId);
    ensure(!operationId||op,'当前工序不存在。');
    const station=byId(machines,fields.machine);
    ensure(station,'请选择有效工位。');
    if(!op){
      op={operationId:uid('OP'),references:{},requirements:[]};
      plan.operations.push(op);
    }
    if(op.kind&&op.kind!==station.kind){
      op.references={};
      op.setupId=null;op.setupIds=[];
      if(op.requirements?.length)op.reviewRequirements=true;
    }
    Object.assign(op,{name:required(fields.name,'工序名称'),machine:fields.machine,kind:station.kind,
      instruction:fields.instruction?.trim()||'',fixtureRequired:station.kind!=='qc'&&!!fields.fixtureRequired});
    if(!op.fixtureRequired)delete op.references.fixture;
  });
}

export function moveOperation(state,planId,operationId,direction,person){
  return updatePlan(state,planId,person,plan=>{
    const i=plan.operations.findIndex(o=>o.operationId===operationId);
    ensure(i>=0,'工序不存在。');
    if(direction===0){
      ensure(plan.operations.length>1,'请保留至少一道工序。');
      plan.operations.splice(i,1);
    }else{
      ensure(i+direction>=0&&i+direction<plan.operations.length,'已到达边界。');
      plan.operations.splice(i+direction,0,plan.operations.splice(i,1)[0]);
    }
  });
}

export function attach(state,planId,fields,file,person){
  let selected;
  updatePlan(state,planId,person,plan=>{
    const {kind,operationId}=fields;
    const op=plan.operations.find(o=>o.operationId===operationId);
    ensure(op?needsFor(op).includes(kind):!operationId&&kind==='process'&&plan.externalCard,'资料与目标工序不匹配。');
    if(fields.reuse){
      selected=documentFor(state,fields.reuse);
      ensure(selected?.kind===kind&&selected.productId===plan.productId,'仅能复用本产品相同用途的资料。');
      ensure(!['同版异文','未选用'].includes(conflictStatus(state,selected.id)),'请先完成同版核对。');
    }else{
      selected=addRevision(state,{productId:plan.productId,kind,scope:operationId||'common',
        number:fields.number,version:fields.version,source:fields.source,file},person).revision;
    }
    if(op)op.references[kind]=selected.id;
    else plan.cardId=selected.id;
  });
  return selected;
}

export function routeDefinition(plan){
  return JSON.stringify({material:plan.material,externalCard:plan.externalCard,
    operations:plan.operations.map(({operationId,name,kind,machine,instruction,fixtureRequired,requirements,setupId,setupIds})=>
      ({operationId,name,kind,machine,instruction,fixtureRequired,requirements,setupId:setupId||null,setupIds:setupIds??[]}))});
}

export function routeCard(plan){
  return ['工艺卡 · '+plan.title+' · '+plan.route,'材料要求　'+plan.material,
    ...plan.operations.map((op,i)=>[sequence(i),op.name,op.machine,op.instruction,setupIds(op).map((_,i)=>'装夹 '+(i+1)).join('、'),op.requirements.map(r=>r.code+' × '+r.quantity+r.unit+(r.perPiece?'/件':'')).join('、'),needsFor(op).map(k=>documentTypes[k]).join('、')].filter(Boolean).join('　')),
    '各工序的配套文件按本批次已发布清单查阅。'].join('\n');
}

export function gaps(state,plan,machines){
  const list=[];
  const add=(message,op,kind)=>list.push({message,operationId:op?.operationId,kind});
  function check(kind,id,op){
    const ref=documentFor(state,id);
    const prefix=op?sequence(plan.operations.indexOf(op))+' ':'';
    if(!ref||ref.productId!==plan.productId||ref.kind!==kind)return add(prefix+'缺少'+documentTypes[kind],op,kind);
    const result=conflictStatus(state,id);
    if(result&&result!=='已核对')add(prefix+documentTypes[kind]+' · '+result,op,kind);
  }
  check('drawing',plan.drawingId);
  if(!plan.material)add('缺少材料要求');
  if(!plan.note||!plan.scope)add('请填写编制依据及适用范围');
  if(!plan.operations.length)add('请添加工序');
  if(plan.externalCard)check('process',plan.cardId);
  for(const op of plan.operations){
    const machine=byId(machines,op.machine);
    if(machine?.kind!==op.kind)add(op.name+' · 工位不适用',op);
    for(const reason of [...specIssues(state,op),...setupIssues(state,plan,op)])add(op.name+' · '+reason,op,'resource');
    for(const kind of needsFor(op))check(kind,op.references[kind],op);
  }
  const reused=state.packages.find(p=>p.productId===plan.productId&&p.title===plan.title&&p.route===plan.route);
  if(reused&&(routeDefinition(reused)!==routeDefinition(plan)||reused.drawingId!==plan.drawingId))
    add('图纸或工序要求有变，请更新工艺版次');
  if(reused&&plan.basisId){
    for(const op of plan.operations){
      const old=reused.operations.find(o=>o.operationId===op.operationId);
      const prev=documentFor(state,old?.references.program);
      if(prev&&prev.id!==op.references.program&&
        (plan.operations.some(o=>o.instruction.includes(prev.version)||o.instruction.includes(prev.name))||plan.cardId&&plan.cardId===reused.cardId))
        add('工艺卡可能引用旧程序，请修订工艺或重新确认外来卡',op);
    }
  }
  return list;
}
