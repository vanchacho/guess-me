import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const HOURS = 12;
const digest = (s) => createHash('sha256').update(String(s)).digest();

/** One owner, one password; sessions live in memory and end on restart. */
export function createAdminAuth({ adminPassword, baseUrl }) {
  const sessions = new Map();
  const expected = digest(adminPassword);
  const secure = baseUrl.startsWith('https://') ? '; Secure' : '';
  const token = (req) => req.headers.cookie?.match(/(?:^|;\s*)admin=([\w-]+)/)?.[1];
  return {
    /** Returns a Set-Cookie value, or null for a wrong password. */
    login(password) {
      if (!timingSafeEqual(digest(password), expected)) return null;
      for (const [k, until] of sessions) if (until < Date.now()) sessions.delete(k);
      const t = randomBytes(32).toString('base64url');
      sessions.set(t, Date.now() + HOURS * 3600_000);
      return `admin=${t}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure}`;
    },
    ok: (req) => (sessions.get(token(req)) ?? 0) > Date.now(),
    logout: (req) => { sessions.delete(token(req)); },
  };
}
