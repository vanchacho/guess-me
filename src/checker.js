// Decides whether the text of an uploaded screenshot proves the payment for an order.
import { PRICE_TETRI } from './config.js';

const MIN = 60_000;
const MARKS = {
  failed: ['უარყოფილია', 'უარყოფილი', 'ვერშესრულდა', 'არშესრულდა', 'არგანხორციელდა', 'ვერგანხორციელდა', 'წარუმატებელ', 'declined', 'failed', 'cancelled', 'отклонен'],
  completed: ['გადახდაწარმატებულია', 'ტრანზაქციაშესრულდა', 'წარმატებითგაიგზავნა', 'გადახდადასრულებულია', 'wassentto', 'paymentsuccessful', 'transactioncompleted'],
  before_confirmation: ['საკომისიო', 'მიმღებისანგარიში', 'ერთჯერადიგადახდა', 'გადარიცხვა', 'commission', 'გადასახდელითანხა', 'შეიყვანეთთანხა'],
};
const squash = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Turns the recognised texts into fields. Whatever is uncertain stays null. */
export function parse(texts, recipient) {
  const all = squash(texts.join('\n'));
  const screen = Object.keys(MARKS).find((k) => MARKS[k].some((m) => all.includes(m))) ?? 'other';
  const first = (find) => { for (const t of texts) { const v = find(t); if (v) return v; } return null; };

  // Letters the recogniser confuses with digits; other stray marks are dropped.
  const transaction_id = first((t) => {
    for (const line of t.toLowerCase().split('\n')) {
      // ¢ is either a stray mark beside a c or the c itself; only the right length fits.
      for (const cent of ['', 'c']) {
        const c = line.replace(/^.*?\bid\b/, '').replace(/¢/g, cent).replace(/[oо]/g, '0').replace(/[li|]/g, '1').replace(/[—–]/g, '-').replace(/[^0-9a-f-]/g, '');
        const m = c.match(/(?:^|-)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/);
        if (m) return m[1];
      }
    }
  });

  const NUM = '(\\d+(?:[.,]\\d{1,2})?)';
  let amount = first((t) => t.match(new RegExp(`${NUM}\\s*(?:GEL|₾|ლარი)`, 'i'))?.[1]);
  const clear = amount !== null;
  amount ??= first((t) => t.match(new RegExp(`${NUM}[^\\d\\n]{0,4}was\\s*sent`, 'i'))?.[1]);
  amount = amount === null ? null : Number(amount.replace(',', '.'));
  // The ₾ sign can be read as another digit, so without a currency only the right amount counts.
  if (!clear && amount !== null && Math.round(amount * 100) !== PRICE_TETRI) amount = null;

  const names = texts.flatMap((t) => [...t.matchAll(/(?:მიმღებთან|was\s*sent\s*to)[ \t]*([^\n]+)/gi)].map((m) => m[1].trim()));
  // A short name that differs may just be misread; a long one is somebody else.
  // On the Georgian page the Latin-only reading garbles the sentence but gets the name at its
  // end right. It counts only if the name after მიმღებთან is no longer than expected.
  const short = names.length > 0 && names.every((n) => letters(n).length <= letters(recipient).length + 1);
  const tail = short && recipient && texts.slice(1).some((t) => t.split('\n').some((l) => {
    const words = l.trim().split(/\s+/); const n = recipient.trim().split(/\s+/).length;
    return /^\d+(?:[.,]\d+)?\s*GEL\s/i.test(l.trim()) && words.length > n + 2 && letters(words.slice(-n).join('')) === letters(recipient);
  }));
  const name = tail ? recipient : names.find((n) => letters(n) === letters(recipient)) ?? names.find((n) => letters(n).length > letters(recipient).length + 2) ?? null;

  const date_time = first((t) => { const m = t.match(/(\d\d)\.(\d\d)\.(\d{4})\s+(\d\d):(\d\d)/); return m && `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`; });
  const phone_clock = first((t) => t.trim().split('\n')[0].match(/^\D{0,3}(\d{1,2}:[0-5]\d)\b/)?.[1]);
  return { screen, amount, currency: amount === null ? null : 'GEL', recipient: name, transaction_id, date_time, phone_clock };
}

const TBILISI = 4 * 60 * MIN; // UTC+4 all year
const letters = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A single misread character must not turn an already used ID into a new one. */
export const sameTx = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length <= 3;

/**
 * pass: every check agrees. fail: clearly not a proof of this payment, the customer may try
 * another picture. review: something could not be established, so a person has to look.
 */
export function judge(read, { now, createdAt, recipient, usedTx }) {
  const fail = []; const doubt = [];
  if (read.screen === 'before_confirmation') fail.push('ეს გადახდამდე ეკრანია. დაასრულე გადახდა და ატვირთე ბოლო გვერდი, სადაც წერია, რომ გადახდა შესრულდა.');
  else if (read.screen !== 'completed') fail.push('სურათზე წარმატებული გადახდა არ ჩანს.');

  if (read.amount === null || !read.currency) doubt.push('თანხა არ იკითხება');
  else if (Math.round(read.amount * 100) !== PRICE_TETRI || !/^(gel|₾|ლარი)$/i.test(read.currency.trim())) fail.push(`სურათზე თანხა ${read.amount} ${read.currency} წერია, საჭიროა ${PRICE_TETRI / 100} ₾.`);

  if (!recipient) doubt.push('მიმღების სახელი პარამეტრებში მითითებული არ არის');
  else if (!read.recipient) doubt.push('მიმღები არ ჩანს');
  else if (letters(read.recipient) !== letters(recipient)) fail.push('გადახდა სხვა მიმღებთანაა გაგზავნილი.');

  const tx = String(read.transaction_id ?? '').toLowerCase().replace(/\s/g, '');
  if (!UUID.test(tx)) { if (!fail.length) fail.push('გადახდის ID არ ჩანს. ატვირთე გვერდი, სადაც ID სრულად წერია.'); }
  else if (usedTx.some((u) => sameTx(u, tx))) fail.push('ეს გადახდა უკვე გამოყენებულია.');

  const from = createdAt - 3 * MIN; const to = now + 3 * MIN;
  const paidAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(read.date_time ?? '') ? Date.parse(`${read.date_time}:00Z`) - TBILISI : NaN;
  const clock = /^(\d{1,2}):(\d\d)$/.exec(read.phone_clock ?? '');
  if (!Number.isNaN(paidAt)) {
    if (paidAt < from || paidAt > to) fail.push('გადახდის დრო ამ შეკვეთას არ ემთხვევა.');
  } else if (clock) {
    // No date on the page: the phone clock must fall inside the order. It may be a 12-hour clock.
    const step = (+clock[1] > 12 || +clock[1] === 0 ? 24 : 12) * 60 * MIN;
    const offset = (+clock[1] * 60 + +clock[2]) * MIN;
    const latest = Math.floor((to + TBILISI - offset) / step) * step + offset - TBILISI;
    if (latest < from) doubt.push('ტელეფონის საათი შეკვეთის დროს არ ემთხვევა');
  } else doubt.push('გადახდის დრო არ ჩანს');

  return { verdict: fail.length ? 'fail' : doubt.length ? 'review' : 'pass', reasons: fail.length ? fail : doubt, tx: UUID.test(tx) ? tx : null };
}
