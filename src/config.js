export const PRICE_TETRI = 200;
export const MAX_TEXT = 160;
export const DAILY_PER_PHONE = 3;
export const RETENTION_DAYS = 30;
export const REPORTED_RETENTION_DAYS = 180;

const REQUIRED = ['BASE_URL', 'CONTACT_EMAIL', 'ADMIN_PASSWORD'];
const REQUIRED_API = ['KEEPZ_INTEGRATOR_ID', 'KEEPZ_RECEIVER_ID', 'KEEPZ_PUBLIC_KEY', 'KEEPZ_PRIVATE_KEY'];
const REQUIRED_LIVE = ['SMSOFFICE_KEY', 'SMS_SENDER'];

// Without a key the owner looks at every screenshot without help.
const ai = (env) => ({
  aiKey: env.ANTHROPIC_API_KEY || '', recipient: env.KEEPZ_RECIPIENT || '',
  autoSend: env.AI_AUTO_SEND === '1',
});

export function loadConfig(input, demo) {
  // Render provides the public address itself; BASE_URL overrides it for a custom domain.
  const env = { ...input, BASE_URL: input.BASE_URL || input.RENDER_EXTERNAL_URL };
  const port = Number(env.PORT || 3000);
  if (demo) {
    return {
      demo, test: true, manual: true, payLink: '/demo-pay', adminPassword: 'demo-admin',
      port, baseUrl: `http://localhost:${port}`, dbPath: ':memory:',
      clientIpHeader: '', contactEmail: 'demo@example.com', ...ai(env),
    };
  }
  // Test mode: nobody pays, so SMS is only printed to the log.
  const test = env.TEST_MODE === '1';
  // API keys switch on automatic confirmation; without them the owner approves by hand.
  const manual = !env.KEEPZ_INTEGRATOR_ID;
  const missing = [
    ...REQUIRED, ...(manual ? (test ? [] : ['KEEPZ_PAY_LINK']) : REQUIRED_API), ...(test ? [] : REQUIRED_LIVE),
  ].filter((k) => !env[k]);
  if (missing.length) throw new Error(`.env-ში აკლია: ${missing.join(', ')}. სატესტოდ გამოიყენე: npm run demo`);
  const baseUrl = env.BASE_URL.replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) throw new Error('BASE_URL უნდა იწყებოდეს https://-ით (გადახდისთვის საჭიროა)');
  if (!test && !/^[A-Za-z0-9.-]{1,11}$/.test(env.SMS_SENDER)) throw new Error('SMS_SENDER: მაქს. 11 ლათინური სიმბოლო/ციფრი');
  if (env.ADMIN_PASSWORD.length < 12) throw new Error('ADMIN_PASSWORD: მინიმუმ 12 სიმბოლო');
  const payLink = test ? '/demo-pay' : env.KEEPZ_PAY_LINK;
  if (manual && !test && !/^https:\/\/([a-z0-9-]+\.)*keepz\.me\//.test(payLink)) throw new Error('KEEPZ_PAY_LINK უნდა იწყებოდეს https://...keepz.me/-ით');
  return {
    demo: false, test, manual, payLink, adminPassword: env.ADMIN_PASSWORD, port, baseUrl,
    dbPath: env.DB_PATH || './data/guessme.db',
    clientIpHeader: (env.CLIENT_IP_HEADER || '').toLowerCase(),
    contactEmail: env.CONTACT_EMAIL,
    ...ai(env),
    keepz: manual ? null : {
      test, integratorId: env.KEEPZ_INTEGRATOR_ID, receiverId: env.KEEPZ_RECEIVER_ID,
      publicKey: env.KEEPZ_PUBLIC_KEY, privateKey: env.KEEPZ_PRIVATE_KEY,
    },
    sms: { key: env.SMSOFFICE_KEY, sender: env.SMS_SENDER },
  };
}
