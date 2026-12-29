import {esc} from './ui.js';
import {roomPlan} from './floor-plan.js';
import {manualStation} from './type-data.js';

export function equipmentPosition(d,asset){
  const station=asset?.active&&asset.stationId&&d.stations.find(s=>s.id===asset.stationId);
  const areaId=station?.areaId||asset?.areaId;
  const area=areaId?d.areas?.find(a=>a.id===areaId)?.name||'授权车间':'全厂共享';
  const point=station?station.code+' · '+station.name:asset?.active&&asset.stationId?'安装待确认':asset?.location;
  return [area,point].filter(Boolean).join(' / ');
}

// Coordinates, the asset assignment and the acquisition channel are independent.
// Never match by code, model, location text or production activity.
export const placement=(d,station)=>station&&roomPlan(d,station.areaId)?.stations.find(p=>p.id===station.id)?.placed;
export const installedAt=(asset,station)=>!!(asset?.active&&station?.active&&asset.stationId===station.id);
export const channelFor=(d,station,asset)=>installedAt(asset,station)&&!manualStation(station)?
  d.channels?.find(c=>c.stationId===station.id&&c.assetId===asset.id):undefined;

export function installationState(d,station,asset,placed=placement(d,station)){
  const installed=installedAt(asset,station);
  const channel=channelFor(d,station,asset);
  const layout=placed===true?'已摆放':placed===false?'待摆放':station?'待确认':'无工位';
  const equipment=installed?'已安装':'未安装';
  const status=(network,note='')=>({layout,equipment,network,note});
  if(!station&&asset?.active&&asset.stationId)
    return {layout:'待确认',equipment:'待确认',network:'待确认',note:'当前范围内无法核对安装工位。'};
  if(station?.type==='manual')return {layout,equipment:'无需设备',network:'不适用',note:'人工作业工位可直接安排作业，通过现场任务报工。'};
  if(station?.type==='qc')return status('不适用','人工检验工位通过现场报工记录结果。');
  if(!installed)return status('未联网',!station?'暂存设备可在此安装到工位，也可从车间布局添加。':
    placed?'工位已摆放，尚未安装设备。':'工位可先安装设备，再在布局中摆放工位。');
  if(!channel)return status('未联网','尚未配置只读采集。');
  if(station.quality==='offline')return status('已离线','采集端已报告设备离线。');
  if(station.quality==='stale')return status('数据过期','暂无有效采样，请检查采集通道。');
  if(!station.capturedAt)return status('待采样','已配置只读采集，等待首条有效采样。');
  if(station.quality!=='valid'||!Number.isFinite(Date.parse(station.capturedAt))||!['running','idle','alarm'].includes(station.state))
    return status('信号未知','已收到采样，暂时无法确认设备状态。');
  return status('已联网','只读采集正常，已收到有效采样。');
}

export function installationStatus(d,station,asset,placed){
  const {layout,equipment,network,note}=installationState(d,station,asset,placed);
  const item=(key,label,value,tone='')=>`<div data-state-key="${key}" data-tone="${tone}"><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<div class="fx-install" data-install-status>
    <dl aria-label="设备安装状态">
      ${item('layout','工位布局',layout,layout==='已摆放'?'info':'')}
      ${item('equipment','设备安装',equipment,equipment==='已安装'?'ok':'')}
      ${item('network','只读采集',network,network==='已联网'?'ok':['已离线','数据过期','信号未知'].includes(network)?'warn':'')}
    </dl><p>${esc(note)}</p></div>`;
}
