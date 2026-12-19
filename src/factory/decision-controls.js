import {assistantCall} from './assistant-client.js';
import {initialize} from './decision-plan.js';
import {append,preset,readEdit,checkEdit} from './decision-inputs.js';
import {sensitive} from './assistant-actions.js';

const actions={baseline:'保留顺序',priority:'优先插单',alternate:'备选工位',split:'分批交付'};

export function decisionControls(panel,{active,send,context,confirm,message,render,sessionError}){
  const el=selector=>panel.querySelector(selector);
  let saving=false;
  const update=(plan,part,scrollToPart=false)=>{
    const root=el('.ask-scroll');
    const position=root.scrollTop;
    const expanded=[...panel.querySelectorAll('[data-part][open]')].map(n=>n.dataset.part);
    if(part&&!expanded.includes(part))expanded.push(part);
    render();
    if(!plan.edit)return;
    panel.querySelectorAll('[data-part]').forEach(n=>{n.open=expanded.includes(n.dataset.part);});
    root.scrollTop=position;
    if(scrollToPart)el('[data-part="'+part+'"] .da-entry:last-of-type')?.scrollIntoView({block:'nearest'});
  };
  panel.addEventListener('submit',event=>{
    if(event.target.matches('.da-editor'))event.preventDefault();
  });
  panel.addEventListener('input',event=>{
    const plan=active()?.plan;
    if(plan?.edit&&event.target.matches('[data-field]'))plan.dirty=true;
    if(plan&&event.target.matches('[data-choice=quantity]')){
      plan.quantity=event.target.valueAsNumber;plan.modified=true;plan.notice='';
      el('.ask-card').classList.add('da-changing');
      for(const n of panel.querySelectorAll('.da-options ~ *'))n.remove();
      el('.da-options').insertAdjacentHTML('afterend','<p>比较条件已更改，请重新计算。</p>');
    }
  });
  panel.addEventListener('change',event=>{
    const plan=active()?.plan,field=event.target;
    if(!plan||saving)return;
    if(field.matches('[data-field]')){readEdit(el('.da-editor'),plan);return;}
    const key=field.dataset.choice;
    if(!key||key==='answer'||key==='quantity')return;
    plan[key]=field.value;
    if(key==='focus')initialize(plan);
    plan.modified=true;
    plan.notice='';
    render();
  });
  async function write(plan,path,body){
    const c=context();
    if(saving||c.disabled||active()?.plan!==plan)return message('工作区已有变化，请重新读取。');
    saving=true;
    const box=el('.da-report');
    box.inert=true;
    try{
      await assistantCall(c.person,'decisions/'+path,body);
      if(!panel.open||active()?.plan!==plan)return;
      if(path==='settings'){
        plan.edit=null;plan.dirty=false;
        await send('重新读取工厂日历与交付试算',{local:true,target:{},confirmed:true});
        message('已更新全厂试算设置。');
      }else{
        plan.recorded=true;render();message('已写入决策复盘。实际安排保持不变。');
      }
    }catch(error){
      if(active()?.plan===plan&&!sessionError(error))message(error.message);
    }finally{saving=false;box.inert=false;}
  }
  return function handle(button){
    const plan=active()?.plan;
    if(!plan||saving)return;
    message();
    const a=button.dataset.plan;
    const o=plan.opts;
    try{
      if(a==='edit'){plan.dirty=false;plan.edit=structuredClone(plan.assumptions||o.profile);return render();}
      if(a==='back'){
        const back=()=>{plan.edit=null;plan.dirty=false;render();};
        return plan.dirty?confirm('放弃未应用的试算设置？','放弃修改',back,{danger:true}):back();
      }
      const form=el('.da-editor');
      if(form){
        const p=readEdit(form,plan);
        if(a==='remove'){
          plan.dirty=true;
          const group=button.closest('[data-list]').dataset;
          p[group.list].splice(Number(group.index),1);return update(plan);
        }
        if(a.startsWith('add-')){
          const part=a.slice(4);
          append(plan,part);plan.dirty=true;return update(plan,part==='shifts'?'calendar':part,true);
        }
        if(!checkEdit(form,p))return;
        if(a==='persist'){
          if(plan.example)return message('示例参数只供体验。请先恢复已保存条件，再维护正式设置。');
          if(!o.planner&&o.technical){
            const profile={...o.profile,alternates:p.alternates};
            return confirm('仅保存备选工位核准，其他临时改动将清除。','保存工位核准',()=>write(plan,'settings',{profile,version:o.version,revision:o.revision}));
          }
          const prompt=!p.pilot?'暂停试算和静默记录？日常交付清单仍可用。':
            '将试算设置应用到全厂。'+(p.shadow?'每天 '+p.captureAt+' 保存当时的试算。':'未开启每日静默试算。')+
            '保留 '+p.keepDays+' 天，超期复盘记录将被清理。';
          return confirm(prompt,'保存设置',()=>write(plan,'settings',{profile:p,version:o.version,revision:o.revision}));
        }
        if(!o.profile.pilot)return message('请先启用并保存全厂试算设置。');
      }
      if(a==='record'){
        const reason=el('[data-reason]').value.trim(),answer=el('[data-choice=answer]').value;
        if(!reason||sensitive(reason))return message('请填写原因，不要包含密码或密钥。');
        const record={trial:plan.trial,fingerprint:plan.result.fingerprint,answer,reason};
        return confirm('将本次选择与原因写入全厂复盘记录，授权人员可查看。','写入记录',()=>write(plan,'record',record));
      }
      const next={...plan,edit:null,dirty:false,modified:false,recorded:false,notice:''};
      if(a==='example'){next.assumptions=preset(o);next.example=true;}
      if(a==='reset'){next.assumptions=null;next.example=false;}
      if(a==='preview')next.assumptions=structuredClone(plan.edit);
      const order=o.orders.find(r=>r.id===next.focus);
      if(next.strategy!=='baseline'){
        if(!order)return message('请先选择要比较的订单。');
        if(next.strategy==='alternate'&&!next.taskId)return message('此单没有可调整的待开工工序。');
        if(next.strategy==='split'&&(!next.batchId||!Number.isInteger(next.quantity)||next.quantity<1))return message('请核实首批来源和拟交数量。');
      }
      const target=order?{orderId:order.id,objectCode:order.number}:{};
      const question=[order?.number,'交付试算',actions[next.strategy],next.example?'示例工时':next.assumptions?'临时条件':''].filter(Boolean).join(' · ');
      return send(question,{local:true,target,confirmed:true,proposed:next});
    }catch(e){message(e.message||'请核实比较条件。');}
  };
}
