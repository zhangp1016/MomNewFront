// Read-only boundary. All values used by the UI have explicit units and a
// per-channel quality. In particular, an absent value never becomes zero.
export const metrics=[
  {key:'rpm',label:'主轴转速',unit:'r/min',max:3000},
  {key:'power',label:'主轴功率',unit:'kW',max:7,digits:1},
  {key:'feed',label:'进给速度',unit:'mm/min',max:500},
  {key:'load',label:'主轴负载',unit:'%',max:100}
];
export const metricOrder=[0,3,2,1];
export const qualityLabel={
  valid:'有效',partial:'部分缺失',stale:'数据过期',missing:'缺少采样',invalid:'数据无效',
  disconnected:'采集中断',unavailable:'未采集',manual:'人工记录',unconfirmed:'待核实'
};

export function normalizeTelemetry(packet,now=Date.now()){
  const {deviceId,source,sequence,time,receivedAt,signals={},intervalMs}=packet??{};
  if(typeof deviceId!=='string'||!deviceId.trim()||typeof source!=='string'||!source.trim()||
      !Number.isSafeInteger(sequence)||!Number.isFinite(time)||!Number.isFinite(now)||
      !Number.isFinite(receivedAt)||!Number.isFinite(intervalMs)||intervalMs<=0){
    throw new TypeError('缺少设备、来源、采样序号、时间或采样周期');
  }
  const channels=metrics.map(({key,unit})=>{
    const signal=signals?.[key];
    const at=signal?.time??time;
    const explicit=signal?.quality;
    const quality=packet.quality&&packet.quality!=='valid'&&packet.quality!=='partial'?packet.quality:
      !signal?'missing':explicit&&explicit!=='valid'?explicit:
      !Number.isFinite(signal.value)||signal.unit!==unit||!Number.isFinite(at)||at>now+intervalMs?'invalid':
      now-at>intervalMs*3?'stale':'valid';
    return {key,unit,time:at,quality:Object.hasOwn(qualityLabel,quality)?quality:'invalid',
      value:quality==='valid'?signal.value:null};
  });
  const quality=channels.every(ch=>ch.quality===channels[0].quality)?channels[0].quality:'partial';
  return {deviceId,source,sequence,time,receivedAt,intervalMs,channels,quality,
    values:channels.map(ch=>ch.value)};
}

// All fixtures use the same data contract as a future read-only adapter.
// A channel fault must not invalidate the other channels or create a stop acknowledgement.
export function demoTelemetry(deviceId,sequence,time,values,quality,profile='full'){
  const signals=Object.fromEntries(metrics.map(({key,unit},i)=>[key,{value:values[i],unit}]));
  if(profile==='partial')delete signals.power;
  if(profile==='stale')signals.load.time=time-10000;
  return normalizeTelemetry({deviceId,sequence,time,receivedAt:time,source:'demo',quality,
    intervalMs:1000,signals},time);
}

export function formatReading(value,index){
  return Number.isFinite(value)?value.toFixed(metrics[index].digits??0):'—';
}
