// Visual simulation timeline. Coordinates below are illustrative display coordinates.
const millBlocks=[
  ['N0010','G90 G54 G17','SETUP',4,0,[0,0,0]],
  ['N0020','G00 X0 Y0 Z20','APPROACH',4,0,[0,0,0]],
  ['N0030','G01 Z0 F120','APPROACH',6,1,[0,0,-.10]],
  ['N0040','G01 X40 F320','ROUGHING',8,1,[.28,0,-.10]],
  ['N0050','G01 Y30','ROUGHING',8,1,[.28,.22,-.10]],
  ['N0060','G01 X0 F250','FINISHING',8,.78,[-.28,.22,-.10]],
  ['N0070','G01 Y0','FINISHING',8,.78,[-.28,-.15,-.10]],
  ['N0080','G01 X0 Y0','FINISHING',8,.78,[0,0,-.10]],
  ['N0090','G00 Z20','RETRACT',4,0,[0,0,0]],
  ['N0100','M30','END',2,0,[0,0,0]]
];
const latheBlocks=[
  ['N0010','G90 G18','SETUP',8,0,[0,0,0]],
  ['N0020','G00 X40 Z5','APPROACH',6,1,[0,0,0]],
  ['N0030','G01 Z-20 F120','ROUGHING',16,1,[-.23,0,0]],
  ['N0040','G01 X36 F90','FINISHING',12,.78,[-.23,0,.12]],
  ['N0050','G01 Z0','FINISHING',12,.78,[0,0,.12]],
  ['N0060','G00 X40 Z5','RETRACT',4,0,[0,0,0]],
  ['N0070','M30','END',2,0,[0,0,0]]
];
const labels={SETUP:'加工准备',APPROACH:'定位',ROUGHING:'粗加工',FINISHING:'精加工',RETRACT:'退回',END:'循环结束'};
export const duration=60;
export function blocksFor(kind){
  return (kind==='lathe'?latheBlocks:millBlocks).map(([block,code,phase,seconds,scale,target])=>({block,code,phase,name:labels[phase],seconds,scale,target}));
}
export function motionAt(kind,cycle){
  const blocks=blocksFor(kind);
  let start=0,previous=[0,0,0];
  for(const stage of blocks){
    const end=start+stage.seconds;
    if(cycle<end){
      const f=Math.max(0,Math.min(1,(cycle-start)/stage.seconds));
      return {stage,pose:stage.target.map((v,i)=>previous[i]+(v-previous[i])*f)};
    }
    previous=stage.target;start=end;
  }
  return {stage:blocks.at(-1),pose:[0,0,0]};
}
export function demoProgramText(kind,orderId){
  const number=/^MO-\d{4}$/.test(orderId)?'O'+orderId.slice(-4):'O1000';
  return ['(VISUAL SIMULATION ONLY - GENERIC SAMPLE)', number, ...blocksFor(kind).map(b=>b.block+' '+b.code+' ('+b.phase+')'),'(END OF DISPLAY SAMPLE)'].join('\n');
}
