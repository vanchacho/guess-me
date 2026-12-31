import { MAX_TEXT } from './config.js';
import { isProfane } from './profanity.js';

/** Returns 9955XXXXXXXX, or null if this is not a Georgian mobile number. */
export function normalizePhone(input) {
  const s = String(input ?? '').replace(/[\s()\-.]/g, '').replace(/^(\+|00)/, '');
  const m = s.match(/^(?:995)?(5\d{8})$/);
  return m ? `995${m[1]}` : null;
}

export const maskPhone = (p) => `+995 ${p.slice(3, 6)} ** ** ${p.slice(-2)}`;

const LINK = /(https?:|www\.|\b[a-z0-9-]+\s*\.\s*(?:ge|com|net|org|ru|io|me|ly|co|info|xyz|top|site|online|link|app|shop)\b)/i;
const LONG_NUMBER = /\d(?:[\s\-.()]*\d){5,}/;
// A basic net, not moderation. Blocking, reporting and rate limits do the rest.
const THREATS = [
  /მოგკლავ/, /მოგკვლ/, /მოგსპობ/, /დაგწვავ/, /ამოგხოც/, /აგაფეთქებ/, /თავი\s+მოიკალი/, /გაგაუპატიურებ/,
  /mogkl?av/i, /ubiyu/i, /kill\s+(you|yourself)/i, /убью/i,
];

/** Returns { text } or { error }. */
export function checkText(input) {
  const text = String(input ?? '').normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' || c === '\u200d' ? c : ''))
    .replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return { error: 'დაწერე შეტყობინება.' };
  if ([...text].length > MAX_TEXT) return { error: `შეტყობინება ${MAX_TEXT} სიმბოლოზე გრძელია.` };
  if (LINK.test(text)) return { error: 'ბმულების გაგზავნა არ შეიძლება. წაშალე ბმული და სცადე თავიდან.' };
  if (LONG_NUMBER.test(text)) return { error: 'ტელეფონის, ბარათის ან ანგარიშის ნომრის გაგზავნა არ შეიძლება.' };
  if (THREATS.some((r) => r.test(text))) return { error: 'მუქარის შემცველ შეტყობინებას ვერ გავაგზავნით.' };
  if (isProfane(text)) return { error: 'უზრდელ შეტყობინებას ვერ გავაგზავნით. შეცვალე ტექსტი და სცადე თავიდან.' };
  return { text };
}
