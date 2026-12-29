import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogDefaults,directoryRows,productQuery,renderCatalog,setFilter,versionSummary} from '../src/factory/product-catalog.js';
import {categoryName,categoryPaths,productForm} from '../src/factory/product-directory.js';
import {orderEntry,orderLine} from '../src/factory/order-book.js';

const nodes=[
  {id:'root',name:'传动件',parentId:null},
  {id:'sub',name:'轴类',parentId:'root'},
  {id:'leaf',name:'短轴',parentId:'sub'},
  {id:'other',name:'箱体',parentId:null},
];
const product={id:'1',code:'P-1',name:'异形短轴',drawingNo:'Z-33',partNo:'KH-21',category:'短轴',categoryId:'leaf',
  active:true,customer:'甲厂',material:'40Cr',tags:['首单']};
function context(){
  return {s:{catalog:catalogDefaults()},p:{stationIds:null},can:()=>true,
    d:{factory:{areaId:null},productCategories:nodes,products:[product],versions:[],productCatalog:{active:1}}};
}

test('产品库默认卡片，两种视图共用筛选、选中产品和分页布局',()=>{
  const ctx=context(),{s}=ctx,c=s.catalog,layouts=[];
  s.resourceCards=false;
  s.id=product.id;
  Object.assign(c,{category:'leaf',q:'短轴',selected:[product.id],result:{
    total:1,page:1,size:20,items:[{...product,versions:[],cover:{jpeg:'cGhvdG8='}}]
  }});
  ctx.lists={product:(_,cards,id)=>{layouts.push([cards,id]);return '';}};
  const before=productQuery(c);
  for(const cards of [true,false,true]){
    const html=renderCatalog(ctx);
    assert.match(html,/role="group" aria-label="产品显示方式"/);
    assert.deepEqual([...html.matchAll(/data-do="product-style" data-id="(\w+)" aria-pressed="(\w+)"/g)].map(m=>m.slice(1)),
      [['cards',String(cards)],['table',String(!cards)]]);
    assert.ok(html.includes(cards?'class="pc-cards"':'class="pc-rows"'));
    assert.equal(html.includes('class="pc-facts"'),cards);
    assert.equal(html.match(/class="pc-photo"/g)?.length,1);
    assert.match(html,/data-id="1" data-selected="true"/);
    assert.match(html,/data-pc-check="1"[^>]*checked/);
    assert.equal(productQuery(c),before);
    s.cards=!cards;
  }
  assert.deepEqual(layouts,[[true,'1'],[false,'1'],[true,'1']]);
});

test('产品卡保留图号和料号，分类去重，无封面时使用示意图',()=>{
  const ctx=context();
  ctx.s.catalog.result={total:1,page:1,size:10,items:[{...product,tags:['短轴','短轴类','车削'],versions:[]}]};
  const html=renderCatalog(ctx);
  assert.match(html,/>短轴 · 车削<\/span>/);
  assert.match(html,/class="pc-part"/);
  assert.match(html,/<dt>图号<\/dt><dd>Z-33<\/dd>/);
  assert.match(html,/<dt>料号<\/dt><dd>KH-21<\/dd>/);
  assert.match(html,/查看档案/);
});

test('产品档案和目录独立开关，切换产品不改变目录和筛选',()=>{
  const ctx=context(),{s}=ctx,c=s.catalog;
  Object.assign(c,{directory:'customer',customer:'甲厂',expanded:['root','sub']});
  const query=productQuery(c);
  for(const id of ['',product.id,'2','']){
    s.id=id;
    for(const collapsed of [false,true]){
      c.collapsed=collapsed;
      const html=renderCatalog(ctx);
      assert.equal(html.includes('class="pc-directory"'),!collapsed);
      assert.equal(html.includes('role="separator"'),!collapsed);
      assert.ok(html.includes('data-do="pc-collapse" aria-expanded="'+!collapsed+'"'));
      assert.ok(html.includes(collapsed?'展开目录':'收起目录'));
      assert.ok(html.includes(collapsed?'data-dir="none"':'data-dir="customer"'));
      assert.equal(productQuery(c),query);
    }
  }
});

test('catalog query omits client state and retains literal all and punctuation in user fields',()=>{
  const c={...catalogDefaults(),q:'  all ',customer:'A+B & C',category:'sub',tag:'all',selected:['private'],directoryQuery:'ignored'};
  assert.deepEqual(Object.fromEntries(new URLSearchParams(productQuery(c))),{
    q:'all',category:'sub',customer:'A+B & C',tag:'all',page:'1',size:'20',sort:'code'
  });
  setFilter(c,'page',3);
  assert.deepEqual(c.selected,['private']);
  setFilter(c,'material','40Cr');
  assert.deepEqual(c.selected,[]);
  assert.equal(c.page,1);
});

test('directory search keeps ancestors and resolves category by stable ID',()=>{
  const c=catalogDefaults();
  assert.equal(categoryName(nodes,product),'传动件 / 轴类 / 短轴');
  assert.equal(categoryName(nodes.map(n=>n.id==='sub'?{...n,parentId:'other'}:n),product),'箱体 / 轴类 / 短轴');
  const paths=categoryPaths(nodes);
  assert.doesNotMatch(directoryRows(c,paths),/短轴/);
  c.directoryQuery='短轴';
  const rows=directoryRows(c,paths);
  assert.match(rows,/传动件.*轴类.*短轴/s);
  assert.doesNotMatch(rows,/箱体/);
  c.directory='customer';c.directoryQuery='甲';
  c.result={facets:{customers:[{name:'乙厂',count:1},{name:'甲<厂>',count:2}]}};
  assert.match(directoryRows(c,paths),/甲&lt;厂&gt;/);
  assert.doesNotMatch(directoryRows(c,paths),/乙厂|甲<厂>/);
});

test('category maintenance is factory-wide, excludes cycles and respects subtree height',()=>{
  const ctx=context();
  assert.match(renderCatalog(ctx),/data-do="pc-manage"/);
  ctx.d.factory.areaId='A01';
  assert.doesNotMatch(renderCatalog(ctx),/data-do="pc-manage"/);
  ctx.d.factory.areaId=null;ctx.p.stationIds=['station'];
  assert.doesNotMatch(renderCatalog(ctx),/data-do="pc-manage"/);
  const root=productForm(ctx,'category.save','root').html;
  assert.doesNotMatch(root,/option value="(?:sub|leaf|root|other)"/);
  const sub=productForm(ctx,'category.save','sub').html;
  assert.match(sub,/option value="other"/);
  assert.doesNotMatch(sub,/option value="(?:sub|leaf)"/);
});

test('new and derived products inherit the expected fields without copying customer identifiers',()=>{
  const ctx=context();
  Object.assign(ctx.s.catalog,{category:'other',customer:'乙厂'});
  const created=productForm(ctx,'product.save','').html;
  assert.match(created,/value="other" selected/);
  assert.match(created,/value="乙厂"/);
  const copy=productForm(ctx,'product.copy','1').html;
  assert.match(copy,/value="leaf" selected/);
  assert.match(copy,/value="40Cr"/);
  assert.doesNotMatch(copy,/甲厂|乙厂|Z-33|KH-21|首单/);
});

test('applicable routes stay distinct from submissions, inactive files and restricted routes',()=>{
  const p={...product,versions:[
    {version:'V4',state:'submitted',drawing:'C'},
    {version:'V3',state:'published',drawing:'B',effective:true},
    {version:'V2',state:'published',drawing:'A',effective:false},
  ]};
  assert.match(versionSummary(p),/图 B · V3.*V4 待审核/s);
  assert.doesNotMatch(versionSummary(p),/V2/);
  assert.doesNotMatch(versionSummary(p,false),/V[234]/);
  assert.doesNotMatch(versionSummary({...p,active:false}),/V[234]/);
  assert.match(versionSummary({...p,versions:p.versions.slice(0,1)}),/暂无适用工艺/);
});

test('order lines require an explicit product and do not substitute disabled or missing products',()=>{
  const {d}=context();
  assert.match(orderLine(d),/name="product" value=""/);
  assert.match(orderLine(d,{productId:product.id}),/甲厂 · Z-33 · 料号 KH-21/);
  const sameNumber={products:[{...product,partNo:product.drawingNo}]};
  assert.match(orderLine(sameNumber,{productId:product.id}),/<small>甲厂 · Z-33<\/small>/);
  for(const products of [[],[{...product,active:false}]]){
    const html=orderLine({products},{productId:product.id});
    assert.match(html,/原产品不可用/);
    assert.match(html,/name="product" value=""/);
  }
  const empty={...d,products:[]};
  assert.match(orderEntry({d:empty},'order.create').html,/搜索并选择产品/);
  assert.throws(()=>orderEntry({d:{...empty,productCatalog:{active:0}}},'order.create'),/登记产品/);
});
