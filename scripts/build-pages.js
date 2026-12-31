// Builds docs/, the static demo that GitHub Pages serves. Run: npm run pages
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { qrSvg } from '../src/qr.js';

const root = new URL('../', import.meta.url);
const at = (p) => new URL(p, root);

rmSync(at('docs/'), { recursive: true, force: true });
mkdirSync(at('docs/'));
writeFileSync(at('docs/.nojekyll'), '');
for (const f of ['icon.svg', 'style.css']) copyFileSync(at(`public/${f}`), at(`docs/${f}`));
// The real payment page. Orders do not reach a server yet, so do not share this site.
const PAY_LINK = 'https://tiny.keepz.me/253drmc7';
writeFileSync(at('docs/qr.svg'), qrSvg(PAY_LINK));
// An earlier QR code, possibly still cached or saved, points at this page.
writeFileSync(at('docs/demo-pay.html'), `<!doctype html><meta charset="utf-8"><title>Guess Me</title><meta http-equiv="refresh" content="0;url=${PAY_LINK}"><a href="${PAY_LINK}">გადახდა</a>\n`);
copyFileSync(at('scripts/pages-demo.js'), at('docs/demo.js'));
copyFileSync(at('src/profanity.js'), at('docs/profanity.js'));
writeFileSync(at('docs/validate.js'), readFileSync(at('src/validate.js'), 'utf8')
  .replace("import { MAX_TEXT } from './config.js';", 'const MAX_TEXT = 160;'));

for (const f of ['index', 'pay', 'status', 'rules']) {
  const html = readFileSync(at(`public/${f}.html`), 'utf8')
    .replaceAll('{{DEMO}}\n', '').replaceAll('{{PAY_LINK}}', PAY_LINK)
    .replaceAll('<a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a></footer>', '</footer>')
    .replaceAll(', მოგვწერე: <a href="mailto:{{CONTACT_EMAIL}}">{{CONTACT_EMAIL}}</a>', ', მოგვწერე')
    .replaceAll('href="/rules"', 'href="rules.html"').replaceAll('href="/"', 'href="./"')
    .replace(/(href|src)="\/([\w-]+\.\w+)"/g, '$1="$2"')
    .replace(/(<script src="(?:index|pay|status)\.js" defer>)/, '<script src="demo.js" type="module"></script>\n$1');
  if (/\{\{|(?:href|src)="\//.test(html)) throw new Error(`${f}.html: unconverted link or placeholder`);
  writeFileSync(at(`docs/${f}.html`), html);
}
for (const f of ['index', 'pay', 'status']) {
  let js = readFileSync(at(`public/${f}.js`), 'utf8')
    .replaceAll("'/api/", "'api/").replaceAll('`/api/', '`api/')
    .replaceAll('`/status?', '`status.html?').replaceAll('`/pay?', '`pay.html?');
  if (f === 'status') js = js.replace(/sent: \[.*\],/, "sent: ['გაგზავნა ჯერ არ ჩართულა', () => 'SMS არ გაგზავნილა.'],");
  if (/['`]\/[a-z]/.test(js)) throw new Error(`${f}.js: unconverted path`);
  writeFileSync(at(`docs/${f}.js`), js);
}

// Browsers keep files for a while. A version in each address makes them fetch changed ones.
const names = ['icon.svg', 'style.css', 'qr.svg', 'demo.js', 'validate.js', 'profanity.js', 'index.js', 'pay.js', 'status.js'];
const version = createHash('sha256').update(names.map((n) => readFileSync(at(`docs/${n}`), 'utf8')).join()).digest('hex').slice(0, 8);
for (const f of ['index', 'pay', 'status', 'rules']) {
  const page = at(`docs/${f}.html`);
  writeFileSync(page, readFileSync(page, 'utf8').replace(/((?:href|src)="[\w-]+\.(?:js|css|svg))"/g, `$1?v=${version}"`));
}
