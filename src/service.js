import { randomBytes } from 'node:crypto';
import { DAILY_PER_PHONE, RETENTION_DAYS, REPORTED_RETENTION_DAYS } from './config.js';
import { checkText, maskPhone, normalizePhone } from './validate.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function createService({ db, payments, sendSms, baseUrl, now = Date.now, log = console.error }) {
  const get = db.prepare('SELECT * FROM messages WHERE id = ?');
  const byToken = db.prepare('SELECT * FROM messages WHERE block_token = ?');
  const byPayment = db.prepare('SELECT * FROM messages WHERE payment_id = ?');
  const isBlocked = db.prepare('SELECT 1 FROM blocked WHERE phone = ?');
  const recent = db.prepare(`SELECT count(*) n FROM messages
    WHERE phone = ? AND id <> ? AND settled_at > ? AND status IN ('sending','sent','review')`);
  // The status guard makes every transition happen once, even with concurrent callbacks.
  const moveStmt = db.prepare('UPDATE messages SET status = ?, note = ?, settled_at = coalesce(settled_at, ?) WHERE id = ? AND status = ?');
  const move = (id, from, to, note = null) => moveStmt.run(to, note, now(), id, from).changes === 1;

  function refusal(phone, id = '') {
    if (isBlocked.get(phone)) return 'ამ ნომერზე შეტყობინების გაგზავნა შეუძლებელია.';
    if (recent.get(phone, id, now() - DAY).n >= DAILY_PER_PHONE) return 'ამ ნომერმა დღევანდელი ლიმიტი ამოწურა. სცადე ხვალ.';
    return null;
  }

  async function create({ phone: rawPhone, text: rawText, agree }) {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new UserError('შეიყვანე ქართული მობილურის ნომერი, მაგ. 555 12 34 56.');
    const { text, error } = checkText(rawText);
    if (error) throw new UserError(error);
    if (agree !== true) throw new UserError('გასაგრძელებლად დაეთანხმე წესებს.');
    const no = refusal(phone);
    if (no) throw new UserError(no, 409);

    const id = randomBytes(10).toString('hex'); // 20 chars: the gateway's reference limit
    db.prepare('INSERT INTO messages (id, block_token, phone, text, status, created_at) VALUES (?,?,?,?,?,?)')
      .run(id, randomBytes(8).toString('base64url'), phone, text, 'pending', now());
    try {
      const { paymentId, url } = await payments.createOrder(id);
      db.prepare('UPDATE messages SET payment_id = ? WHERE id = ?').run(paymentId, id);
      return { id, url };
    } catch (e) {
      log(`create ${id}: ${e.message}`);
      move(id, 'pending', 'failed', 'payment order');
      throw new UserError('გადახდის სისტემასთან დაკავშირება ვერ მოხერხდა. თანხა არ ჩამოგჭრია, სცადე ცოტა ხანში.', 502);
    }
  }

  async function refund(row, note) {
    if (!move(row.id, 'sending', 'refunding', note)) return;
    try {
      await payments.refund(row.payment_id);
      // Stays 'refunding' until the sweep sees Keepz confirm it.
    } catch (e) {
      log(`REFUND FAILED ${row.id}: ${e.message}`);
      move(row.id, 'refunding', 'review', `refund failed; ${note}`);
    }
  }

  async function deliver(row) {
    // Recipient may have blocked, or hit the limit, while the sender was paying.
    if (!row.phone || refusal(row.phone, row.id)) return refund(row, 'recipient unavailable');
    const content = `${row.text}\n\nანონიმური SMS, Guess Me. დაბლოკვა: ${baseUrl}/b/${row.block_token}`;
    const { result, note } = await sendSms({ phone: row.phone, content, reference: row.id });
    if (result === 'sent') move(row.id, 'sending', 'sent');
    else if (result === 'rejected') await refund(row, note);
    else { log(`REVIEW ${row.id}: ${note}`); move(row.id, 'sending', 'review', note); }
  }

  /** Asks Keepz for the truth; callbacks and redirects are only hints to call this. */
  async function reconcile(row) {
    // 'expired' is only our own cut-off: a late payment must still be delivered or refunded.
    if (!row?.payment_id || !['pending', 'expired', 'refunding'].includes(row.status)) return;
    db.prepare('UPDATE messages SET checked_at = ? WHERE id = ?').run(now(), row.id);
    const state = await payments.getPayment(row.payment_id);
    const from = row.status;
    if (from === 'refunding') {
      if (state === 'refunded') move(row.id, from, 'refunded', row.note);
      else if (state === 'unexpected' || now() - row.settled_at > DAY) {
        if (move(row.id, from, 'review', `refund not confirmed; ${row.note}`)) log(`REFUND NOT CONFIRMED ${row.id}`);
      }
    } else if (state === 'paid') {
      if (move(row.id, from, 'sending')) await deliver(row);
    } else if (state === 'declined') move(row.id, from, 'declined');
    else if (state === 'failed') {
      // The customer may retry on the same checkout page, so keep watching this order.
      db.prepare("UPDATE messages SET note = 'failed' WHERE id = ? AND status = 'pending'").run(row.id);
    } else if (state === 'refunded' || state === 'unexpected') {
      if (move(row.id, from, 'review', `payment ${state}`)) log(`REVIEW ${row.id}: payment ${state}`);
    }
  }

  return {
    create,
    reconcileByPaymentId: (paymentId) => reconcile(byPayment.get(paymentId)),

    async status(id) {
      const row = get.get(id);
      if (!row) throw new UserError('შეტყობინება ვერ მოიძებნა.', 404);
      if (row.status === 'pending' && now() - row.checked_at > 4000) {
        await reconcile(row).catch((e) => log(`check ${id}: ${e.message}`));
      }
      const r = get.get(id);
      return { status: r.status === 'pending' && r.note === 'failed' ? 'declined' : r.status, phone: r.phone && maskPhone(r.phone) };
    },

    findBlock(token) {
      const row = byToken.get(token);
      return row?.phone ? { phone: maskPhone(row.phone), blocked: !!isBlocked.get(row.phone) } : null;
    },

    block(token, report) {
      const row = byToken.get(token);
      if (!row?.phone) throw new UserError('ბმული ვადაგასულია ან არასწორია.', 404);
      db.prepare('INSERT OR IGNORE INTO blocked (phone, created_at) VALUES (?, ?)').run(row.phone, now());
      if (report) db.prepare('UPDATE messages SET reported = 1 WHERE id = ?').run(row.id);
    },

    /** After a crash we cannot know whether the SMS went out. */
    recover() {
      const n = db.prepare("UPDATE messages SET status = 'review', note = 'interrupted' WHERE status = 'sending'").run().changes;
      if (n) log(`REVIEW: ${n} interrupted messages`);
    },

    async sweep() {
      const t = now();
      const rows = db.prepare("SELECT * FROM messages WHERE status IN ('pending','refunding')").all();
      for (const row of rows) {
        const age = t - row.created_at;
        // Check often at first, then progressively less.
        if (t - row.checked_at < Math.max(2 * MIN, age / 5) && age < DAY) continue;
        try {
          await reconcile(row);
          if (age >= DAY) move(row.id, 'pending', 'expired');
        } catch (e) { log(`sweep ${row.id}: ${e.message}`); }
      }
      db.prepare(`UPDATE messages SET phone = NULL, text = NULL WHERE phone IS NOT NULL
        AND status NOT IN ('pending','sending','refunding')
        AND created_at < CASE reported WHEN 1 THEN ? ELSE ? END`)
        .run(t - REPORTED_RETENTION_DAYS * DAY, t - RETENTION_DAYS * DAY);
    },
  };
}
