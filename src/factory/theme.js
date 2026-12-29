// The sign-in page and the factory share one browser preference.
const key='minimom-theme';

function applyTheme(theme){
  const root=document.documentElement;
  root.dataset.theme=theme;
  document.querySelector('meta[name=theme-color]').content=getComputedStyle(root).getPropertyValue('--app-bg').trim();
}

export function restoreTheme(){
  let saved;
  try{saved=localStorage.getItem(key);}catch{/* Storage may be disabled on shared terminals. */}
  applyTheme(saved==='dark'?'dark':'light');
}

export function toggleTheme(){
  const theme=document.documentElement.dataset.theme==='light'?'dark':'light';
  applyTheme(theme);
  try{localStorage.setItem(key,theme);}catch{return false;}
  return true;
}
