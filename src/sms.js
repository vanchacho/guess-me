// sender.ge. Result is one of:
//   sent     accepted by the gateway
//   rejected this message can never be delivered, safe to refund
//   retry    not sent because of our own account (key, balance, limit); can be sent again later
//   unknown  may have been sent; never retry or refund automatically
const FINAL = {
  'destination incorrect': 'ნომერი არასწორია',
  'sms subscription has been canceled': 'მიმღებს SMS-ები გათიშული აქვს',
  'message length incorrect': 'ტექსტი ძალიან გრძელია',
};
const OURS = {
  401: 'sender.ge: API გასაღები არასწორია', 402: 'sender.ge: ბალანსი ამოიწურა, შეავსე',
  403: 'sender.ge: ანგარიში ამ SMS-ს არ უშვებს', 429: 'sender.ge: დღიური ლიმიტი ამოიწურა',
};

export function createSms({ smsKey }, fetchFn = fetch) {
  return async function send({ phone, content }) {
    try {
      const res = await fetchFn('https://sender.ge/api/send.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        // smsno 2: a personal message, not advertising. The sender name is set in the sender.ge account.
        // `priority` is deliberately absent: it would bypass the recipient's opt-out.
        body: new URLSearchParams({ apikey: smsKey, smsno: '2', destination: phone.replace(/^995/, ''), content }),
        signal: AbortSignal.timeout(20_000),
      });
      const j = await res.json().catch(() => null);
      if (res.ok) return j?.data?.[0]?.messageId ? { result: 'sent' } : { result: 'unknown', note: 'SMS: გაურკვეველი პასუხი' };
      if (res.status === 403 && Object.hasOwn(FINAL, j?.message)) return { result: 'rejected', note: FINAL[j.message] };
      if (OURS[res.status]) return { result: 'retry', note: OURS[res.status] };
      return { result: 'unknown', note: `SMS HTTP ${res.status}` };
    } catch (e) {
      return { result: 'unknown', note: `SMS ${e.name}` };
    }
  };
}

export async function demoSms({ phone, content }) {
  console.log(`\n[DEMO SMS → ${phone}]\n${content}\n`);
  return { result: 'sent' };
}
