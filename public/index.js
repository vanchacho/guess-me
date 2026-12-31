const $ = (id) => document.getElementById(id);
const MAX = 160;

function update() {
  const n = [...$('text').value.trim()].length;
  $('count').textContent = n ? `${n} / ${MAX}` : '';
  $('count').style.color = n > MAX ? 'var(--bad)' : '';
  // The mask reads along as you type.
  $('pupils').setAttribute('transform', n ? `translate(${((n % 24) / 23) * 22 - 11} 5)` : '');
}
$('text').addEventListener('input', update);
update();

function fail(message, field) {
  $('error').textContent = message;
  $('error').hidden = false;
  field?.focus();
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').hidden = true;
  const text = $('text').value.trim();
  if (!text) return fail('დაწერე შეტყობინება.', $('text'));
  if ([...text].length > MAX) return fail(`შეტყობინება ${MAX} სიმბოლოზე გრძელია.`, $('text'));
  if (!$('phone').value.trim()) return fail('შეიყვანე ადრესატის ნომერი.', $('phone'));
  if (!$('agree').checked) return fail('გასაგრძელებლად დაეთანხმე წესებს.', $('agree'));
  $('submit').disabled = true;
  try {
    const res = await fetch('/api/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, phone: $('phone').value, agree: true }),
    });
    const j = await res.json();
    if (res.ok) {
      // Keepz returns the customer to a fixed address without the order id.
      try { localStorage.setItem('order', j.id); } catch { /* private mode */ }
      return location.assign(j.url);
    }
    fail(j.error);
  } catch { fail('კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი და სცადე თავიდან.'); }
  $('submit').disabled = false;
});
// Coming back from the bank with the Back button restores the page as it was left.
addEventListener('pageshow', () => { $('submit').disabled = false; update(); });
