// Keepz checkout (bank app, card, crypto). Docs: https://www.developers.keepz.me/
// Payment details are entered on the Keepz page and never reach this server.
import {
  constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  privateDecrypt, publicEncrypt, randomBytes, randomUUID,
} from 'node:crypto';
import { PRICE_TETRI } from './config.js';

const LIVE = 'https://gateway.keepz.me/ecommerce-service';
const TEST = 'https://gateway.dev.keepz.me/ecommerce-service';
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

// Keepz issues Base64 DER keys; PEM is the same thing with header lines.
const der = (s) => Buffer.from(s.replace(/-----[^-]+-----/g, '').replace(/\\n|\s/g, ''), 'base64');

export function createEnvelope(publicKey, privateKey) {
  const pub = createPublicKey({ key: der(publicKey), format: 'der', type: 'spki' });
  const priv = createPrivateKey({ key: der(privateKey), format: 'der', type: 'pkcs8' });
  return {
    seal(data) {
      const key = randomBytes(32); const iv = randomBytes(16);
      const c = createCipheriv('aes-256-cbc', key, iv);
      return {
        encryptedData: Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]).toString('base64'),
        encryptedKeys: publicEncrypt({ key: pub, ...OAEP }, Buffer.from(`${key.toString('base64')}.${iv.toString('base64')}`)).toString('base64'),
        aes: true,
      };
    },
    open({ encryptedData, encryptedKeys }) {
      const [key, iv] = privateDecrypt({ key: priv, ...OAEP }, Buffer.from(encryptedKeys, 'base64'))
        .toString('utf8').split('.').map((p) => Buffer.from(p, 'base64'));
      const d = createDecipheriv('aes-256-cbc', key, iv);
      return JSON.parse(Buffer.concat([d.update(Buffer.from(encryptedData, 'base64')), d.final()]).toString('utf8'));
    },
  };
}

export function createKeepz({ keepz }, fetchFn = fetch) {
  const { integratorId, receiverId } = keepz;
  const envelope = createEnvelope(keepz.publicKey, keepz.privateKey);

  async function call(method, path, payload) {
    const body = { identifier: integratorId, ...envelope.seal({ integratorId, ...payload }) };
    const query = method === 'GET' ? `?${new URLSearchParams(body)}` : '';
    const res = await fetchFn((keepz.test ? TEST : LIVE) + path + query, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.encryptedData) throw new Error(`Keepz ${path}: HTTP ${res.status}, code ${j.statusCode ?? '-'} ${j.message ?? ''}`);
    return envelope.open(j);
  }

  return {
    // Callback and redirect addresses are configured once on the Keepz side: sending
    // them with each order needs an extra permission and is refused without it.
    async createOrder() {
      const paymentId = randomUUID();
      const j = await call('POST', '/api/integrator/order', {
        amount: PRICE_TETRI / 100, currency: 'GEL', receiverId, receiverType: 'BRANCH',
        integratorOrderId: paymentId, language: 'KA', commissionType: 'RECEIVER',
      });
      if (!String(j.urlForQR).startsWith('https://')) throw new Error('Keepz: no checkout URL');
      return { paymentId, url: j.urlForQR };
    },

    /** paid | failed (may still be retried) | declined (final) | pending | refunded | unexpected */
    async getPayment(paymentId) {
      const j = await call('GET', '/api/integrator/order/status', { integratorOrderId: paymentId });
      if (j.integratorOrderId !== paymentId) throw new Error('Keepz: status is for another order');
      switch (j.status) {
        case 'SUCCESS': return 'paid';
        case 'FAILED': return 'failed';
        case 'CANCELED': case 'EXPIRED': return 'declined';
        case 'INITIAL': case 'PROCESSING': case 'REFUND_REQUESTED': return 'pending';
        case 'REFUNDED_BY_INTEGRATOR': case 'REFUNDED_BY_OPERATOR': case 'REFUNDED_BY_KEEPZ': return 'refunded';
        default: return 'unexpected';
      }
    },

    /** Only requests the refund; Keepz processes it later and getPayment reports the outcome. */
    async refund(paymentId) {
      await call('POST', '/api/integrator/order/refund/v2', {
        integratorOrderId: paymentId, amount: PRICE_TETRI / 100, refundInitiator: 'INTEGRATOR',
      });
    },

    /** The docs do not say whether callbacks are encrypted, so both forms are read. */
    callbackPaymentId(body) {
      const b = body.encryptedData ? envelope.open(body) : body;
      return typeof b.integratorOrderId === 'string' ? b.integratorOrderId : null;
    },
  };
}

export function createDemoPayments({ baseUrl }) {
  const orders = new Map();
  return {
    async createOrder(id) {
      orders.set(`demo-${id}`, 'pending');
      return { paymentId: `demo-${id}`, url: `${baseUrl}/demo-pay?id=${id}` };
    },
    async getPayment(paymentId) { return orders.get(paymentId) ?? 'pending'; },
    async refund(paymentId) { orders.set(paymentId, 'refunded'); },
    callbackPaymentId: () => null,
    demoSet(id, state) { if (orders.has(`demo-${id}`)) orders.set(`demo-${id}`, state); },
  };
}
