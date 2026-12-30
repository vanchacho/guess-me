// Prints reported messages and those needing a manual decision (e.g. a refund).
import { openDb } from '../src/db.js';

const rows = openDb(process.env.DB_PATH || './data/guessme.db').prepare(`
  SELECT id, payment_id, phone, text, status, note, reported, created_at FROM messages
  WHERE reported = 1 OR status = 'review' ORDER BY created_at DESC LIMIT 200`).all();
for (const r of rows) {
  console.log(`${new Date(r.created_at).toISOString()}  ${r.status}${r.reported ? '  [REPORTED]' : ''}
  id: ${r.id}  Keepz: ${r.payment_id}  ნომერი: ${r.phone ?? 'წაშლილი'}
  შენიშვნა: ${r.note ?? '-'}
  ტექსტი: ${JSON.stringify(r.text)}\n`);
}
console.log(`სულ: ${rows.length}`);
