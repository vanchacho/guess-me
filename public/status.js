const $ = (id) => document.getElementById(id);
let id = new URLSearchParams(location.search).get('id');
try { id ||= localStorage.getItem('order'); } catch { /* private mode */ }
id ||= '';
const TEXT = {
  unpaid: ['გადახდა ვერ ვიპოვეთ', () => `SMS არ გაგზავნილა. თუ მართლა გადაიხადე, მოგვწერე და მიუთითე კოდი ${id}.`],
  sent: ['გაიგზავნა', (p) => `შეტყობინება ოპერატორს გადაეცა და ${p ? `ნომერზე ${p}` : 'ადრესატთან'} მალე მივა.`],
  declined: ['გადახდა არ შესრულდა', () => 'SMS არ გაგზავნილა. შეგიძლია თავიდან სცადო.'],
  expired: ['გადახდის დრო ამოიწურა', () => 'SMS არ გაგზავნილა. შეგიძლია თავიდან სცადო.'],
  failed: ['გადახდის სისტემასთან დაკავშირება ვერ მოხერხდა', () => 'თანხა არ ჩამოგჭრია. სცადე ცოტა ხანში.'],
  refunding: ['SMS ვერ გაიგზავნა', () => `2 ₾-ს დაგიბრუნებთ. თუ კითხვა გაქვს, მოგვწერე და მიუთითე კოდი ${id}.`],
  refunded: ['SMS ვერ გაიგზავნა', () => '2 ₾ დაგიბრუნდა. ასახვას შეიძლება რამდენიმე დღე დასჭირდეს.'],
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
    if (j.manual && j.status === 'pending') {
      if (j.reason) show('სქრინშოტი არ მიიღეს', j.reason);
      else show('გადახდის სქრინშოტი ჯერ არ აგიტვირთავს', 'ატვირთე და შემოწმების შემდეგ SMS გაიგზავნება.');
      $('again').textContent = j.reason ? 'სხვა სქრინშოტის ატვირთვა' : 'გადახდის გვერდი';
      $('again').href = `/pay?id=${encodeURIComponent(id)}`;
      return;
    }
    if (j.status === 'checking') {
      $('title').textContent = 'ვამოწმებთ გადახდას';
      $('info').textContent = 'სქრინშოტი მივიღეთ. დადასტურების შემდეგ SMS მაშინვე გაიგზავნება. გვერდის დახურვა შეგიძლია, სტატუსს მოგვიანებითაც ნახავ ამავე ბმულზე.';
      setTimeout(poll, ++tries < 15 ? 3000 : 15000);
      return;
    }
    if (TEXT[j.status]) {
      show(TEXT[j.status][0], TEXT[j.status][1](j.phone));
      return;
    }
  } catch { /* temporary network problem: keep polling */ }
  if (++tries < 60) setTimeout(poll, tries < 10 ? 2500 : 6000);
  else show('გადახდა ჯერ არ დადასტურებულა', 'თუ გადაიხადე, SMS ავტომატურად გაიგზავნება. სტატუსის სანახავად მოგვიანებით განაახლე გვერდი.');
}
poll();
