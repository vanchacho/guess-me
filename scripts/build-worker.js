// Prepares .cf/ for Cloudflare: page templates as a module, everything else as static files.
// wrangler runs this by itself before `dev` and `deploy`.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const at = (p) => new URL(p, root);
const ocr = (from, name) => copyFileSync(at(`node_modules/${from}`), at(`.cf/assets/ocr/${name}`));

rmSync(at('.cf/'), { recursive: true, force: true });
mkdirSync(at('.cf/assets/ocr/'), { recursive: true });

const pages = {};
for (const f of readdirSync(at('public/'))) {
  if (f.endsWith('.html')) pages[f] = readFileSync(at(`public/${f}`), 'utf8');
  else copyFileSync(at(`public/${f}`), at(`.cf/assets/${f}`));
}
writeFileSync(at('.cf/pages.js'), `export default ${JSON.stringify(pages)};\n`);

// The screenshot reader, which runs in the owner's browser on /admin.
ocr('tesseract.js/dist/tesseract.min.js', 'tesseract.min.js');
ocr('tesseract.js/dist/worker.min.js', 'worker.min.js');
for (const kind of ['', '-simd', '-relaxedsimd']) ocr(`tesseract.js-core/tesseract-core${kind}-lstm.wasm.js`, `tesseract-core${kind}-lstm.wasm.js`);
for (const l of ['eng', 'kat']) ocr(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `${l}.traineddata.gz`);

writeFileSync(at('.cf/assets/_headers'), '/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n');
