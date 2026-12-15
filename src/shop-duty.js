import { machines } from './data.js';

export const shopWorkers={
  张师傅:['CNC-03','CNC-05'],
  李师傅:['CNC-01'],
  王师傅:['CNC-02'],
  赵师傅:['CNC-04'],
  陈师傅:['QC-01']
};
export const presetOwner=machine=>Object.keys(shopWorkers).find(name=>shopWorkers[name].includes(machine));
export const dutyOwner=machine=>presetOwner(machine)??machines.find(m=>m.id===machine)?.demoOwner;
export const taskOwner=op=>op?.operator??dutyOwner(op?.machine);
