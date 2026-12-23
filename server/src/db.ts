import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { NFL_TEAMS } from './teams.ts';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Copy .env.example to .env to get started.');

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});
pool.on('error', (err) => console.error('Idle database connection failed:', err.message));

export type Db = pg.Pool | pg.PoolClient;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Applies any new files in server/migrations, once each, in name order. */
export async function migrate(dir = path.resolve('server/migrations')) {
  await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(727274)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue;
      await c.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      console.log(`Applied migration ${file}`);
    }
    const { rows } = await c.query('SELECT 1 FROM teams LIMIT 1');
    if (!rows.length) {
      for (const [abbr, name, color, alt] of NFL_TEAMS) {
        const real = abbr !== 'AFC' && abbr !== 'NFC';
        await c.query(
          'INSERT INTO teams (name, abbr, color, alt_color, logo_url, espn_key) VALUES ($1,$2,$3,$4,$5,$6)',
          [name, abbr, color, alt, real ? `https://a.espncdn.com/i/teamlogos/nfl/500/${abbr.toLowerCase()}.png` : null, real ? `nfl:${abbr}` : null],
        );
      }
    }
  });
}
