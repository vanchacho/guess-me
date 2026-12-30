export const PRICE_TETRI = 200;
export const MAX_TEXT = 160;
export const DAILY_PER_PHONE = 3;
export const RETENTION_DAYS = 30;
export const REPORTED_RETENTION_DAYS = 180;

const REQUIRED = [
  'BASE_URL', 'CONTACT_EMAIL', 'BOG_CLIENT_ID', 'BOG_CLIENT_SECRET', 'SMSOFFICE_KEY', 'SMS_SENDER',
];

export function loadConfig(env, demo) {
  const port = Number(env.PORT || 3000);
  if (demo) {
    return {
      demo, port, baseUrl: `http://localhost:${port}`, dbPath: ':memory:',
      trustProxy: false, contactEmail: 'demo@example.com',
    };
  }
  // Refuse to start half-configured: falling back to demo payments would send free SMS.
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`.env-ში აკლია: ${missing.join(', ')}. სატესტოდ გამოიყენე: npm run demo`);
  const baseUrl = env.BASE_URL.replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) throw new Error('BASE_URL უნდა იწყებოდეს https://-ით (ბანკის მოთხოვნაა)');
  if (!/^[A-Za-z0-9.-]{1,11}$/.test(env.SMS_SENDER)) throw new Error('SMS_SENDER: მაქს. 11 ლათინური სიმბოლო/ციფრი');
  return {
    demo: false, port, baseUrl,
    dbPath: env.DB_PATH || './data/guessme.db',
    trustProxy: env.TRUST_PROXY === '1',
    contactEmail: env.CONTACT_EMAIL,
    bog: { id: env.BOG_CLIENT_ID, secret: env.BOG_CLIENT_SECRET },
    sms: { key: env.SMSOFFICE_KEY, sender: env.SMS_SENDER },
  };
}
