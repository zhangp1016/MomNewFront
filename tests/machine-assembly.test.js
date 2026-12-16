import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3,Group,Vector3} from 'three';
import {createMachine} from '../src/machines/machine.js';
import {defaultLayout,normalizeLayout} from '../src/layout.js';
import {placeLabels} from '../src/label-placement.js';

test('立加和车床远近景共享锚点和轮廓，分件合批不突破几何预算',()=>{
  for(const kind of ['mill','lathe']){
    const models=[false,true].map(detail=>createMachine({id:'TEST-01',kind,detail}));
    const [shop,inspection]=models;
    assert.deepEqual(shop.dimensions,inspection.dimensions);
    for(const id of ['work','spindle','table','panel','tool']){
      assert.ok(shop.anchor(id).distanceTo(inspection.anchor(id))<1e-6);
    }
    for(const asset of models){
      let triangles=0,draws=0;
      asset.root.traverse(o=>{
        if(!o.isMesh)return;
        draws++;
        const points=o.geometry.attributes.position;
        assert.equal(o.geometry.attributes.color.count,points.count);
        assert.ok(points.array.every(Number.isFinite));
        triangles+=(o.geometry.index?.count??points.count)/3;
      });
      assert.ok(triangles>3000&&triangles<=(asset===shop?9500:24000));
      assert.ok(draws<=36);
      const size=new Box3().setFromObject(asset.root).getSize(new Vector3());
      assert.ok(size.x>3.5&&size.x<4.4&&size.y>2.5&&size.z<2.9);
      const parent=new Group();parent.add(asset.root);asset.dispose();assert.equal(parent.children.length,0);
    }
  }
});

test('观察门、剖视和运动轴作用于各自设备实例，工作台及卡盘不会互相干扰',()=>{
  for(const kind of ['mill','lathe']){
    const m=createMachine({id:'A',kind}),b=createMachine({id:'B',kind});
    const part=name=>m.root.getObjectByName(name);
    const original=m.anchor('table');
    m.mode('inside');
    assert.ok(part('leftDoor').position.x<0&&part('rightDoor').position.x>0);
    assert.equal(b.root.getObjectByName('leftDoor').position.x,0);
    m.pose([.22,.11,-.05],1.2,'执行中');
    assert.ok(m.anchor('table').distanceTo(original)>.1);
    assert.ok(b.anchor('table').equals(original));
    assert.equal(kind==='mill'?part('rotor').rotation.y:part('chuck').rotation.x,1.2);
    m.mode('透视');assert.equal(part('enclosure').visible,false);
    assert.equal(part('leftDoor').visible,false);
    m.mode('outside');assert.equal(part('enclosure').visible,true);
    assert.equal(part('leftDoor').position.x,0);
    assert.equal(part('rightDoor').visible,true);
    m.dispose();b.dispose();
  }
});

test('默认辅助器具远离中央通道，已保存的自定义坐标与朝向保持不变',()=>{
  const layout=defaultLayout();
  const props=layout.filter(i=>!i.device);
  assert.ok(props.every(i=>Math.abs(i.x)>2.15));
  const existing=layout.map(i=>({...i,x:3.2,z:5.9,angle:-43}));
  assert.deepEqual(normalizeLayout(existing),existing);
});

test('告警摘要为文字留出高度，并在小屏降为可点击编号',()=>{
  const input=[{id:'CNC-04',x:260,y:152,priority:2,reason:'首件待确认',side:-1}];
  const labels=width=>placeLabels(input,{width,height:400,density:'pin'}).get('CNC-04');
  assert.equal(labels(1400).h,53);
  assert.equal(labels(370).kind,'pin');
});
