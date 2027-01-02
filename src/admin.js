import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const HOURS = 12;
const digest = (s) => createHash('sha256').update(String(s)).digest();

/** One owner, one password. The database keeps only a hash of each session's token. */
export function createAdminAuth({ adminPassword, baseUrl }, sessions) {
  const expected = digest(adminPassword);
  const secure = baseUrl.startsWith('https://') ? '; Secure' : '';
  const key = (t) => digest(t).toString('hex');
  const token = (req) => req.headers.cookie?.match(/(?:^|;\s*)admin=([\w-]+)/)?.[1];
  return {
    /** Returns a Set-Cookie value, or null for a wrong password. */
    login(password) {
      if (!timingSafeEqual(digest(password), expected)) return null;
      const t = randomBytes(32).toString('base64url');
      sessions.addSession(key(t), HOURS * 3600_000);
      return `admin=${t}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure}`;
    },
    ok: (req) => { const t = token(req); return !!t && sessions.hasSession(key(t)); },
    logout: (req) => { sessions.endSession(key(token(req))); },
  };
}
