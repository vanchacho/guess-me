export const PRICE_TETRI = 200;
export const MAX_TEXT = 160;
export const DAILY_PER_PHONE = 3;
export const RETENTION_DAYS = 30;
export const REPORTED_RETENTION_DAYS = 180;

const REQUIRED = [
  'BASE_URL', 'CONTACT_EMAIL', 'KEEPZ_INTEGRATOR_ID', 'KEEPZ_RECEIVER_ID', 'KEEPZ_PUBLIC_KEY', 'KEEPZ_PRIVATE_KEY',
];
const REQUIRED_LIVE = ['SMSOFFICE_KEY', 'SMS_SENDER'];

export function loadConfig(input, demo) {
  // Render provides the public address itself; BASE_URL overrides it for a custom domain.
  const env = { ...input, BASE_URL: input.BASE_URL || input.RENDER_EXTERNAL_URL };
  const port = Number(env.PORT || 3000);
  if (demo) {
    return {
      demo, port, baseUrl: `http://localhost:${port}`, dbPath: ':memory:',
      clientIpHeader: '', contactEmail: 'demo@example.com',
    };
  }
  // Refuse to start half-configured: falling back to demo payments would send free SMS.
  // Test payments cost nothing, so in test mode SMS is only printed to the log.
  const test = env.KEEPZ_TEST === '1';
  const missing = [...REQUIRED, ...(test ? [] : REQUIRED_LIVE)].filter((k) => !env[k]);
  if (missing.length) throw new Error(`.env-ში აკლია: ${missing.join(', ')}. სატესტოდ გამოიყენე: npm run demo`);
  const baseUrl = env.BASE_URL.replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) throw new Error('BASE_URL უნდა იწყებოდეს https://-ით (გადახდისთვის საჭიროა)');
  if (!test && !/^[A-Za-z0-9.-]{1,11}$/.test(env.SMS_SENDER)) throw new Error('SMS_SENDER: მაქს. 11 ლათინური სიმბოლო/ციფრი');
  return {
    demo: false, test, port, baseUrl,
    dbPath: env.DB_PATH || './data/guessme.db',
    clientIpHeader: (env.CLIENT_IP_HEADER || '').toLowerCase(),
    contactEmail: env.CONTACT_EMAIL,
    keepz: {
      test, integratorId: env.KEEPZ_INTEGRATOR_ID, receiverId: env.KEEPZ_RECEIVER_ID,
      publicKey: env.KEEPZ_PUBLIC_KEY, privateKey: env.KEEPZ_PRIVATE_KEY,
    },
    sms: { key: env.SMSOFFICE_KEY, sender: env.SMS_SENDER },
  };
}
