// Pixel budgets apply to the backing buffer, not the CSS size of the scene.
const profiles={
  high:{maxDpr:2,pixels:6600000,shadow:2048,fps:30,reflections:true},
  standard:{maxDpr:1.5,pixels:3200000,shadow:1536,fps:18,reflections:false},
  reduced:{maxDpr:1,pixels:1750000,shadow:1024,fps:12,reflections:false},
  performance:{maxDpr:1,pixels:1400000,shadow:0,fps:0,reflections:false}
};

export function renderProfile(mode,width,height,ratio,constrained=false){
  const level=mode==='auto'&&constrained?'reduced':Object.hasOwn(profiles,mode)?mode:'standard';
  const profile=profiles[level];
  const budget=Math.sqrt(profile.pixels/Math.max(1,width*height));
  return {...profile,level,dpr:Math.min(ratio||1,profile.maxDpr,budget)};
}

// Sample visible, consecutive frames while the camera or simulation is moving.
// Single stalled frames during GLB upload or returning to a tab should not change quality.
export function adaptiveQuality(){
  let reduced=false,slow=0,fast=0;
  function sample(ms){
    if(ms<=0||ms>250){slow=fast=0;return false;}
    slow=ms>40?slow+1:Math.max(0,slow-1);
    fast=ms<23?fast+1:Math.max(0,fast-4);
    if((!reduced&&slow>=14)||(reduced&&fast>=210)){
      reduced=!reduced;
      slow=fast=0;
      return true;
    }
    return false;
  }
  return {sample,get reduced(){return reduced;}};
}
