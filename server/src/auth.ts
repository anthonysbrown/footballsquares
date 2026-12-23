import crypto from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { pool } from './db.ts';
import { HttpError } from './http.ts';

const COOKIE = 'squares_admin';
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;
const production = process.env.NODE_ENV === 'production';

let secretPromise: Promise<string> | undefined;
/** SESSION_SECRET if set, otherwise one generated once and kept in the database. */
function secret(): Promise<string> {
  secretPromise ??= (async () => {
    if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
    await pool.query("INSERT INTO admin_settings (key, value) VALUES ('session_secret', $1) ON CONFLICT DO NOTHING", [
      crypto.randomBytes(32).toString('hex'),
    ]);
    return (await pool.query("SELECT value FROM admin_settings WHERE key = 'session_secret'")).rows[0].value as string;
  })();
  secretPromise.catch(() => { secretPromise = undefined; });
  return secretPromise;
}

const hash = (s: string) => crypto.createHash('sha256').update(s).digest();
const same = (a: string, b: string) => crypto.timingSafeEqual(hash(a), hash(b));

// The password is part of the key, so changing it signs everybody out.
async function sign(expires: string) {
  return crypto.createHmac('sha256', (await secret()) + process.env.ADMIN_PASSWORD).update(expires).digest('hex');
}

export async function isAdmin(req: Request): Promise<boolean> {
  const raw = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw || !process.env.ADMIN_PASSWORD) return false;
  const [expires, mac] = raw.split('.');
  return !!mac && Number(expires) > Date.now() && same(mac, await sign(expires));
}

export const requireAdmin: RequestHandler = async (req, _res, next) => {
  if (!(await isAdmin(req))) throw new HttpError(401, 'Sign in to continue.');
  next();
};

const failures = new Map<string, { count: number; until: number }>();

export async function login(req: Request, res: Response) {
  const configured = process.env.ADMIN_PASSWORD;
  if (!configured) throw new HttpError(503, 'ADMIN_PASSWORD is not set on the server.');
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  for (const [k, v] of failures) if (v.until < now) failures.delete(k);
  const f = failures.get(key);
  if (f && f.count >= 8) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');
  if (typeof req.body?.password !== 'string' || !same(req.body.password, configured)) {
    failures.set(key, { count: (f?.count ?? 0) + 1, until: now + 15 * 60_000 });
    throw new HttpError(401, 'That password is not right.');
  }
  failures.delete(key);
  const expires = String(now + MAX_AGE_MS);
  res.cookie(COOKIE, `${expires}.${await sign(expires)}`, {
    httpOnly: true, sameSite: 'strict', secure: production, maxAge: MAX_AGE_MS, path: '/',
  });
  res.json({ admin: true });
}

export function logout(_req: Request, res: Response) {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ admin: false });
}
