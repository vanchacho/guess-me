// Cloudflare entry point. The Worker serves the pages; one Durable Object holds the database
// and answers /api/, so orders are handled in one place exactly as on a single server.
import { DurableObject } from 'cloudflare:workers';
import pages from '../.cf/pages.js';
import { loadConfig } from './config.js';
import { openDurableDb } from './do-db.js';
import { createHandler } from './handler.js';
import { createKeepz } from './keepz.js';
import { createManualPayments } from './manual.js';
import { createService } from './service.js';
import { createSms, demoSms } from './sms.js';

const configFor = (env, origin) => loadConfig({ ...env, BASE_URL: env.BASE_URL || origin }, false);
const call = async (handle, request) => {
  const r = await handle({
    method: request.method, url: request.url, headers: Object.fromEntries(request.headers),
    address: 'unknown', body: request.body ?? [],
  });
  return new Response(r.body, { status: r.status, headers: r.headers });
};

let site = null;
export default {
  async fetch(request, env, ctx) {
    const { origin, pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      const answer = env.SITE.get(env.SITE.idFromName('site')).fetch(request);
      // A customer closing the page must not interrupt an order.
      ctx.waitUntil(answer.then(() => {}, () => {}));
      return answer;
    }
    if (site?.origin !== origin) site = { origin, handle: createHandler({ service: null, config: configFor(env, origin), files: pages }) };
    return call(site.handle, request);
  },
};

export class Site extends DurableObject {
  #ready = null;

  #start(origin) {
    if (this.#ready) return this.#ready;
    const config = configFor(this.env, origin);
    const payments = config.manual ? createManualPayments() : createKeepz(config);
    const service = createService({
      db: openDurableDb(this.ctx.storage.sql), payments, baseUrl: config.baseUrl, ownerReads: config.manual,
      recipient: config.recipient, sendSms: config.test ? demoSms : createSms(config),
    });
    service.recover();
    // Manual payments have nothing to poll, only old data to clear.
    const every = (config.manual ? 60 : 1) * 60_000;
    return this.#ready = { service, every, handle: createHandler({ service, config, payments, files: {} }) };
  }

  async fetch(request) {
    const { origin } = new URL(request.url);
    const { handle, every } = this.#start(origin);
    if (await this.ctx.storage.getAlarm() === null) {
      await this.ctx.storage.put('origin', origin);
      await this.ctx.storage.setAlarm(Date.now() + every);
    }
    return call(handle, request);
  }

  async alarm() {
    const { service, every } = this.#start(await this.ctx.storage.get('origin'));
    try { await service.sweep(); } catch (e) { console.error(e); }
    await this.ctx.storage.setAlarm(Date.now() + every);
  }
}
