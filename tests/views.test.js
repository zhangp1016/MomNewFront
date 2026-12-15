import test from 'node:test';
import assert from 'node:assert/strict';
import {batchSummary,escapeHtml,loadOrders,loadVersions} from '../src/workflow.js';
import {snapshot,machines} from '../src/data.js';
import {orderItems,summarizeItems,linkedStations} from '../src/order-items.js';
import {loadCatalog} from '../src/catalog.js';
import {loadCategories,migrateCatalog} from '../src/categories.js';
import {filterProducts,renderLibraryPage,versionIndex} from '../src/pages/catalog.js';
import {renderApprovalQueue,renderProductWorkspace,matchesApproval} from '../src/product-workspace.js';
import {renderCockpit} from '../src/order-cockpit.js';
import {renderOrderItems,batchEditor} from '../src/order-items-view.js';
import {orderWorkspace,showArrangement} from '../src/order-workspace.js';
import {filePreview,fileSize} from '../src/product-docs.js';

const versions=loadVersions();
const current=snapshot({phase:'ready'},loadOrders());
const categories=loadCategories();
const catalog=migrateCatalog(loadCatalog(versions,current),categories);
const ui={
  button:label=>`<button>${label}</button>`,badge:escapeHtml,progress:()=>'<progress></progress>',
  orderLabel:item=>item.good+' / '+item.quantity,linked:linkedStations,
  byMachine:id=>machines.find(m=>m.id===id),photo:()=>'',categoryLabel:()=>'',current,
  productItem:(order,name)=>orderItems(order).find(item=>item.name===name)
};
function valid(html){
  assert.ok(html.length>60);
  assert.doesNotMatch(html,/undefined|NaN|\[object Object\]|<恶意标签>/);
}

test('订单看板、时间线、列表、空状态及全量订单页签均可渲染',()=>{
  const opts={filter:'全部',stageFilter:'all',orderSort:'due',metric:'all',customer:'',offset:0};
  for(const orderView of ['board','timeline','list']){
    const stress=Array.from({length:70},(_,i)=>({...current[i%current.length],id:'T-'+i,name:'<恶意标签>'+'超长产品'.repeat(15)}));
    valid(renderCockpit(stress,{...opts,orderView},ui));
    valid(renderCockpit(current,{...opts,orderView,customer:'无匹配的客户'},ui));
  }
  for(const order of current){
    const canPlan=order.lifecycle==='已登记';
    for(const tab of ['overview','technical','plan','execution','quality','delivery','history']){
      if(tab==='plan'&&!showArrangement(order,canPlan))continue;
      const html=orderWorkspace(order,tab,{...ui,canPlan,canDeliver:true,itemControls:()=>renderOrderItems(order,versions,ui,'technical')});
      valid(html);
      assert.equal(html.includes('id="order-delivery"'),tab==='delivery'&&order.good>0);
    }
  }
});

test('产品目录、衍生关系、全部档案页签和审批状态',()=>{
  const {related,latestOf,stateOf}=versionIndex(versions);
  const ctx={...ui,productSearch:'',categorySelection:'all',productMaterial:'全部',productSort:'name',productStatus:'全部',
    catalog,categories,collapsed:new Set(),selectedProducts:new Set(),pending:0,latestOf,stateOf,directoryOpen:false};
  assert.equal(filterProducts({...ctx,productSearch:'BRZ-'}).length,3);
  for(const productView of ['cards','list','family'])valid(renderLibraryPage(filterProducts(ctx),{...ctx,productView}));
  for(const product of catalog){
    for(const tab of ['overview','documents','programs','route','approvals','orders']){
      valid(renderProductWorkspace(product,tab,{...ui,active:latestOf(product),latest:latestOf(product),state:stateOf(product),
        category:'测试',related:related(product),documentFilter:'all',preview:''}));
    }
  }
  const all=['草稿','待审核','已退回','已审核','已发布'].map(lifecycle=>({...versions[0],lifecycle}));
  assert.equal(all.filter(v=>matchesApproval(v,'pending')).length,3);
  for(const filter of ['pending','待审核','已审核','已退回','all'])valid(renderApprovalQueue(all,filter,ui.badge));
});

test('分批校验支持中英文逗号并拒绝无效数量',()=>{
  assert.equal(batchSummary(' 2，3, 5',10).ok,true);
  for(const invalid of ['','3,','3,-1','1.5,1.5','3.0','3e0','0x3','2,0','0,3']){
    assert.equal(batchSummary(invalid,3).ok,false);
  }
});

test('预览文本截断、文件大小和不支持的格式',()=>{
  assert.equal(filePreview({text:'图'.repeat(24001)}).truncated,true);
  assert.equal(fileSize({content:'YQ=='}),'1 B');
  assert.equal(filePreview({content:'AA==',name:'x.bin'}).kind,'unsupported');
  assert.equal(filePreview({content:'/?',name:'x.dat'}).kind,'none');
  assert.equal(filePreview({content:'YQ==',name:'x.txt'}).text,'a');
});

test('完整页及详情抽屉共用分批输入和合计提示，工艺切换时可整体保留',()=>{
  const item={id:'line',name:versions[0].name,quantity:9,good:0,processVersionId:versions[0].id,
    operations:versions[0].operations,batches:[6,3].map((quantity,i)=>({id:'part'+i,number:i+1,quantity,good:0,operations:[]}))};
  const order=summarizeItems({id:'MO-0999',customer:'验收',due:'2026-12-25',items:[item],lifecycle:'已登记'});
  const editor=batchEditor(item,ui.button);
  assert.match(editor,/value="6,3"[\s\S]*data-valid="true"[\s\S]*2 批 · 共 9 \/ 9 件<\/output>\s*<\/div>$/);
  assert.ok(renderOrderItems(order,versions,ui,'drawer').includes(editor));
  const plan=orderWorkspace(order,'plan',{...ui,canPlan:true});
  assert.ok(plan.includes(editor));
  valid(plan);
});
