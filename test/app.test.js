import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createService } from '../src/service.js';
import { generateKeyPairSync } from 'node:crypto';
import { createEnvelope, createKeepz } from '../src/keepz.js';
import { createSms } from '../src/sms.js';
import { createManualPayments } from '../src/manual.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { judge, parse } from '../src/checker.js';
import { createReader } from '../src/reader.js';
import { checkText, normalizePhone } from '../src/validate.js';

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200)]);

function setup({ sms = 'sent', refundFails = false, manual = false, ...rest } = {}) {
  const s = { state: 'pending', sent: [], refunds: [], t: Date.now() };
  const db = openDb(':memory:');
  const payments = {
    createOrder: async (id) => ({ paymentId: `b-${id}`, url: 'https://bank/x' }),
    getPayment: async () => s.state,
    refund: async (id) => { if (refundFails) throw new Error('x'); s.refunds.push(id); },
  };
  const service = createService({
    db, payments: manual ? createManualPayments() : payments, baseUrl: 'https://g.ge', now: () => s.t, log() {}, ...rest,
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
  await Promise.all(Array.from({ length: 5 }, () => service.reconcileByPaymentId(`b-${id}`)));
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
  for (const [sms, status, refunds] of [['rejected', 'refunding', 1], ['unknown', 'review', 0]]) {
    const { s, service, make, st } = setup({ sms });
    const { id } = await make();
    s.state = 'paid';
    await service.reconcileByPaymentId(`b-${id}`);
    assert.equal(st(id).status, status);
    assert.equal(s.refunds.length, refunds);
  }
});

test('failed refund goes to review', async () => {
  const { s, service, make, st } = setup({ sms: 'rejected', refundFails: true });
  const { id } = await make();
  s.state = 'paid';
  await service.reconcileByPaymentId(`b-${id}`);
  assert.equal(st(id).status, 'review');
});

test('blocking refunds in-flight and refuses new messages', async () => {
  const { s, service, make, st } = setup();
  const a = await make();
  service.block(st(a.id).block_token, true);
  s.state = 'paid';
  await service.reconcileByPaymentId(`b-${a.id}`);
  assert.equal(st(a.id).status, 'refunding');
  assert.equal(s.sent.length, 0);
  assert.equal(st(a.id).reported, 1);
  await assert.rejects(make(), { status: 409 });
});

test('daily limit holds even for orders created in parallel', async () => {
  const { s, service, make } = setup();
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await make()).id);
  s.state = 'paid';
  for (const id of ids) await service.reconcileByPaymentId(`b-${id}`);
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

test('refund is confirmed by Keepz, or flagged after a day', async () => {
  for (const [state, wait, want] of [['refunded', 180_000, 'refunded'], ['paid', 180_000, 'refunding'], ['paid', 2 * 86400_000, 'review'], ['unexpected', 180_000, 'review']]) {
    const { s, service, make, st } = setup({ sms: 'rejected' });
    const { id } = await make();
    s.state = 'paid';
    await service.reconcileByPaymentId(`b-${id}`);
    service.recover(); // a restart must not disturb a refund in progress
    s.state = state; s.t += wait;
    await service.sweep();
    assert.equal(st(id).status, want);
    assert.equal(s.sent.length, 1);
    assert.equal(s.refunds.length, 1);
  }
});

test('failed attempt can be retried; late payment is still delivered', async () => {
  const { s, service, make, st } = setup();
  const { id } = await make();
  s.state = 'failed';
  assert.equal((await service.status(id)).status, 'declined');
  s.t += 2 * 86400_000;
  await service.sweep();
  assert.equal(st(id).status, 'expired');
  s.state = 'paid';
  await service.reconcileByPaymentId(`b-${id}`);
  assert.equal(st(id).status, 'sent');
  assert.equal(s.sent.length, 1);
});

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

test('keepz adapter: encrypted order, status, refund, callback', async () => {
  const theirs = pair(); const ours = pair();
  const remote = createEnvelope(ours.publicKey, theirs.privateKey); // Keepz's side
  const calls = []; let status = 'SUCCESS';
  const f = async (url, o) => {
    const u = new URL(url);
    const env = o.method === 'GET' ? Object.fromEntries(u.searchParams) : JSON.parse(o.body);
    const p = remote.open(env);
    calls.push({ host: u.host, path: u.pathname, identifier: env.identifier, p });
    if (status === 'ERR') return { ok: false, status: 403, json: async () => ({ message: 'no', statusCode: 6038 }) };
    return { ok: true, status: 200, json: async () => remote.seal({ integratorOrderId: p.integratorOrderId, urlForQR: 'https://pay.keepz.me/x', status }) };
  };
  const k = createKeepz({ keepz: { test: false, integratorId: 'I', receiverId: 'R', publicKey: theirs.publicKey, privateKey: ours.privateKey } }, f);
  const { paymentId, url } = await k.createOrder('x');
  assert.equal(url, 'https://pay.keepz.me/x');
  assert.match(paymentId, /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  assert.equal(calls[0].host, 'gateway.keepz.me');
  assert.equal(calls[0].identifier, 'I');
  assert.equal(calls[0].p.amount, 2);
  assert.equal(calls[0].p.receiverId, 'R');
  for (const [st, want] of [['SUCCESS', 'paid'], ['FAILED', 'failed'], ['EXPIRED', 'declined'], ['PROCESSING', 'pending'], ['REFUND_REQUESTED', 'pending'], ['REFUNDED_BY_INTEGRATOR', 'refunded'], ['REFUNDED_FAILED', 'unexpected']]) {
    status = st;
    assert.equal(await k.getPayment(paymentId), want);
  }
  await k.refund(paymentId);
  assert.equal(calls.at(-1).p.amount, 2);
  status = 'ERR';
  await assert.rejects(k.refund(paymentId), /6038/);
  assert.equal(k.callbackPaymentId({ integratorOrderId: 'z' }), 'z');
  assert.equal(k.callbackPaymentId(remote.seal({ integratorOrderId: 'z' })), 'z');
});

test('sms adapter: request format and response classes', async () => {
  let body;
  const run = async (status, json) => (await createSms({ smsKey: 'k' }, async (url, o) => { body = Object.fromEntries(o.body); return new Response(JSON.stringify(json), { status }); })({ phone: '995555123456', content: 'x' })).result;
  assert.equal(await run(200, { data: [{ messageId: 'm', statusId: 1, qnt: 1 }] }), 'sent');
  assert.deepEqual(body, { apikey: 'k', smsno: '2', destination: '555123456', content: 'x' });
  assert.equal(await run(200, {}), 'unknown');
  assert.equal(await run(403, { message: 'destination incorrect' }), 'rejected');
  assert.equal(await run(403, { message: 'sms subscription has been canceled' }), 'rejected');
  for (const [code, message] of [[401, 'invalid apikey'], [402, 'overdraft'], [403, 'something else'], [429, 'limit']]) assert.equal(await run(code, { message }), 'retry');
  assert.equal(await run(503, { message: 'Service Unavailable' }), 'unknown');
  assert.equal((await createSms({ smsKey: 'k' }, async () => { throw new Error('net'); })({ phone: '995555123456', content: 'x' })).result, 'unknown');
});

test('manual: an empty SMS balance keeps the order, and it can be sent again', async () => {
  const { s, service, make, st } = setup({ manual: true, sms: 'retry' });
  const { id } = await make();
  await service.addProof(id, PNG);
  for (const n of [1, 2]) { await service.adminAct(id, 'approve'); assert.equal(st(id).status, 'checking'); assert.equal(s.sent.length, n); }
});

test('manual: nothing is sent until the owner approves, then exactly once', async () => {
  const { s, service, make, st } = setup({ manual: true });
  const { id, url } = await make();
  assert.equal(url, `/pay?id=${id}`);
  await assert.rejects(service.adminAct(id, 'approve'), { status: 409 }); // no screenshot yet
  assert.throws(() => service.addProof(id, Buffer.from('<svg onload=alert(1)>'.padEnd(200))), { status: 400 });
  service.addProof(id, PNG);
  assert.throws(() => service.addProof(id, PNG), { status: 409 });
  await service.sweep();
  assert.equal(st(id).status, 'checking');
  assert.equal(s.sent.length, 0);
  const r = await Promise.allSettled([1, 2, 3].map(() => service.adminAct(id, 'approve')));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(s.sent.length, 1);
  assert.equal(st(id).status, 'sent');
});

test('manual: unpaid, refund, reused screenshot, bad actions', async () => {
  const { s, service, make, st } = setup({ manual: true, sms: 'rejected' });
  const a = (await make()).id; const b = (await make()).id;
  service.addProof(a, PNG); service.addProof(b, PNG);
  assert.ok(service.adminList().todo.every((o) => o.reused === 1));
  await service.adminAct(a, 'unpaid');
  assert.equal(st(a).status, 'unpaid');
  assert.equal(s.sent.length, 0);
  await service.adminAct(b, 'approve'); // gateway refuses the SMS
  assert.equal(st(b).status, 'refunding');
  s.t += 3 * 86400_000;
  await service.sweep();
  assert.equal(st(b).status, 'refunding'); // waits for the owner
  await service.adminAct(b, 'refunded');
  assert.equal(st(b).status, 'refunded');
  for (const x of ['approve', 'constructor', undefined]) await assert.rejects(service.adminAct(b, x));
  s.t += 31 * 86400_000;
  await service.sweep();
  assert.equal(service.proof(a), undefined);
});

test('config refuses to start without credentials', () => {
  assert.throws(() => loadConfig({}, false), /ADMIN_PASSWORD/);
  const full = { ADMIN_PASSWORD: 'long-enough-pw', KEEPZ_INTEGRATOR_ID: 'i', KEEPZ_RECEIVER_ID: 'r', KEEPZ_PUBLIC_KEY: 'p', KEEPZ_PRIVATE_KEY: 's', SENDER_GE_KEY: 'k', RENDER_EXTERNAL_URL: 'https://x.onrender.com' };
  assert.equal(loadConfig(full, false).baseUrl, 'https://x.onrender.com');
  assert.equal(loadConfig({ ...full, BASE_URL: 'https://g.ge' }, false).baseUrl, 'https://g.ge');
  assert.throws(() => loadConfig({ ...full, SENDER_GE_KEY: '' }, false), /SENDER_GE_KEY/);
  assert.equal(loadConfig({ ...full, SENDER_GE_KEY: '', TEST_MODE: '1' }, false).test, true);
  assert.throws(() => loadConfig({ ...full, KEEPZ_PRIVATE_KEY: '' }, false), /KEEPZ_PRIVATE_KEY/);
  assert.throws(() => loadConfig({ ...full, ADMIN_PASSWORD: 'short' }, false), /ADMIN_PASSWORD/);
  const manual = { ...full, KEEPZ_INTEGRATOR_ID: '' };
  assert.throws(() => loadConfig(manual, false), /KEEPZ_PAY_LINK/);
  assert.throws(() => loadConfig({ ...manual, KEEPZ_PAY_LINK: 'https://evil.ge/keepz.me/' }, false), /KEEPZ_PAY_LINK/);
  assert.equal(loadConfig({ ...manual, KEEPZ_PAY_LINK: 'https://app.keepz.me/pay?x=1' }, false).manual, true);
});

test('HTTP: bad input, traversal, demo routes off in production', async (t) => {
  const { service } = setup();
  const app = createApp({ service, config: { demo: false, test: false, baseUrl: 'https://g.ge', payLink: 'https://app.keepz.me/pay?a=1&b=2', adminPassword: 'long-enough-pw', clientIpHeader: 'cf-connecting-ip' }, payments: { callbackPaymentId: (b) => { if (b.encryptedData) throw new Error('bad'); return b.integratorOrderId; } }, log() {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(`${base}/..%2f.env`)).status, 404);
  assert.equal((await fetch(`${base}/demo-pay`)).status, 404);
  const qr = await fetch(`${base}/qr.svg`);
  assert.equal(qr.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.match(await qr.text(), /^<svg/);
  assert.equal((await post('/api/demo-pay', '{}')).status, 404);
  assert.equal((await post('/api/messages', 'nope')).status, 400);
  assert.equal((await post('/api/messages', '{"phone":"1"}')).status, 400);
  assert.equal((await post('/api/messages', '{"phone":"555123456","text":"hi","agree":true}')).status, 201);

  assert.equal((await post('/api/payment-callback', '{"integratorOrderId":"unknown"}')).status, 200);
  assert.equal((await post('/api/payment-callback', '{"encryptedData":"junk"}')).status, 400);

  // The hourly limit is per visitor, not shared by everyone behind the proxy.
  const from = async (ip) => (await fetch(`${base}/api/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: '{"phone":"1"}',
  })).status;
  for (let i = 0; i < 10; i++) assert.equal(await from('192.0.2.1'), 400);
  assert.equal(await from('192.0.2.1'), 429);
  assert.equal(await from('192.0.2.2'), 400);
});

test('HTTP: admin needs the password; screenshots stay private', async (t) => {
  const { service, make } = setup({ manual: true });
  const app = createApp({ service, config: { baseUrl: 'https://g.ge', payLink: 'https://app.keepz.me/x', adminPassword: 'long-enough-pw', clientIpHeader: '' }, payments: createManualPayments(), log() {} });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}/api`;
  const post = (p, body, cookie = '') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });
  const { id } = await make();
  assert.equal((await fetch(`${base}/messages/${id}/proof`, { method: 'POST', body: Buffer.alloc(7 * 1024 * 1024) })).status, 413);
  assert.equal((await fetch(`${base}/messages/${id}/proof`, { method: 'POST', body: PNG })).status, 200);

  for (const cookie of ['', 'admin=undefined', 'admin=x']) {
    assert.equal((await fetch(`${base}/admin/orders`, { headers: { cookie } })).status, 401);
    assert.equal((await fetch(`${base}/admin/proof/${id}`, { headers: { cookie } })).status, 401);
    assert.equal((await post(`/admin/orders/${id}`, { action: 'approve' }, cookie)).status, 401);
  }
  assert.equal((await post('/admin/login', { password: 'wrong' })).status, 401);
  assert.equal((await post('/admin/login', {})).status, 401);
  const res = await post('/admin/login', { password: 'long-enough-pw' });
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly; SameSite=Strict.*Secure/);
  const cookie = set.split(';')[0];
  const img = await fetch(`${base}/admin/proof/${id}`, { headers: { cookie } });
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));
  assert.equal((await (await post(`/admin/orders/${id}`, { action: 'approve' }, cookie)).json()).status, 'sent');
  await post('/admin/logout', {}, cookie);
  assert.equal((await fetch(`${base}/admin/orders`, { headers: { cookie } })).status, 401);
  for (let i = 0; i < 8; i++) await post('/admin/login', { password: 'wrong' });
  assert.equal((await post('/admin/login', { password: 'long-enough-pw' })).status, 429);
});

const TX = '1a2b3c4d-1111-4222-8333-abcdef012345';
const T = Date.parse('2026-12-31T15:12:00+04:00');
const GOOD = { screen: 'completed', amount: 2, currency: 'GEL', recipient: 'v. a..', transaction_id: TX, date_time: '2026-12-31T15:11', phone_clock: '3:11' };
const ORDER = { now: T, createdAt: T - 5 * 60_000, recipient: 'v. a.', usedTx: [] };

test('judge: passes only when everything agrees', () => {
  const v = (read, order) => judge({ ...GOOD, ...read }, { ...ORDER, ...order }).verdict;
  assert.equal(v(), 'pass');
  assert.equal(v({ date_time: null }), 'pass'); // 12-hour clock
  assert.equal(v({ date_time: null, phone_clock: '15:09' }), 'pass');
  for (const bad of [{ screen: 'before_confirmation' }, { screen: 'other' }, { screen: 'failed' }, { amount: 1 }, { amount: 2.01 }, { amount: 200 }, { currency: 'USD' },
    { recipient: 'someone else' }, { transaction_id: null }, { transaction_id: '1a2b3c4d' }, { date_time: '2026-12-30T15:11' }, { date_time: '2026-12-31T15:40' }]) assert.equal(v(bad), 'fail', JSON.stringify(bad));
  for (const odd of [{ amount: null }, { recipient: null }, { date_time: null, phone_clock: null }, { date_time: null, phone_clock: '14:20' }, { date_time: null, phone_clock: '2:20' }]) assert.equal(v(odd), 'review', JSON.stringify(odd));
  assert.equal(v({}, { recipient: '' }), 'review');
  assert.equal(v({}, { usedTx: [TX] }), 'fail');
  assert.equal(v({ transaction_id: TX.replace('1a2b', '1a2d') }, { usedTx: [TX] }), 'fail'); // misread character
  assert.equal(v({}, { usedTx: ['9f8e7d6c-5555-4666-8777-fedcba987654'] }), 'pass');
  const midnight = Date.parse('2027-01-01T00:02:00+04:00');
  assert.equal(v({ date_time: null, phone_clock: '23:59' }, { now: midnight, createdAt: midnight - 5 * 60_000 }), 'pass');
});


const page = (over = {}) => { const o = { head: 'ტრანზაქცია შესრულდა', sum: '2 GEL', to: 'v. a..', id: TX, date: '31.12.2026 15:11', ...over };
  return [`3:11 «8.\n«TBC Bank tT\n${o.head}\n${o.sum} წარმატებით გაიგზავნა მიმღებთან ${o.to}\n${o.date}\nID - ${o.id}\nდასრულება`]; };

test('parse: real recogniser output, with its usual mistakes', () => {
  const v = (texts, order) => judge(parse(texts, 'v. a.'), { ...ORDER, ...order }).verdict;
  assert.equal(v(page()), 'pass');
  // A misread name is settled by the second, Latin-only reading.
  assert.equal(v([...page({ to: 'V.მ..' }), 'ID\nsent to v. a..']), 'review');
  assert.equal(v([...page({ to: 'V.მ..' }), '2 was sent to v. a..']), 'pass');
  const latin = (to) => `31\nHMo6 JgbM\n2 GEL BoM3o(hn00m 3ongdo360 80dmgdmasb ${to}\nID - ${TX}`;
  assert.equal(v([...page({ to: 'V.მ..' }), latin('v. a..')]), 'pass');
  assert.equal(v([...page({ to: 'V.მ..' }), latin('v. k..')]), 'review');
  assert.equal(v([...page({ to: 'giorgi v. a..' }), latin('giorgi v. a..')]), 'fail');
  assert.equal(parse([`ID - ${TX.replace('c', '¢')}`], 'v. a.').transaction_id, TX);
  assert.equal(v([`15:07 PAY\nგადახდა წარმატებულია\n2™wassenttov.a\nID - ${TX.replace('4222', '4¢222')}\nDone`]), 'pass');
  assert.equal(parse([page({ id: TX.replace('0', 'O') })[0]], 'v. a.').transaction_id, TX);
  assert.equal(v([`3:10\nმიმღები შპს ქიფზ\nთანხა 2.00C\nსაკომისიო 0.00\nდანიშნულება Instant transfer\nგადახდა`]), 'fail');
  assert.equal(v([`15:07\nგადარიცხვა\nთანხა\n2,00 C\nსაკომისიო\n0,00C\nგადახდის #\n${TX}\nდასრულება`]), 'fail');
  assert.equal(v(['გადახდა დასრულებულია\nთქვენ მიიღეთ 2.0 GEL']), 'fail'); // no ID
  assert.equal(v(page({ sum: '1 GEL' })), 'fail');
  assert.equal(v(page({ to: 'giorgi beridze' })), 'fail');
  assert.equal(v(page({ date: '30.12.2026 15:11' })), 'fail');
  assert.equal(v([`15:07\nგადახდა უარყოფილია\n2 GEL\nID - ${TX}`]), 'fail');
  assert.equal(v(['']), 'fail');
});

const when = (s) => { const d = new Date(s.t + 4 * 3600_000).toISOString(); return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)} ${d.slice(11, 16)}`; };
test('screenshot check: waits for the owner by default, sends by itself only when told to', async () => {
  for (const autoSend of [false, true]) {
    let texts;
    const { s, service, make, st } = setup({ manual: true, recipient: 'v. a.', autoSend, readProof: async () => texts });
    texts = page({ date: when(s) });
    const { id } = await make();
    await service.addProof(id, PNG);
    assert.equal(st(id).status, autoSend ? 'sent' : 'checking');
    assert.equal(s.sent.length, autoSend ? 1 : 0);
    // The same payment for a second order is refused, even with a different picture.
    const b = (await make()).id;
    await service.addProof(b, Buffer.concat([PNG, Buffer.from('x')]));
    assert.equal(st(b).status, 'pending');
    assert.match((await service.status(b)).reason, /უკვე გამოყენებულია/);
    assert.equal(s.sent.length, autoSend ? 1 : 0);
  }
});

test('screenshot check: bad pictures can be retried, then the owner decides; errors never send', async () => {
  let texts = [''];
  const { s, service, make, st } = setup({ manual: true, recipient: 'v. a.', autoSend: true, readProof: async () => { if (!texts) throw new Error('down'); return texts; } });
  const { id } = await make();
  for (const want of ['pending', 'pending', 'checking']) { await service.addProof(id, PNG); assert.equal(st(id).status, want); }
  texts = null;
  const b = (await make()).id;
  await service.addProof(b, PNG);
  assert.equal(st(b).status, 'checking');
  assert.equal(JSON.parse(service.adminList().todo.find((o) => o.id === b).ai).verdict, 'review');
  assert.equal(s.sent.length, 0);
});

test('screenshot check: an owner decision made meanwhile wins', async () => {
  let finish;
  const { s, service, make, st } = setup({ manual: true, recipient: 'v. a.', autoSend: true, readProof: () => new Promise((r) => { finish = r; }) });
  const { id } = await make();
  const done = service.addProof(id, PNG);
  await service.adminAct(id, 'unpaid');
  finish(page({ date: when(s) }));
  await done;
  assert.equal(st(id).status, 'unpaid');
  assert.equal(s.sent.length, 0);
});

test('screenshot read in the owner\'s browser: recorded once, never sends or returns the order', async () => {
  const { s, service, make, st } = setup({ manual: true, recipient: 'v. a.', ownerReads: true });
  const ai = (id) => JSON.parse(service.adminList().todo.find((o) => o.id === id).ai);
  const texts = [page({ date: when(s) })[0], ''];
  const ids = [];
  for (let i = 0; i < 4; i++) { const { id } = await make(); await service.addProof(id, PNG); ids.push(id); }
  s.t += 6 * 3600_000; // the owner looks hours later
  service.recordRead(ids[0], texts);
  assert.equal(ai(ids[0]).verdict, 'pass');
  service.recordRead(ids[0], ['', '']); // a second tab changes nothing
  assert.equal(ai(ids[0]).verdict, 'pass');
  service.recordRead(ids[1], texts);
  assert.match(ai(ids[1]).reasons[0], /უკვე გამოყენებულია/);
  service.recordRead(ids[2], null);
  assert.equal(ai(ids[2]).verdict, 'review');
  await service.adminAct(ids[3], 'unpaid');
  service.recordRead(ids[3], texts);
  assert.deepEqual(ids.map((id) => st(id).status), ['checking', 'checking', 'checking', 'unpaid']);
  assert.equal(s.sent.length, 0);
});

test('reader: survives damaged and oversized pictures', async () => {
  const reader = createReader();
  const png = (w, h) => { const b = Buffer.alloc(300); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  await assert.rejects(reader.read(png(60000, 60000)), /size/);
  await assert.rejects(reader.read(png(300, 300)));
  await assert.rejects(reader.read(png(300, 300)));
  await reader.close();
});

test('profanity: blocked in three languages, ordinary words are not', () => {
  for (const t of ['ყლეო', 'შე ყლეო', 'მოგიტყან', 'დედას მოგიტყნავ', 'ყ ლ ე ო', 'ყ.ლ.ე.ო', 'ყლეეეო', 'ბოზი ხარ', 'ბოზიშვილო', 'ნაბოზვარო', 'ტრაკი', 'ტრაკში', 'ჩათლახო', 'ნაბიჭვარო', 'სირო', 'პიდარასტი', 'დებილო', 'ჩაგაჯვი',
    'fuck', 'FUCK you', 'f*ck', 'f.u.c.k', 'fuuuck', 'fück', 'sh1t', 'bitch', 'b1tch', 'asshole', 'motherfucker', 'yleo', 'mogityan', 'mogitkan', 'mogitqnav', 'nabozvari', 'bozishvilo', 'traki', 'chatlaxo', 'pidarasti',
    'хуй', 'xуй', 'нахуй', 'блять', 'бля', 'сука', 'пизда', 'пиздец', 'ебать', 'заебал', 'мудак', 'долбоёб', 'пидор', 'х у й', 'suka', 'blyat', 'pizdec', 'naxuy']) assert.ok(checkText(t).error, t);
  for (const t of ['ტრაქტორი', 'კონტრაქტი', 'ყლაპავს', 'ყლორტი', 'სიროფი', 'სირაქლემა', 'ბოზბაში', 'ტყავის ქურთუკი', 'ტყემალი', 'ტყვე', 'მოტყუება', 'ფაქტი', 'ჯვარი', 'დააჯვარედინა', 'ჯვარი დავიწერეთ', 'ყველა', 'ყვერბი', 'მიყვარხარ', 'მომენატრე ძალიან', 'ბოდიში', 'გილოცავ დაბადების დღეს!', 'ბიჭო', 'მუტაცია', 'დედა', 'ღამე მშვიდობისა',
    'cocktail', 'assistant', 'class', 'pass', 'Niger', 'Dickens', 'document', 'shitake', 'hello my friend', 'I like you', 'miyvarxar', 'momenatre', 'gamarjoba', 'motyueba', 'kargi', 'tkemali', 'Kle', 'watch', 'hug', 'huge', 'botkina',
    'хлеб', 'небо', 'тебе', 'себя', 'учёба', 'потребитель', 'употреблять', 'оскорблять', 'застрахуй', 'художник', 'хуже', 'страх', 'трахея', 'Херсон', 'мудрый', 'сук дерева', 'рубля', 'корабля', 'забота', 'погребать', 'я тебя люблю', 'психую', 'команда']) assert.equal(checkText(t).error, undefined, t);
});
