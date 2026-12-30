import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createService } from '../src/service.js';
import { createBank } from '../src/bank.js';
import { createSms } from '../src/sms.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { checkText, normalizePhone } from '../src/validate.js';

function setup({ sms = 'sent', refundFails = false } = {}) {
  const s = { state: 'pending', sent: [], refunds: [], t: Date.now() };
  const db = openDb(':memory:');
  const bank = {
    createOrder: async (id) => ({ bankId: `b-${id}`, url: 'https://bank/x' }),
    getPayment: async () => ({ state: s.state }),
    refund: async (id) => { if (refundFails) throw new Error('x'); s.refunds.push(id); },
  };
  const service = createService({
    db, bank, baseUrl: 'https://g.ge', now: () => s.t, log() {},
    sendSms: async (m) => { s.sent.push(m); return { result: sms }; },
  });
  const make = () => service.create({ phone: '555123456', text: 'გამარჯობა', agree: true });
  const st = (id) => db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  return { s, db, service, make, st };
}

test('phone: only Georgian mobiles', () => {
  for (const p of ['555123456', '+995 555 12-34-56', '00995555123456', '995555123456']) assert.equal(normalizePhone(p), '995555123456');
  for (const p of ['', '55512345', '322123456', '+79161234567', '555123456,555123457', null]) assert.equal(normalizePhone(p), null);
});

test('text filter', () => {
  assert.equal(checkText(' მომენატრე 🙂 ').text, 'მომენატრე 🙂');
  assert.ok(checkText('შევხვდეთ 18:30-ზე, 25.12').text);
  for (const t of ['', 'ა'.repeat(161), 'ნახე evil.com', 'https://x.y', 'დარეკე 555 12 34 56', 'მოგკლავ', 'მოგ\u200bკლავ']) assert.ok(checkText(t).error, t);
});

test('nothing is sent before payment', async () => {
  const { s, service, make } = setup();
  const { id } = await make();
  assert.equal((await service.status(id)).status, 'pending');
  assert.equal(s.sent.length, 0);
});

test('concurrent callbacks send exactly one SMS', async () => {
  const { s, service, make, st } = setup();
  const { id } = await make();
  s.state = 'paid';
  await Promise.all(Array.from({ length: 5 }, () => service.reconcileByBankId(`b-${id}`)));
  await service.status(id);
  assert.equal(s.sent.length, 1);
  assert.equal(st(id).status, 'sent');
  assert.match(s.sent[0].content, /https:\/\/g\.ge\/b\//);
});

test('declined payment sends nothing', async () => {
  const { s, service, make } = setup();
  const { id } = await make();
  s.state = 'declined';
  assert.equal((await service.status(id)).status, 'declined');
  assert.equal(s.sent.length, 0);
});

test('rejected SMS is refunded, unknown is not', async () => {
  for (const [sms, status, refunds] of [['rejected', 'refunded', 1], ['unknown', 'review', 0]]) {
    const { s, service, make, st } = setup({ sms });
    const { id } = await make();
    s.state = 'paid';
    await service.reconcileByBankId(`b-${id}`);
    assert.equal(st(id).status, status);
    assert.equal(s.refunds.length, refunds);
  }
});

test('failed refund goes to review', async () => {
  const { s, service, make, st } = setup({ sms: 'rejected', refundFails: true });
  const { id } = await make();
  s.state = 'paid';
  await service.reconcileByBankId(`b-${id}`);
  assert.equal(st(id).status, 'review');
});

test('blocking refunds in-flight and refuses new messages', async () => {
  const { s, service, make, st } = setup();
  const a = await make();
  service.block(st(a.id).block_token, true);
  s.state = 'paid';
  await service.reconcileByBankId(`b-${a.id}`);
  assert.equal(st(a.id).status, 'refunded');
  assert.equal(s.sent.length, 0);
  assert.equal(st(a.id).reported, 1);
  await assert.rejects(make(), { status: 409 });
});

test('daily limit holds even for orders created in parallel', async () => {
  const { s, service, make } = setup();
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await make()).id);
  s.state = 'paid';
  for (const id of ids) await service.reconcileByBankId(`b-${id}`);
  assert.equal(s.sent.length, 3);
  assert.equal(s.refunds.length, 2);
  await assert.rejects(make(), { status: 409 });
});

test('sweep delivers without a callback, then erases old data', async () => {
  const { s, service, make, st } = setup();
  const { id } = await make();
  s.state = 'paid';
  s.t += 5 * 60_000;
  await service.sweep();
  assert.equal(st(id).status, 'sent');
  s.t += 31 * 86400_000;
  await service.sweep();
  assert.equal(st(id).text, null);
  assert.equal(st(id).phone, null);
});

test('bank adapter verifies amount, currency and order', async () => {
  let receipt;
  const calls = [];
  const f = async (url, o) => {
    calls.push({ url, ...o });
    const body = url.includes('oauth2') ? { access_token: 't', expires_in: 300 }
      : url.includes('/receipt/') ? receipt
        : { id: 'B1', _links: { redirect: { href: 'https://payments.bog.ge/x' } } };
    return { ok: true, status: 200, json: async () => body };
  };
  const bank = createBank({ bog: { id: 'i', secret: 's' }, baseUrl: 'https://g.ge' }, f);
  assert.deepEqual(await bank.createOrder('o1'), { bankId: 'B1', url: 'https://payments.bog.ge/x' });
  assert.equal(JSON.parse(calls[1].body).purchase_units.total_amount, 2);
  const mk = (amt, cur = 'GEL', ext = 'o1', key = 'completed') => ({ external_order_id: ext, order_status: { key }, purchase_units: { transfer_amount: amt, currency_code: cur } });
  for (const [r, want] of [[mk('2.00'), 'paid'], [mk('0.01'), 'mismatch'], [mk('2.00', 'USD'), 'mismatch'], [mk('2.00', 'GEL', 'zz'), 'mismatch'], [mk('2.00', 'GEL', 'o1', 'processing'), 'pending'], [mk('', 'GEL', 'o1', 'rejected'), 'declined']]) {
    receipt = r;
    assert.equal((await bank.getPayment('B1', 'o1')).state, want);
  }
});

test('sms adapter classifies responses', async () => {
  const run = (json, ok = true) => createSms({ sms: { key: 'k', sender: 'GuessMe' } }, async () => ({ ok, status: ok ? 200 : 500, json: async () => json }))({ phone: '995555123456', content: 'x', reference: 'r' });
  assert.equal((await run({ Success: true, ErrorCode: 0 })).result, 'sent');
  assert.equal((await run({ Success: false, ErrorCode: 20 })).result, 'rejected');
  assert.equal((await run({ Success: false, ErrorCode: -100 })).result, 'unknown');
  assert.equal((await run({}, false)).result, 'unknown');
});

test('config refuses to start without credentials', () => {
  assert.throws(() => loadConfig({}, false), /BOG_CLIENT_ID/);
  const full = { CONTACT_EMAIL: 'a@b.c', BOG_CLIENT_ID: 'i', BOG_CLIENT_SECRET: 's', SMSOFFICE_KEY: 'k', SMS_SENDER: 'GuessMe', RENDER_EXTERNAL_URL: 'https://x.onrender.com' };
  assert.equal(loadConfig(full, false).baseUrl, 'https://x.onrender.com');
  assert.equal(loadConfig({ ...full, BASE_URL: 'https://g.ge' }, false).baseUrl, 'https://g.ge');
});

test('HTTP: bad input, traversal, demo routes off in production', async (t) => {
  const { service } = setup();
  const app = createApp({ service, config: { demo: false, contactEmail: 'a@b.c', clientIpHeader: 'cf-connecting-ip' }, demoBank: null, log() {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/..%2f.env`)).status, 404);
  assert.equal((await fetch(`${base}/demo-pay`)).status, 404);
  assert.equal((await post('/api/demo-pay', '{}')).status, 404);
  assert.equal((await post('/api/messages', 'nope')).status, 400);
  assert.equal((await post('/api/messages', '{"phone":"1"}')).status, 400);
  assert.equal((await post('/api/messages', '{"phone":"555123456","text":"hi","agree":true}')).status, 201);

  // The hourly limit is per visitor, not shared by everyone behind the proxy.
  const from = async (ip) => (await fetch(`${base}/api/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: '{"phone":"1"}',
  })).status;
  for (let i = 0; i < 10; i++) assert.equal(await from('192.0.2.1'), 400);
  assert.equal(await from('192.0.2.1'), 429);
  assert.equal(await from('192.0.2.2'), 400);
});
