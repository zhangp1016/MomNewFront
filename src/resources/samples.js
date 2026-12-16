import {groups} from './library.js';

// These are local examples. Neither the dimensions nor the station assignments
// below are machine-tool manufacturer data or actual inventory.
export function resourceExamples(){
  const source='演示台账',at='2026-01-01T00:00:00.000Z',actor='演示管理员';
  const resources=[
    ['vmc','machine','VMC-850','立式加工中心','三轴 · 800 × 500 × 500 mm','通用控制器 · 演示'],
    ['lathe','machine','L-200','数控车床','两轴 · 回转直径 200 mm','通用车削 · 演示'],
    ['fixture','fixture','F-01','阀块专用夹具','F-01 · J1','底面定位 · 液压阀块'],
    ['tool','tool','TA-01','组合立铣刀','BT40 · ER32 · A.1','直径 12 mm · 伸出 45 mm'],
    ['insert','tool','IN-04','通用刀片','刀片 · A.1','按片领用','stock'],
    ['al','material','AL-01','铝合金方坯','6061 · 样例','T6 · 120 × 80 × 50 mm','lot'],
    ['gauge','gauge','Q-01','数显卡尺','0 – 150 mm','分辨力 0.01 mm']
  ].map(([id,type,code,name,a,b,mode='serial'])=>({id,type,code,name,mode,unit:mode==='stock'?'片':groups[type].unit,
    properties:Object.fromEntries(Object.keys(groups[type].fields).map((k,i)=>[k,[a,b][i]])),source,at,actor}));
  const assets=[
    ...['01','02','04','03','05'].map(n=>['mc'+n,['03','05'].includes(n)?'lathe':'vmc','EQ-'+n,'一号机加车间','CNC-'+n]),
    ['fix1','fixture','F-01-001','工装区 A-03'],['fix2','fixture','F-01-002','工装区 A-03'],
    ['ta1','tool','TA-01-001','刀具柜 T-02'],['ta2','tool','TA-01-002','刀具柜 T-02'],
    ['in1','insert','IN-04-A','刀具柜 T-03','',100],
    ['al1','al','AL-6101','原料区 M-01','',50,'材质单 A061'],
    ['al2','al','AL-6102','原料区 M-02','',80,'材质单 A062'],
    ['al3','al','AL-6103','待清点区'],
    ['q1','gauge','Q-01-001','终检台','QC-01'],['q2','gauge','Q-01-002','计量室','QC-01']
  ].map(([id,resourceId,code,location,station='',quantity=null,certificate=''])=>({id,resourceId,code,location,station,quantity,
    certificate,source,at,actor}));
  const calibrations=['q1','q2'].map((assetId,i)=>({id:'cal-'+assetId,assetId,certificate:'CAL-0'+(i+1),
    from:'2026-01-01',to:i?'2026-06-30':'2028-12-31',pass:true,actor,at}));
  const configurations=assets.filter(a=>a.id.startsWith('mc')).map(a=>({id:'config-'+a.id,assetId:a.id,version:'CFG-01',
    details:a.resourceId==='vmc'?'XYZ 三轴 · 通用控制器 · 主轴 BT40':'XZ 两轴 · 通用车削',at,actor}));
  const models=[
    ['mill-display','vmc','外观模型','display',{scene:'mill',up:'Y'}],
    ['lathe-display','lathe','外观模型','display',{scene:'lathe',up:'Y'}],
    ['mill-geom','vmc','三轴机床参数','engineering',{axes:['X','Y','Z'],travel:[800,500,500],table:[900,450],spindle:'BT40'}],
    ['fix-geom','fixture','定位基座参数','engineering',{size:[220,150,45],datum:'底面中心',clamp:'夹紧'}],
    ['tool-geom','tool','刀柄与切削部参数','engineering',{holder:'BT40-ER32',diameter:12,fluteLength:28,projection:45}],
    ['stock-geom','al','方坯尺寸','engineering',{shape:'block',size:[120,80,50]}]
  ].map(([id,resourceId,name,purpose,parameters])=>({id,resourceId,name,purpose,parameters,version:'R1',units:purpose==='display'?'m':'mm',
    license:'内部演示',source:purpose==='display'?'车间三维展示':'演示尺寸 · 未经实机标定',at,actor}));
  return {resources,assets,configurations,calibrations,models,setups:[],checks:[]};
}
