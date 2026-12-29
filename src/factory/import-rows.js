import {request,saveBlob,sitePath} from './api.js';
import {btn,esc,fields,hint,input,tag} from './ui.js';

const templates={
  orders:'订单编号,客户,客户单号,交期,产品编号,数量,备注\r\nSO-001,示例客户,PO-001,2027-01-20,P-001,20,首批\r\nSO-001,示例客户,PO-001,2027-01-20,P-002,30,首批',
  products:'产品编号,产品名称,图号,材料,客户,分类\r\nP-001,导向套,DT-001,45钢,示例客户,',
  resources:'规格编号,规格名称,类别,单位,实物编号或批次号,数量,存放位置,来源,管理方式,设备类型\r\nEQ-L-01,数控车床,制造设备,台,L-001,1,待安装区,采购,逐件追溯,数控车床\r\nBL-01,铝合金毛坯,材料与毛坯,件,AL-001,50,料架A,来料,按批次扣减,\r\nDJ-01,硬质合金刀片,刀具与刀柄,片,DT-001,10,刀具柜,自购,按批次扣减,'
};
export function importRows(target,person,revision){
  const product=target==='products';
  const orders=target==='orders',title=orders?'订单':product?'产品':'资源';
  let accepted=null;
  const editor=fields((target==='resources'?'批量导入':'批量登记')+title,'directory.import',
    hint('使用 UTF-8 CSV，每次最多 100 条。保留表头，先删除模板示例。已存在的编号不会被覆盖。')+
    '<div class="fx-wide">'+btn('csv-template','下载'+title+'模板',target,'download')+'</div>'+
    input('csv','选择文件','','file','accept=".csv,text/csv" required',true)+
    hint(orders?'同一订单的不同产品分行填写，客户、交期、客户单号与备注须相同。客户单号和备注可留空。只登记订单，稍后按已发布工艺下达批次。':product?'分类请填写已有且唯一的分类名，留空为未分类。图纸和工艺可在建档后继续上传。':
      '每行填写规格编号和实物编号或批次号，导入时不自动编号。相同规格可分行登记，默认全厂共享。设备、夹具、量具逐件追溯，数量填 1。材料按批次扣减，刀具可选两种方式。')+
    (target==='resources'?hint('制造设备须填写已启用的设备类型名称，例如卧式加工中心。其他类别留空。旧模板仍可使用，导入后设备暂存，安装时再选工位。'):'')+
    '<div class="fx-wide fx-import" data-import role="status"></div>','',target==='resources'?'确认导入':'确认登记',form=>{
      if(!accepted||accepted.file!==form.elements.csv.files[0])throw Error('请先选择通过检查的文件。');
      return {csvText:accepted.text,target};
    });
  editor.bind=form=>{
    const submit=form.querySelector('[type=submit]'),out=form.querySelector('[data-import]');
    submit.disabled=true;
    const field=form.elements.csv;
    form.querySelector('[data-do=csv-template]').onclick=event=>{
      event.stopPropagation();
      saveBlob(new Blob(['\uFEFF',templates[target]+'\r\n'],{type:'text/csv;charset=utf-8'}),'MiniMOM-'+title+'导入模板.csv');
    };
    field.onchange=async()=>{
      const file=field.files[0];
      submit.disabled=true;
      accepted=null;
      out.textContent='';
      if(!file)return;
      out.textContent='正在核对编号与字段…';
      try{
        if(file.size>96000)throw Error('文件过大，请拆分为 96 KB 以内的 CSV。');
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
        const result=await request(sitePath(person)+'/imports/check',{method:'POST',person,
          body:{kind:'directory.import',target,csvText:text}});
        if(file!==field.files[0]||!form.isConnected)return;
        if(result.revision!==revision)throw Error('数据已更新，请刷新后重新核对。');
        const errors=result.rows.filter(r=>r.problem);
        out.innerHTML=tag('共 '+(orders?new Set(result.rows.map(r=>r.code)).size+' 单 · ':'')+result.rows.length+' 条 · '+(errors.length?'需修正 '+errors.length+' 条':'校验通过'),errors.length?'danger':'ok')+
          '<div class="fx-import-list">'+(errors.length?errors:result.rows).map(r=>'<div><b>第 '+r.line+' 行</b><span>'+esc(r.code+' · '+r.name)+'</span><small>'+esc(r.problem||r.warning||'可登记')+'</small></div>').join('')+'</div>';
        if(!errors.length){accepted={file,text};submit.disabled=false;}
      }catch(error){
        if(file===field.files[0])out.textContent=error instanceof TypeError?'请另存为 UTF-8 编码的 CSV 再上传。':error.message;
      }
    };
  };
  return editor;
}
