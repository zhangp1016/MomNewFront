// Server marker only. Query parameters must never change the database namespace.
const marker=name=>globalThis.document?.querySelector?.('meta[name="minimom-'+name+'"]')?.content||'';
const mode=marker('experience');
// This label describes the local workspace only. API routing still uses server markers.
export const development=globalThis.location?.port==='8200'&&['localhost','127.0.0.1'].includes(globalThis.location.hostname);
export const siteTitle=title=>development?'[开发 8200] '+title:title;
export const training=mode==='active';
export const hasTraining=mode==='available';
export const practiceKey=value=>typeof value==='string'&&/^[0-9a-f]{24}$/.test(value);
export const exercise=training&&practiceKey(marker('practice'))?marker('practice'):'';
export const siteRoot=training?'/experience'+(exercise?'/p/'+exercise:''):'';
const day=name=>training&&/^\d{4}-\d{2}-\d{2}$/.test(marker(name))?marker(name):'';
export const demoDay=day('demo-day'),templateDay=day('template-day');
