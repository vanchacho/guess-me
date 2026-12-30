const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id') ?? '';
const TEXT = {
  sent: ['გაიგზავნა', (p) => `შეტყობინება ოპერატორს გადაეცა და ${p ? `ნომერზე ${p}` : 'ადრესატთან'} მალე მივა.`],
  declined: ['გადახდა არ შესრულდა', () => 'SMS არ გაგზავნილა. შეგიძლია თავიდან სცადო.'],
  expired: ['გადახდის დრო ამოიწურა', () => 'SMS არ გაგზავნილა. შეგიძლია თავიდან სცადო.'],
  failed: ['ბანკთან დაკავშირება ვერ მოხერხდა', () => 'თანხა არ ჩამოგჭრია. სცადე ცოტა ხანში.'],
  refunding: ['SMS ვერ გაიგზავნა', () => 'თანხას გიბრუნებთ.'],
  refunded: ['SMS ვერ გაიგზავნა', () => '2 ₾-ის დაბრუნება დაწყებულია. ბარათზე ასახვას ბანკი რამდენიმე დღეს ანდომებს.'],
  review: ['გაგზავნა ვერ დადასტურდა', () => `შეტყობინებას ხელით შევამოწმებთ. თუ კითხვა გაქვს, მოგვწერე და მიუთითე კოდი ${id}.`],
};
function show(title, info) {
  $('title').textContent = title;
  $('info').textContent = info;
  $('again').hidden = false;
}

let tries = 0;
async function poll() {
  try {
    const res = await fetch(`/api/messages/${encodeURIComponent(id)}`);
    const j = await res.json();
    if (res.status === 404) return show('შეტყობინება ვერ მოიძებნა', 'შეამოწმე ბმული ან დაწერე ახალი შეტყობინება.');
    if (TEXT[j.status]) {
      show(TEXT[j.status][0], TEXT[j.status][1](j.phone));
      if (j.status !== 'refunding') return;
    }
  } catch { /* temporary network problem: keep polling */ }
  if (++tries < 60) setTimeout(poll, tries < 10 ? 2500 : 6000);
  else show('გადახდა ჯერ არ დადასტურებულა', 'თუ გადაიხადე, SMS ავტომატურად გაიგზავნება. სტატუსის სანახავად მოგვიანებით განაახლე გვერდი.');
}
poll();
