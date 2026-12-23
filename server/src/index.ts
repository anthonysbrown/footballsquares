import { createApp } from './app.ts';
import { migrate, pool } from './db.ts';
import { startSync } from './espn.ts';

await migrate();
if (!process.env.ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD is not set, so nobody can sign in to /admin.');
const port = Number(process.env.PORT ?? 3000);
const server = createApp().listen(port, () => console.log(`Football Squares is running on http://localhost:${port}`));
startSync();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => { void pool.end().then(() => process.exit(0)); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
