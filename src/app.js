import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHandler, ROUTES } from './handler.js';

const pub = new URL('../public/', import.meta.url);
const files = Object.fromEntries([...Object.values(ROUTES), 'block.html', 'demo-pay.html']
  .map((n) => [n, readFileSync(new URL(n, pub), 'utf8')]));

/** The site as a Node HTTP server. */
export function createApp(options) {
  const handle = createHandler({ ...options, files });
  return createServer(async (req, res) => {
    const r = await handle({ method: req.method, url: req.url, headers: req.headers, address: req.socket.remoteAddress, body: req });
    res.writeHead(r.status, r.headers);
    res.end(r.body);
  });
}
