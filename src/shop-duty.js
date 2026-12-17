import {machines} from './data.js';
import {actorFor,canWork,initialDirectory,stationPerson} from './personnel/directory.js';

let directory;
export let shopWorkers;
export function setDutyDirectory(next){
  directory=next;
  shopWorkers=Object.fromEntries(next.people.filter(canWork).map(p=>[actorFor(p),[]]));
  for(const id of Object.keys(next.assignments)){
    const owner=stationPerson(next,{id});
    if(owner)shopWorkers[actorFor(owner)].push(id);
  }
}
setDutyDirectory(initialDirectory());

export const managedStation=id=>Object.hasOwn(directory.assignments,id);
export const managedStationIds=()=>Object.keys(directory.assignments);
export const stationOwner=machine=>{
  const owner=stationPerson(directory,machine);
  return owner&&actorFor(owner);
};
export const dutyOwner=id=>stationOwner(machines.find(m=>m.id===id)??{id});
export const taskOwner=op=>op?.operator??dutyOwner(op?.machine);
