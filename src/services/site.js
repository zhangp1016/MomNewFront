// Server marker only. Query parameters must never change the database namespace.
const mode=globalThis.document?.querySelector?.('meta[name="minimom-experience"]')?.content;
export const training=mode==='active';
export const hasTraining=mode==='available';
export const siteRoot=training?'/experience':'';
