import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTour,presentationMarkup} from '../src/showcase.js';
import {machines,snapshot} from '../src/data.js';

test('巡航按实际设备与工序构建，包含运行、订单路线、人工终检和异常',()=>{
  const stops=buildTour(machines,snapshot({phase:'ready'}));
  assert.deepEqual(stops.map(s=>s.ids),[[],['CNC-02'],['CNC-01','CNC-03','QC-01'],['QC-01'],['CNC-04']]);
  assert.match(stops[2].subtitle,/粗加工 → 精车 → 终检/);
  assert.match(stops.at(-1).subtitle,/换刀后首件待确认/);
  assert.match(presentationMarkup(),/退出展示/);
});
test('空布局仍能返回全景，单个工位不重复生成巡航站点',()=>{
  const orders=snapshot({phase:'ready'});
  assert.equal(buildTour([],orders).length,1);
  assert.equal(buildTour(machines.filter(m=>m.runtime==='告警'),orders).length,2);
});
