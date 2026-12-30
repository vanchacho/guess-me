const $ = (id) => document.getElementById(id);
const url = `/api/block/${encodeURIComponent(location.pathname.split('/').pop())}`;

function done(phone) {
  $('title').textContent = 'ნომერი დაბლოკილია';
  $('info').textContent = `${phone} აღარ მიიღებს შეტყობინებებს Guess Me-დან.`;
  $('actions').hidden = true;
}

async function load() {
  try {
    const res = await fetch(url);
    const j = await res.json();
    if (!res.ok) { $('info').textContent = j.error; return; }
    if (j.blocked) return done(j.phone);
    $('info').textContent = `ნომერზე ${j.phone} Guess Me-დან აღარავინ შეძლებს მოწერას. თუ შეტყობინება მუქარას ან შეურაცხყოფას შეიცავს, გაასაჩივრე და შევინახავთ შემოწმებისთვის.`;
    $('actions').hidden = false;
    const act = (report) => async () => {
      $('error').hidden = true;
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report }) });
        if (!r.ok) throw new Error((await r.json()).error);
        done(j.phone);
      } catch { $('error').textContent = 'ვერ დაიბლოკა. სცადე თავიდან.'; $('error').hidden = false; }
    };
    $('block').addEventListener('click', act(false));
    $('report').addEventListener('click', act(true));
  } catch { $('info').textContent = 'კავშირი ვერ დამყარდა. განაახლე გვერდი.'; }
}
load();
