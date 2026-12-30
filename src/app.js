import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { UserError } from './service.js';

const pub = new URL('../public/', import.meta.url);
const file = (n) => readFileSync(new URL(n, pub), 'utf8');
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
const ROUTES = {
  '/': 'index.html', '/status': 'status.html', '/rules': 'rules.html',
  '/style.css': 'style.css', '/index.js': 'index.js', '/status.js': 'status.js',
  '/block.js': 'block.js', '/icon.svg': 'icon.svg',
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};

function rateLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.until < t) hits.delete(k); }, windowMs).unref();
  return (key) => {
    const t = Date.now();
    let h = hits.get(key);
    if (!h || h.until < t) hits.set(key, h = { n: 0, until: t + windowMs });
    return ++h.n <= max;
  };
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new UserError('არასწორი მოთხოვნა.', 415);
  let size = 0; const chunks = [];
  for await (const c of req) {
    if ((size += c.length) > 64 * 1024) throw new UserError('მოთხოვნა ძალიან დიდია.', 413);
    chunks.push(c);
  }
  let j;
  try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* handled below */ }
  if (!j || typeof j !== 'object') throw new UserError('არასწორი მოთხოვნა.');
  return j;
}

export function createApp({ service, config, payments, demoPayments, log = console.error }) {
  const escaped = config.contactEmail.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const pages = Object.fromEntries([...Object.values(ROUTES), 'block.html', 'demo-pay.html', 'demo-pay.js']
    .map((n) => [n, file(n).replaceAll('{{CONTACT_EMAIL}}', escaped)
      .replaceAll('{{DEMO}}', config.demo || config.test ? '<p class="demo">სატესტო რეჟიმი: ფული არ იხდება და SMS არ იგზავნება.</p>' : '')]));
  const allowCreate = rateLimiter(10, 60 * 60_000);
  const allowOther = rateLimiter(120, 60_000);

  // Read a proxy header only when configured. In a list, the last entry is the one our own
  // proxy added; earlier ones can be forged by the client.
  const ip = (req) => (config.clientIpHeader && req.headers[config.clientIpHeader]?.split(',').at(-1).trim()) || req.socket.remoteAddress;

  async function handle(req, send) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const page = (n) => send(200, pages[n], TYPES[n.split('.').pop()]);
    const json = (code, body) => send(code, JSON.stringify(body), 'application/json');

    if (req.method === 'GET') {
      if (ROUTES[path]) return page(ROUTES[path]);
      if (path === '/healthz') return json(200, { ok: true });
      if (/^\/b\/[\w-]+$/.test(path)) return page('block.html');
      if (demoPayments && path === '/demo-pay') return page('demo-pay.html');
      if (demoPayments && path === '/demo-pay.js') return page('demo-pay.js');
    }
    if (path.startsWith('/api/')) {
      if (path === '/api/payment-callback' && req.method === 'POST') {
        const body = await readJson(req);
        let id;
        try { id = payments.callbackPaymentId(body); } catch { throw new UserError('Unreadable callback.'); }
        // Anyone can post here, so this only triggers a check with Keepz itself.
        if (id) await service.reconcileByPaymentId(id);
        return json(200, { ok: true });
      }
      if (!allowOther(ip(req))) throw new UserError('ძალიან ბევრი მოთხოვნა. სცადე ერთ წუთში.', 429);
      if (path === '/api/messages' && req.method === 'POST') {
        const body = await readJson(req);
        if (!allowCreate(ip(req))) throw new UserError('ძალიან ბევრი მცდელობა. სცადე ერთ საათში.', 429);
        return json(201, await service.create(body));
      }
      let m = path.match(/^\/api\/messages\/([0-9a-f]{20})$/);
      if (m && req.method === 'GET') return json(200, await service.status(m[1]));
      m = path.match(/^\/api\/block\/([\w-]{1,32})$/);
      if (m && req.method === 'GET') {
        const b = service.findBlock(m[1]);
        if (!b) throw new UserError('ბმული ვადაგასულია ან არასწორია.', 404);
        return json(200, b);
      }
      if (m && req.method === 'POST') {
        service.block(m[1], (await readJson(req)).report === true);
        return json(200, { ok: true });
      }
      if (demoPayments && path === '/api/demo-pay' && req.method === 'POST') {
        const b = await readJson(req);
        demoPayments.demoSet(String(b.id), b.pay === true ? 'paid' : 'declined');
        return json(200, { ok: true });
      }
    }
    throw new UserError('გვერდი ვერ მოიძებნა.', 404);
  }

  return createServer((req, res) => {
    const send = (code, body, type) => {
      res.writeHead(code, { ...HEADERS, 'Content-Type': `${type}; charset=utf-8` });
      res.end(body);
    };
    handle(req, send).catch((e) => {
      if (!(e instanceof UserError)) log(e);
      const known = e instanceof UserError;
      send(known ? e.status : 500, JSON.stringify({ error: known ? e.message : 'სერვერის შეცდომა. სცადე ცოტა ხანში.' }), 'application/json');
    });
  });
}
