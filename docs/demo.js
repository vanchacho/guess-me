// GitHub Pages has no server. This stands in for the API inside the visitor's
// own browser, so the pages can be tried. Nothing is paid, uploaded or sent.
import { checkText, maskPhone, normalizePhone } from './validate.js';

const KEY = 'demo-order';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

window.fetch = async (url, options = {}) => {
  if (url === 'api/messages') {
    const input = JSON.parse(options.body);
    const phone = normalizePhone(input.phone);
    if (!phone) return reply(400, { error: 'შეიყვანე ქართული მობილურის ნომერი, მაგ. 555 12 34 56.' });
    const checked = checkText(input.text);
    if (checked.error) return reply(400, { error: checked.error });
    const id = crypto.randomUUID().slice(0, 8);
    localStorage.setItem(KEY, JSON.stringify({ id, phone: maskPhone(phone), status: 'pending' }));
    return reply(201, { id, url: `pay.html?id=${id}` });
  }
  const order = load();
  if (!order || !url.startsWith(`api/messages/${order.id}`)) return reply(404, { error: 'შეკვეთა ვერ მოიძებნა. დაიწყე თავიდან.' });
  if (url.endsWith('/proof')) {
    localStorage.setItem(KEY, JSON.stringify({ ...order, status: 'sent' }));
    return reply(200, {});
  }
  return reply(200, { ...order, manual: true });
};
