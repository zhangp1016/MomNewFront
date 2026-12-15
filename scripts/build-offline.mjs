import { build } from 'vite';
import { readFile, writeFile } from 'node:fs/promises';

// Build in memory so that making an offline copy never overwrites the normal dist/ site.
const result = await build({ mode: 'offline', build: { write: false } });
const files = [result].flat().flatMap(bundle => bundle.output);
const page = files.find(file => file.fileName === 'index.html');
const script = files.find(file => file.type === 'chunk' && file.isEntry);
const style = files.find(file => file.fileName.endsWith('.css'));
if (files.length !== 3 || !page || !script || !style) {
  throw new Error('Offline builds must contain only an HTML document, one script and one stylesheet.');
}
const asText = source => typeof source === 'string' ? source : new TextDecoder().decode(source);
const {version} = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const externalScript = /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/;
const externalStyle = /<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/;
let html = asText(page.source);
if (html.match(externalScript)?.[1] !== './' + script.fileName ||
    html.match(externalStyle)?.[1] !== './' + style.fileName ||
    !html.includes('name="application-version" content="' + version + '"')) {
  throw new Error('The application version or Vite entry points are missing from the HTML.');
}
const shell = html.replace(externalScript, '').replace(externalStyle, '');
if (/<(?:script|link|img|source)\b[^>]*(?:src|href)=["'](?!data:)/i.test(shell) ||
    /(?:@import\s|url\(\s*["']?(?!["']?data:))/i.test(asText(style.source))) {
  throw new Error('The offline HTML or stylesheet still references a separate resource.');
}
html = html.replace(externalStyle, () => '<style>' + asText(style.source) + '</style>');
html = html.replace(externalScript, () => '<script type="module">' + script.code.replace(/<\/script/gi, '<\\/script') + '</script>');
await writeFile(new URL('../MiniMOM-Workshop-Demo.html', import.meta.url), html);
console.log('Generated MiniMOM-Workshop-Demo.html V' + version + ' (' + Buffer.byteLength(html) + ' bytes)');
