import { createHash, randomBytes } from 'node:crypto';
import { DAILY_PER_PHONE, RETENTION_DAYS, REPORTED_RETENTION_DAYS } from './config.js';
import { judge, parse } from './checker.js';
import { imageType } from './manual.js';
import { checkText, maskPhone, normalizePhone } from './validate.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const MAX_ATTEMPTS = 3;

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function createService({ db, payments, sendSms, baseUrl, readProof = null, ownerReads = false, recipient = '', autoSend = false, now = Date.now, log = console.error }) {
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

    const id = randomBytes(10).toString('hex');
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
    const { result, note } = await sendSms({ phone: row.phone, content });
    if (result === 'sent') move(row.id, 'sending', 'sent');
    // The owner fixes the account and presses send again.
    else if (result === 'retry' && payments.manual) { log(`NOT SENT ${row.id}: ${note}`); move(row.id, 'sending', 'checking', note); }
    else if (result === 'rejected' || result === 'retry') await refund(row, note);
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

  /** Judges what was read and keeps the outcome for the owner. */
  function record(row, read, at, result) {
    if (read) {
      const usedTx = db.prepare('SELECT tx FROM used_tx WHERE message_id <> ?').all(row.id).map((r) => r.tx);
      result = judge(read, { now: at, createdAt: row.created_at, recipient, usedTx });
    }
    db.prepare('UPDATE proofs SET ai = ? WHERE message_id = ?').run(JSON.stringify({ ...result, read }), row.id);
    // No await between looking the ID up and storing it, so two orders cannot share it.
    if (result.verdict === 'pass') db.prepare('INSERT OR IGNORE INTO used_tx (tx, message_id) VALUES (?, ?)').run(result.tx, row.id);
    return result;
  }

  /** Reads the screenshot and records what was found. Never throws. */
  async function checkProof(id, image, sha256) {
    let read = null; let result;
    try {
      read = parse(await readProof(image), recipient);
    } catch (e) {
      log(`screenshot ${id}: ${e.message}`);
      result = { verdict: 'review', reasons: ['სურათი ვერ წაიკითხა, ნახე ხელით'] };
    }
    const row = get.get(id);
    const proof = db.prepare('SELECT sha256 FROM proofs WHERE message_id = ?').get(id);
    // The owner may have decided meanwhile.
    if (row?.status !== 'checking' || proof?.sha256 !== sha256) return;
    result = record(row, read, now(), result);
    if (result.verdict === 'pass') {
      if (autoSend && move(id, 'checking', 'sending')) await deliver(get.get(id));
    } else if (result.verdict === 'fail' && row.attempts < MAX_ATTEMPTS) {
      // Another picture may settle it. After the last attempt the owner decides.
      db.prepare("UPDATE messages SET status = 'pending', reason = ? WHERE id = ? AND status = 'checking'").run(result.reasons[0], id);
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
      return { status: r.status === 'pending' && r.note === 'failed' ? 'declined' : r.status, phone: r.phone && maskPhone(r.phone), manual: !!payments.manual, reason: r.status === 'pending' ? r.reason : null };
    },

    /** The customer's payment screenshot. It only queues the order; resolves once it has been read. */
    addProof(id, image) {
      const row = get.get(id);
      if (!payments.manual || !row?.phone) throw new UserError('შეტყობინება ვერ მოიძებნა.', 404);
      if (!['pending', 'expired'].includes(row.status)) throw new UserError('სქრინშოტი უკვე მიღებულია.', 409);
      const type = imageType(image);
      if (!type) throw new UserError('ატვირთე სურათი: JPG, PNG ან WebP.');
      const sha256 = createHash('sha256').update(image).digest('hex');
      db.prepare('INSERT OR REPLACE INTO proofs (message_id, type, sha256, image, created_at) VALUES (?,?,?,?,?)')
        .run(id, type, sha256, image, now());
      move(id, row.status, 'checking');
      db.prepare('UPDATE messages SET attempts = attempts + 1, reason = NULL WHERE id = ?').run(id);
      return readProof ? checkProof(id, image, sha256).catch((e) => log(`screenshot ${id}: ${e.message}`)) : Promise.resolve();
    },

    /**
     * The owner's browser read the screenshot, for servers too small to do it. The customer
     * may be long gone, so unlike checkProof this never sends the order back.
     */
    recordRead(id, texts) {
      const row = get.get(id);
      const proof = db.prepare('SELECT ai, created_at FROM proofs WHERE message_id = ?').get(id);
      if (row?.status !== 'checking' || !proof || proof.ai) return;
      const ok = Array.isArray(texts) && texts.length === 2 && texts.every((t) => typeof t === 'string');
      // Judged by the time of the upload, not by when the owner happened to look.
      record(row, ok ? parse(texts, recipient) : null, proof.created_at, { verdict: 'review', reasons: ['სურათი ვერ წაიკითხა, ნახე ხელით'] });
    },

    /** Counts a visitor's attempts. Kept in the database: memory does not last on every host. */
    allow(key, max, windowMs) {
      const k = createHash('sha256').update(key).digest('hex'); const t = now();
      return db.prepare(`INSERT INTO hits (key, n, until) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET
        n = CASE WHEN until < ? THEN 1 ELSE n + 1 END, until = CASE WHEN until < ? THEN excluded.until ELSE until END RETURNING n`)
        .get(k, t + windowMs, t, t).n <= max;
    },
    addSession: (key, ms) => { db.prepare('INSERT INTO sessions (key, until) VALUES (?, ?)').run(key, now() + ms); },
    hasSession: (key) => !!db.prepare('SELECT 1 AS yes FROM sessions WHERE key = ? AND until > ?').get(key, now()),
    endSession: (key) => { db.prepare('DELETE FROM sessions WHERE key = ?').run(key); },

    proof: (id) => db.prepare('SELECT type, image FROM proofs WHERE message_id = ?').get(id),

    adminList() {
      const cols = `m.id, m.phone, m.text, m.status, m.note, m.reported, m.created_at, p.message_id IS NOT NULL AS has_proof, p.ai,
        (SELECT count(*) FROM proofs o WHERE o.sha256 = p.sha256 AND o.message_id <> p.message_id) AS reused`;
      const from = 'FROM messages m LEFT JOIN proofs p ON p.message_id = m.id';
      return {
        ownerReads,
        todo: db.prepare(`SELECT ${cols} ${from} WHERE m.status IN ('checking','review','refunding') ORDER BY m.created_at`).all(),
        done: db.prepare(`SELECT ${cols} ${from} WHERE m.status IN ('sent','unpaid','refunded') OR (m.reported = 1 AND m.phone IS NOT NULL)
          ORDER BY m.created_at DESC LIMIT 40`).all(),
      };
    },

    async adminAct(id, action) {
      const row = get.get(id);
      const ACTIONS = {
        approve: { from: ['checking', 'unpaid'], to: 'sending' },
        unpaid: { from: ['checking'], to: 'unpaid' },
        refund: { from: ['checking', 'review'], to: 'refunding' },
        refunded: { from: ['refunding'], to: 'refunded' },
        sent: { from: ['review'], to: 'sent' },
      };
      const a = Object.hasOwn(ACTIONS, action) && ACTIONS[action];
      if (!row || !a) throw new UserError('შეკვეთა ვერ მოიძებნა.', 404);
      if (!a.from.includes(row.status) || !move(id, row.status, a.to, row.note)) throw new UserError('შეკვეთა უკვე დამუშავებულია.', 409);
      if (action === 'approve') {
        const ai = JSON.parse(db.prepare('SELECT ai FROM proofs WHERE message_id = ?').get(id)?.ai ?? 'null');
        if (ai?.tx) db.prepare('INSERT OR IGNORE INTO used_tx (tx, message_id) VALUES (?, ?)').run(ai.tx, id);
        await deliver(row);
      }
      return { status: get.get(id).status };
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
      for (const table of ['sessions', 'hits']) db.prepare(`DELETE FROM ${table} WHERE until < ?`).run(t);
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
        AND status NOT IN ('pending','checking','sending','refunding')
        AND created_at < CASE reported WHEN 1 THEN ? ELSE ? END`)
        .run(t - REPORTED_RETENTION_DAYS * DAY, t - RETENTION_DAYS * DAY);
      db.exec('DELETE FROM proofs WHERE message_id IN (SELECT id FROM messages WHERE phone IS NULL)');
    },
  };
}
