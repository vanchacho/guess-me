// smsoffice.ge. Result is one of:
//   sent     accepted by the gateway
//   rejected definitely not sent, safe to refund
//   unknown  may have been sent; never retry or refund automatically
export function createSms({ sms }, fetchFn = fetch) {
  return async function send({ phone, content, reference }) {
    try {
      const res = await fetchFn('https://smsoffice.ge/api/v2/send/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        // `urgent` is deliberately absent: it would bypass the operator's stop list.
        body: new URLSearchParams({ key: sms.key, destination: phone, sender: sms.sender, content, reference }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) return { result: 'unknown', note: `SMS HTTP ${res.status}` };
      const j = await res.json();
      if (j.Success === true && j.ErrorCode === 0) return { result: 'sent' };
      if (Number.isInteger(j.ErrorCode) && j.ErrorCode > 0) return { result: 'rejected', note: `SMS code ${j.ErrorCode}` };
      return { result: 'unknown', note: `SMS code ${j.ErrorCode}` };
    } catch (e) {
      return { result: 'unknown', note: `SMS ${e.name}` };
    }
  };
}

export async function demoSms({ phone, content }) {
  console.log(`\n[DEMO SMS → ${phone}]\n${content}\n`);
  return { result: 'sent' };
}
