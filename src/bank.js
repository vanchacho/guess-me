// Bank of Georgia online payments. Card details are entered on the bank's page
// and never reach this server.
import { randomUUID } from 'node:crypto';
import { PRICE_TETRI } from './config.js';

const TOKEN_URL = 'https://oauth2.bog.ge/auth/realms/bog/protocol/openid-connect/token';
const API = 'https://api.bog.ge/payments/v1';
const TIMEOUT = 15_000;

export function createBank({ bog, baseUrl }, fetchFn = fetch) {
  let cached = { token: '', until: 0 };

  async function token() {
    if (Date.now() < cached.until) return cached.token;
    const res = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${bog.id}:${bog.secret}`).toString('base64')}`,
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new Error(`BOG auth: HTTP ${res.status}`);
    const j = await res.json();
    const ttl = Math.max(0, (Number(j.expires_in) || 300) - 60);
    cached = { token: j.access_token, until: Date.now() + ttl * 1000 };
    return cached.token;
  }

  async function call(method, path, body, idempotencyKey) {
    const headers = { Authorization: `Bearer ${await token()}`, 'Accept-Language': 'ka' };
    if (body) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const res = await fetchFn(API + path, {
      method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new Error(`BOG ${method} ${path.split('/')[1]}: HTTP ${res.status}`);
    return res.json();
  }

  return {
    async createOrder(id) {
      const amount = PRICE_TETRI / 100;
      const j = await call('POST', '/ecommerce/orders', {
        callback_url: `${baseUrl}/api/bank-callback`,
        external_order_id: id,
        capture: 'automatic',
        purchase_units: {
          currency: 'GEL',
          total_amount: amount,
          basket: [{ product_id: 'sms', description: 'Guess Me: 1 SMS', quantity: 1, unit_price: amount }],
        },
        redirect_urls: { success: `${baseUrl}/status?id=${id}`, fail: `${baseUrl}/status?id=${id}` },
      }, randomUUID());
      return { bankId: j.id, url: j._links.redirect.href };
    },

    /** state: paid | declined | pending | mismatch */
    async getPayment(bankId, id) {
      const j = await call('GET', `/receipt/${encodeURIComponent(bankId)}`);
      const key = j.order_status?.key;
      if (key === 'rejected' || key === 'expired') return { state: 'declined' };
      if (key !== 'completed') return { state: 'pending' };
      const u = j.purchase_units ?? {};
      const paid = Math.round(Number(u.transfer_amount) * 100);
      const ok = j.external_order_id === id && paid === PRICE_TETRI && (u.currency_code ?? u.currency) === 'GEL';
      return { state: ok ? 'paid' : 'mismatch' };
    },

    async refund(bankId) {
      await call('POST', `/payment/refund/${encodeURIComponent(bankId)}`, { amount: PRICE_TETRI / 100 }, randomUUID());
    },
  };
}

export function createDemoBank({ baseUrl }) {
  const orders = new Map();
  return {
    async createOrder(id) {
      const bankId = `demo-${id}`;
      orders.set(bankId, 'pending');
      return { bankId, url: `${baseUrl}/demo-pay?id=${id}` };
    },
    async getPayment(bankId) { return { state: orders.get(bankId) ?? 'pending' }; },
    async refund() {},
    demoSet(id, state) { if (orders.has(`demo-${id}`)) orders.set(`demo-${id}`, state); },
  };
}
