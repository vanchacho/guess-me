// Every route of the site, independent of what runs it: Node (app.js) or Cloudflare (worker.js).
import { createAdminAuth } from './admin.js';
import { MAX_IMAGE } from './manual.js';
import { qrSvg } from './qr.js';
import { UserError } from './service.js';

const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
export const ROUTES = {
  '/': 'index.html', '/status': 'status.html', '/rules': 'rules.html', '/pay': 'pay.html', '/admin': 'admin.html',
  '/style.css': 'style.css', '/index.js': 'index.js', '/status.js': 'status.js',
  '/block.js': 'block.js', '/pay.js': 'pay.js', '/admin.js': 'admin.js', '/admin.css': 'admin.css', '/icon.svg': 'icon.svg',
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};

async function readBody(req, max) {
  let size = 0; const chunks = [];
  // Read past the limit without keeping it, so the browser still receives the error.
  for await (const c of req.body) if ((size += c.length) <= max) chunks.push(c);
  if (size > max) throw new UserError('ფაილი ძალიან დიდია.', 413);
  return Buffer.concat(chunks);
}

async function readJson(req) {
  // Requiring JSON also stops other sites from posting here with a plain form.
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new UserError('არასწორი მოთხოვნა.', 415);
  let j;
  try { j = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8')); } catch { /* handled below */ }
  if (!j || typeof j !== 'object') throw new UserError('არასწორი მოთხოვნა.');
  return j;
}

/**
 * files: file name → text. service: null where only pages are served.
 * Returns an async function: { method, url, headers, address, body } → { status, headers, body }.
 */
export function createHandler({ service, config, payments, files, log = console.error }) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const auth = createAdminAuth(config, service);
  const pages = Object.fromEntries(Object.keys(files)
    .map((n) => [n, files[n].replaceAll('{{PAY_LINK}}', esc(config.payLink))
      .replaceAll('{{DEMO}}', config.test ? '<p class="demo">დემო: SMS არ იგზავნება</p>' : '')]));
  // A relative link (the test page) needs the site's own address to be scannable.
  const qr = config.payLink ? qrSvg(new URL(config.payLink, config.baseUrl).href) : null;
  const allowCreate = (ip) => service.allow(`create ${ip}`, 10, 60 * 60_000);
  const allowProof = (ip) => service.allow(`proof ${ip}`, 15, 60 * 60_000);
  const allowLogin = (ip) => service.allow(`login ${ip}`, 10, 15 * 60_000);
  const allowOther = (ip) => service.allow(`any ${ip}`, 120, 60_000);

  // Read a proxy header only when configured. In a list, the last entry is the one our own
  // proxy added; earlier ones can be forged by the client.
  const ip = (req) => (config.clientIpHeader && req.headers[config.clientIpHeader]?.split(',').at(-1).trim()) || req.address;

  async function admin(req, path, send, json) {
    if (path === '/api/admin/login' && req.method === 'POST') {
      if (!allowLogin(ip(req))) throw new UserError('ძალიან ბევრი მცდელობა. სცადე 15 წუთში.', 429);
      const cookie = auth.login((await readJson(req)).password);
      if (!cookie) throw new UserError('პაროლი არასწორია.', 401);
      return send(200, '{"ok":true}', 'application/json', { 'Set-Cookie': cookie });
    }
    if (!auth.ok(req)) throw new UserError('შედი თავიდან.', 401);
    if (path === '/api/admin/orders' && req.method === 'GET') return json(200, service.adminList());
    let m = path.match(/^\/api\/admin\/proof\/([0-9a-f]{20})$/);
    if (m && req.method === 'GET') {
      const p = service.proof(m[1]);
      if (!p) throw new UserError('სურათი ვერ მოიძებნა.', 404);
      return send(200, Buffer.from(p.image), p.type, { 'Cache-Control': 'private, no-store' });
    }
    m = path.match(/^\/api\/admin\/read\/([0-9a-f]{20})$/);
    if (m && req.method === 'POST') { service.recordRead(m[1], (await readJson(req)).texts); return json(200, { ok: true }); }
    m = path.match(/^\/api\/admin\/orders\/([0-9a-f]{20})$/);
    if (req.method === 'POST' && (m || path === '/api/admin/logout')) {
      const body = await readJson(req);
      if (m) return json(200, await service.adminAct(m[1], body.action));
      auth.logout(req);
      return json(200, { ok: true });
    }
    throw new UserError('გვერდი ვერ მოიძებნა.', 404);
  }

  async function handle(req, send) {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const page = (n) => send(200, pages[n], TYPES[n.split('.').pop()]);
    const json = (code, body) => send(code, JSON.stringify(body), 'application/json');

    if (req.method === 'GET') {
      if (Object.hasOwn(ROUTES, path) && pages[ROUTES[path]]) return page(ROUTES[path]);
      if (path === '/qr.svg' && qr) return send(200, qr, TYPES.svg);
      if (path === '/healthz') return json(200, { ok: true });
      if (/^\/b\/[\w-]+$/.test(path)) return page('block.html');
      if (config.test && path === '/demo-pay') return page('demo-pay.html');
    }
    if (service && path.startsWith('/api/')) {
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
      m = path.match(/^\/api\/messages\/([0-9a-f]{20})\/proof$/);
      if (m && req.method === 'POST') {
        if (!allowProof(ip(req))) throw new UserError('ძალიან ბევრი მცდელობა. სცადე ერთ საათში.', 429);
        // Reading takes a few seconds; the status page shows the outcome.
        service.addProof(m[1], await readBody(req, MAX_IMAGE));
        return json(200, { ok: true });
      }
      if (path.startsWith('/api/admin/')) return admin(req, path, send, json);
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
    }
    throw new UserError('გვერდი ვერ მოიძებნა.', 404);
  }

  return async (req) => {
    const send = (status, body, type, extra) => ({
      status, body,
      headers: { ...HEADERS, 'Content-Type': type.startsWith('image/') && Buffer.isBuffer(body) ? type : `${type}; charset=utf-8`, ...extra },
    });
    try { return await handle(req, send); } catch (e) {
      const known = e instanceof UserError;
      if (!known) log(e);
      return send(known ? e.status : 500, JSON.stringify({ error: known ? e.message : 'სერვერის შეცდომა. სცადე ცოტა ხანში.' }), 'application/json');
    }
  };
}
