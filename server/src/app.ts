import path from 'node:path';
import express from 'express';
import { isAdmin, login, logout } from './auth.ts';
import { pool } from './db.ts';
import { errorHandler, HttpError } from './http.ts';
import { adminRoutes } from './routes/admin.ts';
import { publicRoutes } from './routes/public.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render terminates TLS one hop in front of us.
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex' });
    next();
  });
  app.use(express.json({ limit: '50kb' }));

  app.get('/healthz', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // Exact time for countdowns: the standard Date header only has whole seconds.
  app.use('/api', (_req, res, next) => { res.setHeader('X-Server-Time', Date.now()); next(); });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-cache'); next(); });
  app.get('/api/admin/session', async (req, res) => { res.json({ admin: await isAdmin(req) }); });
  app.post('/api/admin/login', login);
  app.post('/api/admin/logout', logout);
  app.use('/api/admin', adminRoutes);
  app.use('/api', publicRoutes);
  app.use('/api', () => { throw new HttpError(404, 'Not found.'); });

  const client = path.resolve('dist/client');
  app.use('/assets', express.static(path.join(client, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(client, { index: false }));
  app.get('/{*page}', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(path.join(client, 'index.html')); });
  app.use(errorHandler);
  return app;
}
