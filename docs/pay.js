const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id') ?? '';
function fail(message) { $('error').textContent = message; $('error').hidden = false; }

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').hidden = true;
  const file = $('file').files[0];
  if (!file) return fail('აირჩიე გადახდის სქრინშოტი.');
  if (file.size > 6 * 1024 * 1024) return fail('სურათი 6 მბ-ზე დიდია. ატვირთე უფრო პატარა.');
  $('submit').disabled = true;
  try {
    const res = await fetch(`api/messages/${encodeURIComponent(id)}/proof`, { method: 'POST', body: file });
    if (res.ok || res.status === 409) return location.assign(`status.html?id=${encodeURIComponent(id)}`);
    fail((await res.json()).error);
  } catch { fail('ვერ აიტვირთა. შეამოწმე ინტერნეტი და სცადე თავიდან.'); }
  $('submit').disabled = false;
});
