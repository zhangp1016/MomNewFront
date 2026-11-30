import { readFile, writeFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
let html = await readFile(new URL('index.html', dist), 'utf8');
const scripts = [...html.matchAll(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)];
const styles = [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)];
if (scripts.length !== 1 || styles.length !== 1) {
  throw new Error('Expected a single bundled script and stylesheet from Vite.');
}
for (const [tag, path] of scripts) {
  const source = await readFile(new URL(path, dist), 'utf8');
  html = html.replace(tag, () => '<script type="module">' + source.replace(/<\/script/gi, '<\\/script') + '</script>');
}
for (const [tag, path] of styles) {
  const source = await readFile(new URL(path, dist), 'utf8');
  html = html.replace(tag, () => '<style>' + source + '</style>');
}
await writeFile(new URL('../MiniMOM-Workshop-Demo.html', import.meta.url), html);
console.log('Generated MiniMOM-Workshop-Demo.html');
