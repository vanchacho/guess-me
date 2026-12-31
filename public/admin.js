const $ = (id) => document.getElementById(id);
const STATE = {
  checking: 'შესამოწმებელი', review: 'გაურკვეველია, მივიდა თუ არა SMS', refunding: 'დასაბრუნებელია 2 ₾', sent: 'გაგზავნილი',
  unpaid: 'ფული არ მოსულა', refunded: 'თანხა დაბრუნდა', expired: 'ვადაგასული', pending: 'გადახდის მოლოდინში',
};
const ACTIONS = {
  checking: [['approve', 'ფული მოვიდა, გაგზავნე'], ['unpaid', 'ფული არ ჩანს'], ['refund', 'არ გავაგზავნო, დავუბრუნებ']],
  review: [['sent', 'მივიდა'], ['refund', 'არ მივიდა, დავუბრუნებ']],
  refunding: [['refunded', 'თანხა დავაბრუნე']],
  unpaid: [['approve', 'ფული მაინც მოვიდა, გაგზავნე']],
};

// Everything customers wrote goes in through textContent, never as markup.
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
async function api(path, body) {
  const res = await fetch(`/api/admin/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json();
  if (!res.ok) throw Object.assign(new Error(j.error), { status: res.status });
  return j;
}

const VERDICT = { pass: 'AI: ყველაფერი ემთხვევა', fail: 'AI: არ ემთხვევა', review: 'AI: დარწმუნებული არ არის' };
function aiReport(ai) {
  const box = el('div', `ai ${ai.verdict}`);
  box.append(el('p', 'state', VERDICT[ai.verdict]));
  for (const r of ai.reasons) box.append(el('p', '', r));
  if (ai.read) {
    const r = ai.read;
    const facts = [r.amount !== null && `${r.amount} ${r.currency ?? ''}`, r.recipient, r.date_time?.replace('T', ' ') ?? r.phone_clock, r.transaction_id];
    box.append(el('p', 'facts', facts.filter(Boolean).join(' · ')));
  }
  return box;
}

function card(o) {
  const c = el('article', 'order');
  const info = el('div');
  info.append(el('p', 'state', STATE[o.status] ?? o.status));
  if (o.reused) info.append(el('p', 'warn', 'ყურადღება: ზუსტად ეს სქრინშოტი სხვა შეკვეთაშიც ატვირთეს.'));
  if (o.ai) info.append(aiReport(JSON.parse(o.ai)));
  if (o.reported) info.append(el('p', 'warn', 'ადრესატმა გაასაჩივრა ეს შეტყობინება.'));
  info.append(el('p', 'text', o.text ?? 'ტექსტი წაშლილია'));
  const meta = el('p', 'meta');
  meta.append(el('span', '', o.phone ? `+${o.phone}` : 'ნომერი წაშლილია'), el('span', '', new Date(o.created_at).toLocaleString('ka-GE')), el('span', '', o.id));
  if (o.note) meta.append(el('span', '', o.note));
  info.append(meta);
  const row = el('div', 'actions');
  (ACTIONS[o.status] ?? []).forEach(([action, label], i) => {
    const b = el('button', i ? 'quiet' : '', label);
    b.addEventListener('click', async () => {
      row.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      $('error').hidden = true;
      try { await api(`orders/${o.id}`, { action }); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
      load(true);
    });
    row.append(b);
  });
  if (row.children.length) info.append(row);
  c.append(info);
  if (o.has_proof) {
    const a = el('a'); a.href = `/api/admin/proof/${o.id}`; a.target = '_blank';
    const img = el('img'); img.src = a.href; img.alt = 'გადახდის სქრინშოტი'; img.loading = 'lazy';
    a.append(img); c.append(a);
  }
  return c;
}

let last = '';
async function load(force) {
  try {
    const j = await api('orders');
    $('login').hidden = true; $('panel').hidden = false;
    const n = j.todo.length;
    document.title = `${n ? `(${n}) ` : ''}შეკვეთები: Guess Me`;
    const now = JSON.stringify(j);
    if (now === last && !force) return;
    last = now;
    $('todo').replaceChildren(...(n ? j.todo.map(card) : [el('p', 'empty', 'შესამოწმებელი არაფერია. ახალი შეკვეთა აქ თვითონ გამოჩნდება.')]));
    $('done').replaceChildren(...(j.done.length ? j.done.map(card) : [el('p', 'empty', 'ჯერ არაფერი გაგზავნილა.')]));
  } catch (e) {
    if (e.status === 401) { $('panel').hidden = true; $('login').hidden = false; last = ''; }
  }
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').hidden = true;
  try { await api('login', { password: $('password').value }); $('password').value = ''; load(true); } catch (err) {
    $('loginError').textContent = err.message; $('loginError').hidden = false;
  }
});
$('logout').addEventListener('click', async () => { await api('logout', {}).catch(() => {}); load(true); });
load();
setInterval(() => { if (!$('panel').hidden) load(); }, 15000);
