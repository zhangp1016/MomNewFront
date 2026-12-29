import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera, Vector3} from 'three';
import {stationFootprint,disposeParts} from '../src/workshop-graphics.js';
import {frameWorkshop,blocksFocus,visibleWall} from '../src/workshop-camera.js';
import {placeLabels} from '../src/label-placement.js';
import {defaultLayout} from '../src/layout.js';
import {workshopOverview,workshopToolbar} from '../src/pages/workshop.js';
import {topBar} from '../src/components/navigation.js';

test('品牌与车间概况分层，筛选器只在底部，演示标识随标题保留',()=>{
  assert.match(topBar(),/class="brand"/);
  assert.doesNotMatch(topBar(),/精密机加工车间/);
  assert.doesNotMatch(workshopOverview(),/workshop-status-filter/);
  assert.match(workshopOverview(),/一号机加车间.+演示/);
  assert.match(workshopToolbar(),/id="workshop-status-filter"/);
});

test('全景容纳底座与高墙，聚焦机床不被抽屉遮挡',()=>{
  for(const [width,height] of [[320,640],[390,844],[768,920],[1190,1018],[1280,720],[1366,768],[1677,1136],[1920,1080]]){
    const modes=['angle','top'];
    const targets=[[],...defaultLayout().filter(i=>i.device).map(i=>[i])];
    for(const mode of modes)for(const items of targets){
      if(width<700&&items.length)continue;
      const regions={header:{bottom:74},footer:{top:height-88},overview:{right:334,width:310,bottom:width<760?145:289}};
      if(items.length)regions.drawer={left:width-390};
      const fov=width<height?48:35;
      const {target,position,offsetX,offsetY}=frameWorkshop({width,height,fov,mode,items,regions});
      const camera=new PerspectiveCamera(fov,width/height,.15,200);
      camera.position.copy(position);
      camera.setViewOffset(width,height,offsetX,offsetY,width,height);
      camera.lookAt(target);camera.updateMatrixWorld();
      for(const dx of [-1,1])for(const dz of [-1,1])for(const top of [0,1]){
        const item=items[0];
        const point=item?new Vector3(item.x+dx*2.25,top*3.25,item.z+dz*2.1):
          new Vector3(12*dx,mode==='angle'?5.7*top:0,11*dz);
        point.project(camera);
        const x=(point.x+1)*width/2,y=(1-point.y)*height/2;
        assert.ok(x>=0&&x<=(regions.drawer?.left??width)&&y>74&&y<height-88,JSON.stringify({x,y,width,mode,item}));
      }
    }
  }
});

test('三排机床的默认斜视留出前后排间隙，设施、单机、俯视和手动编辑不触发抬升',()=>{
  const layout=[-7.4,.4,7.4].map(z=>({device:true,x:-6,z,modelWidth:3.55,modelDepth:2.34,angle:0}));
  for(const [width,height] of [[1280,720],[1920,980],[2552,1308]]){
    const opts={width,height,fov:35,mode:'angle',regions:{header:{bottom:74},footer:{top:height-88}}};
    const low=frameWorkshop(opts);
    const raised=frameWorkshop({...opts,layout});
    const camera=new PerspectiveCamera(opts.fov,width/height,.15,200);
    camera.position.copy(raised.position);
    camera.lookAt(raised.target);camera.updateMatrixWorld();
    const screenY=(z,y)=>new Vector3(-6,y,z).project(camera).y;
    for(const [rear,front] of [[layout[0],layout[1]],[layout[1],layout[2]]]){
      assert.ok(screenY(rear.z+1.17,0)>screenY(front.z-1.17,3));
    }
    for(const override of [{device:false},{x:6}]){
      assert.deepEqual(frameWorkshop({...opts,layout:[...layout.slice(0,2),{...layout[2],...override}]}),low);
    }
    for(const mode of [{mode:'top'},{editing:true},{items:[layout[1]]},{items:layout}]){
      assert.deepEqual(frameWorkshop({...opts,...mode,layout}),frameWorkshop({...opts,...mode}));
    }
  }
});

test('全景标签使用编号，异常带状态，靠边标签仍在画布内',()=>{
  const labels=placeLabels([{id:'a',x:25,y:70,side:-1,priority:0},{id:'b',x:960,y:70,side:1,priority:2}],
    {width:980,height:600,density:'pin'});
  assert.equal(labels.get('a').kind,'pin');
  assert.equal(labels.get('b').kind,'compact');
  assert.ok(labels.get('a').left>=0&&labels.get('b').right<=980);
});

test('聚焦视线只剖开前方遮挡物，保留目标和远处设备',()=>{
  const selected={id:'CNC-03',device:true,x:7,z:-.5};
  const eye={x:7,y:4,z:9};
  assert.equal(blocksFocus(eye,selected,selected),false);
  assert.equal(blocksFocus(eye,selected,{...selected,id:'other',z:5}),true);
  assert.equal(blocksFocus(eye,selected,{...selected,id:'other',z:-5}),false);
  assert.equal(blocksFocus(eye,selected,{...selected,id:'other',x:-7,z:5}),false);
});

test('选中标记沿工位四角呈现，辅助设施无固定警戒线，释放后无残留',()=>{
  const parent=new Group();
  const mill=stationFootprint(parent,{type:'mill',device:true});
  const rack=stationFootprint(parent,{type:'rack',device:false});
  assert.equal(mill.markings.children[0].count,4);
  assert.equal(mill.focus.children[0].count,8);
  assert.equal(mill.focus.visible,false);
  assert.equal(rack.markings.children.length,0);
  for(const item of [mill,rack]){
    disposeParts(item.focus);disposeParts(item.markings);
  }
  assert.equal(parent.children.length,0);
});

test('三面墙分段避让，俯视、编辑、漫游和总开关互不干扰',()=>{
  const full={target:new Vector3(),eye:new Vector3(3,16,32),start:5.5,end:11};
  for(const side of ['left','right','back']){
    const bay={...full,side};
    assert.equal(visibleWall(bay),true);
    assert.equal(visibleWall({...bay,editing:true}),false);
    assert.equal(visibleWall({...bay,eye:new Vector3(0,40,0)}),false);
    assert.equal(visibleWall({...bay,walking:true,eye:new Vector3(0,1.7,0)}),true);
    assert.equal(visibleWall({...bay,enabled:false,walking:true}),false);
  }
  const right={...full,side:'right',eye:new Vector3(18,4,5),target:new Vector3(6,1,-2)};
  assert.equal(visibleWall({...right,start:0,end:5.5}),false);
  assert.equal(visibleWall({...right,side:'left'}),true);
  const diagonal={...right,eye:new Vector3(13,18,34),target:new Vector3()};
  assert.equal(visibleWall(diagonal),false);
  assert.equal(visibleWall({...diagonal,start:-11,end:-5.5}),true);
});
